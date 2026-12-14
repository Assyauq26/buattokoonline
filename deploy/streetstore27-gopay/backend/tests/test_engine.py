import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pytest
from cryptography.fernet import Fernet
from engine import Engine,Conflict,dynamic_qr
from qrismerchantid.gopay.qris import get_tag,crc16_ccitt
from providers import gopay_transaction

STATIC=json.loads((Path(__file__).parents[2]/'qris-fixture.json').read_text())['static']

@pytest.fixture
def engine(tmp_path):
    now=[1800000000]
    e=Engine(str(tmp_path/'gateway.db'),Fernet(Fernet.generate_key()),clock=lambda:now[0])
    e.now=now
    e.configure('gopay','gopay:GTEST',{'access_token':'private-test-token'},STATIC)
    return e

def create(e,oid='invoice-a',amount=50000):
    return e.create(oid,'gopay',amount,STATIC)

def tx(invoice,**updates):
    return dict({'id':'tx-1','scope':invoice['scope'],'completed':True,'amount':invoice['amount'],'paid_at':invoice['created_at']+1},**updates)

def poll(e,*rows):
    e.now[0]+=2
    e.record_poll('gopay',{'access_token':'rotated-test-token'},list(rows),'gopay:GTEST')

def test_qris_uses_upstream_and_encodes_amount(engine):
    invoice=create(engine)
    assert invoice['base_amount']==50000
    assert 50001<=invoice['amount']<=50999
    assert get_tag(invoice['payload'],'54')==str(invoice['amount'])
    assert get_tag(invoice['payload'],'01')=='12'
    assert crc16_ccitt(invoice['payload'][:-4])==invoice['payload'][-4:]

def test_encrypted_credentials_not_plaintext(engine):
    with engine.db() as db:
        assert 'private-test-token' not in db.execute('SELECT encrypted FROM providers').fetchone()[0]
    assert 'credentials' not in engine.providers()[0]
    assert engine.providers(private=True)[0]['credentials']['access_token']=='private-test-token'

def test_idempotent_and_concurrent_unique_amounts(engine):
    original=create(engine)
    assert create(engine)==original
    with pytest.raises(Conflict):create(engine,amount=50001)
    with ThreadPoolExecutor(max_workers=8) as pool:
        invoices=list(pool.map(lambda i:create(engine,f'invoice-{i}'),range(30)))
    assert len({i['amount'] for i in invoices+[original]})==31

def test_confirmed_payment_is_durable_and_delivered_once(engine):
    invoice=create(engine);poll(engine,tx(invoice))
    assert engine.invoice(invoice['id'])['state']=='paid'
    assert len(engine.outbox())==1
    poll(engine,tx(invoice))
    assert len(engine.outbox())==1
    restarted=Engine(engine.path,engine.cipher,engine.clock)
    assert restarted.invoice(invoice['id'])['state']=='paid'
    restarted.delivered(invoice['id']);assert restarted.outbox()==[]

@pytest.mark.parametrize('updates',[{'completed':False},{'amount':1},{'scope':'gopay:OTHER'},{'paid_at':1799999999},{'paid_at':1800000901},{'id':''},{'amount':True}])
def test_wrong_transaction_never_settles(engine,updates):
    invoice=create(engine);poll(engine,tx(invoice,**updates))
    assert engine.invoice(invoice['id'])['state']=='pending'

def test_expiry_and_delayed_feed_with_in_window_payment(engine):
    invoice=create(engine);engine.now[0]+=901;poll(engine)
    assert engine.invoice(invoice['id'])['state']=='expired'
    poll(engine,tx(invoice,paid_at=invoice['created_at']+300))
    assert engine.invoice(invoice['id'])['state']=='paid'

def test_ambiguous_payments_require_review(engine):
    invoice=create(engine);poll(engine,tx(invoice),tx(invoice,id='tx-2'))
    assert engine.invoice(invoice['id'])['state']=='needs_review'
    assert [row['state'] for row in engine.outbox()] == ['needs_review']

def test_amounts_never_reused_and_seen_transactions_excluded(engine):
    invoice=create(engine);poll(engine,tx(invoice));engine.now[0]+=86400
    poll(engine)
    other=create(engine,'later')
    assert other['amount']!=invoice['amount']
    poll(engine,tx(invoice))
    assert engine.invoice(other['id'])['state']=='pending'

def test_expired_auth_and_stale_monitor_fail_closed(engine):
    engine.now[0]+=91
    with pytest.raises(Conflict):create(engine)
    engine.now[0]-=91;engine.poll_error('gopay','reauth_required','expired')
    with pytest.raises(Conflict):create(engine)

def test_merchant_switch_blocked_with_pending_invoice(engine):
    create(engine)
    with pytest.raises(Conflict):engine.configure('gopay','gopay:OTHER',{},STATIC)

def test_amount_capacity_does_not_reuse_old_qrs(engine):
    with engine.db() as db:
        db.executemany('INSERT INTO amounts VALUES(?,?)',[('gopay:GTEST',50000+n) for n in range(1,1000)])
    with pytest.raises(Conflict):create(engine)

def test_gopay_normalization_recognizes_refunds_and_rejects_wrong_scope_and_naive_time():
    raw={'id':'tx','transaction_status':'SETTLEMENT','payment_type':'QRIS','currency':'IDR','gross_amount':10600000,'transaction_time':'2027-01-15T10:00:00+07:00','merchant_id':'GTEST'}
    assert gopay_transaction(raw,'GTEST')['amount']==106000
    assert gopay_transaction({**raw, 'transaction_status':'REFUND'}, 'GTEST')['reversed'] is True
    for update in ({'transaction_status':'CAPTURE'},{'merchant_id':'WRONG'},{'gross_amount':10001},{'transaction_time':'2027-01-15T10:00:00'},{'transaction_time':None},{'currency':'USD'}):
        assert gopay_transaction({**raw,**update},'GTEST') is None


def test_refund_in_same_feed_is_never_relayed_as_paid(engine):
    invoice = create(engine)
    poll(engine, tx(invoice), {'id': 'tx-1', 'scope': invoice['scope'], 'reversed': True})
    assert engine.invoice(invoice['id'])['state'] == 'needs_review'
    assert engine.outbox()[0]['tx_id'] is None


def test_refund_after_acknowledgement_is_relayed_for_review(engine):
    invoice = create(engine)
    poll(engine, tx(invoice))
    engine.delivered(invoice['id'])
    poll(engine, {'id': 'tx-1', 'scope': invoice['scope'], 'reversed': True})
    assert engine.outbox()[0]['state'] == 'needs_review'
    engine.delivered(invoice['id'], 'paid')
    assert len(engine.outbox()) == 1


def test_late_payment_is_relayed_for_review(engine):
    invoice = create(engine)
    engine.now[0] = invoice['expires_at'] + 10
    poll(engine, tx(invoice, paid_at=invoice['expires_at'] + 1))
    assert engine.outbox()[0]['state'] == 'needs_review'

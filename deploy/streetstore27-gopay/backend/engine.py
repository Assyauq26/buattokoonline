"""Durable invoice reconciliation. No browser assertion can settle an invoice."""
import json
import math
import secrets
import sqlite3
import time
from contextlib import contextmanager
from qrismerchantid.gopay import qris


class Conflict(ValueError):
    pass


def validate_qr(payload):
    tags = qris.parse(payload)
    fields = dict(tags)
    if len(fields) != len(tags) or not tags or tags[-1][0] != '63':
        raise ValueError('Invalid QRIS tags')
    if fields.get('63') != qris.crc16_ccitt(payload[:-4]):
        raise ValueError('Invalid QRIS checksum')
    if any(fields.get(k) != v for k, v in {'00':'01','01':'11','53':'360','58':'ID'}.items()):
        raise ValueError('Static IDR QRIS required')
    if not fields.get('59') or not fields.get('60') or any(k in fields for k in ('54','55','56','57')):
        raise ValueError('QRIS must have merchant identity and no amount/fees')
    if not any(t.isdigit() and 26 <= int(t) <= 51 for t, _ in tags):
        raise ValueError('Merchant account missing')
    return fields


def dynamic_qr(payload, amount):
    validate_qr(payload)
    value = qris.inject_amount(payload, amount)
    tags = [(t, '12' if t == '01' else v) for t, v in qris.parse(value) if t != '63']
    body = ''.join(f'{t}{len(v):02d}{v}' for t, v in tags) + '6304'
    return body + qris.crc16_ccitt(body)


class Engine:
    def __init__(self, path, cipher, clock=time.time, *, reconcile=True):
        self.path, self.cipher, self.clock = path, cipher, clock
        self.reconcile = reconcile
        with self.db() as db:
            db.executescript('''
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS providers(provider TEXT PRIMARY KEY,scope TEXT NOT NULL,encrypted TEXT NOT NULL,payload TEXT NOT NULL,state TEXT NOT NULL,last_poll INTEGER NOT NULL DEFAULT 0,error TEXT);
            CREATE TABLE IF NOT EXISTS invoices(id TEXT PRIMARY KEY,provider TEXT NOT NULL,scope TEXT NOT NULL,base_amount INTEGER NOT NULL,amount INTEGER NOT NULL,payload TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'pending',tx_id TEXT,paid_at INTEGER,delivered INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS amounts(scope TEXT NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(scope,amount));
            CREATE TABLE IF NOT EXISTS transactions(scope TEXT NOT NULL,tx_id TEXT NOT NULL,amount INTEGER NOT NULL,paid_at INTEGER NOT NULL,invoice_id TEXT,PRIMARY KEY(scope,tx_id));
            CREATE TABLE IF NOT EXISTS reversals(scope TEXT NOT NULL,tx_id TEXT NOT NULL,PRIMARY KEY(scope,tx_id));
            CREATE UNIQUE INDEX IF NOT EXISTS one_transaction_per_invoice ON transactions(invoice_id) WHERE invoice_id IS NOT NULL;
            ''')

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def configure(self, provider, scope, credentials, payload):
        validate_qr(payload)
        encrypted = self.cipher.encrypt(json.dumps(credentials).encode()).decode()
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            old = db.execute('SELECT scope FROM providers WHERE provider=?',(provider,)).fetchone()
            if old and old['scope'] != scope and db.execute(
                """SELECT 1 FROM invoices WHERE provider=? AND scope=?
                   AND (state='pending' OR delivered=0 AND state IN ('paid','needs_review') OR expires_at>=?)""",
                (provider, old['scope'], int(self.clock()) - 86400),
            ).fetchone():
                raise Conflict('Recent or unsettled invoices still use the previous merchant')
            db.execute('INSERT INTO providers(provider,scope,encrypted,payload,state,last_poll) VALUES(?,?,?,?,?,?) ON CONFLICT(provider) DO UPDATE SET scope=excluded.scope,encrypted=excluded.encrypted,payload=excluded.payload,state=excluded.state,last_poll=excluded.last_poll,error=NULL',(provider,scope,encrypted,payload,'ready',int(self.clock())))

    def providers(self, private=False):
        with self.db() as db:
            rows=[dict(r) for r in db.execute('SELECT * FROM providers')]
        for row in rows:
            encrypted=row.pop('encrypted')
            if private:
                row['credentials']=json.loads(self.cipher.decrypt(encrypted.encode()))
        return rows

    def invoice(self, oid):
        with self.db() as db:
            row=db.execute('SELECT * FROM invoices WHERE id=?',(oid,)).fetchone()
        return dict(row) if row else None

    def create(self, oid, provider, base_amount, static_payload):
        if not self.reconcile:
            raise Conflict('Merchant amount unit has not been verified')
        if type(base_amount) is not int or not 1 <= base_amount <= 999999000:
            raise ValueError('Invalid amount')
        t=int(self.clock())
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            old=db.execute('SELECT * FROM invoices WHERE id=?',(oid,)).fetchone()
            if old:
                if old['provider'] != provider or old['base_amount'] != base_amount:
                    raise Conflict('Invoice idempotency mismatch')
                return dict(old)
            p=db.execute('SELECT * FROM providers WHERE provider=?',(provider,)).fetchone()
            if not p or p['state'] != 'ready' or t-p['last_poll'] > 90:
                raise Conflict('Merchant monitoring is not ready')
            if p['payload'] != static_payload:
                raise Conflict('QRIS changed. Reconnect the merchant account.')
            # Never reuse an amount for this merchant: an old QR cannot settle a later invoice.
            candidates=list(range(1,1000));secrets.SystemRandom().shuffle(candidates)
            amount=None
            for suffix in candidates:
                candidate=base_amount+suffix
                if db.execute('SELECT 1 FROM transactions WHERE scope=? AND amount=?',(p['scope'],candidate)).fetchone():
                    continue
                if db.execute('INSERT OR IGNORE INTO amounts(scope,amount) VALUES(?,?)',(p['scope'],candidate)).rowcount:
                    amount=candidate;break
            if amount is None:
                raise Conflict('No unused payable amount remains in the Rp1–999 range')
            payload=dynamic_qr(static_payload,amount)
            created=math.ceil(self.clock())
            db.execute('INSERT INTO invoices(id,provider,scope,base_amount,amount,payload,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',(oid,provider,p['scope'],base_amount,amount,payload,created,created+900))
            return dict(db.execute('SELECT * FROM invoices WHERE id=?',(oid,)).fetchone())

    def record_poll(self, provider, credentials, transactions, scope):
        t=int(self.clock())
        encrypted=self.cipher.encrypt(json.dumps(credentials).encode()).decode()
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            current=db.execute('SELECT scope FROM providers WHERE provider=?',(provider,)).fetchone()
            if not current or current['scope'] != scope:
                return
            db.execute("UPDATE providers SET encrypted=?,state='ready',last_poll=?,error=NULL WHERE provider=?",(encrypted,t,provider))
            if not self.reconcile:
                return
            for tx in transactions:
                if tx.get('scope') == scope and tx.get('reversed') is True and tx.get('id'):
                    db.execute('INSERT OR IGNORE INTO reversals(scope,tx_id) VALUES(?,?)', (scope, tx['id']))
                    db.execute("UPDATE invoices SET state='needs_review',delivered=0 WHERE scope=? AND tx_id=? AND state='paid'", (scope, tx['id']))
                if tx.get('scope') != scope or tx.get('completed') is not True or type(tx.get('amount')) is not int or type(tx.get('paid_at')) is not int or not isinstance(tx.get('id'),str) or not tx['id'] or tx['paid_at']>t:
                    continue
                db.execute('INSERT OR IGNORE INTO transactions(scope,tx_id,amount,paid_at) VALUES(?,?,?,?)',(scope,tx['id'],tx['amount'],tx['paid_at']))
            for invoice in db.execute("SELECT * FROM invoices WHERE provider=? AND scope=? AND state IN ('pending','expired')",(provider,scope)).fetchall():
                matches=db.execute('''SELECT * FROM transactions t WHERE scope=? AND amount=?
                    AND paid_at>=? AND paid_at<=? AND invoice_id IS NULL AND NOT EXISTS(
                        SELECT 1 FROM reversals r WHERE r.scope=t.scope AND r.tx_id=t.tx_id
                    ) LIMIT 2''',(scope,invoice['amount'],invoice['created_at'],invoice['expires_at'])).fetchall()
                disputed=db.execute('''SELECT 1 FROM transactions t WHERE scope=? AND amount=? AND paid_at>=?
                    AND (paid_at>? OR EXISTS(SELECT 1 FROM reversals r WHERE r.scope=t.scope AND r.tx_id=t.tx_id))''',
                    (scope, invoice['amount'], invoice['created_at'], invoice['expires_at'])).fetchone()
                if len(matches)>1 or disputed:
                    db.execute("UPDATE invoices SET state='needs_review' WHERE id=?",(invoice['id'],))
                elif len(matches)==1:
                    tx=matches[0]
                    db.execute('UPDATE transactions SET invoice_id=? WHERE scope=? AND tx_id=? AND invoice_id IS NULL',(invoice['id'],scope,tx['tx_id']))
                    db.execute("UPDATE invoices SET state='paid',tx_id=?,paid_at=? WHERE id=?",(tx['tx_id'],tx['paid_at'],invoice['id']))
                elif t>invoice['expires_at']:
                    db.execute("UPDATE invoices SET state='expired' WHERE id=?",(invoice['id'],))
            db.execute("""UPDATE invoices SET state='needs_review',delivered=0
                WHERE provider=? AND scope=? AND state='paid' AND EXISTS (
                    SELECT 1 FROM transactions t WHERE t.scope=invoices.scope
                    AND t.amount=invoices.amount AND t.paid_at>=invoices.created_at
                    AND t.tx_id!=invoices.tx_id
                )""", (provider, scope))

    def poll_error(self, provider, state, error):
        with self.db() as db:
            db.execute('UPDATE providers SET state=?,error=? WHERE provider=?',(state,error,provider))

    def outbox(self):
        if not self.reconcile:
            return []
        with self.db() as db:
            return [dict(r) for r in db.execute("SELECT * FROM invoices WHERE state IN ('paid','needs_review') AND delivered=0 LIMIT 50")]

    def delivered(self, oid, state='paid'):
        with self.db() as db:
            db.execute('UPDATE invoices SET delivered=1 WHERE id=? AND state=?',(oid,state))

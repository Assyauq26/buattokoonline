import json
import pytest
import providers


def test_otp_start_and_exchange_use_prior_api_host(monkeypatch):
    """Regression: the SDK portal route returned HTTP 404 in production."""
    from qrismerchantid.core.transport import HttpxTransport
    seen = []

    def fake_request(self, method, url, body, headers):
        seen.append((method, url, json.loads(body), headers['x-uniqueid']))
        if url.endswith('/goid/login/request'):
            return 201, json.dumps({'data': {'otp_token': 'synthetic-token', 'otp_length': 6}})
        if url.endswith('/goid/token'):
            return 201, json.dumps({'access_token': 'synthetic-access', 'refresh_token': 'synthetic-refresh'})
        raise AssertionError(f'Unexpected provider endpoint: {url}')

    monkeypatch.setattr(HttpxTransport, 'request', fake_request)
    client = providers.gopay_client(timeout=1, max_retries=0)
    try:
        first = client.auth.login(method='otp', phone_number='082211700060')
        second = client.auth.login(method='otp', otp='123456', otp_token=first['otp_token'])
    finally:
        client.client.close()
    assert second['access_token'] == 'synthetic-access'
    assert [item[1] for item in seen] == ['https://api.gobiz.co.id/goid/login/request', 'https://api.gobiz.co.id/goid/token']
    assert all(item[3] == seen[0][3] for item in seen)



def test_gopay_adapter_uses_sdk_scope_units_and_rotated_session(monkeypatch):
    calls=[]
    class Client:
        refresh_token='rotated-refresh'
        def api_headers(self):return {'Authorization':'Bearer rotated-access'}
        def close(self):calls.append('closed')
    class Facade:
        def __init__(self,**kwargs):
            assert kwargs['access_token']=='old-access'
            self.client=Client();self.merchants=self;self.transactions=self
        def detail(self,mid):assert mid=='GTEST';return {'success':True}
        def analytics(self,mid,**kwargs):
            assert mid=='GTEST' and kwargs['statuses']=='SETTLEMENT,REFUND,PARTIAL_REFUND' and kwargs['payment_types']=='QRIS'
            return {'transactions':[{'id':'go-tx','merchant_id':'GTEST','transaction_status':'SETTLEMENT','payment_type':'QRIS','currency':'IDR','gross_amount':12000700,'transaction_time':'2027-01-15T10:00:00+07:00'}],'total':1}
    monkeypatch.setattr(providers,'GoPayMerchant',Facade)
    credentials,rows=providers.fetch_transactions('gopay',{'merchant_id':'GTEST','access_token':'old-access'},verify=True)
    assert credentials['access_token']=='rotated-access' and credentials['refresh_token']=='rotated-refresh'
    assert rows[0]['amount']==120007 and rows[0]['scope']=='gopay:GTEST'
    assert calls==['closed']


def test_shopee_adapter_scope_and_completed_only(monkeypatch):
    class Facade:
        def __init__(self,**kwargs):assert kwargs['token']=='B:private';self.stores=self;self.transactions=self
        def list_stores(self):return [{'id':'7','name':'TEST'}]
        def list_recent(self,store,**kwargs):
            assert store=='7' and kwargs['merchant_id']=='MT'
            return {'transactions':[{'id':'success','amount_idr':120007,'create_time':1800000000,'completed':True},{'id':'pending','amount_idr':120007,'create_time':1800000000,'completed':False}],'truncated':False}
        def close(self):pass
    monkeypatch.setattr(providers,'ShopeePayPartner',Facade)
    _,rows=providers.fetch_transactions('shopeepay',{'merchant_id':'MT','store_id':'7','token':'B:private'},verify=True)
    assert rows==[{'id':'success','scope':'shopeepay:MT:7','amount':120007,'paid_at':1800000000,'completed':True}]
    with pytest.raises(ValueError):providers.fetch_transactions('shopeepay',{'merchant_id':'MT','store_id':'8','token':'B:private'},verify=True)


def test_truncated_shopee_feed_is_not_reconciled(monkeypatch):
    class Facade:
        def __init__(self,**kwargs):self.transactions=self
        def list_recent(self,*args,**kwargs):return {'transactions':[],'truncated':True}
        def close(self):pass
    monkeypatch.setattr(providers,'ShopeePayPartner',Facade)
    with pytest.raises(ValueError):providers.fetch_transactions('shopeepay',{'merchant_id':'MT','store_id':'7','token':'B:private'})

def test_auth_transport_rewrites_only_two_exact_routes(monkeypatch):
    from qrismerchantid.core.transport import HttpxTransport
    seen = []
    def fake_request(self, method, url, body, headers):
        seen.append(url)
        return 200, '{}'
    monkeypatch.setattr(HttpxTransport, 'request', fake_request)
    transport = providers.OtpDeviceTransport(None, 1)
    urls = [
        'https://portal.gofoodmerchant.co.id/goid/login/request',
        'https://portal.gofoodmerchant.co.id/goid/token',
        'https://portal.gofoodmerchant.co.id/other',
        'https://api.gobiz.co.id/merchant',
    ]
    try:
        for url in urls:
            transport.request('POST', url, '{}', {})
    finally:
        transport.close()
    assert seen == [
        'https://api.gobiz.co.id/goid/login/request',
        'https://api.gobiz.co.id/goid/token',
        *urls[2:],
    ]

def test_amount_samples_only_return_selected_merchant_safe_fields(monkeypatch):
    calls=[]
    class Client:
        def close(self):calls.append('closed')
    class Facade:
        def __init__(self,**kwargs):
            assert 'refresh_token' not in kwargs
            self.client=Client();self.transactions=self
        def analytics(self,mid,**kwargs):
            assert mid=='GTEST' and kwargs['days']==30 and kwargs['size']==50
            row={'merchant_id':'GTEST','currency':'IDR','transaction_status':'SETTLEMENT',
                 'payment_type':'QRIS','gross_amount':100000,'transaction_time':'2025-01-01T10:00:00+07:00',
                 'id':'private-id','payer':'private-payer'}
            return {'transactions':[dict(row,merchant_id='OTHER'),dict(row,gross_amount=True),row]*6}
    monkeypatch.setattr(providers,'GoPayMerchant',Facade)
    result=providers.amount_samples({'merchant_id':'GTEST','access_token':'private-token','refresh_token':'private-refresh'})
    assert result['checked']==18 and len(result['samples'])==5
    assert all(set(row)=={'gross_amount','paid_at'} and row['gross_amount']==100000 for row in result['samples'])
    assert calls==['closed']

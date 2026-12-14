import pytest
import providers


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

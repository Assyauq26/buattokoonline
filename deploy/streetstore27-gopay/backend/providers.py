"""Provider calls use QrisMerchantID itself, pinned at v0.3.2 source revision."""
from datetime import datetime, timezone
from qrismerchantid import GoPayMerchant, ShopeePayPartner
from qrismerchantid.core.transport import HttpxTransport


class OtpDeviceTransport(HttpxTransport):
    """Keep the pinned SDK's device identity stable across browser requests."""
    def __init__(self, device_id, timeout):
        super().__init__(timeout=timeout)
        self.device_id = device_id

    def request(self, method, url, body, headers):
        if 'x-uniqueid' in headers:
            headers = {**headers, 'x-uniqueid': self.device_id}
        return super().request(method, url, body, headers)

# The pinned SDK routes GoID login and OTP token exchange to the portal host,
# while merchant/data calls go to the GoBiz API host. Do not rewrite auth
# requests back to api.gobiz.co.id: that breaks the SDK's documented flow.
def gopay_client(*, otp_device_id=None, **kwargs):
    if otp_device_id is not None:
        kwargs['transport'] = OtpDeviceTransport(otp_device_id, kwargs.get('timeout', 15))
    return GoPayMerchant(**kwargs)


def scope_for(provider, credentials):
    return provider + ':' + credentials['merchant_id'] + (':' + credentials['store_id'] if provider == 'shopeepay' else '')


def moment(value):
    if not isinstance(value, str):
        return None
    try:
        dt=datetime.fromisoformat(value.replace('Z','+00:00'))
        # Unknown provider timezones are not guessed for a financial decision.
        return int(dt.timestamp()) if dt.tzinfo else None
    except (ValueError,OverflowError):
        return None


def gopay_transaction(tx, merchant_id):
    amount=tx.get('gross_amount')
    paid_at=moment(tx.get('transaction_time'))
    txid=tx.get('order_id') or tx.get('transaction_id') or tx.get('id')
    status = str(tx.get('transaction_status', '')).upper()
    if (status in ('REFUND', 'PARTIAL_REFUND', 'REVERSAL') and tx.get('currency') == 'IDR'
            and str(tx.get('payment_type', '')).upper() == 'QRIS'
            and str(tx.get('merchant_id', '')) == merchant_id and isinstance(txid, str) and txid):
        return {'id': txid, 'scope': 'gopay:' + merchant_id, 'reversed': True}
    if (status!='SETTLEMENT'
        or str(tx.get('payment_type','')).upper()!='QRIS'
        or tx.get('currency')!='IDR' or type(amount) is not int or amount<=0 or amount%100
        or not isinstance(txid,str) or not txid or paid_at is None
        or str(tx.get('merchant_id',''))!=merchant_id):
        return None
    return {'id':txid,'scope':'gopay:'+merchant_id,'amount':amount//100,'paid_at':paid_at,'completed':True}


def fetch_transactions(provider, credentials, verify=False):
    credentials=dict(credentials)
    result=[]
    if provider=='gopay':
        client=gopay_client(access_token=credentials['access_token'],refresh_token=credentials.get('refresh_token') or None,timeout=15,max_retries=0)
        try:
            if verify:
                details=client.merchants.detail(credentials['merchant_id'])
                if details.get('success') is False:
                    raise ValueError('Merchant account could not be verified')
            for offset in range(0,2000,100):
                page=client.transactions.analytics(credentials['merchant_id'],days=1,size=100,from_=offset,statuses='SETTLEMENT,REFUND,PARTIAL_REFUND',payment_types='QRIS')
                rows=page.get('transactions')
                if not isinstance(rows,list):
                    raise ValueError('Unexpected transaction feed')
                for row in rows:
                    normalized = gopay_transaction(row, credentials['merchant_id']) if isinstance(row, dict) else None
                    if normalized is None:
                        raise ValueError('Unexpected merchant transaction format; reconciliation paused')
                    result.append(normalized)
                if len(rows)<100 or (type(page.get('total')) is int and offset+len(rows)>=page['total']):
                    break
            else:
                raise ValueError('Transaction feed exceeds safe pagination limit')
            credentials['access_token']=client.client.api_headers()['Authorization'].removeprefix('Bearer ')
            credentials['refresh_token']=client.client.refresh_token or ''
        finally:
            client.client.close()
    elif provider=='shopeepay':
        client=ShopeePayPartner(token=credentials['token'],timeout=15,max_retries=0)
        try:
            if verify and not any(str(s['id'])==credentials['store_id'] for s in client.stores.list_stores()):
                raise ValueError('Store is not available to this merchant account')
            feed=client.transactions.list_recent(credentials['store_id'],merchant_id=credentials['merchant_id'],minutes=1440,max_pages=200)
            if feed.get('truncated'):
                raise ValueError('Transaction feed exceeds safe pagination limit')
            for tx in feed['transactions']:
                if tx.get('completed') is True and type(tx.get('amount_idr')) is int and type(tx.get('create_time')) is int:
                    result.append({'id':tx['id'],'scope':scope_for(provider,credentials),'amount':tx['amount_idr'],'paid_at':tx['create_time'],'completed':True})
        finally:
            client.close()
    else:
        raise ValueError('Unsupported provider')
    return credentials,result

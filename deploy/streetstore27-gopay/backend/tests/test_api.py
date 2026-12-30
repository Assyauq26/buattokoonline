import importlib
import json
from pathlib import Path
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

STATIC=json.loads((Path(__file__).parents[2]/'qris-fixture.json').read_text())['static']

@pytest.fixture
def api(tmp_path,monkeypatch):
    for k,v in {'GATEWAY_API_KEY':'test-api-key-'+'x'*32,'GATEWAY_WEBHOOK_SECRET':'test-webhook-'+'y'*32,'GATEWAY_ENCRYPTION_KEY':Fernet.generate_key().decode(),'GATEWAY_DB_PATH':str(tmp_path/'api.db'),'SITE_URL':'https://streetstore27.id'}.items():monkeypatch.setenv(k,v)
    import main
    main=importlib.reload(main)
    main.engine.clock=lambda:1800000000
    monkeypatch.setattr(main,'fetch_transactions',lambda provider,creds,verify=False:(creds,[]))
    # Avoid real background jobs/network. Worker cycle is exercised explicitly below.
    return main,TestClient(main.app,raise_server_exceptions=False)

def test_private_endpoints_require_key_and_never_echo_tokens(api):
    main,c=api
    assert c.get('/health').status_code==200
    assert c.get('/providers').status_code==401
    headers={'Authorization':'Bearer '+main.API_KEY}
    bad=c.post('/providers/gopay',headers=headers,json={'access_token':'SENSITIVE','merchant_id':'invalid id','payload':STATIC})
    assert bad.status_code==422 and 'SENSITIVE' not in bad.text
    assert c.post('/providers/gopay',headers=headers,json={'access_token':'SENSITIVE','merchant_id':'GTEST','payload':STATIC}).status_code==200
    result=c.get('/providers',headers=headers)
    assert 'SENSITIVE' not in result.text and 'encrypted' not in result.text
    assert result.json()[0]['state']=='ready'

def test_invoices_and_auth_scope(api):
    main,c=api;headers={'Authorization':'Bearer '+main.API_KEY}
    c.post('/providers/gopay',headers=headers,json={'access_token':'SENSITIVE','merchant_id':'GTEST','payload':STATIC})
    body={'id':'00000000-0000-4000-8000-000000000001','provider':'gopay','amount':50000,'payload':STATIC}
    result=c.post('/invoices',headers=headers,json=body)
    assert result.status_code==200
    assert result.json()['amount']>50000
    assert c.post('/invoices',headers=headers,json=body).json()==result.json()
    assert c.get('/invoices/'+body['id']).status_code==401
    assert c.post('/invoices',headers=headers,json={**body,'amount':50001}).status_code==409

def test_webhook_retry_and_signature(api,monkeypatch):
    main,c=api
    main.engine.configure('gopay','gopay:GTEST',{'access_token':'SENSITIVE'},STATIC)
    inv=main.engine.create('00000000-0000-4000-8000-000000000001','gopay',50000,STATIC)
    main.engine.record_poll('gopay',{'access_token':'SENSITIVE'},[{'id':'tx','scope':'gopay:GTEST','amount':inv['amount'],'paid_at':inv['created_at'],'completed':True}],'gopay:GTEST')
    calls=[]
    class Response:
        status_code=503
        def json(self):return {'ok':True}
    response=Response()
    def post(url,content,headers,**kwargs):
        calls.append(url)
        assert main.signature(headers['X-Gateway-Timestamp'],content)==headers['X-Gateway-Signature']
        assert b'SENSITIVE' not in content
        return response
    monkeypatch.setattr(main.httpx,'post',post)
    main.cycle();assert len(main.engine.outbox())==1
    response.status_code=200
    main.cycle();assert main.engine.outbox()==[]
    main.cycle();assert len(calls)==2

def test_amount_samples_are_private_bound_and_read_only(api,monkeypatch):
    import hashlib
    main,c=api
    headers={'Authorization':'Bearer '+main.API_KEY}
    main.engine.configure('gopay','gopay:GTEST',{'access_token':'SENSITIVE','merchant_id':'GTEST'},STATIC)
    before=main.engine.providers()
    calls=[]
    def sample(creds):
        assert creds['merchant_id']=='GTEST'
        calls.append(True)
        return {'samples':[{'gross_amount':100000,'paid_at':1700000000}],'checked':1}
    monkeypatch.setattr(main,'amount_samples',sample)
    body={'merchant_id':'GTEST','payload_hash':hashlib.sha256(STATIC.encode()).hexdigest()}
    url='/gopay/amount-samples'
    assert c.post(url,json=body).status_code==401
    assert c.post(url,headers=headers,json={**body,'merchant_id':'OTHER'}).status_code==409
    assert c.post(url,headers=headers,json={**body,'payload_hash':'a'*64}).status_code==409
    response=c.post(url,headers=headers,json=body)
    assert response.status_code==200
    assert response.json()=={'samples':[{'gross_amount':100000,'paid_at':1700000000}],'checked':1}
    assert 'SENSITIVE' not in response.text
    assert calls==[True] and main.engine.providers()==before

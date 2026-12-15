import asyncio
import hashlib
import hmac
import json
import os
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import httpx
from cryptography.fernet import Fernet
from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from qrismerchantid.core.exceptions import ApiException
from engine import Engine, Conflict, validate_qr
from otp_flow import OtpFlow, otp_failure
from providers import fetch_transactions, scope_for, amount_samples


def required(name):
    value=os.environ.get(name,'')
    if not value:
        raise RuntimeError(f'{name} must be configured')
    return value


API_KEY=required('GATEWAY_API_KEY')
WEBHOOK_SECRET=required('GATEWAY_WEBHOOK_SECRET')
SITE_URL=required('SITE_URL').rstrip('/')
if len(API_KEY)<32 or len(WEBHOOK_SECRET)<32 or API_KEY == WEBHOOK_SECRET or SITE_URL != 'https://streetstore27.id':
    raise RuntimeError('Distinct strong keys and the StreetStore27 HTTPS origin are required')
DB_PATH=os.environ.get('GATEWAY_DB_PATH','/data/gateway.sqlite3')
Path(DB_PATH).parent.mkdir(parents=True,exist_ok=True)
unit_verified = os.environ.get('GOPAY_AMOUNT_UNIT_VERIFIED') == 'idr-minor-100'
engine=Engine(DB_PATH,Fernet(required('GATEWAY_ENCRYPTION_KEY').encode()), reconcile=unit_verified)
otp_flow=OtpFlow(engine)
provider_lock=threading.RLock()
stop=threading.Event()


def signature(timestamp, body):
    return hmac.new(WEBHOOK_SECRET.encode(),str(timestamp).encode()+b'.'+body,hashlib.sha256).hexdigest()


def cycle():
    with provider_lock:
        for provider in engine.providers(private=True):
            if provider['provider'] != 'gopay' or provider['state']=='reauth_required':
                continue
            try:
                credentials,transactions=fetch_transactions(provider['provider'],provider['credentials'])
                engine.record_poll(provider['provider'],credentials,transactions,provider['scope'])
            except ApiException as exc:
                expired=exc.http_status in (401,403) or str(exc.code) in ('200020','2010000')
                engine.poll_error(provider['provider'],'reauth_required' if expired else 'unavailable','Sesi merchant berakhir. Hubungkan kembali.' if expired else 'API merchant belum dapat diakses.')
            except Exception:
                engine.poll_error(provider['provider'],'unavailable','Sinkronisasi transaksi gagal; konfirmasi otomatis ditunda.')
    for invoice in engine.outbox():
        payload={k:invoice[k] for k in ('id','provider','scope','amount','tx_id','paid_at')}
        body=json.dumps(payload,separators=(',',':')).encode()
        timestamp=int(time.time())
        headers={'Content-Type':'application/json','X-Gateway-Timestamp':str(timestamp),'X-Gateway-Signature':signature(timestamp,body)}
        try:
            response=httpx.post(SITE_URL+'/api/v1/payments/streetstore-gopay/webhook',content=body,headers=headers,timeout=15,follow_redirects=False)
            if response.status_code==200 and response.json().get('ok') is True:
                engine.delivered(invoice['id'], invoice['state'])
        except Exception:
            pass  # Durable outbox retries; no token/provider response is logged.


def run_worker():
    while not stop.is_set():
        try:
            cycle()
        except Exception:
            pass
        stop.wait(10)


@asynccontextmanager
async def lifespan(app):
    stop.clear()
    thread=threading.Thread(target=run_worker,name='merchant-monitor',daemon=True)
    thread.start()
    yield
    stop.set()
    await asyncio.to_thread(thread.join,20)


app=FastAPI(lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)


@app.middleware('http')
async def private_responses(request:Request,call_next):
    # Bound bodies even for chunked requests; do not trust Content-Length alone.
    if request.method in ('POST','PUT','PATCH'):
        data=bytearray()
        async for chunk in request.stream():
            data.extend(chunk)
            if len(data)>32768:
                from fastapi.responses import JSONResponse
                return JSONResponse({'detail':'Request too large'},status_code=413)
        request._body=bytes(data)
    response=await call_next(request)
    response.headers['Cache-Control']='no-store'
    response.headers['X-Content-Type-Options']='nosniff'
    return response


def authorize(request:Request):
    if not hmac.compare_digest(request.headers.get('authorization',''),'Bearer '+API_KEY):
        raise HTTPException(401,'Unauthorized')


class Credentials(BaseModel):
    model_config=ConfigDict(extra='forbid')
    merchant_id:str=Field(pattern=r'^[A-Za-z0-9_-]{1,128}$')
    store_id:str=Field(default='',pattern=r'^[A-Za-z0-9_-]{0,128}$')
    access_token:SecretStr=Field(default=SecretStr(''),max_length=12000)
    refresh_token:SecretStr=Field(default=SecretStr(''),max_length=12000)
    token:SecretStr=Field(default=SecretStr(''),max_length=12000)
    payload:str=Field(min_length=30,max_length=4096)


class Invoice(BaseModel):
    model_config=ConfigDict(extra='forbid')
    id:str=Field(pattern=r'^[a-f0-9-]{36}$')
    provider:Literal['gopay','shopeepay']
    amount:int=Field(strict=True,ge=1,le=999999000)
    payload:str=Field(min_length=30,max_length=4096)


@app.exception_handler(Exception)
async def unexpected(request,exc):
    from fastapi.responses import JSONResponse
    return JSONResponse({'detail':'Gateway temporarily unavailable'},status_code=503)


# Validation errors must never echo invalid token input.
from fastapi.exceptions import RequestValidationError
@app.exception_handler(RequestValidationError)
async def invalid(request,exc):
    from fastapi.responses import JSONResponse
    return JSONResponse({'detail':'Invalid request fields'},status_code=422)


@app.get('/health')
def health():
    return {'ok':True,'service':'streetstore27-gopay-gateway'}


@app.get('/providers',dependencies=[Depends(authorize)])
def providers():
    return [{'provider':p['provider'],'scope':p['scope'],'state':p['state'] if time.time()-p['last_poll']<=90 else 'unavailable','last_poll':p['last_poll'],'error':p['error'],'unit_verified':unit_verified,'payload_hash':hashlib.sha256(p['payload'].encode()).hexdigest(),'merchant_name':p['credentials'].get('merchant_name','')} for p in engine.providers(private=True) if p['provider'] == 'gopay']


class OtpStart(BaseModel):
    model_config=ConfigDict(extra='forbid')
    owner:str=Field(min_length=1,max_length=200)
    phone:str=Field(min_length=8,max_length=25)
    payload:str=Field(min_length=30,max_length=4096)


class OtpVerify(BaseModel):
    model_config=ConfigDict(extra='forbid')
    owner:str=Field(min_length=1,max_length=200)
    challenge_id:str=Field(min_length=20,max_length=100)
    code:str=Field(min_length=4,max_length=8)


class OtpChoice(BaseModel):
    model_config=ConfigDict(extra='forbid')
    owner:str=Field(min_length=1,max_length=200)
    challenge_id:str=Field(min_length=20,max_length=100)
    merchant_id:str=Field(default='',max_length=128)
    payload:str=Field(default='',max_length=4096)
    offset:int=Field(default=0,ge=0,le=1000)
    owns_qr:bool=Field(default=False,strict=True)


@app.post('/gopay/otp/start',dependencies=[Depends(authorize)])
def gopay_otp_start(body:OtpStart):
    try:
        validate_qr(body.payload)
    except ValueError:
        raise otp_failure('INVALID_QRIS', 422) from None
    with provider_lock:
        return otp_flow.start(body.owner,body.phone,body.payload)


@app.post('/gopay/otp/verify',dependencies=[Depends(authorize)])
def gopay_otp_verify(body:OtpVerify):
    with provider_lock:
        return otp_flow.verify(body.owner,body.challenge_id,body.code)


@app.post('/gopay/otp/merchants',dependencies=[Depends(authorize)])
def gopay_otp_merchants(body:OtpChoice):
    with provider_lock:
        return otp_flow.merchants(body.owner,body.challenge_id,body.offset)


@app.post('/gopay/otp/confirm',dependencies=[Depends(authorize)])
def gopay_otp_confirm(body:OtpChoice):
    with provider_lock:
        return otp_flow.confirm(body.owner,body.challenge_id,body.merchant_id,body.payload,body.owns_qr)


class SampleRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    merchant_id:str=Field(pattern=r'^[A-Za-z0-9_-]{1,128}
def connect(provider:Literal['gopay','shopeepay'],body:Credentials):
    if provider != 'gopay':
        raise HTTPException(409, 'Gateway ini khusus GoPay StreetStore27')
    credentials=body.model_dump(exclude={'payload'})
    for key in ('access_token','refresh_token','token'):
        credentials[key]=getattr(body,key).get_secret_value()
    if provider=='gopay' and not credentials['access_token']:
        raise HTTPException(422,'GoPay access token required')
    if provider=='shopeepay' and (not credentials['store_id'] or not credentials['token'].startswith('B:')):
        raise HTTPException(422,'ShopeePay store ID and B: token required')
    try:
        validate_qr(body.payload)
        with provider_lock:
            credentials,transactions=fetch_transactions(provider,credentials,verify=True)
            scope=scope_for(provider,credentials)
            engine.configure(provider,scope,credentials,body.payload)
            # Seed historical IDs; old payments can never satisfy a new invoice.
            engine.record_poll(provider,credentials,transactions,scope)
    except Conflict as exc:
        raise HTTPException(409,str(exc)) from None
    except Exception:
        raise HTTPException(400,'Koneksi merchant gagal. Periksa token, ID merchant/toko, dan QRIS.') from None
    return {'ok':True,'provider':provider,'scope':scope}


@app.post('/invoices',dependencies=[Depends(authorize)])
def create_invoice(body:Invoice):
    if body.provider != 'gopay' or not unit_verified:
        raise HTTPException(409, 'Satuan nominal merchant belum diverifikasi')
    try:
        return invoice_response(engine.create(body.id,body.provider,body.amount,body.payload))
    except Conflict as exc:
        raise HTTPException(409,str(exc)) from None
    except ValueError:
        raise HTTPException(422,'Invalid QRIS or amount') from None


@app.get('/invoices/{invoice_id}',dependencies=[Depends(authorize)])
def invoice_status(invoice_id:str):
    invoice=engine.invoice(invoice_id)
    if not invoice:
        raise HTTPException(404,'Invoice not found')
    if invoice['state']=='pending' and time.time()>invoice['expires_at']:
        invoice['state']='expired'
    return invoice_response(invoice)


def invoice_response(invoice):
    return {
        **invoice,
        'currency': 'IDR',
        'verified_settlement': unit_verified and invoice['state'] == 'paid',
    }
)
    payload_hash:str=Field(pattern=r'^[a-f0-9]{64}
def connect(provider:Literal['gopay','shopeepay'],body:Credentials):
    if provider != 'gopay':
        raise HTTPException(409, 'Gateway ini khusus GoPay StreetStore27')
    credentials=body.model_dump(exclude={'payload'})
    for key in ('access_token','refresh_token','token'):
        credentials[key]=getattr(body,key).get_secret_value()
    if provider=='gopay' and not credentials['access_token']:
        raise HTTPException(422,'GoPay access token required')
    if provider=='shopeepay' and (not credentials['store_id'] or not credentials['token'].startswith('B:')):
        raise HTTPException(422,'ShopeePay store ID and B: token required')
    try:
        validate_qr(body.payload)
        with provider_lock:
            credentials,transactions=fetch_transactions(provider,credentials,verify=True)
            scope=scope_for(provider,credentials)
            engine.configure(provider,scope,credentials,body.payload)
            # Seed historical IDs; old payments can never satisfy a new invoice.
            engine.record_poll(provider,credentials,transactions,scope)
    except Conflict as exc:
        raise HTTPException(409,str(exc)) from None
    except Exception:
        raise HTTPException(400,'Koneksi merchant gagal. Periksa token, ID merchant/toko, dan QRIS.') from None
    return {'ok':True,'provider':provider,'scope':scope}


@app.post('/invoices',dependencies=[Depends(authorize)])
def create_invoice(body:Invoice):
    if body.provider != 'gopay' or not unit_verified:
        raise HTTPException(409, 'Satuan nominal merchant belum diverifikasi')
    try:
        return invoice_response(engine.create(body.id,body.provider,body.amount,body.payload))
    except Conflict as exc:
        raise HTTPException(409,str(exc)) from None
    except ValueError:
        raise HTTPException(422,'Invalid QRIS or amount') from None


@app.get('/invoices/{invoice_id}',dependencies=[Depends(authorize)])
def invoice_status(invoice_id:str):
    invoice=engine.invoice(invoice_id)
    if not invoice:
        raise HTTPException(404,'Invoice not found')
    if invoice['state']=='pending' and time.time()>invoice['expires_at']:
        invoice['state']='expired'
    return invoice_response(invoice)


def invoice_response(invoice):
    return {
        **invoice,
        'currency': 'IDR',
        'verified_settlement': unit_verified and invoice['state'] == 'paid',
    }
)


@app.post('/gopay/amount-samples',dependencies=[Depends(authorize)])
def gopay_amount_samples(body:SampleRequest):
    # Exact current pair only. This read never changes approval, ledger or
    # credentials and cannot mark an invoice paid.
    with provider_lock:
        p=next((p for p in engine.providers(private=True) if p['provider']=='gopay'),None)
        if (not p or p['scope']!='gopay:'+body.merchant_id or
                hashlib.sha256(p['payload'].encode()).hexdigest()!=body.payload_hash):
            raise HTTPException(409,'Merchant atau QRIS berubah.')
        try:
            return amount_samples(p['credentials'])
        except Exception:
            raise HTTPException(503,'Sampel transaksi belum tersedia.') from None


@app.post('/providers/{provider}',dependencies=[Depends(authorize)])
def connect(provider:Literal['gopay','shopeepay'],body:Credentials):
    if provider != 'gopay':
        raise HTTPException(409, 'Gateway ini khusus GoPay StreetStore27')
    credentials=body.model_dump(exclude={'payload'})
    for key in ('access_token','refresh_token','token'):
        credentials[key]=getattr(body,key).get_secret_value()
    if provider=='gopay' and not credentials['access_token']:
        raise HTTPException(422,'GoPay access token required')
    if provider=='shopeepay' and (not credentials['store_id'] or not credentials['token'].startswith('B:')):
        raise HTTPException(422,'ShopeePay store ID and B: token required')
    try:
        validate_qr(body.payload)
        with provider_lock:
            credentials,transactions=fetch_transactions(provider,credentials,verify=True)
            scope=scope_for(provider,credentials)
            engine.configure(provider,scope,credentials,body.payload)
            # Seed historical IDs; old payments can never satisfy a new invoice.
            engine.record_poll(provider,credentials,transactions,scope)
    except Conflict as exc:
        raise HTTPException(409,str(exc)) from None
    except Exception:
        raise HTTPException(400,'Koneksi merchant gagal. Periksa token, ID merchant/toko, dan QRIS.') from None
    return {'ok':True,'provider':provider,'scope':scope}


@app.post('/invoices',dependencies=[Depends(authorize)])
def create_invoice(body:Invoice):
    if body.provider != 'gopay' or not unit_verified:
        raise HTTPException(409, 'Satuan nominal merchant belum diverifikasi')
    try:
        return invoice_response(engine.create(body.id,body.provider,body.amount,body.payload))
    except Conflict as exc:
        raise HTTPException(409,str(exc)) from None
    except ValueError:
        raise HTTPException(422,'Invalid QRIS or amount') from None


@app.get('/invoices/{invoice_id}',dependencies=[Depends(authorize)])
def invoice_status(invoice_id:str):
    invoice=engine.invoice(invoice_id)
    if not invoice:
        raise HTTPException(404,'Invoice not found')
    if invoice['state']=='pending' and time.time()>invoice['expires_at']:
        invoice['state']='expired'
    return invoice_response(invoice)


def invoice_response(invoice):
    return {
        **invoice,
        'currency': 'IDR',
        'verified_settlement': unit_verified and invoice['state'] == 'paid',
    }

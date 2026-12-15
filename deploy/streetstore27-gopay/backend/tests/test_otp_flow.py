import importlib
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

STATIC = __import__('json').loads((Path(__file__).parents[2] / 'qris-fixture.json').read_text())['static']


@pytest.fixture
def setup(tmp_path, monkeypatch):
    for key, value in {
        'GATEWAY_API_KEY': 'test-' + 'x' * 32,
        'GATEWAY_WEBHOOK_SECRET': 'test-' + 'y' * 32,
        'GATEWAY_ENCRYPTION_KEY': Fernet.generate_key().decode(),
        'GATEWAY_DB_PATH': str(tmp_path / 'gateway.db'),
        'SITE_URL': 'https://streetstore27.id',
    }.items():
        monkeypatch.setenv(key, value)
    import main
    main = importlib.reload(main)
    class FakeAuth:
        def login(self, method, **kwargs):
            if 'phone_number' in kwargs:
                assert kwargs['phone_number'] == '081234567890'
                return {'otp_token': 'private-otp-token'}
            if kwargs['otp'] != '123456':
                from qrismerchantid.core.exceptions import ApiException
                raise ApiException('bad code', code=None, payload={}, http_status=400)
            return {'access_token': 'private-access-token', 'refresh_token': 'private-refresh-token'}
    class FakeMerchants:
        def search(self, from_, size):
            return {'hits': [{'id': 'GTEST', 'merchant_name': 'TEST ONLY'}, {'id': 'GOTHER', 'merchant_name': 'Different merchant'}], 'total': 2}
    class FakeClient:
        auth = FakeAuth()
        merchants = FakeMerchants()
        client = type('Transport', (), {'close': lambda self: None})()
    monkeypatch.setattr(main.otp_flow.__class__, '_test_marker', True, raising=False)
    import otp_flow
    monkeypatch.setattr(otp_flow, 'gopay_client', lambda **kwargs: FakeClient())
    monkeypatch.setattr(otp_flow, 'fetch_transactions', lambda provider, credentials, verify=False: (credentials, []))
    return main, TestClient(main.app, raise_server_exceptions=False)


def test_browser_login_challenge_is_bound_and_secrets_stay_private(setup):
    main, client = setup
    headers = {'Authorization': 'Bearer ' + main.API_KEY}
    start = client.post('/gopay/otp/start', headers=headers,
                        json={'owner': 'admin', 'phone': '+62 81234567890', 'payload': STATIC})
    assert start.status_code == 200, start.text
    body = start.json()
    assert 'private-' not in start.text
    challenge = body['challenge_id']
    assert client.post('/gopay/otp/start', headers=headers,
                       json={'owner': 'admin', 'phone': '081234567890', 'payload': STATIC}).status_code == 429
    assert client.post('/gopay/otp/verify', headers=headers,
                       json={'owner': 'other', 'challenge_id': challenge, 'code': '123456'}).status_code == 409
    assert client.post('/gopay/otp/verify', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'code': '000000'}).status_code == 400
    assert client.post('/gopay/otp/verify', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'code': '123456'}).status_code == 200
    stores = client.post('/gopay/otp/merchants', headers=headers,
                         json={'owner': 'admin', 'challenge_id': challenge}).json()
    assert stores['stores'][0]['id'] == 'GTEST'
    assert client.post('/gopay/otp/confirm', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'merchant_id': 'WRONG', 'payload': STATIC}).status_code == 400
    assert client.post('/gopay/otp/confirm', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'merchant_id': 'GOTHER', 'payload': STATIC}).status_code == 409
    result = client.post('/gopay/otp/confirm', headers=headers,
                         json={'owner': 'admin', 'challenge_id': challenge, 'merchant_id': 'GTEST', 'payload': STATIC})
    assert result.status_code == 200, result.text
    assert 'private-' not in result.text
    assert client.post('/gopay/otp/confirm', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'merchant_id': 'GTEST', 'payload': STATIC}).status_code == 409
    assert 'private-' not in client.get('/providers', headers=headers).text


def test_expired_and_changed_qris_cannot_complete_login(setup):
    main, client = setup
    headers = {'Authorization': 'Bearer ' + main.API_KEY}
    start = client.post('/gopay/otp/start', headers=headers,
                        json={'owner': 'admin', 'phone': '81234567890', 'payload': STATIC})
    challenge = start.json()['challenge_id']
    with main.engine.db() as db:
        db.execute('UPDATE gopay_challenges SET expires_at=0 WHERE id=?', (challenge,))
    assert client.post('/gopay/otp/verify', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'code': '123456'}).status_code == 409
    with main.engine.db() as db:
        db.execute('UPDATE gopay_challenges SET expires_at=? WHERE id=?', (9999999999, challenge))
    assert client.post('/gopay/otp/verify', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'code': '123456'}).status_code == 200
    client.post('/gopay/otp/merchants', headers=headers,
                json={'owner': 'admin', 'challenge_id': challenge})
    changed = STATIC.replace('TEST ONLY', 'BEST ONLY')
    assert client.post('/gopay/otp/confirm', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'merchant_id': 'GTEST', 'payload': changed}).status_code == 409
    assert main.engine.providers() == []


def test_browser_keeps_device_and_challenge_across_sdk_clients(setup, monkeypatch, caplog):
    import json
    import httpx
    import otp_flow
    from providers import gopay_client

    main, client = setup
    monkeypatch.setattr(otp_flow, 'gopay_client', gopay_client)
    calls = []

    original_send = httpx.Client.send

    def send(http_client, request, **kwargs):
        if request.url.host == 'testserver':
            return original_send(http_client, request, **kwargs)
        body = json.loads(request.content)
        calls.append((str(request.url), request.headers['x-uniqueid'], body.get('data')))
        if len(calls) == 1:
            return httpx.Response(201, request=request, json={'data': {'otp_token': 'private-challenge'}})
        if len(calls) == 2:
            return httpx.Response(403, request=request, json={'errors': [{'code': 'private-token', 'message': 'private-details'}]})
        return httpx.Response(201, request=request, json={'access_token': 'private-access', 'refresh_token': 'private-refresh'})

    monkeypatch.setattr(httpx.Client, 'send', send)
    headers = {'Authorization': 'Bearer ' + main.API_KEY}
    start = client.post('/gopay/otp/start', headers=headers,
                        json={'owner': 'admin', 'phone': '081234567890', 'payload': STATIC})
    assert start.status_code == 200
    verify = {'owner': 'admin', 'challenge_id': start.json()['challenge_id'], 'code': '123456'}
    rejected = client.post('/gopay/otp/verify', headers=headers, json=verify)
    assert rejected.status_code == 400
    assert 'kedaluwarsa' not in rejected.text
    assert client.post('/gopay/otp/verify', headers=headers, json=verify).status_code == 200
    api = 'https://api.gobiz.co.id/goid/'
    assert [call[0] for call in calls] == [api + 'login/request', api + 'token', api + 'token']
    assert len({call[1] for call in calls}) == 1
    assert [call[2]['otp_token'] for call in calls[1:]] == ['private-challenge'] * 2
    assert all(secret not in caplog.text + rejected.text for secret in
               ('private-token', 'private-details', 'private-challenge', 'private-access', '123456'))


@pytest.mark.parametrize('upstream,expected,code', [
    (400, 400, 'UPSTREAM_REJECTED'), (401, 503, 'UPSTREAM_AUTH_DENIED'),
    (403, 503, 'UPSTREAM_AUTH_DENIED'), (422, 400, 'UPSTREAM_REJECTED'),
    (429, 429, 'UPSTREAM_RATE_LIMIT'), (500, 503, 'UPSTREAM_HTTP_ERROR'),
    (201, 503, 'UPSTREAM_INVALID_RESPONSE'),
])
def test_otp_start_reports_safe_upstream_classification(setup, monkeypatch, caplog, upstream, expected, code):
    """Do not collapse all provider rejections into a generic gateway failure."""
    import otp_flow
    from qrismerchantid.core.exceptions import ApiException

    main, client = setup

    class ErrorClient:
        def __init__(self):
            self.auth = self
            self.client = self

        def login(self, **kwargs):
            raise ApiException('private-account-detail', code='private-token',
                               payload={'otp_token': 'private-challenge'}, http_status=upstream)

        def close(self):
            pass

    monkeypatch.setattr(otp_flow, 'gopay_client', lambda **kwargs: ErrorClient())
    response = client.post('/gopay/otp/start',
                           headers={'Authorization': 'Bearer ' + main.API_KEY},
                           json={'owner': 'admin', 'phone': '081234567890', 'payload': STATIC})
    assert response.status_code == expected
    assert response.json()['detail'] == {'code': code, 'upstream_status': upstream}
    assert 'upstream_http_status=%s' % upstream in caplog.text
    assert all(secret not in caplog.text + response.text for secret in
               ('private-account-detail', 'private-token', 'private-challenge', '081234567890'))


def test_otp_start_network_error_does_not_expose_provider_body(setup, monkeypatch, caplog):
    import otp_flow

    main, client = setup

    class ErrorClient:
        def __init__(self):
            self.auth = self
            self.client = self

        def login(self, **kwargs):
            raise RuntimeError('private-provider-secret')

        def close(self):
            pass

    monkeypatch.setattr(otp_flow, 'gopay_client', lambda **kwargs: ErrorClient())
    response = client.post('/gopay/otp/start',
                           headers={'Authorization': 'Bearer ' + main.API_KEY},
                           json={'owner': 'admin', 'phone': '081234567890', 'payload': STATIC})
    assert response.status_code == 503
    assert 'error_class=RuntimeError' in caplog.text
    assert 'private-provider-secret' not in caplog.text + response.text


@pytest.mark.parametrize('mode,expected', [
    ('timeout', 'UPSTREAM_TIMEOUT'), ('network', 'UPSTREAM_NETWORK'),
    ('challenge', 'UPSTREAM_INVALID_RESPONSE'), ('constructor', 'INTERNAL_ERROR'),
])
def test_otp_start_distinguishes_failures(setup, monkeypatch, caplog, mode, expected):
    import httpx
    import otp_flow
    main, client = setup

    class FakeClient:
        def __init__(self):
            self.auth = self
            self.client = self
        def login(self, **kwargs):
            if mode == 'timeout':
                raise httpx.ReadTimeout('private-detail')
            if mode == 'network':
                raise httpx.ConnectError('private-detail')
            return {'otp_token': '', 'message': 'private-detail'}
        def close(self):
            pass

    def build(**kwargs):
        if mode == 'constructor':
            raise RuntimeError('private-detail')
        return FakeClient()

    monkeypatch.setattr(otp_flow, 'gopay_client', build)
    result = client.post('/gopay/otp/start', headers={'Authorization': 'Bearer ' + main.API_KEY},
                         json={'owner': 'admin', 'phone': '081234567890', 'payload': STATIC})
    assert result.status_code == 503
    assert result.json()['detail'] == {'code': expected}
    assert 'private-detail' not in result.text + caplog.text

def test_invalid_qris_rejected_before_provider_call(setup, monkeypatch):
    import otp_flow
    main, client = setup
    def unexpected(**kwargs):
        pytest.fail('Provider must not be called for invalid QRIS')
    monkeypatch.setattr(otp_flow, 'gopay_client', unexpected)
    result = client.post('/gopay/otp/start', headers={'Authorization': 'Bearer ' + main.API_KEY},
                         json={'owner': 'admin', 'phone': '081234567890', 'payload': 'x' * 40})
    assert result.status_code == 422
    assert result.json()['detail'] == {'code': 'INVALID_QRIS'}

def test_qris_name_difference_requires_exact_operator_binding(setup, monkeypatch):
    import hashlib
    main, client = setup
    monkeypatch.delenv('GOPAY_QRIS_NAME_OVERRIDE_BINDING', raising=False)
    headers = {'Authorization': 'Bearer ' + main.API_KEY}
    start = client.post('/gopay/otp/start', headers=headers,
                        json={'owner': 'admin', 'phone': '081234567890', 'payload': STATIC})
    assert start.status_code == 200
    challenge = start.json()['challenge_id']
    assert client.post('/gopay/otp/verify', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge, 'code': '123456'}).status_code == 200
    assert client.post('/gopay/otp/merchants', headers=headers,
                       json={'owner': 'admin', 'challenge_id': challenge}).status_code == 200
    body = {'owner': 'admin', 'challenge_id': challenge, 'merchant_id': 'GOTHER', 'payload': STATIC}
    def binding(merchant, payload):
        return hashlib.sha256(('gopay:' + merchant + ':' + hashlib.sha256(payload.encode()).hexdigest()).encode()).hexdigest()
    for wrong in ('', binding('GTEST', STATIC), binding('GOTHER', STATIC + 'changed')):
        monkeypatch.setenv('GOPAY_QRIS_NAME_OVERRIDE_BINDING', wrong)
        assert client.post('/gopay/otp/confirm', headers=headers, json=body).status_code == 409
        assert main.engine.providers() == []
    monkeypatch.setenv('GOPAY_QRIS_NAME_OVERRIDE_BINDING', binding('GOTHER', STATIC))
    assert client.post('/gopay/otp/confirm', headers=headers, json={**body, 'merchant_id': 'UNLISTED'}).status_code == 400
    assert client.post('/gopay/otp/confirm', headers=headers, json={**body, 'payload': STATIC + 'changed'}).status_code == 409
    assert main.engine.providers() == []
    result = client.post('/gopay/otp/confirm', headers=headers, json=body)
    assert result.status_code == 200
    assert result.json() == {'ok': True, 'merchant_id': 'GOTHER'}
    assert main.engine.providers()[0]['scope'] == 'gopay:GOTHER'
    assert client.post('/gopay/otp/confirm', headers=headers, json=body).status_code == 409

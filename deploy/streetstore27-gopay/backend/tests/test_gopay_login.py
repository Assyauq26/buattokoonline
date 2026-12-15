from unittest.mock import Mock
import httpx
import pytest

import gopay_login as login
from test_engine import STATIC


@pytest.mark.parametrize("status,expected", [(201, "challenge"), (403, "HTTP 403"), (429, "HTTP 429"), (503, "HTTP 503")])
def test_request_otp_uses_installed_sdk_without_disclosing_provider_data(monkeypatch, status, expected):
    def synthetic_response(_client, request, **kwargs):
        assert str(request.url) == "https://portal.gofoodmerchant.co.id/goid/login/request"
        body = {"data": {"otp_token": "challenge"}} if status == 201 else {"message": "private-provider-detail"}
        return httpx.Response(status, request=request, json=body)

    monkeypatch.setattr(httpx.Client, "send", synthetic_response)
    client = login.gopay_client(timeout=15, max_retries=0)
    try:
        if status == 201:
            assert login.otp_exchange(client, "Meminta OTP", phone_number="081234567890")["otp_token"] == expected
        else:
            with pytest.raises(login.SetupError, match=expected) as error:
                login.otp_exchange(client, "Meminta OTP", phone_number="081234567890")
            assert "Meminta OTP" in str(error.value)
            assert "private-provider-detail" not in str(error.value)
            assert "081234567890" not in str(error.value)
    finally:
        client.client.close()


def test_sdk_verifies_and_refreshes_on_portal_host(monkeypatch):
    requests = []
    def response(_client, request, **kwargs):
        import json
        requests.append((str(request.url), json.loads(request.content)))
        return httpx.Response(201, request=request, json={"access_token": "new-access", "refresh_token": "new-refresh"})
    monkeypatch.setattr(httpx.Client, "send", response)
    client = login.gopay_client(timeout=15, max_retries=0)
    try:
        result = login.otp_exchange(client, "Memverifikasi OTP", otp="123456", otp_token="challenge")
        assert result["access_token"] == "new-access"
        client.auth.refresh_session()
        assert [url for url, body in requests] == ["https://portal.gofoodmerchant.co.id/goid/token"] * 2
        assert requests[0][1]["data"] == {"otp": "123456", "otp_token": "challenge"}
        assert requests[1][1]["data"] == {"refresh_token": "new-refresh"}
    finally:
        client.client.close()


def test_verify_timeout_does_not_reveal_code_or_challenge():
    client = Mock()
    client.auth.login.side_effect = httpx.ReadTimeout("sensitive-provider-context")
    with pytest.raises(login.SetupError, match="Memverifikasi OTP: waktu tunggu") as error:
        login.otp_exchange(client, "Memverifikasi OTP", otp="123456", otp_token="challenge")
    assert all(value not in str(error.value) for value in ("sensitive-provider-context", "123456", "challenge"))


@pytest.fixture
def owner(monkeypatch):
    sdk = Mock()
    sdk.auth.login.side_effect = [{"otp_token": "challenge"}, {"access_token": "access-test", "refresh_token": "refresh-test"}]
    sdk.merchants.search.return_value = {"total": 2, "hits": [
        {"id": "GA", "merchant_name": "Toko A"}, {"id": "GB", "merchant_name": "Toko B"}]}
    monkeypatch.setattr(login, "gopay_client", lambda **kwargs: sdk)
    monkeypatch.setattr(login, "saved_qris", lambda: STATIC)
    monkeypatch.setattr(login.getpass, "getpass", lambda prompt: "123456")
    monkeypatch.setenv("GATEWAY_API_KEY", "test-key")
    post = Mock()
    post.return_value.json.return_value = {"ok": True}
    monkeypatch.setattr(login.httpx, "post", post)
    return sdk, post


@pytest.mark.parametrize("confirmation,changes", [("YA", True), ("batal", False)])
def test_owner_selects_and_confirms_store(owner, monkeypatch, capsys, confirmation, changes):
    sdk, post = owner
    answers = iter(["081234567890", "2", confirmation])
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    if changes:
        login.connect()
        sdk.auth.login.assert_any_call(method="otp", phone_number="081234567890")
        sdk.auth.login.assert_any_call(method="otp", otp="123456", otp_token="challenge")
        post.assert_called_once()
        assert post.call_args.args[0] == "http://127.0.0.1:8080/providers/gopay"
        assert post.call_args.kwargs["json"]["merchant_id"] == "GB"
    else:
        with pytest.raises(login.SetupError): login.connect()
        post.assert_not_called()
    sdk.client.close.assert_called_once()
    output = capsys.readouterr()
    for secret in ["123456", "access-test", "refresh-test", "challenge"]:
        assert secret not in output.out + output.err


def test_changed_qris_aborts_before_install(owner, monkeypatch):
    sdk, post = owner
    answers = iter(["081234567890", "1", "YA"])
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    payloads = iter([STATIC, "changed"])
    monkeypatch.setattr(login, "saved_qris", lambda: next(payloads))
    with pytest.raises(login.SetupError, match="berubah"): login.connect()
    post.assert_not_called()

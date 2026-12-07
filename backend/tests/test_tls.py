"""HTTPS for phones: the /ca.cer profile download and the http + https server configs."""

from fastapi.testclient import TestClient

from app import serve, tls
from app.main import app

PEM = "-----BEGIN CERTIFICATE-----\nAAEC\n-----END CERTIFICATE-----\n"


def test_ca_cer_missing_without_a_local_ca(monkeypatch):
    monkeypatch.delenv(tls.CA_ENV, raising=False)
    assert TestClient(app).get("/ca.cer").status_code == 404


def test_ca_cer_serves_der_without_login(tmp_path, monkeypatch):
    ca = tmp_path / "rootCA.pem"
    ca.write_text(PEM, encoding="ascii")
    monkeypatch.setenv(tls.CA_ENV, str(ca))
    r = TestClient(app).get("/ca.cer")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/x-x509-ca-cert"
    assert r.content == b"\x00\x01\x02"


def test_http_only_without_a_cert():
    cfgs = serve.configs(serve.Options(port=8000, https_port=8443))
    assert [(c.port, c.ssl_certfile) for c in cfgs] == [(8000, None)]


def test_https_beside_http_runs_lifespan_once():
    cfgs = serve.configs(serve.Options(port=8000, https_port=8443, certfile="c.pem",
                                       keyfile="k.pem"))
    assert [(c.port, c.ssl_certfile, c.lifespan) for c in cfgs] == [
        (8000, None, "auto"), (8443, "c.pem", "off")]

"""HTTPS listener for the Supabase OAuth redirect.

Supabase requires an https redirect on the OAuth app. The Flow API stays on
http://127.0.0.1:8470. When the registered redirect is a loopback https URL,
this listener accepts only that callback and forwards it to the API.
"""

from __future__ import annotations

import datetime
import ipaddress
import logging
import os
import ssl
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

from app.config import DATA_DIR, ensure_dir, get_settings

logger = logging.getLogger(__name__)

_LOOPBACK = {"127.0.0.1", "localhost"}
_CA_CN = "Flow Local Callback CA"


def callback_ca_path() -> Path:
    return DATA_DIR / "certs" / "oauth-ca.crt"


def _cert_dir() -> Path:
    return ensure_dir(DATA_DIR / "certs")


def _name(common_name: str) -> x509.Name:
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])


def _write_key(path: Path, key: rsa.RSAPrivateKey) -> None:
    path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.TraditionalOpenSSL,
            serialization.NoEncryption(),
        )
    )


def _write_cert(path: Path, cert: x509.Certificate) -> None:
    path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))


def _usable(ca_cert: Path, leaf_cert: Path, leaf_key: Path) -> bool:
    try:
        leaf = x509.load_pem_x509_certificate(leaf_cert.read_bytes())
        ca = x509.load_pem_x509_certificate(ca_cert.read_bytes())
        key = serialization.load_pem_private_key(leaf_key.read_bytes(), password=None)
    except (OSError, ValueError):
        return False
    now = datetime.datetime.now(datetime.timezone.utc)
    if leaf.not_valid_after_utc <= now or ca.not_valid_after_utc <= now:
        return False
    try:
        san = leaf.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
    except x509.ExtensionNotFound:
        return False
    names = set(san.get_values_for_type(x509.DNSName))
    ips = {str(item) for item in san.get_values_for_type(x509.IPAddress)}
    if "localhost" not in names or "127.0.0.1" not in ips:
        return False
    return leaf.public_key().public_numbers() == key.public_key().public_numbers()


def ensure_callback_cert() -> tuple[Path, Path]:
    folder = _cert_dir()
    ca_key_path = folder / "oauth-ca.key"
    ca_cert_path = folder / "oauth-ca.crt"
    leaf_key_path = folder / "oauth-callback.key"
    leaf_cert_path = folder / "oauth-callback.crt"
    if ca_key_path.is_file() and _usable(ca_cert_path, leaf_cert_path, leaf_key_path):
        return leaf_cert_path, leaf_key_path

    now = datetime.datetime.now(datetime.timezone.utc)
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ca_name = _name(_CA_CN)
    ca_cert = (
        x509.CertificateBuilder()
        .subject_name(ca_name)
        .issuer_name(ca_name)
        .public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=3650))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=True,
                crl_sign=True,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(ca_key, hashes.SHA256())
    )
    leaf_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    leaf_cert = (
        x509.CertificateBuilder()
        .subject_name(_name("127.0.0.1"))
        .issuer_name(ca_name)
        .public_key(leaf_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=825))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=True,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .add_extension(
            x509.SubjectAlternativeName(
                [
                    x509.DNSName("localhost"),
                    x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
                ]
            ),
            critical=False,
        )
        .sign(ca_key, hashes.SHA256())
    )
    _write_key(ca_key_path, ca_key)
    _write_cert(ca_cert_path, ca_cert)
    _write_key(leaf_key_path, leaf_key)
    _write_cert(leaf_cert_path, leaf_cert)
    return leaf_cert_path, leaf_key_path


def _handler(api_origin: str) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def do_GET(self) -> None:  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path != "/api/cloud-link/callback":
                self._reply(404, b"Not found", "text/plain; charset=utf-8")
                return
            try:
                response = httpx.get(f"{api_origin}{self.path}", timeout=60, follow_redirects=False)
            except httpx.HTTPError:
                self._reply(502, b"Flow could not reach its own API.", "text/plain; charset=utf-8")
                return
            body = response.content
            self.send_response(response.status_code)
            content_type = response.headers.get("content-type")
            if content_type:
                self.send_header("Content-Type", content_type)
            location = response.headers.get("location")
            if location:
                self.send_header("Location", location)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)

        def _reply(self, status: int, body: bytes, content_type: str) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, fmt: str, *args) -> None:
            logger.info("OAuth callback https request")

    return Handler


def start_local_https_callback() -> None:
    try:
        _start_local_https_callback()
    except OSError as exc:
        logger.error("OAuth callback certificate was not created (%s)", exc)
        print(f"OAuth callback certificate was not created: {exc}", flush=True)


def _start_local_https_callback() -> None:
    settings = get_settings()
    parsed = urlparse(settings.supabase_oauth_redirect_uri)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or host not in _LOOPBACK or not parsed.port:
        logger.info("OAuth redirect is not a local https URL, so no callback listener was started")
        return
    raw_port = (os.environ.get("LEDGERFLOW_PORT") or "8470").strip() or "8470"
    api_port = int(raw_port) if raw_port.isdigit() else 8470
    cert, key = ensure_callback_cert()
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(certfile=str(cert), keyfile=str(key))

    class Server(ThreadingHTTPServer):
        allow_reuse_address = True

    try:
        httpd = Server(("127.0.0.1", parsed.port), _handler(f"http://127.0.0.1:{api_port}"))
    except OSError as exc:
        logger.error("OAuth HTTPS callback could not bind 127.0.0.1:%s (%s)", parsed.port, exc)
        print(f"OAuth HTTPS callback could not bind 127.0.0.1:{parsed.port}: {exc}", flush=True)
        return
    httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
    threading.Thread(target=httpd.serve_forever, name="oauth-callback-https", daemon=True).start()
    message = f"OAuth callback listening on https://127.0.0.1:{parsed.port}/api/cloud-link/callback"
    logger.info(message)
    print(message, flush=True)

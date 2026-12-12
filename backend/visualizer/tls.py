"""The certificate that remote access is served with.

With remote access on, other computers reach the server over HTTPS, so the token and everything else (code, AI keys
being saved) never cross the network in plain text. The certificate is self-signed and made on first use; clients
trust it by its fingerprint, which the settings page, `serve.py status` and /api/server show. The fingerprint has the
same form as Electron's (sha256/ + base64 of the SHA-256 of the DER certificate), so the app can compare them directly.
"""

from __future__ import annotations

import base64
import datetime
import hashlib
import ipaddress
import os
import ssl
from pathlib import Path

CERT_NAME = "remote-cert.pem"
KEY_NAME = "remote-key.pem"


def tls_dir(config_dir: str) -> Path:
    return Path(config_dir) / "tls"


def cert_paths(config_dir: str) -> tuple[Path, Path]:
    d = tls_dir(config_dir)
    return d / CERT_NAME, d / KEY_NAME


def fingerprint_of_pem(pem: str) -> str:
    der = ssl.PEM_cert_to_DER_cert(pem)
    return "sha256/" + base64.b64encode(hashlib.sha256(der).digest()).decode("ascii")


def current_fingerprint(config_dir: str) -> str | None:
    """The fingerprint of the certificate remote access uses, or None before one was made."""
    cert, _ = cert_paths(config_dir)
    try:
        return fingerprint_of_pem(cert.read_text(encoding="ascii"))
    except (OSError, ValueError):
        return None


def _write_private(path: Path, data: bytes) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)


def ensure_certificate(config_dir: str, name: str = "Codeville Server", hosts: list[str] | None = None) -> tuple[Path, Path]:
    """Returns (certificate, key), making a self-signed pair the first time. The same pair is kept afterwards, so
    the fingerprint clients pinned stays valid until the files are deleted."""
    cert, key = cert_paths(config_dir)
    if cert.exists() and key.exists():
        return cert, key

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID

    private = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, (name or "Codeville Server")[:60])])
    alt: list[x509.GeneralName] = [x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]
    for h in hosts or []:
        try:
            ip = ipaddress.ip_address(h)
        except ValueError:
            continue
        if not ip.is_unspecified and ip != ipaddress.ip_address("127.0.0.1"):
            alt.append(x509.IPAddress(ip))
    now = datetime.datetime.now(datetime.timezone.utc)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(private.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=3650))
        .add_extension(x509.SubjectAlternativeName(alt), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(private, hashes.SHA256())
    )
    cert.parent.mkdir(parents=True, exist_ok=True)
    _write_private(key, private.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                              serialization.NoEncryption()))
    _write_private(cert, certificate.public_bytes(serialization.Encoding.PEM))
    return cert, key


def server_context(cert: Path, key: Path) -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(str(cert), str(key))
    return ctx

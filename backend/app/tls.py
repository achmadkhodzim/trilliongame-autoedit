"""HTTPS for phones on the shop Wi-Fi. iPhone browsers only offer Save to Photos (share with a
file), the Clipboard API and a real installed PWA on a secure page, and plain http on a LAN
address is not one. scripts/dashboard.ps1 issues a certificate from a local mkcert CA and points
AUTOEDITAFF_CA_CERT at that CA's public certificate, which phones install once from /ca.cer."""

from __future__ import annotations

import os
import ssl
from pathlib import Path

CA_ENV = "AUTOEDITAFF_CA_CERT"


def ca_der() -> bytes | None:
    """The local CA's public certificate in DER form (what iOS installs as a profile), or None
    when the dashboard runs without one."""
    p = os.environ.get(CA_ENV, "").strip()
    if not p or not Path(p).is_file():
        return None
    return ssl.PEM_cert_to_DER_cert(Path(p).read_text(encoding="ascii"))

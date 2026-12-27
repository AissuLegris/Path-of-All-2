"""Sign the update archive with the project's Ed25519 key (base64 in the UPDATE_SIGNING_KEY secret).

Writes <archive>.sig (base64 signature). The app (backend/app/updater.py) installs an update only
when this signature matches its built-in public key.
"""
from __future__ import annotations

import base64
import os
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))


def main() -> int:
    archive = Path(sys.argv[1])
    secret = os.environ.get("UPDATE_SIGNING_KEY", "").strip()
    if not secret:
        print("UPDATE_SIGNING_KEY is not set: add it in GitHub > Settings > Secrets > Actions.", file=sys.stderr)
        return 1
    key = Ed25519PrivateKey.from_private_bytes(base64.b64decode(secret))
    data = archive.read_bytes()
    signature = base64.b64encode(key.sign(data)).decode()
    archive.with_name(archive.name + ".sig").write_text(signature + "\n", encoding="ascii")
    # The key must be the one the app trusts, or nobody could install this update
    from app.updater import UPDATE_PUBLIC_KEY_B64, verify_update_signature

    pub = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    if base64.b64encode(pub).decode() != UPDATE_PUBLIC_KEY_B64:
        print("UPDATE_SIGNING_KEY does not match UPDATE_PUBLIC_KEY_B64 in backend/app/updater.py.", file=sys.stderr)
        return 1
    verify_update_signature(data, signature)
    print(f"Signed {archive.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

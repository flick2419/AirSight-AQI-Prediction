"""Track generated datasets so legacy results are not silently certified."""
import hashlib
import json

PROTOCOL = "time-safe-v1"


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def metadata_path(path):
    return path.with_suffix(".integrity.json")


def current(path):
    try:
        meta = json.loads(metadata_path(path).read_text(encoding="utf-8"))
        return (isinstance(meta, dict) and meta.get("protocol") == PROTOCOL
                and meta.get("sha256") == digest(path))
    except (OSError, ValueError):
        return False


def record(path, verified):
    if not verified:
        metadata_path(path).unlink(missing_ok=True)
        return
    metadata_path(path).write_text(json.dumps({
        "protocol": PROTOCOL, "sha256": digest(path)
    }), encoding="utf-8")

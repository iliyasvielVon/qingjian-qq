"""Settings for the loopback web portal and its local OneBot gateway."""
import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit


PORT = int(os.environ.get("QINGJIAN_PORT", "17868"))
if not 1 <= PORT <= 65535:
    raise ValueError("QINGJIAN_PORT must be between 1 and 65535")

url = urlsplit(os.environ.get("ONEBOT_WS_URL", "ws://127.0.0.1:3001/"))
if (url.scheme not in {"ws", "wss"} or url.hostname not in {"localhost", "127.0.0.1", "::1"}
        or url.username is not None or url.password is not None or url.query or url.fragment):
    raise ValueError("ONEBOT_WS_URL must be a local WebSocket endpoint without credentials or query")
GATEWAY_HOST = "127.0.0.1" if url.hostname == "localhost" else url.hostname
GATEWAY_PORT = url.port or (443 if url.scheme == "wss" else 80)
authority = f"[::1]:{GATEWAY_PORT}" if GATEWAY_HOST == "::1" else f"{GATEWAY_HOST}:{GATEWAY_PORT}"
UPSTREAM = urlunsplit((url.scheme, authority, url.path or "/", "", ""))
GATEWAY_HTTP = urlunsplit(("https" if url.scheme == "wss" else "http", authority, "", "", ""))
HOSTS = {f"{name}:{PORT}" for name in ("localhost", "127.0.0.1")}
if PORT == 80:
    HOSTS.update(("localhost", "127.0.0.1"))

config_dir = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "qingjian-qq"
TOKEN_FILE = Path(os.environ.get("ONEBOT_TOKEN_FILE") or config_dir / "onebot.token").expanduser()
DATA_DIR = Path(os.environ.get("QINGJIAN_DATA_DIR")
                or Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "qingjian-qq").expanduser()


def gateway_headers():
    token = os.environ.get("ONEBOT_ACCESS_TOKEN", "").strip()
    if not token:
        try:
            with TOKEN_FILE.open(encoding="ascii") as file:
                token = file.read(4097).strip()
        except FileNotFoundError:
            token = ""
    if len(token) > 4096 or any(not 33 <= ord(char) <= 126 for char in token):
        raise ValueError("Invalid OneBot access token")
    return {"Authorization": "Bearer " + token} if token else {}

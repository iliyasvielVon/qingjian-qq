"""Private per-account, per-group chat scenery for the local QQ portal."""
import asyncio
import hashlib
from io import BytesIO
import re
import sqlite3
from contextlib import closing
from pathlib import Path

from aiohttp import web
from PIL import Image

from settings import DATA_DIR


PRESETS = {"default"}
MAX_UPLOAD = 2 * 1024 * 1024
BACKGROUND_SESSIONS = web.AppKey("background_sessions", dict)


def validate_webp(data):
    if (len(data) < 30 or data[:4] != b"RIFF" or data[8:12] != b"WEBP"
            or int.from_bytes(data[4:8], "little") + 8 != len(data)
            or (data[12:16] == b"VP8X" and data[20] & 2)):
        return False
    try:
        with Image.open(BytesIO(data), formats=["WEBP"]) as image:
            if image.n_frames != 1 or not (1 <= image.width <= 2560 and 1 <= image.height <= 2560):
                return False
            image.load()
            return True
    except (OSError, ValueError, Image.DecompressionBombError):
        return False



class GroupBackgrounds:
    def __init__(self, directory):
        self.db_file = Path(directory) / "groups.sqlite3"
        self.upload_slots = asyncio.Semaphore(2)

    def access(self, account, group, choice=None, picture=None, revision=None):
        with closing(sqlite3.connect(self.db_file, timeout=5)) as conn, conn:
            conn.execute("""CREATE TABLE IF NOT EXISTS backgrounds (
                account TEXT NOT NULL, chat TEXT NOT NULL, choice TEXT NOT NULL,
                revision TEXT, image BLOB, PRIMARY KEY(account, chat))""")
            key = (account, group)
            if revision is not None:
                row = conn.execute("SELECT image FROM backgrounds WHERE account=? AND chat=? AND revision=?",
                                   (*key, revision)).fetchone()
                return row[0] if row else None
            if choice == "default":
                conn.execute("DELETE FROM backgrounds WHERE account=? AND chat=?", key)
            elif choice is not None:
                digest = hashlib.sha256(picture).hexdigest() if picture else None
                conn.execute("INSERT OR REPLACE INTO backgrounds VALUES (?, ?, ?, ?, ?)",
                             (*key, choice, digest, picture))
            row = conn.execute("SELECT choice, revision FROM backgrounds WHERE account=? AND chat=?", key).fetchone()
        result = {"choice": row[0] if row else "default"}
        if row and row[0] == "custom":
            result["url"] = f"/api/group-background/{group}/image?v={row[1]}"
        return result

    @staticmethod
    def key(request):
        tokens = request.headers.getall("X-Qingjian-Session", [])
        session = request.app[BACKGROUND_SESSIONS].get(tokens[0]) if len(tokens) == 1 else None
        group = request.match_info["group"]
        if not session or not session.background_account or group not in session.background_groups:
            raise web.HTTPForbidden()
        if request.method in ("POST", "PUT") and request.headers.getall("Origin", []) != ["http://" + request.host]:
            raise web.HTTPForbidden()
        return session.background_account, group

    async def settings(self, request):
        key = self.key(request)
        choice = picture = None
        if request.method == "POST":
            if request.content_type != "application/json":
                raise web.HTTPUnsupportedMediaType()
            try:
                payload = await request.clone(client_max_size=1024).json()
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            choice = payload.get("choice") if isinstance(payload, dict) else None
            if not isinstance(choice, str) or choice not in PRESETS:
                raise web.HTTPBadRequest()
        elif request.method == "PUT":
            if request.content_type != "image/webp":
                raise web.HTTPUnsupportedMediaType()
            async with self.upload_slots:
                picture = await request.clone(client_max_size=MAX_UPLOAD + 1).read()
                if len(picture) > MAX_UPLOAD:
                    raise web.HTTPRequestEntityTooLarge(max_size=MAX_UPLOAD, actual_size=len(picture))
                if not await asyncio.to_thread(validate_webp, picture):
                    raise web.HTTPBadRequest(text="Invalid or oversized WebP image")
            choice = "custom"
        if self.key(request) != key:
            raise web.HTTPForbidden()
        result = await asyncio.to_thread(self.access, *key, choice, picture)
        return web.json_response(result)

    async def image(self, request):
        key = self.key(request)
        revision = request.query.get("v", "")
        if not re.fullmatch("[0-9a-f]{64}", revision):
            raise web.HTTPNotFound()
        image = await asyncio.to_thread(self.access, *key, revision=revision)
        if image is None:
            raise web.HTTPNotFound()
        return web.Response(body=image, content_type="image/webp")


def register_backgrounds(app):
    DATA_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    store = GroupBackgrounds(DATA_DIR)
    route = r"/api/group-background/{group:[1-9][0-9]{0,15}}"
    app[BACKGROUND_SESSIONS] = {}
    app.router.add_get(route + "/image", store.image)
    app.router.add_get(route, store.settings)
    app.router.add_post(route, store.settings)
    app.router.add_put(route, store.settings)

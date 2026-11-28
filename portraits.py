"""Per-account, per-group artwork for the visual-novel view."""
import asyncio
import hashlib
import re
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from aiohttp import web

from settings import DATA_DIR

from group_backgrounds import BACKGROUND_SESSIONS, GroupBackgrounds, MAX_UPLOAD, validate_webp


PRESETS = {"default"}


class Portraits:
    def __init__(self, directory, fetch_members):
        self.database = Path(directory) / "portraits.sqlite3"
        self.fetch_members = fetch_members
        self.upload_slots = asyncio.Semaphore(2)

    @contextmanager
    def connection(self):
        with closing(sqlite3.connect(self.database, timeout=5)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS portraits (
                account TEXT NOT NULL, chat TEXT NOT NULL, member TEXT NOT NULL,
                choice TEXT NOT NULL, revision TEXT, image BLOB,
                PRIMARY KEY(account, chat, member))""")
            yield db

    @staticmethod
    def setting(group, member, choice, revision=None):
        result = {"choice": choice}
        if choice == "custom":
            result["url"] = f"/api/group/{group}/portraits/{member}/image?v={revision}"
        return result

    @staticmethod
    def key(request):
        return GroupBackgrounds.key(request)

    def list_choices(self, key):
        with self.connection() as db:
            rows = db.execute("SELECT member, choice, revision FROM portraits WHERE account=? AND chat=?", key)
            return {member: self.setting(key[1], member, choice, revision) for member, choice, revision in rows}

    def store(self, key, member, choice, picture):
        revision = hashlib.sha256(picture).hexdigest() if picture else None
        with self.connection() as db:
            args = (*key, member)
            if choice == "default":
                db.execute("DELETE FROM portraits WHERE account=? AND chat=? AND member=?", args)
            else:
                db.execute("INSERT OR REPLACE INTO portraits VALUES (?, ?, ?, ?, ?, ?)",
                           (*args, choice, revision, picture))
        return self.setting(key[1], member, choice, revision)

    def read_image(self, key, member, revision):
        with self.connection() as db:
            row = db.execute("""SELECT image FROM portraits
                WHERE account=? AND chat=? AND member=? AND revision=?""", (*key, member, revision)).fetchone()
            return row[0] if row else None

    async def roster(self, request, key):
        session = request.app[BACKGROUND_SESSIONS][request.headers["X-Qingjian-Session"]]
        roster = await self.fetch_members(session, key[1])
        if self.key(request) != key:
            raise web.HTTPForbidden()
        return roster

    async def members(self, request):
        key = self.key(request)
        roster = await self.roster(request, key)
        if self.key(request) != key:
            raise web.HTTPForbidden()
        return web.json_response({"members": [{"id": number, **(info if isinstance(info, dict) else {"name": info})}
                                              for number, info in roster.items()]})

    async def listing(self, request):
        key = self.key(request)
        settings = await asyncio.to_thread(self.list_choices, key)
        if self.key(request) != key:
            raise web.HTTPForbidden()
        return web.json_response({"portraits": settings})

    async def update(self, request):
        key = self.key(request)
        member = request.match_info["member"]
        if member not in await self.roster(request, key):
            raise web.HTTPNotFound()
        picture = None
        if request.method == "POST":
            if request.content_type != "application/json":
                raise web.HTTPUnsupportedMediaType()
            try:
                body = await request.clone(client_max_size=1024).json()
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            choice = body.get("choice") if isinstance(body, dict) else None
            if not isinstance(choice, str) or choice not in PRESETS:
                raise web.HTTPBadRequest()
        else:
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
        setting = await asyncio.to_thread(self.store, key, member, choice, picture)
        return web.json_response(setting)

    async def image(self, request):
        key = self.key(request)
        revision = request.query.get("v", "")
        if not re.fullmatch("[0-9a-f]{64}", revision):
            raise web.HTTPNotFound()
        data = await asyncio.to_thread(self.read_image, key, request.match_info["member"], revision)
        if data is None:
            raise web.HTTPNotFound()
        if self.key(request) != key:
            raise web.HTTPForbidden()
        return web.Response(body=data, content_type="image/webp")


def register_portraits(app, fetch_members):
    portraits = Portraits(DATA_DIR, fetch_members)
    group = r"/api/group/{group:[1-9][0-9]{0,15}}"
    member = group + r"/portraits/{member:[1-9][0-9]{0,15}}"
    app.router.add_get(group + "/members", portraits.members)
    app.router.add_get(group + "/portraits", portraits.listing)
    app.router.add_get(member + "/image", portraits.image)
    app.router.add_post(member, portraits.update)
    app.router.add_put(member, portraits.update)

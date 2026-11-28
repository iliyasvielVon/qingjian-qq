"""One-use outgoing attachments scoped to the logged-in browser and QQ conversation."""
import asyncio
import base64
import json
import re
import secrets
from dataclasses import dataclass
from urllib.parse import unquote

from aiohttp import BodyPartReader, web

from group_backgrounds import BACKGROUND_SESSIONS


MIB = 1024 * 1024
LIMITS = {"image": 30 * MIB, "record": 20 * MIB, "video": 32 * MIB, "file": 32 * MIB}
MESSAGE_LIMIT = 32 * MIB
STAGED_LIMIT = 64 * MIB
TTL = 300
CHAT = re.compile(r"([ug]):([1-9][0-9]{0,15})\Z")
HANDLE = re.compile(r"[0-9a-f]{48}\Z")
UPLOADS = web.AppKey("outgoing_attachments", object)


def positive_id(value):
    return (type(value) in (int, str) and re.fullmatch(r"[1-9][0-9]{0,15}", str(value))
            and int(value) <= 2**53 - 1)


def message_id(value):
    return (type(value) in (int, str) and re.fullmatch(r"-?[1-9][0-9]{0,15}", str(value))
            and abs(int(value)) <= 2**53 - 1)


def allowed_chat(session, chat):
    match = CHAT.fullmatch(chat) if isinstance(chat, str) else None
    if not match or not positive_id(match[2]) or session.closed or not session.background_account:
        return False
    contacts = session.background_groups if match[1] == "g" else session.background_friends
    return match[2] in contacts


def clean_parts(parts, chat, session):
    if not isinstance(parts, list) or not 1 <= len(parts) <= 64:
        raise ValueError()
    clean = []
    used = set()
    text_size = 0
    reply = False
    content = False
    for part in parts:
        data = part.get("data") if isinstance(part, dict) else None
        if not isinstance(data, dict):
            raise ValueError()
        kind = part.get("type")
        if kind == "text":
            text = data.get("text")
            if not isinstance(text, str):
                raise ValueError()
            text_size += len(text)
            if text_size > 10000:
                raise ValueError()
            content |= bool(text.strip())
            fields = {"text": text}
        elif kind == "reply":
            key = data.get("id")
            if reply or not message_id(key) or not session or session.seen_messages.get(str(key)) != chat:
                raise ValueError()
            reply = True
            fields = {"id": str(key)}
        elif kind == "at":
            target = data.get("qq")
            if not chat.startswith("g:") or not positive_id(target):
                raise ValueError()
            fields = {"qq": str(target)}
            content = True
        elif kind == "face":
            number = data.get("id")
            if type(number) not in (str, int) or not re.fullmatch(r"[0-9]{1,6}", str(number)) or int(number) > 100000:
                raise ValueError()
            fields = {"id": int(number)}
            content = True
        elif isinstance(kind, str) and kind in LIMITS:
            key = data.get("upload")
            if (not isinstance(key, str) or not HANDLE.fullmatch(key) or key in used
                    or len(used) >= 20 or (kind != "image" and len(parts) != 1)):
                raise ValueError()
            used.add(key)
            fields = {"upload": key}
            content = True
        elif kind in ("dice", "rps"):
            fields = {}
            content = True
        else:
            raise ValueError()
        clean.append({"type": kind, "data": fields})
    if not content:
        raise ValueError()
    return clean


@dataclass
class Attachment:
    owner: str
    account: str
    chat: str
    kind: str
    name: str
    body: bytearray
    expiry: asyncio.TimerHandle


class OutgoingUploads:
    def __init__(self):
        self.entries = {}
        self.size = 0
        self.readers = asyncio.Semaphore(2)
        self.sender = asyncio.Semaphore(1)

    def remove(self, key):
        item = self.entries.pop(key, None)
        if item:
            item.expiry.cancel()
            self.size -= len(item.body)
        return item

    def forget(self, session):
        for key, item in list(self.entries.items()):
            if item.owner == session.background_key:
                self.remove(key)

    def store(self, session, chat, kind, name, body):
        if not allowed_chat(session, chat):
            raise web.HTTPForbidden()
        if (len(self.entries) >= 64 or self.size + len(body) > STAGED_LIMIT or
                sum(item.owner == session.background_key for item in self.entries.values()) >= 12):
            raise web.HTTPTooManyRequests(text="附件暂存区已满，请先发送或移除已有附件。")
        key = secrets.token_hex(24)
        expiry = asyncio.get_running_loop().call_later(TTL, self.remove, key)
        self.entries[key] = Attachment(session.background_key, session.background_account, chat, kind, name, body, expiry)
        self.size += len(body)
        return key

    def claim(self, session, chat, parts):
        result = {}
        if not allowed_chat(session, chat):
            raise ValueError()
        for part in parts:
            key = part["data"].get("upload")
            if not key:
                continue
            item = self.entries.get(key)
            if (not item or item.owner != session.background_key or item.account != session.background_account
                    or item.chat != chat or item.kind != part["type"] or key in result):
                raise ValueError()
            result[key] = item
        if sum(len(item.body) for item in result.values()) > MESSAGE_LIMIT:
            raise ValueError()
        for key in result:
            self.remove(key)
        return result


def media_packet(command, attachments):
    """Build the large gateway packet off the event loop; no browser paths or URLs are accepted."""
    parts = []
    for part in command["params"]["message"]:
        key = part["data"].get("upload")
        if key:
            item = attachments[key]
            part = {"type": part["type"], "data": {"file": "base64://" + base64.b64encode(item.body).decode("ascii"), "name": item.name}}
        parts.append(part)
    command = {**command, "params": {**command["params"], "message": parts}}
    return json.dumps(command, separators=(",", ":"), ensure_ascii=False)


def owner(request):
    if request.headers.getall("Origin", []) != ["http://" + request.host]:
        raise web.HTTPForbidden()
    tokens = request.headers.getall("X-Qingjian-Session", [])
    session = request.app[BACKGROUND_SESSIONS].get(tokens[0]) if len(tokens) == 1 else None
    if not session or session.closed or not session.background_account:
        raise web.HTTPForbidden()
    return session


async def read_form(request):
    if request.content_type != "multipart/form-data":
        raise web.HTTPUnsupportedMediaType()
    if request.content_length is not None and request.content_length > MESSAGE_LIMIT + 32768:
        raise web.HTTPRequestEntityTooLarge(max_size=MESSAGE_LIMIT, actual_size=request.content_length)
    reader = await request.multipart()
    fields = {}
    name = ""
    body = bytearray()
    while (part := await reader.next()) is not None:
        if not isinstance(part, BodyPartReader) or part.name not in ("kind", "chat_id", "file") or part.name in fields:
            raise web.HTTPBadRequest(text="附件表单无效。")
        field = part.name
        if field == "file":
            name = unquote(part.filename or "附件").replace("\\", "/").rsplit("/", 1)[-1]
            name = re.sub(r'[\x00-\x1f\x7f<>:"|?*]', "_", name).strip(" .")[:150] or "附件"
            fields[field] = True
            while chunk := await part.read_chunk(65536):
                limit = LIMITS.get(fields.get("kind"), MESSAGE_LIMIT)
                if len(body) + len(chunk) > limit:
                    raise web.HTTPRequestEntityTooLarge(max_size=limit, actual_size=len(body) + len(chunk))
                body.extend(chunk)
        else:
            value = await part.read_chunk(8192)
            if len(value) > 60 or not part.at_eof():
                raise web.HTTPBadRequest(text="附件表单字段过长。")
            fields[field] = value.decode("ascii")
    kind, chat = fields.get("kind"), fields.get("chat_id")
    if kind not in LIMITS or not body or not CHAT.fullmatch(chat or ""):
        raise web.HTTPBadRequest(text="请选择一个可发送的附件和会话。")
    if len(body) > LIMITS[kind]:
        raise web.HTTPRequestEntityTooLarge(max_size=LIMITS[kind], actual_size=len(body))
    return chat, kind, name, body


async def upload(request):
    session = owner(request)
    pool = request.app[UPLOADS]
    if pool.readers.locked():
        raise web.HTTPTooManyRequests(text="其他附件正在上传，请稍后再试。")
    try:
        async with pool.readers, asyncio.timeout(180):
            chat, kind, name, body = await read_form(request)
            if owner(request) is not session:
                raise web.HTTPForbidden()
            key = pool.store(session, chat, kind, name, body)
            return web.json_response({"handle": key, "kind": kind, "name": name, "size": len(body)})
    except (ValueError, UnicodeError, AssertionError):
        raise web.HTTPBadRequest(text="附件表单无效。") from None
    except TimeoutError:
        raise web.HTTPRequestTimeout() from None


async def discard(request):
    session = owner(request)
    pool = request.app[UPLOADS]
    key = request.match_info["handle"]
    item = pool.entries.get(key)
    if item and item.owner == session.background_key:
        pool.remove(key)
    return web.Response(status=204)


def register_uploads(app):
    app[UPLOADS] = OutgoingUploads()
    app.router.add_post("/api/chat-upload", upload)
    app.router.add_delete(r"/api/chat-upload/{handle:[0-9a-f]{48}}", discard)

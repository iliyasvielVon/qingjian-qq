"""Private, same-origin chat UI. The upstream OneBot address is fixed to this machine."""
import asyncio
import base64
import hashlib
import secrets
import re
from urllib.parse import urlsplit
import json
from pathlib import Path
from typing import NamedTuple

import aiohttp
from aiohttp import web

from group_backgrounds import BACKGROUND_SESSIONS, register_backgrounds
from portraits import register_portraits
from settings import GATEWAY_HOST, GATEWAY_HTTP, GATEWAY_PORT, HOSTS, PORT, UPSTREAM, gateway_headers
from outgoing_messages import UPLOADS, allowed_chat, clean_parts, media_packet, message_id, positive_id, register_uploads

DIST = Path(__file__).resolve().parent / "public"


LIST_ACTIONS = {"get_login_info", "get_friend_list", "get_group_list"}
CHAT_ACTIONS = {
    "get_friend_msg_history": "user_id", "get_group_msg_history": "group_id",
    "send_private_msg": "user_id", "send_group_msg": "group_id",
}
SECURITY_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; font-src 'self'; object-src 'none'; "
        f"connect-src 'self' ws://127.0.0.1:{PORT} ws://localhost:{PORT}; "
        "base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    ),
}


def portal_image_hosts():
    return sorted({"gxh.vip.qq.com", "q1.qlogo.cn", "p.qlogo.cn", *IMAGE_CDN})


def command(packet, media=None):
    """Rebuild accepted commands so caller-supplied extension fields never reach the gateway."""
    if not isinstance(packet, dict):
        raise ValueError()
    echo, action, params = packet.get("echo"), packet.get("action"), packet.get("params", {})
    if not isinstance(echo, str) or not 1 <= len(echo) <= 64 or not isinstance(params, dict):
        raise ValueError()
    if not isinstance(action, str):
        raise ValueError()
    if action in LIST_ACTIONS:
        clean = {}
    elif action == "get_forward_msg":
        key = str(params.get("id", ""))
        if media is None or key not in media.forwards:
            raise ValueError()
        clean = {"id": key}
    elif action in ("qingjian_mark_read", "qingjian_forward_message"):
        forward = action == "qingjian_forward_message"
        chat = params.get("source_chat_id" if forward else "chat_id")
        mid = params.get("message_id")
        if not media or not allowed_chat(media, chat) or not message_id(mid) or media.seen_messages.get(str(mid)) != chat:
            raise ValueError()
        clean = {"message_id": int(mid)}
        if forward:
            target = params.get("target_chat_id")
            if not allowed_chat(media, target):
                raise ValueError()
            group = target.startswith("g:")
            action = "forward_group_single_msg" if group else "forward_friend_single_msg"
            clean["group_id" if group else "user_id"] = int(target[2:])
        else:
            action = "mark_msg_as_read"
    elif action == "group_poke":
        group, member = params.get("group_id"), params.get("user_id")
        if any(type(value) is not int or not 1 <= value <= 2**53 - 1 for value in (group, member)):
            raise ValueError()
        clean = {"group_id": group, "user_id": member}
    elif action in CHAT_ACTIONS:
        field = CHAT_ACTIONS[action]
        peer = params.get(field)
        if type(peer) is not int or not 1 <= peer <= 2**53 - 1:
            raise ValueError()
        chat = ("g:" if field == "group_id" else "u:") + str(peer)
        if not media or not allowed_chat(media, chat):
            raise ValueError()
        clean = {field: peer}
        if action.startswith("send_"):
            clean["message"] = clean_parts(params.get("message"), chat, media)
        else:
            count, seq = params.get("count", 40), params.get("message_seq", 0)
            if type(count) is not int or not 1 <= count <= 100 or type(seq) is not int or not 0 <= seq <= 2**53 - 1:
                raise ValueError()
            clean.update(count=count, message_seq=seq)
    else:
        raise ValueError()
    return {"action": action, "params": clean, "echo": echo}


@web.middleware
async def local_only(request, handler):
    hosts = request.headers.getall("Host", [])
    if len(hosts) != 1 or hosts[0] not in HOSTS:
        raise web.HTTPForbidden()
    return await handler(request)


async def headers(request, response):
    response.headers.update(SECURITY_HEADERS)
    if request.path in ("/", "/index.html") and isinstance(response, web.FileResponse):
        # Only the chat document can load QQ stickers, avatars and message images.
        response.headers["Content-Security-Policy"] = SECURITY_HEADERS["Content-Security-Policy"].replace(
            "img-src 'self' data: blob:;",
            "img-src 'self' data: blob: " + " ".join("https://" + host for host in portal_image_hosts()) + "; media-src 'self' " + " ".join("https://" + host for host in VIDEO_CDN) + ";"
        )


async def static_file(request):
    parts = request.match_info["name"] or "index.html"
    if any(piece.startswith(".") for piece in parts.split("/")):
        raise web.HTTPNotFound()
    try:
        path = (DIST / parts).resolve()
    except (OSError, RuntimeError, ValueError):
        raise web.HTTPNotFound() from None
    if not path.is_relative_to(DIST) or not path.is_file():
        raise web.HTTPNotFound()
    return web.FileResponse(path)


async def loopback_reachable(port):
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(GATEWAY_HOST, port), 1)
        writer.close()
        await writer.wait_closed()
    except (OSError, asyncio.TimeoutError):
        return False
    return True


async def status(request):
    reachable = await loopback_reachable(GATEWAY_PORT)
    return web.json_response({"managed": True, "portalMode": "local", "gatewayReachable": reachable,
                              "gatewayConfigured": True, "loginAvailable": False,
                              "imageHosts": portal_image_hosts()})


async def refuse_redirect(session, context, params):
    raise aiohttp.ClientConnectionError("Upstream redirect refused")


def client_session():
    trace = aiohttp.TraceConfig()
    trace.on_request_redirect.append(refuse_redirect)
    return aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8, sock_connect=4),
                                 cookie_jar=aiohttp.DummyCookieJar(), trace_configs=[trace], trust_env=False)


async def relay_pair(*coroutines):
    tasks = [asyncio.create_task(coroutine) for coroutine in coroutines]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


MAX_IMAGE = 16 * 1024 * 1024
IMAGE_CDN = {
    "gchat.qpic.cn": "/gchatpic_new/",
    "c2cpicdw.qpic.cn": "/offpic_new/",
    "multimedia.nt.qq.com.cn": "/download",
}
MEDIA_SESSIONS = web.AppKey("image_sessions", dict)
MEDIA_SLOTS = web.AppKey("image_slots", asyncio.Semaphore)
MEDIA_LOOKUP_SLOTS = web.AppKey("media_lookup_slots", asyncio.Semaphore)


def image_source(value):
    if not isinstance(value, str) or len(value) > 8192 or any(ord(c) <= 32 or c == "\\" for c in value):
        return None, None
    try:
        url = urlsplit(value)
    except ValueError:
        return None, None
    if url.scheme in ("http", "https") and url.netloc in (f"127.0.0.1:{GATEWAY_PORT}", f"localhost:{GATEWAY_PORT}", f"[::1]:{GATEWAY_PORT}") and not (url.query or url.fragment):
        match = re.fullmatch(r"/openqq/media/([a-f0-9]{64})(?:/[^/]*)?", url.path)
        if match:
            return match[1], None
    prefix = IMAGE_CDN.get(url.netloc)
    if url.scheme in ("https", "http") and prefix and not url.fragment:
        if url.path == prefix or (prefix.endswith("/") and url.path.startswith(prefix)):
            return None, url._replace(scheme="https").geturl()
    return None, None


def media_file_key(data):
    # OneBot may also supply local paths or URLs in these fields. Only pass a plain
    # gateway-issued identifier to get_image/get_file, falling back to the filename.
    for name in ("file_id", "file"):
        value = data.get(name)
        if (isinstance(value, str) and 0 < len(value) <= 1024 and value == value.strip()
                and value not in (".", "..") and value.isprintable()
                and not any(ch in value for ch in ("/", chr(92), ":"))):
            return value
    return None


class MediaSource(NamedTuple):
    handle: str | None
    remote: str | None
    file_key: str | None
    size: int | None
    md5: str | None


def original_source(data, handle, remote):
    key = media_file_key(data)
    if not (handle or remote or key):
        return None
    raw_size = str(data.get("file_size", ""))
    size = int(raw_size) if re.fullmatch(r"[1-9][0-9]{0,17}", raw_size) else None
    # OpenQQ names QQ media as MD5jpg, MD5.png, MD5.mp4, etc. A thumbnail
    # registered under the same message may have a valid image signature.
    checksum = None
    for value in (data.get("md5"), data.get("file_md5"), data.get("file")):
        if not isinstance(value, str):
            continue
        match = re.fullmatch(r"([0-9a-f]{32})(?:\.?(?:jpe?g|png|gif|webp|mp4|mov|webm))?", value, re.I)
        if match:
            checksum = match[1].lower()
            break
    return MediaSource(handle, remote, key, size, checksum)


class ChatMedia:
    def __init__(self, media_slots=None, lookup_slots=None):
        self.session = secrets.token_hex(16)
        self.background_key = secrets.token_hex(24)
        self.background_account = None
        self.background_groups = set()
        self.background_friends = set()
        self.seen_messages = {}
        self.member_lock = asyncio.Lock()
        self.member_cache = {}
        self.images = {}
        self.videos = {}
        self.video_headers = {}
        self.forwards = {}
        self.downloads = {}
        self.media_slots = media_slots if media_slots is not None else asyncio.Semaphore(4)
        self.lookup_slots = lookup_slots if lookup_slots is not None else asyncio.Semaphore(3)
        self.closed = False

    async def _wait_for_media(self, action, file_key, waiters):
        async with asyncio.timeout(30), self.lookup_slots, self.media_slots:
            if self.closed or not any(r is None or (r.transport is not None and not r.transport.is_closing())
                                      for r in waiters.values()):
                return {}
            return await resolve_gateway_media(action, file_key, self.background_account)

    async def resolve(self, action, file_key, request=None):
        if self.closed:
            return {}
        identity = (action, file_key)
        job = self.downloads.get(identity)
        if job is None:
            waiters = {}
            task = asyncio.create_task(self._wait_for_media(action, file_key, waiters))
            job = (task, waiters)
            self.downloads[identity] = job

            def finished(done):
                if self.downloads.get(identity) is job:
                    self.downloads.pop(identity, None)
                if not done.cancelled():
                    done.exception()

            task.add_done_callback(finished)
        task, waiters = job
        ticket = object()
        waiters[ticket] = request
        try:
            return await asyncio.shield(task)
        finally:
            del waiters[ticket]
            if not waiters and not task.done():
                if self.downloads.get(identity) is job:
                    self.downloads.pop(identity, None)
                task.cancel()

    async def close(self):
        self.closed = True
        self.video_headers.clear()
        tasks = tuple(job[0] for job in self.downloads.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def image_data(self, data):
        source = original_source(data, *image_source(data.get("url")))
        clean = {k: data[k] for k in ("summary", "sub_type", "file_size") if isinstance(data.get(k), (str,int))}
        if source:
            digest = hashlib.sha256(json.dumps(source).encode()).hexdigest()
            self.images.setdefault(digest, source)
            if len(self.images) > 4096:
                self.images.pop(next(iter(self.images)))
            clean["url"] = f"/media/image/{self.session}/{digest}"
        return clean

    def video_data(self, data):
        source = original_source(data, *video_source(data.get("url")))
        clean = {k: data[k] for k in ("summary", "file_size") if isinstance(data.get(k), (str, int))}
        if source:
            digest = hashlib.sha256(json.dumps(source).encode()).hexdigest()
            self.videos.setdefault(digest, source)
            if len(self.videos) > 4096:
                self.videos.pop(next(iter(self.videos)))
            clean["url"] = f"/media/video/{self.session}/{digest}"
        for value in (data.get("poster"), data.get("thumb"), data.get("thumbnail")):
            if any(image_source(value)):
                clean["poster"] = self.image_data({"url": value})["url"]
                break
        return clean

    def remember_message(self, row, history_chat=None):
        if not isinstance(row, dict) or not self.background_account:
            return
        if row.get("self_id") is not None and str(row["self_id"]) != self.background_account:
            return
        mid = row.get("message_id")
        if not message_id(mid):
            return
        chat = None
        if row.get("message_type") == "group" or row.get("group_id") is not None:
            peer = row.get("group_id") or row.get("peer_id")
            if positive_id(peer):
                chat = "g:" + str(peer)
        elif row.get("message_type") == "private" or (not history_chat and row.get("user_id") is not None):
            sender = row.get("user_id")
            if row.get("post_type") == "message_sent" or str(sender) == self.background_account:
                sender = row.get("target_id") or row.get("peer_id")
            if positive_id(sender):
                chat = "u:" + str(sender)
        if history_chat and chat and history_chat != chat:
            return
        chat = chat or history_chat
        if not chat:
            return
        if not history_chat and chat.startswith("u:") and str(row.get("self_id", "")) == self.background_account:
            # QQ can deliver a valid direct conversation not listed as a friend.
            self.background_friends.add(chat[2:])
        self.seen_messages[str(mid)] = chat
        if len(self.seen_messages) > 8192:
            self.seen_messages.pop(next(iter(self.seen_messages)))

    def remember_forward(self, *values):
        for value in values:
            if type(value) not in (int, str):
                continue
            key = str(value)
            if not re.fullmatch(r"[A-Za-z0-9+_./=-]{1,512}", key) or key.startswith(("/", ".")) or ".." in key:
                continue
            self.forwards[key] = True
            if len(self.forwards) > 4096:
                self.forwards.pop(next(iter(self.forwards)))
            return

    def message(self, row, *, envelope=False, depth=0):
        if not isinstance(row, dict):
            return row
        if row.get("type") == "node" and isinstance(row.get("data"), dict):
            if depth < 8:
                self.message(row["data"], depth=depth + 1)
            else:
                row["data"] = {}
            return row
        segments = row.get("message", row.get("content"))
        if not isinstance(segments, list):
            return row
        changed = False
        native_count = ark_count = 0
        for part in segments:
            if not isinstance(part, dict) or not isinstance(part.get("data"), dict):
                continue
            data = part["data"]
            if part.get("type") == "image":
                part["data"] = self.image_data(data)
                changed = True
            elif part.get("type") == "video":
                part["data"] = self.video_data(data)
                changed = True
            elif part.get("type") == "forward":
                native_count += 1
                self.remember_forward(data.get("id"), data.get("resid"), data.get("res_id"))
                if isinstance(data.get("content"), list):
                    if depth >= 8:
                        data["content"] = []
                    else:
                        for node in data["content"]:
                            self.message(node, depth=depth + 1)
                    changed = True
            elif part.get("type") == "json":
                ark = data.get("data")
                if isinstance(ark, str) and len(ark) <= 512 * 1024:
                    try:
                        ark = json.loads(ark)
                    except (ValueError, RecursionError):
                        continue
                if isinstance(ark, dict) and ark.get("app") == "com.tencent.multimsg":
                    ark_count += 1
                    meta = ark.get("meta")
                    if isinstance(meta, dict):
                        view = ark.get("view")
                        selected = meta.get(view) if isinstance(view, str) else None
                        detail = meta.get("detail")
                        body = next((item for item in (selected, meta.get("news"), meta.get("music"),
                                                       meta.get("detail_1"), detail) if isinstance(item, dict)), {})
                        self.remember_forward(body.get("resid"), body.get("res_id"), body.get("uniseq"),
                                              detail.get("resid") if isinstance(detail, dict) else None)

        # Only a gateway-issued top-level message ID can name its enclosing conversation record.
        if envelope and (native_count or ark_count) and native_count <= 1 and ark_count <= 1:
            self.remember_forward(row.get("message_id"))
        if changed:
            row.pop("raw_message", None)
            if isinstance(row.get("message"), list) and isinstance(row.get("content"), list):
                row["content"] = row["message"]
        return row


def image_response(body, source):
    if source.size and len(body) != source.size:
        return None
    if source.md5 and hashlib.md5(body, usedforsecurity=False).hexdigest() != source.md5:
        return None
    if body.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif body.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif body[:6] in (b"GIF87a", b"GIF89a"):
        mime = "image/gif"
    elif body[:4] == b"RIFF" and body[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        return None
    return web.Response(body=body, content_type=mime, headers={"Cross-Origin-Resource-Policy": "same-origin"})


async def read_gateway_image(client, handle, source):
    # OpenQQ registers an opaque handle for a received media file; its display filename is optional.
    async with client.get(GATEWAY_HTTP + "/openqq/media/" + handle, headers=gateway_headers(), allow_redirects=False) as upstream:
        if upstream.status != 200:
            return None
        if source.size and upstream.content_length is not None and upstream.content_length != source.size:
            return None
        if upstream.content_length is not None and upstream.content_length > MAX_IMAGE:
            raise web.HTTPRequestEntityTooLarge(max_size=MAX_IMAGE, actual_size=upstream.content_length)
        body = bytearray()
        async for chunk in upstream.content.iter_chunked(65536):
            body.extend(chunk)
            if len(body) > MAX_IMAGE:
                raise web.HTTPRequestEntityTooLarge(max_size=MAX_IMAGE, actual_size=len(body))
        return image_response(bytes(body), source)


async def resolve_gateway_media(action, key, account):
    async with asyncio.timeout(22), client_session() as client:
        async with client.ws_connect(UPSTREAM, headers=gateway_headers(),
                                     max_msg_size=MAX_IMAGE * 2, compress=0) as ws:
            # Media lookups use a fresh socket. Verify that it belongs to the
            # same logged-in account that supplied the attachment identifier.
            await ws.send_json({"action": "get_login_info", "params": {}, "echo": "owner"})
            async for frame in ws:
                if frame.type != aiohttp.WSMsgType.TEXT:
                    return {}
                reply = json.loads(frame.data)
                if not isinstance(reply, dict) or reply.get("echo") != "owner":
                    continue
                profile = reply.get("data")
                if reply.get("status") != "ok" or not isinstance(profile, dict) or str(profile.get("user_id")) != account:
                    raise web.HTTPForbidden()
                break
            else:
                return {}
            await ws.send_json({"action": action, "params": {"file": key}, "echo": "media"})
            async for frame in ws:
                if frame.type != aiohttp.WSMsgType.TEXT:
                    break
                packet = json.loads(frame.data)
                if not isinstance(packet, dict) or packet.get("echo") != "media":
                    continue
                data = packet.get("data") if packet.get("status") == "ok" else None
                return data if isinstance(data, dict) else {}
    return {}


async def fetch_group_members(session, group):
    if session.closed or not allowed_chat(session, "g:" + group):
        raise web.HTTPForbidden()
    account = session.background_account

    async def call(ws, action, params):
        await ws.send_json({"action": action, "params": params, "echo": action})
        async for frame in ws:
            if frame.type != aiohttp.WSMsgType.TEXT:
                break
            reply = json.loads(frame.data)
            if not isinstance(reply, dict) or reply.get("echo") != action:
                continue
            if reply.get("status") == "ok" and reply.get("retcode") == 0:
                return reply.get("data")
            break
        raise web.HTTPServiceUnavailable(text="Group member list is unavailable")

    async with session.member_lock:
        now = asyncio.get_running_loop().time()
        cached = session.member_cache.get(group)
        if cached and now < cached[0]:
            return cached[1]
        try:
            async with asyncio.timeout(12), client_session() as client:
                async with client.ws_connect(UPSTREAM, headers=gateway_headers(), compress=0) as ws:
                    profile = await call(ws, "get_login_info", {})
                    if not isinstance(profile, dict) or str(profile.get("user_id", "")) != account:
                        raise web.HTTPForbidden()
                    rows = await call(ws, "get_group_member_list", {"group_id": int(group)})
        except (aiohttp.ClientError, OSError, TimeoutError, ValueError):
            raise web.HTTPServiceUnavailable(text="Group member list is unavailable") from None
        if session.closed or not allowed_chat(session, "g:" + group) or session.background_account != account:
            raise web.HTTPForbidden()
        if not isinstance(rows, list):
            raise web.HTTPServiceUnavailable()
        roster = {}
        for row in rows:
            if not isinstance(row, dict) or str(row.get("group_id", group)) != group or not positive_id(row.get("user_id")):
                continue
            number = str(row["user_id"])
            role, title = row.get("role"), row.get("title")
            roster[number] = {"name": str(row.get("card") or row.get("nickname") or number)[:256],
                              "title": title[:128] if isinstance(title, str) else "",
                              "role": role if role in ("owner", "admin", "member") else ""}
        if len(session.member_cache) >= 32:
            session.member_cache.pop(next(iter(session.member_cache)))
        session.member_cache[group] = (now + 30, roster)
        return roster


def media_not_ready():
    return web.HTTPServiceUnavailable(text="QQ 原文件暂未就绪，可稍后重试。", headers={"Retry-After": "5"})


async def chat_image(request):
    verify_media_request(request)
    if request.query_string:
        raise web.HTTPBadRequest()
    store = request.app[MEDIA_SESSIONS].get(request.match_info["session"])
    key = request.match_info["key"]
    source = store and store.images.get(key)
    if not source:
        raise web.HTTPNotFound()
    if source.size and source.size > MAX_IMAGE:
        raise web.HTTPRequestEntityTooLarge(max_size=MAX_IMAGE, actual_size=source.size)
    try:
        async with client_session() as client:
            if source.handle:
                async with request.app[MEDIA_SLOTS]:
                    response = await read_gateway_image(client, source.handle, source)
                if response is not None:
                    return response
            if source.remote:
                raise web.HTTPFound(location=source.remote)
            if source.file_key:
                data = await store.resolve("get_image", source.file_key, request)
                encoded = data.get("base64")
                if isinstance(encoded, str) and len(encoded) <= (MAX_IMAGE + 2) // 3 * 4:
                    try:
                        response = image_response(base64.b64decode(encoded, validate=True), source)
                    except ValueError:
                        response = None
                    if response is not None:
                        return response
                new_handle, remote = image_source(data.get("url"))
                ready_handle = new_handle or source.handle
                if ready_handle:
                    async with request.app[MEDIA_SLOTS]:
                        response = await read_gateway_image(client, ready_handle, source)
                    if response is not None:
                        if new_handle and key in store.images:
                            store.images[key] = source._replace(handle=new_handle)
                        return response
                if remote:
                    raise web.HTTPFound(location=remote)
    except (aiohttp.ClientError, OSError, asyncio.TimeoutError, ValueError):
        raise media_not_ready() from None
    raise media_not_ready()


MAX_VIDEO = 1024 * 1024 * 1024
VIDEO_CDN = {
    "multimedia.nt.qq.com.cn": "/download",
    "gzc-download.ftn.qq.com": "/ftn_handler/",
}

def video_source(value):
    handle, _ = image_source(value)
    if handle:
        return handle, None
    if not isinstance(value, str) or len(value) > 8192 or re.search(r"[\s\\\x00-\x1f\x7f]", value):
        return None, None
    try:
        url = urlsplit(value)
    except ValueError:
        return None, None
    prefix = VIDEO_CDN.get(url.netloc)
    if url.scheme in ("https", "http") and prefix and not url.fragment:
        if url.path == prefix or (prefix.endswith("/") and url.path.startswith(prefix)):
            return None, url._replace(scheme="https").geturl()
    return None, None


def video_type(header):
    # OpenQQ can return a JPEG thumbnail or application/octet-stream for a video.
    if len(header) >= 12 and header[4:8] == b"ftyp":
        brand = header[8:12]
        if brand == b"qt  ":
            return "video/quicktime"
        if brand.startswith((b"iso", b"mp4", b"3gp")) or brand in (b"avc1", b"dash", b"M4V ", b"MSNV"):
            return "video/mp4"
    if header.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in header:
        return "video/webm"
    return None


def video_range(value, size):
    if value is None:
        return 0, size - 1
    match = re.fullmatch(r"bytes=([0-9]{0,18})-([0-9]{0,18})", value.strip(), re.I)
    if match and (match[1] or match[2]):
        if match[1]:
            first = int(match[1])
            last = min(int(match[2]), size - 1) if match[2] else size - 1
        else:
            first, last = max(0, size - int(match[2])), size - 1
        if 0 <= first <= last < size:
            return first, last
    raise web.HTTPRequestRangeNotSatisfiable(headers={"Content-Range": f"bytes */{size}"})


def upstream_video_span(upstream):
    if upstream.headers.get("Content-Encoding", "identity").lower() != "identity":
        return None
    if upstream.status == 200 and upstream.content_length:
        return 0, upstream.content_length - 1, upstream.content_length
    if upstream.status == 206:
        span = re.fullmatch(r"bytes ([0-9]{1,12})-([0-9]{1,12})/([0-9]{1,12})",
                            upstream.headers.get("Content-Range", ""), re.I)
        if span:
            first, last, size = map(int, span.groups())
            if first <= last < size and upstream.content_length in (None, last - first + 1):
                return first, last, size
    return None


async def send_video_span(request, upstream, store, span, prefix, mime, first, last, partial):
    offset, _, size = span
    headers = {"Content-Type": mime, "Content-Length": str(last - first + 1),
               "Accept-Ranges": "bytes", "Cross-Origin-Resource-Policy": "same-origin"}
    if partial:
        headers["Content-Range"] = f"bytes {first}-{last}/{size}"
    response = web.StreamResponse(status=206 if partial else 200, headers=headers)
    await response.prepare(request)
    if request.method != "HEAD":
        chunk = prefix
        try:
            while offset <= last:
                if store.closed:
                    raise aiohttp.ClientPayloadError("Media session closed")
                if not chunk:
                    chunk = await upstream.content.read(min(65536, last - offset + 1))
                    if not chunk:
                        raise aiohttp.ClientPayloadError("Incomplete video")
                end = offset + len(chunk)
                if end > first:
                    await response.write(chunk[max(0, first - offset):last - offset + 1])
                offset = end
                chunk = b""
        except (OSError, aiohttp.ClientError, asyncio.TimeoutError):
            if request.transport is not None:
                request.transport.close()
            return response
    await response.write_eof()
    return response


async def stream_gateway_video(request, client, handle, expected_size, store):
    if store.closed:
        raise web.HTTPNotFound()
    endpoint = GATEWAY_HTTP + "/openqq/media/" + handle
    deadline = aiohttp.ClientTimeout(total=3600, sock_connect=4, sock_read=24)
    ranges = request.headers.getall("Range", [])
    requested = ",".join(ranges) if ranges else None
    known = store.video_headers.get(handle)
    if known and expected_size is not None and known[0] != expected_size:
        known = None
    ask = None
    if known and ranges:
        first, last = video_range(requested, known[0])
        ask = f"bytes={first}-{last}"
    elif request.method == "HEAD" or (ranges and requested.strip().lower() != "bytes=0-"):
        # A fresh session must identify the file as a video before a mid-file seek.
        ask = "bytes=0-127"
    elif ranges:
        ask = "bytes=0-"

    while True:
        headers = {**gateway_headers(), "Accept-Encoding": "identity"}
        if ask is not None:
            headers["Range"] = ask
        async with client.get(endpoint, headers=headers, allow_redirects=False, timeout=deadline) as upstream:
            span = upstream_video_span(upstream)
            if span is None:
                return None
            offset, upper, size = span
            if size < 12 or (expected_size is not None and expected_size != size):
                return None
            if size > MAX_VIDEO:
                raise web.HTTPRequestEntityTooLarge(max_size=MAX_VIDEO, actual_size=size)
            first, last = video_range(requested, size)
            if upstream.status == 206 and (ask is None or (offset, upper) != video_range(ask, size)):
                return None
            if known and known[0] != size:
                store.video_headers.pop(handle, None)
                return None
            prefix = b""
            if not known or upstream.status == 200:
                if offset != 0:
                    return None
                prefix = await upstream.content.readexactly(min(128, upper + 1))
                mime = video_type(prefix)
                if not mime:
                    return None
                known = (size, mime)
                if not store.closed:
                    store.video_headers[handle] = known
                    if len(store.video_headers) > 256:
                        store.video_headers.pop(next(iter(store.video_headers)))
            if store.closed:
                raise web.HTTPNotFound()
            if request.method == "HEAD" or (offset <= first and last <= upper):
                return await send_video_span(request, upstream, store, span, prefix, known[1],
                                             first, last, bool(ranges))
            # The probe was honored. Closing it here releases the connection before
            # fetching the requested bytes. A legacy 200 response is streamed above.
            ask = f"bytes={first}-{last}"


async def chat_video(request):
    verify_media_request(request)
    if request.query_string:
        raise web.HTTPBadRequest()
    store = request.app[MEDIA_SESSIONS].get(request.match_info["session"])
    key = request.match_info["key"]
    source = store and store.videos.get(key)
    if not source:
        raise web.HTTPNotFound()
    if source.size and source.size > MAX_VIDEO:
        raise web.HTTPRequestEntityTooLarge(max_size=MAX_VIDEO, actual_size=source.size)
    try:
        async with client_session() as client:
            if source.handle:
                async with request.app[MEDIA_SLOTS]:
                    response = await stream_gateway_video(request, client, source.handle, source.size, store)
                if response is not None:
                    return response
            if source.remote:
                raise web.HTTPFound(location=source.remote)
            if source.file_key:
                data = await store.resolve("get_file", source.file_key, request)
                new_handle, remote = video_source(data.get("url"))
                if remote:
                    raise web.HTTPFound(location=remote)
                ready_handle = new_handle or source.handle
                if ready_handle:
                    async with request.app[MEDIA_SLOTS]:
                        response = await stream_gateway_video(request, client, ready_handle, source.size, store)
                    if response is not None:
                        if new_handle and key in store.videos:
                            store.videos[key] = source._replace(handle=new_handle)
                        return response
    except (aiohttp.ClientError, OSError, asyncio.TimeoutError, EOFError, ValueError):
        raise media_not_ready() from None
    raise media_not_ready()


async def check_group_poke(media, params, cooldown):
    account = media.background_account
    group = str(params["group_id"])
    if not account or not allowed_chat(media, "g:" + group):
        return 1403
    loop = asyncio.get_running_loop()
    if cooldown.get(account, 0) > loop.time():
        return 1429
    cooldown[account] = float("inf")
    try:
        roster = await fetch_group_members(media, group)
        return 0 if str(params["user_id"]) in roster else 1404
    except web.HTTPForbidden:
        return 1403
    except (web.HTTPException, aiohttp.ClientError, OSError, TimeoutError, ValueError):
        return 1503
    finally:
        cooldown[account] = loop.time() + 1.5
        for key in list(cooldown):
            if cooldown[key] <= loop.time():
                del cooldown[key]


POKE_COOLDOWN = web.AppKey("group_poke_cooldown", dict)


async def send_attachments(gateway, verified, media, pool):
    params = verified["params"]
    chat = "g:" + str(params["group_id"]) if "group_id" in params else "u:" + str(params["user_id"])
    async with pool.sender:
        items = pool.claim(media, chat, params["message"])
        data = await asyncio.to_thread(media_packet, verified, items)
        if media.closed or not allowed_chat(media, chat) or gateway.closed:
            raise ValueError()
        await gateway.send_str(data)


async def browser_to_gateway(browser, gateway, pending, media, cooldown, uploads=None):
    async for frame in browser:
        if frame.type != aiohttp.WSMsgType.TEXT:
            break
        packet = None
        try:
            packet = json.loads(frame.data)
            verified = command(packet, media)
        except (ValueError, RecursionError):
            echo = packet.get("echo") if isinstance(packet, dict) else None
            await browser.send_json({"echo": echo if isinstance(echo, str) and len(echo) <= 64 else None,
                                     "status": "failed", "retcode": 1400, "data": None})
            continue
        echo = verified["echo"]
        if echo in pending or len(pending) >= 128:
            await browser.close(code=1008, message=b"Too many pending requests")
            break
        if verified["action"] == "group_poke":
            error = await check_group_poke(media, verified["params"], cooldown)
            if error:
                await browser.send_json({"echo": echo, "status": "failed", "retcode": error, "data": None})
                continue
        action = verified["action"]
        params = verified["params"]
        history_chat = None
        if action == "get_group_msg_history":
            history_chat = "g:" + str(params["group_id"])
        elif action == "get_friend_msg_history":
            history_chat = "u:" + str(params["user_id"])
        pending[echo] = (action, history_chat)
        if action in ("send_group_msg", "send_private_msg") and any("upload" in part["data"] for part in params["message"]):
            try:
                if uploads is None:
                    raise ValueError()
                await send_attachments(gateway, verified, media, uploads)
            except ValueError:
                pending.pop(echo, None)
                await browser.send_json({"echo": echo, "status": "failed", "retcode": 1400, "data": None,
                                         "message": "附件已过期、会话不匹配或总大小超过限制。"})
            continue
        await gateway.send_json(verified)


async def gateway_to_browser(gateway, browser, pending, media):
    async for frame in gateway:
        if frame.type != aiohttp.WSMsgType.TEXT:
            break
        try:
            packet = json.loads(frame.data)
        except (ValueError, RecursionError):
            continue
        if not isinstance(packet, dict):
            continue
        echo = packet.get("echo")
        if isinstance(echo, str) and echo in pending and "status" in packet:
            action, history_chat = pending.pop(echo)
            data = packet.get("data") if packet.get("status") == "ok" else None
            if action == "get_login_info" and isinstance(data, dict):
                account = str(data.get("user_id", ""))
                if re.fullmatch(r"[1-9][0-9]{0,15}", account):
                    if media.background_account and media.background_account != account:
                        media.background_groups.clear()
                        await browser.close(message=b"QQ account changed")
                        return
                    media.background_account = account
                    data = {**data, "qingjian_background_session": media.background_key}
            elif action == "get_friend_list" and media.background_account and isinstance(data, list):
                media.background_friends = {str(row["user_id"]) for row in data if isinstance(row, dict) and positive_id(row.get("user_id"))}
            elif action == "get_group_list" and media.background_account and isinstance(data, list):
                media.background_groups = {str(row["group_id"]) for row in data
                                           if isinstance(row, dict) and re.fullmatch(r"[1-9][0-9]{0,15}", str(row.get("group_id", "")))}
            if isinstance(data, dict) and isinstance(data.get("messages"), list):
                history = action in ("get_friend_msg_history", "get_group_msg_history")
                for row in data["messages"]:
                    if history:
                        media.remember_message(row, history_chat)
                    media.message(row, envelope=history)
            elif (history_chat or action == "get_forward_msg") and isinstance(data, list):
                for row in data:
                    if history_chat:
                        media.remember_message(row, history_chat)
                    media.message(row, envelope=bool(history_chat))
            await browser.send_json({
                "echo": echo, "retcode": packet.get("retcode"), "status": packet.get("status"),
                "data": data,
            })
        elif packet.get("post_type") in ("message", "message_sent") and packet.get("message_type") in ("private", "group"):
            if media.background_account and packet.get("self_id") is not None and str(packet["self_id"]) != media.background_account:
                await browser.close(code=1008, message=b"QQ account changed")
                return
            if (packet.get("message_type") == "group" and media.background_account == str(packet.get("self_id", ""))
                    and re.fullmatch(r"[1-9][0-9]{0,15}", str(packet.get("group_id", "")))):
                media.background_groups.add(str(packet["group_id"]))
            media.remember_message(packet)
            fields = ("post_type", "message_type", "message_id", "sender", "message", "raw_message",
                      "time", "self_id", "user_id", "target_id", "peer_id", "group_id", "message_seq")
            await browser.send_json(media.message({key: packet[key] for key in fields if key in packet}, envelope=True))


async def bridge(request):
    if request.query_string or request.headers.getall("Origin", []) != ["http://" + request.headers["Host"]]:
        raise web.HTTPForbidden()
    browser = web.WebSocketResponse(heartbeat=30, max_msg_size=128 * 1024, compress=False)
    if not browser.can_prepare(request).ok:
        raise web.HTTPBadRequest()
    async with client_session() as client:
        try:
            gateway = await client.ws_connect(UPSTREAM, headers=gateway_headers(),
                                              heartbeat=30, max_msg_size=8 * 1024 * 1024, compress=0)
        except (aiohttp.ClientError, OSError, ValueError, asyncio.TimeoutError):
            raise web.HTTPBadGateway(text="QQ 网关未就绪，或访问凭证不匹配。") from None
        media = ChatMedia(request.app[MEDIA_SLOTS], request.app[MEDIA_LOOKUP_SLOTS])
        try:
            await browser.prepare(request)
            request.app[MEDIA_SESSIONS][media.session] = media
            request.app[BACKGROUND_SESSIONS][media.background_key] = media
            pending = {}
            await relay_pair(browser_to_gateway(browser, gateway, pending, media, request.app[POKE_COOLDOWN], request.app[UPLOADS]),
                             gateway_to_browser(gateway, browser, pending, media))
        finally:
            request.app[MEDIA_SESSIONS].pop(media.session, None)
            request.app[BACKGROUND_SESSIONS].pop(media.background_key, None)
            request.app[UPLOADS].forget(media)
            await media.close()
            await gateway.close()
            await browser.close()
    return browser


def verify_media_request(request):
    origin = "http://" + request.headers["Host"]
    origins = request.headers.getall("Origin", [])
    sites = request.headers.getall("Sec-Fetch-Site", [])
    if sites and sites not in (["same-origin"], ["none"]):
        raise web.HTTPForbidden()
    if origins and origins != [origin]:
        raise web.HTTPForbidden()
    referers = request.headers.getall("Referer", [])
    if referers:
        try:
            ref = urlsplit(referers[0])
        except ValueError:
            raise web.HTTPForbidden() from None
        if len(referers) != 1 or ref.scheme != "http" or ref.netloc != request.headers["Host"]:
            raise web.HTTPForbidden()
    if not (sites or origins or referers):
        raise web.HTTPForbidden()


def application():
    app = web.Application(middlewares=[local_only])
    app[MEDIA_SESSIONS] = {}
    app[POKE_COOLDOWN] = {}
    app[MEDIA_SLOTS] = asyncio.Semaphore(4)
    app[MEDIA_LOOKUP_SLOTS] = asyncio.Semaphore(3)
    app.on_response_prepare.append(headers)
    register_backgrounds(app)
    register_uploads(app)
    register_portraits(app, fetch_group_members)
    app.router.add_get("/api/status", status)
    app.router.add_get("/onebot", bridge)
    app.router.add_get(r"/media/image/{session:[a-f0-9]{32}}/{key:[a-f0-9]{64}}", chat_image)
    app.router.add_get(r"/media/video/{session:[a-f0-9]{32}}/{key:[a-f0-9]{64}}", chat_video)
    app.router.add_get("/{name:.*}", static_file)
    return app


if __name__ == "__main__":
    web.run_app(application(), host="127.0.0.1", port=PORT, access_log=None, print=None)

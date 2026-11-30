"""Offline integration checks with an in-memory, synthetic OneBot gateway."""
import base64
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp import FormData, WSServerHandshakeError, web
from aiohttp.test_utils import TestClient, TestServer

import group_backgrounds
import portraits
import server


class PortalTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls = []
        self.auth_headers = []
        self.connections = []
        self.video = b"\x00\x00\x00\x18ftypisom" + bytes(range(128))
        self.video_key = "a" * 64
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.token = os.urandom(24).hex()
        self.enterContext(patch.dict(os.environ, ONEBOT_ACCESS_TOKEN=self.token))
        self.enterContext(patch.object(group_backgrounds, "DATA_DIR", Path(self.tmp.name)))
        self.enterContext(patch.object(portraits, "DATA_DIR", Path(self.tmp.name)))
        upstream = web.Application()
        upstream.router.add_get("/onebot", self.gateway)
        async def video(request):
            self.assertEqual(request.headers.get("Authorization"), "Bearer " + self.token)
            return web.Response(body=self.video, content_type="application/octet-stream")
        upstream.router.add_get("/openqq/media/" + self.video_key, video)
        self.gateway_server = TestServer(upstream)
        await self.gateway_server.start_server()
        self.addAsyncCleanup(self.gateway_server.close)
        ws_url = str(self.gateway_server.make_url("/onebot")).replace("http://", "ws://")
        self.enterContext(patch.object(server, "UPSTREAM", ws_url))
        self.enterContext(patch.object(server, "GATEWAY_HTTP", str(self.gateway_server.make_url("/")).rstrip("/")))
        self.enterContext(patch.object(server, "GATEWAY_PORT", self.gateway_server.port))
        self.client = TestClient(TestServer(server.application()))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.origin = str(self.client.make_url("/")).rstrip("/")
        self.enterContext(patch.object(server, "HOSTS", {self.origin.split("://")[1]}))

    async def gateway(self, request):
        self.auth_headers.append(request.headers.get("Authorization"))
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        self.connections.append(ws)
        async for frame in ws:
            if frame.type != server.aiohttp.WSMsgType.TEXT:
                break
            packet = frame.json()
            self.calls.append(packet)
            action = packet["action"]
            if action == "get_login_info":
                data = {"user_id": 1, "nickname": "Demo"}
            elif action == "get_group_list":
                data = [{"group_id": 2, "group_name": "Demo group"}]
            elif action == "get_friend_list":
                data = [{"user_id": 3, "nickname": "Demo friend"}]
            elif action == "get_group_member_list":
                data = [{"group_id": 2, "user_id": 1, "role": "member"}]
            elif action == "get_group_msg_history":
                data = {"messages": [{"message_id": -1, "message": [
                    {"type": "forward", "data": {"id": "example-res-id"}},
                    {"type": "image", "data": {"file": "example-file"}},
                    {"type": "video", "data": {"url": str(self.gateway_server.make_url("/openqq/media/" + self.video_key))}}
                ]}]}
            elif action == "get_forward_msg":
                data = {"messages": [{"type": "node", "data": {"content": [
                    {"type": "text", "data": {"text": "Example"}}
                ]}}]}
            elif action == "get_image":
                data = {"base64": base64.b64encode(b"GIF89a" + bytes(60)).decode("ascii")}
            else:
                data = {"message_id": 4}
            await ws.send_json({"echo": packet["echo"], "status": "ok", "retcode": 0, "data": data})
        return ws

    async def call(self, action, **params):
        await self.ws.send_json({"action": action, "params": params, "echo": action})
        return await self.ws.receive_json(timeout=3)

    async def connect_account(self):
        self.ws = await self.client.ws_connect("/onebot", origin=self.origin)
        self.addAsyncCleanup(self.ws.close)
        login = await self.call("get_login_info")
        self.session_header = {"Origin": self.origin, "X-Qingjian-Session": login["data"]["qingjian_background_session"]}
        await self.call("get_group_list")
        await self.call("get_friend_list")
        self.assertEqual(self.auth_headers[0], "Bearer " + self.token)

    async def test_chat_and_forward_media(self):
        await self.connect_account()
        history = await self.call("get_group_msg_history", group_id=2)
        media_path = history["data"]["messages"][0]["message"][1]["data"]["url"]
        self.assertTrue(media_path.startswith("/media/image/"))
        res = await self.client.get(media_path, headers={"Origin": self.origin})
        self.assertEqual((res.status, res.content_type), (200, "image/gif"))
        self.assertEqual((await self.call("get_forward_msg", id="example-res-id"))["status"], "ok")
        self.assertEqual((await self.call("get_forward_msg", id="unseen"))["status"], "failed")
        video_path = history["data"]["messages"][0]["message"][2]["data"]["url"]
        res = await self.client.get(video_path, headers={"Origin": self.origin, "Range": "bytes=10-18"})
        self.assertEqual((res.status, res.content_type), (206, "video/mp4"))
        self.assertEqual(await res.read(), self.video[10:19])
        self.assertEqual(res.headers["Content-Range"], f"bytes 10-18/{len(self.video)}")
        reply = await self.call("send_group_msg", group_id=2, message=[
            {"type": "reply", "data": {"id": -1}}, {"type": "text", "data": {"text": "example"}}
        ])
        self.assertEqual(reply["status"], "ok")

    def test_forward_ids_follow_only_valid_fields_in_the_received_record(self):
        store = server.ChatMedia()
        record = {"message": [
            {"type": "forward", "data": {"id": "../bad", "resid": "native-forward", "res_id": "unused"}},
            {"type": "json", "data": {"data": {
                "app": "com.tencent.multimsg", "view": "news",
                "meta": {"news": {"resid": "", "uniseq": "card-forward"}, "other": {"resid": "unrelated"}}
            }}},
        ]}
        store.message(record)
        def lookup(key, media):
            return server.command({"action": "get_forward_msg", "params": {"id": key}, "echo": "a"}, media)
        for key in ("native-forward", "card-forward"):
            lookup(key, store)
            with self.assertRaises(ValueError):
                lookup(key, server.ChatMedia())
        for key in ("../bad", "unused", "unrelated"):
            with self.assertRaises(ValueError):
                lookup(key, store)

    async def test_members_and_attachment(self):
        await self.connect_account()
        response = await self.client.get("/api/group/2/members", headers=self.session_header)
        self.assertEqual((await response.json())["members"][0]["id"], "1")
        response = await self.client.get("/api/group/8/members", headers=self.session_header)
        self.assertEqual(response.status, 403)
        upload = FormData()
        upload.add_field("kind", "file")
        upload.add_field("chat_id", "g:2")
        upload.add_field("file", b"example", filename="example.txt", content_type="text/plain")
        response = await self.client.post("/api/chat-upload", data=upload, headers=self.session_header)
        handle = (await response.json())["handle"]
        part = [{"type": "file", "data": {"upload": handle}}]
        self.assertEqual((await self.call("send_group_msg", group_id=2, message=part))["status"], "ok")
        self.assertEqual(self.calls[-1]["params"]["message"][0]["data"]["file"],
                         "base64://" + base64.b64encode(b"example").decode("ascii"))
        self.assertEqual((await self.call("send_group_msg", group_id=2, message=part))["status"], "failed")

    async def test_rejects_cross_site_and_unscoped_gateway_actions(self):
        r = await self.client.get("/api/status", headers={"Host": "external.invalid"})
        self.assertEqual(r.status, 403)
        with self.assertRaises(WSServerHandshakeError) as bad:
            await self.client.ws_connect("/onebot", origin="http://external.invalid")
        self.assertEqual(bad.exception.status, 403)
        await self.connect_account()
        for action, params in [
            ("download_file", {"url": "https://example.invalid/test"}),
            ("get_group_msg_history", {"group_id": 8}),
            ("send_group_msg", {"group_id": 2, "message": [{"type": "image", "data": {"file": "file:///example"}}]}),
        ]:
            count = len(self.calls)
            self.assertEqual((await self.call(action, **params))["status"], "failed")
            self.assertEqual(len(self.calls), count)
        r = await self.client.get("/api/group/2/portraits")
        self.assertEqual(r.status, 403)


    async def test_account_switch_closes_session(self):
        await self.connect_account()
        await self.connections[0].send_json({"post_type": "message", "message_type": "group", "self_id": 9,
                                             "group_id": 2, "message_id": 1, "message": []})
        frame = await self.ws.receive(timeout=3)
        self.assertEqual(frame.type, server.aiohttp.WSMsgType.CLOSE)

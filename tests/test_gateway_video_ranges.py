"""Exercise both types of local QQ HTTP media services with a real HTTP client."""
import os
import unittest
from unittest.mock import patch

from aiohttp import ClientSession, web
from aiohttp.test_utils import TestServer

import server


class GatewayVideoRanges(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.body = b"\0\0\0\x20ftypisom" + bytes(range(256)) * 4096
        self.ranges = []
        self.mode = "ranged"
        self.store = server.ChatMedia()
        self.client = ClientSession(trust_env=False)
        self.addAsyncCleanup(self.client.close)
        upstream = web.Application()
        upstream.router.add_get("/openqq/media/video", self.read_source)
        source = TestServer(upstream)
        await source.start_server()
        self.addAsyncCleanup(source.close)
        self.enterContext(patch.object(server, "GATEWAY_HTTP", str(source.make_url("/")).rstrip("/")))
        self.token = os.urandom(16).hex()
        self.enterContext(patch.dict(os.environ, ONEBOT_ACCESS_TOKEN=self.token))
        app = web.Application()
        app.router.add_get("/video", self.display)
        ui = TestServer(app)
        await ui.start_server()
        self.addAsyncCleanup(ui.close)
        self.url = ui.make_url("/video")

    async def read_source(self, request):
        self.assertEqual(request.headers.get("Authorization"), "Bearer " + self.token)
        bounds = request.headers.get("Range")
        if self.mode == "full" or bounds is None:
            self.ranges.append((bounds, len(self.body)))
            return web.Response(body=self.body)
        first, last = server.video_range(bounds, len(self.body))
        data = self.body[first:last + 1]
        self.ranges.append((bounds, len(data)))
        if self.mode == "mismatched":
            first += 1
        return web.Response(body=data, status=206, headers={
            "Content-Range": f"bytes {first}-{last}/{len(self.body)}"})

    async def display(self, request):
        response = await server.stream_gateway_video(request, self.client, "video", len(self.body), self.store)
        if response is None:
            raise web.HTTPBadGateway()
        return response

    async def test_cold_middle_seek_and_subsequent_seek(self):
        async with self.client.get(self.url, headers={"Range": "bytes=800000-800199"}) as response:
            self.assertEqual(response.status, 206)
            self.assertEqual(response.content_type, "video/mp4")
            self.assertEqual(await response.read(), self.body[800000:800200])
        self.assertEqual(self.ranges, [("bytes=0-127", 128), ("bytes=800000-800199", 200)])
        async with self.client.get(self.url, headers={"Range": "bytes=-64"}) as response:
            self.assertEqual(await response.read(), self.body[-64:])
        self.assertEqual(self.ranges[-1][1], 64)
        self.assertEqual(len(self.ranges), 3)
        async with self.client.get(self.url, headers={"Range": "bytes=9999999-"}) as response:
            self.assertEqual(response.status, 416)
        self.assertEqual(len(self.ranges), 3)

    async def test_legacy_service_ignores_range(self):
        self.mode = "full"
        async with self.client.get(self.url, headers={"Range": "bytes=513-576"}) as response:
            self.assertEqual(response.status, 206)
            self.assertEqual(await response.read(), self.body[513:577])
        self.assertEqual(len(self.ranges), 1)
        async with self.client.head(self.url, headers={"Range": "bytes=500-503"}) as response:
            self.assertEqual(response.content_length, 4)
            self.assertFalse(await response.read())

    async def test_bad_range_from_upstream_is_not_served(self):
        self.mode = "mismatched"
        async with self.client.get(self.url, headers={"Range": "bytes=40000-40500"}) as response:
            self.assertEqual(response.status, 502)
        self.assertFalse(self.store.video_headers)

    async def test_head_probes_only_header_and_returns_total_length(self):
        async with self.client.head(self.url) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.content_length, len(self.body))
            self.assertEqual(await response.read(), b"")
        self.assertEqual(self.ranges, [("bytes=0-127", 128)])

    async def test_rejects_image_returned_for_video(self):
        self.body = b"not a video" * 200
        async with self.client.get(self.url, headers={"Range": "bytes=500-599"}) as response:
            self.assertEqual(response.status, 502)
        self.assertEqual(self.ranges, [("bytes=0-127", 128)])
        self.assertFalse(self.store.video_headers)


if __name__ == "__main__":
    unittest.main()

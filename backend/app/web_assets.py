"""Serve Vite's fingerprinted assets with their build-time Brotli variants."""

import re

import anyio
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers

_ASSET = re.compile(r"assets/[\w.-]+-[\w-]{8,}\.(css|js)")
_BROTLI = re.compile(r"(?:^|,)\s*br(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*(?:,|$)", re.I)
_MEDIA_TYPES = {"css": "text/css; charset=utf-8", "js": "text/javascript; charset=utf-8"}


class WebAssets(StaticFiles):
    async def get_response(self, path, scope):
        if not _ASSET.fullmatch(path.replace("\\", "/")):
            response = await super().get_response(path, scope)
            if response.headers.get("content-type", "").startswith("text/html"):
                response.headers["Cache-Control"] = "no-cache"
            return response

        headers = Headers(scope=scope)
        brotli = _BROTLI.search(headers.get("accept-encoding", ""))
        compressed_path = path + ".br"
        variant = None
        if brotli and float(brotli[1] or "1") > 0 and "range" not in headers:
            _, variant = await anyio.to_thread.run_sync(self.lookup_path, compressed_path)
        if variant:
            response = await super().get_response(compressed_path, scope)
            response.headers["Content-Encoding"] = "br"
            if response.status_code != 304:
                response.headers["Content-Type"] = _MEDIA_TYPES[path.rsplit(".", 1)[-1]]
        else:
            response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers.add_vary_header("Accept-Encoding")
        return response

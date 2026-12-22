"""Small loopback server for the Wi-Fi dashboard."""
import argparse
import json
import secrets
import threading
import time
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from radio import sample

ROOT = Path(__file__).resolve().parent
TOKEN = secrets.token_urlsafe(32)
SCAN = threading.Lock()
TEST = threading.Lock()


def download():
    size = 10_000_000
    url = f"https://speed.cloudflare.com/__down?bytes={size}"
    start = time.monotonic()
    with urllib.request.urlopen(url, timeout=12) as response:
        first = time.monotonic()
        total = 0
        while total < size:
            block = response.read(min(65536, size-total))
            if not block or time.monotonic()-start > 30:
                raise RuntimeError("Incomplete download. Try again later.")
            total += len(block)
    return dict(mbps=round(total*8/1e6/(time.monotonic()-start), 1),
                delay=round((first-start)*1000))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data, kind="application/json", code=200):
        if isinstance(data, dict) or isinstance(data, list):
            data = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind+"; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def valid(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def do_GET(self):
        files = {"/": ("index.html", "text/html"), "/ui.js": ("ui.js", "text/javascript"),
                 "/style.css": ("style.css", "text/css")}
        if not self.valid() or self.path not in files:
            return self.reply({}, code=404)
        filename, kind = files[self.path]
        data = (ROOT / filename).read_bytes()
        if self.path == "/":
            data = data.replace(b"SESSION_TOKEN", TOKEN.encode())
        self.reply(data, kind)

    def do_POST(self):
        if not self.valid() or self.headers.get("X-Session") != TOKEN:
            return self.reply({}, code=403)
        if self.path == "/quit":
            self.reply({})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if self.path not in ("/live", "/scan", "/download"):
            return self.reply({}, code=404)
        lock = {"/scan": SCAN, "/download": TEST}.get(self.path)
        if lock and not lock.acquire(False):
            return self.reply(dict(error="Already running. Try again shortly."), code=409)
        try:
            result = download() if self.path == "/download" else sample(self.path == "/scan")
        except RuntimeError as exc:
            result = dict(error=str(exc))
        except Exception:
            result = dict(error="Request failed. Check your connection and permissions.")
        finally:
            if lock:
                lock.release()
        self.reply(result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        address = f"http://127.0.0.1:{server.server_port}/"
        print("WiFi Analysis  "+address+"   Press Ctrl+C to stop.", flush=True)
        if not args.no_browser:
            webbrowser.open(address)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

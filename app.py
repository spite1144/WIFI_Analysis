"""Small loopback server for the Wi-Fi dashboard."""
import argparse
import json
import secrets
import threading
import diagnostics
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from radio import sample

ROOT = Path(__file__).resolve().parent
TOKEN = secrets.token_urlsafe(32)
SCAN = threading.Lock()
TEST = threading.Lock()


STORE_LOCK = threading.Lock()


def dispatch(path, data):
    if path in ("/live","/scan"):
        return sample(path=="/scan")
    if path=="/download":
        return diagnostics.transfer(data)
    if path=="/save":
        return diagnostics.save(data)
    if path=="/load":
        file=diagnostics.STATE
        return json.loads(file.read_text(encoding="utf-8")) if file.is_file() else {}
    return diagnostics.check(path[1:],data)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data, kind="application/json", code=200):
        if isinstance(data, dict) or isinstance(data, list):
            data = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind if kind=="image/png" else kind+"; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "frame-ancestors 'none'; img-src 'self' blob: data:; base-uri 'none'; object-src 'none'")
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
        if self.path == "/floor.pdf":
            try:
                length = int(self.headers.get("Content-Length",0))
                if not 0 < length <= 15_000_000:
                    return self.reply({},code=413)
                image = diagnostics.render_pdf(self.rfile.read(length))
            except Exception:
                return self.reply({},code=422)
            return self.reply(image,"image/png")
        if self.path == "/quit":
            self.reply({})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if self.path not in ("/live", "/scan", "/download","/info","/ping","/dns","/trace","/lan","/save","/load"):
            return self.reply({}, code=404)
        lock = {"/scan": SCAN, "/save": STORE_LOCK, "/load": STORE_LOCK, "/live": None, "/info": None}.get(self.path, TEST)
        if lock and not lock.acquire(False):
            return self.reply(dict(error="Already running. Try again shortly."), code=409)
        try:
            length = int(self.headers.get("Content-Length",0))
            if not 0 <= length <= 2000000:
                raise RuntimeError("Session too large. Export or clear old snapshots.")
            data = json.loads(self.rfile.read(length)) if length else {}
            result = dispatch(self.path, data)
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

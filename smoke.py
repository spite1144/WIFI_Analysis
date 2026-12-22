"""Check that the packaged executable serves the dashboard and exits cleanly."""
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

exe = "WiFiAnalysis.exe" if sys.platform == "win32" else "WiFiAnalysis"
proc = subprocess.Popen([str(Path("dist") / exe), "--no-browser"], stdout=subprocess.PIPE)
try:
    url = proc.stdout.readline().decode().split()[2]
    assert url.startswith("http://127.0.0.1:")
    page = urllib.request.urlopen(url, timeout=10).read()
    token = re.search(rb'name="session" content="([^"]+)"', page)[1].decode()
    for path in ["style.css", "ui.js"]:
        assert urllib.request.urlopen(url+path, timeout=10).read()
    request = urllib.request.Request(url+"quit", data=b"", headers={"X-Session": token})
    urllib.request.urlopen(request, timeout=10).read()
    assert proc.wait(timeout=20) == 0
finally:
    if proc.poll() is None:
        proc.kill()

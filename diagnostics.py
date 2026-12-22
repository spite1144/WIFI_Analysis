"""On-demand network measurements. Only fixed tools and bounded arguments are used."""
import concurrent.futures
import ipaddress
import json
import os
import re
import shutil
import socket
import statistics
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

WIN = sys.platform == "win32"
TARGETS = ("1.1.1.1", "8.8.8.8", "9.9.9.9")
STORE = Path(os.getenv("LOCALAPPDATA", Path.home() / "Library/Application Support")) / "WiFiAnalysis"
STATE = STORE / "session.json"


def save(data):
    if not isinstance(data, dict) or set(data)-{"settings","snapshots","tests","aliases"}:
        raise RuntimeError("Invalid history.")
    if not data:
        STATE.unlink(missing_ok=True)
        return {}
    STORE.mkdir(mode=0o700, parents=True, exist_ok=True)
    temp = STATE.with_suffix(".tmp")
    temp.write_text(json.dumps(data), encoding="utf-8")
    temp.replace(STATE)
    return {"saved": True}


def run(args, limit=12):
    try:
        result = subprocess.run(args, capture_output=True, timeout=limit, text=True,
                                errors="replace", env={**os.environ, "LC_ALL": "C"})
        return result.stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def info():
    if WIN:
        routes = run(["route.exe","print","-4"])
        rows = [l.split() for l in routes.splitlines() if l.split()[:2]==["0.0.0.0","0.0.0.0"]]
        rows = [r for r in rows if len(r)>=5 and r[4].isdigit()]
        if not rows:
            return {}
        row = min(rows, key=lambda r:int(r[4]))
        return {"gateway":row[2], "ip":row[3]}
    text = run(["/sbin/route","-n","get","default"])
    fields = dict(re.findall(r"^\s*(\w+):\s+(\S+)", text, re.M))
    device = fields.get("interface")
    if not device:
        return {}
    ip = run(["/usr/sbin/ipconfig","getifaddr",device]).strip()
    dns = run(["/usr/sbin/scutil","--dns"])
    servers = list(dict.fromkeys(re.findall(r"nameserver\[\d+\] : (\S+)",dns)))
    return {"gateway":fields.get("gateway"),"interface":device,"ip":ip,"dns":", ".join(servers[:3])}


def ping(host, count=5):
    try:
        target = str(ipaddress.IPv4Address(host))
    except ValueError:
        return {}
    args = (["ping.exe","-n",str(count),"-w","1000"] if WIN else
            ["/sbin/ping","-n","-c",str(count),"-W","1000"])
    text = run(args+[target],count*2+4)
    values = []
    for line in text.splitlines():
        m = re.search(r"([=<])\s*([0-9]+(?:[.,][0-9]+)?)\s*(?:ms|мс|มิลลิวินาที)",line,re.I)
        if m and ("ttl" in line.lower() or "icmp_seq" in line):
            values.append(0.5 if m[1]=="<" else float(m[2].replace(",",".")))
    if not values:
        return {"count":0}
    jitter = [abs(a-b) for a,b in zip(values,values[1:])]
    return {"ms": round(statistics.mean(values),2), "count":len(values),
            "jitter":round(statistics.mean(jitter),2) if jitter else None,
            "loss":max(0,round(100*(1-len(values)/count),1))}


def dns_check(host):
    tag = os.urandom(2)
    query = tag + bytes.fromhex("01000001000000000000") + b"\x07example\x03com\x00\x00\x01\x00\x01"
    try:
        with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
            sock.settimeout(2)
            sock.connect((host,53))
            start = time.monotonic()
            sock.send(query)
            reply = sock.recv(4096)
            if reply[:2]==tag and len(reply)>=12 and reply[3]&15==0:
                return round((time.monotonic()-start)*1000,1)
    except OSError:
        pass
    return None


def check(kind, data):
    target = data.get("target",TARGETS[0])
    if target not in TARGETS:
        raise RuntimeError("Select a listed endpoint.")
    if kind=="info":
        return {**info(),"system":sys.platform,"folder":str(STORE)}
    if kind=="trace":
        args=["tracert.exe","-d","-h","12","-w","600"] if WIN else ["/usr/sbin/traceroute","-n","-q","1","-m","12","-w","1"]
        return {"route":run(args+[target],30) or "Trace unavailable or timed out."}
    if kind=="lan":
        addr=ipaddress.IPv4Address(data.get("server",""))
        if not any(addr in ipaddress.ip_network(net) for net in ("10.0.0.0/8","172.16.0.0/12","192.168.0.0/16")):
            raise RuntimeError("Use the private IPv4 address of your own iperf3 server.")
        tool=shutil.which("iperf3")
        if not tool:
            raise RuntimeError("Install iperf3 and add it to PATH first.")
        raw=run([tool,"-c",str(addr),"-t","5","-J"],15)
        if not raw:
            raise RuntimeError("No iperf3 response. Check the LAN server.")
        result=json.loads(raw)
        if "error" in result:
            raise RuntimeError("The iperf3 server did not accept the test.")
        return {"mbps":round(result["end"]["sum_received"]["bits_per_second"]/1e6,1)}
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        if kind=="dns":
            return dict(zip(TARGETS,pool.map(dns_check,TARGETS)))
        gateway=info().get("gateway")
        local, remote=pool.map(ping,[gateway,target])
        return {"local":local,"remote":remote,"target":target}


def transfer(data):
    size = data.get("size",10)
    if not isinstance(size,int) or not 1<=size<=100:
        raise RuntimeError("Select 1–100 MB.")
    target=data.get("target",TARGETS[0])
    if target not in TARGETS:
        raise RuntimeError("Unknown ping endpoint.")
    idle=ping(target,3)
    if data.get("engine")=="apple":
        if WIN:
            raise RuntimeError("Apple Network Quality is available on macOS only.")
        duration=6 if size<=10 else 16
        args=["/usr/bin/networkQuality","-c","-M",str(duration)]
        if not data.get("upload"):
            args.append("-u")
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            loaded=pool.submit(ping,target,5)
            raw=run(args,duration+20)
            if not raw:
                raise RuntimeError("Apple Network Quality did not complete.")
            stats=json.loads(raw)
            if stats.get("error_code") or not stats.get("dl_throughput"):
                raise RuntimeError("Apple Network Quality could not measure download speed.")
            return {"idle":idle, "loaded":loaded.result(), "mbps":round(stats["dl_throughput"]/1e6,1),
                    "up":round(stats["ul_throughput"]/1e6,1) if stats.get("ul_throughput") else None,
                    "size":round(stats.get("dl_bytes_transferred",0)/1e6,1), "rpm":stats.get("responsiveness")}
    total=size*1_000_000
    upload=min(total,20_000_000) if data.get("upload") else 0
    result={"idle":idle,"size":size}
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        loaded=pool.submit(ping,target,3)
        start=time.monotonic()
        headers={"User-Agent":"WiFiAnalysis/1.2","Accept":"*/*","Cache-Control":"no-cache"}
        request=urllib.request.Request(f"https://speed.cloudflare.com/__down?bytes={total}",headers=headers)
        with urllib.request.urlopen(request,timeout=12) as response:
            result["delay"]=round((time.monotonic()-start)*1000)
            remaining=total
            while remaining:
                block=response.read(min(65536,remaining))
                if not block or time.monotonic()-start>30:
                    raise RuntimeError("Incomplete download. Try a smaller test.")
                remaining-=len(block)
        result["mbps"]=round(total*8/1e6/(time.monotonic()-start),1)
        if upload:
            try:
                body=os.urandom(upload)
                start=time.monotonic()
                request=urllib.request.Request("https://speed.cloudflare.com/__up",data=body,
                                               headers={**headers,"Content-Type":"application/octet-stream"})
                with urllib.request.urlopen(request,timeout=15) as response:
                    response.read(4096)
                result["up"]=round(upload*8/1e6/(time.monotonic()-start),1)
            except OSError:
                result["up"]=None
        result["loaded"]=loaded.result()
    return result

# Render only the first page using the OS PDF renderer in an isolated temporary folder.
WINDOWS_PDF = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
$inputStream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream([IO.File]::OpenRead([IO.Path]::GetFullPath('plan.pdf')))
$outputStream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream([IO.File]::OpenWrite([IO.Path]::GetFullPath('page.png')))
$method = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and
        $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
    Select-Object -First 1
$load = [Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($inputStream)
$task = $method.MakeGenericMethod([Windows.Data.Pdf.PdfDocument]).Invoke($null,@($load))
$pdf = $task.GetAwaiter().GetResult()
$page = $pdf.GetPage(0)
$render = $page.RenderToStreamAsync($outputStream)
$action = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object { $_.Name -eq 'AsTask' -and -not $_.IsGenericMethod -and
        $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } |
    Select-Object -First 1
$action.Invoke($null,@($render)).GetAwaiter().GetResult()
$outputStream.Dispose()
$page.Dispose()
$inputStream.Dispose()
"""


def render_pdf(data):
    import tempfile
    if not data.startswith(b"%PDF-"):
        raise ValueError("Invalid PDF")
    with tempfile.TemporaryDirectory() as folder:
        root=Path(folder)
        (root/"plan.pdf").write_bytes(data)
        output=root/"page.png"
        output.touch()
        if WIN:
            args=["powershell.exe","-NoProfile","-NonInteractive","-Command",WINDOWS_PDF]
        else:
            args=["/usr/bin/sips","-s","format","png","plan.pdf","--out","page.png"]
        process=subprocess.run(args, cwd=root, timeout=18, capture_output=True)
        if process.returncode:
            raise RuntimeError(process.stderr.decode(errors="replace")[:1200])
        if not 0 < output.stat().st_size <= 40_000_000:
            raise ValueError("Invalid output size")
        return output.read_bytes()

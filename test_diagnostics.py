import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import diagnostics as d


def page():
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 120] /Resources << >> /Contents 4 0 R >>",
        b"<< /Length 0 >>\nstream\nendstream",
    ]
    result = b"%PDF-1.4\n"
    offsets = []
    for i, value in enumerate(objects,1):
        offsets.append(len(result))
        result += f"{i} 0 obj\n".encode() + value + b"\nendobj\n"
    start=len(result)
    result += b"xref\n0 5\n0000000000 65535 f \n"
    for offset in offsets:
        result += f"{offset:010d} 00000 n \n".encode()
    return result+b"trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n"+str(start).encode()+b"\n%%EOF\n"


class MeasurementTests(unittest.TestCase):
    def test_native_pdf(self):
        self.assertTrue(d.render_pdf(page()).startswith(b"\x89PNG"))

    def test_invalid_floor(self):
        with self.assertRaises(ValueError):
            d.render_pdf(b"invalid")

    def test_ping_parsers(self):
        for windows, text in [(True,"Reply from 192.0.2.1: bytes=32 time<1ms TTL=63"),
                              (False,"64 bytes from 192.0.2.1: icmp_seq=1 ttl=64 time=0.500 ms")]:
            with patch.object(d,"WIN",windows), patch.object(d,"run",return_value=text):
                self.assertEqual(d.ping("192.0.2.1",2),{"ms":0.5,"jitter":None,"loss":50.0,"count":1})

    def test_restricted_targets(self):
        for kind,data in [("ping",{"target":"other"}),("lan",{"server":"8.8.8.8"})]:
            with self.assertRaises(RuntimeError):
                d.check(kind,data)
        with self.assertRaises(RuntimeError):
            d.transfer({"size":101})

    def test_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            file=root/"session.json"
            with patch.object(d,"STORE",root),patch.object(d,"STATE",file):
                d.save({"tests":[{"mbps":3}]})
                self.assertEqual(json.loads(file.read_text())["tests"][0]["mbps"],3)
                d.save({})
                self.assertFalse(file.exists())

    def test_apple_download_only(self):
        with patch.object(d,"WIN",False),patch.object(d,"ping",return_value={}),patch.object(
                d,"run",return_value='{"dl_throughput":12000000}') as run:
            result=d.transfer({"engine":"apple"})
            self.assertEqual(result["mbps"],12)
            self.assertIn("-u",run.call_args.args[0])

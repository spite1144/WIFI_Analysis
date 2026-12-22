import ctypes as c
import json
import sys
import threading
import unittest
from http.client import HTTPConnection
from unittest.mock import patch

import app
import radio


class RadioTests(unittest.TestCase):
    def test_bands(self):
        for mhz, band, channel in [(2412,"2.4",1), (2484,"2.4",14), (5180,"5",36),
                                   (5935,"6",2), (5955,"6",1), (0,None,None)]:
            self.assertEqual(radio.frequency(mhz*1000), (band,channel))

    def test_windows_layout(self):
        self.assertEqual(c.sizeof(radio.BSS), 360)
        self.assertEqual(radio.BSS.frequency.offset, 92)
        self.assertEqual(radio.Connection.tx.offset, 584)

    def test_channel_width(self):
        self.assertEqual(radio.operation_width(bytes([61,2,36,1])),40)
        self.assertEqual(radio.operation_width(bytes([192,3,1,42,50])),160)
        self.assertEqual(radio.operation_width(bytes([192,3,1,42,0])),80)
        self.assertIsNone(radio.operation_width(bytes([192,3,1])))

    def test_network_name(self):
        name = radio.SSID()
        self.assertIsNone(name.text())
        data = "Café".encode()
        name.size = len(data)
        name.data[:len(data)] = data
        self.assertEqual(name.text(), "Café")

    @unittest.skipUnless(sys.platform == "win32", "Native WLAN requires Windows")
    def test_native_client(self):
        try:
            result = radio.sample()
        except RuntimeError as error:
            self.assertTrue(str(error))
        else:
            self.assertIn("signal", result)


class DashboardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = app.ThreadingHTTPServer(("127.0.0.1",0),app.Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def request(self, method, path, headers=None):
        conn = HTTPConnection(*self.server.server_address, timeout=5)
        try:
            conn.request(method,path,headers=headers or {})
            response = conn.getresponse()
            return response.status,response.read()
        finally:
            conn.close()

    def test_access(self):
        self.assertIn(app.TOKEN.encode(),self.request("GET","/")[1])
        self.assertEqual(self.request("GET","/app.py")[0],404)
        self.assertEqual(self.request("GET","/",{"Host":"example.org"})[0],404)
        for path in ["live","scan","download","quit"]:
            self.assertEqual(self.request("POST","/"+path)[0],403)

    def test_readings(self):
        with patch("app.sample",return_value={"signal":-68}):
            status, data = self.request("POST","/live",{"X-Session":app.TOKEN})
            self.assertEqual(status,200)
            self.assertEqual(json.loads(data)["signal"],-68)
        with patch("app.sample",side_effect=RuntimeError("Offline")):
            _, data = self.request("POST","/scan",{"X-Session":app.TOKEN})
            self.assertEqual(json.loads(data),{"error":"Offline"})
            self.assertFalse(app.SCAN.locked())

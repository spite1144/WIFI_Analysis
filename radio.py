"""Read the primary Wi-Fi interface without starting a shell."""
import ctypes as c
import sys
import time


def sample(scan=False):
    if sys.platform == "darwin":
        return mac(scan)
    if sys.platform == "win32":
        return windows(scan)
    raise RuntimeError("Run this app on macOS or Windows.")


def mac(scan):
    ptr = c.c_void_p
    objc = c.CDLL("/usr/lib/libobjc.A.dylib")
    wlan = c.CDLL("/System/Library/Frameworks/CoreWLAN.framework/CoreWLAN")
    objc.objc_getClass.restype = objc.sel_registerName.restype = ptr

    def send(receiver, name, result=ptr, *args):
        if not receiver:
            return None
        fn = c.CFUNCTYPE(result, ptr, ptr, *([ptr] * len(args)))
        return fn(("objc_msgSend", objc))(receiver, objc.sel_registerName(name.encode()), *args)

    def string(obj, key):
        value = send(send(obj, key), "UTF8String", c.c_char_p)
        return value.decode(errors="replace") if value else None

    def read(obj, live=False):
        channel = send(obj, "wlanChannel")
        band = send(channel, "channelBand", c.c_long)
        noise = send(obj, "noiseMeasurement", c.c_long)
        return dict(name=string(obj, "ssid"), id=string(obj, "bssid"),
                    signal=send(obj, "rssiValue", c.c_long) or None,
                    noise=noise if noise and noise < 0 else None,
                    channel=send(channel, "channelNumber", c.c_long),
                    band={1:"2.4", 2:"5", 3:"6"}.get(band),
                    rate=(send(obj, "transmitRate", c.c_double) or None) if live else None)

    pool = send(objc.objc_getClass(b"NSAutoreleasePool"), "new")
    try:
        interface = send(send(objc.objc_getClass(b"CWWiFiClient"), "sharedWiFiClient"), "interface")
        if not send(interface, "powerOn", c.c_bool):
            raise RuntimeError("Turn on Wi-Fi and check your wireless adapter.")
        if not scan:
            current = read(interface, True)
            if current["signal"] is None:
                raise RuntimeError("Join a Wi-Fi network to start monitoring.")
            return current
        error = ptr()
        networks = send(interface, "scanForNetworksWithSSID:error:", ptr, None, c.byref(error))
        if not networks:
            raise RuntimeError("Scan unavailable. Check Location Services and try again.")
        items = send(networks, "allObjects")
        return [read(send(items, "objectAtIndex:", ptr, i))
                for i in range(send(items, "count", c.c_ulong))]
    finally:
        send(pool, "drain", None)


U = c.c_uint32
GUID = U * 4
MAC = c.c_ubyte * 6


class SSID(c.Structure):
    _fields_ = [("size", U), ("data", c.c_ubyte * 32)]

    def text(self):
        return bytes(self.data[:self.size]).decode(errors="replace") or None


class Connection(c.Structure):
    _fields_ = [("state", U), ("mode", U), ("profile", c.c_uint16 * 256),
                ("ssid", SSID), ("kind", U), ("mac", MAC), ("phy", U),
                ("index", U), ("quality", U), ("rx", U), ("tx", U)]


class BSS(c.Structure):
    _fields_ = [("ssid", SSID), ("index", U), ("mac", MAC), ("kind", U),
                ("phy", U), ("rssi", c.c_int32), ("quality", U),
                ("active", c.c_byte), ("interval", c.c_uint16),
                ("timestamp", c.c_uint64), ("host", c.c_uint64),
                ("capability", c.c_uint16), ("frequency", U),
                ("rate_count", U), ("rates", c.c_uint16 * 126),
                ("offset", U), ("length", U)]


def frequency(khz):
    mhz = khz // 1000
    if mhz == 2484:
        return "2.4", 14
    if mhz == 5935:
        return "6", 2
    for low, high, base, band in [(2412,2472,2407,"2.4"), (5005,5920,5000,"5"),
                                  (5955,7115,5950,"6")]:
        if low <= mhz <= high:
            return band, (mhz-base)//5
    return None, None


def windows(scan):
    api = c.WinDLL("wlanapi")
    ref = c.byref
    handle = c.c_void_p()
    buffers = []

    def check(code):
        if code == 5:
            raise RuntimeError("Allow desktop apps to access Location in Windows Settings.")
        if code:
            raise RuntimeError(f"Windows Wi-Fi error {code}. Check your adapter and WLAN AutoConfig.")

    def allocate():
        buf = c.c_void_p()
        buffers.append(buf)
        return buf

    check(api.WlanOpenHandle(2, None, ref(U()), ref(handle)))
    try:
        interfaces = allocate()
        check(api.WlanEnumInterfaces(handle, None, ref(interfaces)))
        count = U.from_address(interfaces.value).value
        if not count:
            raise RuntimeError("No wireless adapter found.")
        addresses = [interfaces.value + 8 + i*532 for i in range(count)]
        active = next((a for a in addresses if U.from_address(a+528).value == 1), None)
        guid = ref(GUID.from_address(active or addresses[0]))
        if scan:
            check(api.WlanScan(handle, guid, None, None, None))
            time.sleep(4)
            data = allocate()
            check(api.WlanGetNetworkBssList(handle, guid, None, 3, False, None, ref(data)))
            size, count = (U*2).from_address(data.value)
            if 8 + count*c.sizeof(BSS) > size:
                raise RuntimeError("Invalid adapter response.")
            rows = []
            for item in (BSS*count).from_address(data.value+8):
                band, channel = frequency(item.frequency)
                rows.append(dict(name=item.ssid.text(), id=bytes(item.mac).hex(":"),
                                 signal=item.rssi or None, band=band, channel=channel))
            return rows
        if not active:
            raise RuntimeError("Join a Wi-Fi network to start monitoring.")

        def query(op, cls):
            data, size = allocate(), U()
            code = api.WlanQueryInterface(handle, guid, op, None, ref(size), ref(data), None)
            if code and op != 7:
                return None
            check(code)
            return cls.from_address(data.value) if size.value >= c.sizeof(cls) else None

        link = query(7, Connection)
        if not link:
            raise RuntimeError("Connection details unavailable.")
        channel = query(8, U)
        rssi = query(0x10000102, c.c_int32)
        return dict(name=link.ssid.text(), id=bytes(link.mac).hex(":"),
                    signal=rssi.value if rssi and rssi.value < 0 else None,
                    quality=link.quality, channel=channel.value if channel else None,
                    band=None, rate=link.tx/1000 or None)
    finally:
        for buf in buffers:
            if buf.value:
                api.WlanFreeMemory(buf)
        api.WlanCloseHandle(handle, None)

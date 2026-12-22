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
        phy=send(obj,"activePHYMode",c.c_long) if live else None
        security=send(obj,"security",c.c_long) if live else None
        return dict(width={1:20,2:40,3:80,4:160,5:320}.get(send(channel,"channelWidth",c.c_long)),
                    phy={1:"802.11a",2:"802.11b",3:"802.11g",4:"Wi-Fi 4",5:"Wi-Fi 5",6:"Wi-Fi 6",7:"Wi-Fi 7"}.get(phy),
                    security={0:"Open",1:"WEP",2:"WPA",3:"WPA mixed",4:"WPA2",5:"Personal",6:"Dynamic WEP",7:"WPA Enterprise",8:"WPA mixed Enterprise",9:"WPA2 Enterprise",10:"Enterprise",11:"WPA3",12:"WPA3 Enterprise",13:"WPA3 transition",14:"OWE",15:"OWE transition"}.get(security),
                    country=string(obj,"countryCode"), interface=string(obj,"interfaceName") if live else None,
                    name=string(obj, "ssid"), id=string(obj, "bssid"),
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
                ("index", U), ("quality", U), ("rx", U), ("tx", U),
                ("secure",U), ("one_x",U), ("auth",U), ("cipher",U)]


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


def operation_width(data):
    offset=0
    width=None
    while offset+2<=len(data):
        tag,size=data[offset:offset+2]
        offset+=2
        payload=data[offset:offset+size]
        if len(payload)!=size:
            break
        offset+=size
        if tag==61 and size>=2 and width is None:
            width=40 if payload[1]&3 in (1,3) else 20
        if tag==192 and size>=3:
            if payload[0]==1:
                if payload[2] and abs(payload[1]-payload[2])!=8:
                    return None
                width=160 if payload[2] else 80
            elif payload[0]==2:
                width=160
            elif payload[0]==3:
                return None
    return width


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
                start=c.addressof(item)+item.offset
                width=None
                if item.length and item.offset>=c.sizeof(BSS) and start+item.length<=data.value+size:
                    width=operation_width(c.string_at(start,item.length))
                rows.append(dict(width=width,name=item.ssid.text(), id=bytes(item.mac).hex(":"),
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
        auth={1:"Open",2:"Shared key",3:"WPA Enterprise",4:"WPA",6:"WPA2 Enterprise",
              7:"WPA2",8:"WPA3 Enterprise",9:"WPA3",10:"OWE",11:"WPA3 Enterprise"}
        return dict(security=auth.get(link.auth) if link.auth!=1 or not link.secure else "Protected",
                    phy={7:"Wi-Fi 4",8:"Wi-Fi 5",10:"Wi-Fi 6",11:"Wi-Fi 7"}.get(link.phy),
                    rx=link.rx/1000 or None,name=link.ssid.text(), id=bytes(link.mac).hex(":"),
                    signal=rssi.value if rssi and rssi.value < 0 else None,
                    quality=link.quality, channel=channel.value if channel else None,
                    band=None, rate=link.tx/1000 or None)
    finally:
        for buf in buffers:
            if buf.value:
                api.WlanFreeMemory(buf)
        api.WlanCloseHandle(handle, None)

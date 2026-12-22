# WiFi Analysis

A lightweight Wi-Fi monitor for macOS and Windows. Check your signal as you move, compare nearby access points and save a report. The dashboard runs in your browser on this computer. No account, browser extension or Python packages required when running from source.

## Quick start

For a standalone build, download the ZIP for Apple Silicon or Windows x64 from [Releases](https://github.com/spite1144/WIFI_Analysis/releases/latest), extract it and open WiFiAnalysis. The builds are not notarized or publisher-signed. If your OS blocks the executable, use the source instructions below.

1. Install [Python 3.10 or newer](https://www.python.org/downloads/) if needed.
2. [Download the source ZIP](https://github.com/spite1144/WIFI_Analysis/archive/refs/heads/main.zip) and extract it.
3. Open **Start.command** on macOS or **Start.cmd** on Windows. If the launcher is unavailable, open a terminal in the extracted folder and run `python3 app.py` on macOS or `py -3 app.py` on Windows.
4. Keep the terminal open. If the browser does not open, follow the printed local URL. Select **Quit** or press **Ctrl+C** in the terminal to stop the server. Closing the tab alone leaves the server running.

## Dashboard guide

| Page | What to do |
| --- | --- |
| Overview | Check link health and read **How it works**. Save a baseline before moving the router. |
| Live Monitor | Choose 1, 2, 5 or 10 seconds between readings. Inspect RSSI, noise, SNR, link rates and the default route. The rolling window contains up to 120 readings. |
| Wi-Fi Scanner | Scan and filter by band, name, BSSID or primary channel. Select radios by BSSID to compare across scans. Name-based ownership is a hint. |
| Channel Analyzer | Choose a band, width and center block. Inspect primary and secondary overlap. Select **Use current** to match your connection when known. |
| Speed Test | Choose quick, full or custom download size, upload and repeat count. Set subscription speeds in Settings. macOS also offers Apple Network Quality. |
| Diagnostics | Test the default gateway and public endpoint, compare DNS, trace the route or use an existing private LAN iperf3 server. Install the iperf3 client on PATH for LAN testing. |
| Walk Test | Calibrate 1 m from the router. Start, pause or stop the timeline. Mark a room or click the map to record your current signal. |
| Heatmap | Import PNG, JPEG or the first page of a PDF up to 15 MB. Set a reference length and click two scale points. Add rooms by opposite corners. Place the router and record at least three distinct positions per floor. |
| Mesh & Roaming | Scan, label nodes with the same visible network name and review access point changes. |
| Comparison | Save named snapshots and select a pair. Check the timestamps of associated speed and latency tests. |
| Reports | Preview text, copy, print to PDF, download a signal chart PNG, or export JSON and CSV. JSON is the most complete session record. |
| Settings | Configure appearance, scan interval, ping endpoint, ISP plan and optional local history. |

Use **Ctrl/Command + R** to refresh and rescan, or **Ctrl/Command + Shift + C** to copy a summary when the browser permits it. On small screens open the sidebar with the menu button.

## Interpreting measurements

- Health is a radio estimate based on available signal and noise readings. Throughput and internet performance are measured separately.
- A channel recommendation estimates overlapping radios from the last scan. Unknown widths use a 20 MHz footprint. Counts cannot measure airtime. Check allowed channels and DFS requirements on your router. The default 6 GHz view covers channels 1–93. Extended view is for comparison.
- A shared name does not prove mesh membership. Sampling gaps do not measure roaming downtime. Floor colors interpolate between readings. Room edges estimate partitions from drawn geometry. They cannot identify physical walls. For cross-floor distances, align origins and scales before enabling aligned floors.
- ICMP replies can be blocked. A latency sample during a short transfer may extend beyond the transfer. Neither gateway nor public ping alone isolates an ISP fault. VPN and Ethernet can change the active route.

## Permissions and privacy

CoreWLAN on macOS and Native Wi-Fi on Windows may restrict network names or identifiers. Check Location Services for the terminal or desktop app. Values that cannot be read appear as a dash. On Windows, some adapters provide only percentage quality. RSSI is required for walk measurements. Noise and SNR are unavailable on Windows. Scan to match the connected radio to a frequency band when possible.

The server listens on 127.0.0.1. Speed tests contact Cloudflare or Apple. Cloudflare uploads use random data. Ping and traceroute use the chosen endpoint. DNS tests query example.com via Cloudflare, Google and Quad9. These services can see your public IP. Tests start on request. Automatic local scans are off by default.

Network names, BSSIDs and custom labels are hidden by default in exports. Review reports before sharing them. Floor plan images stay local and are not included in reports. CSV includes tabular readings. JSON includes survey geometry, DNS results and test history. Route text is shown only in the app.

Reloading discards unsaved readings and floor plans. Optional local history saves up to 100 snapshots and 100 speed results, aliases and preferences as plain text in the folder shown in Settings. Saved records can contain network identifiers. Use **Delete local history** to remove those records. Closing a tab does not stop the local server.

## Development

Run `python -m unittest -v` and `node --check ui.js`. The packaging workflow tests the bundled executable on both operating systems. Physical wireless adapters are needed to validate actual radio readings.

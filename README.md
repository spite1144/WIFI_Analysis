# WiFi Analysis

A lightweight Wi-Fi monitor for macOS and Windows. Check your signal as you move, compare nearby access points and save a report. The dashboard runs in your browser on this computer. No account, browser extension or Python packages required when running from source.

## Quick start

1. Install [Python 3.10 or newer](https://www.python.org/downloads/) if needed.
2. [Download the source ZIP](https://github.com/spite1144/WIFI_Analysis/archive/refs/heads/main.zip) and extract it.
3. Open **Start.command** on macOS or **Start.cmd** on Windows. If the launcher is unavailable, open a terminal in the extracted folder and run `python3 app.py` on macOS or `py -3 app.py` on Windows.
4. Keep the terminal open. If the browser does not open, follow the printed local URL. Select **Quit** or press **Ctrl+C** in the terminal to stop the server. Closing the tab alone leaves the server running.

For a build with Python bundled, sign in to GitHub and open a successful [Test and package run](https://github.com/spite1144/WIFI_Analysis/actions/workflows/build.yml). Download the artifact matching your OS and CPU, extract it and run WiFiAnalysis. The builds are not notarized or publisher-signed. Use the source instructions if your system blocks the executable.

## Using the dashboard

Use the sidebar or the menu button on smaller screens. **Settings** follows the system appearance by default and also offers light and dark modes.

- **Wi-Fi health** estimates radio link quality from available signal and signal-to-noise measurements. Select **How it works** to see the formula. **Diagnostics** flags weak signals, missing identifiers and shared channels.
- **Live Monitor** switches between RSSI and noise, signal-to-noise ratio, transmit rate and adapter quality. Some metrics depend on the adapter.
- **Comparison** compares a saved baseline with the current reading. Save it from Overview before moving the router.
- **Channel Analyzer** groups scan results by band and channel. **Mesh & Roaming** lists radios with the same visible network name and recent changes of access point. A shared name alone does not prove mesh membership.
- **Signal Map** lets you select a measured point from the walk test. **Reports** summarizes the current session before export.

- **Overview** shows the latest 120 readings. Choose a 2, 5 or 10 second interval. A signal of −50 dBm is stronger than −75 dBm. The transmit rate describes the wireless link. Use **Run speed test** for a separate estimate of internet download speed.
- **Wi-Fi Scanner** starts a scan on demand. Search by name or BSSID and filter by band. The counts show access points on each primary channel. They cannot measure traffic or account for every overlapping channel.
- **Walk test** records the latest RSSI at a grid position. Pause at each spot until the next reading, enter an optional room name and click the grid. Green starts at −67 dBm, amber at −75 dBm. Red means weaker. Use **Undo last** to remove a misplaced mark.
- **Export JSON** saves readings, access point changes, scan results, walk points and the latest speed result. Reloading the page clears the session.

## Permissions and privacy

The app uses CoreWLAN on macOS and Native Wi-Fi on Windows. Turn on Wi-Fi and join a network for live readings. If access is restricted, check Location Services for your terminal or app on macOS, or Location access for desktop apps on Windows. Some systems still hide identifiers. Windows may report quality as a percentage instead of RSSI. Walk points require RSSI. Noise and SNR are unavailable on Windows. Scan to match the current BSSID to a band when available.

The server listens on 127.0.0.1. Reports omit SSIDs and BSSIDs but include location labels and timestamps. Review them before sharing. Only the optional speed test contacts Cloudflare, downloading 10 MB over HTTPS. The result includes connection setup time and can be affected by VPNs, Ethernet or other traffic.

This edition focuses on live monitoring, nearby networks and manual survey points. It does not import floor plans, estimate wall distances or run upload tests.

## Development

Run `python -m unittest -v` and `node --check ui.js`. The packaging workflow also starts the bundled server and checks its assets. A physical Wi-Fi adapter is needed to verify radio readings.

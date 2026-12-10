# Connect phones to the chat server

Connect the laptop and phones to the same Wi-Fi network. Run the commands below from the project folder.

## Windows PowerShell

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m server.main
```

If Windows asks whether to allow Python through the firewall, allow it on private networks.

## macOS Terminal

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m server.main
```

## Connect and test

1. Scan the terminal QR code with your phone or enter the printed URL in your browser.
2. If the chat page does not load, add `/health` to the URL. A reachable server returns `ok`.
3. Use a different username on each phone and send a message in both directions.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No phone can load the page | Open `http://127.0.0.1:8000/health` on the laptop. If it works there, check that Python is allowed through the firewall and that everyone is on the same Wi-Fi. If campus or guest Wi-Fi blocks communication between devices, connect everyone to a phone hotspot and restart the server to get the new QR code. |
| The page loads but messages do not arrive | Check that both clients show as connected and that the recipient username matches. |
| Only one phone can connect | Check that the other phones are on the same Wi-Fi and are using different usernames. Try the printed URL directly on each phone. |

## Demo verification

Repeat the QR scan, `/health` check, and two-way messaging test with all four phones on both the home router and a phone hotspot. Record which checks pass on each network.

## Demo-day checklist

- [ ] Charge the laptop and phones. Have a phone hotspot ready.
- [ ] Start the server 10 minutes early with `python -m server.main`.
- [ ] Scan the terminal QR code on all four phones and confirm `/health` returns `ok`.
- [ ] Connect each phone with a different account and verify a two-way exchange between a WebSocket client and an HTTP/SSE client.
- [ ] Bring one printed copy of the final three-page report.
"""load.py - scalability test: how does the server behave with 1, 5, 10 and 20 clients?
(Member 3, task M3.6)

What it does
  It registers (or reuses) the test accounts load00, load01, ... and logs them in.
  For every client count it then opens that many WebSocket clients at the same time.
  Each client sends 50 messages (each to a random OTHER client) one after another
  and waits for the server's ACK before sending the next. We time every
  send -> ACK round trip. With 1 client the messages go to itself.

What it writes
  One line per run in bench/results_scalability.csv, in the team's CSV format:
    run, setting, latency_ms, bytes, notes
  latency_ms  average round trip divided by 2 (the method agreed at the kickoff,
              because phone and laptop clocks differ)
  bytes       average application bytes per message: the MSG frame plus its ACK
  notes       rtt_ms (the full average round trip), p95_rtt_ms, msgs_per_s,
              acked / sent, errors

How to run (from the repo root)
  1. Back up your real database, because the test accounts and ~3000 messages
     are written to the database the server uses:
         copy chat.db chat_backup.db
     (If auth.py reads the CHAT_DB variable like storage.py does, you can instead
      start the server with  $env:CHAT_DB = "bench.db"  and skip the backup.)
  2. Start the server:   uvicorn server.main:app --port 8000
  3. Open http://127.0.0.1:8000/dashboard.html and watch it while the test runs.
  4. In another terminal:   python bench/load.py
     Options: python bench/load.py --url ws://192.168.1.5:8000 --clients 1 5 10 20
              --messages 50 --runs 3
  5. Stop the server and put your database back:
         del chat.db ; ren chat_backup.db chat.db

Needs: pip install websockets   (already installed with uvicorn[standard])
Needs the /ws route to answer every MSG with the ACK from handle_incoming.
"""
import argparse
import asyncio
import csv
import json
import random
import statistics
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # repo root

try:
    import websockets
except ImportError:
    sys.exit("Install the websockets library first:  pip install websockets")

from server.protocol import VERSION  # noqa: E402  (stays in sync with the server)

ACK_TIMEOUT = 5.0  # seconds to wait for an ACK before counting the message as lost
PASSWORD = "loadtest1"  # the same for every test account (the server needs 6+ characters)
CSV_FIELDS = ["run", "setting", "latency_ms", "bytes", "notes"]
CSV_PATH = Path(__file__).with_name("results_scalability.csv")


def http_base(ws_base):
    """ws://host:port -> http://host:port (for the register and login requests)."""
    return ws_base.replace("wss://", "https://", 1).replace("ws://", "http://", 1)


def post_json(url, payload):
    """POST a JSON body and return (status code, parsed JSON answer).

    This blocks, so call it with asyncio.to_thread.
    """
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        try:
            body = json.loads(error.read() or b"{}")
        except ValueError:
            body = {}
        return error.code, body


async def get_tokens(base, names):
    """Register the test accounts (already existing is fine) and log each one in."""
    http = http_base(base)
    tokens = {}
    for name in names:
        credentials = {"username": name, "password": PASSWORD}
        status, body = await asyncio.to_thread(post_json, f"{http}/api/register", credentials)
        if status not in (200, 201, 409):  # 409 = the account exists from an earlier run
            sys.exit(f"Could not register {name}: HTTP {status} {body}")
        status, body = await asyncio.to_thread(post_json, f"{http}/api/login", credentials)
        if status != 200 or "token" not in body:
            sys.exit(f"Could not log in {name}: HTTP {status} {body}")
        tokens[name] = body["token"]
    return tokens


def ws_url(base, token):
    """The WebSocket address for one logged-in test user."""
    return f"{base}/ws?token={token}"


async def read_frames(ws, pending):
    """Read everything the server sends and hand ACK / ERROR answers to the sender.

    pending maps a message id to the future its sender is waiting on. MSG and
    PRESENCE frames (messages from other clients) are read and ignored.
    """
    try:
        async for raw in ws:
            size = len(raw.encode("utf-8")) if isinstance(raw, str) else len(raw)
            try:
                frame = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(frame, dict):
                continue
            kind = frame.get("type")
            if kind == "ACK":
                key = frame.get("id")
            elif kind == "ERROR":
                key = frame.get("ref_id")
            else:
                continue
            waiter = pending.pop(key, None)
            if waiter is not None and not waiter.done():
                waiter.set_result((kind, size))
    except Exception:
        pass  # connection closed: messages still in flight time out in the sender


async def send_messages(ws, pending, name, targets, count):
    """Send `count` messages one by one; time each send -> ACK round trip.

    Returns (list of round trips in ms, list of bytes per message, error count).
    """
    loop = asyncio.get_running_loop()
    rtts, sizes, errors = [], [], 0
    for i in range(count):
        msg_id = f"{name}-{i}-{time.time_ns()}"
        frame = json.dumps(
            {
                "v": VERSION,
                "type": "MSG",
                "id": msg_id,
                "to": random.choice(targets),
                "body": f"load test message {i}",
                "ts": int(time.time() * 1000),
            }
        )
        waiter = loop.create_future()
        pending[msg_id] = waiter
        started = time.perf_counter()
        try:
            await ws.send(frame)
        except Exception:
            errors += count - i  # connection is gone: the rest cannot be sent
            break
        try:
            kind, ack_size = await asyncio.wait_for(waiter, ACK_TIMEOUT)
        except asyncio.TimeoutError:
            pending.pop(msg_id, None)
            if i == 0:  # not even the first message was acknowledged: give up early
                errors += count
                break
            errors += 1
            continue
        if kind != "ACK":
            errors += 1
            continue
        rtts.append((time.perf_counter() - started) * 1000)
        sizes.append(len(frame.encode("utf-8")) + ack_size)
    return rtts, sizes, errors


async def run_once(base, tokens, n_clients, count, run_no):
    """One run: n_clients connect together, all send, then everybody disconnects."""
    names = list(tokens)[:n_clients]
    sockets = await asyncio.gather(
        *[websockets.connect(ws_url(base, tokens[name])) for name in names]
    )
    pendings = [{} for _ in sockets]
    readers = [
        asyncio.create_task(read_frames(ws, pending))
        for ws, pending in zip(sockets, pendings)
    ]
    await asyncio.sleep(0.3)  # let the PRESENCE messages of the connects settle

    started = time.perf_counter()
    results = await asyncio.gather(
        *[
            send_messages(ws, pending, name, [t for t in names if t != name] or [name], count)
            for ws, pending, name in zip(sockets, pendings, names)
        ]
    )
    wall = time.perf_counter() - started

    for ws in sockets:
        await ws.close()
    for task in readers:
        task.cancel()
    await asyncio.sleep(0.7)  # give the server time to clean up the connections

    rtts = [r for result in results for r in result[0]]
    sizes = [s for result in results for s in result[1]]
    errors = sum(result[2] for result in results)
    sent = n_clients * count
    if not rtts:
        return {
            "run": run_no, "setting": f"{n_clients} clients", "latency_ms": "",
            "bytes": "", "notes": f"no ACK received; errors={errors}; sent={sent}",
        }
    mean_rtt = statistics.mean(rtts)
    p95 = statistics.quantiles(rtts, n=20)[-1] if len(rtts) > 1 else rtts[0]
    return {
        "run": run_no,
        "setting": f"{n_clients} clients",
        "latency_ms": round(mean_rtt / 2, 2),
        "bytes": round(statistics.mean(sizes)),
        "notes": (
            f"rtt_ms={mean_rtt:.2f}; p95_rtt_ms={p95:.2f}; "
            f"msgs_per_s={len(rtts) / wall:.1f}; acked={len(rtts)}/{sent}; errors={errors}"
        ),
    }


def write_csv(rows):
    """Append the rows to the CSV file (header only when the file is new)."""
    is_new = not CSV_PATH.exists()
    with open(CSV_PATH, "a", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS)
        if is_new:
            writer.writeheader()
        writer.writerows(rows)


def print_summary(rows):
    """A small table for the terminal: the average over the runs of each setting."""
    print("\nSummary (average over runs)")
    print(f"{'clients':>8} {'rtt ms':>9} {'msgs/s':>9} {'errors':>7}")
    for setting in dict.fromkeys(row["setting"] for row in rows):
        group = [r for r in rows if r["setting"] == setting and r["latency_ms"] != ""]
        if not group:
            print(f"{setting:>8}  no result")
            continue
        notes = [
            dict(p.split("=") for p in r["notes"].replace(" ", "").split(";") if "=" in p)
            for r in group
        ]
        rtt = statistics.mean(float(n["rtt_ms"]) for n in notes)
        rate = statistics.mean(float(n["msgs_per_s"]) for n in notes)
        errs = sum(int(n["errors"]) for n in notes)
        print(f"{setting.split()[0]:>8} {rtt:>9.2f} {rate:>9.1f} {errs:>7}")


async def main(args):
    names = [f"load{i:02d}" for i in range(max(args.clients))]
    try:
        tokens = await get_tokens(args.url, names)
    except OSError:
        sys.exit(f"Cannot reach the server at {args.url}. Is it running?")
    rows = []
    for n_clients in args.clients:
        for run_no in range(1, args.runs + 1):
            try:
                row = await run_once(args.url, tokens, n_clients, args.messages, run_no)
            except OSError:
                sys.exit(f"Lost the connection to {args.url}. Is the server still running?")
            if row["latency_ms"] == "":
                sys.exit(
                    f"\n{row['setting']}: no ACK came back. Check that the /ws route answers "
                    "every MSG with the ACK from handle_incoming, and that no browser is "
                    "logged in as one of the loadNN accounts (one connection per user).\n"
                    "Nothing was saved."
                )
            rows.append(row)
            print(f"{row['setting']:>11} run {run_no}: {row['notes']}")
    write_csv(rows)
    print(f"\nSaved {len(rows)} rows to {CSV_PATH}")
    print_summary(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Scalability test for the chat server")
    parser.add_argument("--url", default="ws://127.0.0.1:8000", help="server address")
    parser.add_argument("--clients", type=int, nargs="+", default=[1, 5, 10, 20])
    parser.add_argument("--messages", type=int, default=50, help="messages per client")
    parser.add_argument("--runs", type=int, default=3, help="repeats per client count")
    asyncio.run(main(parser.parse_args()))
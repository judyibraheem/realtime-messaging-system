
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import PlainTextResponse
from starlette.types import Scope
from server.sse_routes import router as sse_router 
from server.ws_routes import router as ws_router
from server.metrics import router as metrics_router
from server.auth import router as auth_router
from server.benchmark_routes import router as benchmark_router
import socket
import qrcode

app = FastAPI()

# Register the SSE and POST endpoints first.
app.include_router(sse_router)
app.include_router(ws_router)
app.include_router(metrics_router)
app.include_router(auth_router)
app.include_router(benchmark_router)

# Serve the browser interface.
@app.get("/health", response_class=PlainTextResponse)
async def health():
    return "ok"

class ClientStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope: Scope):
        response = await super().get_response(path, scope)
        # Revalidate the app shell and scripts so deployments stay in sync.
        response.headers["Cache-Control"] = "no-cache"
        return response


app.mount(
    "/",
    ClientStaticFiles(directory="client", html=True),
    name="client"
)

def get_lan_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("8.8.8.8", 80))
            return probe.getsockname()[0]
        except OSError:
            return None


if __name__ == "__main__":
    import uvicorn

    lan_ip = get_lan_ip()

    if lan_ip:
        url = f"http://{lan_ip}:8000"
        print(f"Open on your phone: {url}", flush=True)

        qr = qrcode.QRCode(border=4)
        qr.add_data(url)
        qr.print_ascii(tty=False)
    else:
        print("Could not detect the LAN IP. Check it with ipconfig.", flush=True)

    # A WebSocket ping every 5 s: a phone that vanishes (airplane mode) misses
    # the pong and is removed within about 10 s, so the online count drops.
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8000,
        timeout_graceful_shutdown=5,
        ws_ping_interval=5,
        ws_ping_timeout=5,
    )

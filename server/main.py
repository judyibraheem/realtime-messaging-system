
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from server.sse_routes import router as sse_router 
from server.ws_routes import router as ws_router
from server.metrics import router as metrics_router
from server.auth import router as auth_router

app = FastAPI()

# Register the SSE and POST endpoints first.
app.include_router(sse_router)
app.include_router(ws_router)
app.include_router(metrics_router)
app.include_router(auth_router)

# Serve the browser interface.
app.mount(
    "/",
    StaticFiles(directory="client", html=True),
    name="client"
)

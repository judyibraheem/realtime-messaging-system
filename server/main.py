
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from server.sse_routes import router as sse_router 
from server.ws_routes import router as ws_router

app = FastAPI()

# Register the SSE and POST endpoints first.
app.include_router(sse_router)
app.include_router(ws_router)

# Serve the browser interface.
app.mount(
    "/",
    StaticFiles(directory="client", html=True),
    name="client"
)


from fastapi import FastAPI
from server.sse_routes import router

app = FastAPI()

app.include_router(router)

@app.get("/")
async def home():
    return {"message": "Chat server is running"}

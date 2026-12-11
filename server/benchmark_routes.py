"""benchmark_routes.py - helper for the report tests (client/benchmark/team_tests.js)."""

from fastapi import APIRouter, Request

router = APIRouter()


def request_header_bytes(method, path, headers):
    """Size of an HTTP/1.1 request before its body: request line + headers + blank line."""
    size = len(f"{method} {path} HTTP/1.1\r\n".encode("utf-8"))
    for name, value in headers:
        size += len(name) + len(": ") + len(value) + len("\r\n")
    return size + len("\r\n")


@router.post("/api/request-size")
async def request_size(request: Request):
    """Tell the browser how many header bytes one message POST costs (protocol B).

    A page cannot see the headers its browser adds, so the server counts them.
    The path is counted as /api/messages because that is what is being measured.
    """
    return {
        "header_bytes": request_header_bytes(
            "POST", "/api/messages", request.scope["headers"]
        )
    }

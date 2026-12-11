
import sqlite3
import secrets
import hashlib
import hmac
import time
import os

from fastapi import APIRouter
from fastapi.responses import JSONResponse

router = APIRouter()

DB_PATH = os.environ.get("CHAT_DB", "chat.db")

ITERATIONS = 100_000
SALT_SIZE = 16





def get_db():
    return sqlite3.connect(DB_PATH)


def create_auth_tables():
    conn = get_db()

    conn.execute("""
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            password_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            created_at REAL NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            created_at REAL NOT NULL,
            FOREIGN KEY (username) REFERENCES users(username)
        )
    """)

    conn.commit()
    conn.close()


create_auth_tables()




def hash_password(password, salt):
    """
    Hash a password using PBKDF2-HMAC-SHA256.
    """

    password_bytes = password.encode("utf-8")

    hashed = hashlib.pbkdf2_hmac(
        "sha256",
        password_bytes,
        salt,
        ITERATIONS
    )

    return hashed.hex()




@router.post("/api/register")
async def register(data: dict):

    username = data.get("username", "")
    password = data.get("password", "")

    if not isinstance(username, str):
        return JSONResponse(
            status_code=400,
            content={"error": "Invalid username"}
        )

    if (not username.isascii() or not username.isalnum() or not 3 <= len(username) <= 20) :
        return JSONResponse(
            status_code=400,
            content={
                "error": "Username must be 3-20 letters or numbers"
            }
        )

    if not isinstance(password, str) or len(password) < 6:
        return JSONResponse(
            status_code=400,
            content={
                "error": "Password must be at least 6 characters"
            }
        )

    conn = get_db()

    existing = conn.execute(
        "SELECT username FROM users WHERE username = ?",
        (username,)
    ).fetchone()

    if existing:
        conn.close()

        return JSONResponse(
            status_code=409,
            content={"error": "Username already exists"}
        )

    salt = secrets.token_bytes(SALT_SIZE)    

    password_hash = hash_password(password, salt)

    conn.execute(
        """
        INSERT INTO users (username, password_hash, salt, created_at)
        VALUES (?, ?, ?, ?)
        """,
        (
            username,
            password_hash,
            salt.hex(),
            time.time()
        )
    )

    conn.commit()
    conn.close()

    return {
        "ok": True,
        "message": "Account created successfully"
    }





@router.post("/api/login")
async def login(data: dict):

    username = data.get("username", "")
    password = data.get("password", "")

    conn = get_db()

    user = conn.execute(
        """
        SELECT password_hash, salt
        FROM users
        WHERE username = ?
        """,
        (username,)
    ).fetchone()

    if user is None:
        conn.close()

        return JSONResponse(
            status_code=401,
            content={"error": "Invalid username or password"}
        )

    stored_hash, stored_salt = user

    salt = bytes.fromhex(stored_salt)

    entered_hash = hash_password(password, salt)

    if not hmac.compare_digest(entered_hash, stored_hash):
        conn.close()

        return JSONResponse(
            status_code=401,
            content={"error": "Invalid username or password"}
        )

    token = secrets.token_hex(16)

    conn.execute(
        """
        INSERT INTO sessions (token, username, created_at)
        VALUES (?, ?, ?)
        """,
        (token, username, time.time())
    )

    conn.commit()
    conn.close()

    return {
        "ok": True,
        "token": token,
        "username": username
    }





def verify_token(token):
    """
    Returns the username if token is valid.
    Returns None if token is invalid.
    """

    if not token:
        return None

    conn = get_db()

    result = conn.execute(
        """
        SELECT username
        FROM sessions
        WHERE token = ?
        """,
        (token,)
    ).fetchone()

    conn.close()

    if result is None:
        return None

    return result[0]




@router.post("/api/logout")
async def logout(data: dict):

    token = data.get("token")

    if not token:
        return JSONResponse(
            status_code=400,
            content={"error": "Token required"}
        )

    conn = get_db()

    conn.execute(
        "DELETE FROM sessions WHERE token = ?",
        (token,)
    )

    conn.commit()
    conn.close()

    return {"ok": True, "message": "Logged out"}


"""
metrics.py

Collects server statistics for the real-time messaging system.
Provides a GET /metrics endpoint for the dashboard.
"""

import time
from collections import deque

from fastapi import APIRouter

from server.connection_manager import manager  #Creates an API router for the metrics endpoint.

router = APIRouter()


class Metrics:

    def __init__(self):
        """Initialize counters and timestamps for metrics collection."""
        # Total counters for each protocol
        self.messages = {"A": 0, "B": 0}
        self.bytes_in = {"A": 0, "B": 0}
        self.bytes_out = {"A": 0, "B": 0}

        
        self.errors = 0
        self.connects = 0
        self.disconnects = 0

        # Store recent events (timestamp, bytes)
        self.message_times = deque(maxlen=1000)
        self.byte_times = deque(maxlen=1000)

        
        self.start_time = time.time()

    def record(self, event, protocol, nbytes=0):
        """
        Events:
        message_in, message_out, error, connect, disconnect
        """

        if protocol not in ("A", "B"):
            return

        now = time.time()

        if event == "message_in":
            self.messages[protocol] += 1
            self.bytes_in[protocol] += nbytes
            self.message_times.append(now)
            self.byte_times.append((now, nbytes))

        elif event == "message_out":
            self.bytes_out[protocol] += nbytes
            self.byte_times.append((now, nbytes))

        elif event == "error":
            self.errors += 1

        elif event == "connect":
            self.connects += 1

        elif event == "disconnect":
            self.disconnects += 1

    def get_rates(self):
        """
        Calculate message and byte rates over the last 10 seconds.
        """
        now = time.time()

        recent_messages = sum(
            1 for t in self.message_times if now - t <= 10
        )

        recent_bytes = sum(
            size for t, size in self.byte_times if now - t <= 10
        )

        return {
            "messages_per_second": recent_messages / 10,
            "bytes_per_second": recent_bytes / 10
        }

    def get_stats(self):
        """
        Return all metrics as a dictionary.
        """

        connections = {
            "A": 0,
            "B": 0
        }

        for protocol in manager.protocol.values():
            if protocol in connections:
                connections[protocol] += 1  #currently connected clients per protocol

        stats = {
            "messages": self.messages,
            "bytes_in": self.bytes_in,
            "bytes_out": self.bytes_out,
            "errors": self.errors,
            "connects": self.connects,
            "disconnects": self.disconnects,
            "connections": connections,
            "online_users": len(manager.online),
            "uptime": int(time.time() - self.start_time)
        }

        stats.update(self.get_rates())

        return stats


# One shared metrics object
metrics = Metrics()


#This creates an HTTP GET endpoint.
@router.get("/metrics") 
async def get_metrics():
    """
    Return current server metrics as JSON.
    """
    return metrics.get_stats()
 
"""
Weight in Planet — live UI over USB serial from ESP8266.

Usage:
  pip install -r requirements.txt
  python server.py
  python server.py --port COM3
  Open http://127.0.0.1:5000
"""

from __future__ import annotations

import argparse
import json
import threading
import time
from pathlib import Path

import serial
import serial.tools.list_ports
from flask import Flask, Response, jsonify, request, send_from_directory

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"

# Must match firmware gravity ratios
PLANETS = [
    {"id": "mercury", "name": "Mercury", "g": 0.378},
    {"id": "venus", "name": "Venus", "g": 0.907},
    {"id": "moon", "name": "Moon", "g": 0.166},
    {"id": "mars", "name": "Mars", "g": 0.377},
    {"id": "jupiter", "name": "Jupiter", "g": 2.530},
    {"id": "saturn", "name": "Saturn", "g": 1.065},
    {"id": "uranus", "name": "Uranus", "g": 0.886},
    {"id": "neptune", "name": "Neptune", "g": 1.140},
    {"id": "pluto", "name": "Pluto", "g": 0.063},
]

NOISE_FLOOR_G = 5.0

app = Flask(__name__, static_folder=str(STATIC), static_url_path="/static")

_state_lock = threading.Lock()
_state = {
    "connected": False,
    "port": None,
    "earth_g": 0.0,
    "empty": True,
    "updated_at": 0.0,
    "error": None,
}
_serial = None
_serial_lock = threading.Lock()
_stop = threading.Event()


def list_ports():
    return [
        {"device": p.device, "description": p.description or p.device}
        for p in serial.tools.list_ports.comports()
    ]


def parse_weight_line(line: str) -> float | None:
    if not line.startswith("WEIGHT_G,"):
        return None
    parts = line.split(",")
    if len(parts) < 2:
        return None
    try:
        return float(parts[1])
    except ValueError:
        return None


def set_state(**kwargs):
    with _state_lock:
        _state.update(kwargs)
        _state["updated_at"] = time.time()


def get_state():
    with _state_lock:
        earth_g = float(_state["earth_g"])
        empty = bool(_state["empty"]) or abs(earth_g) < NOISE_FLOOR_G
        worlds = []
        for p in PLANETS:
            worlds.append(
                {
                    **p,
                    "weight_g": 0.0 if empty else earth_g * p["g"],
                    "weight_kg": 0.0 if empty else (earth_g * p["g"]) / 1000.0,
                }
            )
        return {
            "connected": _state["connected"],
            "port": _state["port"],
            "empty": empty,
            "earth_g": 0.0 if empty else earth_g,
            "earth_kg": 0.0 if empty else earth_g / 1000.0,
            "worlds": worlds,
            "updated_at": _state["updated_at"],
            "error": _state["error"],
        }


def reader_loop(port: str, baud: int):
    global _serial
    set_state(connected=False, port=port, error=None)
    try:
        ser = serial.Serial(port, baud, timeout=1)
    except Exception as exc:
        set_state(connected=False, error=str(exc))
        return

    with _serial_lock:
        _serial = ser

    set_state(connected=True, port=port, error=None)
    try:
        while not _stop.is_set():
            try:
                raw = ser.readline()
            except Exception as exc:
                set_state(connected=False, error=str(exc))
                break
            if not raw:
                continue
            line = raw.decode("utf-8", errors="replace").strip()
            if "Empty" in line:
                set_state(earth_g=0.0, empty=True)
                continue
            grams = parse_weight_line(line)
            if grams is None:
                continue
            set_state(earth_g=grams, empty=abs(grams) < NOISE_FLOOR_G)
    finally:
        try:
            ser.close()
        except Exception:
            pass
        with _serial_lock:
            if _serial is ser:
                _serial = None
        set_state(connected=False)


def start_reader(port: str, baud: int = 115200):
    stop_reader()
    _stop.clear()
    t = threading.Thread(target=reader_loop, args=(port, baud), daemon=True)
    t.start()


def stop_reader():
    global _serial
    _stop.set()
    with _serial_lock:
        if _serial is not None:
            try:
                _serial.close()
            except Exception:
                pass
            _serial = None
    time.sleep(0.15)
    _stop.clear()
    set_state(connected=False)


def send_cmd(cmd: str) -> bool:
    with _serial_lock:
        if _serial is None or not _serial.is_open:
            return False
        _serial.write(cmd.encode("ascii"))
        return True


@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.get("/api/ports")
def api_ports():
    return jsonify({"ports": list_ports()})


@app.get("/api/state")
def api_state():
    return jsonify(get_state())


@app.post("/api/connect")
def api_connect():
    data = request.get_json(silent=True) or {}
    port = data.get("port") or request.args.get("port")
    if not port:
        return jsonify({"ok": False, "error": "port required"}), 400
    baud = int(data.get("baud", 115200))
    start_reader(port, baud)
    time.sleep(0.3)
    return jsonify({"ok": True, "state": get_state()})


@app.post("/api/disconnect")
def api_disconnect():
    stop_reader()
    return jsonify({"ok": True, "state": get_state()})


@app.post("/api/tare")
def api_tare():
    if not send_cmd("t"):
        return jsonify({"ok": False, "error": "not connected"}), 400
    return jsonify({"ok": True})


@app.get("/api/stream")
def api_stream():
    def event_stream():
        last = None
        while True:
            payload = get_state()
            blob = json.dumps(payload)
            if blob != last:
                yield f"data: {blob}\n\n"
                last = blob
            time.sleep(0.2)

    return Response(event_stream(), mimetype="text/event-stream")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", help="Serial port to auto-connect, e.g. COM3")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--http-port", type=int, default=5000)
    args = parser.parse_args()

    if args.port:
        start_reader(args.port, args.baud)

    print(f"Weight in Planet UI → http://{args.host}:{args.http_port}")
    if args.port:
        print(f"Serial: {args.port} @ {args.baud}")
    else:
        print("Pick a COM port in the browser UI.")

    app.run(host=args.host, port=args.http_port, threaded=True, debug=False)


if __name__ == "__main__":
    main()

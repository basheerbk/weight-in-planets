"""
Read Weight in Planet lines from ESP8266 USB serial.

Usage:
  pip install pyserial
  python read_serial.py COM3
  python read_serial.py COM3 --baud 115200
"""

from __future__ import annotations

import argparse
import sys

try:
    import serial
except ImportError:
    print("Install pyserial: pip install pyserial", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description="Read planet weights from ESP8266")
    parser.add_argument("port", help="Serial port, e.g. COM3 or /dev/ttyUSB0")
    parser.add_argument("--baud", type=int, default=115200)
    args = parser.parse_args()

    with serial.Serial(args.port, args.baud, timeout=1) as ser:
        print(f"Listening on {args.port} @ {args.baud}. Ctrl+C to stop.\n")
        while True:
            line = ser.readline().decode("utf-8", errors="replace").strip()
            if not line:
                continue
            if line.startswith("WEIGHT_G,"):
                parts = line.split(",")
                # WEIGHT_G,earth,Name,val,Name,val,...
                try:
                    earth = float(parts[1])
                except (IndexError, ValueError):
                    print(line)
                    continue
                print(f"\nEarth: {earth:.1f} g")
                for i in range(2, len(parts) - 1, 2):
                    name = parts[i]
                    try:
                        val = float(parts[i + 1])
                    except (IndexError, ValueError):
                        break
                    print(f"  {name}: {val:.1f} g")
            else:
                print(line)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped.")

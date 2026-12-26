"""DriveSpec internal signal evaluation service. Python 3.11+, standard library."""
import csv
import io
import json
import math
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def evaluate(trace, tolerance, hold_ms):
    if not (0 < tolerance <= 100 and 1 <= hold_ms <= 60000):
        raise ValueError("Invalid tolerance or hold time.")
    rows = csv.reader(io.StringIO(trace.lstrip("\ufeff")), strict=True)
    if next(rows, []) != ["time_ms", "target_kmh", "actual_kmh"]:
        raise ValueError("Expected time_ms,target_kmh,actual_kmh")
    samples = []
    for i, row in enumerate(rows, 2):
        if len(row) != 3 or not row[0].isascii() or not row[0].isdigit():
            raise ValueError(f"Invalid timestamp or column count on line {i}.")
        t, target, actual = int(row[0]), float(row[1]), float(row[2])
        if t > 86400000 or not (0 <= target <= 500 and 0 <= actual <= 500):
            raise ValueError(f"Time or speed out of range on line {i}.")
        if samples and not 0 < t - samples[-1][0] <= 1000:
            raise ValueError(f"Time must increase by 1 to 1000 ms on line {i}.")
        samples.append((t, target, actual))
        if len(samples) > 20000:
            raise ValueError("Maximum 20,000 samples.")
    if len(samples) < 2:
        raise ValueError("At least two samples required.")

    # Each sample describes the interval until the next timestamp (zero-order hold).
    events = []
    start = None
    squared = peak = 0.0
    for (t, target, actual), (end, _, _) in zip(samples, samples[1:]):
        error = abs(target - actual)
        squared += error ** 2 * (end - t)
        if error > tolerance + 1e-9:
            if start is None:
                start = t
            peak = max(peak, error)
            if end != samples[-1][0]:
                continue
            t = end
        if start is not None:
            if t - start >= hold_ms:
                events.append(dict(startMs=start, endMs=t, peakKmh=round(peak, 3)))
            start, peak = None, 0.0
    duration = samples[-1][0] - samples[0][0]
    return dict(verdict="FAIL" if events else "PASS", durationMs=duration,
                rmse=round(math.sqrt(squared / duration), 4),
                events=events, samples=samples)


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/evaluate":
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 6500000:
                raise ValueError("Invalid request size.")
            data = json.loads(self.rfile.read(size))
            result = evaluate(data["trace"], data["tolerance"], data["holdMs"])
            status = 200
        except (ValueError, KeyError, TypeError, AttributeError, csv.Error) as exc:
            result, status = {"error": str(exc)[:160]}, 400
        payload = json.dumps(result).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    ThreadingHTTPServer((os.getenv("ANALYZER_HOST", "127.0.0.1"), 8091), Handler).serve_forever()

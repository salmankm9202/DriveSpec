"""Run locally with python -m unittest -v. Set DRIVE_API to include HTTP tests."""
import concurrent.futures
import json
import os
import unittest
import urllib.request
import uuid
from pathlib import Path
from analyzer import evaluate

HEADER = "time_ms,target_kmh,actual_kmh\n"
API = os.getenv("DRIVE_API")


class Analysis(unittest.TestCase):
    def test_sample(self):
        result = evaluate(Path("sample.csv").read_text(), 3, 800)
        self.assertEqual([e["startMs"] for e in result["events"]], [13100, 38700])
        self.assertEqual(result["verdict"], "FAIL")

    def test_boundary(self):
        self.assertEqual(evaluate(HEADER+"0,20,17\n800,20,0", 3, 800)["verdict"], "PASS")

    def test_final_interval(self):
        r = evaluate(HEADER+"0,10,14\n800,10,10", 3, 800)
        self.assertEqual(r["events"], [dict(startMs=0, endMs=800, peakKmh=4)])

    def test_weighted_rmse(self):
        r = evaluate(HEADER+"0,10,14\n100,10,10\n400,10,10", 3, 800)
        self.assertEqual(r["rmse"], 2)
        self.assertFalse(r["events"])

    def test_invalid_samples(self):
        for last in ["0,2,3", "1001,2,3", "300,nan,1", "300,-1,1", "600,2"]:
            with self.subTest(last=last), self.assertRaises(ValueError):
                evaluate(HEADER+"0,2,3\n"+last, 3, 800)


@unittest.skipUnless(API, "Set DRIVE_API to test the running stack")
class Integration(unittest.TestCase):
    def setUp(self):
        self.body = dict(name=str(uuid.uuid4()), trace=Path("sample.csv").read_text(),
                         tolerance=3, holdMs=800)

    def submit(self, _=None):
        req = urllib.request.Request(API+"/api/runs", json.dumps(self.body).encode(),
                                     {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=12) as response:
            return response.status, json.load(response)["id"]

    def test_concurrent_duplicates(self):
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            results = list(pool.map(self.submit, range(4)))
        self.assertEqual(len({i for _, i in results}), 1)
        self.assertEqual(sorted(s for s, _ in results), [200, 200, 200, 201])

    def test_export(self):
        code, key = self.submit()
        self.assertEqual(code, 201)
        with urllib.request.urlopen(f"{API}/api/runs/{key}?download=true") as r:
            self.assertIn("attachment", r.headers["Content-Disposition"])
            self.assertEqual(len(json.load(r)["result"]["events"]), 2)

    def test_bad_trace(self):
        self.body["trace"] = "invalid"
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.submit()
        self.assertEqual(error.exception.code, 400)

    def test_bad_settings(self):
        self.body["holdMs"] = 0
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.submit()
        self.assertEqual(error.exception.code, 400)

# DriveSpec

[Open the interactive demo](https://salmankm9202.github.io/DriveSpec.html) · [Frontend source](app.ts) · [Portfolio](https://salmankm9202.github.io/)

## Angular 22 and TypeScript workspace

Switch from speed to absolute error, inspect samples by clicking the SVG trace and jump to each failure from the table. Export a CSV of failure intervals or download the full JSON report. The hosted demo uses three precomputed synthetic reports. Start the local API at the root URL for custom CSV analysis and SQLite persistence.

The compiled interface is included for immediate use. To change the UI, edit `app.ts` and `styles.css`, then rebuild with Node.js 24 and npm.

```sh
npm ci
npm run build
```

The build embeds dependencies and the sample data into `index.html`. This keeps the interface usable offline. Angular templates are compiled at runtime via @angular/compiler for this demo.

**Automotive speed-tracking validation with ASP.NET Core, Python and SQLite.**

A test engineer needs to know whether a controller followed its commanded speed. DriveSpec compares timestamped signals, separates brief excursions from sustained failures, and saves a reproducible report for each test configuration.

![DriveSpec dashboard showing the two sustained deviations in the synthetic cruise-control trace](preview.png)

## Run the demo

With Docker Compose, run `docker compose up --build` from the project directory. Open [localhost:5080](http://localhost:5080) and select **Run analysis**. The included synthetic trace needs no upload. Reports persist in the reports volume across restarts.

| Tolerance | Minimum duration | Expected result |
| --- | --- | --- |
| 3 km/h | 800 ms | FAIL at 13.1–17.0 s and 38.7–42.9 s |
| 3 km/h | 100 ms | FAIL including the short excursion near 27 s |
| 12 km/h | 800 ms | PASS |

Select a previous run to compare settings, inspect the chart with the pointer, or download its JSON report. Changing a threshold changes the acceptance rule, not the measured performance.

### Native Linux setup

Install .NET 10 SDK, Python 3.11+ and the system SQLite runtime (libsqlite3-0 on Debian/Ubuntu). Start these commands in separate terminals at the repository root.

```sh
python3 analyzer.py
```

```sh
dotnet run --urls http://127.0.0.1:5080
```

## Architecture

```mermaid
flowchart LR
  Dashboard -->|JSON over HTTP| API[ASP.NET Core]
  API -->|POST /evaluate| Python[Python signal analysis]
  API -->|Parameterized SQL| DB[(SQLite)]
```

- **Program.cs** validates settings, calls the internal service with an eight-second timeout and stores complete reports. A unique fingerprint of the serialized request prevents concurrent duplicate writes.
- **analyzer.py** validates CSV, calculates time-weighted root mean square error and groups continuous excursions. No third-party Python packages required.
- **index.html** renders the target and actual signals with SVG, shows failure intervals and reads history from the API.

## API example

```sh
curl -i http://127.0.0.1:5080/api/runs -H 'Content-Type: application/json' \
  -d '{"name":"Step response","tolerance":3,"holdMs":800,"trace":"time_ms,target_kmh,actual_kmh\n0,50,44\n800,50,50"}'
```

| Endpoint | Response |
| --- | --- |
| POST /api/runs | 201 and new ID, 200 for identical input, 400 for invalid data, 503 if analysis is unavailable |
| GET /api/runs | Latest 50 runs, newest first |
| GET /api/runs/{id} | Stored settings, UTC time, samples, verdict, RMSE and events |
| GET /api/runs/{id}?download=true | Downloadable JSON report |

## Calculation and limits

Use the [sample CSV](sample.csv) header. Supply 2–20,000 samples with integer timestamps in milliseconds (0–86,400,000), gaps of 1–1,000 ms and speeds from 0 to 500 km/h. The UI accepts up to 1 MB. The HTTP request limit is 1.2 MB including JSON encoding.

Each sample holds until the next timestamp. The last sample closes the trace. An event starts when absolute speed error exceeds tolerance and qualifies when its continuous duration reaches the minimum. RMSE is the square root of the sum of squared errors weighted by interval duration, divided by total duration inside the square root.

This local engineering demo uses synthetic data. It does not synchronize clocks or infer the cause of a deviation. The API has no authentication. Keep it on localhost and use non-sensitive test traces. It is not a safety certification tool.

## Tests

Run from the project root with the services running. Integration tests write synthetic runs to the configured database. For isolated testing set DRIVE_DB to a temporary path before launching the API.

```sh
DRIVE_API=http://127.0.0.1:5080 python3 -m unittest -v
```

Without DRIVE_API only the five analysis tests run. The four HTTP tests cover validation in both services, report export and simultaneous duplicate submissions.

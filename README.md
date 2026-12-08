# NSE Seller Intelligence

A free, local-first web app that reads option-seller footprints — open interest,
change in OI, volume, and floor-pivot agreement — across multiple NIFTY option
expiries, weighs the evidence, and shows evidence-based support / resistance
zones for the next session, with the reasoning behind every level.

- **100% free stack** — no paid APIs, no database, no subscriptions. Runs on
  Render's free tier (or any static/Node host, or your own machine).
- **Local-first** — downloaded reports and analyses live in your browser's
  IndexedDB. The server is a thin, read-only proxy and retains nothing.
- **Honest by design** — every level carries its evidence and its limitations;
  the engine reports UNVALIDATED rather than claim accuracy on small samples;
  simulated test data is always watermarked, never silently substituted.
- **Dynamic calendar** — NSE holidays, special sessions (e.g. Muhurat trading)
  and the Thursday→Tuesday weekly-expiry changeover (Sep 2025) are handled from
  versioned calendar data with live refresh; unverified dates are flagged, never
  assumed.

> Not investment advice. Option-seller positioning is inferred from public
> data, not directly observed.

---

## 1. What you need

- A free [GitHub](https://github.com) account
- A free [Render](https://render.com) account (sign up with your GitHub account — fastest)
- Nothing else. No coding, no API keys, no credit card.

## 2. Put the code on GitHub (5 minutes)

1. On GitHub, click the **+** (top right) → **New repository**.
2. Name it anything you like, e.g. `nse-seller-intelligence`. Keep it **Public**
   (Render's free tier requires a public repo — the code contains no secrets).
3. Click **Create repository**.
4. On the new repo page, click **uploading an existing file** (or "Add file" →
   "Upload files").
5. Unzip this project zip on your computer, then **drag the entire contents**
   (all files and folders — `src`, `server`, `public`, `index.html`,
   `package.json`, etc.) into the upload box.
   - Do **not** upload `node_modules` or `dist` — they are listed in
     `.gitignore` and rebuilt automatically. (If you use `git` on your computer
     instead: `git init && git add . && git commit -m "init" && git remote add origin <your-repo-url> && git push -u origin main`.)
6. Click **Commit changes**.

## 3. Host it on Render (5 minutes)

1. Go to [dashboard.render.com](https://dashboard.render.com) and click
   **New → Web Service**.
2. Click **Connect a repository** and pick the GitHub repo you just created
   (Render will ask for read access the first time — approve it).
3. Fill in the form:
   - **Name**: `nse-seller-intelligence` (this becomes your web address)
   - **Region**: Singapore or Frankfurt (closest to India)
   - **Branch**: `main`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
4. Choose the **Free** instance type.
5. Click **Create Web Service**.

Render builds (~2 minutes) and gives you a live URL like
`https://nse-seller-intelligence.onrender.com`. Every time you push new code to
GitHub, Render redeploys automatically.

> A `render.yaml` is included at the repo root, so if Render asks "Use existing
> render.yaml?" just confirm — it fills in the same build/start commands.

## 4. Run it on your own computer instead (optional)

```bash
npm install       # once
npm run build     # once
npm start         # serves the app + data proxy on http://localhost:8787
```

Or during development: `npm run server` in one terminal (the proxy on :8787)
and `npm run dev` in another (the Vite dev server on :5173, which forwards
`/api` to the proxy).

## 5. How data flows

```
Browser app ──► this repo's tiny Node proxy (/api/market/*) ──► free public sources
                                                                  • NSE official
                                                                    (option chain,
                                                                    holiday master,
                                                                    UDiFF bhavcopy)
                                                                  • Yahoo Finance
                                                                    (chain/chart
                                                                    fallback)
                                                                  • Stooq (daily
                                                                    OHLC fallback)
```

The proxy exists only because browsers block cross-site requests to NSE. It adds
no key, stores nothing, and only forwards an allowlisted set of read-only
endpoints. If a source is unreachable, the app shows that source's status
(open the **Sources & log** tab) and degrades gracefully — it never fabricates
data. The **Simulated mode** switch on the Dashboard produces clearly
watermarked synthetic data for testing the full pipeline offline.

## 6. Project layout

```
server/index.mjs        Zero-dependency proxy: serves dist/ + /api/market/*
src/pages/              Landing, Dashboard, Storage, Backtest
src/lib/engine/         Seller-position scoring, pivots, backtesting
src/lib/calendar/       Dynamic NSE calendar + expiry rules + bundled snapshot
src/lib/data/           Provider clients, normalizers, orchestrator, simulation
src/lib/storage/        IndexedDB wrapper + repository + backup
src/test/               Vitest unit tests (npm test)
public/                 PWA manifest, service worker, icons
```

## 7. Scripts

| Command              | What it does                                   |
| -------------------- | ---------------------------------------------- |
| `npm install`        | Install dependencies                           |
| `npm run dev`        | Vite dev server with hot reload (port 5173)    |
| `npm run server`     | Data proxy + static server (port 8787)         |
| `npm start`          | Production server (serves `dist/` + proxy)     |
| `npm run build`      | Type-check and build to `dist/`                |
| `npm test`           | Run the unit-test suite                        |

## 8. Privacy

Everything you collect is stored in your own browser (IndexedDB) and can be
exported, inspected, and deleted from the **Storage** page — by date, by year,
or entirely. Clearing browser data removes local files unless you export a
backup first. The deployed server has no database and writes nothing to disk.

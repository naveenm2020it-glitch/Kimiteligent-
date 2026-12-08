/**
 * NSE Seller Intelligence — lightweight proxy server (zero dependencies).
 *
 * Why this exists: browsers cannot call nseindia.com directly (CORS + Akamai
 * bot protection), so this proxy fetches public NSE / Yahoo / Stooq endpoints
 * server-side and forwards them. It is stateless and retains NOTHING — all
 * reports and analyses live in the user's browser storage (local-first).
 *
 * Run:  node server/index.mjs        (serves dist/ + /api on $PORT, default 8787)
 */

import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, "..", "dist");
const PORT = Number(process.env.PORT || 8787);
const TIMEOUT_MS = 15_000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "identity",
};

// ---------------------------------------------------------------------------
// Upstream fetchers — each returns { ok, status, contentType, body }
// ---------------------------------------------------------------------------

async function timedFetch(url, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal, redirect: "follow" });
    const body = await res.text();
    return { ok: res.ok, status: res.status, contentType: res.headers.get("content-type") || "", body, latencyMs: Date.now() - started };
  } catch (err) {
    const timedOut = err.name === "AbortError";
    return {
      ok: false,
      status: timedOut ? 504 : 502,
      contentType: "application/json",
      body: JSON.stringify({ upstreamError: timedOut ? "timeout" : String(err.message || err) }),
      latencyMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** NSE needs a primed session cookie even for "public" JSON endpoints. */
let nseCookie = { value: "", at: 0 };
async function nseSession() {
  if (nseCookie.value && Date.now() - nseCookie.at < 5 * 60_000) return nseCookie.value;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let cookie = "";
  try {
    const res = await fetch("https://www.nseindia.com", {
      headers: { ...BROWSER_HEADERS, Accept: "text/html,application/xhtml+xml" },
      signal: ctrl.signal,
      redirect: "follow",
    });
    const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
    await res.text();
  } catch {
    /* proceed without cookie — upstream will likely 403 and we report that honestly */
  } finally {
    clearTimeout(timer);
  }
  nseCookie = { value: cookie, at: Date.now() };
  return cookie;
}

async function fetchNse(apiPath) {
  const cookie = await nseSession();
  const url = `https://www.nseindia.com${apiPath}`;
  return timedFetch(url, {
    headers: {
      ...BROWSER_HEADERS,
      Accept: "application/json, text/plain, */*",
      Referer: "https://www.nseindia.com/option-chain",
      Cookie: cookie,
      "X-Requested-With": "XMLHttpRequest",
    },
  });
}

async function fetchNseArchive(dateYmd) {
  // UDiFF F&O bhavcopy, capital-market + FO unified format (2025 onwards),
  // e.g. BhavCopy_BSE_FO_0_0_0_20251205_F_0000.CSV
  const url = `https://archives.nseindia.com/content/fo/BhavCopy_BSE_FO_0_0_0_${dateYmd}_F_0000.CSV`;
  return timedFetch(url, { headers: { ...BROWSER_HEADERS, Accept: "text/csv,*/*", Referer: "https://archives.nseindia.com/" } });
}

// ---------------------------------------------------------------------------
// Route table — allowlist only (no open proxy)
// ---------------------------------------------------------------------------

const ROUTES = [
  {
    match: /^\/api\/market\/nse\/option-chain$/,
    handler: async (q) => {
      const symbol = q.get("symbol") || "NIFTY";
      if (!/^[A-Z0-9&-]{2,20}$/.test(symbol)) return json(400, { error: "bad symbol" });
      return fetchNse(`/api/option-chain-indices?symbol=${symbol}`);
    },
  },
  {
    match: /^\/api\/market\/nse\/holidays$/,
    handler: async () => fetchNse("/api/holiday-master?type=trading"),
  },
  {
    match: /^\/api\/market\/nse\/bhavcopy$/,
    handler: async (q) => {
      const date = q.get("date") || "";
      if (!/^\d{8}$/.test(date)) return json(400, { error: "date must be YYYYMMDD" });
      return fetchNseArchive(date);
    },
  },
  {
    match: /^\/api\/market\/yahoo\/chart$/,
    handler: async (q) => {
      const symbol = q.get("symbol") || "%5ENSEI";
      if (!/^[%A-Z0-9^.-]{2,20}$/i.test(symbol)) return json(400, { error: "bad symbol" });
      const range = q.get("range") || "3mo";
      const interval = q.get("interval") || "1d";
      return timedFetch(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`,
        { headers: { ...BROWSER_HEADERS, Accept: "application/json" } }
      );
    },
  },
  {
    match: /^\/api\/market\/yahoo\/options$/,
    handler: async (q) => {
      const symbol = q.get("symbol") || "%5ENSEI";
      if (!/^[%A-Z0-9^.-]{2,20}$/i.test(symbol)) return json(400, { error: "bad symbol" });
      return timedFetch(`https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}`, {
        headers: { ...BROWSER_HEADERS, Accept: "application/json" },
      });
    },
  },
  {
    match: /^\/api\/market\/stooq\/daily$/,
    handler: async (q) => {
      const s = (q.get("s") || "^nsei").toLowerCase();
      if (!/^[\^a-z0-9.=-]{1,20}$/.test(s)) return json(400, { error: "bad symbol" });
      return timedFetch(`https://stooq.com/q/d/l/?s=${encodeURIComponent(s)}&i=d`, {
        headers: { ...BROWSER_HEADERS, Accept: "text/csv,*/*" },
      });
    },
  },
  {
    match: /^\/api\/health$/,
    handler: async () => json(200, { ok: true, service: "nse-seller-intelligence-proxy", time: new Date().toISOString() }),
  },
];

function json(status, obj) {
  const body = JSON.stringify(obj);
  return { ok: status < 400, status, contentType: "application/json; charset=utf-8", body, latencyMs: 0 };
}

// ---------------------------------------------------------------------------
// Static files + SPA fallback
// ---------------------------------------------------------------------------

async function serveStatic(urlPath, res) {
  let filePath = path.normalize(path.join(DIST, decodeURIComponent(urlPath)));
  if (!filePath.startsWith(DIST)) return false;
  if (urlPath === "/" || !existsSync(filePath)) filePath = path.join(DIST, "index.html");
  if (!existsSync(filePath)) return false;
  try {
    const data = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = u.pathname;

  if (pathname.startsWith("/api/")) {
    const route = ROUTES.find((r) => r.match.test(pathname));
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (!route) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    try {
      const upstream = await route.handler(u.searchParams);
      res.writeHead(upstream.status, {
        "Content-Type": upstream.contentType || "application/json; charset=utf-8",
        "X-Upstream-Status": String(upstream.status),
        "X-Upstream-Latency-Ms": String(upstream.latencyMs ?? 0),
        "Cache-Control": "no-store",
      });
      res.end(upstream.body);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "proxy failure", detail: String(err.message || err) }));
    }
    return;
  }

  const served = await serveStatic(pathname === "/" ? "/index.html" : pathname, res);
  if (!served) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  }
});

server.listen(PORT, () => {
  console.log(`[proxy] NSE Seller Intelligence server on :${PORT} (serving ${DIST})`);
});

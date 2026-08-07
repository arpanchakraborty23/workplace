// Dev-only LiveKit access-token server.
//
// Issues short-lived JWTs so the /meetings page can join rooms while there is
// no real backend yet. It is a stand-in for your future backend token endpoint;
// replace it with an authenticated route that returns { token, url, room }.
//
// Reads LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET from .env (or the
// environment). Run with: npm run dev:token-server
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { AccessToken } from "livekit-server-sdk";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadDotEnv() {
  const p = path.join(root, ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, raw] = m;
    if (process.env[key] === undefined) {
      process.env[key] = raw.trim().replace(/^["']|["']$/g, "");
    }
  }
}

loadDotEnv();

const LIVEKIT_URL = process.env.LIVEKIT_URL;
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY;
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET;
const PORT = Number(process.env.TOKEN_SERVER_PORT || 7881);

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method !== "GET" || url.pathname !== "/token") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
    return;
  }

  if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error:
          "LiveKit credentials are not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET in .env",
      }),
    );
    return;
  }

  const room = url.searchParams.get("room") || "default";
  const identity =
    url.searchParams.get("identity") ||
    `user-${Math.random().toString(36).slice(2, 10)}`;
  const name = url.searchParams.get("name") || identity;

  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name,
    ttl: "10m",
  });
  at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true });
  const token = await at.toJwt();

  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ token, url: LIVEKIT_URL, room, identity }));
});

server.listen(PORT, () => {
  console.log(`[token-server] listening on http://localhost:${PORT}`);
  if (!LIVEKIT_URL) {
    console.log("[token-server] warning: LIVEKIT_URL is not set in .env");
  }
});

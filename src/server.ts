import * as http from "http";
import * as fs from "fs";
import * as path from "path";
import { network } from "hardhat";
import { F4TreasurySession, DemoScenario } from "./session";

const session = new F4TreasurySession();
let busy = false;

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function start() {
  const port = Number(process.env.PORT || process.env.DASHBOARD_PORT || 3001);
  const host = process.env.PORT ? "0.0.0.0" : "127.0.0.1";
  const landingPath = path.join(__dirname, "..", "public", "landing.html");
  const appPath = path.join(__dirname, "..", "public", "index.html");
  const logoPath = path.join(__dirname, "..", "public", "logo.jpg");

  const server = http.createServer(async (req, res) => {
    const url = (req.url || "/").split("?")[0];

    if (req.method === "GET" && (url === "/logo.jpg" || url === "/favicon.ico")) {
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600" });
      res.end(fs.readFileSync(logoPath));
      return;
    }

    if (req.method === "GET" && (url === "/" || url === "/landing.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(landingPath, "utf8"));
      return;
    }

    if (req.method === "GET" && (url === "/app" || url === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(appPath, "utf8"));
      return;
    }

    if (req.method === "GET" && url === "/api/state") {
      sendJson(res, 200, {
        network: network.name,
        treasuryAccountId: session.deployment?.treasuryAccountId || "0.0.444400",
        agents: session.agents,
        latest: session.history[0] || null,
        history: session.history.slice(0, 8),
      });
      return;
    }

    if (req.method === "POST" && url === "/api/reset") {
      if (busy) return sendJson(res, 409, { error: "Round in progress" });
      busy = true;
      try {
        await session.resetAll();
        sendJson(res, 200, { ok: true, agents: session.agents });
      } finally {
        busy = false;
      }
      return;
    }

    const match =
      req.method === "POST"
        ? url.match(/^\/api\/round\/(bull_trap|clean_trade|pool_attack|false_alarm)$/)
        : null;
    if (match) {
      if (busy) return sendJson(res, 409, { error: "Round already running" });
      busy = true;
      try {
        const result = await session.runRound(match[1] as DemoScenario);
        sendJson(res, 200, result);
      } catch (err: any) {
        sendJson(res, 500, { error: err?.message || String(err) });
      } finally {
        busy = false;
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });

  server.listen(port, host, () => {
    console.log(`F4 Treasury running at http://${host}:${port} (network: ${network.name})`);
  });

  await new Promise(() => {});
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});

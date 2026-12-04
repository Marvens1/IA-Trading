import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import express from "express";

const directory = mkdtempSync(join(tmpdir(), "calendar-trading-api-"));
process.env.SQLITE_DB_PATH = join(directory, "test.sqlite");
const { db } = await import("./database.js");
const { default: router } = await import("./routes.js");
const { appendTeamMessage } = await import("./teamChat.js");
const app = express();
app.use(express.json());
app.use("/api", router);
app.use((error, _request, response, _next) => response.status(error.status || 500).json({ error: error.message }));
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const root = `http://127.0.0.1:${server.address().port}`;
const originalFetch = globalThis.fetch;
let marketUnavailable = false;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith("https://api.kraken.com/")) {
    if (marketUnavailable) throw new Error("Kraken indisponible");
    const ticker = { c: ["100"], o: "90", l: ["80", "80"], h: ["110", "110"], v: ["5", "5"] };
    const pair = String(url).includes("ETHUSD") ? "XETHZUSD" : "XXBTZUSD";
    return {
      ok: true,
      json: async () => ({ error: [], result: String(url).includes("/OHLC")
        ? { [pair]: [[1000, "100", "110", "90", "105"], [1900, "105", "110", "90", "100"]], last: 1900 }
        : { XXBTZUSD: ticker, XETHZUSD: ticker } }),
    };
  }
  return originalFetch(url, options);
};
after(async () => {
  globalThis.fetch = originalFetch;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

test("market data and manual order API enforce origin, limits and idempotency", async () => {
  const market = await (await fetch(`${root}/api/trading/market?asset=BTC`)).json();
  assert.equal(market.candles.length, 2);
  assert.equal(market.snapshot.prices.BTC, 100);
  assert.equal((await fetch(`${root}/api/trading/market?asset=SOL`)).status, 400);
  const order = { id: "00000000-0000-4000-8000-000000000001", asset: "BTC", action: "BUY", amountUsd: 50, stopPrice: 90 };
  const post = (body, origin = "http://127.0.0.1:5173") => fetch(`${root}/api/trading/orders`, {
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
  });

  assert.equal((await post(order, "https://evil.example")).status, 403);
  assert.equal((await post({ ...order, amountUsd: 51 })).status, 422);
  const first = await post(order);
  assert.equal(first.status, 201);
  assert.equal((await first.json()).quantity, 0.5);
  marketUnavailable = true;
  const replay = await post(order);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).replayed, true);
  assert.equal((await post({ ...order, id: "00000000-0000-4000-8000-000000000002" })).status, 502);
  const status = await (await fetch(`${root}/api/trading`)).json();
  assert.equal(status.account.cash, 450);
  assert.equal(status.trades.length, 1);
  assert.equal(status.trades[0].source, "manual");
});

test("team chat API filters private conversations before pagination", async () => {
  const direct = appendTeamMessage({ senderId: "user", recipientId: "mara", messageType: "message", content: "Bonjour Mara" });
  appendTeamMessage({ senderId: "mara", recipientId: "user", messageType: "reply", content: "Bonjour", replyToMessageId: direct.id });
  appendTeamMessage({ senderId: "user", recipientId: "pip", messageType: "message", content: "Bonjour Pip" });
  appendTeamMessage({ senderId: "system", recipientId: "everyone", messageType: "event", content: "Événement" });
  const general = await (await fetch(`${root}/api/team-chat?conversation=everyone`)).json();
  const privateMessages = await (await fetch(`${root}/api/team-chat?conversation=mara`)).json();
  const after = await (await fetch(`${root}/api/team-chat?conversation=mara&after=${direct.sequence}`)).json();
  assert.deepEqual(general.map((message) => message.content), ["Événement"]);
  assert.deepEqual(privateMessages.map((message) => message.content), ["Bonjour Mara", "Bonjour"]);
  assert.deepEqual(after.map((message) => message.content), ["Bonjour"]);
  assert.equal((await fetch(`${root}/api/team-chat?conversation=unknown`)).status, 400);
});

test("manual orders accept only the configured production origin", async () => {
  const previousEnvironment = process.env.NODE_ENV;
  const previousOrigin = process.env.APP_PUBLIC_ORIGIN;
  process.env.NODE_ENV = "production";
  process.env.APP_PUBLIC_ORIGIN = "https://trading.example.com";
  marketUnavailable = false;
  try {
    const body = JSON.stringify({ id: "00000000-0000-4000-8000-000000000003", asset: "BTC", action: "BUY", amountUsd: 51, stopPrice: 90 });
    const post = (origin) => fetch(`${root}/api/trading/orders`, {
      method: "POST", headers: { "content-type": "application/json", origin }, body,
    });
    assert.equal((await post("https://evil.example")).status, 403);
    assert.equal((await post("http://localhost:5173")).status, 403);
    assert.equal((await post("https://trading.example.com")).status, 422);
  } finally {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
    if (previousOrigin === undefined) delete process.env.APP_PUBLIC_ORIGIN;
    else process.env.APP_PUBLIC_ORIGIN = previousOrigin;
  }
});

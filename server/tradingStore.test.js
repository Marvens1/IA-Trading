import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "calendar-trading-test-"));
process.env.SQLITE_DB_PATH = join(directory, "test.sqlite");
const { db } = await import("./database.js");
const {
  completeTradingRun, executeManualTrade, fetchMarketSnapshot, getPaperAccount, getTradingStatus,
  hasActiveTradingRuns, interruptTradingRuns, processStops, queueTradingRun, startTradingRun,
} = await import("./tradingStore.js");

after(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

const position = { workYear: 1, month: 1, day: 1 };
const quote = (btc = 100, eth = 200) => ({ fetchedAt: new Date().toISOString(), prices: { BTC: btc, ETH: eth } });
function run(day, minute = 585) {
  const id = queueTradingRun({ ...position, day }, minute);
  assert.ok(id);
  assert.equal(startTradingRun(id), true);
  return id;
}

test("enforces risk limits and tracks positions, stops and persisted history", () => {
  assert.equal(getPaperAccount().cash, 500);
  const id = run(1);
  assert.equal(queueTradingRun(position, 585), null);
  assert.equal(hasActiveTradingRuns(), true);
  assert.throws(() => completeTradingRun(id, quote(), { action: "BUY", asset: "BTC", amountUsd: 50.01, stopPrice: 99, reason: "test" }), /limite/);
  assert.throws(() => completeTradingRun(id, quote(), { action: "BUY", asset: "BTC", amountUsd: 50, stopPrice: 89, reason: "test" }), /limite/);
  assert.throws(() => completeTradingRun(id, quote(), { action: "BUY", asset: "SOL", amountUsd: 1, stopPrice: 1, reason: "test" }), /Actif/);
  assert.throws(() => completeTradingRun(id, { ...quote(), fetchedAt: new Date(Date.now() - 61_000).toISOString() }, { action: "HOLD", reason: "test" }), /anciennes/);
  const bought = completeTradingRun(id, quote(), { action: "BUY", asset: "BTC", amountUsd: 50, stopPrice: 90, reason: "test" });
  assert.equal(bought.quantity, 0.5);
  assert.equal(getPaperAccount(quote()).equity, 500);
  assert.equal(getPaperAccount().cash, 450);
  assert.equal(hasActiveTradingRuns(), false);
  assert.throws(() => completeTradingRun(id, quote(), { action: "BUY", asset: "BTC", amountUsd: 50, stopPrice: 90, reason: "test" }), /inactive/);

  const second = run(2);
  assert.throws(() => completeTradingRun(second, quote(), { action: "BUY", asset: "BTC", amountUsd: 1, stopPrice: 90, reason: "test" }), /existe/);
  assert.throws(() => completeTradingRun(second, quote(), { action: "SELL", asset: "ETH", reason: "test" }), /découvert/);
  assert.equal(processStops(second, quote(91)).length, 0);
  assert.equal(processStops(second, quote(80))[0].price, 80);
  assert.equal(getPaperAccount().cash, 490);
  assert.deepEqual(getPaperAccount().positions, []);
  completeTradingRun(second, quote(80), { action: "HOLD", reason: "test" });
  const status = getTradingStatus();
  assert.equal(status.trades.length, 2);
  assert.equal(status.runs.length, 2);
  assert.equal(status.account.equity, 490);

  const interrupted = run(3);
  assert.equal(interruptTradingRuns(), 1);
  assert.equal(getTradingStatus().runs[0].status, "failed");
  assert.equal(startTradingRun(interrupted), false);
  assert.equal(queueTradingRun({ ...position, day: 3 }, 585), null);
});

test("validates the public market response and reports failures", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        error: [],
        result: Object.fromEntries(["XXBTZUSD", "XETHZUSD"].map((key) => [key, {
          c: ["100"], o: "90", l: ["80", "80"], h: ["110", "110"], v: ["5", "5"],
        }])),
      }),
    });

    assert.equal((await fetchMarketSnapshot()).prices.BTC, 100);
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    await assert.rejects(fetchMarketSnapshot(), /503/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("manual orders share risk checks, remain idempotent and cannot race an agent analysis", () => {
  const active = run(4);
  const buy = { id: "00000000-0000-4000-8000-000000000001", action: "BUY", asset: "BTC", amountUsd: 49, stopPrice: 90 };
  assert.throws(() => executeManualTrade(buy, quote()), /analyse.*cours/i);
  completeTradingRun(active, quote(), { action: "HOLD", reason: "test" });
  assert.throws(() => executeManualTrade({ ...buy, amountUsd: 50 }, quote()), /limite/);
  assert.throws(() => executeManualTrade({ ...buy, stopPrice: 80 }, quote()), /limite/);
  assert.throws(() => executeManualTrade(buy, { ...quote(), fetchedAt: new Date(Date.now() - 61_000).toISOString() }), /anciennes/);
  const purchased = executeManualTrade(buy, quote());
  assert.equal(purchased.quantity, 0.49);
  assert.equal(purchased.replayed, false);
  const cash = getPaperAccount().cash;
  assert.equal(executeManualTrade(buy, quote()).replayed, true);
  assert.equal(getPaperAccount().cash, cash);
  assert.throws(() => executeManualTrade({ ...buy, amountUsd: 48 }, quote()), /identifiant/);
  assert.throws(() => executeManualTrade({ ...buy, id: "00000000-0000-4000-8000-000000000002" }, quote()), /existe/);
  const sell = { id: "00000000-0000-4000-8000-000000000003", action: "SELL", asset: "BTC" };
  assert.equal(executeManualTrade(sell, quote(110)).quantity, 0.49);
  assert.equal(executeManualTrade(sell, quote(110)).replayed, true);
  assert.throws(() => executeManualTrade({ ...sell, id: "00000000-0000-4000-8000-000000000004" }, quote()), /découvert/);
  assert.deepEqual(getPaperAccount().positions, []);
  assert.equal(getTradingStatus().trades.filter((trade) => trade.source === "manual").length, 2);
});

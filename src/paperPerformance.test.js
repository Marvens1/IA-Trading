import assert from "node:assert/strict";
import { test } from "node:test";
import { calculatePaperPerformance, formatPaperResult, paperResultClass } from "./paperPerformance.js";

test("calculates realized, unrealized and total profit for open positions", () => {
  const account = {
    initialCapital: 500,
    cash: 440,
    positions: [
      { asset: "BTC", quantity: 0.4, entryPrice: 100 },
      { asset: "ETH", quantity: 0.1, entryPrice: 100 },
    ],
  };
  const result = calculatePaperPerformance(account, { prices: { BTC: 110, ETH: 80 } });
  assert.equal(result.realized, -10);
  assert.ok(Math.abs(result.unrealized - 2) < 1e-9);
  assert.ok(Math.abs(result.total + 8) < 1e-9);
  assert.ok(Math.abs(result.totalPercent + 1.6) < 1e-9);
  assert.equal(result.equity, 492);
  assert.ok(Math.abs(result.positions[0].unrealizedPercent - 10) < 1e-9);
  assert.ok(Math.abs(result.positions[1].unrealizedPercent + 20) < 1e-9);
});

test("handles closed positions, missing prices and neutral results", () => {
  const closed = calculatePaperPerformance({ initialCapital: 500, cash: 525, positions: [] });
  assert.equal(closed.realized, 25);
  assert.equal(closed.unrealized, 0);
  assert.equal(closed.totalPercent, 5);
  const missing = calculatePaperPerformance({ initialCapital: 500, cash: 450, positions: [{ asset: "BTC", quantity: 0.5, entryPrice: 100 }] });
  assert.equal(missing.realized, 0);
  assert.equal(missing.total, null);
  assert.equal(missing.equity, null);
  assert.equal(missing.positions[0].unrealized, null);
  assert.equal(formatPaperResult(null), "—");
  assert.equal(paperResultClass(0.001), "neutral");
  assert.equal(paperResultClass(-1), "loss");
  assert.equal(paperResultClass(1), "gain");
  assert.match(formatPaperResult(2), /^\+/);
  assert.match(formatPaperResult(-2), /^−/);
  assert.doesNotMatch(formatPaperResult(-0.001), /^−/);
});

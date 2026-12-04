import { fetchMarketSnapshot } from "./tradingStore.js";

const PAIRS = { BTC: "XBTUSD", ETH: "ETHUSD" };

export async function fetchTradingMarket(asset) {
  if (!Object.hasOwn(PAIRS, asset)) throw new TypeError("Actif non autorisé.");
  const [snapshot, response] = await Promise.all([
    fetchMarketSnapshot(),
    fetch(`https://api.kraken.com/0/public/OHLC?pair=${PAIRS[asset]}&interval=15`, {
      signal: AbortSignal.timeout(12_000), redirect: "error",
    }),
  ]);
  if (!response.ok) throw new Error(`Kraken OHLC HTTP ${response.status}`);
  const payload = await response.json();
  if (!Array.isArray(payload.error) || payload.error.length || !payload.result) {
    throw new Error(`Réponse OHLC Kraken invalide : ${(payload.error || []).join(", ")}`);
  }
  const pair = asset === "BTC" ? "XXBTZUSD" : "XETHZUSD";
  const rows = payload.result[pair];
  if (!Array.isArray(rows) || rows.length < 2) throw new Error("Historique Kraken indisponible.");
  const candles = rows.slice(-96).map((row) => ({
    time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]),
  }));
  if (candles.some((c) => !Number.isSafeInteger(c.time) || [c.open, c.high, c.low, c.close].some((n) => !Number.isFinite(n) || n <= 0)
    || c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close))) {
    throw new Error("Bougies Kraken invalides.");
  }
  return { asset, intervalMinutes: 15, candles, snapshot };
}

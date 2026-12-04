import { randomUUID } from "node:crypto";
import { db } from "./database.js";

export const TRADING_SCHEDULE = { intervalMinutes: 5, firstMinute: 545, lastMinute: 1020 };
const ASSETS = ["BTC", "ETH"];
const MAX_QUOTE_AGE_MS = 60_000;

db.exec(`
  CREATE TABLE IF NOT EXISTS paper_account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    cash REAL NOT NULL CHECK (cash >= 0)
  );
  INSERT OR IGNORE INTO paper_account (id, cash) VALUES (1, 500);
  CREATE TABLE IF NOT EXISTS paper_positions (
    asset TEXT PRIMARY KEY CHECK (asset IN ('BTC', 'ETH')),
    quantity REAL NOT NULL CHECK (quantity > 0),
    entry_price REAL NOT NULL CHECK (entry_price > 0),
    stop_price REAL NOT NULL CHECK (stop_price > 0)
  );
  CREATE TABLE IF NOT EXISTS paper_trading_runs (
    id TEXT PRIMARY KEY,
    work_year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    day INTEGER NOT NULL,
    minute INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
    error TEXT,
    snapshot TEXT,
    decision TEXT,
    outcome TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (work_year, month, day, minute)
  );
  CREATE TABLE IF NOT EXISTS paper_trades (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES paper_trading_runs(id),
    asset TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    quantity REAL NOT NULL,
    price REAL NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS paper_manual_trades (
    id TEXT PRIMARY KEY,
    request_payload TEXT NOT NULL,
    asset TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    quantity REAL NOT NULL,
    price REAL NOT NULL,
    reason TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

function assertQuote(snapshot) {
  const age = Date.now() - Date.parse(snapshot?.fetchedAt);
  if (!Number.isFinite(age) || age < -5_000 || age > MAX_QUOTE_AGE_MS) {
    throw new Error("Cotations absentes ou trop anciennes ; aucune transaction simulée.");
  }
  for (const asset of ASSETS) {
    if (!Number.isFinite(snapshot.prices?.[asset]) || snapshot.prices[asset] <= 0) {
      throw new Error(`Cotations ${asset} invalides ; aucune transaction simulée.`);
    }
  }
}

export async function fetchMarketSnapshot() {
  const response = await fetch("https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD", {
    signal: AbortSignal.timeout(12_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Kraken HTTP ${response.status}`);
  const payload = await response.json();
  if (!Array.isArray(payload.error) || payload.error.length || !payload.result) {
    throw new Error(`Réponse Kraken invalide : ${(payload.error || []).join(", ")}`);
  }
  const markets = { BTC: payload.result.XXBTZUSD, ETH: payload.result.XETHZUSD };
  const prices = {};
  const statistics = {};
  for (const asset of ASSETS) {
    const item = markets[asset];
    if (!item) throw new Error(`Données Kraken ${asset} absentes.`);
    prices[asset] = Number(item.c?.[0]);
    statistics[asset] = {
      open24h: Number(item.o),
      low24h: Number(item.l?.[1]),
      high24h: Number(item.h?.[1]),
      volume24h: Number(item.v?.[1]),
    };
    if (Object.values(statistics[asset]).some((number) => !Number.isFinite(number) || number <= 0)) {
      throw new Error(`Statistiques Kraken ${asset} invalides.`);
    }
  }
  const snapshot = { source: "Kraken public ticker", fetchedAt: new Date().toISOString(), prices, statistics };
  assertQuote(snapshot);
  return snapshot;
}

export function getPaperAccount(snapshot) {
  const cash = db.prepare("SELECT cash FROM paper_account WHERE id = 1").get().cash;
  const positions = db.prepare("SELECT asset, quantity, entry_price AS entryPrice, stop_price AS stopPrice FROM paper_positions ORDER BY asset").all();
  const equity = positions.length === 0 ? cash
    : snapshot ? cash + positions.reduce((sum, item) => sum + item.quantity * snapshot.prices[item.asset], 0) : null;
  return { currency: "USD", initialCapital: 500, cash, positions, equity };
}

export function getTradingStatus() {
  const runs = db.prepare(`
    SELECT id, work_year AS workYear, month, day, minute, status, error, snapshot, decision, outcome,
      created_at AS createdAt, updated_at AS updatedAt
    FROM paper_trading_runs ORDER BY rowid DESC LIMIT 20
  `).all().map((row) => ({
    ...row,
    snapshot: row.snapshot ? JSON.parse(row.snapshot) : null,
    decision: row.decision ? JSON.parse(row.decision) : null,
    outcome: row.outcome ? JSON.parse(row.outcome) : null,
  }));
  const trades = db.prepare(`
    SELECT id, runId, asset, side, quantity, price, reason, createdAt, source FROM (
      SELECT id, run_id AS runId, asset, side, quantity, price, reason, created_at AS createdAt, 'agent' AS source FROM paper_trades
      UNION ALL
      SELECT id, NULL AS runId, asset, side, quantity, price, reason, created_at AS createdAt, 'manual' AS source FROM paper_manual_trades
    ) ORDER BY createdAt DESC LIMIT 50
  `).all();
  const manualSnapshot = db.prepare("SELECT snapshot FROM paper_manual_trades ORDER BY rowid DESC LIMIT 1").get()?.snapshot;
  const runSnapshot = db.prepare("SELECT snapshot FROM paper_trading_runs WHERE snapshot IS NOT NULL ORDER BY rowid DESC LIMIT 1").get()?.snapshot;
  const snapshots = [runSnapshot ? JSON.parse(runSnapshot) : null, manualSnapshot ? JSON.parse(manualSnapshot) : null]
    .filter(Boolean)
    .sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt));
  const latestSnapshot = snapshots[0] || null;
  return { account: getPaperAccount(latestSnapshot), latestSnapshot, runs, trades, schedule: TRADING_SCHEDULE };
}

export function queueTradingRun(position, minute) {
  const id = randomUUID();
  const result = db.prepare(`
    INSERT OR IGNORE INTO paper_trading_runs (id, work_year, month, day, minute, status)
    VALUES (?, ?, ?, ?, ?, 'queued')
  `).run(id, position.workYear, position.month, position.day, minute);
  return result.changes ? id : null;
}

export function startTradingRun(id) {
  return db.prepare("UPDATE paper_trading_runs SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'").run(id).changes === 1;
}

export function failTradingRun(id, message) {
  db.prepare("UPDATE paper_trading_runs SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued', 'running')").run(message.slice(0, 1000), id);
}

export function interruptTradingRuns() {
  return db.prepare("UPDATE paper_trading_runs SET status = 'failed', error = 'Analyse interrompue par un arrêt du serveur ; aucune reprise automatique.', updated_at = CURRENT_TIMESTAMP WHERE status IN ('queued', 'running')").run().changes;
}

export function hasActiveTradingRuns() {
  return Boolean(db.prepare("SELECT 1 FROM paper_trading_runs WHERE status IN ('queued', 'running') LIMIT 1").get());
}

function recordTrade({ id, runId, position, side, price, reason, snapshot, requestPayload }) {
  if (runId) {
    db.prepare("INSERT INTO paper_trades (id, run_id, asset, side, quantity, price, reason) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, runId, position.asset, side, position.quantity, price, reason);
  } else {
    db.prepare("INSERT INTO paper_manual_trades (id, request_payload, asset, side, quantity, price, reason, snapshot) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, requestPayload, position.asset, side, position.quantity, price, reason, JSON.stringify(snapshot));
  }
}

function sellPosition(runId, position, price, reason, manual) {
  const proceeds = position.quantity * price;
  db.prepare("UPDATE paper_account SET cash = cash + ? WHERE id = 1").run(proceeds);
  db.prepare("DELETE FROM paper_positions WHERE asset = ?").run(position.asset);
  recordTrade({ id: manual?.id ?? randomUUID(), runId, position, side: "SELL", price, reason, snapshot: manual?.snapshot, requestPayload: manual?.requestPayload });
  return { side: "SELL", asset: position.asset, quantity: position.quantity, price, reason };
}

export function processStops(runId, snapshot) {
  assertQuote(snapshot);
  return db.transaction(() => {
    const run = db.prepare("SELECT status FROM paper_trading_runs WHERE id = ?").get(runId);
    if (run?.status !== "running") throw new Error("Analyse de trading inactive.");
    return getPaperAccount().positions
      .filter((position) => snapshot.prices[position.asset] <= position.stopPrice)
      .map((position) => sellPosition(runId, position, snapshot.prices[position.asset], "Stop simulé atteint à la vérification"));
  })();
}

function executeDecision(runId, snapshot, decision, manual) {
    if (!decision || !["HOLD", "BUY", "SELL"].includes(decision.action)
        || typeof decision.reason !== "string" || !decision.reason.trim() || decision.reason.length > 2000) {
      throw new Error("Décision de l'agent invalide.");
    }
    let outcome = { action: "HOLD", reason: decision.reason };
    if (decision.action !== "HOLD") {
      if (!ASSETS.includes(decision.asset)) throw new Error("Actif non autorisé.");
      const account = getPaperAccount(snapshot);
      const position = account.positions.find((item) => item.asset === decision.asset);
      const price = snapshot.prices[decision.asset];
      if (decision.action === "SELL") {
        if (!position) throw new Error("Aucune position à vendre : vente à découvert interdite.");
        outcome = sellPosition(runId, position, price, decision.reason, manual);
      } else {
        if (position) throw new Error("Une position existe déjà pour cet actif.");
        const amount = decision.amountUsd;
        const stop = decision.stopPrice;
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(stop) || stop <= 0 || stop >= price) {
          throw new Error("Montant ou stop invalide pour l'achat.");
        }
        if (amount > account.cash || amount > account.equity * 0.1 + 1e-8
            || amount * (price - stop) / price > account.equity * 0.01 + 1e-8) {
          throw new Error("Achat refusé : fonds ou limite de risque dépassés.");
        }
        const quantity = amount / price;
        db.prepare("UPDATE paper_account SET cash = cash - ? WHERE id = 1").run(amount);
        db.prepare("INSERT INTO paper_positions (asset, quantity, entry_price, stop_price) VALUES (?, ?, ?, ?)").run(decision.asset, quantity, price, stop);
        recordTrade({ id: manual?.id ?? randomUUID(), runId, position: { asset: decision.asset, quantity }, side: "BUY", price, reason: decision.reason, snapshot: manual?.snapshot, requestPayload: manual?.requestPayload });
        outcome = { side: "BUY", asset: decision.asset, quantity, price, stopPrice: stop, reason: decision.reason };
      }
    }
    return outcome;
}

export function completeTradingRun(runId, snapshot, decision) {
  assertQuote(snapshot);
  return db.transaction(() => {
    const run = db.prepare("SELECT status FROM paper_trading_runs WHERE id = ?").get(runId);
    if (run?.status !== "running") throw new Error("Analyse de trading inactive.");
    const outcome = executeDecision(runId, snapshot, decision);
    db.prepare("UPDATE paper_trading_runs SET status = 'completed', snapshot = ?, decision = ?, outcome = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(JSON.stringify(snapshot), JSON.stringify(decision), JSON.stringify(outcome), runId);
    return outcome;
  })();
}

function manualPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)
      || typeof input.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.id)
      || !["BUY", "SELL"].includes(input.action) || !ASSETS.includes(input.asset)
      || (input.action === "BUY" && (!Number.isFinite(input.amountUsd) || !Number.isFinite(input.stopPrice)))) {
    throw new Error("Ordre simulé invalide.");
  }
  return JSON.stringify({ action: input.action, asset: input.asset, ...(input.action === "BUY" ? { amountUsd: input.amountUsd, stopPrice: input.stopPrice } : {}) });
}

function existingManualTrade(input, requestPayload) {
  const existing = db.prepare("SELECT * FROM paper_manual_trades WHERE id = ?").get(input.id);
  if (!existing) return null;
  if (existing.request_payload !== requestPayload) throw new Error("Cet identifiant d'ordre est déjà associé à une autre demande.");
  return { id: existing.id, side: existing.side, asset: existing.asset, quantity: existing.quantity, price: existing.price, reason: existing.reason, replayed: true };
}

export function getExistingManualTrade(input) {
  return existingManualTrade(input, manualPayload(input));
}

export function executeManualTrade(input, snapshot) {
  const requestPayload = manualPayload(input);
  return db.transaction(() => {
    const existing = existingManualTrade(input, requestPayload);
    if (existing) return existing;
    if (hasActiveTradingRuns()) throw new Error("Une analyse des agents est en cours ; réessayez après sa fin.");
    assertQuote(snapshot);
    const reason = "Ordre manuel simulé";
    const outcome = executeDecision(null, snapshot, { ...input, reason }, { id: input.id, snapshot, requestPayload });
    return { id: input.id, ...outcome, replayed: false };
  })();
}

import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getChatAgents, getTradingMarket, getTradingMessages, getTradingStatus, submitPaperOrder } from "./calendarApi.js";
import { calculatePaperPerformance, formatPaperResult, paperResultClass } from "./paperPerformance.js";
import "./trading-terminal.css";

const money = (value) => Number(value).toLocaleString("fr-FR", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const quantity = (value) => Number(value).toLocaleString("fr-FR", { maximumFractionDigits: 8 });
const virtualTime = (run) => `WY ${run.workYear} · M${run.month} · D${run.day} · ${String(Math.floor(run.minute / 60)).padStart(2, "0")}:${String(run.minute % 60).padStart(2, "0")}`;

function CandleChart({ candles, trades }) {
  const width = 900;
  const height = 300;
  const padding = 22;
  const low = Math.min(...candles.map((candle) => candle.low));
  const high = Math.max(...candles.map((candle) => candle.high));
  const range = high - low || high * 0.01;
  const y = (price) => height - padding - ((price - low) / range) * (height - padding * 2);
  const step = (width - padding * 2) / candles.length;
  const first = candles[0].time;
  const end = candles.at(-1).time + 900;
  return (
    <svg className="terminal-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Bougies de prix Kraken sur 15 minutes ; marqueurs des transactions simulées">
      {[0, 1, 2, 3].map((i) => <line key={i} x1={padding} x2={width - padding} y1={padding + i * (height - 2 * padding) / 3} y2={padding + i * (height - 2 * padding) / 3} stroke="#28303c" />)}
      {candles.map((candle, index) => {
        const x = padding + (index + 0.5) * step;
        const color = candle.close >= candle.open ? "#20c997" : "#f36a75";
        return <g key={candle.time}><line x1={x} x2={x} y1={y(candle.high)} y2={y(candle.low)} stroke={color} /><rect x={x - step * 0.3} y={Math.min(y(candle.open), y(candle.close))} width={Math.max(1, step * 0.6)} height={Math.max(1, Math.abs(y(candle.open) - y(candle.close)))} fill={color} /></g>;
      })}
      {trades.map((trade) => {
        const timestamp = Date.parse(`${trade.createdAt.replace(" ", "T")}Z`) / 1000;
        if (timestamp < first || timestamp >= end || trade.price < low || trade.price > high) return null;
        const x = padding + (timestamp - first) / 900 * step + step / 2;
        return <g key={trade.id}><circle cx={x} cy={y(trade.price)} r="5" fill={trade.side === "BUY" ? "#20c997" : "#f36a75"} stroke="#fff" /><title>{`${trade.side} ${trade.source} ${money(trade.price)}`}</title></g>;
      })}
    </svg>
  );
}

export default function TradingTerminal() {
  const [asset, setAsset] = useState("BTC");
  const [market, setMarket] = useState(null);
  const [status, setStatus] = useState(null);
  const [messages, setMessages] = useState([]);
  const [agents, setAgents] = useState([]);
  const [errors, setErrors] = useState({});
  const [side, setSide] = useState("BUY");
  const [amount, setAmount] = useState("");
  const [stop, setStop] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [orderMessage, setOrderMessage] = useState("");
  const requestId = useRef(null);

  useEffect(() => {
    let active = true;
    let timer;
    setMarket(null);
    async function poll() {
      const results = await Promise.allSettled([getTradingMarket(asset), getTradingStatus(), getTradingMessages(), getChatAgents()]);
      if (!active) return;
      const setters = [setMarket, setStatus, setMessages, setAgents];
      const keys = ["market", "status", "messages", "agents"];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") setters[index](result.value);
      });
      setErrors((previous) => {
        const next = { ...previous };
        results.forEach((result, index) => {
          if (result.status === "fulfilled") delete next[keys[index]];
          else next[keys[index]] = result.reason.message;
        });
        return next;
      });
      timer = window.setTimeout(poll, 5000);
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [asset]);

  const names = Object.fromEntries(agents.map((agent) => [agent.id, agent.name]));
  const positions = status?.account.positions || [];
  const valuationSnapshot = market?.snapshot || status?.latestSnapshot;
  const performance = status ? calculatePaperPerformance(status.account, valuationSnapshot) : null;
  const quote = market?.snapshot.prices[asset];
  const tradingActive = status?.runs.some((run) => run.status === "running" || run.status === "queued");
  const changeOrder = (setter, value) => {
    setter(value);
    setConfirmed(false);
    setOrderMessage("");
    requestId.current = null;
  };
  async function placeOrder(event) {
    event.preventDefault();
    if (!confirmed || submitting || tradingActive || !market) return;
    const body = { id: requestId.current || crypto.randomUUID(), asset, action: side, ...(side === "BUY" ? { amountUsd: Number(amount), stopPrice: Number(stop) } : {}) };
    requestId.current = body.id;
    setSubmitting(true);
    setOrderMessage("");
    try {
      const outcome = await submitPaperOrder(body);
      setOrderMessage(`${outcome.replayed ? "Ordre déjà enregistré" : "Ordre simulé exécuté"} : ${outcome.side} ${quantity(outcome.quantity)} ${outcome.asset} à ${money(outcome.price)}.`);
      requestId.current = null;
      setConfirmed(false);
      try {
        setStatus(await getTradingStatus());
      } catch (error) {
        setErrors((previous) => ({ ...previous, status: error.message }));
      }
    } catch (error) {
      setOrderMessage(`Ordre non confirmé : ${error.message} Réessayez sans modifier le formulaire pour vérifier le même ordre.`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="terminal">
      <header className="terminal-header">
        <div><Link to="/agents">‹ Équipe</Link><strong>AGILE <span>TRADE</span></strong><span className="terminal-paper">SIMULATION</span></div>
        <nav><Link to="/">Calendrier</Link><Link to="/trading-chat">Salon des agents</Link><Link to="/team-chat">Chat équipe</Link></nav>
      </header>
      <div className="terminal-warning">Portefeuille virtuel uniquement · Aucun ordre réel · Les prix affichés sont des données publiques Kraken, pas des prévisions.</div>
      <div className="terminal-grid">
        <section className="terminal-panel terminal-market">
          <div className="terminal-title"><div><p>MARCHÉ SPOT · KRAKEN</p><h1>{asset} / USD</h1></div><div className="terminal-pairs">{["BTC", "ETH"].map((item) => <button type="button" disabled={submitting} className={asset === item ? "active" : ""} key={item} onClick={() => { changeOrder(setAsset, item); }}>{item}/USD</button>)}</div></div>
          {errors.market && <p className="terminal-error" role="alert">{errors.market} · Les cours affichés peuvent être périmés.</p>}
          {market ? <>
            <div className="terminal-quote"><strong>{money(quote)}</strong><span>Dernier cours · récupéré {new Date(market.snapshot.fetchedAt).toLocaleTimeString()}</span></div>
            <div className="terminal-stats"><span>Ouverture 24h <b>{money(market.snapshot.statistics[asset].open24h)}</b></span><span>Haut 24h <b>{money(market.snapshot.statistics[asset].high24h)}</b></span><span>Bas 24h <b>{money(market.snapshot.statistics[asset].low24h)}</b></span><span>Volume 24h <b>{quantity(market.snapshot.statistics[asset].volume24h)} {asset}</b></span></div>
            <CandleChart candles={market.candles} trades={(status?.trades || []).filter((trade) => trade.asset === asset)} />
            <div className="terminal-chart-caption"><span>{new Date(market.candles[0].time * 1000).toLocaleString()}</span><span>Bougies 15 min · dernière bougie en cours · points : transactions simulées</span><span>{new Date(market.candles.at(-1).time * 1000).toLocaleString()}</span></div>
          </> : <p>Chargement du marché…</p>}
        </section>
        <aside className="terminal-panel terminal-order">
          <div className="terminal-panel-heading"><h2>Ordre simulé</h2><span>SPOT</span></div>
          <div className="terminal-order-tabs"><button type="button" disabled={submitting} className={side === "BUY" ? "buy active" : ""} onClick={() => changeOrder(setSide, "BUY")}>Acheter</button><button type="button" disabled={submitting} className={side === "SELL" ? "sell active" : ""} onClick={() => changeOrder(setSide, "SELL")}>Vendre</button></div>
          <p>Au dernier cours obtenu à l’exécution. Aucun levier ni vente à découvert.</p>
          <form onSubmit={placeOrder}>
            {side === "BUY" ? <><label>Montant en USD<input type="number" min="0.01" step="any" required disabled={submitting} value={amount} onChange={(e) => changeOrder(setAmount, e.target.value)} /></label><label>Stop en USD<input type="number" min="0.01" step="any" required disabled={submitting} value={stop} onChange={(e) => changeOrder(setStop, e.target.value)} /></label></> : <p>Vente de la totalité de la position {asset} : {quantity(positions.find((p) => p.asset === asset)?.quantity || 0)} {asset}.</p>}
            <p>Liquidités : {status ? money(status.account.cash) : "—"}. Maximum 10 % du portefeuille par position, 1 % de perte théorique jusqu’au stop.</p>
            <label className="terminal-confirm"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Je confirme cet ordre simulé au prix actualisé, qui peut différer du prix affiché.</label>
            <button className={`terminal-submit ${side === "BUY" ? "buy" : "sell"}`} disabled={!confirmed || submitting || tradingActive || !market || !status || Boolean(errors.market) || Boolean(errors.status)} type="submit">{submitting ? "Traitement…" : `${side === "BUY" ? "Acheter" : "Vendre"} ${asset} · simulation`}</button>
            {tradingActive && <p>Ordres manuels indisponibles pendant l’analyse des agents.</p>}
            {orderMessage && <p role="status">{orderMessage}</p>}
          </form>
        </aside>
        <section className="terminal-panel terminal-account">
          <div className="terminal-panel-heading"><h2>Portefeuille simulé</h2><span>USD</span></div>
          {errors.status && <p className="terminal-error" role="alert">{errors.status}</p>}
          {status && <><div className="terminal-account-stats terminal-performance">
              <div><span>Liquidités</span><b>{money(status.account.cash)}</b></div>
              <div><span>Valeur du portefeuille</span><b>{performance.equity === null ? "—" : money(performance.equity)}</b></div>
              <div><span>Gain / perte total</span><b className={paperResultClass(performance.total)}>{formatPaperResult(performance.total)} ({formatPaperResult(performance.totalPercent, true)})</b></div>
              <div><span>Réalisé · positions fermées</span><b className={paperResultClass(performance.realized)}>{formatPaperResult(performance.realized)}</b></div>
              <div><span>Non réalisé · positions ouvertes</span><b className={paperResultClass(performance.unrealized)}>{formatPaperResult(performance.unrealized)}</b></div>
            </div>
            <p className="terminal-valuation">{valuationSnapshot ? `Valorisation aux derniers cours Kraken récupérés le ${new Date(valuationSnapshot.fetchedAt).toLocaleString()}${errors.market || !market ? " · cours enregistrés potentiellement périmés" : ""}.` : positions.length ? "Cours indisponibles : la valeur et le résultat non réalisé ne peuvent pas être calculés." : "Aucune position ouverte : aucun cours nécessaire pour valoriser le portefeuille."} Frais et spread non simulés.</p>
            <h3>Positions</h3>{performance.positions.length ? performance.positions.map((p) => <div className="terminal-position" key={p.asset}><div className="terminal-row"><b>{p.asset}</b><span>{quantity(p.quantity)}</span><span>Entrée {money(p.entryPrice)}</span><span>Stop {money(p.stopPrice)}</span></div><div className="terminal-row"><span>Cours {p.currentPrice === null ? "—" : money(p.currentPrice)}</span><span>Valeur {p.value === null ? "—" : money(p.value)}</span><strong className={paperResultClass(p.unrealized)}>Non réalisé : {formatPaperResult(p.unrealized)} ({formatPaperResult(p.unrealizedPercent, true)})</strong></div></div>) : <p>Aucune position ouverte.</p>}
            <h3>Transactions récentes</h3>{status.trades.length ? status.trades.slice(0, 12).map((trade) => <div className="terminal-row" key={trade.id}><b className={trade.side === "BUY" ? "up" : "down"}>{trade.side}</b><span>{quantity(trade.quantity)} {trade.asset}</span><span>{money(trade.price)}</span><span>{trade.source === "manual" ? "Manuel" : "Agent"} · {new Date(`${trade.createdAt.replace(" ", "T")}Z`).toLocaleString()}</span></div>) : <p>Aucune transaction.</p>}
          </>}
        </section>
        <section className="terminal-panel terminal-decisions">
          <div className="terminal-panel-heading"><h2>Décisions des agents</h2><Link to="/trading-chat">Voir le salon ↗</Link></div>
          {status?.runs.length ? status.runs.slice(0, 10).map((run) => <article key={run.id}><div><b className={run.outcome?.side === "BUY" ? "up" : run.outcome?.side === "SELL" ? "down" : ""}>{run.outcome?.side || run.outcome?.action || run.status}</b><span>{virtualTime(run)}</span></div><p>{run.error || run.outcome?.reason || "Analyse en cours…"}</p></article>) : <p>Aucune décision enregistrée.</p>}
        </section>
        <section className="terminal-panel terminal-discussion">
          <div className="terminal-panel-heading"><h2>Discussion en direct</h2><Link to="/trading-chat">Tout voir ↗</Link></div>
          {errors.messages && <p className="terminal-error" role="alert">{errors.messages}</p>}
          {messages.length ? messages.slice(-12).reverse().map((message) => <article key={message.id}><div><b>{message.senderId === "system" ? "Timeline" : names[message.senderId] || message.senderId}</b><span>{message.position && virtualTime(message.position)}</span></div><p>{message.content}</p></article>) : <p>Aucune discussion enregistrée.</p>}
        </section>
      </div>
      <p className="terminal-footer">Les stops sont vérifiés uniquement pendant les analyses ; les écarts peuvent dépasser la perte prévue. Frais, spread et slippage ne sont pas simulés. Les bougies utilisent des heures réelles, les décisions utilisent la timeline virtuelle.</p>
    </main>
  );
}

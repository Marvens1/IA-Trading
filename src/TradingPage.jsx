import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getChatAgents, getTradingStatus } from "./calendarApi.js";
import { calculatePaperPerformance, formatPaperResult, paperResultClass } from "./paperPerformance.js";

const money = (value) => Number(value).toLocaleString("fr-FR", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const quantity = (value) => Number(value).toLocaleString("fr-FR", { maximumFractionDigits: 8 });
const time = (minute) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export default function TradingPage() {
  const [agents, setAgents] = useState([]);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const [team, trading] = await Promise.all([getChatAgents(), getTradingStatus()]);
        if (!active) return;
        setAgents(team);
        setStatus(trading);
        setError("");
      } catch (requestError) {
        if (active) setError(requestError.message);
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const performance = status ? calculatePaperPerformance(status.account, status.latestSnapshot) : null;

  return (
    <main className="demo-page">
      <header className="demo-header">
        <Link className="demo-back-link" to="/">‹ Retour à l’agenda</Link>
        <div className="demo-header-actions">
          <Link className="demo-nav-link" to="/team-chat">Chat équipe</Link>
          <Link className="demo-nav-link" to="/trading">Terminal trading</Link>
          <Link className="demo-nav-link" to="/trading-chat">Discussion trading</Link>
          <span className="demo-badge">Trading simulé uniquement</span>
        </div>
      </header>
      <section className="agents-content">
        <div className="demo-intro">
          <p className="demo-eyebrow">ÉQUIPE DE TRADING CRYPTO</p>
          <h1>Analyse, risques et décisions</h1>
          <p>Les spécialistes débattent dans le chat puis le responsable décide de manière autonome pour un portefeuille virtuel BTC/ETH. Aucun ordre réel n’est envoyé.</p>
        </div>
        {error && <div className="demo-error" role="alert">{error}</div>}
        {status ? (
          <>
            <section className="trading-summary" aria-label="Portefeuille simulé">
              <div><span>Capital initial</span><strong>{money(status.account.initialCapital)}</strong></div>
              <div><span>Liquidités simulées</span><strong>{money(status.account.cash)}</strong></div>
              <div><span>Valeur estimée au dernier cours enregistré</span><strong>{status.account.equity === null ? "—" : money(status.account.equity)}</strong></div>
              <div><span>Gain / perte total</span><strong className={`paper-${paperResultClass(performance.total)}`}>{formatPaperResult(performance.total)} ({formatPaperResult(performance.totalPercent, true)})</strong></div>
              <div><span>Réalisé · positions fermées</span><strong className={`paper-${paperResultClass(performance.realized)}`}>{formatPaperResult(performance.realized)}</strong></div>
              <div><span>Non réalisé · positions ouvertes</span><strong className={`paper-${paperResultClass(performance.unrealized)}`}>{formatPaperResult(performance.unrealized)}</strong></div>
              <div><span>Fréquence des analyses</span><strong>Toutes les {status.schedule.intervalMinutes} min virtuelles</strong><span>De {time(status.schedule.firstMinute)} à {time(status.schedule.lastMinute)}</span></div>
            </section>
            <p className="agents-note">
              {status.latestSnapshot ? `Derniers cours récupérés le ${new Date(status.latestSnapshot.fetchedAt).toLocaleString()} : BTC ${money(status.latestSnapshot.prices.BTC)}, ETH ${money(status.latestSnapshot.prices.ETH)}. La valorisation peut être périmée.` : "Aucun cours encore enregistré."}
              {" "}Maximum 10 % du portefeuille par nouvelle position et 1 % de perte théorique jusqu’au stop par opération. Les stops sont vérifiés uniquement pendant les analyses et peuvent subir des écarts ; frais et spread ne sont pas simulés.
            </p>
            <section className="trading-section">
              <h2>Positions simulées</h2>
              {performance.positions.length === 0 ? <p>Aucune position ouverte.</p> : performance.positions.map((position) => (
                <p key={position.asset}><strong>{position.asset}</strong> · {quantity(position.quantity)} · entrée {money(position.entryPrice)} · stop {money(position.stopPrice)} · cours {position.currentPrice === null ? "—" : money(position.currentPrice)} · <strong className={`paper-${paperResultClass(position.unrealized)}`}>non réalisé {formatPaperResult(position.unrealized)} ({formatPaperResult(position.unrealizedPercent, true)})</strong></p>
              ))}
            </section>
            <section className="trading-section">
              <h2>Analyses récentes</h2>
              {status.runs.length === 0 ? <p>La première analyse démarre au prochain créneau de cinq minutes franchi par la timeline.</p> : status.runs.slice(0, 10).map((run) => (
                <p key={run.id}><strong>WY {run.workYear} · M{run.month} · D{run.day} · {time(run.minute)}</strong> — {({ queued: "en attente", running: "en cours", completed: "terminée", failed: "échouée" })[run.status]}{run.error ? ` : ${run.error}` : ""}{run.outcome ? ` · ${run.outcome.side || run.outcome.action} ${run.outcome.asset || ""}` : ""}</p>
              ))}
            </section>
            <section className="trading-section">
              <h2>Transactions simulées</h2>
              {status.trades.length === 0 ? <p>Aucune transaction.</p> : status.trades.slice(0, 10).map((trade) => (
                <p key={trade.id}>{trade.side === "BUY" ? "Achat" : "Vente"} · {quantity(trade.quantity)} {trade.asset} à {money(trade.price)} · {trade.reason}</p>
              ))}
            </section>
          </>
        ) : !error && <p>Chargement du portefeuille…</p>}
        <h2>Les spécialistes</h2>
        <div className="agent-team-grid">
          {agents.map((agent) => (
            <article className="agent-card" key={agent.id}>
              <div className="agent-card-heading"><span className="agent-avatar" aria-hidden="true">{agent.name.slice(0, 1)}</span><div><h2>{agent.name}</h2><p>{agent.role}</p></div></div>
              <p className="agent-behavior">{agent.behavior}</p>
              <p className="agent-mood"><span>Approche</span>{agent.demeanor}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

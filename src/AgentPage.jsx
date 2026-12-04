import React, { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Link } from "react-router-dom";

const FRENCH_WEEKDAYS = {
  Monday: "Lundi",
  Tuesday: "Mardi",
  Wednesday: "Mercredi",
  Thursday: "Jeudi",
  Friday: "Vendredi",
  Saturday: "Samedi",
  Sunday: "Dimanche",
};

function AgentPage() {
  const [team, setTeam] = useState(null);
  const [days, setDays] = useState([]);
  const [theme, setTheme] = useState("");
  const [language, setLanguage] = useState("fr");
  const [results, setResults] = useState([]);
  const [loadingTeam, setLoadingTeam] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/copilot/agents")
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || `API failed (${response.status}).`);
        return payload;
      })
      .then((payload) => {
        if (!active) return;
        setTeam(payload);
        setDays(payload.agents.map((_, index) => payload.weekdays[index]));
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || "Impossible de charger l’équipe.");
      })
      .finally(() => {
        if (active) setLoadingTeam(false);
      });
    return () => { active = false; };
  }, []);

  const assignDay = (index, day) => {
    setDays((current) => current.map((assigned, agentIndex) => agentIndex === index ? day : assigned));
  };

  const writePoems = async (submitEvent) => {
    submitEvent.preventDefault();
    setBusy(true);
    setError("");
    setResults([]);
    try {
      const response = await fetch("/api/copilot/agents/poems", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ days, theme, language }),
      });
      const payload = await response.json();
      if (payload.results) setResults(payload.results);
      if (!response.ok && response.status !== 207) {
        throw new Error(payload.error || `Copilot API failed (${response.status}).`);
      }
    } catch (requestError) {
      setError(requestError.message || "Impossible de demander les poèmes.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="demo-page">
      <header className="demo-header">
        <Link className="demo-back-link" to="/demo">‹ Retour à Copilot démo</Link>
        <div className="demo-header-actions">
          <Link className="demo-nav-link" to="/team-chat">Chat équipe</Link>
          <span className="demo-badge">5 voix · 5 poèmes</span>
        </div>
      </header>
      <section className="agents-content">
        <div className="demo-intro">
          <p className="demo-eyebrow">ATELIER D’ÉCRITURE</p>
          <h1>Une équipe, cinq caractères</h1>
          <p>Chaque agent a sa propre personnalité, son humeur et sa façon d’écrire. Choisis le jour de chacun, puis lance les cinq à la fois.</p>
        </div>

        {loadingTeam ? <p className="agents-status">Chargement de l’équipe…</p> : team && (
          <form className="agents-form" onSubmit={writePoems}>
            <div className="agent-team-grid">
              {team.agents.map((agent, index) => (
                <article className="agent-card" key={agent.id}>
                  <div className="agent-card-heading">
                    <span className="agent-avatar" aria-hidden="true">{agent.name.slice(0, 1)}</span>
                    <div><h2>{agent.name}</h2><p>{agent.role}</p></div>
                  </div>
                  <p className="agent-behavior">{agent.behavior}</p>
                  <p className="agent-mood"><span>Humeur</span>{agent.demeanor}</p>
                  <label className="agent-day-label" htmlFor={`agent-day-${agent.id}`}>Son jour</label>
                  <select
                    id={`agent-day-${agent.id}`}
                    value={days[index] || ""}
                    onChange={(event) => assignDay(index, event.target.value)}
                    disabled={busy}
                  >
                    {team.weekdays.map((day) => <option value={day} key={day}>{language === "fr" ? FRENCH_WEEKDAYS[day] : day}</option>)}
                  </select>
                </article>
              ))}
            </div>

            <section className="agent-prompt-panel">
              <label htmlFor="agent-theme">Thème commun <span>(facultatif)</span></label>
              <input
                id="agent-theme"
                maxLength="500"
                placeholder="Ex. la pluie, un nouveau départ, le premier café du matin…"
                value={theme}
                onChange={(event) => setTheme(event.target.value)}
                disabled={busy}
              />
              <label htmlFor="poem-language">Langue des poèmes</label>
              <select id="poem-language" value={language} onChange={(event) => setLanguage(event.target.value)} disabled={busy}>
                <option value="en">English</option>
                <option value="fr">Français</option>
              </select>
              <button className="demo-submit" type="submit" disabled={busy || loadingTeam || days.length !== team.agents.length}>
                {busy ? "Les cinq agents écrivent…" : "✦ Demander les cinq poèmes"}
              </button>
              <p className="agents-note">Chaque agent reçoit un prompt indépendant et conserve son propre style.</p>
            </section>
          </form>
        )}

        {error && <div className="demo-error" role="alert">{error}<p>Vérifie que le serveur API tourne et que tu es connecté avec <code>npx copilot login</code>.</p></div>}
        {results.length > 0 && (
          <section className="agent-results" aria-live="polite">
            <div className="agent-results-heading">
              <h2>Les poèmes de l’équipe</h2>
              <span>{results.filter((result) => result.poem).length} / {results.length} terminés</span>
            </div>
            <div className="agent-poem-grid">
              {results.map((result) => (
                <article className={`agent-poem-card${result.error ? " agent-poem-error" : ""}`} key={result.agentId}>
                  <div className="agent-poem-heading">
                    <div><h3>{result.name}</h3><span>{result.role}</span></div>
                    <span className="agent-poem-day">{language === "fr" ? FRENCH_WEEKDAYS[result.day] : result.day}</span>
                  </div>
                  {result.poem
                    ? <div className="agent-poem-content"><ReactMarkdown>{result.poem}</ReactMarkdown></div>
                    : <p className="agent-result-error" role="alert">{result.error}</p>}
                </article>
              ))}
            </div>
          </section>
        )}
      </section>
    </main>
  );
}

export default AgentPage;

import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getChatAgents, getTradingMessages } from "./calendarApi.js";

function formatPosition(position) {
  const hour = String(Math.floor(position.minute / 60)).padStart(2, "0");
  const minute = String(position.minute % 60).padStart(2, "0");
  return `WY ${position.workYear} · M${position.month} · D${position.day} · ${hour}:${minute}`;
}

export default function TradingChatPage() {
  const [agents, setAgents] = useState([]);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const latestSequence = useRef(0);

  useEffect(() => {
    let active = true;
    let timer;
    async function poll() {
      try {
        const [team, incoming] = await Promise.all([getChatAgents(), getTradingMessages(latestSequence.current)]);
        if (!active) return;
        setAgents(team);
        if (incoming.length) {
          latestSequence.current = incoming.at(-1).sequence;
          setMessages((current) => [...current, ...incoming]);
        }
        setError("");
      } catch (requestError) {
        if (active) setError(requestError.message);
      } finally {
        if (active) {
          setLoading(false);
          timer = window.setTimeout(poll, 2000);
        }
      }
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, []);

  const agentNames = Object.fromEntries(agents.map((agent) => [agent.id, agent.name]));
  return (
    <main className="demo-page team-chat-page">
      <header className="demo-header">
        <Link className="demo-back-link" to="/agents">‹ Retour à l’équipe</Link>
        <div className="demo-header-actions">
          <Link className="demo-nav-link" to="/team-chat">Écrire à l’équipe</Link>
          <span className="demo-badge">Trading simulé uniquement</span>
        </div>
      </header>
      <section className="team-chat-layout">
        <div className="team-chat-intro">
          <p className="demo-eyebrow">SALON DES AGENTS</p>
          <h1>Discussion trading</h1>
          <p>Toutes les cinq minutes virtuelles, les spécialistes confrontent leurs analyses ici avant la décision simulée du responsable. Les messages sont également conservés dans le chat d’équipe.</p>
          <p>Pour envoyer une consigne aux agents, utilise « Écrire à l’équipe ». La timeline attend la fin de chaque analyse.</p>
        </div>
        {error && <div className="demo-error" role="alert">{error}</div>}
        <section className="team-chat-panel" aria-label="Discussion des agents de trading">
          <div className="team-chat-messages" aria-live="polite">
            {loading && <p className="team-chat-empty">Chargement des échanges…</p>}
            {!loading && messages.length === 0 && (
              <div className="team-chat-empty"><strong>Aucune discussion pour le moment.</strong><span>La prochaine analyse commencera au prochain créneau de cinq minutes franchi par la timeline.</span></div>
            )}
            {messages.map((message, index) => (
              <React.Fragment key={message.id}>
                {(index === 0 || messages[index - 1].eventId !== message.eventId) && (
                  <div className="trading-chat-session"><strong>Analyse simulée</strong>{message.position && <span>{formatPosition(message.position)}</span>}</div>
                )}
                <article className={`chat-message chat-message-${message.senderId === "system" ? "system" : "agent"}${message.messageType === "error" ? " chat-message-error" : ""}`}>
                  <div className="chat-message-meta">
                    <strong>{message.senderId === "system" ? "Timeline" : agentNames[message.senderId] || message.senderId}</strong>
                    <time>{new Date(`${message.createdAt.replace(" ", "T")}Z`).toLocaleString()}</time>
                  </div>
                  {message.messageType === "decision" && <span className="chat-message-tag chat-tag-decision">Décision simulée</span>}
                  {message.messageType === "error" && <span className="chat-message-tag">Erreur</span>}
                  <p>{message.content}</p>
                </article>
              </React.Fragment>
            ))}
          </div>
        </section>
      </section>
    </main>
  );
}

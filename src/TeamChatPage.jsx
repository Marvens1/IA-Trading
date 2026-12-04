import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getChatAgents, getTeamChatMessages, sendTeamChatMessage } from "./calendarApi.js";

function formatTimelinePosition(position) {
  if (!position) return "";
  const hour = String(Math.floor(position.minute / 60)).padStart(2, "0");
  const minute = String(position.minute % 60).padStart(2, "0");
  return `WY ${position.workYear} · M${position.month} · D${position.day} · ${hour}:${minute}`;
}

function mergeMessages(current, incoming) {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.sequence - b.sequence);
}

function TeamChatPage() {
  const [agents, setAgents] = useState([]);
  const [messages, setMessages] = useState([]);
  const [recipientId, setRecipientId] = useState("everyone");
  const [drafts, setDrafts] = useState({});
  const content = drafts[recipientId] || "";
  const [persistentInstruction, setPersistentInstruction] = useState(true);
  const [pendingReplies, setPendingReplies] = useState({});
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const messagesRef = useRef(null);
  const followMessages = useRef(true);
  const receivedReplies = useRef(new Set());

  const trackReplies = (incomingMessages) => {
    const replies = incomingMessages.filter((message) => message.replyToMessageId);
    if (replies.length === 0) return;
    for (const reply of replies) {
      receivedReplies.current.add(`${reply.replyToMessageId}:${reply.senderId}`);
    }
    setPendingReplies((current) => {
      let updated = current;
      for (const reply of replies) {
        const remaining = updated[reply.replyToMessageId]?.filter((agentId) => agentId !== reply.senderId);
        if (!remaining || remaining.length === updated[reply.replyToMessageId]?.length) continue;
        if (updated === current) updated = { ...current };
        if (remaining.length === 0) delete updated[reply.replyToMessageId];
        else updated[reply.replyToMessageId] = remaining;
      }
      return updated;
    });
  };

  useEffect(() => {
    let active = true;
    let timer;
    let cursor = 0;
    followMessages.current = true;
    setLoading(true);
    setMessages([]);
    const poll = async () => {
      try {
        const [loadedAgents, loadedMessages] = await Promise.all([
          getChatAgents(),
          getTeamChatMessages(cursor, recipientId),
        ]);
        if (!active) return;
        setAgents(loadedAgents);
        if (loadedMessages.length) cursor = loadedMessages.at(-1).sequence;
        trackReplies(loadedMessages);
        setMessages((current) => mergeMessages(current, loadedMessages));
        setError("");
      } catch (requestError) {
        if (active) setError(requestError.message);
      } finally {
        if (active) {
          setLoading(false);
          timer = window.setTimeout(poll, 2_000);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [recipientId]);

  useLayoutEffect(() => {
    const container = messagesRef.current;
    if (container && followMessages.current) container.scrollTop = container.scrollHeight;
  }, [messages]);

  const sendMessage = async (submitEvent) => {
    submitEvent.preventDefault();
    if (!content.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      const { message, respondingAgentIds } = await sendTeamChatMessage({
        recipientId,
        content,
        persistentInstruction,
      });
      followMessages.current = true;
      setMessages((current) => mergeMessages(current, [message]));
      const waitingFor = respondingAgentIds.filter((agentId) => !receivedReplies.current.has(`${message.id}:${agentId}`));
      if (waitingFor.length > 0) {
        setPendingReplies((current) => ({ ...current, [message.id]: waitingFor }));
      }
      setDrafts((current) => ({ ...current, [recipientId]: "" }));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSending(false);
    }
  };

  const agentNames = Object.fromEntries(agents.map((agent) => [agent.id, agent.name]));
  const displayName = (id) => id === "user" ? "Vous" : id === "system" ? "Timeline" : agentNames[id] || id;

  return (
    <main className="demo-page team-chat-page">
      <header className="demo-header">
        <Link className="demo-back-link" to="/">‹ Retour à l’agenda</Link>
        <div className="demo-header-actions">
          <Link className="demo-nav-link" to="/agents">Équipe d’agents</Link>
          <Link className="demo-nav-link" to="/trading">Terminal trading</Link>
          <span className="demo-badge">Chat persistant · SQLite</span>
        </div>
      </header>

      <section className="team-chat-layout">
        <div className="team-chat-intro">
          <p className="demo-eyebrow">ESPACE DE COLLABORATION</p>
          <h1>Chat de l’équipe</h1>
          <p>Choisissez une conversation pour échanger avec toute l’équipe ou directement avec un agent. Les échanges entre agents restent dans la conversation générale.</p>
        </div>

        <section className="team-chat-panel team-chat-main-panel" aria-label="Conversation de l’équipe">
          <div className="team-chat-conversation-heading">
            <strong>{recipientId === "everyone" ? "Discussion générale" : `Conversation avec ${displayName(recipientId)}`}</strong>
            <span>{recipientId === "everyone" ? "Toute l’équipe" : "Messages directs"}</span>
          </div>
          <div
            ref={messagesRef}
            className="team-chat-messages"
            aria-live="polite"
            onScroll={(event) => {
              const container = event.currentTarget;
              followMessages.current = container.scrollHeight - container.scrollTop - container.clientHeight < 48;
            }}
          >
            {loading && <p className="team-chat-empty">Chargement de la conversation…</p>}
            {!loading && messages.length === 0 && (
              <div className="team-chat-empty">
                <strong>La conversation commence ici.</strong>
                <span>{recipientId === "everyone" ? "Envoie un message à toute l’équipe." : `Envoie un message à ${displayName(recipientId)}.`}</span>
              </div>
            )}
            {messages.map((message) => (
              <article className={`chat-message chat-message-${message.senderId === "user" ? "user" : message.senderId === "system" ? "system" : "agent"}${message.messageType === "error" ? " chat-message-error" : ""}`} key={message.id}>
                <div className="chat-message-meta">
                  <strong>{displayName(message.senderId)}</strong>
                  {message.recipientId !== "everyone" && <span>à {displayName(message.recipientId)}</span>}
                  <time>{new Date(`${message.createdAt.replace(" ", "T")}Z`).toLocaleString()}</time>
                </div>
                {message.messageType === "instruction" && <span className="chat-message-tag">Consigne persistante</span>}
                {message.messageType === "event" && <span className="chat-message-tag chat-tag-event">Événement atteint</span>}
                {message.messageType === "decision" && <span className="chat-message-tag chat-tag-decision">Décision</span>}
                {message.messageType === "reply" && <span className="chat-message-tag chat-tag-reply">Réponse</span>}
                {message.messageType === "agent_message" && <span className="chat-message-tag chat-tag-private">Message privé</span>}
                {message.messageType === "agent_reply" && <span className="chat-message-tag chat-tag-private">Réponse privée</span>}
                {message.eventTitle && (
                  <div className="chat-event-context">
                    <strong>{message.eventTitle}</strong>
                    {message.position && <span>{formatTimelinePosition(message.position)}</span>}
                  </div>
                )}
                <p>{message.content}</p>
                {pendingReplies[message.id] && (
                  <div className="chat-reply-pending" aria-live="polite">
                    Réponse en cours : {pendingReplies[message.id].map((id) => agentNames[id] || id).join(", ")}
                  </div>
                )}
              </article>
            ))}
          </div>

          <form className="team-chat-composer" onSubmit={sendMessage}>
            <div className="team-chat-compose-options">
              <label htmlFor="chat-recipient">Destinataire</label>
              <select id="chat-recipient" value={recipientId} onChange={(event) => setRecipientId(event.target.value)} disabled={sending}>
                <option value="everyone">Tout le monde</option>
                {agents.map((agent) => <option value={agent.id} key={agent.id}>{agent.name} — {agent.role}</option>)}
              </select>
            </div>
            <label className="team-chat-message-label" htmlFor="team-chat-message">Message</label>
            <textarea
              id="team-chat-message"
              rows="3"
              maxLength="4000"
              placeholder="Ex. Ajoute la revue de sprint le WY 2, M 3, D 4, de 10:00 à 10:30."
              value={content}
              onChange={(event) => setDrafts((current) => ({ ...current, [recipientId]: event.target.value }))}
              disabled={sending}
              required
            />
            <p className="team-chat-calendar-hint">Pour ajouter un événement, adresse-toi à un agent ou au chef de projet avec le titre, le WorkYear, le mois, le jour et les heures (09:00–17:00).</p>
            <div className="team-chat-compose-footer">
              <label className="persistent-instruction-toggle">
                <input
                  type="checkbox"
                  checked={persistentInstruction}
                  onChange={(event) => setPersistentInstruction(event.target.checked)}
                  disabled={sending}
                />
                <span>Utiliser comme consigne dans les prochains prompts</span>
              </label>
              <button className="demo-submit" type="submit" disabled={sending || loading || !content.trim()}>
                {sending ? "Envoi…" : "Envoyer"}
              </button>
            </div>
          </form>
        </section>

        <aside className="team-chat-agent-list" aria-label="Agents disponibles">
          <h2>Conversations</h2>
          <button type="button" className={`team-chat-agent${recipientId === "everyone" ? " selected" : ""}`} onClick={() => setRecipientId("everyone")} disabled={sending} aria-pressed={recipientId === "everyone"}>
            <span className="agent-avatar" aria-hidden="true">É</span>
            <span><strong>Discussion générale</strong><small>Toute l’équipe et échanges entre agents</small></span>
          </button>
          {agents.map((agent) => (
            <button type="button" className={`team-chat-agent${recipientId === agent.id ? " selected" : ""}`} key={agent.id} onClick={() => setRecipientId(agent.id)} disabled={sending} aria-pressed={recipientId === agent.id}>
              <span className="agent-avatar" aria-hidden="true">{agent.name.slice(0, 1)}</span>
              <span><strong>{agent.name}</strong><small>{agent.role}</small></span>
              {agent.instructionCount > 0 && <span className="agent-instruction-count" title="Consignes permanentes">{agent.instructionCount}</span>}
            </button>
          ))}
          <p>Les messages directs sont séparés dans l’interface et stockés localement. Le serveur ne fournit pas de contrôle d’accès individuel.</p>
        </aside>
        {error && <div className="demo-error team-chat-error" role="alert">{error}</div>}
      </section>
    </main>
  );
}

export default TeamChatPage;

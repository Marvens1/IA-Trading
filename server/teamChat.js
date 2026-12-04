import { randomUUID } from "node:crypto";
import { db } from "./database.js";
import { ALL_AGENTS } from "./agents.js";

const insertMessage = db.prepare(`
  INSERT INTO team_chat_messages
    (id, sender_id, recipient_id, message_type, content, event_id, event_title,
      reply_to_message_id, work_year, month, day, minute)
  VALUES (@id, @senderId, @recipientId, @messageType, @content, @eventId, @eventTitle,
      @replyToMessageId, @workYear, @month, @day, @minute)
`);
const getById = db.prepare("SELECT * FROM team_chat_messages WHERE id = ?");
const listRecent = db.prepare(`
  SELECT * FROM team_chat_messages
  ORDER BY sequence DESC LIMIT ?
`);
const listAfter = db.prepare(`
  SELECT * FROM team_chat_messages WHERE sequence > ?
  ORDER BY sequence ASC LIMIT ?
`);
const listInstructions = db.prepare(`
  SELECT sender_id, recipient_id, content, created_at
  FROM team_chat_messages
  WHERE (
      message_type = 'instruction' AND recipient_id IN ('everyone', ?)
    ) OR (
      message_type = 'agent_message' AND sender_id = 'chief' AND recipient_id = ?
    )
  ORDER BY sequence DESC
  LIMIT 60
`);

function toMessage(row) {
  return {
    sequence: row.sequence,
    id: row.id,
    senderId: row.sender_id,
    recipientId: row.recipient_id,
    messageType: row.message_type,
    content: row.content,
    eventId: row.event_id,
    eventTitle: row.event_title,
    replyToMessageId: row.reply_to_message_id,
    position: row.work_year === null ? null : {
      workYear: row.work_year,
      month: row.month,
      day: row.day,
      minute: row.minute,
    },
    createdAt: row.created_at,
  };
}

export function appendTeamMessage({
  senderId,
  recipientId = "everyone",
  messageType,
  content,
  eventId = null,
  eventTitle = null,
  replyToMessageId = null,
  position = null,
}) {
  const message = {
    id: randomUUID(),
    senderId,
    recipientId,
    messageType,
    content: content.trim(),
    eventId,
    eventTitle,
    replyToMessageId,
    workYear: position?.workYear ?? null,
    month: position?.month ?? null,
    day: position?.day ?? null,
    minute: position?.minute ?? null,
  };
  insertMessage.run(message);
  return toMessage(getById.get(message.id));
}

export function getTeamMessages({ after = 0, limit = 200, conversation } = {}) {
  if (conversation !== undefined && !isValidChatRecipient(conversation)) {
    throw new TypeError("Unknown conversation.");
  }
  let rows;
  if (conversation === undefined) {
    rows = after > 0 ? listAfter.all(after, limit) : listRecent.all(limit).reverse();
  } else {
    const filter = conversation === "everyone"
      ? "(recipient_id = 'everyone' OR (sender_id NOT IN ('user', 'system') AND recipient_id NOT IN ('user', 'everyone')))"
      : "((sender_id = 'user' AND recipient_id = @agent) OR (sender_id = @agent AND recipient_id = 'user'))";
    rows = db.prepare(`
      SELECT * FROM team_chat_messages WHERE ${filter} AND sequence > @after
      ORDER BY sequence ${after > 0 ? "ASC" : "DESC"} LIMIT @limit
    `).all({ agent: conversation, after, limit });
    if (after === 0) rows.reverse();
  }
  return rows.map(toMessage);
}

export function getDirectConversationContext(agentId, beforeSequence) {
  if (!ALL_AGENTS.some((agent) => agent.id === agentId)) throw new TypeError("Unknown agent.");
  return db.prepare(`
    SELECT sender_id, content FROM team_chat_messages
    WHERE sequence < ? AND (
      (sender_id = 'user' AND recipient_id = ?) OR
      (sender_id = ? AND recipient_id = 'user' AND message_type != 'error')
    )
    ORDER BY sequence DESC LIMIT 12
  `).all(beforeSequence, agentId, agentId).reverse()
    .map((row) => ({ sender: row.sender_id === "user" ? "utilisateur" : "agent", content: row.content.slice(0, 1000) }));
}

export function getTradingMessages({ after = 0, limit = 200 } = {}) {
  const rows = after > 0
    ? db.prepare(`
      SELECT m.* FROM team_chat_messages m
      JOIN paper_trading_runs r ON r.id = m.event_id
      WHERE m.sequence > ? ORDER BY m.sequence ASC LIMIT ?
    `).all(after, limit)
    : db.prepare(`
      SELECT m.* FROM team_chat_messages m
      JOIN paper_trading_runs r ON r.id = m.event_id
      ORDER BY m.sequence DESC LIMIT ?
    `).all(limit).reverse();
  return rows.map(toMessage);
}

export function getAgentInstructions(agentId) {
  if (!ALL_AGENTS.some((agent) => agent.id === agentId)) {
    throw new TypeError("Unknown agent.");
  }
  return listInstructions.all(agentId, agentId)
    .reverse()
    .map((row) => ({
      senderId: row.sender_id,
      recipientId: row.recipient_id,
      content: row.content,
      createdAt: row.created_at,
    }))
    .reduce((result, instruction) => {
      const available = 6_000 - result.join("\n").length;
      if (available <= 0) return result;
      const entry = `- ${instruction.recipientId === "everyone" ? "Pour toute l’équipe" : instruction.senderId === "chief" ? "Ordre privé du chef de projet" : "Consigne directe"} : ${instruction.content}`;
      result.push(entry.slice(0, available));
      return result;
    }, []);
}

export function isValidChatRecipient(recipientId) {
  return recipientId === "everyone" || ALL_AGENTS.some((agent) => agent.id === recipientId);
}

export function listChatAgents() {
  return ALL_AGENTS.map(({ id, name, role, behavior, demeanor }) => {
    const instructions = getAgentInstructions(id);
    return { id, name, role, behavior, demeanor, instructionCount: instructions.length };
  });
}

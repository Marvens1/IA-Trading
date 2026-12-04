import { randomUUID } from "node:crypto";
import { Router } from "express";
import {
  db,
  findEvent,
  findTeamMember,
  findTeamMemberByEmail,
  listCalendars,
  listEvents,
  listTeamMembers,
  toEvent,
} from "./database.js";
import {
  createCalendarEvent,
  updateCalendarEvent,
} from "./calendarService.js";
import { listAgentTimelineEvents, listPoemReports } from "./automatedTimeline.js";
import { getWebsiteStudyStatus, listWebsiteStudyEvents } from "./websiteStudy.js";
import { ALL_AGENTS } from "./agents.js";
import { respondToUserChatMessage } from "./agentEventChat.js";
import { executeManualTrade, fetchMarketSnapshot, getExistingManualTrade, getTradingStatus } from "./tradingStore.js";
import { fetchTradingMarket } from "./tradingMarket.js";
import {
  appendTeamMessage,
  getTeamMessages,
  getTradingMessages,
  isValidChatRecipient,
  listChatAgents,
} from "./teamChat.js";

const router = Router();
const countMemberEvents = db.prepare("SELECT COUNT(*) AS count FROM event_invitees WHERE member_id = ?");
const insertMember = db.prepare("INSERT INTO team_members (id, name, email) VALUES (?, ?, ?)");
const updateMember = db.prepare("UPDATE team_members SET name = ?, email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
const removeMember = db.prepare("DELETE FROM team_members WHERE id = ?");
const removeEvent = db.prepare("DELETE FROM events WHERE id = ?");
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validateTeamMember(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ApiError(400, "The request body must be a team member object.");
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!name || name.length > 100) throw new ApiError(400, "name must contain 1–100 characters.");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, "A valid email address is required.");
  }
  return { name, email };
}

function requireTeamMember(id) {
  if (!id || id.length > 100) throw new ApiError(400, "Invalid team member ID.");
  const member = findTeamMember.get(id);
  if (!member) throw new ApiError(404, "Team member not found.");
  return member;
}

function requireEvent(id) {
  if (!id || id.length > 100) throw new ApiError(400, "Invalid event id.");
  const row = findEvent.get(id);
  if (!row) throw new ApiError(404, "Event not found.");
  return row;
}

router.get("/calendars", (_request, response) => {
  response.json(listCalendars.all());
});

router.get("/events", (_request, response) => {
  response.json([...listEvents.all().map(toEvent), ...listAgentTimelineEvents()]
    .concat(listWebsiteStudyEvents())
    .sort((a, b) => a.workYear - b.workYear || a.month - b.month || a.day - b.day || (a.start || "").localeCompare(b.start || "")));
});

router.get("/agents/poems", (_request, response) => {
  response.json(listPoemReports());
});

router.get("/website-study", (_request, response) => {
  response.json(getWebsiteStudyStatus());
});

router.get("/trading", (_request, response) => {
  response.json(getTradingStatus());
});

router.get("/trading/market", async (request, response) => {
  if (!["BTC", "ETH"].includes(request.query.asset)) throw new ApiError(400, "Actif autorisé : BTC ou ETH.");
  try {
    response.json(await fetchTradingMarket(request.query.asset));
  } catch (error) {
    console.error("Market data request failed:", error);
    throw new ApiError(502, `Données de marché indisponibles : ${error.message}`);
  }
});

router.post("/trading/orders", async (request, response) => {
  const origin = request.get("origin");
  if (request.get("sec-fetch-site") === "cross-site"
      || (origin && !["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:3001", "http://localhost:3001"].includes(origin))) {
    throw new ApiError(403, "Origine non autorisée.");
  }
  if (!request.is("application/json")) throw new ApiError(415, "Un ordre JSON est requis.");
  try {
    const existing = getExistingManualTrade(request.body);
    if (existing) {
      response.status(200).json(existing);
      return;
    }
  } catch (error) {
    if (!(error instanceof Error) || error.code?.startsWith("SQLITE_")) throw error;
    throw new ApiError(422, error.message);
  }
  let snapshot;
  try {
    snapshot = await fetchMarketSnapshot();
  } catch (error) {
    console.error("Manual order quote failed:", error);
    throw new ApiError(502, `Ordre non exécuté : ${error.message}`);
  }
  try {
    response.status(201).json(executeManualTrade(request.body, snapshot));
  } catch (error) {
    if (!(error instanceof Error) || error.code?.startsWith("SQLITE_")) throw error;
    throw new ApiError(422, error.message);
  }
});

router.get("/trading/messages", (request, response) => {
  const after = request.query.after === undefined ? 0 : Number(request.query.after);
  const limit = request.query.limit === undefined ? 200 : Number(request.query.limit);
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new ApiError(400, "after must be a non-negative sequence and limit must be between 1 and 500.");
  }
  response.json(getTradingMessages({ after, limit }));
});

router.get("/team-chat/agents", (_request, response) => {
  response.json(listChatAgents());
});

router.get("/team-chat", (request, response) => {
  const after = request.query.after === undefined ? 0 : Number(request.query.after);
  const limit = request.query.limit === undefined ? 200 : Number(request.query.limit);
  const conversation = request.query.conversation;
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new ApiError(400, "after must be a non-negative sequence and limit must be between 1 and 500.");
  }
  if (conversation !== undefined && (typeof conversation !== "string" || !isValidChatRecipient(conversation))) {
    throw new ApiError(400, "conversation must be everyone or a known agent ID.");
  }
  response.json(getTeamMessages({ after, limit, conversation }));
});

router.post("/team-chat", (request, response) => {
  const { recipientId, content, persistentInstruction = true } = request.body ?? {};
  if (typeof recipientId !== "string" || !isValidChatRecipient(recipientId)) {
    throw new ApiError(400, "recipientId must be everyone or a known agent ID.");
  }
  if (typeof content !== "string" || !content.trim() || content.length > 4_000) {
    throw new ApiError(400, "content must contain 1–4,000 characters.");
  }
  if (typeof persistentInstruction !== "boolean") {
    throw new ApiError(400, "persistentInstruction must be a boolean.");
  }
  const message = appendTeamMessage({
    senderId: "user",
    recipientId,
    messageType: persistentInstruction ? "instruction" : "message",
    content,
  });
  const respondingAgentIds = recipientId === "everyone"
    ? ALL_AGENTS.map((agent) => agent.id)
    : [recipientId];
  response.status(201).json({ message, respondingAgentIds });
  response.once("finish", () => {
    void respondToUserChatMessage(message).catch((error) => {
      console.error("Could not trigger agents for a team-chat message:", error);
    });
  });
});

router.get("/events/:id/invitees", (request, response) => {
  requireEvent(request.params.id);
  response.json(membersForEvent.all(request.params.id));
});

router.get("/events/:id", (request, response) => {
  response.json(toEvent(requireEvent(request.params.id)));
});

router.post("/events", (request, response) => {
  response.status(201).json(createCalendarEvent(request.body));
});

router.put("/events/:id", (request, response) => {
  response.json(updateCalendarEvent(request.params.id, request.body));
});

router.delete("/events/:id", (request, response) => {
  requireEvent(request.params.id);
  removeEvent.run(request.params.id);
  response.status(204).end();
});

router.get("/team-members", (_request, response) => {
  response.json(listTeamMembers.all());
});

router.get("/team-members/:id", (request, response) => {
  response.json(requireTeamMember(request.params.id));
});

router.post("/team-members", (request, response) => {
  const member = validateTeamMember(request.body);
  if (findTeamMemberByEmail.get(member.email)) {
    throw new ApiError(409, "A team member with that email already exists.");
  }
  const id = randomUUID();
  try {
    insertMember.run(id, member.name, member.email);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw new ApiError(409, "A team member with that email already exists.");
    }
    throw error;
  }
  response.status(201).json(findTeamMember.get(id));
});

router.put("/team-members/:id", (request, response) => {
  requireTeamMember(request.params.id);
  const member = validateTeamMember(request.body);
  const duplicate = findTeamMemberByEmail.get(member.email);
  if (duplicate && duplicate.id !== request.params.id) {
    throw new ApiError(409, "A team member with that email already exists.");
  }
  updateMember.run(member.name, member.email, request.params.id);
  response.json(findTeamMember.get(request.params.id));
});

router.delete("/team-members/:id", (request, response) => {
  requireTeamMember(request.params.id);
  if (countMemberEvents.get(request.params.id).count > 0) {
    throw new ApiError(409, "Remove this member from their events before deleting them.");
  }
  removeMember.run(request.params.id);
  response.status(204).end();
});

export default router;

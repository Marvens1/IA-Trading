import { AGENT_TEAM, PROJECT_CHIEF } from "./agents.js";
import {
  generateAgentChatReply,
  generateAgentEventDecision,
  generateAgentEventReply,
} from "./copilot.js";
import { visitBanjPage } from "./banjBrowser.js";
import { appendTeamMessage, getDirectConversationContext } from "./teamChat.js";

const ALL_AGENTS = [...AGENT_TEAM, PROJECT_CHIEF];
const MAX_PRIVATE_MESSAGES_PER_CONVERSATION = 12;
const MAX_PRIVATE_MESSAGE_DEPTH = 2;

export async function respondToUserChatMessage(message) {
  const recipients = message.recipientId === "everyone"
    ? ALL_AGENTS
    : [agentById(message.recipientId)];
  const conversation = {
    remainingPrivateMessages: MAX_PRIVATE_MESSAGES_PER_CONVERSATION,
    remainingBanjVisits: 8,
    banjPages: new Map(),
  };
  conversation.browseBanjLink = createBanjLinkVisitor(conversation);
  await Promise.all(recipients.map((agent) => respondToAgentMessage({
    agent,
    message,
    senderId: "user",
    depth: 0,
    conversation,
    replyRecipientId: message.recipientId === "everyone" ? "everyone" : "user",
    replyMessageType: "reply",
    allowCalendarTools: message.recipientId === agent.id
      || (message.recipientId === "everyone" && agent.id === PROJECT_CHIEF.id),
  })));
}

function agentById(agentId) {
  const agent = ALL_AGENTS.find((candidate) => candidate.id === agentId);
  if (!agent) throw new TypeError(`Unknown agent: ${agentId}`);
  return agent;
}

function createBanjLinkVisitor(conversation) {
  return async (url) => {
    const requestUrl = new URL(url, "https://banj.ht/");
    if (requestUrl.protocol !== "https:" || requestUrl.hostname !== "banj.ht" || requestUrl.port) {
      throw new Error("Les agents ne peuvent visiter que des liens HTTPS internes à banj.ht.");
    }
    const key = requestUrl.href;
    const existing = conversation.banjPages.get(key);
    if (existing) return existing;
    if (conversation.remainingBanjVisits <= 0) {
      throw new Error("Le quota de huit pages BANJ pour cette conversation est atteint.");
    }
    conversation.remainingBanjVisits -= 1;
    const visit = visitBanjPage(key);
    conversation.banjPages.set(key, visit);
    try {
      return await visit;
    } catch (error) {
      conversation.banjPages.delete(key);
      throw error;
    }
  };
}

async function respondToAgentMessage({
  agent,
  message,
  senderId,
  depth,
  conversation,
  replyRecipientId,
  replyMessageType,
  allowCalendarTools,
}) {
  const outgoingMessages = [];
  const canSendPrivateMessages = depth < MAX_PRIVATE_MESSAGE_DEPTH
    && conversation.remainingPrivateMessages > 0;
  const sendAgentMessage = canSendPrivateMessages
    ? ({ senderId: requestedSenderId, recipientId, content }) => {
      if (requestedSenderId !== agent.id) throw new TypeError("An agent can only send messages as itself.");
      if (typeof content !== "string" || !content.trim() || content.length > 2_000) {
        throw new TypeError("Private messages must contain 1–2,000 characters.");
      }
      const recipients = recipientId === "all_agents"
        ? ALL_AGENTS.filter((candidate) => candidate.id !== agent.id)
        : [agentById(recipientId)];
      const created = [];
      for (const recipient of recipients) {
        if (recipient.id === agent.id) continue;
        if (conversation.remainingPrivateMessages <= 0) break;
        conversation.remainingPrivateMessages -= 1;
        const privateMessage = appendTeamMessage({
          senderId: agent.id,
          recipientId: recipient.id,
          messageType: "agent_message",
          content,
          replyToMessageId: message.id,
        });
        outgoingMessages.push(privateMessage);
        created.push({ recipientId: recipient.id, messageId: privateMessage.id });
      }
      return created.length
        ? { sent: created }
        : { sent: [], notice: "La limite d’échanges privés de cette conversation est atteinte." };
    }
    : undefined;
  try {
    const reply = await generateAgentChatReply({
      agentId: agent.id,
      senderId,
      teamBroadcast: message.recipientId === "everyone",
      message: message.content,
      directConversation: senderId === "user" && message.recipientId === agent.id
        ? getDirectConversationContext(agent.id, message.sequence)
        : undefined,
      allowCalendarTools,
      sendAgentMessage,
      browseBanjLink: conversation.browseBanjLink,
    });
    appendTeamMessage({
      senderId: agent.id,
      recipientId: replyRecipientId,
      messageType: replyMessageType,
      content: reply,
      replyToMessageId: message.id,
    });
  } catch (error) {
    console.error(`Could not generate ${agent.name}'s team-chat reply:`, error);
    appendTeamMessage({
      senderId: agent.id,
      recipientId: replyRecipientId,
      messageType: "error",
      content: `Je n’ai pas pu répondre à ce message : ${error.message || "erreur Copilot"}`,
      replyToMessageId: message.id,
    });
  }

  await Promise.all(outgoingMessages.map((privateMessage) => respondToAgentMessage({
    agent: agentById(privateMessage.recipientId),
    message: privateMessage,
    senderId: privateMessage.senderId,
    depth: depth + 1,
    conversation,
    replyRecipientId: privateMessage.senderId,
    replyMessageType: "agent_reply",
    allowCalendarTools: privateMessage.senderId === PROJECT_CHIEF.id,
  })));
}

export async function announceAgentEvent({
  agentId,
  eventId,
  eventTitle,
  position,
  context,
}) {
  const agent = agentById(agentId);
  appendTeamMessage({
    senderId: "system",
    recipientId: "everyone",
    messageType: "event",
    content: `${agent.name} est mobilisé·e : ${context}`,
    eventId,
    eventTitle,
    position,
  });
  try {
    const reply = await generateAgentEventReply({ agentId, eventTitle, context });
    appendTeamMessage({
      senderId: agentId,
      recipientId: "everyone",
      messageType: "reply",
      content: reply,
      eventId,
      eventTitle,
      position,
    });
  } catch (error) {
    console.error(`Could not generate ${agent.name}'s team-chat event reply:`, error);
    appendTeamMessage({
      senderId: agentId,
      recipientId: "everyone",
      messageType: "error",
      content: `Je n’ai pas pu préparer ma réponse au chat avant cet événement : ${error.message || "erreur Copilot"}`,
      eventId,
      eventTitle,
      position,
    });
  }
}

export async function recordAgentEventDecision({
  agentId,
  eventId,
  eventTitle,
  position,
  context,
  result,
}) {
  const agent = agentById(agentId);
  try {
    const decision = await generateAgentEventDecision({ agentId, eventTitle, context, result });
    appendTeamMessage({
      senderId: agentId,
      recipientId: "everyone",
      messageType: "decision",
      content: decision,
      eventId,
      eventTitle,
      position,
    });
  } catch (error) {
    console.error(`Could not generate ${agent.name}'s team-chat event decision:`, error);
    appendTeamMessage({
      senderId: agentId,
      recipientId: "everyone",
      messageType: "error",
      content: `L’événement est terminé, mais je n’ai pas pu rédiger ma décision dans le chat : ${error.message || "erreur Copilot"}`,
      eventId,
      eventTitle,
      position,
    });
  }
}

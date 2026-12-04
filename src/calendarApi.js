async function request(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch (error) {
    throw new Error("Impossible de joindre l’API du calendrier. Vérifiez que le serveur Node est démarré.", { cause: error });
  }

  const payload = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    throw new Error(payload?.error || `Calendar API request failed (${response.status}).`);
  }
  return payload;
}

const jsonOptions = (method, body) => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const getEvents = () => request("/api/events");
export const getCalendars = () => request("/api/calendars");
export const getTeamMembers = () => request("/api/team-members");
export const getTimeline = () => request("/api/timeline");
export const updateTimeline = (timeline) => request("/api/timeline", jsonOptions("POST", timeline));
export const getChatAgents = () => request("/api/team-chat/agents");
export const getTradingStatus = () => request("/api/trading");
export const getTradingMarket = (asset) => request(`/api/trading/market?asset=${encodeURIComponent(asset)}`);
export const submitPaperOrder = (order) => request("/api/trading/orders", jsonOptions("POST", order));
export const getTradingMessages = (after = 0) => request(`/api/trading/messages?after=${after}&limit=500`);
export const getTeamChatMessages = (after = 0, conversation) => request(`/api/team-chat?after=${after}&limit=500${conversation ? `&conversation=${encodeURIComponent(conversation)}` : ""}`);
export const sendTeamChatMessage = (message) => request("/api/team-chat", jsonOptions("POST", message));
export const createEvent = (event) => request("/api/events", jsonOptions("POST", event));
export const updateEvent = (event) => request(`/api/events/${encodeURIComponent(event.id)}`, jsonOptions("PUT", event));
export const deleteEvent = (id) => request(`/api/events/${encodeURIComponent(id)}`, { method: "DELETE" });
export const createTeamMember = (member) => request("/api/team-members", jsonOptions("POST", member));

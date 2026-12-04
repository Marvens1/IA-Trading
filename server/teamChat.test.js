import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "calendar-team-chat-"));
process.env.SQLITE_DB_PATH = join(directory, "test.sqlite");
const { db } = await import("./database.js");
const { appendTeamMessage, getDirectConversationContext, getTeamMessages } = await import("./teamChat.js");

after(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

test("direct conversations and general chat remain separate and paginate independently", () => {
  const post = (senderId, recipientId, content, messageType = "message") =>
    appendTeamMessage({ senderId, recipientId, content, messageType });
  const general = post("user", "everyone", "bonjour");
  const mara = post("user", "mara", "question privée");
  const unrelated = post("user", "pip", "question pip");
  const team = post("mara", "everyone", "réponse générale", "reply");
  const direct = post("mara", "user", "réponse privée", "reply");
  const privateAgent = post("chief", "mara", "ordre entre agents", "agent_message");
  const directError = post("mara", "user", "erreur privée", "error");
  const next = post("user", "mara", "suivi");

  assert.deepEqual(getTeamMessages({ conversation: "everyone" }).map((m) => m.id), [general.id, team.id, privateAgent.id]);
  assert.deepEqual(getTeamMessages({ conversation: "mara" }).map((m) => m.id), [mara.id, direct.id, directError.id, next.id]);
  assert.deepEqual(getTeamMessages({ conversation: "pip" }).map((m) => m.id), [unrelated.id]);
  assert.deepEqual(getTeamMessages({ conversation: "mara", after: mara.sequence }).map((m) => m.id), [direct.id, directError.id, next.id]);
  assert.deepEqual(getTeamMessages({ conversation: "mara", limit: 2 }).map((m) => m.id), [directError.id, next.id]);
  assert.deepEqual(getDirectConversationContext("mara", next.sequence), [
    { sender: "utilisateur", content: "question privée" },
    { sender: "agent", content: "réponse privée" },
  ]);
  assert.equal(getTeamMessages().length, 8);
  assert.throws(() => getTeamMessages({ conversation: "unknown" }), /Unknown/);
});

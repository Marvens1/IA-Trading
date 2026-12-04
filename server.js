import express from "express";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { productionAccess } from "./server/access.js";
import { db } from "./server/database.js";
import calendarApi, { ApiError } from "./server/routes.js";
import {
  AGENT_TEAM,
  WEEKDAYS,
  createCopilotFile,
  generateTeamPoems,
  promptCopilot,
  stopCopilot,
} from "./server/copilot.js";
import {
  getTimelineState,
  startAutomatedTimeline,
  stopAutomatedTimeline,
  updateTimeline,
} from "./server/automatedTimeline.js";
import {
  hasStudyTasksAt,
  initializeBanjStudy,
  isWebsiteStudyActive,
  stopWebsiteStudyBrowser,
} from "./server/websiteStudy.js";
import { hasActiveTradingRuns } from "./server/trading.js";

const production = process.env.NODE_ENV === "production";
const HOST = process.env.HOST || (production ? "0.0.0.0" : "127.0.0.1");
const PORT = Number(process.env.PORT || process.env.COPILOT_SERVER_PORT || 3001);
const MAX_PROMPT_LENGTH = 8_000;
let activeCopilotRequests = 0;
let shuttingDown = false;

const app = express();
app.disable("x-powered-by");
if (production) {
  app.use(productionAccess({
    username: process.env.APP_USERNAME,
    password: process.env.APP_PASSWORD,
    publicOrigin: process.env.APP_PUBLIC_ORIGIN,
  }));
}
app.use(express.json({ limit: "16kb", strict: true }));

await initializeBanjStudy();

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

app.get("/api/timeline", (_request, response) => {
  response.json(getTimelineState());
});

app.post("/api/timeline", (request, response, next) => {
  const body = request.body ?? {};
  const position = body.position;
  if (position !== undefined && (!position || typeof position !== "object"
      || !Number.isSafeInteger(position.workYear) || position.workYear < 1
      || !Number.isInteger(position.month) || position.month < 1 || position.month > 12
      || !Number.isInteger(position.day) || position.day < 1 || position.day > 30)) {
    next(new ApiError(400, "position must contain a valid WorkYear, Month, and Day."));
    return;
  }
  if (body.minute !== undefined && (!Number.isInteger(body.minute) || body.minute < 540 || body.minute > 1020)) {
    next(new ApiError(400, "minute must be between 540 (09:00) and 1020 (17:00)."));
    return;
  }
  if (body.playing !== undefined && typeof body.playing !== "boolean") {
    next(new ApiError(400, "playing must be a boolean."));
    return;
  }
  if (isWebsiteStudyActive() && (body.position !== undefined || body.minute !== undefined)) {
    next(new ApiError(409, "Manual seeking is disabled while the BANJ study is in progress."));
    return;
  }
  if (hasActiveTradingRuns() && (body.position !== undefined || body.minute !== undefined)) {
    next(new ApiError(409, "La timeline est en attente de la fin de l’analyse de trading simulé."));
    return;
  }
  const currentTimeline = getTimelineState();
  const changesTimeline = body.position !== undefined || body.minute !== undefined
    || body.playing === false;
  if (changesTimeline && hasStudyTasksAt(currentTimeline.position, currentTimeline.minute)) {
    next(new ApiError(409, "The timeline is held until the current BANJ study tasks finish."));
    return;
  }
  try {
    response.json(updateTimeline(body));
  } catch (error) {
    next(error);
  }
});

app.use("/api", calendarApi);

app.get("/api/copilot/agents", (_request, response) => {
  response.json({ agents: AGENT_TEAM, weekdays: WEEKDAYS });
});

function forwardCopilotError(error, next) {
  if (error.message?.includes("No GitHub OAuth token or Copilot HMAC key provided")) {
    next(new ApiError(401, "Copilot CLI is not authenticated. Run `npx copilot login` and try again."));
    return;
  }
  next(error);
}

app.post("/api/copilot/actions/create-file", async (request, response, next) => {
  if (activeCopilotRequests >= 2) {
    next(new ApiError(429, "Copilot is already handling two prompts."));
    return;
  }
  activeCopilotRequests += 1;
  try {
    const body = request.body ?? {};
    if (typeof body.prompt !== "string" || !body.prompt.trim()) {
      throw new ApiError(400, "prompt must be a non-empty string.");
    }
    if (body.prompt.length > 8_000) {
      throw new ApiError(400, "prompt must be 8000 characters or fewer.");
    }
    const result = await createCopilotFile(body);
    response.status(201).json(result);
  } catch (error) {
    forwardCopilotError(error, next);
  } finally {
    activeCopilotRequests -= 1;
  }
});

app.post("/api/copilot/agents/poems", async (request, response, next) => {
  if (activeCopilotRequests >= 2) {
    next(new ApiError(429, "Copilot is already handling two prompts."));
    return;
  }
  const { days, theme = "", language = "en" } = request.body ?? {};
  if (!Array.isArray(days) || days.length !== AGENT_TEAM.length
      || days.some((day) => !WEEKDAYS.includes(day))) {
    next(new ApiError(400, `days must contain exactly ${AGENT_TEAM.length} valid weekdays, one for each agent.`));
    return;
  }
  if (typeof theme !== "string" || theme.length > 500) {
    next(new ApiError(400, "theme must be a string of 500 characters or fewer."));
    return;
  }
  if (language !== "en" && language !== "fr") {
    next(new ApiError(400, "language must be en or fr."));
    return;
  }

  activeCopilotRequests += 1;
  try {
    const results = await generateTeamPoems({ days, theme, language });
    const successCount = results.filter((result) => result.poem).length;
    response.status(successCount === 0 ? 502 : successCount === results.length ? 200 : 207).json({
      results,
      error: successCount === 0 ? "None of the agents could generate a poem." : undefined,
    });
  } catch (error) {
    forwardCopilotError(error, next);
  } finally {
    activeCopilotRequests -= 1;
  }
});

app.post("/api/copilot", async (request, response, next) => {
  const { prompt } = request.body ?? {};
  if (typeof prompt !== "string" || !prompt.trim()) {
    next(new ApiError(400, "prompt must be a non-empty string."));
    return;
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    next(new ApiError(400, `prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`));
    return;
  }
  if (activeCopilotRequests >= 2) {
    next(new ApiError(429, "Copilot is already handling two prompts."));
    return;
  }

  activeCopilotRequests += 1;
  try {
    const answer = await promptCopilot(prompt);
    response.json({ answer });
  } catch (error) {
    forwardCopilotError(error, next);
  } finally {
    activeCopilotRequests -= 1;
  }
});

if (production) {
  const dist = join(dirname(fileURLToPath(import.meta.url)), "dist");
  app.use(express.static(dist, { index: false }));
  app.get(/^(?!\/api(?:\/|$)).*/, (_request, response) => {
    response.sendFile(join(dist, "index.html"));
  });
}

app.use((error, request, response, _next) => {
  if (error instanceof ApiError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
    response.status(error.type === "entity.too.large" ? 413 : 400).json({ error: error.message });
    return;
  }
  console.error("API request failed:", error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
    ? error.status
    : request.path.startsWith("/api/copilot") ? 502 : 500;
  response.status(status).json({ error: status < 500 ? error.message : "The request could not be completed." });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`Calendar and Copilot API listening at http://${HOST}:${PORT}`);
  startAutomatedTimeline();
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const timelineShutdown = stopAutomatedTimeline();
  server.close(async (error) => {
    try {
      if (error) throw error;
      await timelineShutdown;
      await stopWebsiteStudyBrowser();
      await stopCopilot();
      db.close();
      process.exitCode = 0;
    } catch (shutdownError) {
      console.error("Server shutdown failed:", shutdownError);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

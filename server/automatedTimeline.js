import { mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./database.js";
import { AGENT_TEAM, generateAgentPoem } from "./copilot.js";
import { announceAgentEvent, recordAgentEventDecision } from "./agentEventChat.js";
import { isWebsiteStudyActive, processTasksForTimeline } from "./websiteStudy.js";
import { hasActiveTradingRuns, initializeTrading, scheduleCrossedTradingRuns, stopTrading } from "./trading.js";

const TICK_INTERVAL_MS = 15_000;
const MINUTES_PER_TICK = 5;
const POEM_AUTOMATION_ENABLED = process.env.ENABLE_POEM_AUTOMATION === "true";
const DAY_START = 9 * 60;
const DAY_END = 17 * 60;
const DAYS_PER_MONTH = 30;
const MONTHS_PER_YEAR = 12;
const EVENT_TIMES = ["09:30", "11:00", "12:30", "14:00", "15:30"];
const COLORS = ["#4285f4", "#0f9d58", "#039be5", "#7986cb", "#e67c73"];
const FRENCH_WEEKDAYS = {
  Monday: "lundi",
  Tuesday: "mardi",
  Wednesday: "mercredi",
  Thursday: "jeudi",
  Friday: "vendredi",
  Saturday: "samedi",
  Sunday: "dimanche",
};
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS_DIRECTORY = resolve(PROJECT_ROOT, "workspace/copilot/reports");
const getStateRow = db.prepare("SELECT * FROM timeline_state WHERE id = 1");
const updateState = db.prepare(`
  UPDATE timeline_state SET work_year = @workYear, month = @month, day = @day,
    minute = @minute, playing = @playing, updated_at = CURRENT_TIMESTAMP
  WHERE id = 1
`);
const insertAgentEvent = db.prepare(`
  INSERT OR IGNORE INTO agent_timeline_events
    (id, agent_id, work_year, month, day, start_time, end_time)
  VALUES (@id, @agentId, @workYear, @month, @day, @start, @end)
`);
const getAgentEvent = db.prepare("SELECT * FROM agent_timeline_events WHERE id = ?");
const listEventsForDay = db.prepare(`
  SELECT * FROM agent_timeline_events
  WHERE work_year = ? AND month = ? AND day = ? AND start_time > ? AND start_time <= ?
  ORDER BY start_time
`);
const claimAgentEvent = db.prepare(`
  UPDATE agent_timeline_events SET status = 'generating', error = NULL, updated_at = CURRENT_TIMESTAMP
  WHERE id = ? AND status = 'scheduled'
`);
const completeAgentEvent = db.prepare(`
  UPDATE agent_timeline_events SET status = 'completed', file_path = ?, error = NULL, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const failAgentEvent = db.prepare(`
  UPDATE agent_timeline_events SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const listDueEvents = db.prepare(`
  SELECT id FROM agent_timeline_events
  WHERE work_year = ? AND month = ? AND day = ? AND status = 'scheduled' AND start_time <= ?
  ORDER BY start_time
`);

function pad(value) {
  return String(value).padStart(2, "0");
}

export function formatTimelineMinute(minute) {
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
}

export function timelineDayIndex(position) {
  return ((position.workYear - 1) * MONTHS_PER_YEAR + position.month - 1) * DAYS_PER_MONTH + position.day - 1;
}

export function weekdayForPosition(position) {
  return ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][timelineDayIndex(position) % 7];
}

export function nextTimelineDay(position) {
  let { workYear, month, day } = position;
  day += 1;
  if (day > DAYS_PER_MONTH) {
    day = 1;
    month += 1;
    if (month > MONTHS_PER_YEAR) {
      month = 1;
      workYear += 1;
    }
  }
  return { workYear, month, day };
}

export function getTimelineState() {
  const row = getStateRow.get();
  return {
    position: { workYear: row.work_year, month: row.month, day: row.day },
    minute: row.minute,
    time: formatTimelineMinute(row.minute),
    playing: Boolean(row.playing),
    tradingInProgress: hasActiveTradingRuns(),
    tickIntervalSeconds: TICK_INTERVAL_MS / 1000,
    minutesPerTick: MINUTES_PER_TICK,
  };
}

export function listAgentTimelineEvents() {
  return db.prepare(`
    SELECT agent_timeline_events.*, agent_timeline_events.agent_id
    FROM agent_timeline_events
    ORDER BY work_year, month, day, start_time
  `).all().map((row) => {
    const agent = AGENT_TEAM.find((candidate) => candidate.id === row.agent_id);
    const weekday = FRENCH_WEEKDAYS[weekdayForPosition({ workYear: row.work_year, month: row.month, day: row.day })];
    return {
      id: row.id,
      title: `${agent.name} — écrit un poème`,
      workYear: row.work_year,
      month: row.month,
      day: row.day,
      start: row.start_time,
      end: row.end_time,
      calendar: "work",
      color: COLORS[AGENT_TEAM.indexOf(agent)],
      description: `Agent : ${agent.name} (${agent.role})\nHumeur : ${agent.demeanor}\nIntention : écrire un poème original sur ${weekday}, dans sa voix propre.`,
      invitees: [],
      automated: true,
      agentId: agent.id,
      status: row.status,
      filePath: row.file_path,
    };
  });
}

function ensureEventsForDay(position) {
  const weekday = weekdayForPosition(position);
  const insertAll = db.transaction(() => AGENT_TEAM.forEach((agent, index) => {
    const [hours, minutes] = EVENT_TIMES[index].split(":").map(Number);
    const endMinute = hours * 60 + minutes + 30;
    insertAgentEvent.run({
      id: `agent-${position.workYear}-${position.month}-${position.day}-${agent.id}`,
      agentId: agent.id,
      ...position,
      start: EVENT_TIMES[index],
      end: formatTimelineMinute(endMinute),
    });
  }));
  insertAll();
  return weekday;
}

async function writePoemReport(event, agent, poem) {
  await mkdir(REPORTS_DIRECTORY, { recursive: true });
  const expectedRoot = resolve(PROJECT_ROOT, "workspace/copilot/reports");
  const actualRoot = await realpath(REPORTS_DIRECTORY);
  if (actualRoot !== expectedRoot) {
    throw new Error("The configured poem-report directory is not a safe workspace directory.");
  }
  const filename = `${event.id}.md`;
  const filePath = join(actualRoot, filename);
  const weekday = FRENCH_WEEKDAYS[weekdayForPosition({ workYear: event.work_year, month: event.month, day: event.day })];
  const content = [
    `# Poème de ${agent.name} — ${weekday}`,
    "",
    `- **Producteur :** ${agent.name} (${agent.role})`,
    `- **Date virtuelle :** WorkYear ${event.work_year} · Month ${event.month} · Day ${event.day}`,
    `- **Événement atteint :** ${event.start_time}`,
    `- **Humeur :** ${agent.demeanor}`,
    `- **Intention :** écrire un poème original sur ${weekday}, fidèle à la personnalité de ${agent.name}.`,
    `- **Pourquoi :** ${agent.behavior}`,
    "",
    "## Poème",
    "",
    poem.trim(),
    "",
  ].join("\n");
  let file;
  try {
    file = await open(filePath, "wx", 0o600);
    await file.writeFile(content, "utf8");
  } catch (error) {
    if (error.code === "EEXIST") {
      const existing = await readFile(filePath, "utf8");
      if (existing === content) return `workspace/copilot/reports/${filename}`;
    }
    if (file) {
      await file.close();
      file = undefined;
      await unlink(filePath).catch((cleanupError) => {
        console.error("Could not remove an incomplete poem report.", cleanupError);
      });
    }
    throw error;
  } finally {
    await file?.close();
  }
  return `workspace/copilot/reports/${filename}`;
}

async function producePoem(eventId) {
  const event = getAgentEvent.get(eventId);
  if (!event) throw new Error(`Unknown agent timeline event: ${eventId}`);
  const agent = AGENT_TEAM.find((candidate) => candidate.id === event.agent_id);
  if (!agent) throw new Error(`Unknown writing agent: ${event.agent_id}`);
  if (claimAgentEvent.run(eventId).changes === 0) return;

  try {
    const position = { workYear: event.work_year, month: event.month, day: event.day };
    const eventPosition = { ...position, minute: Number(event.start_time.slice(0, 2)) * 60 + Number(event.start_time.slice(3, 5)) };
    const weekday = FRENCH_WEEKDAYS[weekdayForPosition(position)];
    const eventTitle = `${agent.name} — écrit un poème pour ${weekday}`;
    const context = `Écrire un poème original en français sur ${weekday}, en respectant le tempérament et les consignes persistantes de l’agent.`;
    await announceAgentEvent({
      agentId: agent.id,
      eventId: event.id,
      eventTitle,
      position: eventPosition,
      context,
    });
    const poem = await generateAgentPoem(agent.id, weekdayForPosition(position), "fr");
    const filePath = await writePoemReport(event, agent, poem);
    completeAgentEvent.run(filePath, eventId);
    await recordAgentEventDecision({
      agentId: agent.id,
      eventId: event.id,
      eventTitle,
      position: eventPosition,
      context,
      result: `Poème produit et enregistré dans ${filePath} :\n${poem}`,
    });
    console.log(`Agent ${agent.name} wrote ${filePath}`);
  } catch (error) {
    const message = error.message || "Poem generation failed.";
    failAgentEvent.run(message.slice(0, 1000), eventId);
    console.error(`Automated poem generation failed for ${agent.name}:`, error);
    const position = { workYear: event.work_year, month: event.month, day: event.day, minute: Number(event.start_time.slice(0, 2)) * 60 + Number(event.start_time.slice(3, 5)) };
    await recordAgentEventDecision({
      agentId: agent.id,
      eventId: event.id,
      eventTitle: `${agent.name} — écrit un poème`,
      position,
      context: "Écrire un poème français à partir des consignes de l’équipe.",
      result: `L’événement a échoué : ${message}`,
    });
  }
}

function dispatchCrossedEvents(previous, next) {
  scheduleCrossedTradingRuns(previous, next);
  if (!POEM_AUTOMATION_ENABLED) return;
  if (previous.workYear !== next.workYear || previous.month !== next.month || previous.day !== next.day) return;
  const events = listEventsForDay.all(
    previous.workYear,
    previous.month,
    previous.day,
    formatTimelineMinute(previous.minute),
    formatTimelineMinute(next.minute),
  );
  for (const event of events) enqueuePoem(event.id);
}

function advanceOneTick() {
  const current = getStateRow.get();
  if (!current.playing || hasActiveTradingRuns()) return;

  const position = { workYear: current.work_year, month: current.month, day: current.day };
  if (processTasksForTimeline(position, current.minute)) return;
  const previous = { ...position, minute: current.minute };
  let nextPosition = position;
  let nextMinute = current.minute + MINUTES_PER_TICK;
  if (nextMinute > DAY_END) {
    nextPosition = nextTimelineDay(position);
    nextMinute = DAY_START;
    if (POEM_AUTOMATION_ENABLED && !isWebsiteStudyActive()) ensureEventsForDay(nextTimelineDay(nextPosition));
  }
  if (POEM_AUTOMATION_ENABLED && !isWebsiteStudyActive()) ensureEventsForDay(nextPosition);
  updateState.run({
    workYear: nextPosition.workYear,
    month: nextPosition.month,
    day: nextPosition.day,
    minute: nextMinute,
    playing: current.playing,
  });
  dispatchCrossedEvents(previous, { ...nextPosition, minute: nextMinute });
}

export function updateTimeline(input) {
  const current = getStateRow.get();
  const previous = { workYear: current.work_year, month: current.month, day: current.day, minute: current.minute };
  const position = input.position ?? { workYear: current.work_year, month: current.month, day: current.day };
  const minute = input.minute ?? current.minute;
  const playing = input.playing ?? Boolean(current.playing);
  const updated = {
    workYear: position.workYear,
    month: position.month,
    day: position.day,
    minute,
    playing: Number(playing),
  };
  if (playing && POEM_AUTOMATION_ENABLED) {
    ensureEventsForDay(position);
    ensureEventsForDay(nextTimelineDay(position));
  }
  updateState.run(updated);
  dispatchCrossedEvents(previous, { ...position, minute });
  return getTimelineState();
}

export function listPoemReports() {
  return db.prepare(`
    SELECT id, agent_id AS agentId, work_year AS workYear, month, day,
      start_time AS reachedAt, status, file_path AS filePath, error, created_at AS createdAt
    FROM agent_timeline_events
    ORDER BY work_year DESC, month DESC, day DESC, start_time DESC
  `).all();
}

let timer;
let generationQueue = Promise.resolve();

function enqueuePoem(eventId) {
  generationQueue = generationQueue.then(() => producePoem(eventId), () => producePoem(eventId));
}

export function startAutomatedTimeline() {
  if (timer) return;
  initializeTrading();
  db.prepare("UPDATE agent_timeline_events SET status = 'scheduled', updated_at = CURRENT_TIMESTAMP WHERE status = 'generating'").run();
  const state = getTimelineState();
  if (POEM_AUTOMATION_ENABLED && state.playing && !isWebsiteStudyActive()) {
    ensureEventsForDay(state.position);
    ensureEventsForDay(nextTimelineDay(state.position));
  }
  if (POEM_AUTOMATION_ENABLED) {
    listDueEvents.all(
      state.position.workYear,
      state.position.month,
      state.position.day,
      formatTimelineMinute(state.minute),
    ).forEach(({ id }) => enqueuePoem(id));
  }
  timer = setInterval(() => {
    try {
      advanceOneTick();
    } catch (error) {
      console.error("Automated timeline tick failed:", error);
    }
  }, TICK_INTERVAL_MS);
  console.log(`Automated timeline started: +${MINUTES_PER_TICK} virtual minutes every ${TICK_INTERVAL_MS / 1000} seconds.`);
}

export async function stopAutomatedTimeline() {
  if (timer) {
    clearInterval(timer);
    timer = undefined;
  }
  await Promise.all([generationQueue, stopTrading()]);
}

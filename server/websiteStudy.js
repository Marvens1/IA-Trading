import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./database.js";
import { AGENT_TEAM, PROJECT_CHIEF, generateWebsitePageReport } from "./copilot.js";
import { announceAgentEvent, recordAgentEventDecision } from "./agentEventChat.js";
import { closeBanjBrowser, visitBanjPage } from "./banjBrowser.js";

const PROJECT_ID = "banj-website-study-1";
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STUDY_DIRECTORY = resolve(PROJECT_ROOT, "workspace/copilot/website-study");
const REPORT_DIRECTORY = resolve(STUDY_DIRECTORY, "reports");
const SITE_ORIGIN = "https://banj.ht";

const PAGES = [
  { path: "/", title: "Accueil" },
  { path: "/become-member/benefits", title: "Devenir membre — Les Avantages" },
  { path: "/become-member/life-at-banj", title: "Devenir membre — La vie à Banj" },
  { path: "/become-member/life-at-banj#testimonials", title: "Devenir membre — Témoignages" },
  { path: "/become-member/apply", title: "Devenir membre — Je deviens membre" },
  { path: "/workspaces/spaces", title: "Espaces de Travail — Espaces" },
  { path: "/workspaces/spaces#3d-visualization", title: "Espaces de Travail — Visualisation 3D" },
  { path: "/workspaces/host-events", title: "Espaces de Travail — Organiser un événement" },
  { path: "/workspaces/booking", title: "Espaces de Travail — Réservation" },
  { path: "/banj-labs/about", title: "Banj Labs — À propos" },
  { path: "/banj-labs/methodology", title: "Banj Labs — Méthodologie" },
  { path: "/banj-labs/mentors", title: "Banj Labs — Mentors" },
  { path: "/banj-labs/incubation-and-acceleration", title: "Banj Labs — Incubation et accélération" },
  { path: "/banj-labs/programs", title: "Banj Labs — Programmes" },
  { path: "/banj-labs/startups", title: "Banj Labs — Startups" },
  { path: "/become-member/life-at-banj#faq", title: "Devenir membre — FAQ" },
];

const PLAN_CONTENT = `# Étude du site BANJ — plan et répartition

## Mission

Étudier les pages publiques accessibles depuis la navigation principale de [banj.ht](https://banj.ht/). Pour chaque page ou section liée depuis les sous-menus, examiner le contenu visible, son organisation, sa hiérarchie et ses appels à l’action. Les rapports décrivent les éléments observés et signalent explicitement toute page inaccessible; ne pas déduire de contenu non consulté.

## Exploration initiale — 09:00

Le chef de projet ouvre le site, relève les entrées de navigation et consigne cet inventaire avant le lancement des analyses individuelles.

La navigation principale observée comprend **Accueil**, **Devenir membre**, **Espaces de Travail** et **Banj Labs**. La page d’accueil présente des sections consacrées à la communauté, aux espaces de travail, à Banj Labs, à l’impact, aux opportunités et aux articles récents.

### Pages et sections à analyser

${PAGES.map((page, index) => `${index + 1}. [${page.title}](${new URL(page.path, SITE_ORIGIN).href})`).join("\n")}

Les liens « Témoignages » et « Visualisation 3D » pointent vers des sections de pages existantes; leurs rapports doivent se concentrer sur la section cible tout en indiquant son contexte dans la page.

## Tâches d’équipe

À partir de 09:05, attribuer une page ou section distincte à chacun des cinq agents par minute, jusqu’à épuisement de la liste. Un créneau ne se termine que lorsque tous ses rapports sont enregistrés ou que les échecs sont documentés. Les agents travaillent uniquement sur le texte public fourni par le serveur pour le domaine autorisé. Ils ne soumettent aucun formulaire et ne créent aucun compte.

Chaque rapport individuel est enregistré dans \`reports/\` et doit préciser la page, l’agent, l’intention de la page, la structure observée, les contenus et appels à l’action, ainsi que les limites ou éléments non vérifiables.
`;

const createProject = db.prepare(`
  INSERT OR IGNORE INTO website_study_projects (id, title, status, plan_path)
  VALUES (?, ?, 'planned', ?)
`);
const createTask = db.prepare(`
  INSERT OR IGNORE INTO website_study_tasks
    (id, project_id, agent_id, page_path, page_title, scheduled_minute, status, report_path, completed_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE NULL END)
`);
const projectExists = db.prepare("SELECT id FROM website_study_projects WHERE id = ?");
const listDueTasks = db.prepare(`
  SELECT * FROM website_study_tasks
  WHERE project_id = ? AND scheduled_minute = ? AND status IN ('pending', 'in_progress')
  ORDER BY agent_id, page_path
`);
const startTask = db.prepare(`
  UPDATE website_study_tasks SET status = 'in_progress', started_at = COALESCE(started_at, CURRENT_TIMESTAMP), error = NULL
  WHERE id = ? AND status = 'pending'
`);
const finishTask = db.prepare(`
  UPDATE website_study_tasks SET status = 'completed', report_path = ?, error = NULL,
    completed_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const failTask = db.prepare(`
  UPDATE website_study_tasks SET status = 'failed', error = ?, completed_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const listTaskStates = db.prepare(`
  SELECT status, COUNT(*) AS count
  FROM website_study_tasks WHERE project_id = ? GROUP BY status
`);
const activeBatches = new Set();

async function safeWriteNewFile(directory, filename, content) {
  await mkdir(directory, { recursive: true });
  const actualDirectory = await realpath(directory);
  if (actualDirectory !== directory) throw new Error("The website-study output directory is not a safe workspace directory.");
  const file = await open(join(actualDirectory, filename), "wx", 0o600);
  try {
    await file.writeFile(content, "utf8");
  } catch (error) {
    await file.close();
    await unlink(join(actualDirectory, filename)).catch((cleanupError) => {
      console.error("Could not remove an incomplete website-study file.", cleanupError);
    });
    throw error;
  }
  await file.close();
}

export async function initializeBanjStudy() {
  const assignedTasks = PAGES.map((page, index) => ({
    page,
    agent: AGENT_TEAM[index % AGENT_TEAM.length],
    scheduledMinute: 545 + Math.floor(index / AGENT_TEAM.length),
  }));
  if (projectExists.get(PROJECT_ID)) {
    const existingPaths = new Set(db.prepare(`
      SELECT page_path FROM website_study_tasks WHERE project_id = ? AND scheduled_minute >= 545
    `).all(PROJECT_ID).map((row) => row.page_path));
    assignedTasks.forEach(({ page, agent, scheduledMinute }) => {
      if (!existingPaths.has(page.path)) {
        createTask.run(randomUUID(), PROJECT_ID, agent.id, page.path, page.title, scheduledMinute, "pending", null, "pending");
      }
    });
    db.prepare("UPDATE website_study_tasks SET status = 'pending', error = NULL WHERE project_id = ? AND status = 'in_progress'").run(PROJECT_ID);
    return;
  }
  const tasksMarkdown = assignedTasks.map(({ page, agent, scheduledMinute }) =>
    `- **${String(Math.floor(scheduledMinute / 60)).padStart(2, "0")}:${String(scheduledMinute % 60).padStart(2, "0")} · ${agent.name}:** ${page.title} — ${page.path}`,
  ).join("\n");
  const plan = `${PLAN_CONTENT}\n## Répartition initiale des tâches\n\n${tasksMarkdown}\n`;

  await mkdir(STUDY_DIRECTORY, { recursive: true });
  const actualDirectory = await realpath(STUDY_DIRECTORY);
  if (actualDirectory !== STUDY_DIRECTORY) throw new Error("The website-study directory is not a safe workspace directory.");
  try {
    await safeWriteNewFile(STUDY_DIRECTORY, "banj-website-study-plan.md", plan);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }

  const initialize = db.transaction(() => {
    createProject.run(PROJECT_ID, "Étude du site BANJ", "workspace/copilot/website-study/banj-website-study-plan.md");
    createTask.run(randomUUID(), PROJECT_ID, PROJECT_CHIEF.id, "/", "Exploration initiale et inventaire de navigation", 540,
      "completed", "workspace/copilot/website-study/banj-website-study-plan.md", "completed");
    assignedTasks.forEach(({ page, agent, scheduledMinute }) => {
      createTask.run(randomUUID(), PROJECT_ID, agent.id, page.path, page.title, scheduledMinute, "pending", null, "pending");
    });
    db.prepare("UPDATE website_study_tasks SET status = 'pending', error = NULL WHERE project_id = ? AND status = 'in_progress'").run(PROJECT_ID);
    db.prepare(`
      UPDATE timeline_state SET work_year = 1, month = 1, day = 1, minute = 545, playing = 1,
        updated_at = CURRENT_TIMESTAMP WHERE id = 1
    `).run();
  });
  initialize();
  if (!projectExists.get(PROJECT_ID)) throw new Error("BANJ study project could not be initialized.");
  console.log(`BANJ website study prepared: ${PAGES.length} page and section analyses assigned.`);
}

async function fetchPage(path) {
  if (!PAGES.some((page) => page.path === path)) {
    throw new Error("The requested page is not part of the approved BANJ study inventory.");
  }
  return visitBanjPage(path);
}

export async function stopWebsiteStudyBrowser() {
  await taskQueue;
  await closeBanjBrowser();
}

async function createPageReport(task, agent) {
  const page = await fetchPage(task.page_path);
  const report = await generateWebsitePageReport({
    agent,
    pageTitle: task.page_title,
    url: page.url,
    focus: task.page_path.includes("#")
      ? `Focus specifically on the linked section #${task.page_path.split("#")[1]}, and describe its context on the page.`
      : "Review the full page.",
    pageText: page.text,
  });
  const slug = task.page_path.split("#")[0].split("/").filter(Boolean).join("-") || "accueil";
  const anchor = task.page_path.includes("#") ? `-${task.page_path.split("#")[1]}` : "";
  const filename = `${agent.id}-${slug}${anchor}-${task.id.slice(0, 8)}.md`;
  const reportContent = [
    `<!-- website-study-task:${task.id} -->`,
    `# ${task.page_title}`,
    "",
    `- **Agent :** ${agent.name} — ${agent.role}`,
    `- **URL :** ${new URL(task.page_path, SITE_ORIGIN).href}`,
    `- **Créneau virtuel :** ${String(Math.floor(task.scheduled_minute / 60)).padStart(2, "0")}:${String(task.scheduled_minute % 60).padStart(2, "0")}`,
    `- **Intention :** analyser le contenu et l’organisation de « ${task.page_title} » pour l’étude du site BANJ.`,
    `- **Pourquoi :** documenter la structure, les messages et les appels à l’action afin de comprendre le parcours proposé aux visiteurs.`,
    "",
    report.trim(),
    "",
  ].join("\n");
  try {
    await safeWriteNewFile(REPORT_DIRECTORY, filename, reportContent);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const existing = await readFile(join(REPORT_DIRECTORY, filename), "utf8");
    if (!existing.includes(`<!-- website-study-task:${task.id} -->`)) throw error;
  }
  return `workspace/copilot/website-study/reports/${filename}`;
}

async function processStudyTask(task) {
  if (task.status === "pending") startTask.run(task.id);
  const agent = AGENT_TEAM.find((candidate) => candidate.id === task.agent_id);
  if (!agent) {
    failTask.run("Unknown writing agent.", task.id);
    return;
  }
  const position = {
    workYear: 1,
    month: 1,
    day: 1,
    minute: task.scheduled_minute,
  };
  const eventTitle = `${agent.name} — ${task.page_title}`;
  const context = `Analyser ${task.page_title} (${new URL(task.page_path, SITE_ORIGIN).href}), observer la structure et les appels à l’action, puis rédiger un rapport Markdown factuel.`;
  try {
    await announceAgentEvent({
      agentId: agent.id,
      eventId: task.id,
      eventTitle,
      position,
      context,
    });
    const reportPath = await createPageReport(task, agent);
    finishTask.run(reportPath, task.id);
    await recordAgentEventDecision({
      agentId: agent.id,
      eventId: task.id,
      eventTitle,
      position,
      context,
      result: `Rapport enregistré dans ${reportPath}.`,
    });
    console.log(`${agent.name} completed BANJ page review: ${reportPath}`);
  } catch (error) {
    const message = error.message || "Website page analysis failed.";
    failTask.run(message.slice(0, 1000), task.id);
    console.error(`BANJ website analysis failed for ${task.page_path}:`, error);
    await recordAgentEventDecision({
      agentId: agent.id,
      eventId: task.id,
      eventTitle,
      position,
      context,
      result: `L’analyse n’a pas pu être terminée : ${message}`,
    });
  }
}

let taskQueue = Promise.resolve();

export function processTasksForTimeline(position, minute) {
  const project = projectExists.get(PROJECT_ID);
  if (!project) return false;
  const scheduledMinute = position.workYear === 1 && position.month === 1 && position.day === 1
    ? minute
    : -1;
  const tasks = listDueTasks.all(PROJECT_ID, scheduledMinute);
  if (!tasks.length) return false;
  const batchKey = `${position.workYear}-${position.month}-${position.day}-${scheduledMinute}`;
  if (activeBatches.has(batchKey)) return true;
  activeBatches.add(batchKey);

  db.prepare("UPDATE website_study_projects SET status = 'in_progress' WHERE id = ? AND status = 'planned'").run(PROJECT_ID);
  tasks.filter((task) => task.status === "pending").forEach((task) => startTask.run(task.id));
  taskQueue = taskQueue.then(async () => {
    await Promise.all(tasks.map(processStudyTask));
    const dueRemaining = listDueTasks.all(PROJECT_ID, scheduledMinute);
    if (dueRemaining.length) {
      activeBatches.delete(batchKey);
      return;
    }

    const counts = Object.fromEntries(listTaskStates.all(PROJECT_ID).map((row) => [row.status, row.count]));
    const totalTasks = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const finishedTasks = (counts.completed || 0) + (counts.failed || 0);
    if (finishedTasks === totalTasks) {
      db.prepare("UPDATE website_study_projects SET status = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run((counts.failed || 0) > 0 ? "failed" : "completed", PROJECT_ID);
      db.prepare("UPDATE timeline_state SET minute = 1020, playing = 0, updated_at = CURRENT_TIMESTAMP WHERE id = 1").run();
      activeBatches.delete(batchKey);
      return;
    }
    const nextMinute = db.prepare(`
      SELECT MIN(scheduled_minute) AS minute FROM website_study_tasks
      WHERE project_id = ? AND status IN ('pending', 'in_progress')
    `).get(PROJECT_ID).minute;
    if (nextMinute !== null) {
      db.prepare(`
        UPDATE timeline_state SET minute = ?, playing = 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1
      `).run(nextMinute);
    }
    activeBatches.delete(batchKey);
  }).catch((error) => {
    activeBatches.delete(batchKey);
    console.error("Could not process the BANJ study task batch:", error);
  });
  return true;
}

export function listWebsiteStudyEvents() {
  const study = getWebsiteStudyStatus();
  if (!study) return [];
  return study.tasks.filter((task) => task.calendarVisible).map((task) => {
    const agent = task.agentId === PROJECT_CHIEF.id
      ? PROJECT_CHIEF
      : AGENT_TEAM.find((candidate) => candidate.id === task.agentId);
    if (!agent) return null;
    const hour = Math.floor(task.scheduledMinute / 60);
    const minute = task.scheduledMinute % 60;
    const endMinute = task.scheduledMinute + 1;
    const end = `${String(Math.floor(endMinute / 60)).padStart(2, "0")}:${String(endMinute % 60).padStart(2, "0")}`;
    return {
      id: `study-${task.id}`,
      title: `${agent.name} — ${task.pageTitle}`,
      workYear: 1,
      month: 1,
      day: 1,
      start: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
      end,
      calendar: "work",
      color: agent.id === PROJECT_CHIEF.id ? "#202124" : ["#4285f4", "#0f9d58", "#039be5", "#7986cb", "#e67c73"][AGENT_TEAM.indexOf(agent)],
      description: `${agent.id === PROJECT_CHIEF.id ? "Exploration du site : https://banj.ht/" : `Site : ${new URL(task.pagePath, SITE_ORIGIN).href}`}\nAgent : ${agent.name} (${agent.role})\nIntention : analyser le contenu et l’organisation de cette page publique, puis produire un rapport Markdown.\nÉtat : ${task.status}${task.reportPath ? `\nRapport : ${task.reportPath}` : ""}${task.error ? `\nErreur : ${task.error}` : ""}`,
      invitees: [],
      automated: true,
      studyTask: true,
      agentId: agent.id,
      status: task.status,
      filePath: task.reportPath,
    };
  }).filter(Boolean);
}

export function isWebsiteStudyActive() {
  const project = projectExists.get(PROJECT_ID);
  if (!project) return false;
  const status = db.prepare("SELECT status FROM website_study_projects WHERE id = ?").get(PROJECT_ID)?.status;
  return status === "planned" || status === "in_progress";
}

export function hasStudyTasksAt(position, minute) {
  const project = projectExists.get(PROJECT_ID);
  if (!project || position.workYear !== 1 || position.month !== 1 || position.day !== 1) return false;
  return listDueTasks.all(PROJECT_ID, minute).length > 0;
}

export function getWebsiteStudyStatus() {
  const project = db.prepare("SELECT * FROM website_study_projects WHERE id = ?").get(PROJECT_ID);
  if (!project) return null;
  return {
    id: project.id,
    title: project.title,
    status: project.status,
    planPath: project.plan_path,
    tasks: db.prepare(`
      SELECT id, agent_id AS agentId, page_path AS pagePath, page_title AS pageTitle,
        scheduled_minute AS scheduledMinute, status, report_path AS reportPath, error,
        calendar_visible AS calendarVisible,
        started_at AS startedAt, completed_at AS completedAt
      FROM website_study_tasks WHERE project_id = ? ORDER BY scheduled_minute, agent_id
    `).all(PROJECT_ID),
  };
}

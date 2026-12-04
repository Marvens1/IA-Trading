import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const databasePath = process.env.SQLITE_DB_PATH || join(dirname(fileURLToPath(import.meta.url)), "../data/calendar.sqlite");
mkdirSync(dirname(databasePath), { recursive: true });

export const db = new Database(databasePath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS calendars (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS calendar_seed_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    seeded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    work_year INTEGER NOT NULL CHECK (work_year >= 1),
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 30),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    calendar_id TEXT NOT NULL REFERENCES calendars(id),
    color TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS events_timeline_position
    ON events (work_year, month, day, start_time);
  CREATE TABLE IF NOT EXISTS team_members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS event_invitees (
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE RESTRICT,
    invited_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (event_id, member_id)
  );
  CREATE TABLE IF NOT EXISTS timeline_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    work_year INTEGER NOT NULL CHECK (work_year >= 1),
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 30),
    minute INTEGER NOT NULL CHECK (minute BETWEEN 540 AND 1020),
    playing INTEGER NOT NULL DEFAULT 1 CHECK (playing IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS agent_timeline_events (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    work_year INTEGER NOT NULL CHECK (work_year >= 1),
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 30),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'generating', 'completed', 'failed')),
    file_path TEXT,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (agent_id, work_year, month, day)
  );
  CREATE TABLE IF NOT EXISTS website_study_projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('planned', 'in_progress', 'completed', 'failed')),
    plan_path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS website_study_tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES website_study_projects(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL,
    page_path TEXT NOT NULL,
    page_title TEXT NOT NULL,
    scheduled_minute INTEGER NOT NULL CHECK (scheduled_minute BETWEEN 540 AND 1020),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'failed')),
    report_path TEXT,
    error TEXT,
    calendar_visible INTEGER NOT NULL DEFAULT 1 CHECK (calendar_visible IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_at TEXT,
    completed_at TEXT,
    UNIQUE (project_id, agent_id, scheduled_minute)
  );
  CREATE TABLE IF NOT EXISTS team_chat_messages (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    sender_id TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    message_type TEXT NOT NULL,
    content TEXT NOT NULL,
    event_id TEXT,
    event_title TEXT,
    reply_to_message_id TEXT,
    work_year INTEGER,
    month INTEGER,
    day INTEGER,
    minute INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS agent_events_timeline_position
    ON agent_timeline_events (work_year, month, day, start_time);
  CREATE INDEX IF NOT EXISTS website_study_tasks_schedule
    ON website_study_tasks (project_id, scheduled_minute, status);
  CREATE INDEX IF NOT EXISTS team_chat_messages_sequence
    ON team_chat_messages (sequence);
  CREATE INDEX IF NOT EXISTS team_chat_instructions
    ON team_chat_messages (message_type, recipient_id, sequence);
`);

const chatMessageColumns = new Set(db.prepare("PRAGMA table_info(team_chat_messages)").all().map((column) => column.name));
if (!chatMessageColumns.has("reply_to_message_id")) {
  db.exec("ALTER TABLE team_chat_messages ADD COLUMN reply_to_message_id TEXT");
}

const studyTaskColumns = new Set(db.prepare("PRAGMA table_info(website_study_tasks)").all().map((column) => column.name));
if (!studyTaskColumns.has("calendar_visible")) {
  db.exec("ALTER TABLE website_study_tasks ADD COLUMN calendar_visible INTEGER NOT NULL DEFAULT 1 CHECK (calendar_visible IN (0, 1))");
}

db.prepare(`
  INSERT OR IGNORE INTO timeline_state (id, work_year, month, day, minute, playing)
  VALUES (1, 1, 1, 1, 540, 1)
`).run();

const eventColumns = new Set(db.prepare("PRAGMA table_info(events)").all().map((column) => column.name));
if (!eventColumns.has("description")) {
  db.exec("ALTER TABLE events ADD COLUMN description TEXT NOT NULL DEFAULT ''");
}

const calendarSeeds = [
  ["personal", "Marvens François", "#4285f4"],
  ["birthdays", "Anniversaires", "#34a853"],
  ["work", "Création de Site Web HTML", "#174ea6"],
  ["tasks", "Tasks", "#4285f4"],
];
const insertCalendar = db.prepare("INSERT OR IGNORE INTO calendars (id, name, color) VALUES (?, ?, ?)");
const seedCalendars = db.transaction(() => calendarSeeds.forEach((calendar) => insertCalendar.run(...calendar)));
seedCalendars();

const calendarSeeded = db.prepare("SELECT 1 FROM calendar_seed_state WHERE id = 1").get();
if (!calendarSeeded) {
  const countEvents = db.prepare("SELECT COUNT(*) AS count FROM events").get().count;
  if (countEvents === 0) {
    const demoEvents = [
      ["demo-1", "Sprint planning", 1, 1, 1, "09:00", "10:00", "work", "#4285f4"],
      ["demo-2", "Daily stand-up", 1, 1, 1, "10:30", "11:00", "personal", "#039be5"],
      ["demo-3", "Backlog refinement", 1, 1, 2, "13:00", "14:30", "work", "#174ea6"],
      ["demo-4", "Design review", 1, 1, 3, "15:00", "16:00", "personal", "#7986cb"],
      ["demo-5", "Sprint review", 1, 1, 5, "14:00", "15:00", "work", "#0f9d58"],
    ];
    const insertEvent = db.prepare(`
      INSERT INTO events (id, title, work_year, month, day, start_time, end_time, calendar_id, color)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.transaction(() => demoEvents.forEach((event) => insertEvent.run(...event)))();
  }
  db.prepare("INSERT INTO calendar_seed_state (id) VALUES (1)").run();
}

export function toEvent(row) {
  return {
    id: row.id,
    title: row.title,
    workYear: row.work_year,
    month: row.month,
    day: row.day,
    start: row.start_time,
    end: row.end_time,
    calendar: row.calendar_id,
    color: row.color,
    description: row.description || "",
    invitees: membersForEvent.all(row.id),
  };
}

export const findEvent = db.prepare("SELECT * FROM events WHERE id = ?");
export const listEvents = db.prepare("SELECT * FROM events ORDER BY work_year, month, day, start_time, title");
export const listCalendars = db.prepare("SELECT id, name, color FROM calendars ORDER BY name");
export const membersForEvent = db.prepare(`
  SELECT team_members.id, team_members.name, team_members.email
  FROM team_members
  JOIN event_invitees ON event_invitees.member_id = team_members.id
  WHERE event_invitees.event_id = ?
  ORDER BY team_members.name COLLATE NOCASE
`);
export const findTeamMember = db.prepare("SELECT id, name, email FROM team_members WHERE id = ?");
export const findTeamMemberByEmail = db.prepare("SELECT id FROM team_members WHERE email = ? COLLATE NOCASE");
export const listTeamMembers = db.prepare("SELECT id, name, email FROM team_members ORDER BY name COLLATE NOCASE");

import { randomUUID } from "node:crypto";
import {
  db,
  findEvent,
  findTeamMember,
  listCalendars,
  listEvents,
  membersForEvent,
  toEvent,
} from "./database.js";

const insertEvent = db.prepare(`
  INSERT INTO events (id, title, work_year, month, day, start_time, end_time, calendar_id, color, description)
  VALUES (@id, @title, @workYear, @month, @day, @start, @end, @calendar, @color, @description)
`);
const updateEvent = db.prepare(`
  UPDATE events SET title = @title, work_year = @workYear, month = @month, day = @day,
    start_time = @start, end_time = @end, calendar_id = @calendar, color = @color,
    description = @description, updated_at = CURRENT_TIMESTAMP
  WHERE id = @id
`);
const removeEvent = db.prepare("DELETE FROM events WHERE id = ?");
const insertInvitee = db.prepare("INSERT INTO event_invitees (event_id, member_id) VALUES (?, ?)");
const removeInvitees = db.prepare("DELETE FROM event_invitees WHERE event_id = ?");
const calendarExists = db.prepare("SELECT 1 FROM calendars WHERE id = ?");
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const COLOR_PATTERN = /^#[\da-f]{6}$/i;
const DAY_START = "09:00";
const DAY_END = "17:00";

export class CalendarValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function validateEvent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new CalendarValidationError("The request body must be an event object.");
  }
  const { title, workYear, month, day, start, end, calendar, color } = input;
  if (typeof title !== "string" || !title.trim() || title.trim().length > 200) {
    throw new CalendarValidationError("title must contain 1–200 characters.");
  }
  if (!Number.isSafeInteger(workYear) || workYear < 1
      || !Number.isInteger(month) || month < 1 || month > 12
      || !Number.isInteger(day) || day < 1 || day > 30) {
    throw new CalendarValidationError("Timeline coordinates must be WorkYear ≥ 1, Month 1–12, and Day 1–30.");
  }
  if (typeof start !== "string" || typeof end !== "string"
      || !TIME_PATTERN.test(start) || !TIME_PATTERN.test(end)
      || start < DAY_START || end > DAY_END || end <= start) {
    throw new CalendarValidationError("Event times must be valid and remain between 09:00 and 17:00.");
  }
  if (typeof calendar !== "string" || !calendarExists.get(calendar)) {
    throw new CalendarValidationError("calendar must reference an existing calendar.");
  }
  if (typeof color !== "string" || !COLOR_PATTERN.test(color)) {
    throw new CalendarValidationError("color must be a six-digit hexadecimal color.");
  }
  const description = input.description ?? "";
  if (typeof description !== "string" || description.length > 50_000) {
    throw new CalendarValidationError("description must be a string of 50,000 characters or fewer.");
  }
  const invitees = input.invitees ?? [];
  if (!Array.isArray(invitees) || invitees.length > 100 || invitees.some((id) => typeof id !== "string")) {
    throw new CalendarValidationError("invitees must be a list of at most 100 team member IDs.");
  }
  if (new Set(invitees).size !== invitees.length) {
    throw new CalendarValidationError("An invitee can only be added to an event once.");
  }
  for (const id of invitees) {
    if (!findTeamMember.get(id)) throw new CalendarValidationError(`Unknown team member: ${id}`);
  }
  return { title: title.trim(), workYear, month, day, start, end, calendar, color, description, invitees };
}

function saveInvitees(eventId, invitees) {
  removeInvitees.run(eventId);
  invitees.forEach((memberId) => insertInvitee.run(eventId, memberId));
}

export function getCalendarEvents() {
  return listEvents.all().map(toEvent);
}

export function getCalendarEvent(id) {
  if (typeof id !== "string" || !id || id.length > 100) {
    throw new CalendarValidationError("A valid event id is required.");
  }
  const event = findEvent.get(id);
  if (!event) throw new CalendarValidationError("Event not found.", 404);
  return toEvent(event);
}

export function findCalendarEvents({
  workYear,
  month,
  day,
  calendar,
  titleQuery,
  limit = 50,
} = {}) {
  if (workYear !== undefined && (!Number.isSafeInteger(workYear) || workYear < 1)) {
    throw new CalendarValidationError("workYear must be an integer of 1 or greater.");
  }
  if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) {
    throw new CalendarValidationError("month must be between 1 and 12.");
  }
  if (day !== undefined && (!Number.isInteger(day) || day < 1 || day > 30)) {
    throw new CalendarValidationError("day must be between 1 and 30.");
  }
  if (calendar !== undefined && (typeof calendar !== "string" || !calendarExists.get(calendar))) {
    throw new CalendarValidationError("calendar must reference an existing calendar.");
  }
  if (titleQuery !== undefined && (typeof titleQuery !== "string" || titleQuery.length > 200)) {
    throw new CalendarValidationError("titleQuery must be a string of 200 characters or fewer.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new CalendarValidationError("limit must be between 1 and 100.");
  }
  const normalizedTitle = titleQuery?.trim().toLocaleLowerCase();
  return listEvents.all()
    .map(toEvent)
    .filter((event) => workYear === undefined || event.workYear === workYear)
    .filter((event) => month === undefined || event.month === month)
    .filter((event) => day === undefined || event.day === day)
    .filter((event) => calendar === undefined || event.calendar === calendar)
    .filter((event) => !normalizedTitle || event.title.toLocaleLowerCase().includes(normalizedTitle))
    .slice(0, limit);
}

export function getAvailableCalendars() {
  return listCalendars.all();
}

export function createCalendarEvent(input) {
  const event = validateEvent(input);
  const id = randomUUID();
  const create = db.transaction(() => {
    const { invitees, ...values } = event;
    insertEvent.run({ ...values, id });
    saveInvitees(id, invitees);
  });
  create();
  return toEvent(findEvent.get(id));
}

export function updateCalendarEvent(id, changes) {
  if (typeof id !== "string" || !id || id.length > 100) {
    throw new CalendarValidationError("A valid event id is required.");
  }
  const existing = findEvent.get(id);
  if (!existing) throw new CalendarValidationError("Event not found.", 404);
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    throw new CalendarValidationError("Event changes must be an object.");
  }
  const event = validateEvent({ ...toEvent(existing), ...changes });
  const update = db.transaction(() => {
    const { invitees, ...values } = event;
    updateEvent.run({ ...values, id });
    saveInvitees(id, invitees);
  });
  update();
  return toEvent(findEvent.get(id));
}

export function deleteCalendarEvent(id) {
  if (typeof id !== "string" || !id || id.length > 100) {
    throw new CalendarValidationError("A valid event id is required.");
  }
  const existing = findEvent.get(id);
  if (!existing) throw new CalendarValidationError("Event not found.", 404);
  const event = toEvent(existing);
  const result = removeEvent.run(id);
  if (result.changes !== 1) throw new Error(`Calendar event ${id} could not be deleted.`);
  return event;
}

import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Link } from "react-router-dom";
import { dispatchTimelineEvent, useTimelineEvent } from "./timeline.js";
import { createEvent, createTeamMember as createCalendarMember, deleteEvent as deleteCalendarEvent, getCalendars, getEvents, getTeamMembers, getTimeline, updateEvent, updateTimeline } from "./calendarApi.js";

const DAYS_PER_MONTH = 30;
const MONTHS_PER_YEAR = 12;
const DAY_START_MINUTES = 9 * 60;
const DAY_END_MINUTES = 17 * 60;
const COLORS = ["#4285f4", "#0f9d58", "#039be5", "#7986cb", "#e67c73", "#f6bf26", "#8e24aa"];
const timeToMinutes = (time = "09:00") => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};
const minutesToTime = (minutes) => {
  const wholeMinutes = Math.floor(minutes);
  return `${String(Math.floor(wholeMinutes / 60)).padStart(2, "0")}:${String(wholeMinutes % 60).padStart(2, "0")}`;
};
const coordinate = (workYear, month, day) => ({ workYear, month, day });
const sameDay = (a, b) => a.workYear === b.workYear && a.month === b.month && a.day === b.day;

function moveDay(position, amount) {
  let { workYear, month, day } = position;
  let nextDay = day + amount;
  while (nextDay > DAYS_PER_MONTH) {
    nextDay -= DAYS_PER_MONTH;
    month += 1;
    if (month > MONTHS_PER_YEAR) {
      month = 1;
      workYear += 1;
    }
  }
  while (nextDay < 1) {
    if (workYear === 1 && month === 1) return coordinate(1, 1, 1);
    nextDay += DAYS_PER_MONTH;
    month -= 1;
    if (month < 1) {
      month = MONTHS_PER_YEAR;
      workYear = Math.max(1, workYear - 1);
    }
  }
  return coordinate(workYear, month, nextDay);
}

function App() {
  const [position, setPosition] = useState(() => coordinate(1, 1, 1));
  const [view, setView] = useState("Semaine");
  const [events, setEvents] = useState([]);
  const [calendars, setCalendars] = useState([]);
  const [teamMembers, setTeamMembers] = useState([]);
  const [enabledCalendars, setEnabledCalendars] = useState(() => new Set());
  const [calendarError, setCalendarError] = useState("");
  const [loadingCalendar, setLoadingCalendar] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [modalEvent, setModalEvent] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [minute, setMinute] = useState(DAY_START_MINUTES);
  const [playing, setPlaying] = useState(true);
  const [tradingInProgress, setTradingInProgress] = useState(false);
  const [lastReachedEvent, setLastReachedEvent] = useState(null);
  const minuteRef = useRef(minute);
  const positionRef = useRef(position);
  const lastEventsRefreshRef = useRef(0);
  const calendarViewRef = useRef(null);
  const latestRef = useRef({ position, events, enabledCalendars });
  latestRef.current = { position, events, enabledCalendars };
  useTimelineEvent((detail) => setLastReachedEvent(detail));

  useEffect(() => {
    let active = true;
    Promise.all([getEvents(), getCalendars(), getTeamMembers()])
      .then(([loadedEvents, loadedCalendars, loadedTeamMembers]) => {
        if (!active) return;
        setEvents(loadedEvents);
        lastEventsRefreshRef.current = Date.now();
        setCalendars(loadedCalendars);
        setTeamMembers(loadedTeamMembers);
        setEnabledCalendars(new Set(loadedCalendars.map((calendar) => calendar.id)));
        setCalendarError("");
      })
      .catch((error) => {
        console.error("Impossible de charger les données du calendrier.", error);
        if (active) setCalendarError(error.message);
      })
      .finally(() => {
        if (active) setLoadingCalendar(false);
      });
    return () => { active = false; };
  }, [loadAttempt]);

  useEffect(() => {
    let active = true;
    const syncTimeline = async () => {
      try {
        const timeline = await getTimeline();
        if (!active) return;
        const previousMinute = minuteRef.current;
        const previousPosition = positionRef.current;
        const nextPosition = timeline.position;
        const changedDay = !sameDay(previousPosition, nextPosition);
        if (sameDay(previousPosition, nextPosition) && timeline.minute > previousMinute) {
          latestRef.current.events
            .filter((event) => sameDay(event, nextPosition) && event.start)
            .filter((event) => timeToMinutes(event.start) > previousMinute && timeToMinutes(event.start) <= timeline.minute)
            .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start))
            .forEach((event) => dispatchTimelineEvent(event, nextPosition));
        }
        positionRef.current = nextPosition;
        minuteRef.current = timeline.minute;
        setPosition(nextPosition);
        setMinute(timeline.minute);
        setPlaying(timeline.playing);
        setTradingInProgress(timeline.tradingInProgress);
        if (changedDay || Date.now() - lastEventsRefreshRef.current >= 15_000) {
          const refreshedEvents = await getEvents();
          if (!active) return;
          setEvents(refreshedEvents);
          lastEventsRefreshRef.current = Date.now();
        }
        setCalendarError("");
      } catch (error) {
        if (active) setCalendarError(error.message);
      }
    };
    void syncTimeline();
    const timer = window.setInterval(syncTimeline, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const days = useMemo(() => {
    const count = view === "Jour" ? 1 : view === "Mois" ? DAYS_PER_MONTH : 7;
    return Array.from({ length: count }, (_, index) => {
      const start = view === "Mois" ? coordinate(position.workYear, position.month, 1) : position;
      return moveDay(start, index);
    });
  }, [position, view]);
  const visibleEvents = events.filter((event) => enabledCalendars.has(event.calendar) && event.title.toLowerCase().includes(search.toLowerCase()));
  const periodTitle = `WorkYear ${position.workYear} · Month ${position.month}${view === "Jour" ? ` · Day ${position.day}` : ""}`;
  const currentEvents = visibleEvents
    .filter((event) => sameDay(event, position) && event.start)
    .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));

  const saveEvent = async (event) => {
    try {
      const eventPayload = {
        ...event,
        description: event.description || "",
        invitees: (event.invitees || []).map((invitee) => typeof invitee === "string" ? invitee : invitee.id),
      };
      const savedEvent = event.id ? await updateEvent(eventPayload) : await createEvent(eventPayload);
      setEvents((currentEvents) => event.id
        ? currentEvents.map((item) => item.id === savedEvent.id ? savedEvent : item)
        : [...currentEvents, savedEvent]);
      setCalendarError("");
      setModalEvent(null);
    } catch (error) {
      console.error("Impossible d’enregistrer l’événement.", error);
      setCalendarError(error.message);
    }
  };

  const seek = (nextMinute) => {
    const bounded = Math.max(DAY_START_MINUTES, Math.min(DAY_END_MINUTES, nextMinute));
    updateTimeline({ minute: bounded })
      .then((timeline) => {
        const previous = minuteRef.current;
        const currentPosition = positionRef.current;
        if (sameDay(currentPosition, timeline.position) && timeline.minute > previous) {
          latestRef.current.events
            .filter((event) => sameDay(event, currentPosition) && event.start)
            .filter((event) => timeToMinutes(event.start) > previous && timeToMinutes(event.start) <= timeline.minute)
            .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start))
            .forEach((event) => dispatchTimelineEvent(event, currentPosition));
        }
        minuteRef.current = timeline.minute;
        setMinute(timeline.minute);
        setPlaying(timeline.playing);
        setTradingInProgress(timeline.tradingInProgress);
        setCalendarError("");
      })
      .catch((error) => setCalendarError(error.message));
  };

  useEffect(() => {
    if (calendarViewRef.current) {
      calendarViewRef.current.scrollTop = view === "Mois" ? 0 : Math.max(0, ((minute - DAY_START_MINUTES) / 60) * 54 - 2 * 54);
    }
  }, [position.workYear, position.month, position.day, view]);

  useEffect(() => {
    if (!lastReachedEvent) return undefined;
    const timer = window.setTimeout(() => setLastReachedEvent(null), 5000);
    return () => window.clearTimeout(timer);
  }, [lastReachedEvent]);

  const movePeriod = (direction) => {
    setLastReachedEvent(null);
    const amount = view === "Mois" ? DAYS_PER_MONTH : view === "Jour" ? 1 : 7;
    const nextPosition = moveDay(positionRef.current, direction * amount);
    updateTimeline({ position: nextPosition })
      .then((timeline) => {
        positionRef.current = timeline.position;
        setPosition(timeline.position);
      })
      .catch((error) => setCalendarError(error.message));
  };

  const chooseDay = (day) => {
    setLastReachedEvent(null);
    updateTimeline({ position: day })
      .then((timeline) => {
        positionRef.current = timeline.position;
        setPosition(timeline.position);
        if (view === "Mois") setView("Jour");
      })
      .catch((error) => setCalendarError(error.message));
  };

  const openNewEvent = (day = position, start = minutesToTime(minute)) => {
    const boundedStart = Math.max(DAY_START_MINUTES, Math.min(DAY_END_MINUTES - 60, timeToMinutes(start)));
    const startTime = minutesToTime(boundedStart);
    const end = minutesToTime(boundedStart + 60);
    setModalEvent({ title: "", description: "", invitees: [], ...day, start: startTime, end, calendar: "personal", color: COLORS[0] });
  };

  const addTeamMember = async (member) => {
    try {
      const savedMember = await createCalendarMember(member);
      setTeamMembers((currentMembers) => [...currentMembers, savedMember].sort((a, b) => a.name.localeCompare(b.name)));
      setCalendarError("");
      return savedMember;
    } catch (error) {
      console.error("Impossible d’ajouter le membre à l’équipe.", error);
      setCalendarError(error.message);
      throw error;
    }
  };

  const deleteEvent = async (id) => {
    try {
      await deleteCalendarEvent(id);
      setEvents((currentEvents) => currentEvents.filter((event) => event.id !== id));
      setCalendarError("");
      setModalEvent(null);
    } catch (error) {
      console.error("Impossible de supprimer l’événement.", error);
      setCalendarError(error.message);
    }
  };

  const toggleCalendar = (id) => {
    setEnabledCalendars((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const jumpToNextEvent = () => {
    const nextEvent = currentEvents.find((event) => timeToMinutes(event.start) > minuteRef.current);
    if (!nextEvent) return;
    seek(timeToMinutes(nextEvent.start));
  };

  const renderEvent = (event, compact = false) => (
    <button
      key={event.id}
      className={`event ${compact ? "event-compact" : ""} ${event.calendar === "tasks" ? "event-task" : ""}`}
      style={{ "--event-color": event.color }}
      onClick={(click) => {
        click.stopPropagation();
        if (event.automated) {
          setLastReachedEvent({ event, position: coordinate(event.workYear, event.month, event.day), reachedAt: event.start });
        } else {
          setModalEvent({ ...event });
        }
      }}
      title={`${event.title} · ${event.start}`}
    >
      {!compact && <span className="event-time">{event.start}</span>}
      <span className="event-title">{event.title}</span>
    </button>
  );

  const renderCalendar = () => {
    if (view === "Mois") {
      return (
        <div className="agile-month-view">
          {days.map((day) => {
            const dayEvents = visibleEvents.filter((event) => sameDay(event, day));
            return (
              <button className={`month-day ${sameDay(day, position) ? "month-day-selected" : ""}`} key={day.day} onClick={() => chooseDay(day)}>
                <span>Day {day.day}</span>
                {dayEvents.slice(0, 3).map((event) => <i key={event.id} style={{ "--event-color": event.color }} title={`${event.start || "All day"} · ${event.title}`}><b />{event.title}</i>)}
                {dayEvents.length > 3 && <strong>+{dayEvents.length - 3} more</strong>}
              </button>
            );
          })}
        </div>
      );
    }
    return (
      <div className={`week-view agile-week-view ${days.length === 1 ? "single-day" : ""}`}>
        <div className="week-heading agile-week-heading">
          <div className="timezone">AGILE</div>
          {days.map((day) => (
            <button key={`${day.workYear}-${day.month}-${day.day}`} className={`day-heading ${sameDay(day, position) ? "today" : ""}`} onClick={() => chooseDay(day)}>
              <span>DAY</span>
              <strong>{day.day}</strong>
            </button>
          ))}
        </div>
        <div className="all-day-row agile-all-day-row">
          <div className="time-gutter">All<br />day</div>
          {days.map((day) => (
            <div className="all-day-cell" key={`${day.month}-${day.day}`} onClick={() => openNewEvent(day)}>
              {visibleEvents.filter((event) => sameDay(event, day) && !event.start).map((event) => renderEvent(event, true))}
            </div>
          ))}
        </div>
        <div className="time-grid agile-time-grid">
          <div className="time-labels">{Array.from({ length: 9 }, (_, index) => <div className="hour-label" key={index}>{`${String(index + 9).padStart(2, "0")}:00`}</div>)}</div>
          <div className="day-columns agile-day-columns">
            {days.map((day) => {
              const dayEvents = visibleEvents.filter((event) => sameDay(event, day) && event.start);
              const isSelectedDay = sameDay(day, position);
              return (
                <div className={`day-column agile-day-column ${isSelectedDay ? "selected-day-column" : ""}`} key={day.day}>
                  {Array.from({ length: 8 }, (_, index) => <button key={index} className="hour-slot" aria-label={`Créer un événement au jour ${day.day}, ${String(index + 9).padStart(2, "0")}:00`} onClick={() => openNewEvent(day, `${String(index + 9).padStart(2, "0")}:00`)} />)}
                  {isSelectedDay && <div className="timeline-cursor" style={{ top: `${(minute - DAY_START_MINUTES) / 60 * 54}px` }}><span>{minutesToTime(minute)}</span></div>}
                  {dayEvents.map((event) => {
                    const start = timeToMinutes(event.start);
                    const duration = Math.max(30, timeToMinutes(event.end) - start);
                    if (start < DAY_START_MINUTES || start >= DAY_END_MINUTES) return null;
                    const clippedDuration = Math.min(duration, DAY_END_MINUTES - start);
                    return <div key={event.id} className="positioned-event" style={{ top: `${(start - DAY_START_MINUTES) / 60 * 54}px`, height: `${clippedDuration / 60 * 54}px` }}>{renderEvent(event)}</div>;
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="icon-button mobile-menu" aria-label="Ouvrir le menu">☰</button>
        <div className="brand"><span className="calendar-logo"><span>W</span></span><span>Agile Agenda</span></div>
        <button className="today-button" onClick={() => chooseDay(coordinate(1, 1, 1))}>Début</button>
        <div className="nav-arrows">
          <button className="icon-button" aria-label="Période précédente" onClick={() => movePeriod(-1)}>‹</button>
          <button className="icon-button" aria-label="Période suivante" onClick={() => movePeriod(1)}>›</button>
        </div>
        <h1 className="period-title">{periodTitle}</h1>
        <div className="top-actions">
          {searchOpen && <input className="search-input" autoFocus placeholder="Rechercher un événement" value={search} onChange={(event) => setSearch(event.target.value)} />}
          <Link className="demo-nav-link team-chat-nav-link" to="/team-chat">Chat équipe</Link>
          <Link className="demo-nav-link" to="/demo">Copilot démo</Link>
          <button className={`icon-button ${searchOpen ? "active" : ""}`} aria-label="Rechercher" onClick={() => { setSearchOpen(!searchOpen); setSearch(""); }}>⌕</button>
          <select className="view-select" aria-label="Choisir la vue" value={view} onChange={(event) => setView(event.target.value)}>
            <option>Semaine</option><option>Mois</option><option>Jour</option>
          </select>
          <button className="avatar" aria-label="Timeline API">W</button>
        </div>
      </header>
      <div className="workspace">
        <aside className="sidebar agile-sidebar">
          <button className="create-button" onClick={() => openNewEvent()} disabled={loadingCalendar || calendars.length === 0}><span>＋</span> Créer <span className="create-chevron">⌄</span></button>
          <section className="mini-calendar agile-navigator">
            <div className="mini-header">
              <strong>WorkYear {position.workYear} · Month {position.month}</strong>
              <div><button aria-label="Mois précédent" onClick={() => setPosition((previous) => moveDay(previous, -DAYS_PER_MONTH))}>‹</button><button aria-label="Mois suivant" onClick={() => setPosition((previous) => moveDay(previous, DAYS_PER_MONTH))}>›</button></div>
            </div>
            <div className="month-day-grid">{Array.from({ length: DAYS_PER_MONTH }, (_, index) => index + 1).map((day) => <button key={day} className={day === position.day ? "selected-day" : ""} onClick={() => setPosition((previous) => coordinate(previous.workYear, previous.month, day))}>{day}</button>)}</div>
          </section>
          <div className="sidebar-section-heading calendar-heading"><span>Mes agendas</span></div>
          <div className="calendar-list">{calendars.map((calendar) => <CalendarToggle key={calendar.id} calendar={calendar} enabled={enabledCalendars.has(calendar.id)} onClick={() => toggleCalendar(calendar.id)} />)}</div>
          <div className="sidebar-footer">Temps virtuel · 30 jours par Month</div>
        </aside>
        <main className="calendar-panel agile-calendar-panel">
          {calendarError && <div className="calendar-api-alert" role="alert"><span>{calendarError}</span><button onClick={() => { setLoadingCalendar(true); setLoadAttempt((attempt) => attempt + 1); }}>Réessayer</button></div>}
          {loadingCalendar && <div className="calendar-loading" role="status">Chargement du calendrier…</div>}
          <section className="timeline-controls" aria-label="Contrôles de la timeline">
            <div className="timeline-controls-top">
              <div className="timeline-play-controls">
                <button className="play-button" onClick={() => {
                  updateTimeline({ playing: !playing })
                    .then((timeline) => { setPlaying(timeline.playing); setCalendarError(""); })
                    .catch((error) => setCalendarError(error.message));
                }}>{playing ? "Ⅱ" : "▶"} <span>{playing ? "Pause" : "Lire"}</span></button>
                <button className="skip-button" aria-label="Reculer de 15 minutes" onClick={() => seek(minuteRef.current - 15)}>−15m</button>
                <button className="skip-button" aria-label="Avancer de 15 minutes" onClick={() => seek(minuteRef.current + 15)}>+15m</button>
                <button className="skip-button next-event-button" onClick={jumpToNextEvent}>Événement suivant ↦</button>
              </div>
              <div className="timeline-readout"><strong>{minutesToTime(minute)}</strong><span>WY {position.workYear} · M{position.month} · D{position.day}</span></div>
              <span className="speed-control">Automatique · +5 min / 15 s</span>
            </div>
            <div className="timeline-slider-row"><span>09:00</span><input aria-label="Position dans la journée" type="range" min={DAY_START_MINUTES} max={DAY_END_MINUTES} step="1" value={Math.floor(minute)} disabled={tradingInProgress} onChange={(event) => seek(Number(event.target.value))} /><span>17:00</span><input className="time-input" aria-label="Aller à l’heure" type="time" min="09:00" max="17:00" value={minutesToTime(minute)} disabled={tradingInProgress} onChange={(event) => seek(timeToMinutes(event.target.value))} /></div>
            {tradingInProgress && <p role="status">Timeline en attente : analyse de trading simulé en cours.</p>}
            <div className="timeline-current-events"><span>À venir aujourd’hui</span>{currentEvents.filter((event) => timeToMinutes(event.start) >= minute).slice(0, 3).map((event) => <button key={event.id} onClick={() => seek(timeToMinutes(event.start))}><i style={{ "--event-color": event.color }} />{event.start} · {event.title}</button>)}{currentEvents.every((event) => timeToMinutes(event.start) < minute) && <span className="no-events">Aucun autre événement</span>}</div>
          </section>
          <div className="calendar-view-area" ref={calendarViewRef}>{view === "Mois" && <div className="month-weekdays">{["Dim.", "Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam."].map((weekday) => <span key={weekday}>{weekday}</span>)}</div>}{renderCalendar()}</div>
          {lastReachedEvent && <div className="timeline-event-toast" role="status"><span>Événement atteint</span><strong>{lastReachedEvent.event.title}</strong><small>WY {lastReachedEvent.position.workYear} · Month {lastReachedEvent.position.month} · Day {lastReachedEvent.position.day} à {lastReachedEvent.reachedAt}</small>{lastReachedEvent.event.automated && <small>{lastReachedEvent.event.status === "completed" ? `Rapport : ${lastReachedEvent.event.filePath}` : `État : ${lastReachedEvent.event.status}`}</small>}<button aria-label="Fermer la notification" onClick={() => setLastReachedEvent(null)}>×</button></div>}
          {view === "Mois" && <button className="month-add" disabled={loadingCalendar || calendars.length === 0} onClick={() => openNewEvent()}>＋ Créer un événement</button>}
        </main>
      </div>
      {modalEvent && <EventDialog event={modalEvent} calendars={calendars} teamMembers={teamMembers} onCreateTeamMember={addTeamMember} onClose={() => setModalEvent(null)} onSave={saveEvent} onDelete={deleteEvent} />}
    </div>
  );
}

function CalendarToggle({ calendar, enabled, onClick }) {
  return (
    <label className="calendar-toggle">
      <input type="checkbox" checked={enabled} onChange={onClick} />
      <span className="calendar-checkbox" style={{ "--calendar-color": calendar.color }}>✓</span>
      <span>{calendar.name}</span>
    </label>
  );
}

function EventDialog({ event, calendars, teamMembers, onCreateTeamMember, onClose, onSave, onDelete }) {
  const [form, setForm] = useState(event);
  const [error, setError] = useState("");
  const [memberForm, setMemberForm] = useState({ name: "", email: "" });
  const [memberError, setMemberError] = useState("");
  const [addingMember, setAddingMember] = useState(false);
  const isEditing = Boolean(event.id);
  const update = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));
  const submit = (submitEvent) => {
    submitEvent.preventDefault();
    if (!form.title.trim()) return;
    if (form.workYear < 1 || form.month < 1 || form.month > MONTHS_PER_YEAR || form.day < 1 || form.day > DAYS_PER_MONTH) {
      setError("La date doit respecter WorkYear ≥ 1, Month 1–12 et Day 1–30.");
      return;
    }
    if (timeToMinutes(form.start) < DAY_START_MINUTES || timeToMinutes(form.end) > DAY_END_MINUTES || timeToMinutes(form.end) <= timeToMinutes(form.start)) {
      setError("Les événements doivent se dérouler entre 09:00 et 17:00.");
      return;
    }
    onSave({ ...form, title: form.title.trim() });
  };
  const addInvitee = async () => {
    setAddingMember(true);
    setMemberError("");
    try {
      if (!memberForm.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(memberForm.email.trim())) {
        throw new Error("Saisissez un nom et une adresse email valide.");
      }
      const member = await onCreateTeamMember(memberForm);
      setForm((current) => ({
        ...current,
        invitees: [...new Set([...(current.invitees || []).map((invitee) => typeof invitee === "string" ? invitee : invitee.id), member.id])],
      }));
      setMemberForm({ name: "", email: "" });
    } catch (addError) {
      setMemberError(addError.message);
    } finally {
      setAddingMember(false);
    }
  };
  const toggleInvitee = (memberId, checked) => {
    const currentIds = (form.invitees || []).map((invitee) => typeof invitee === "string" ? invitee : invitee.id);
    update("invitees", checked ? [...new Set([...currentIds, memberId])] : currentIds.filter((id) => id !== memberId));
  };
  return (
    <div className="dialog-backdrop" onMouseDown={(click) => { if (click.target === click.currentTarget) onClose(); }}>
      <form className="event-dialog" onSubmit={submit}>
        <div className="dialog-top"><span>{isEditing ? "Modifier l’événement" : "Nouvel événement"}</span><button type="button" className="icon-button" aria-label="Fermer" onClick={onClose}>×</button></div>
        <input className="event-name-input" autoFocus placeholder="Ajouter un titre" value={form.title} onChange={(event) => update("title", event.target.value)} required />
        <div className="dialog-field agile-event-date"><span>◷</span><div className="agile-event-date-fields">
          <label>WorkYear<input type="number" min="1" value={form.workYear} onChange={(event) => update("workYear", Number(event.target.value))} /></label>
          <label>Month<input type="number" min="1" max="12" value={form.month} onChange={(event) => update("month", Number(event.target.value))} /></label>
          <label>Day<input type="number" min="1" max="30" value={form.day} onChange={(event) => update("day", Number(event.target.value))} /></label>
        </div></div>
        <label className="dialog-field"><span>◴</span><div className="date-fields"><input aria-label="Heure de début" type="time" value={form.start} onChange={(event) => update("start", event.target.value)} required /><span>à</span><input aria-label="Heure de fin" type="time" value={form.end} onChange={(event) => update("end", event.target.value)} required /></div></label>
        <label className="dialog-field"><span>▣</span><select value={form.calendar} onChange={(event) => { const selected = calendars.find((calendar) => calendar.id === event.target.value); if (selected) { update("calendar", selected.id); update("color", selected.color); } }}>{calendars.map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.name}</option>)}</select></label>
        <div className="event-description-field">
          <label htmlFor="event-description">Description Markdown</label>
          <textarea id="event-description" rows="5" maxLength="50000" placeholder={"## Notes\n\nAdd details, links, or a checklist…"} value={form.description || ""} onChange={(event) => update("description", event.target.value)} />
          {form.description && <div className="markdown-preview"><span>Aperçu</span><ReactMarkdown>{form.description}</ReactMarkdown></div>}
        </div>
        <fieldset className="invitee-field">
          <legend>Membres et invités</legend>
          {teamMembers.length > 0 ? teamMembers.map((member) => {
            const inviteeIds = (form.invitees || []).map((invitee) => typeof invitee === "string" ? invitee : invitee.id);
            return <label className="invitee-option" key={member.id} title={`ID unique : ${member.id}`}><input type="checkbox" checked={inviteeIds.includes(member.id)} onChange={(change) => toggleInvitee(member.id, change.target.checked)} /><span><strong>{member.name}</strong><small>{member.email} · {member.id}</small></span></label>;
          }) : <p className="no-team-members">Aucun membre pour le moment.</p>}
          <div className="add-invitee-form">
            <input aria-label="Nom de l’invité" placeholder="Nom" maxLength="100" value={memberForm.name} onChange={(event) => setMemberForm((current) => ({ ...current, name: event.target.value }))} />
            <input aria-label="Email de l’invité" placeholder="Email unique" type="text" maxLength="254" value={memberForm.email} onChange={(event) => setMemberForm((current) => ({ ...current, email: event.target.value }))} />
            <button type="button" onClick={addInvitee} disabled={addingMember}>{addingMember ? "Ajout…" : "Ajouter"}</button>
          </div>
          {memberError && <p className="event-form-error" role="alert">{memberError}</p>}
        </fieldset>
        <div className="color-picker" aria-label="Couleur de l’événement">{COLORS.map((color) => <button key={color} type="button" aria-label={`Couleur ${color}`} className={form.color === color ? "color-selected" : ""} style={{ "--swatch": color }} onClick={() => update("color", color)} />)}</div>
        {error && <p className="event-form-error" role="alert">{error}</p>}
        <div className="dialog-actions">{isEditing && <button type="button" className="delete-button" onClick={() => onDelete(event.id)}>Supprimer</button>}<button type="button" className="cancel-button" onClick={onClose}>Annuler</button><button className="save-button" type="submit">Enregistrer</button></div>
      </form>
    </div>
  );
}

export default App;

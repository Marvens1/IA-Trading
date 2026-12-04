import { useEffect, useRef } from "react";

const TIMELINE_EVENT = "calendar:event-reached";

export function subscribeToTimelineEvents(callback) {
  if (typeof callback !== "function") throw new TypeError("Le callback de timeline doit être une fonction.");
  window.addEventListener(TIMELINE_EVENT, callback);
  return () => window.removeEventListener(TIMELINE_EVENT, callback);
}

export function dispatchTimelineEvent(event, position) {
  window.dispatchEvent(new CustomEvent(TIMELINE_EVENT, {
    detail: {
      event: { ...event },
      position: { workYear: position.workYear, month: position.month, day: position.day },
      reachedAt: event.start,
    },
  }));
}

export function useTimelineEvent(callback) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => subscribeToTimelineEvents((customEvent) => {
    callbackRef.current?.(customEvent.detail);
  }), []);
}

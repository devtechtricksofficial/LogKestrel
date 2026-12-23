import type { LogEntry } from '@logkestrel/shared';

export interface TimelineEvent {
  log: LogEntry;
  /** Milliseconds since the trace began. */
  at: number;
}
export interface Lane {
  service: string;
  from: number;
  to: number;
  failed: boolean;
  events: TimelineEvent[];
}
export interface Timeline {
  start: number;
  duration: number;
  events: TimelineEvent[];
  /** One per service, in the order they joined in. */
  lanes: Lane[];
  /** The longest silence, if it is long enough to explain where the time went. */
  longestWait: { ms: number; before: LogEntry } | null;
}

/** Waits shorter than this share of the whole trace aren't worth pointing out. */
const NOTABLE_WAIT = 0.2;

/**
 * LogKestrel stores logs, not spans, so a lane runs from a service's first sign of life to its last.
 * A log with `duration_ms` is written when the work ends, so its work began that much earlier.
 */
export function buildTimeline(logs: LogEntry[]): Timeline {
  const times = logs.map((log) => {
    const end = Date.parse(log.timestamp);
    const took = log.attributes.duration_ms;
    return { log, end, begin: typeof took === 'number' && took > 0 ? end - took : end };
  });
  const start = Math.min(...times.map((t) => t.begin));
  const duration = Math.max(...times.map((t) => t.end)) - start;

  const lanes = new Map<string, Lane>();
  const events: TimelineEvent[] = [];
  let longestWait: Timeline['longestWait'] = null;
  let previous = 0;
  for (const { log, begin, end } of times) {
    const event = { log, at: end - start };
    events.push(event);
    const lane = lanes.get(log.service) ?? {
      service: log.service,
      from: begin - start,
      to: event.at,
      failed: false,
      events: [],
    };
    lane.from = Math.min(lane.from, begin - start);
    lane.to = Math.max(lane.to, event.at);
    lane.failed ||= log.level === 'error' || log.level === 'fatal';
    lane.events.push(event);
    lanes.set(log.service, lane);

    const ms = event.at - previous;
    if (ms > (longestWait?.ms ?? duration * NOTABLE_WAIT)) longestWait = { ms, before: log };
    previous = event.at;
  }
  return { start, duration, events, lanes: [...lanes.values()].sort((a, b) => a.from - b.from), longestWait };
}

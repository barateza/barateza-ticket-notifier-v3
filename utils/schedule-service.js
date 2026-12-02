// ─── Schedule Service ─────────────────────────────────────────────────────────
//
// The brain of the working-hours feature: pure functions that answer two
// questions from the stored schedule, the effective timezone and a timestamp —
// "am I inside working hours right now?" and "when do working hours resume?".
//
// No UI, no storage, no caching: the schedule is re-evaluated on every call, so
// travel and DST changes apply at the next tick (ADR-0002).
//
// Data model — settings.workingHoursSchedule is keyed by DAY_KEYS, each value a
// list of windows so multiple windows per day (a lunch break) need no
// restructuring later:
//
//   { mon: [{ start: '09:00', end: '18:00' }],
//     sat: [{ start: '22:00', end: '06:00' }] }   // crosses midnight
//
// A window whose end is not after its start crosses midnight and ends the
// following day (the glossary's "Window" entry, ADR-0001). Boundaries are
// evaluated on wall-clock minutes, not on resolved instants: a spring-forward
// DST gap can make two different wall times resolve to the same instant, and
// that must not turn a one-hour window into a 25-hour one.
//
// Interface (8 exports):
//   DAY_KEYS / DAY_LABELS   — day key vocabulary, indexed like Date#getDay()
//   resolveTimeZone(settings)        — override wins while set, else the machine
//   isValidTimeZone(zone)            — whether Intl accepts the zone name
//   normaliseSchedule(schedule)      — raw stored shape → valid minute windows
//   isWithinSchedule(settings, now)  — inside a window right now?
//   getNextResume(settings, now)     — next on-hours instant (ms), or null
//   formatNextResume(settings, now)  — "Mon 09:00" in the effective zone, or null
// ───────────────────────────────────────────────────────────────────────────────

export const DAY_KEYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);

export const DAY_LABELS = Object.freeze({
  sun: 'Sun',
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat'
});

const MS_PER_DAY = 86400000;

// ─── Timezone ─────────────────────────────────────────────────────────────────

/**
 * The timezone the schedule is evaluated in.
 *
 * A valid override always wins while set; clearing it (or storing an invalid
 * name) falls back to the machine's current zone, which is re-read on every
 * call — that is what makes travel and DST follow the machine (ADR-0002).
 *
 * @param {object} [settings]
 * @returns {string} an IANA zone name Intl accepts
 */
export function resolveTimeZone(settings) {
  const override = typeof settings?.timezoneOverride === 'string'
    ? settings.timezoneOverride.trim()
    : '';
  if (override && isValidTimeZone(override)) return override;
  return machineTimeZone();
}

/**
 * Whether `Intl` accepts a zone name. Used to keep a hand-typed or stale
 * override from throwing inside a poll tick.
 *
 * @param {string} zone
 * @returns {boolean}
 */
export function isValidTimeZone(zone) {
  if (!zone || typeof zone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function machineTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// ─── Schedule normalisation ───────────────────────────────────────────────────

/**
 * Coerce the stored schedule into valid windows, dropping anything malformed.
 *
 * Pure. Windows are returned in minute-of-day form ({ start, end }), unsorted
 * and in storage order. A zero-length window (start === end) is dropped: it is
 * not a window.
 *
 * @param {object|null|undefined} schedule
 * @returns {Object<string, Array<{start: number, end: number}>>}
 */
export function normaliseSchedule(schedule) {
  const normalised = {};
  if (!isPlainObject(schedule)) return normalised;

  for (const day of DAY_KEYS) {
    const windows = schedule[day];
    if (!Array.isArray(windows)) continue;

    const parsed = windows
      .map(normaliseWindow)
      .filter((window) => window !== null);

    if (parsed.length > 0) normalised[day] = parsed;
  }
  return normalised;
}

/**
 * Whether the schedule contains at least one usable window.
 * An enabled-but-empty schedule is "always outside working hours", which is
 * exactly what this distinction drives.
 *
 * @param {object|null|undefined} schedule
 * @returns {boolean}
 */
export function hasWindows(schedule) {
  return Object.keys(normaliseSchedule(schedule)).length > 0;
}

function normaliseWindow(window) {
  if (!isPlainObject(window)) return null;
  const start = parseTimeToMinutes(window.start);
  const end = parseTimeToMinutes(window.end);
  if (start === null || end === null || start === end) return null;
  return { start, end };
}

function parseTimeToMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return (hours * 60) + minutes;
}

// ─── Public evaluation ────────────────────────────────────────────────────────

/**
 * Whether `now` falls inside the working-hours schedule.
 *
 * Toggle off → always inside (the extension behaves as before). Toggle on with
 * no usable windows → always outside. Otherwise a window contains `now` when
 * now >= its start and now < its end, with today's and yesterday's windows both
 * considered so a midnight-crossing window started last night still counts.
 *
 * @param {object} settings
 * @param {number|Date} [now]
 * @returns {boolean}
 */
export function isWithinSchedule(settings, now = Date.now()) {
  if (!settings?.workingHoursEnabled) return true;

  const schedule = normaliseSchedule(settings.workingHoursSchedule);
  if (Object.keys(schedule).length === 0) return false;

  const instant = toInstant(now);
  const zone = resolveTimeZone(settings);
  const today = localDate(instant, zone, 0);
  const yesterday = localDate(instant, zone, -1);

  return windowsFor([yesterday, today], schedule, zone)
    .some(({ startAt, endAt }) => instant >= startAt && instant < endAt);
}

/**
 * The next instant at which the schedule becomes on-hours, or null.
 *
 * Null means "no resume pending": the toggle is off (always inside), the
 * schedule has no windows (never inside), or `now` is already inside. Scanning
 * starts today and walks forward a week, which is enough to find the earliest
 * start for any weekly pattern.
 *
 * @param {object} settings
 * @param {number|Date} [now]
 * @returns {number|null} epoch milliseconds
 */
export function getNextResume(settings, now = Date.now()) {
  if (!settings?.workingHoursEnabled) return null;

  const schedule = normaliseSchedule(settings.workingHoursSchedule);
  if (Object.keys(schedule).length === 0) return null;

  const instant = toInstant(now);
  if (isWithinSchedule(settings, instant)) return null;

  const zone = resolveTimeZone(settings);
  for (let offset = 0; offset <= 7; offset += 1) {
    const anchor = localDate(instant, zone, offset);
    const windows = schedule[DAY_KEYS[anchor.dayOfWeek]];
    if (!windows) continue;

    const starts = windows
      .map((window) => instantAt(anchor, window.start, zone))
      .filter((startAt) => startAt > instant);

    if (starts.length > 0) return Math.min(...starts);
  }
  return null;
}

/**
 * The next resume as a short label in the effective zone ("Mon 09:00"), for the
 * status banner and the off-hours refresh refusal.
 *
 * @param {object} settings
 * @param {number|Date} [now]
 * @returns {string|null}
 */
export function formatNextResume(settings, now = Date.now()) {
  const resumeAt = getNextResume(settings, now);
  if (resumeAt === null) return null;

  const zone = resolveTimeZone(settings);
  const { year, month, day, hour, minute } = wallClockParts(resumeAt, zone);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${DAY_LABELS[DAY_KEYS[weekday]]} ${pad(hour)}:${pad(minute)}`;
}

// ─── Window resolution ────────────────────────────────────────────────────────

/** Absolute [startAt, endAt) instants for every window on the anchor days. */
function windowsFor(anchors, schedule, zone) {
  const resolved = [];

  for (const anchor of anchors) {
    const windows = schedule[DAY_KEYS[anchor.dayOfWeek]];
    if (!windows) continue;

    for (const window of windows) {
      const crossesMidnight = window.end <= window.start;
      const startAt = instantAt(anchor, window.start, zone);
      const endAt = crossesMidnight
        ? instantAt(shiftDate(anchor, 1), window.end, zone)
        : instantAt(anchor, window.end, zone);

      // A degenerate window after DST resolution is empty, not 24 hours long.
      if (endAt > startAt) resolved.push({ startAt, endAt });
    }
  }
  return resolved;
}

// ─── Calendar helpers ─────────────────────────────────────────────────────────

function toInstant(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  return Date.now();
}

/** Local calendar date (and weekday) for an instant, shifted by whole days. */
function localDate(instant, zone, dayOffset) {
  const { year, month, day } = wallClockParts(instant, zone);
  return shiftDate({ year, month, day }, dayOffset);
}

function shiftDate({ year, month, day }, dayOffset) {
  const shifted = new Date(Date.UTC(year, month - 1, day) + (dayOffset * MS_PER_DAY));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dayOfWeek: shifted.getUTCDay()
  };
}

/** Absolute instant for a wall-clock minute on a local calendar date. */
function instantAt(anchor, minutesOfDay, zone) {
  return zonedWallClockToInstant(
    zone,
    anchor.year,
    anchor.month,
    anchor.day,
    Math.floor(minutesOfDay / 60),
    minutesOfDay % 60
  );
}

/**
 * Resolve a wall-clock time in `zone` to an absolute instant.
 *
 * The offset is looked up at the guessed instant and the guess corrected; two
 * passes settle every real wall time, including DST transitions. A wall time
 * inside a spring-forward gap resolves to the instant just after the gap.
 */
function zonedWallClockToInstant(zone, year, month, day, hour, minute) {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let instant = asUtc;
  for (let pass = 0; pass < 2; pass += 1) {
    instant = asUtc - zoneOffsetMs(instant, zone);
  }
  return instant;
}

/** The zone's UTC offset (ms) at an instant: east of UTC is positive. */
function zoneOffsetMs(instant, zone) {
  const parts = wallClockParts(instant, zone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - instant;
}

const formatters = new Map();

function formatterFor(zone) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }));
  }
  return formatters.get(zone);
}

/** Wall-clock fields of an instant in a zone. */
function wallClockParts(instant, zone) {
  const fields = {};
  for (const part of formatterFor(zone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') fields[part.type] = part.value;
  }
  return {
    year: Number(fields.year),
    month: Number(fields.month),
    day: Number(fields.day),
    hour: Number(fields.hour) % 24,
    minute: Number(fields.minute),
    second: Number(fields.second)
  };
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

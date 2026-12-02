/**
 * schedule-service.test.js
 * Unit tests for the working-hours evaluator: toggle semantics, day subsets,
 * per-day window lists, midnight-crossing windows, timezone override, machine
 * auto-detect and DST.
 *
 * Instants are written with explicit UTC offsets so the local time under test
 * is readable; DST transitions are written in Z with the expected local time in
 * a comment.
 */

import {
  DAY_KEYS,
  DAY_LABELS,
  resolveTimeZone,
  isValidTimeZone,
  normaliseSchedule,
  hasWindows,
  isWithinSchedule,
  getNextResume,
  formatNextResume
} from '../utils/schedule-service.js';

const NY = 'America/New_York';
const SAO_PAULO = 'America/Sao_Paulo';

const at = (iso) => Date.parse(iso);

function settings(overrides = {}) {
  return {
    workingHoursEnabled: true,
    workingHoursSchedule: {},
    timezoneOverride: NY,
    ...overrides
  };
}

const window = (start, end) => ({ start, end });

const WEEKDAYS_9_TO_6 = {
  mon: [window('09:00', '18:00')],
  tue: [window('09:00', '18:00')],
  wed: [window('09:00', '18:00')],
  thu: [window('09:00', '18:00')],
  fri: [window('09:00', '18:00')]
};

describe('day vocabulary', () => {
  test('DAY_KEYS is indexed like Date#getDay()', () => {
    expect(DAY_KEYS).toEqual(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
    expect(DAY_LABELS.mon).toBe('Mon');
  });
});

describe('resolveTimeZone()', () => {
  test('a valid override wins while set', () => {
    expect(resolveTimeZone({ timezoneOverride: SAO_PAULO })).toBe(SAO_PAULO);
  });

  test('an empty override follows the machine zone', () => {
    const machine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(resolveTimeZone({ timezoneOverride: '' })).toBe(machine);
    expect(resolveTimeZone()).toBe(machine);
  });

  test('an invalid override falls back to the machine zone instead of throwing', () => {
    const machine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(resolveTimeZone({ timezoneOverride: 'Not/AZone' })).toBe(machine);
    expect(resolveTimeZone({ timezoneOverride: '   ' })).toBe(machine);
  });

  test('isValidTimeZone accepts real zones and rejects junk', () => {
    expect(isValidTimeZone(NY)).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
  });
});

describe('normaliseSchedule()', () => {
  test('parses HH:MM windows into minutes', () => {
    expect(normaliseSchedule({ mon: [window('09:00', '18:30')] }))
      .toEqual({ mon: [{ start: 540, end: 1110 }] });
  });

  test('drops malformed windows, zero-length windows and unknown days', () => {
    const schedule = {
      mon: [
        window('09:00', '18:00'),
        window('9', '18:00'),        // missing minutes
        window('24:00', '25:00'),    // out of range
        window('12:00', '12:00'),    // zero length
        { start: '10:00' },          // no end
        'nonsense'
      ],
      secondMonday: [window('09:00', '10:00')]
    };

    expect(normaliseSchedule(schedule)).toEqual({ mon: [{ start: 540, end: 1080 }] });
  });

  test('returns an empty schedule for non-object input', () => {
    expect(normaliseSchedule(null)).toEqual({});
    expect(normaliseSchedule('weekdays')).toEqual({});
    expect(normaliseSchedule([{ day: 'mon' }])).toEqual({});
  });

  test('hasWindows reports whether any usable window remains', () => {
    expect(hasWindows({})).toBe(false);
    expect(hasWindows({ mon: [] })).toBe(false);
    expect(hasWindows({ mon: [window('09:00', '10:00')] })).toBe(true);
  });
});

describe('isWithinSchedule()', () => {
  test('toggle off → always inside, whatever the schedule says', () => {
    expect(isWithinSchedule(
      settings({ workingHoursEnabled: false, workingHoursSchedule: WEEKDAYS_9_TO_6 }),
      at('2026-08-02T03:00:00-04:00') // Sunday 03:00
    )).toBe(true);
  });

  test('toggle on with an empty schedule → always outside', () => {
    expect(isWithinSchedule(settings(), at('2026-08-04T14:00:00-04:00'))).toBe(false);
  });

  test('toggle on with only invalid windows → outside', () => {
    expect(isWithinSchedule(
      settings({ workingHoursSchedule: { mon: [window('25:00', '26:00')] } }),
      at('2026-08-03T14:00:00-04:00')
    )).toBe(false);
  });

  test('inside a weekday window during the window', () => {
    expect(isWithinSchedule(
      settings({ workingHoursSchedule: WEEKDAYS_9_TO_6 }),
      at('2026-08-04T14:00:00-04:00') // Tuesday 14:00
    )).toBe(true);
  });

  test('outside before the window, at the start it is inside, at the end it is outside', () => {
    const s = settings({ workingHoursSchedule: WEEKDAYS_9_TO_6 });

    expect(isWithinSchedule(s, at('2026-08-04T08:59:00-04:00'))).toBe(false);
    expect(isWithinSchedule(s, at('2026-08-04T09:00:00-04:00'))).toBe(true);
    expect(isWithinSchedule(s, at('2026-08-04T17:59:59-04:00'))).toBe(true);
    expect(isWithinSchedule(s, at('2026-08-04T18:00:00-04:00'))).toBe(false);
  });

  test('honours arbitrary day subsets (weekend-only schedule)', () => {
    const weekend = settings({
      workingHoursSchedule: {
        sun: [window('09:00', '18:00')],
        sat: [window('09:00', '18:00')]
      }
    });

    expect(isWithinSchedule(weekend, at('2026-08-01T12:00:00-04:00'))).toBe(true);  // Saturday
    expect(isWithinSchedule(weekend, at('2026-08-02T12:00:00-04:00'))).toBe(true);  // Sunday
    expect(isWithinSchedule(weekend, at('2026-08-03T12:00:00-04:00'))).toBe(false); // Monday
  });

  test('evaluates per-day window lists independently (lunch break)', () => {
    const s = settings({
      workingHoursSchedule: {
        mon: [window('09:00', '12:00'), window('13:00', '18:00')]
      }
    });

    expect(isWithinSchedule(s, at('2026-08-03T11:00:00-04:00'))).toBe(true);
    expect(isWithinSchedule(s, at('2026-08-03T12:30:00-04:00'))).toBe(false);
    expect(isWithinSchedule(s, at('2026-08-03T14:00:00-04:00'))).toBe(true);
  });

  test('accepts a Date as well as epoch milliseconds', () => {
    const s = settings({ workingHoursSchedule: WEEKDAYS_9_TO_6 });
    const now = new Date('2026-08-04T14:00:00-04:00');

    expect(isWithinSchedule(s, now)).toBe(true);
    expect(isWithinSchedule(s, now.getTime())).toBe(true);
  });

  // ─── Midnight-crossing windows ──────────────────────────────────────────────

  test('a window ending before it starts crosses into the next day', () => {
    const s = settings({
      workingHoursSchedule: { fri: [window('22:00', '06:00')] }
    });

    expect(isWithinSchedule(s, at('2026-08-07T21:59:00-04:00'))).toBe(false); // Friday before
    expect(isWithinSchedule(s, at('2026-08-07T22:00:00-04:00'))).toBe(true);  // Friday 22:00
    expect(isWithinSchedule(s, at('2026-08-07T23:30:00-04:00'))).toBe(true);
    expect(isWithinSchedule(s, at('2026-08-08T00:30:00-04:00'))).toBe(true);  // Saturday 00:30 (spill)
    expect(isWithinSchedule(s, at('2026-08-08T05:59:00-04:00'))).toBe(true);  // Saturday 05:59
    expect(isWithinSchedule(s, at('2026-08-08T06:00:00-04:00'))).toBe(false); // end is exclusive
    expect(isWithinSchedule(s, at('2026-08-08T22:00:00-04:00'))).toBe(false); // Saturday is not scheduled
  });
});

describe('getNextResume()', () => {
  test('toggle off → null (always inside, nothing to resume)', () => {
    expect(getNextResume(settings({ workingHoursEnabled: false }), at('2026-08-02T03:00:00-04:00'))).toBeNull();
  });

  test('empty schedule → null (never inside)', () => {
    expect(getNextResume(settings(), at('2026-08-04T14:00:00-04:00'))).toBeNull();
  });

  test('already inside → null', () => {
    expect(getNextResume(
      settings({ workingHoursSchedule: WEEKDAYS_9_TO_6 }),
      at('2026-08-04T14:00:00-04:00')
    )).toBeNull();
  });

  test('outside on the same day → the next window start', () => {
    expect(getNextResume(
      settings({ workingHoursSchedule: WEEKDAYS_9_TO_6 }),
      at('2026-08-04T08:00:00-04:00') // Tuesday 08:00
    )).toBe(at('2026-08-04T09:00:00-04:00'));
  });

  test('between two windows on the same day → the later window', () => {
    const s = settings({
      workingHoursSchedule: { mon: [window('09:00', '12:00'), window('13:00', '18:00')] }
    });

    expect(getNextResume(s, at('2026-08-03T12:30:00-04:00'))).toBe(at('2026-08-03T13:00:00-04:00'));
  });

  test('after the last window of the week → the next scheduled day', () => {
    expect(getNextResume(
      settings({ workingHoursSchedule: WEEKDAYS_9_TO_6 }),
      at('2026-08-07T19:00:00-04:00') // Friday evening
    )).toBe(at('2026-08-10T09:00:00-04:00')); // Monday
  });

  test('midnight-crossing window → its start tonight', () => {
    const s = settings({ workingHoursSchedule: { fri: [window('22:00', '06:00')] } });

    expect(getNextResume(s, at('2026-08-07T12:00:00-04:00'))).toBe(at('2026-08-07T22:00:00-04:00'));
  });

  test('while a midnight-crossing window is running it is already inside', () => {
    const s = settings({ workingHoursSchedule: { fri: [window('22:00', '06:00')] } });

    expect(getNextResume(s, at('2026-08-08T02:00:00-04:00'))).toBeNull();
  });
});

describe('formatNextResume()', () => {
  test('labels the next resume with the weekday and wall time', () => {
    expect(formatNextResume(
      settings({ workingHoursSchedule: WEEKDAYS_9_TO_6 }),
      at('2026-08-04T08:00:00-04:00')
    )).toBe('Tue 09:00');
  });

  test('uses the override zone for the label', () => {
    // Monday 2026-08-03 23:00 in Sao Paulo (UTC-3) → Tuesday 09:00 there.
    expect(formatNextResume(
      settings({ workingHoursSchedule: WEEKDAYS_9_TO_6, timezoneOverride: SAO_PAULO }),
      at('2026-08-03T23:00:00-03:00')
    )).toBe('Tue 09:00');
  });

  test('null when there is no resume pending', () => {
    expect(formatNextResume(settings({ workingHoursEnabled: false }), Date.now())).toBeNull();
  });
});

describe('timezone override', () => {
  test('evaluates the schedule in the override zone, not the machine zone', () => {
    const ny = settings({ workingHoursSchedule: WEEKDAYS_9_TO_6, timezoneOverride: NY });
    const saoPaulo = settings({ workingHoursSchedule: WEEKDAYS_9_TO_6, timezoneOverride: SAO_PAULO });

    // 13:00 UTC is 09:00 in New York (EDT) and 10:00 in Sao Paulo.
    expect(isWithinSchedule(ny, at('2026-08-04T13:00:00Z'))).toBe(true);
    expect(isWithinSchedule(saoPaulo, at('2026-08-04T13:00:00Z'))).toBe(true);

    // 21:30 UTC is 17:30 in New York (inside) and 18:30 in Sao Paulo (outside).
    expect(isWithinSchedule(ny, at('2026-08-04T21:30:00Z'))).toBe(true);
    expect(isWithinSchedule(saoPaulo, at('2026-08-04T21:30:00Z'))).toBe(false);
  });

  test('clearing the override follows the machine zone', () => {
    const machine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const s = settings({ timezoneOverride: '' });

    expect(resolveTimeZone(s)).toBe(machine);

    // Same instant must agree when the override names the machine zone.
    const instant = at('2026-08-04T14:00:00Z');
    expect(isWithinSchedule(s, instant))
      .toBe(isWithinSchedule(settings({ timezoneOverride: machine }), instant));
  });
});

describe('DST', () => {
  test('spring forward: the resume lands on the new offset (09:00 EDT = 13:00Z)', () => {
    const sunday = { sun: [window('09:00', '17:00')] };

    // 2026-03-08 00:00 EST = 05:00Z; 09:00 that day is EDT (UTC-4).
    expect(formatNextResume(settings({ workingHoursSchedule: sunday }), at('2026-03-08T05:00:00Z')))
      .toBe('Sun 09:00');

    expect(getNextResume(settings({ workingHoursSchedule: sunday }), at('2026-03-08T05:00:00Z')))
      .toBe(at('2026-03-08T09:00:00-04:00'));
  });

  test('spring forward: a window spanning the gap stays one window long', () => {
    const s = settings({ workingHoursSchedule: { sun: [window('01:00', '04:00')] } });

    // 03:30 EDT (07:30Z) is inside; the window ends 04:00 EDT (08:00Z).
    expect(isWithinSchedule(s, at('2026-03-08T07:30:00Z'))).toBe(true);
    expect(isWithinSchedule(s, at('2026-03-08T08:00:00Z'))).toBe(false);
  });

  test('fall back: the resume lands on the new offset (09:00 EST = 14:00Z)', () => {
    const resumeAt = getNextResume(
      settings({ workingHoursSchedule: { sun: [window('09:00', '17:00')] } }),
      at('2026-11-01T05:00:00Z') // 01:00 EDT — the repeated hour
    );
    expect(resumeAt).toBe(at('2026-11-01T09:00:00-05:00'));
  });

  test('a midnight-crossing window across the spring-forward gap ends on the new offset', () => {
    const s = settings({ workingHoursSchedule: { sat: [window('22:00', '06:00')] } });

    // Window: Sat 2026-03-07 22:00 EST (03:00Z) → Sun 06:00 EDT (10:00Z).
    expect(isWithinSchedule(s, at('2026-03-08T09:30:00Z'))).toBe(true);  // 05:30 EDT
    expect(isWithinSchedule(s, at('2026-03-08T10:00:00Z'))).toBe(false); // 06:00 EDT — exclusive
    expect(isWithinSchedule(s, at('2026-03-07T02:59:00Z'))).toBe(false); // before the start
  });
});

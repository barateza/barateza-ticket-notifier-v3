// ─── Popup Schedule ───────────────────────────────────────────────────────────
//
// The popup's working-hours section and its read-only status banner.
//
// The schedule rules live in utils/schedule-service.js; this module only turns
// them into controls and sentences:
//   - the section paints from stored settings and writes back one window per
//     selected day (the data model keeps a per-day list for future multi-window
//     support, the UI exposes one window),
//   - the banner explains silence: why the extension is quiet right now, and
//     when it will resume.
//
// Interface:
//   scheduleBannerText({settings, isSnoozed, now}) — pure: the banner sentence
//   renderScheduleBanner(settings, isSnoozed)      — paint the banner
//   loadWorkingHours(settings)                     — paint the section
//   buildWorkingHoursPatch()                       — read the section → settings patch
//   saveWorkingHours()                             — persist and repaint
//   loadWorkingHoursSection()                      — paint section + banner from storage
//   refreshScheduleBanner()                        — repaint the banner only
// ───────────────────────────────────────────────────────────────────────────────

import Logger from './utils/logger.js';
import * as settingsStore from './utils/settings.js';
import {
  DAY_KEYS,
  DAY_LABELS,
  formatNextResume,
  isWithinSchedule
} from './utils/schedule-service.js';
import { sendToSW, escapeHtml } from './popup-utils.js';

const DEFAULT_START = '09:00';
const DEFAULT_END = '18:00';

// Display order: working week first, weekend last.
const DISPLAY_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const FALLBACK_ZONES = [
  'UTC',
  'America/Sao_Paulo',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Lisbon',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Kolkata',
  'Australia/Sydney'
];

// ─── Banner ───────────────────────────────────────────────────────────────────

/**
 * The banner sentence for a set of settings.
 *
 * Pure. '' means "nothing to say" (the toggle is off, so the extension behaves
 * exactly as it did before working hours existed). Outside working hours the
 * sentence names the next resume; when the schedule has no days it says what to
 * do instead. An active snooze is appended as a second reason, so the banner
 * always explains silence rather than merely reporting it.
 *
 * @param {object} opts
 * @param {object} opts.settings
 * @param {boolean} [opts.isSnoozed]
 * @param {number|Date} [opts.now]
 * @returns {string}
 */
export function scheduleBannerText({ settings, isSnoozed = false, now = Date.now() }) {
  if (!settings?.workingHoursEnabled) return '';

  let text;
  if (isWithinSchedule(settings, now)) {
    text = 'Working hours active';
  } else {
    const resume = formatNextResume(settings, now);
    text = resume
      ? `Outside working hours — resumes ${resume}`
      : 'Outside working hours — select at least one day to activate';
  }

  return isSnoozed ? `${text} · Snoozed — notifications paused` : text;
}

/**
 * Paint the status banner. Read-only: the toggle lives in the settings section.
 *
 * @param {object} settings
 * @param {boolean} [isSnoozed]
 * @returns {string} the rendered text ('' when hidden)
 */
export function renderScheduleBanner(settings, isSnoozed = false) {
  const banner = document.getElementById('scheduleBanner');
  const text = scheduleBannerText({ settings, isSnoozed });

  if (banner) {
    banner.textContent = text;
    banner.classList.toggle('hidden', text === '');
    banner.classList.toggle('is-outside', text.startsWith('Outside working hours'));
  }
  return text;
}

/** Repaint the banner from storage (settings + live snooze state). */
export async function refreshScheduleBanner() {
  const settings = await settingsStore.load();
  const status = await sendToSW({ action: 'getSnoozeStatus' });
  return renderScheduleBanner(settings, Boolean(status?.isSnoozed));
}

// ─── Section painting ─────────────────────────────────────────────────────────

/**
 * Paint the working-hours controls from stored settings.
 *
 * @param {object} settings
 */
export function loadWorkingHours(settings) {
  const enabled = settings?.workingHoursEnabled === true;
  const schedule = settings?.workingHoursSchedule || {};

  const toggle = document.getElementById('workingHoursEnabled');
  if (toggle) toggle.checked = enabled;

  document.querySelectorAll('.working-day').forEach((checkbox) => {
    checkbox.checked = Array.isArray(schedule[checkbox.value]) && schedule[checkbox.value].length > 0;
  });

  const first = firstWindow(schedule);
  const start = document.getElementById('workingHoursStart');
  const end = document.getElementById('workingHoursEnd');
  if (start) start.value = first?.start || DEFAULT_START;
  if (end) end.value = first?.end || DEFAULT_END;

  populateTimeZones(settings?.timezoneOverride || '');
  updateWorkingHoursHint(settings);
}

/** Paint section and banner from storage. */
export async function loadWorkingHoursSection() {
  const settings = await settingsStore.load();
  loadWorkingHours(settings);
  const status = await sendToSW({ action: 'getSnoozeStatus' });
  return renderScheduleBanner(settings, Boolean(status?.isSnoozed));
}

function firstWindow(schedule) {
  for (const day of DAY_KEYS) {
    const windows = schedule?.[day];
    if (Array.isArray(windows) && windows.length > 0) return windows[0];
  }
  return null;
}

/**
 * Fill the timezone select: an "auto" option for the machine zone, then every
 * zone the platform knows. A stored override that is not in the list (an older
 * or hand-edited name) is added so it stays selected.
 *
 * @param {string} [selected]
 */
export function populateTimeZones(selected = '') {
  const select = document.getElementById('timezoneOverride');
  if (!select) return;

  const machine = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zones = supportedZones();
  if (selected && !zones.includes(selected)) zones.unshift(selected);

  const option = (value, label) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
  select.innerHTML = [
    option('', `Auto (machine: ${machine})`),
    ...zones.map((zone) => option(zone, zone))
  ].join('');
  select.value = selected;
}

function supportedZones() {
  try {
    if (typeof Intl.supportedValuesOf === 'function') {
      return [...Intl.supportedValuesOf('timeZone')];
    }
  } catch {
    // fall through to the curated list
  }
  return [...FALLBACK_ZONES];
}

function updateWorkingHoursHint(settings) {
  const hint = document.getElementById('workingHoursHint');
  if (!hint) return;

  // Enabled with no days selected behaves as always off-hours; the hint says
  // why, and the banner repeats it (the settings hint is the actionable one).
  const hasDays = dayCheckboxesEnabled();
  hint.classList.toggle('hidden', !(settings?.workingHoursEnabled && !hasDays));
}

function dayCheckboxesEnabled() {
  return [...document.querySelectorAll('.working-day')].some((checkbox) => checkbox.checked);
}

// ─── Section → settings ───────────────────────────────────────────────────────

/**
 * Read the controls into a settings patch.
 *
 * One window is exposed for every selected day; the data model stores a list
 * per day so multi-window support needs no migration later. Unselected days are
 * dropped. An empty or malformed time falls back to the default boundary.
 *
 * @returns {object|null} null when the section is not in this document
 */
export function buildWorkingHoursPatch() {
  const toggle = document.getElementById('workingHoursEnabled');
  if (!toggle) return null;

  const days = [...document.querySelectorAll('.working-day')]
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => checkbox.value);

  const start = sanitiseTime(document.getElementById('workingHoursStart')?.value, DEFAULT_START);
  const end = sanitiseTime(document.getElementById('workingHoursEnd')?.value, DEFAULT_END);

  const workingHoursSchedule = {};
  for (const day of days) {
    workingHoursSchedule[day] = [{ start, end }];
  }

  const timezoneSelect = document.getElementById('timezoneOverride');

  return {
    workingHoursEnabled: toggle.checked,
    workingHoursSchedule,
    timezoneOverride: timezoneSelect ? timezoneSelect.value : ''
  };
}

function sanitiseTime(value, fallback) {
  return /^\d{2}:\d{2}$/.test(value || '') ? value : fallback;
}

/**
 * Persist the section, then repaint the hint and the banner to match.
 *
 * @returns {Promise<object|null>} the complete settings after the save
 */
export async function saveWorkingHours() {
  const patch = buildWorkingHoursPatch();
  if (!patch) return null;

  try {
    const settings = await settingsStore.patch(patch);
    updateWorkingHoursHint(settings);

    const status = await sendToSW({ action: 'getSnoozeStatus' });
    renderScheduleBanner(settings, Boolean(status?.isSnoozed));
    return settings;
  } catch (error) {
    Logger.error('Error saving working hours:', error);
    return null;
  }
}

// Exported for the settings UI to keep the day labels in sync with the model.
export { DISPLAY_DAYS, DAY_LABELS };

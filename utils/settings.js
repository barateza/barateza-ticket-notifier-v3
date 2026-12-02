// ─── Settings ─────────────────────────────────────────────────────────────────
//
// The one module that owns the settings object: its defaults, its migration, and
// every read/write of chrome.storage.local.settings.
//
// Both execution contexts import it — the service worker (install migration,
// debug-mode wiring) and the popup (settings UI) — so "what is the default for
// X?" has exactly one answer instead of one per file.
//
// Interface (5 exports):
//   DEFAULTS                 — frozen baseline settings object
//   migrate(stored)          — pure: stored value (or null) → complete settings
//   needsMigration(stored)   — pure: true when stored is absent or missing keys
//   load()                   — complete settings, read from storage
//   patch(partial)           — merge a partial update into storage, return result
//
// The custom-sound rule also lives here: replacing customSoundUrl invalidates the
// resolved customSoundMp3, because that MP3 was resolved from the old page. The
// rule is skipped when the caller supplies a new customSoundMp3 in the same patch
// (that is the "Fetch" flow, which resolves url → mp3 in one step).
//
// Unknown keys already in storage are carried through rather than dropped, so a
// settings object written by a different extension version survives a round trip.

import { getLocal, setLocal } from './storage-service.js';
import { DEFAULT_TICKET_FIELDS } from './ticket-fields.js';

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULTS = Object.freeze({
  checkInterval: 1,           // 1-15 minutes
  soundEnabled: true,
  notificationEnabled: true,
  darkMode: false,
  debugMode: false,
  customSoundEnabled: false,  // use myinstants MP3 instead of beep
  customSoundUrl: '',         // myinstants.com page URL
  customSoundMp3: '',         // resolved MP3 URL
  workingHoursEnabled: false, // opt-in working-hours schedule
  workingHoursSchedule: Object.freeze({}), // day key → [{ start: '09:00', end: '18:00' }]
  timezoneOverride: '',       // '' = follow the machine's timezone
  notificationFields: DEFAULT_TICKET_FIELDS // ticket fields notification rows show
});

const KEYS = Object.keys(DEFAULTS);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// ─── Migration ────────────────────────────────────────────────────────────────

/**
 * A mutable copy of DEFAULTS.
 *
 * Nested values are copied rather than shared: DEFAULTS is frozen, so handing
 * its array/object to a caller would make every settings object in the tab
 * alias the same baseline (a push on one would throw — or, worse, leak into
 * every other read).
 *
 * @returns {object}
 */
function freshDefaults() {
  return {
    ...DEFAULTS,
    workingHoursSchedule: {},
    notificationFields: [...DEFAULTS.notificationFields]
  };
}

/**
 * Complete a stored settings object against DEFAULTS.
 * Pure — no storage access.
 *
 * The merge is data-driven: adding a key to DEFAULTS is the whole migration.
 * Stored values always win; only missing keys are filled. Nested values are
 * shape-checked first, because a corrupted value (a string where the schedule
 * object belongs) must not crash the popup or the schedule evaluator.
 *
 * @param {object|null|undefined} stored
 * @returns {object} settings with every DEFAULTS key present
 */
export function migrate(stored) {
  const base = freshDefaults();
  if (!isPlainObject(stored)) return base;

  const settings = { ...base, ...stored };
  if (!isPlainObject(stored.workingHoursSchedule)) {
    settings.workingHoursSchedule = base.workingHoursSchedule;
  }
  if (!Array.isArray(stored.notificationFields)) {
    settings.notificationFields = base.notificationFields;
  }
  return settings;
}

/**
 * Whether a stored settings object is absent or missing any DEFAULTS key.
 * Callers use this to avoid writing on every extension update.
 *
 * @param {object|null|undefined} stored
 * @returns {boolean}
 */
export function needsMigration(stored) {
  if (!isPlainObject(stored)) return true;
  return KEYS.some((key) => !(key in stored));
}

// ─── Read / Write ─────────────────────────────────────────────────────────────

/**
 * Read settings from storage, completed against DEFAULTS.
 * Never rejects — getLocal resolves to {} on a read error.
 *
 * @returns {Promise<object>}
 */
export async function load() {
  const { settings } = await getLocal(['settings']);
  return migrate(settings);
}

/**
 * Merge a partial settings update into storage.
 * Rejects if the write fails (caller decides how to surface it).
 *
 * @param {object} partial — fields to change
 * @returns {Promise<object>} the complete settings object after the merge
 */
export async function patch(partial) {
  const stored = await load();
  const next = { ...stored, ...partial };

  const urlChanged =
    'customSoundUrl' in partial &&
    partial.customSoundUrl !== stored.customSoundUrl;
  if (urlChanged && !('customSoundMp3' in partial)) {
    next.customSoundMp3 = '';
  }

  await setLocal({ settings: next });
  return next;
}

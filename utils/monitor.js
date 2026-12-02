// ─── Monitor ──────────────────────────────────────────────────────────────────
//
// Orchestrates the Zendesk ticket monitoring cycle: alarm management,
// polling dispatch, and badge updates.
// Delegates the fetch/parse/compare loop to utils/poller.js.
//
// Exported API (4 functions):
//   startMonitoring()   — creates the periodic alarm and runs an initial tick
//   handleAlarmTick()   — called by background.js when ticketCheck alarm fires
//   runTick()           — one schedule-gated cycle: pause, re-baseline, poll
//   updateBadge()       — updates the extension icon badge
// ───────────────────────────────────────────────────────────────────────────────

import Logger from './logger.js';
import * as snoozeService from './snooze-service.js';
import * as rateLimitService from './rate-limit-service.js';
import { getSession, setSession, getLocal } from './storage-service.js';
import * as scheduleService from './schedule-service.js';
import { checkAllEndpoints, getAllCounts, resetAllCounts } from './poller.js';

// Session flag: the schedule verdict of the previous tick. The off→on edge of
// this flag is what triggers the baseline reset.
const SCHEDULE_STATE_KEY = 'workingHoursWasInside';

// ─── Start Monitoring ─────────────────────────────────────────────────────────

export async function startMonitoring() {
  Logger.info('Starting Zendesk monitoring');
  if (rateLimitService.isLimited()) {
    rateLimitService.rescheduleIfLimited();
    return;
  }

  const { settings } = await getLocal(['settings']);
  const interval = settings?.checkInterval || 1;

  await chrome.alarms.create('ticketCheck', {
    periodInMinutes: Math.max(1, interval)
  });

  Logger.info(`Monitoring alarm created with ${Math.max(1, interval)} minute interval`);

  // Initial check + badge update, gated by the working-hours schedule
  await runTick();
}

// ─── Alarm Tick ───────────────────────────────────────────────────────────────
// ─── Schedule-Gated Tick ──────────────────────────────────────────────────────

/**
 * One monitoring cycle, and the only path that polls outside a manual refresh.
 *
 * Outside working hours it skips all endpoint work — no Zendesk traffic, no
 * notifications, no badge change — and records the verdict for the next tick.
 * The first tick after the schedule resumes sees the off→on edge, drops every
 * stored count, and polls: that poll records each monitor silently, exactly as
 * a brand-new monitor would (ADR-0001).
 *
 * Snooze is deliberately absent here: it is an independent gate that suppresses
 * notifications inside the poller, so working hours never clear it.
 *
 * @returns {Promise<{skipped: boolean}>}
 */
export async function runTick() {
  const { settings } = await getLocal(['settings']);
  const inside = scheduleService.isWithinSchedule(settings);

  if (!inside) {
    await recordScheduleState(false);
    Logger.info('Outside working hours — skipping the ticket check');
    return { skipped: true };
  }

  const previous = await getSession([SCHEDULE_STATE_KEY]);
  if (previous[SCHEDULE_STATE_KEY] === false) {
    await resetCountsQuietly();
    Logger.info('Working hours resumed — re-baselining ticket counts');
  }
  await recordScheduleState(true);

  await checkAllEndpoints();
  await updateBadge();
  return { skipped: false };
}

/**
 * Persist the schedule verdict for the next tick.
 *
 * A failed write must not abort the tick: the state is advisory (it only drives
 * the baseline reset), while the poll itself is the job. Losing it means the
 * next tick may treat an already-running period as fresh and record silently
 * once more — a missed notification is far cheaper than a dead monitoring loop.
 */
async function recordScheduleState(inside) {
  try {
    await setSession({ [SCHEDULE_STATE_KEY]: inside });
  } catch (error) {
    Logger.error('Failed to persist the working-hours state:', error);
  }
}

/**
 * Drop the stored counts, tolerating a storage failure. Without the reset the
 * first on-hours poll would notify about everything that accumulated off-hours;
 * with a broken write for the counts themselves, that cannot be avoided.
 */
async function resetCountsQuietly() {
  try {
    await resetAllCounts();
  } catch (error) {
    Logger.error('Failed to re-baseline ticket counts:', error);
  }
}

// ─── Alarm Tick ───────────────────────────────────────────────────────────────
export async function handleAlarmTick() {
  if (rateLimitService.isLimited()) {
    Logger.info('Skipping ticket check due to active Zendesk rate limiting');
    return;
  }
  const { isEnabled } = await getSession(['isEnabled']);
  if (isEnabled !== false) {
    await runTick();
  }
}

// ─── Badge ────────────────────────────────────────────────────────────────────

export async function updateBadge() {
  const counts = await getAllCounts();
  const totalCount = counts.reduce((sum, [, count]) => sum + count, 0);

  if (await snoozeService.isSnoozed()) {
    await chrome.action.setBadgeText({ text: '⏰' });
    await chrome.action.setBadgeBackgroundColor({ color: '#F39C12' });
  } else {
    await chrome.action.setBadgeText({
      text: totalCount > 0 ? totalCount.toString() : ''
    });
    await chrome.action.setBadgeBackgroundColor({
      color: totalCount > 0 ? '#FF6B6B' : '#4ECDC4'
    });
  }
}

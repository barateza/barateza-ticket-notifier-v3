// ─── NotificationManager ─────────────────────────────────────────────────────────
//
// Encapsulates notification creation, sound playback, notification-to-URL
// mapping, and click handling. Background calls one function: notify().
//
// Interface (1 public method):
//   notify({ endpointName, newTickets, totalCount, endpointUrl, clickUrl,
//            tickets, settings })
// The notification is a `list` of the newest tickets when the poller supplied
// any, and the legacy count-only `basic` otherwise.
//
// Internal:
//   playSound()         — creates offscreen document, sends beep message
//   createNotification() — chrome.notifications.create + URL map persistence
//   click handler        — chrome.notifications.onClicked lookup + navigate

import Logger from './logger.js';
import { getSession, setSession } from './storage-service.js';
import { playAudio } from './offscreen-document.js';
import { formatTicket } from './ticket-fields.js';
// Last-resort click target, used only when a notification has no mapped URL at
// all. Provider-specific fallbacks arrive via notify()'s providerFallbackUrl,
// which each adapter supplies through fallbackDashboardUrl().
const DEFAULT_DASHBOARD_URL = 'https://cpanel.zendesk.com/agent/dashboard';

// ─── Notification History (session storage) ────────────────────────────────────

const HISTORY_KEY = 'notificationHistory';

async function getHistory() {
  const { [HISTORY_KEY]: history } = await getSession([HISTORY_KEY]);
  return Array.isArray(history) ? history : [];
}

async function saveHistory(history) {
  await setSession({ [HISTORY_KEY]: history });
}

/**
 * Return unacknowledged notifications, newest first.
 */
export async function getPendingNotifications() {
  const history = await getHistory();
  return history.filter(n => !n.acknowledged).reverse();
}

/**
 * Mark a notification as acknowledged and clear its Chrome notification.
 * If the notification has already been cleared (chrome.notifications.clear
 * is safe to call on non-existent IDs) this still removes it from the queue.
 */
export async function acknowledgeNotification(notificationId) {
  const history = await getHistory();
  const idx = history.findIndex(n => n.id === notificationId);
  if (idx !== -1) {
    history[idx].acknowledged = true;
    await saveHistory(history);
  }
  // Clear the Chrome notification regardless
  chrome.notifications.clear(notificationId);
}

/**
 * Acknowledge all pending notifications at once.
 */
export async function acknowledgeAllNotifications() {
  const history = await getHistory();
  const pendingIds = [];
  for (const n of history) {
    if (!n.acknowledged) {
      n.acknowledged = true;
      pendingIds.push(n.id);
    }
  }
  await saveHistory(history);
  for (const id of pendingIds) {
    chrome.notifications.clear(id);
  }
}

// ─── Notification Map (session storage) ────────────────────────────────────────

async function getNotificationMap() {
  const { notificationEndpointMap } = await getSession(['notificationEndpointMap']);
  return new Map(Array.isArray(notificationEndpointMap) ? notificationEndpointMap : []);
}

async function saveNotificationMap(map) {
  await setSession({ notificationEndpointMap: Array.from(map.entries()) });
}

// ─── Sound ─────────────────────────────────────────────────────────────────────

async function playSound(settings) {
  try {
    const playOptions = { volume: 0.3 };

    if (settings?.customSoundEnabled && settings?.customSoundMp3) {
      playOptions.type = 'mp3';
      playOptions.url = settings.customSoundMp3;
      Logger.info('Playing custom sound:', settings.customSoundMp3);
    } else {
      playOptions.type = 'beep';
    }

    // The offscreen document singleton lives in utils/offscreen-document.js,
    // shared with the popup's "test sound" action.
    await playAudio(playOptions);
    Logger.info('Played notification sound');
  } catch (error) {
    Logger.error('Error playing sound:', error);
  }
}

// ─── Notification Click Handler ────────────────────────────────────────────────

function handleNotificationClick(notificationId) {
  // Use an IIFE so the listener doesn't need to be async
  (async () => {
    Logger.info('Notification clicked:', notificationId);

    const notifMap = await getNotificationMap();
    const mapped = notifMap.get(notificationId);

    if (mapped) {
      // Values may be a plain URL string (legacy) or {url, fallback} (current).
      const url = typeof mapped === 'string' ? mapped : mapped.url;
      const fallback = typeof mapped === 'string' ? undefined : mapped.fallback;
      chrome.tabs.create({ url: url || fallback || DEFAULT_DASHBOARD_URL });
      notifMap.delete(notificationId);
      await saveNotificationMap(notifMap);
    } else {
      chrome.tabs.create({
        url: DEFAULT_DASHBOARD_URL
      });
    }
    chrome.notifications.clear(notificationId);
  })();
}

// ─── Exported API ──────────────────────────────────────────────────────────────

/**
 * Initialise the notification manager — registers the click handler.
 * Call once on background startup.
 */
export function init() {
  chrome.notifications.onClicked.addListener(handleNotificationClick);
}

/**
 * Send a notification for new ticket events.
 * Handles sound playback, notification creation,
 * and URL mapping persistence.
 *
 * @param {object} opts
 * @param {number|string} opts.endpointId
 * @param {string} opts.endpointName
 * @param {number} opts.newTickets
 * @param {number} opts.totalCount
 * @param {string} opts.endpointUrl
 * @param {string} [opts.providerLabel] — e.g. "Zendesk" / "Jira" (defaults to Zendesk)
 * @param {string} [opts.providerFallbackUrl] — click fallback for this provider
 * @param {object} opts.settings
 */
export async function notify({
  endpointId,
  endpointName,
  newTickets,
  totalCount,
  endpointUrl,
  clickUrl,
  tickets = [],
  providerLabel = 'Zendesk',
  providerFallbackUrl,
  settings
}) {
  Logger.info(`New tickets detected: ${newTickets} new tickets in ${endpointName}`);

  // One sound per notification, however many tickets it names.
  if (settings && settings.soundEnabled) {
    await playSound(settings);
  }

  // Show browser notification
  if (settings && settings.notificationEnabled) {
    const notificationId = `ticket-notification-${endpointId}-${Date.now()}`;
    const listed = Array.isArray(tickets) ? tickets : [];
    const notificationOptions = buildNotificationOptions({
      providerLabel,
      endpointName,
      newTickets,
      totalCount,
      tickets: listed,
      fields: settings.notificationFields
    });

    // Persist notification → URL mapping in session storage
    const notifMap = await getNotificationMap();
    notifMap.set(notificationId, {
      // The newest named ticket when there is one; the search URL otherwise.
      url: clickUrl || endpointUrl,
      fallback: providerFallbackUrl
    });
    await saveNotificationMap(notifMap);

    // Persist notification in history for the popup queue, tickets included so
    // the queue can offer a per-ticket click (a Chrome click is single-target).
    const history = await getHistory();
    history.push({
      id: notificationId,
      endpointName,
      newTickets,
      totalCount,
      endpointUrl,
      tickets: listed,
      timestamp: Date.now(),
      acknowledged: false
    });
    // Keep max 50 entries to avoid quota issues
    if (history.length > 50) history.splice(0, history.length - 50);
    await saveHistory(history);

    await chrome.notifications.create(notificationId, notificationOptions);
  }
}

/**
 * The Chrome notification payload.
 *
 * With tickets to name, the notification is a `list` whose rows render the
 * user's selected fields in fixed order, plus the total count. Without any, it
 * falls back to the legacy count-only `basic` notification and a search-URL
 * click: the count is the primary signal and must survive a response that
 * carries no usable results (ADR-0003).
 *
 * @returns {object} chrome.notifications.NotificationOptions
 */
function buildNotificationOptions({ providerLabel, endpointName, newTickets, totalCount, tickets, fields }) {
  const title = `New ${providerLabel} Tickets: ${endpointName}`;

  if (tickets.length === 0) {
    return {
      type: 'basic',
      iconUrl: 'icons/icon48.png',
      title,
      message: `${newTickets} new ticket(s)\nTotal: ${totalCount} tickets`,
      priority: 2
    };
  }

  return {
    type: 'list',
    iconUrl: 'icons/icon48.png',
    title,
    message: `${newTickets} new ticket(s) · Total: ${totalCount} tickets`,
    items: tickets.map((ticket) => ({
      title: formatTicket(ticket, fields) || 'Ticket',
      message: ''
    })),
    priority: 2
  };
}

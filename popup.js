// Zendesk Ticket Monitor - Popup Script
// Handles user interface interactions and settings management

import Logger from './utils/logger.js';
import * as settingsStore from './utils/settings.js';
import {
    sendToSW,
    callSW,
    hideLoading,
    showError,
    showSuccess,
    escapeHtml
} from './popup-utils.js';
import {
    showSnoozeModal,
    hideSnoozeModal,
    handleConfirmSnooze,
    handleCancelSnooze,
    updateSnoozeStatus,
    startSnoozeTimer,
    stopSnoozeTimer
} from './popup-snooze.js';
import { loadSettings, saveSettings, loadJiraCredentials, saveJiraCredentials } from './popup-settings.js';
import { formatTicket } from './utils/ticket-fields.js';
import {
    checkForUpdates,
    isNewerVersion
} from './popup-updates.js';
import {
    loadEndpoints,
    handleTestEndpoint,
    testEndpoint,
    handleExportEndpoints,
    handleImportEndpoints,
    handleImportFileSelected,
    showAddEndpointModal,
    hideAddEndpointModal,
    handleSaveEndpoint,
    toggleEndpoint,
    deleteEndpoint,
    reindexEndpointElements,
    updateProviderDetection
} from './popup-endpoints.js';
import {
    loadWorkingHoursSection,
    saveWorkingHours,
    refreshScheduleBanner
} from './popup-schedule.js';

// Re-export sub-module functions for backward compatibility with tests
export {
    loadNotifications,
    showSnoozeModal,
    hideSnoozeModal,
    handleConfirmSnooze,
    handleCancelSnooze,
    updateSnoozeStatus,
    startSnoozeTimer,
    stopSnoozeTimer,
    loadSettings,
    saveSettings,
    loadJiraCredentials,
    saveJiraCredentials,
    loadEndpoints,
    handleTestEndpoint,
    testEndpoint,
    handleExportEndpoints,
    handleImportEndpoints,
    handleImportFileSelected,
    showAddEndpointModal,
    hideAddEndpointModal,
    handleSaveEndpoint,
    toggleEndpoint,
    deleteEndpoint,
    reindexEndpointElements,
    updateProviderDetection,
    checkForUpdates,
    isNewerVersion,
    handleFetchSound,
    handleTestSound,
    handleCustomSoundEnabledChange
};

// ─── Custom Sound ────────────────────────────────────────────────────────────

async function handleCustomSoundEnabledChange() {
    const enabled = document.getElementById('customSoundEnabled').checked;
    document.getElementById('customSoundUrl').disabled = !enabled;
    document.getElementById('fetchSoundBtn').disabled = !enabled;
    if (!enabled) {
        document.getElementById('soundName').textContent = '';
        document.getElementById('testSoundBtn').classList.add('hidden');
    }
    await saveSettings();
}

async function handleFetchSound() {
    const url = document.getElementById('customSoundUrl').value.trim();
    if (!url) {
        showError('Please enter a myinstants.com URL');
        return;
    }

    const btn = document.getElementById('fetchSoundBtn');
    const originalText = btn.innerHTML;
    btn.innerHTML = '⏳...';
    btn.disabled = true;

    try {
        const response = await sendToSW({ action: 'resolveSoundUrl', myinstantsUrl: url });
        if (response?.success) {
            // Record the page URL and its resolved MP3 as one patch — the Settings
            // module owns the storage shape and the URL→MP3 invalidation rule.
            await settingsStore.patch({
                customSoundUrl: url,
                customSoundMp3: response.mp3Url
            });

            document.getElementById('soundName').textContent = `🎵 ${response.soundName}`;
            document.getElementById('testSoundBtn').classList.remove('hidden');
            showSuccess(`Sound fetched: ${response.soundName}`);
        } else {
            showError(response?.error || 'Failed to fetch sound');
        }
    } catch (error) {
        Logger.error('Error fetching sound:', error);
        showError('Failed to fetch sound');
    } finally {
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
}

async function handleTestSound() {
    const settings = await settingsStore.load();
    if (!settings.customSoundMp3) {
        showError('No custom sound configured — fetch one first');
        return;
    }

    const btn = document.getElementById('testSoundBtn');
    const originalText = btn.innerHTML;
    btn.innerHTML = '🔊...';
    btn.disabled = true;

    try {
        const response = await sendToSW({ action: 'playTestSound', mp3Url: settings.customSoundMp3 });
        if (!response?.success) {
            showError(response?.error || 'Failed to play test sound');
        }
    } catch (error) {
        Logger.error('Error playing test sound:', error);
        showError('Failed to play test sound');
    } finally {
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
}

// ─── Notification Queue ────────────────────────────────────────────────────────

async function loadNotifications() {
    const list = document.getElementById('notificationsList');
    const badge = document.getElementById('notifCount');
    const clearBtn = document.getElementById('clearAllNotifBtn');

    // Guard: DOM elements may not exist in test environments
    if (!list) return;

    const response = await sendToSW({ action: 'getNotifications' });
    const notifications = response?.notifications || [];

    if (notifications.length === 0) {
        list.innerHTML = '<div class="notifications-empty">No new notifications</div>';
        badge.textContent = '';
        clearBtn.classList.add('hidden');
        return;
    }

    // The queue renders the same field selection as the notification itself.
    const { notificationFields } = await settingsStore.load();

    badge.textContent = notifications.length;
    clearBtn.classList.remove('hidden');
    list.innerHTML = '';

    for (const n of notifications) {
        const time = new Date(n.timestamp).toLocaleTimeString();
        const item = document.createElement('div');
        item.className = 'notification-item';

        // The Chrome notification can only open its newest ticket; the queue is
        // our own UI, so every listed ticket is a click target.
        const ticketRows = (Array.isArray(n.tickets) ? n.tickets : [])
            .map((ticket) => {
                const label = escapeHtml(formatTicket(ticket, notificationFields) || 'Ticket');
                const url = escapeHtml(ticket.url || n.endpointUrl);
                return `<button type="button" class="notif-ticket" data-ticket-url="${url}">${label}</button>`;
            })
            .join('');

        item.innerHTML = `
            <div class="notif-info">
                <div class="notif-endpoint">${escapeHtml(n.endpointName)}</div>
                <div class="notif-detail">+${n.newTickets} new · ${n.totalCount} total</div>
                ${ticketRows ? `<div class="notif-tickets">${ticketRows}</div>` : ''}
                <div class="notif-time">${time}</div>
            </div>
            <button class="notif-dismiss-btn" data-notif-id="${escapeHtml(n.id)}">Dismiss</button>
        `;

        item.querySelectorAll('.notif-ticket').forEach((button) => {
            button.addEventListener('click', () => {
                chrome.tabs.create({ url: button.dataset.ticketUrl });
            });
        });

        item.querySelector('.notif-dismiss-btn').addEventListener('click', async (e) => {
            const id = e.target.dataset.notifId;
            await sendToSW({ action: 'acknowledgeNotification', notificationId: id });
            await loadNotifications();
        });
        list.appendChild(item);
    }
}

// ─── Manual Refresh ────────────────────────────────────────────────────────────

export async function handleRefreshNow() {
    const btn = document.getElementById('refreshBtn');
    const originalText = btn.innerHTML;
    btn.innerHTML = '<span class="btn-icon">⏳</span> Checking...';
    btn.disabled = true;

    // No generic errorMessage: the service worker explains a refusal (off-hours
    // with the next resume, or the 30-second throttle) and that text is the
    // useful one to show.
    const response = await callSW('refreshNow', {}, {
        successMessage: 'Manual refresh completed'
    });
    if (response?.success) {
        await updateStatus();
        await loadNotifications();
    }
    btn.innerHTML = originalText;
    btn.disabled = false;
    updateLastCheckTime();
}

// ─── Monitoring Toggle ─────────────────────────────────────────────────────────

export async function handleToggleMonitoring() {
    const btn = document.getElementById('toggleBtn');
    const isEnabled = btn.dataset.enabled === 'true';
    const newState = !isEnabled;

    const response = await callSW('toggleEnabled', { enabled: newState }, {
        successMessage: `Monitoring ${newState ? 'resumed' : 'paused'}`,
        errorMessage: 'Failed to toggle monitoring'
    });
    if (response?.success) {
        btn.dataset.enabled = newState.toString();
        btn.innerHTML = newState ?
            '<span class="btn-icon">⏸️</span> Pause' :
            '<span class="btn-icon">▶️</span> Resume';
        await updateStatus();
    }
}

// ─── Status Display ────────────────────────────────────────────────────────────

async function updateStatus() {
    try {
        const response = await sendToSW({ action: 'getStatus' });

        if (response) {
            const statusDot = document.querySelector('.status-dot');
            const statusText = document.getElementById('statusText');
            const toggleBtn = document.getElementById('toggleBtn');

            if (response.enabled) {
                statusDot.classList.remove('paused');
                statusText.textContent = 'Monitoring';
                toggleBtn.innerHTML = '<span class="btn-icon">⏸️</span> Pause';
                toggleBtn.dataset.enabled = 'true';
            } else {
                statusDot.classList.add('paused');
                statusText.textContent = 'Paused';
                toggleBtn.innerHTML = '<span class="btn-icon">▶️</span> Resume';
                toggleBtn.dataset.enabled = 'false';
            }
        }
    } catch (error) {
        Logger.error('Error updating status:', error);
    }
}

// ─── Last Check Time ───────────────────────────────────────────────────────────

function updateLastCheckTime() {
    const lastCheckElement = document.getElementById('lastCheck');
    const now = new Date();
    lastCheckElement.textContent = `Last check: ${now.toLocaleTimeString()}`;
}

// ─── Initialization ────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
    Logger.info('Popup loaded');

    try {
        // Initialize UI
        await loadSettings();
        await loadEndpoints();
        await loadNotifications();
        await updateStatus();
        await updateSnoozeStatus();
        await loadWorkingHoursSection();
        await loadJiraCredentials();
    } catch (error) {
        Logger.error('Error initializing popup:', error);
    } finally {
        // Ensure loading indicator is hidden
        hideLoading();
    }

    // Set up event listeners
    setupEventListeners();

    // Update last check time
    updateLastCheckTime();

    // Start snooze timer to update remaining time display
    startSnoozeTimer();

    // Set app version from manifest
    try {
        const manifest = chrome.runtime.getManifest();
        if (manifest && manifest.version) {
            const appVersionEl = document.getElementById('appVersion');
            appVersionEl.textContent = `v${manifest.version}`;
        }

        // Check for updates
        checkForUpdates();
    } catch (e) {
        Logger.error('Failed to get manifest version', e);
    }
});

// Set up all event listeners
function setupEventListeners() {
    // Control buttons
    document.getElementById('refreshBtn').addEventListener('click', handleRefreshNow);
    document.getElementById('toggleBtn').addEventListener('click', handleToggleMonitoring);
    document.getElementById('snoozeBtn').addEventListener('click', showSnoozeModal);

    // Settings
    document.getElementById('soundEnabled').addEventListener('change', saveSettings);
    document.getElementById('notificationEnabled').addEventListener('change', saveSettings);
    document.getElementById('checkInterval').addEventListener('change', saveSettings);
    document.getElementById('darkMode').addEventListener('change', saveSettings);
    document.getElementById('debugMode').addEventListener('change', saveSettings);

    // Custom sound
    document.getElementById('customSoundEnabled').addEventListener('change', handleCustomSoundEnabledChange);
    document.getElementById('fetchSoundBtn').addEventListener('click', handleFetchSound);
    document.getElementById('testSoundBtn').addEventListener('click', handleTestSound);

    // Endpoint management
    document.getElementById('addEndpointBtn').addEventListener('click', showAddEndpointModal);
    document.getElementById('closeModal').addEventListener('click', hideAddEndpointModal);
    document.getElementById('cancelEndpoint').addEventListener('click', hideAddEndpointModal);
    document.getElementById('saveEndpoint').addEventListener('click', handleSaveEndpoint);
    document.getElementById('testEndpoint').addEventListener('click', handleTestEndpoint);
    document.getElementById('exportEndpointsBtn').addEventListener('click', handleExportEndpoints);
    document.getElementById('importEndpointsBtn').addEventListener('click', handleImportEndpoints);
    document.getElementById('importFileInput').addEventListener('change', handleImportFileSelected);

    // Live provider detection in the add-monitor modal
    document.getElementById('endpointUrl').addEventListener('input', (e) => {
        updateProviderDetection(e.target.value.trim());
    });

    // Jira credentials — save when a field loses focus (per-keystroke saves
    // would rebuild the rows and destroy the focused input)
    const jiraCredentialsList = document.getElementById('jiraCredentialsList');
    if (jiraCredentialsList) {
        jiraCredentialsList.addEventListener('change', () => {
            saveJiraCredentials();
        });
    }

    // Snooze management
    document.getElementById('closeSnoozeModal').addEventListener('click', hideSnoozeModal);
    document.getElementById('cancelSnooze').addEventListener('click', hideSnoozeModal);
    document.getElementById('confirmSnooze').addEventListener('click', async () => {
        await handleConfirmSnooze();
        // A snooze is a second reason for silence; the banner names both.
        await refreshScheduleBanner();
    });
    document.getElementById('cancelSnoozeBtn').addEventListener('click', async () => {
        await handleCancelSnooze();
        await refreshScheduleBanner();
    });

    // Working hours — one change handler for the whole section (toggle, days,
    // times, timezone): every control writes the same settings patch.
    const workingHoursSection = document.getElementById('workingHoursSection');
    if (workingHoursSection) {
        workingHoursSection.addEventListener('change', () => {
            saveWorkingHours();
        });
    }

    // Close modal when clicking outside
    document.getElementById('addEndpointModal').addEventListener('click', (e) => {
        if (e.target.id === 'addEndpointModal') {
            hideAddEndpointModal();
        }
    });
    document.getElementById('snoozeModal').addEventListener('click', (e) => {
        if (e.target.id === 'snoozeModal') {
            hideSnoozeModal();
        }
    });

    // Notification queue
    document.getElementById('clearAllNotifBtn').addEventListener('click', async () => {
        await sendToSW({ action: 'acknowledgeAllNotifications' });
        await loadNotifications();
    });

    // Delegated actions for monitors list
    document.getElementById('endpointsList').addEventListener('click', async (e) => {
        const toggleBtn = e.target.closest('.toggle-endpoint-btn');
        if (toggleBtn) {
            const monitorId = toggleBtn.dataset.endpointId;
            await toggleEndpoint(monitorId);
            return;
        }

        const deleteBtn = e.target.closest('.delete-endpoint-btn');
        if (deleteBtn) {
            const monitorId = deleteBtn.dataset.endpointId;
            await deleteEndpoint(monitorId);
            return;
        }
    });
}

Logger.info('Popup script loaded');

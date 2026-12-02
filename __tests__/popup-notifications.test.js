/**
 * popup-notifications.test.js
 * The popup notification queue (#34): each queued notification renders its
 * ticket list, and clicking a row opens that ticket — not just the newest one.
 */

jest.mock('../utils/logger.js', () => ({
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    setDebugMode: jest.fn()
}));

let loadNotifications;

const ENDPOINT_URL = 'https://cpanel.zendesk.com/api/v2/search.json?query=type:ticket';

function entry(overrides = {}) {
    return {
        id: 'ticket-notification-1-1',
        endpointName: 'My Tickets',
        newTickets: 2,
        totalCount: 5,
        endpointUrl: ENDPOINT_URL,
        timestamp: Date.parse('2026-08-04T14:00:00Z'),
        acknowledged: false,
        tickets: [
            { id: 12, subject: 'Newest', url: 'https://cpanel.zendesk.com/agent/tickets/12' },
            { id: 11, subject: 'Middle', url: 'https://cpanel.zendesk.com/agent/tickets/11' }
        ],
        ...overrides
    };
}

describe('popup notification queue', () => {
    beforeAll(async () => {
        // Suppress the popup's DOMContentLoaded auto-init: this suite drives
        // loadNotifications directly.
        jest.spyOn(document, 'addEventListener').mockImplementation((type) => {
            if (type === 'DOMContentLoaded') return;
        });
        ({ loadNotifications } = await import('../popup.js'));
    });

    afterAll(() => {
        jest.restoreAllMocks();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        document.body.innerHTML = `
            <span id="notifCount"></span>
            <button id="clearAllNotifBtn" class="hidden"></button>
            <div id="notificationsList"></div>
        `;

        chrome.storage.local.get.mockImplementation((keys, callback) => {
            const result = {};
            const list = typeof keys === 'string' ? [keys] : keys;
            list.forEach((key) => {
                if (key === 'settings') {
                    result.settings = { checkInterval: 1, notificationFields: ['id', 'subject'] };
                }
            });
            callback(result);
        });
        chrome.runtime.sendMessage.mockResolvedValue({ notifications: [] });
    });

    test('renders the ticket rows for a queued notification', async () => {
        chrome.runtime.sendMessage.mockResolvedValue({ notifications: [entry()] });

        await loadNotifications();

        const rows = [...document.querySelectorAll('.notif-ticket')];
        expect(rows.map((row) => row.textContent)).toEqual(['#12 · Newest', '#11 · Middle']);
        expect(document.querySelector('.notif-endpoint').textContent).toBe('My Tickets');
    });

    test('respects the configured field selection', async () => {
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            callback({ settings: { checkInterval: 1, notificationFields: ['subject'] } });
        });
        chrome.runtime.sendMessage.mockResolvedValue({ notifications: [entry()] });

        await loadNotifications();

        const rows = [...document.querySelectorAll('.notif-ticket')];
        expect(rows.map((row) => row.textContent)).toEqual(['Newest', 'Middle']);
    });

    test('clicking a ticket row opens that ticket, not the newest', async () => {
        chrome.runtime.sendMessage.mockResolvedValue({ notifications: [entry()] });

        await loadNotifications();

        document.querySelectorAll('.notif-ticket')[1].click();

        expect(chrome.tabs.create).toHaveBeenCalledWith({
            url: 'https://cpanel.zendesk.com/agent/tickets/11'
        });
    });

    test('a queued notification without tickets renders no ticket rows', async () => {
        chrome.runtime.sendMessage.mockResolvedValue({ notifications: [entry({ tickets: [] })] });

        await loadNotifications();

        expect(document.querySelectorAll('.notif-ticket')).toHaveLength(0);
        expect(document.querySelector('.notif-detail').textContent).toContain('+2 new');
    });

    test('escapes provider-supplied text instead of injecting markup', async () => {
        chrome.runtime.sendMessage.mockResolvedValue({
            notifications: [entry({
                endpointName: '<img src=x onerror=alert(1)>',
                tickets: [{ id: 7, subject: '<b>bold</b>', url: 'https://cpanel.zendesk.com/agent/tickets/7' }]
            })]
        });

        await loadNotifications();

        expect(document.querySelectorAll('img')).toHaveLength(0);
        expect(document.querySelector('.notif-endpoint').textContent).toBe('<img src=x onerror=alert(1)>');
        expect(document.querySelector('.notif-ticket').textContent).toBe('#7 · <b>bold</b>');
    });

    test('dismissing a queued notification acknowledges it and reloads the queue', async () => {
        chrome.runtime.sendMessage.mockResolvedValue({ notifications: [entry()] });

        await loadNotifications();
        document.querySelector('.notif-dismiss-btn').click();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'acknowledgeNotification',
            notificationId: 'ticket-notification-1-1'
        });
        // The reload after acknowledging asks for the queue again.
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'getNotifications' });
    });

    test('an empty queue renders the placeholder and hides Dismiss All', async () => {
        await loadNotifications();

        expect(document.getElementById('notificationsList').textContent)
            .toContain('No new notifications');
        expect(document.getElementById('clearAllNotifBtn').classList.contains('hidden')).toBe(true);
        expect(document.getElementById('notifCount').textContent).toBe('');
    });
});

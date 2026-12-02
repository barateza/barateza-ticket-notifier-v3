/**
 * monitor-schedule.test.js
 * Working-hours hard pause (#32): an off-hours tick does no endpoint work, the
 * off→on transition re-baselines counts so the first on-hours poll is silent,
 * and snooze stays an independent gate.
 */

import * as monitor from '../utils/monitor.js';
import * as snoozeService from '../utils/snooze-service.js';

jest.mock('../utils/logger.js', () => ({
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    setDebugMode: jest.fn()
}));

const NY = 'America/New_York';
const INSIDE = Date.parse('2026-08-04T14:00:00-04:00');   // Tuesday 14:00
const OUTSIDE = Date.parse('2026-08-02T14:00:00-04:00');  // Sunday 14:00

const ZEN_MONITOR = {
    id: 1,
    name: 'Queue',
    url: 'https://cpanel.zendesk.com/api/v2/search.json?query=type:ticket+status:new',
    enabled: true,
    provider: 'zendesk'
};

function seedLocal(data) {
    chrome.storage.local.get.mockImplementation((keys, callback) => {
        const result = {};
        const list = typeof keys === 'string' ? [keys] : keys;
        list.forEach((key) => { if (data[key] !== undefined) result[key] = data[key]; });
        callback(result);
    });
    chrome.storage.local.set.mockImplementation((update, callback) => {
        Object.assign(data, update);
        if (callback) callback();
    });
    chrome.storage.local.remove.mockImplementation((keys, callback) => {
        const list = typeof keys === 'string' ? [keys] : keys;
        list.forEach((key) => { delete data[key]; });
        if (callback) callback();
    });
}

function seedSession(data) {
    chrome.storage.session.get.mockImplementation((keys, callback) => {
        const result = {};
        const list = typeof keys === 'string' ? [keys] : keys;
        list.forEach((key) => { if (data[key] !== undefined) result[key] = data[key]; });
        callback(result);
    });
    chrome.storage.session.set.mockImplementation((update, callback) => {
        Object.assign(data, update);
        if (callback) callback();
    });
}

function mockFetchOk(payload) {
    global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => payload
    });
}

describe('working-hours hard pause', () => {
    let local;
    let session;
    let nowSpy;

    beforeEach(async () => {
        jest.clearAllMocks();

        local = {
            settings: {
                checkInterval: 1,
                soundEnabled: false,
                notificationEnabled: true,
                workingHoursEnabled: true,
                workingHoursSchedule: { tue: [{ start: '09:00', end: '18:00' }] },
                timezoneOverride: NY
            },
            monitors: [ZEN_MONITOR]
        };
        session = {};

        seedLocal(local);
        seedSession(session);

        await snoozeService.clearSnooze();

        chrome.cookies.getAll.mockResolvedValue([
            { name: '_zendesk_shared_session', value: 'abc' }
        ]);
        chrome.notifications.create.mockResolvedValue('notification-id');
        chrome.alarms.create.mockImplementation(() => { });
        chrome.alarms.clear.mockResolvedValue(true);
        chrome.action.setBadgeText.mockResolvedValue(undefined);
        chrome.action.setBadgeBackgroundColor.mockResolvedValue(undefined);

        nowSpy = jest.spyOn(Date, 'now').mockReturnValue(INSIDE);
    });

    afterEach(() => {
        nowSpy.mockRestore();
    });

    test('off-hours tick does no endpoint work and leaves the badge alone', async () => {
        nowSpy.mockReturnValue(OUTSIDE);
        global.fetch = jest.fn();

        const result = await monitor.runTick();

        expect(result.skipped).toBe(true);
        expect(global.fetch).not.toHaveBeenCalled();
        expect(chrome.notifications.create).not.toHaveBeenCalled();
        expect(chrome.action.setBadgeText).not.toHaveBeenCalled();
        expect(session.workingHoursWasInside).toBe(false);
    });

    test('the first on-hours tick re-baselines counts and records silently', async () => {
        session.workingHoursWasInside = false;
        session.endpointCounts = [[1, 99]]; // accumulated while paused
        session.lastCheckTime = 0;
        mockFetchOk({ count: 120, results: [] });

        const result = await monitor.runTick();

        expect(result.skipped).toBe(false);
        expect(chrome.notifications.create).not.toHaveBeenCalled();
        // The badge shows the true pile at resume — a silent jump, no delta.
        expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '120' });
        expect(session.endpointCounts).toEqual([[1, 120]]);
        expect(session.workingHoursWasInside).toBe(true);
    });

    test('a normal on-hours tick keeps the counts and notifies on an increase', async () => {
        session.workingHoursWasInside = true;
        session.endpointCounts = [[1, 100]];
        mockFetchOk({ count: 105, results: [] });

        await monitor.runTick();

        expect(chrome.notifications.create).toHaveBeenCalled();
        expect(session.endpointCounts).toEqual([[1, 105]]);
    });

    test('startMonitoring creates the alarm but does not poll off-hours', async () => {
        nowSpy.mockReturnValue(OUTSIDE);
        global.fetch = jest.fn();

        await monitor.startMonitoring();

        expect(chrome.alarms.create).toHaveBeenCalledWith('ticketCheck', expect.any(Object));
        expect(global.fetch).not.toHaveBeenCalled();
    });

    test('handleAlarmTick does no work off-hours', async () => {
        nowSpy.mockReturnValue(OUTSIDE);
        session.isEnabled = true;
        global.fetch = jest.fn();

        await monitor.handleAlarmTick();

        expect(global.fetch).not.toHaveBeenCalled();
        expect(chrome.action.setBadgeText).not.toHaveBeenCalled();
    });

    test('working hours never clear a snooze, and snooze still suppresses notifications', async () => {
        session.workingHoursWasInside = true;
        session.endpointCounts = [[1, 100]];
        await snoozeService.setSnooze(30);
        mockFetchOk({ count: 110, results: [] });

        await monitor.runTick();

        expect(chrome.notifications.create).not.toHaveBeenCalled();
        expect(await snoozeService.isSnoozed()).toBe(true);
        expect(session.endpointCounts).toEqual([[1, 110]]);
    });

    test('toggle off restores the unconditional poll', async () => {
        local.settings.workingHoursEnabled = false;
        nowSpy.mockReturnValue(OUTSIDE);
        session.workingHoursWasInside = true;
        session.endpointCounts = [[1, 100]];
        mockFetchOk({ count: 105, results: [] });

        const result = await monitor.runTick();


        expect(result.skipped).toBe(false);
        expect(global.fetch).toHaveBeenCalled();
        expect(chrome.notifications.create).toHaveBeenCalled();
    });
});

/**
 * popup-schedule.test.js
 * The working-hours popup surface (#33): the settings controls paint and save
 * the schedule, and the read-only banner explains why the extension is quiet.
 */

import {
    scheduleBannerText,
    renderScheduleBanner,
    loadWorkingHours,
    buildWorkingHoursPatch,
    saveWorkingHours,
    loadWorkingHoursSection
} from '../popup-schedule.js';

jest.mock('../utils/logger.js', () => ({
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    setDebugMode: jest.fn()
}));

const NY = 'America/New_York';
const INSIDE = Date.parse('2026-08-04T14:00:00-04:00');   // Tuesday 14:00
const OUTSIDE = Date.parse('2026-08-02T14:00:00-04:00');  // Sunday 14:00

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function buildDom() {
    document.body.innerHTML = `
        <div id="scheduleBanner" class="schedule-banner hidden"></div>
        <div class="section" id="workingHoursSection">
            <input type="checkbox" id="workingHoursEnabled">
            <div class="day-checks" id="workingDays">
                ${DAYS.map((day) => `<input type="checkbox" class="working-day" value="${day}">`).join('')}
            </div>
            <input type="time" id="workingHoursStart">
            <input type="time" id="workingHoursEnd">
            <select id="timezoneOverride"></select>
            <div class="hint hidden" id="workingHoursHint">Select at least one day to activate</div>
        </div>
    `;
}

function dayBoxes() {
    return [...document.querySelectorAll('.working-day')];
}

function checkedDays() {
    return dayBoxes().filter((box) => box.checked).map((box) => box.value);
}

function seedStorage(store) {
    chrome.storage.local.get.mockImplementation((keys, callback) => {
        const result = {};
        const list = typeof keys === 'string' ? [keys] : keys;
        list.forEach((key) => { if (store[key] !== undefined) result[key] = store[key]; });
        callback(result);
    });
    chrome.storage.local.set.mockImplementation((data, callback) => {
        Object.assign(store, data);
        if (callback) callback();
    });
}

describe('schedule banner', () => {
    test('is empty when the toggle is off (behaviour unchanged)', () => {
        expect(scheduleBannerText({
            settings: { workingHoursEnabled: false },
            now: INSIDE
        })).toBe('');
    });

    test('says the schedule is active while inside working hours', () => {
        expect(scheduleBannerText({
            settings: {
                workingHoursEnabled: true,
                workingHoursSchedule: { tue: [{ start: '09:00', end: '18:00' }] },
                timezoneOverride: NY
            },
            now: INSIDE
        })).toBe('Working hours active');
    });

    test('names the next resume while outside working hours', () => {
        expect(scheduleBannerText({
            settings: {
                workingHoursEnabled: true,
                workingHoursSchedule: { tue: [{ start: '09:00', end: '18:00' }] },
                timezoneOverride: NY
            },
            now: OUTSIDE
        })).toBe('Outside working hours — resumes Tue 09:00');
    });

    test('asks for a day when the schedule is enabled but empty', () => {
        expect(scheduleBannerText({
            settings: { workingHoursEnabled: true, workingHoursSchedule: {}, timezoneOverride: NY },
            now: INSIDE
        })).toBe('Outside working hours — select at least one day to activate');
    });

    test('lists both reasons when a snooze is also active', () => {
        expect(scheduleBannerText({
            settings: {
                workingHoursEnabled: true,
                workingHoursSchedule: { tue: [{ start: '09:00', end: '18:00' }] },
                timezoneOverride: NY
            },
            isSnoozed: true,
            now: OUTSIDE
        })).toBe('Outside working hours — resumes Tue 09:00 · Snoozed — notifications paused');
    });

    test('renders into the banner element and hides it when there is nothing to say', () => {
        buildDom();
        const banner = document.getElementById('scheduleBanner');

        renderScheduleBanner({ workingHoursEnabled: false });
        expect(banner.classList.contains('hidden')).toBe(true);
        expect(banner.textContent).toBe('');

        renderScheduleBanner({
            workingHoursEnabled: true,
            workingHoursSchedule: {},
            timezoneOverride: NY
        });
        expect(banner.classList.contains('hidden')).toBe(false);
        expect(banner.classList.contains('is-outside')).toBe(true);
        expect(banner.textContent).toContain('Outside working hours');
    });
});

describe('working-hours section', () => {
    let store;

    beforeEach(() => {
        jest.clearAllMocks();
        buildDom();
        store = {};
        seedStorage(store);
        chrome.runtime.sendMessage.mockResolvedValue({ isSnoozed: false, remainingTime: 0 });
    });

    test('paints the toggle, days, window and timezone from settings', () => {
        loadWorkingHours({
            workingHoursEnabled: true,
            workingHoursSchedule: {
                mon: [{ start: '08:30', end: '17:30' }],
                wed: [{ start: '08:30', end: '17:30' }]
            },
            timezoneOverride: NY
        });

        expect(document.getElementById('workingHoursEnabled').checked).toBe(true);
        expect(checkedDays()).toEqual(['mon', 'wed']);
        expect(document.getElementById('workingHoursStart').value).toBe('08:30');
        expect(document.getElementById('workingHoursEnd').value).toBe('17:30');
        expect(document.getElementById('timezoneOverride').value).toBe(NY);
        // "Auto" is always offered alongside the zone list.
        const options = [...document.getElementById('timezoneOverride').options];
        expect(options[0].value).toBe('');
        expect(options[0].textContent).toContain('Auto (machine:');
    });

    test('defaults to 09:00–18:00 when no window is stored', () => {
        loadWorkingHours({ workingHoursEnabled: false });

        expect(document.getElementById('workingHoursStart').value).toBe('09:00');
        expect(document.getElementById('workingHoursEnd').value).toBe('18:00');
        expect(checkedDays()).toEqual([]);
    });

    test('builds one window per selected day', () => {
        document.getElementById('workingHoursEnabled').checked = true;
        document.getElementById('workingHoursStart').value = '10:00';
        document.getElementById('workingHoursEnd').value = '19:00';
        for (const box of dayBoxes()) {
            box.checked = ['mon', 'fri'].includes(box.value);
        }

        expect(buildWorkingHoursPatch()).toEqual({
            workingHoursEnabled: true,
            workingHoursSchedule: {
                mon: [{ start: '10:00', end: '19:00' }],
                fri: [{ start: '10:00', end: '19:00' }]
            },
            timezoneOverride: ''
        });
    });

    test('replaces the days on save, dropping unselected ones', async () => {
        await saveWorkingHours();

        document.getElementById('workingHoursEnabled').checked = true;
        for (const box of dayBoxes()) {
            box.checked = ['tue'].includes(box.value);
        }
        await saveWorkingHours();

        expect(store.settings.workingHoursSchedule).toEqual({
            tue: [{ start: '09:00', end: '18:00' }]
        });
        expect(store.settings.workingHoursEnabled).toBe(true);
    });

    test('shows the hint when enabled with no days selected', async () => {
        const hint = document.getElementById('workingHoursHint');

        document.getElementById('workingHoursEnabled').checked = true;
        await saveWorkingHours();

        expect(hint.classList.contains('hidden')).toBe(false);
        expect(hint.textContent).toBe('Select at least one day to activate');
    });

    test('hides the hint once a day is selected', async () => {
        const hint = document.getElementById('workingHoursHint');

        document.getElementById('workingHoursEnabled').checked = true;
        dayBoxes()[0].checked = true;
        await saveWorkingHours();

        expect(hint.classList.contains('hidden')).toBe(true);
    });

    test('malformed times fall back to the default boundaries', async () => {
        document.getElementById('workingHoursStart').value = 'nonsense';
        document.getElementById('workingHoursEnd').value = '';

        expect(buildWorkingHoursPatch().workingHoursSchedule).toEqual({});

        dayBoxes()[1].checked = true;
        expect(buildWorkingHoursPatch().workingHoursSchedule.tue)
            .toEqual([{ start: '09:00', end: '18:00' }]);
    });

    test('round-trips through storage: saved values come back on reopen', async () => {
        document.getElementById('workingHoursEnabled').checked = true;
        document.getElementById('workingHoursStart').value = '07:15';
        document.getElementById('workingHoursEnd').value = '16:45';
        document.getElementById('timezoneOverride').innerHTML = `<option value="Europe/Lisbon">Europe/Lisbon</option>`;
        document.getElementById('timezoneOverride').value = 'Europe/Lisbon';
        for (const box of dayBoxes()) {
            box.checked = ['sat', 'sun'].includes(box.value);
        }
        await saveWorkingHours();

        buildDom();
        await loadWorkingHoursSection();

        expect(document.getElementById('workingHoursEnabled').checked).toBe(true);
        expect(checkedDays()).toEqual(['sat', 'sun']);
        expect(document.getElementById('workingHoursStart').value).toBe('07:15');
        expect(document.getElementById('workingHoursEnd').value).toBe('16:45');
        expect(document.getElementById('timezoneOverride').value).toBe('Europe/Lisbon');
    });

    test('loadWorkingHoursSection paints the banner from the same settings', async () => {
        store.settings = {
            workingHoursEnabled: true,
            workingHoursSchedule: {},
            timezoneOverride: NY
        };

        const text = await loadWorkingHoursSection();

        expect(text).toContain('Outside working hours');
        expect(document.getElementById('scheduleBanner').textContent).toContain('Outside working hours');
    });
});

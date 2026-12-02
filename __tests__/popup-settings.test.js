/**
 * popup-settings.test.js
 * Notification-field selection in the popup settings (#35): the stored
 * selection paints the checkboxes, saving writes it back, and the field order
 * always comes from utils/ticket-fields.js.
 */

import { loadSettings, saveSettings } from '../popup-settings.js';

jest.mock('../utils/logger.js', () => ({
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    setDebugMode: jest.fn()
}));

function buildDom() {
    document.body.innerHTML = `
        <div class="section">
            <input type="checkbox" id="soundEnabled">
            <input type="checkbox" id="notificationEnabled">
            <select id="checkInterval">
                <option value="1">1 minute</option>
                <option value="5">5 minutes</option>
            </select>
            <input type="checkbox" id="darkMode">
            <input type="checkbox" id="debugMode">
            <input type="checkbox" id="customSoundEnabled">
            <input type="text" id="customSoundUrl">
            <button id="fetchSoundBtn"></button>
            <button id="testSoundBtn" class="hidden"></button>
            <span id="soundName"></span>
            <div id="notificationFields">
                <label><input type="checkbox" class="notification-field" value="id"> ID</label>
                <label><input type="checkbox" class="notification-field" value="subject"> Subject</label>
                <label><input type="checkbox" class="notification-field" value="priority"> Priority</label>
                <label><input type="checkbox" class="notification-field" value="status"> Status</label>
            </div>
        </div>
    `;
}

function fieldBoxes() {
    return [...document.querySelectorAll('.notification-field')];
}

function checkedValues() {
    return fieldBoxes().filter((box) => box.checked).map((box) => box.value);
}

describe('popup notification fields', () => {
    let store;

    beforeEach(() => {
        jest.clearAllMocks();
        buildDom();
        store = {};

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
        chrome.runtime.sendMessage.mockResolvedValue({ success: true });
    });

    test('paints the stored selection onto the checkboxes', async () => {
        store.settings = { checkInterval: 1, notificationFields: ['id', 'status'] };

        await loadSettings();

        expect(checkedValues()).toEqual(['id', 'status']);
    });

    test('falls back to the default fields when nothing is stored', async () => {
        await loadSettings();

        expect(checkedValues()).toEqual(['id', 'subject']);
    });

    test('saving persists the checked fields', async () => {
        store.settings = { checkInterval: 1, notificationFields: ['id', 'subject'] };
        await loadSettings();

        for (const box of fieldBoxes()) {
            box.checked = ['subject', 'priority'].includes(box.value);
        }
        await saveSettings();

        expect(store.settings.notificationFields).toEqual(['subject', 'priority']);
    });

    test('the selection survives a popup reopen', async () => {
        store.settings = { checkInterval: 1, notificationFields: ['subject', 'status'] };
        await loadSettings();

        for (const box of fieldBoxes()) {
            box.checked = ['priority'].includes(box.value);
        }
        await saveSettings();

        buildDom();
        await loadSettings();

        expect(checkedValues()).toEqual(['priority']);
    });

    test('unchecking everything restores the default pair', async () => {
        store.settings = { checkInterval: 1, notificationFields: ['id'] };
        await loadSettings();

        for (const box of fieldBoxes()) box.checked = false;
        await saveSettings();

        expect(store.settings.notificationFields).toEqual(['id', 'subject']);
        expect(checkedValues()).toEqual(['id', 'subject']);
    });

    test('saving another setting does not clobber the field selection', async () => {
        store.settings = { checkInterval: 1, notificationFields: ['id', 'priority'] };
        await loadSettings();

        document.getElementById('soundEnabled').checked = false;
        await saveSettings();

        expect(store.settings.soundEnabled).toBe(false);
        expect(store.settings.notificationFields).toEqual(['id', 'priority']);
    });

    test('a settings DOM without field controls does not write the key', async () => {
        document.getElementById('notificationFields').remove();
        store.settings = { checkInterval: 1, notificationFields: ['status'] };

        await saveSettings();

        expect(store.settings.notificationFields).toEqual(['status']);
    });
});

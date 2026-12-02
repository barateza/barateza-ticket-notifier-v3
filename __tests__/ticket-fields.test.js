/**
 * ticket-fields.test.js
 * The one place that decides which ticket fields exist, their display order and
 * how a ticket becomes one line (#35).
 */

import {
    TICKET_FIELD_ORDER,
    TICKET_FIELD_LABELS,
    DEFAULT_TICKET_FIELDS,
    normaliseFields,
    formatTicket
} from '../utils/ticket-fields.js';

describe('ticket field vocabulary', () => {
    test('offers ID, Subject, Priority and Status in fixed order', () => {
        expect(TICKET_FIELD_ORDER).toEqual(['id', 'subject', 'priority', 'status']);
        expect(TICKET_FIELD_LABELS).toEqual({
            id: 'ID',
            subject: 'Subject',
            priority: 'Priority',
            status: 'Status'
        });
        expect(DEFAULT_TICKET_FIELDS).toEqual(['id', 'subject']);
    });

    test('requester is deliberately not a selectable field', () => {
        expect(TICKET_FIELD_ORDER).not.toContain('requester');
        expect(TICKET_FIELD_ORDER).not.toContain('requester_id');
    });

    test('is frozen so callers cannot mutate the shared vocabulary', () => {
        expect(Object.isFrozen(TICKET_FIELD_ORDER)).toBe(true);
        expect(Object.isFrozen(DEFAULT_TICKET_FIELDS)).toBe(true);
        expect(() => { TICKET_FIELD_ORDER.push('requester'); }).toThrow();
    });
});

describe('normaliseFields()', () => {
    test('keeps the fixed order regardless of selection order', () => {
        expect(normaliseFields(['status', 'id'])).toEqual(['id', 'status']);
    });

    test('drops unknown fields', () => {
        expect(normaliseFields(['id', 'requester', 'bogus'])).toEqual(['id']);
    });

    test('falls back to the default for an empty or absent selection', () => {
        expect(normaliseFields([])).toEqual(['id', 'subject']);
        expect(normaliseFields(undefined)).toEqual(['id', 'subject']);
        expect(normaliseFields('id')).toEqual(['id', 'subject']);
    });

    test('returns a fresh array, not the frozen default', () => {
        const fields = normaliseFields([]);
        fields.push('status');
        expect(DEFAULT_TICKET_FIELDS).toEqual(['id', 'subject']);
    });
});

describe('formatTicket()', () => {
    const ticket = {
        id: 1234,
        subject: 'Printer on fire',
        priority: 'urgent',
        status: 'open'
    };

    test('renders the default pair', () => {
        expect(formatTicket(ticket, undefined)).toBe('#1234 · Printer on fire');
    });

    test('renders every selected field in fixed order', () => {
        expect(formatTicket(ticket, ['status', 'priority', 'subject', 'id']))
            .toBe('#1234 · Printer on fire · urgent · open');
    });

    test('skips missing values instead of leaving empty separators', () => {
        expect(formatTicket({ id: 7, subject: '' }, ['id', 'subject', 'priority'])).toBe('#7');
    });

    test('returns an empty string for a missing ticket', () => {
        expect(formatTicket(null, ['id'])).toBe('');
        expect(formatTicket(undefined, ['id'])).toBe('');
    });
});

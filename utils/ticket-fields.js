// ─── Ticket Fields ────────────────────────────────────────────────────────────
//
// The one module that owns the ticket-field vocabulary: which fields a
// notification row may show, the fixed order they render in, the default
// selection, and how one ticket becomes one display line.
//
// Both execution contexts import it — the service worker (notification rows,
// history entries, which store the same list) and the popup (the settings
// multi-select) — so "which fields, in what order?" has one answer.
//
// Interface (5 exports):
//   TICKET_FIELD_ORDER    — every selectable field, in display order
//   TICKET_FIELD_LABELS   — human labels for the settings UI
//   DEFAULT_TICKET_FIELDS — the default selection (ID + Subject)
//   normaliseFields(fields)     — pure: any stored/selected list → a valid one
//   formatTicket(ticket, fields) — pure: one display line for a ticket
//
// Requester name is deliberately absent: the Zendesk search results carry only
// `requester_id`, so showing a name would cost an extra API call per ticket.
// ───────────────────────────────────────────────────────────────────────────────

export const TICKET_FIELD_ORDER = Object.freeze(['id', 'subject', 'priority', 'status']);

export const TICKET_FIELD_LABELS = Object.freeze({
  id: 'ID',
  subject: 'Subject',
  priority: 'Priority',
  status: 'Status'
});

export const DEFAULT_TICKET_FIELDS = Object.freeze(['id', 'subject']);

/**
 * Coerce a stored or user-selected field list into a valid one.
 *
 * Pure. Unknown fields are dropped and the order is always TICKET_FIELD_ORDER,
 * so a stale stored list (or a hand-edited one) cannot reorder or break the
 * rows. An empty selection falls back to the default: a notification with no
 * fields would render blank rows.
 *
 * @param {string[]|undefined|null} fields
 * @returns {string[]} a non-empty subset of TICKET_FIELD_ORDER
 */
export function normaliseFields(fields) {
  if (!Array.isArray(fields)) return [...DEFAULT_TICKET_FIELDS];
  const selected = TICKET_FIELD_ORDER.filter((field) => fields.includes(field));
  return selected.length > 0 ? selected : [...DEFAULT_TICKET_FIELDS];
}

/**
 * Render one ticket as a single display line using the selected fields.
 *
 * Pure. Missing values are skipped rather than rendered as "undefined" or as
 * empty separators, so a result without a priority still reads cleanly.
 *
 * @param {object} ticket — { id, subject, priority, status }
 * @param {string[]|undefined|null} fields
 * @returns {string}
 */
export function formatTicket(ticket, fields) {
  if (!ticket || typeof ticket !== 'object') return '';
  const parts = normaliseFields(fields)
    .map((field) => formatField(ticket, field))
    .filter((part) => part !== '');
  return parts.join(' · ');
}

function formatField(ticket, field) {
  const value = ticket[field];
  if (value === undefined || value === null || value === '') return '';
  return field === 'id' ? `#${value}` : String(value);
}

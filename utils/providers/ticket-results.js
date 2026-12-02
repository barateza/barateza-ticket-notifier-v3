// ─── Ticket Results ───────────────────────────────────────────────────────────
//
// Shared shaping for the "which tickets does this notification name?" question.
// Providers map their own response shape into a common ticket object; this
// module owns the one rule both providers must agree on: order by createdAt
// descending and keep the newest few (ADR-0003).
//
// The number of listed tickets is fixed at 3 — an OS notification-height limit,
// not a preference. The popup queue is the unbounded escape hatch.
//
// Interface (2 exports):
//   MAX_LISTED_TICKETS — how many tickets a notification names
//   newestFirst(tickets) — pure: newest createdAt first, capped
// ───────────────────────────────────────────────────────────────────────────────

export const MAX_LISTED_TICKETS = 3;

/**
 * Sort tickets by `createdAt` descending and keep the newest MAX_LISTED_TICKETS.
 *
 * Pure, non-mutating. A missing or unparseable `createdAt` sorts last rather
 * than throwing, so a partial result still renders.
 *
 * @param {Array<{createdAt?: string}>} tickets
 * @returns {Array<object>}
 */
export function newestFirst(tickets) {
  if (!Array.isArray(tickets)) return [];
  return [...tickets]
    .sort((a, b) => timestampOf(b) - timestampOf(a))
    .slice(0, MAX_LISTED_TICKETS);
}

function timestampOf(ticket) {
  const parsed = Date.parse(ticket?.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

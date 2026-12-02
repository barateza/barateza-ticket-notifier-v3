// Unit tests for utils/providers — registry + Zendesk/Jira adapters.
// Seams under test (spec §13): detection, URL validation, normalisation,
// API URL derivation, count parsing + fallback, fetch options, cookie filter.

import {
  registerProvider,
  getProvider,
  listProviders,
  detectProviderFromUrl,
  getZendeskProvider,
  getJiraProvider
} from '../utils/providers/provider-registry.js';

const ZEN_URL = 'https://cpanel.zendesk.com/api/v2/search.json?query=type:ticket+status:new';
const JIRA_UI_URL = 'https://myco.atlassian.net/issues/?jql=project%20%3D%20SUPPORT%20AND%20status%20%3D%20Open';
const JIRA_BOARD_URL = 'https://myco.atlassian.net/jira/software/c/projects/SUPPORT/boards/1?jql=assignee%20%3D%20currentUser()';

describe('provider-registry', () => {
  test('auto-registers zendesk and jira adapters', () => {
    expect(listProviders().map(p => p.id).sort()).toEqual(['jira', 'zendesk']);
  });

  test('getProvider falls back to zendesk for unknown ids', () => {
    expect(getProvider('nope').id).toBe('zendesk');
    expect(getProvider('zendesk').id).toBe('zendesk');
    expect(getProvider('jira').id).toBe('jira');
  });

  test('detectProviderFromUrl maps hosts to provider ids', () => {
    expect(detectProviderFromUrl(ZEN_URL)).toBe('zendesk');
    expect(detectProviderFromUrl(JIRA_UI_URL)).toBe('jira');
    expect(detectProviderFromUrl('https://example.com/api')).toBeNull();
  });

  test('registerProvider can register/override an adapter', () => {
    const fake = { id: 'fake', detectFromUrl: () => true };
    registerProvider(fake);
    expect(getProvider('fake').id).toBe('fake');
    expect(detectProviderFromUrl('https://anything.test/x')).toBe('fake');
  });

  test('getZendeskProvider / getJiraProvider return the adapters', () => {
    expect(getZendeskProvider().id).toBe('zendesk');
    expect(getJiraProvider().id).toBe('jira');
  });
});

describe('zendesk-provider', () => {
  const zen = getZendeskProvider();

  test('label and id', () => {
    expect(zen.id).toBe('zendesk');
    expect(zen.label).toBe('Zendesk');
  });

  test('validateUrl accepts a real Zendesk search URL', () => {
    expect(zen.validateUrl(ZEN_URL).valid).toBe(true);
  });

  test('validateUrl rejects non-Zendesk hosts', () => {
    const r = zen.validateUrl(JIRA_UI_URL);
    expect(r.valid).toBe(false);
    expect(r.error).toContain('zendesk.com');
  });

  test('validateUrl rejects non-search paths and missing query', () => {
    expect(zen.validateUrl('https://cpanel.zendesk.com/api/v2/tickets.json').valid).toBe(false);
    expect(zen.validateUrl('https://cpanel.zendesk.com/api/v2/search.json').valid).toBe(false);
  });

  test('normaliseUrl is identity for Zendesk', () => {
    expect(zen.normaliseUrl(ZEN_URL)).toBe(ZEN_URL);
  });

  test('buildApiUrl appends per_page=5 to cap the payload', () => {
    expect(zen.buildApiUrl(ZEN_URL)).toBe(`${ZEN_URL}&per_page=5`);
  });

  test('buildApiUrl keeps an explicit page size', () => {
    expect(zen.buildApiUrl(`${ZEN_URL}&per_page=20`)).toBe(`${ZEN_URL}&per_page=20`);
  });

  test('buildApiUrl returns an unparseable URL unchanged', () => {
    expect(zen.buildApiUrl('not-a-url')).toBe('not-a-url');
  });

  test('parseTickets maps results and keeps the newest three (created_at desc)', () => {
    const tickets = zen.parseTickets({
      count: 4,
      results: [
        { id: 1, subject: 'Oldest', status: 'new', priority: 'low', created_at: '2026-08-01T10:00:00Z' },
        { id: 2, subject: 'Newest', status: 'open', priority: 'urgent', created_at: '2026-08-03T10:00:00Z' },
        { id: 3, subject: 'Middle', status: 'new', created_at: '2026-08-02T10:00:00Z' },
        { id: 4, subject: 'Dropped', created_at: '2026-07-01T10:00:00Z' },
        { subject: 'No id — unusable for a click' }
      ]
    });

    expect(tickets.map((ticket) => ticket.subject)).toEqual(['Newest', 'Middle', 'Oldest']);
    expect(tickets[0]).toEqual({
      id: 2,
      subject: 'Newest',
      status: 'open',
      priority: 'urgent',
      createdAt: '2026-08-03T10:00:00Z'
    });
  });

  test('parseTickets tolerates a response without results', () => {
    expect(zen.parseTickets({ count: 3 })).toEqual([]);
    expect(zen.parseTickets(null)).toEqual([]);
  });

  test('ticketUrl builds the agent page on the monitor host', () => {
    expect(zen.ticketUrl(ZEN_URL, 42)).toBe('https://cpanel.zendesk.com/agent/tickets/42');
    expect(zen.ticketUrl('not-a-url', 42)).toBeNull();
  });

  test('parseCount reads data.count', () => {
    expect(zen.parseCount({ count: 5, results: [] })).toBe(5);
    expect(zen.parseCount({})).toBe(0);
  });

  test('isAuthCookie recognises Zendesk auth cookie names', () => {
    expect(zen.isAuthCookie('_zendesk_shared_session')).toBe(true);
    expect(zen.isAuthCookie('session')).toBe(true);
    expect(zen.isAuthCookie('theme')).toBe(false);
  });

  test('buildFetchOptions includes cookies when supplied, never Authorization', () => {
    const opts = zen.buildFetchOptions({ cookies: 'a=1; b=2', credentials: { token: 'x' } });
    expect(opts.headers.Cookie).toBe('a=1; b=2');
    expect(opts.headers.Authorization).toBeUndefined();
    expect(opts.credentials).toBe('include');
  });

  test('fallbackDashboardUrl is the Zendesk agent dashboard', () => {
    expect(zen.fallbackDashboardUrl()).toBe('https://cpanel.zendesk.com/agent/dashboard');
  });
});

describe('jira-provider', () => {
  const jira = getJiraProvider();

  test('label and id', () => {
    expect(jira.id).toBe('jira');
    expect(jira.label).toBe('Jira');
  });

  test('validateUrl accepts any *.atlassian.net URL with a jql param', () => {
    expect(jira.validateUrl(JIRA_UI_URL).valid).toBe(true);
    expect(jira.validateUrl(JIRA_BOARD_URL).valid).toBe(true);
  });

  test('validateUrl rejects non-Atlassian hosts', () => {
    const r = jira.validateUrl(ZEN_URL);
    expect(r.valid).toBe(false);
    expect(r.error).toContain('atlassian.net');
  });

  test('validateUrl rejects atlassian.net URLs without jql', () => {
    const r = jira.validateUrl('https://myco.atlassian.net/issues/');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('jql');
  });

  test('normaliseUrl produces the canonical /issues/?jql= URL', () => {
    expect(jira.normaliseUrl(JIRA_UI_URL))
      .toBe('https://myco.atlassian.net/issues/?jql=project%20%3D%20SUPPORT%20AND%20status%20%3D%20Open');
    expect(jira.normaliseUrl(JIRA_BOARD_URL))
      .toBe('https://myco.atlassian.net/issues/?jql=assignee%20%3D%20currentUser()');
  });

  test('buildApiUrl derives the approximate-count endpoint', () => {
    expect(jira.buildApiUrl(JIRA_UI_URL))
      .toBe('https://myco.atlassian.net/rest/api/3/search/approximate-count?jql=project%20%3D%20SUPPORT%20AND%20status%20%3D%20Open&includeArchived=false');
  });

  test('parseCount reads .count from approximate-count and .total from search/jql', () => {
    expect(jira.parseCount({ count: 7, exact: true })).toBe(7);
    expect(jira.parseCount({ total: 12, issues: [] })).toBe(12);
    expect(jira.parseCount({})).toBe(0);
  });

  test('isAuthCookie always false — token auth, no cookies', () => {
    expect(jira.isAuthCookie('cloud.session.token')).toBe(false);
    expect(jira.isAuthCookie('anything')).toBe(false);
  });

  test('buildFetchOptions attaches Basic auth from credentials and no Cookie header', () => {
    const opts = jira.buildFetchOptions({ cookies: 'x=1', credentials: { email: 'me@corp.com', token: 'sekret' } });
    expect(opts.headers.Authorization).toBe('Basic ' + btoa('me@corp.com:sekret'));
    expect(opts.headers.Cookie).toBeUndefined();
  });

  test('buildFetchOptions without credentials omits Authorization', () => {
    const opts = jira.buildFetchOptions({});
    expect(opts.headers.Authorization).toBeUndefined();
  });

  test('fallbackDashboardUrl derives the site issues page from the monitor URL', () => {
    expect(jira.fallbackDashboardUrl(JIRA_UI_URL)).toBe('https://myco.atlassian.net/issues/');
  });
  test('parseTickets maps issues and keeps the newest three', () => {
    const tickets = jira.parseTickets({
      issues: [
        { key: 'SUP-1', fields: { summary: 'Old', status: { name: 'Open' }, priority: { name: 'Low' }, created: '2026-08-01T09:00:00Z' } },
        { key: 'SUP-2', fields: { summary: 'New', status: { name: 'Done' }, priority: { name: 'High' }, created: '2026-08-03T09:00:00Z' } }
      ]
    });

    expect(tickets.map((ticket) => ticket.id)).toEqual(['SUP-2', 'SUP-1']);
    expect(tickets[0]).toEqual({
      id: 'SUP-2',
      subject: 'New',
      status: 'Done',
      priority: 'High',
      createdAt: '2026-08-03T09:00:00Z'
    });
  });

  test('parseTickets is empty for an approximate-count response', () => {
    expect(jira.parseTickets({ count: 7, exact: true })).toEqual([]);
  });

  test('ticketUrl builds the browse page on the monitor host', () => {
    expect(jira.ticketUrl(JIRA_UI_URL, 'SUP-2')).toBe('https://myco.atlassian.net/browse/SUP-2');
    expect(jira.ticketUrl('not-a-url', 'SUP-2')).toBeNull();
  });

  test('placeholderUrl is a Jira search URL example', () => {
    expect(jira.placeholderUrl).toContain('atlassian.net');
    expect(jira.placeholderUrl).toContain('jql=');
  });
});

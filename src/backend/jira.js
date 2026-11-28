// Thin wrappers over the Jira REST API. `as` is 'user' (the person's own permissions) or 'app'.
import api, { route } from '@forge/api';

export class JiraError extends Error {
  constructor(status, text) {
    let detail = text?.slice(0, 300) ?? '';
    try {
      const j = JSON.parse(text);
      const msgs = [...(j.errorMessages ?? []), ...Object.values(j.errors ?? {})];
      if (msgs.length) detail = msgs.join(' ');
    } catch {
      // not JSON; keep the raw text
    }
    super(`Jira ${status}: ${detail}`);
    this.name = 'JiraError';
    this.status = status;
    this.userMessage = status === 400 ? `Jira rejected the request: ${detail}`
      : status === 401 || status === 403 ? 'You do not have permission to do that in Jira.'
        : status === 404 ? 'Jira could not find that item, or you cannot see it.'
          : `Jira returned an error (${status}). Try again in a moment.`;
  }
}

const client = (as) => (as === 'app' ? api.asApp() : api.asUser());

export async function jiraFetch(as, r, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await client(as).requestJira(r, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new JiraError(res.status, text);
  return text ? JSON.parse(text) : null;
}

const DATE_FIELD = /^(created|customfield_\d+)$/;
export const isDateFieldId = (id) => DATE_FIELD.test(String(id));

// Every issue matching the JQL, dated by `dateField` (Created when that field is blank, so a recurrence logged
// without an occurrence date is still counted, on the day it was logged).
export async function searchEvents(as, jql, dateField, { cap = 5000 } = {}) {
  if (!isDateFieldId(dateField)) throw new Error(`unsupported date field ${dateField}`);
  const fields = dateField === 'created' ? ['created'] : [dateField, 'created'];
  const events = [];
  let fallbacks = 0;
  let token;
  let pages = 0;
  do {
    const body = { jql, fields, maxResults: 500 };
    if (token) body.nextPageToken = token;
    const data = await jiraFetch(as, route`/rest/api/3/search/jql`, { method: 'POST', body });
    for (const issue of data?.issues ?? []) {
      const f = issue.fields ?? {};
      let raw = f[dateField];
      if (!raw && dateField !== 'created') {
        raw = f.created;
        fallbacks += 1;
      }
      if (raw) events.push({ key: issue.key, id: issue.id, date: String(raw).slice(0, 10) });
    }
    token = data?.nextPageToken;
    pages += 1;
  } while (token && events.length < cap && pages < 40);
  return { events, fallbacks, capped: Boolean(token) };
}

export async function getIssue(as, keyOrId) {
  const data = await jiraFetch(as, route`/rest/api/3/issue/${keyOrId}?fields=summary,project,status,issuetype,labels`);
  return {
    id: String(data.id),
    key: data.key,
    summary: data.fields?.summary ?? '',
    status: data.fields?.status?.name ?? '',
    type: data.fields?.issuetype?.name ?? '',
    labels: data.fields?.labels ?? [],
    project: { id: String(data.fields?.project?.id ?? ''), key: data.fields?.project?.key ?? '' },
  };
}

export async function getProject(as, keyOrId) {
  const p = await jiraFetch(as, route`/rest/api/3/project/${keyOrId}`);
  return {
    id: String(p.id),
    key: p.key,
    name: p.name,
    issueTypes: p.issueTypes ?? [],
    style: p.style ?? null,
    simplified: p.simplified === true,
  };
}

// A team-managed space (style "next-gen") keeps only its own fields, so Jira stores no values there for an app's
// custom field such as Occurred on (tested Nov 29, 2026 on a fresh site: the values were dropped without an error).
export const isTeamManaged = (project) => project?.style === 'next-gen' || project?.simplified === true;

// Date and datetime fields people can pick as the occurrence date; Holdfast's own field first.
export async function listDateFields(as) {
  const fields = await jiraFetch(as, route`/rest/api/3/field`);
  const dates = (fields ?? []).filter((f) => ['date', 'datetime'].includes(f.schema?.type) && isDateFieldId(f.id));
  const ours = dates.filter((f) => String(f.schema?.custom ?? '').endsWith('/static/occurred-on'));
  const created = dates.filter((f) => f.id === 'created');
  const rest = dates.filter((f) => !ours.includes(f) && !created.includes(f) && f.custom)
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...ours, ...created, ...rest].slice(0, 60).map((f) => ({
    id: f.id,
    name: f.name,
    holdfast: ours.includes(f),
  }));
}

export async function findOccurredOnField(as = 'app') {
  const fields = await jiraFetch(as, route`/rest/api/3/field`);
  const f = (fields ?? []).find((x) => String(x.schema?.custom ?? '').endsWith('/static/occurred-on'));
  return f ? { id: f.id, name: f.name } : null;
}

async function havePermission(query, key) {
  const data = await jiraFetch('user', query);
  return Boolean(data?.permissions?.[key]?.havePermission);
}
// Project admins of the project, and Jira admins (who can administer every project), may use the admin actions.
// A project created through the REST API does not put its creator in the Administrators role, so a Jira admin who
// created it would otherwise be locked out.
export async function adminRole(projectKey) {
  const data = await jiraFetch('user', route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS,ADMINISTER`);
  const p = data?.permissions ?? {};
  if (p.ADMINISTER_PROJECTS?.havePermission) return 'project admin';
  if (p.ADMINISTER?.havePermission) return 'Jira admin';
  return null;
}
export async function canAdminProject(projectKey) {
  return Boolean(await adminRole(projectKey));
}
export function isJiraAdmin() {
  return havePermission(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, 'ADMINISTER');
}

export async function addComment(as, issueKey, adf) {
  return jiraFetch(as, route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', body: { body: adf } });
}

export async function createIssues(as, issueUpdates) {
  const data = await jiraFetch(as, route`/rest/api/3/issue/bulk`, { method: 'POST', body: { issueUpdates } });
  if (data?.errors?.length) {
    const first = data.errors[0];
    const msg = JSON.stringify(first.elementErrors ?? first).slice(0, 300);
    throw new Error(`Jira refused ${data.errors.length} of ${issueUpdates.length} sample work items: ${msg}`);
  }
  return data.issues.map((i) => ({ id: String(i.id), key: i.key }));
}

// Values of Holdfast's own custom field, set as the app: [{ issueId, value: 'YYYY-MM-DD' }].
export async function setAppFieldValues(fieldId, values) {
  for (let i = 0; i < values.length; i += 100) {
    const chunk = values.slice(i, i + 100);
    await jiraFetch('app', route`/rest/api/3/app/field/value`, {
      method: 'POST',
      body: { updates: chunk.map((v) => ({ customField: fieldId, issueIds: [Number(v.issueId)], value: v.value })) },
    });
  }
}

// Atlassian Document Format helpers for comments and descriptions.
export function adf(paragraphs) {
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((p) => ({
      type: 'paragraph',
      content: (Array.isArray(p) ? p : [p]).filter(Boolean).map((part) => (typeof part === 'string'
        ? { type: 'text', text: part }
        : { type: 'text', text: part.text, marks: part.marks })),
    })),
  };
}
export const bold = (text) => ({ text, marks: [{ type: 'strong' }] });
export const code = (text) => ({ text, marks: [{ type: 'code' }] });

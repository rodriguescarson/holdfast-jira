// In-memory stand-ins for @forge/kvs and the Jira REST API, enough for Holdfast's service tests.

export function fakeKvs() {
  const data = new Map();
  const beginsWith = (prefix) => ({ op: 'beginsWith', prefix });
  const query = (state = { prefix: '', limit: 10, cursor: null }) => ({
    where: (field, cond) => query({ ...state, prefix: cond.prefix }),
    limit: (n) => query({ ...state, limit: Math.min(n, 100) }),
    cursor: (c) => query({ ...state, cursor: c }),
    getMany: async () => {
      const keys = [...data.keys()].filter((k) => k.startsWith(state.prefix)).sort();
      const start = state.cursor ? keys.indexOf(state.cursor) + 1 : 0;
      const page = keys.slice(start, start + state.limit);
      const next = start + state.limit < keys.length ? page.at(-1) : undefined;
      return { results: page.map((k) => ({ key: k, value: structuredClone(data.get(k)) })), nextCursor: next };
    },
  });
  const kvs = {
    get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : undefined),
    set: async (k, v, opts = {}) => {
      if (opts.keyPolicy === 'FAIL_IF_EXISTS' && data.has(k)) throw new Error('KEY_ALREADY_EXISTS');
      data.set(k, JSON.parse(JSON.stringify(v)));
    },
    delete: async (k) => data.delete(k),
    query: () => query(),
  };
  return { kvs, WhereConditions: { beginsWith }, data };
}

export function fakeJira({ projectKey = 'QA', projectId = '10001', fieldId = 'customfield_10050' } = {}) {
  const issues = new Map();
  let next = 1;
  const state = { issues, comments: [], fieldId, projectKey, projectId, failSearch: false };
  const fields = [
    { id: 'created', name: 'Created', custom: false, schema: { type: 'datetime' } },
    { id: 'duedate', name: 'Due date', custom: false, schema: { type: 'date' } },
    { id: fieldId, name: 'Occurred on', custom: true, schema: { type: 'date', custom: `ari:cloud:ecosystem::extension/app/env/static/occurred-on` } },
  ];
  const createdNow = () => new Date().toISOString().replace('Z', '+0000');

  state.addIssue = ({ summary = 'x', labels = [], occurred = null, created = createdNow() } = {}) => {
    const n = next;
    next += 1;
    const issue = {
      id: String(20000 + n),
      key: `${projectKey}-${n}`,
      fields: { summary, labels, created, [fieldId]: occurred, project: { id: projectId, key: projectKey }, status: { name: 'To Do' } },
    };
    issues.set(issue.key, issue);
    return issue;
  };
  const find = (keyOrId) => issues.get(keyOrId) ?? [...issues.values()].find((i) => i.id === String(keyOrId));

  function search(jql) {
    const clauses = jql.split(/\s+AND\s+/i).map((c) => c.trim());
    return [...issues.values()].filter((i) => clauses.every((c) => {
      const m = c.match(/^(project|labels)\s*=\s*"?([^"\s]+)"?$/i);
      if (!m) throw Object.assign(new Error('bad jql'), { jqlError: c });
      return m[1].toLowerCase() === 'project' ? i.fields.project.key === m[2] : i.fields.labels.includes(m[2]);
    })).sort((a, b) => Number(a.id) - Number(b.id));
  }

  const ok = (body, status = 200) => ({ status, ok: status < 300, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
  const fail = (status, msg) => ({ status, ok: false, text: async () => JSON.stringify({ errorMessages: [msg] }) });

  async function handle(as, path, init = {}) {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    const [p, q = ''] = path.split('?');
    const params = new URLSearchParams(q);
    if (method === 'POST' && p === '/rest/api/3/search/jql') {
      if (state.failSearch) return fail(500, 'search down');
      let hits;
      try {
        hits = search(body.jql);
      } catch (e) {
        return fail(400, `Error in the JQL Query: ${e.jqlError}`);
      }
      return ok({ issues: hits.map((i) => ({ id: i.id, key: i.key, fields: Object.fromEntries(body.fields.map((f) => [f, i.fields[f] ?? null])) })) });
    }
    let m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)$/);
    if (method === 'GET' && m) {
      const i = find(decodeURIComponent(m[1]));
      return i ? ok({ id: i.id, key: i.key, fields: i.fields }) : fail(404, 'Issue does not exist');
    }
    m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/);
    if (method === 'POST' && m) {
      const i = find(decodeURIComponent(m[1]));
      if (!i) return fail(404, 'no issue');
      state.comments.push({ issue: i.key, as, body: body.body });
      return ok({ id: String(state.comments.length) }, 201);
    }
    m = p.match(/^\/rest\/api\/3\/project\/([^/]+)$/);
    if (method === 'GET' && m) {
      if (decodeURIComponent(m[1]) !== projectKey && decodeURIComponent(m[1]) !== projectId) return fail(404, 'No project');
      // state.style 'next-gen' makes this a team-managed space (Jira's simplified project).
      return ok({
        id: projectId,
        key: projectKey,
        name: 'Quality',
        style: state.style ?? 'classic',
        simplified: state.style === 'next-gen',
        issueTypes: [{ id: '1', name: 'Sub-task', subtask: true }, { id: '2', name: 'Task', subtask: false }],
      });
    }
    if (method === 'GET' && p === '/rest/api/3/field') return ok(fields);
    if (method === 'GET' && p === '/rest/api/3/mypermissions') {
      return ok({ permissions: Object.fromEntries((params.get('permissions') ?? '').split(',').map((k) => [k, { havePermission: state.perms?.[k] ?? state.admin !== false }])) });
    }
    if (method === 'POST' && p === '/rest/api/3/issue/bulk') {
      if (state.failBulk > 0) {
        state.failBulk -= 1;
        return fail(500, 'bulk create failed');
      }
      const created = body.issueUpdates.map((u) => {
        const i = state.addIssue({ summary: u.fields.summary, labels: u.fields.labels ?? [] });
        return { id: i.id, key: i.key, self: '' };
      });
      return ok({ issues: created, errors: [] }, 201);
    }
    if (method === 'POST' && p === '/rest/api/3/app/field/value') {
      if (as !== 'app') return fail(403, 'only the app can set its field');
      // A team-managed space keeps only its own fields: Jira answers 204 and stores nothing (seen Nov 29, 2026).
      if (state.style === 'next-gen') return ok(undefined, 204);
      for (const u of body.updates) for (const id of u.issueIds) find(String(id)).fields[u.customField] = u.value;
      return ok(undefined, 204);
    }
    return fail(404, `fake jira: no route ${method} ${p}`);
  }

  const client = (as) => ({ requestJira: (path, init) => handle(as, path, init) });
  const api = { asUser: () => client('user'), asApp: () => client('app') };
  const route = (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (i < vals.length ? encodeURIComponent(vals[i]) : ''), '');
  return { api, route, state };
}

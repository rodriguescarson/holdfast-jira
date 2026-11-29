// Forge entry points: UI resolvers, the daily trigger, the workflow validator and the Rovo / MCP actions.
import ResolverModule from '@forge/resolver';
import {
  previewCheck, sealCheck, getCheckView, overrideCheck, extendCheck, gateForIssue, runEvaluation, getProjectView,
} from './backend/service.js';
import { loadSample } from './backend/sample.js';
import { listDateFields, isJiraAdmin, canAdminProject, getProject, isTeamManaged } from './backend/jira.js';
import { setDemoDays } from './backend/clock.js';
import { UserError, messageOf } from './backend/errors.js';
import * as actions from './backend/actions.js';

// The bundler hands over the class; plain Node ESM (the tests) hands over the CommonJS exports object.
const Resolver = ResolverModule.default ?? ResolverModule;
const resolver = new Resolver();

function issueFrom(context) {
  const ext = context?.extension ?? {};
  if (!ext.issue?.id) throw new UserError('Open this from a work item.');
  return {
    id: String(ext.issue.id),
    key: ext.issue.key,
    projectId: String(ext.project?.id ?? ''),
    projectKey: ext.project?.key ?? '',
  };
}
function projectFrom(context) {
  const p = context?.extension?.project;
  if (!p?.id) throw new UserError('Open this from a project.');
  return { id: String(p.id), key: p.key };
}

// Every resolver answers { ok, data } or { ok: false, error } so the UI can show the message.
function define(name, fn) {
  resolver.define(name, async (req) => {
    try {
      return { ok: true, data: await fn(req) };
    } catch (err) {
      if (!(err instanceof UserError)) console.error(`holdfast: ${name} failed: ${err.stack ?? err}`);
      return { ok: false, error: messageOf(err) };
    }
  });
}

define('getPanel', async ({ context }) => {
  const issue = issueFrom(context);
  const view = await getCheckView({ issue, as: 'user' });
  const canAdmin = await canAdminProject(issue.projectKey).catch(() => false);
  if (view.state === 'NONE') {
    // A team-managed space can't hold Holdfast's Occurred on dates, so the plan there counts by another date field.
    const [fields, project] = await Promise.all([
      listDateFields('user'),
      getProject('user', issue.projectKey || issue.projectId).catch(() => null),
    ]);
    const teamManaged = isTeamManaged(project);
    const dateFields = teamManaged ? fields.filter((f) => !f.holdfast) : fields;
    // A stored plan may name a field this form doesn't offer (a sample loaded into a team-managed space before 2.1.0
    // names Occurred on). Drop that choice so the form starts on a field it lists; the rest of the plan stays.
    const suggestion = view.suggestion && !dateFields.some((f) => f.id === view.suggestion.dateField)
      ? { ...view.suggestion, dateField: undefined, dateFieldName: undefined }
      : view.suggestion;
    return { ...view, suggestion, dateFields, teamManaged, canAdmin };
  }
  return { ...view, canAdmin, me: context.accountId };
});

define('preview', async ({ payload }) => previewCheck(payload?.input ?? {}, { as: 'user' }));

define('seal', async ({ payload, context }) => {
  const issue = issueFrom(context);
  await sealCheck({ issue, raw: payload?.input ?? {}, accountId: context.accountId, as: 'user' });
  return getCheckView({ issue, as: 'user' });
});

define('override', async ({ payload, context }) => {
  const issue = issueFrom(context);
  await overrideCheck({ issue, accountId: context.accountId, reason: payload?.reason });
  return getCheckView({ issue, as: 'user' });
});

define('extend', async ({ payload, context }) => {
  const issue = issueFrom(context);
  await extendCheck({ issue, accountId: context.accountId, days: Number(payload?.days), reason: payload?.reason });
  return getCheckView({ issue, as: 'user' });
});

define('getProject', async ({ context }) => getProjectView({ project: projectFrom(context) }));

define('loadSample', async ({ context }) => loadSample({ project: projectFrom(context), accountId: context.accountId }));

define('runNow', async ({ context }) => runEvaluation({ projectId: projectFrom(context).id }));

define('setClock', async ({ payload }) => {
  if (!(await isJiraAdmin())) throw new UserError('Only Jira admins can move the demo clock.');
  const days = Number(payload?.days);
  if (!Number.isInteger(days) || days < 0 || days > 1000) throw new UserError('The demo clock moves 0 to 1,000 days.');
  await setDemoDays(days);
  return runEvaluation();
});

export const handler = resolver.getDefinitions();

// Scheduled once a day: issue verdicts for windows that ended and refresh every open check.
export async function daily() {
  const out = await runEvaluation();
  console.log(`holdfast: daily run ${JSON.stringify(out)}`);
  return { statusCode: 204 };
}

// Workflow validator. Fail-closed: if Holdfast cannot read the check, the transition is blocked.
export async function gate(args) {
  try {
    const g = await gateForIssue(args?.issue?.key);
    return { result: g.pass, errorMessage: g.message };
  } catch (err) {
    console.error(`holdfast: gate failed for ${args?.issue?.key}: ${err.message}`);
    return { result: false, errorMessage: 'Holdfast could not read the effectiveness check, so closure is blocked. Try again in a moment.' };
  }
}

export const actionGetCheck = (payload) => actions.getCheck(payload);
export const actionListChecks = (payload) => actions.listChecks(payload);
export const actionPreviewPlan = (payload) => actions.previewPlan(payload);
export const actionFalsePass = (payload) => actions.falsePass(payload);

import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Button, ButtonGroup, SectionMessage, Spinner, DynamicTable, Textfield, TextArea,
  Select, DatePicker, Label, HelperMessage, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition,
  Code, ProgressBar, Tabs, TabList, Tab, TabPanel, Link, xcss,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import {
  call, fmtDate, addDays, pct, plural, shortHash, VerdictLozenge, Author, ClockBanner, EventsChart, Flags, VERDICT_MESSAGE,
  VERDICT_WORDS,
} from './common.jsx';
import { naivePassChance } from '../engine/stats.js';

const REDUCTIONS = [
  { label: 'At least 30% fewer', value: 0.3 },
  { label: 'At least 50% fewer', value: 0.5 },
  { label: 'At least 75% fewer', value: 0.75 },
  { label: 'At least 90% fewer', value: 0.9 },
];
const ALPHAS = [
  { label: '5% (usual)', value: 0.05 },
  { label: '1% (strict)', value: 0.01 },
  { label: '10% (lenient)', value: 0.1 },
];
const EFFECTS = [
  { label: 'Removes the cause', value: 0 },
  { label: 'Cuts it by three quarters', value: 0.25 },
  { label: 'Halves it', value: 0.5 },
];
const AGENT = { type: 'forge', agentName: 'Effectiveness Reviewer', agentKey: 'holdfast-reviewer' };

const card = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
});

const optionFor = (options, value) => options.find((o) => o.value === value) ?? null;

function Field({ id, label, help, children }) {
  return (
    <Stack space="space.050">
      <Label labelFor={id}>{label}</Label>
      {children}
      {help ? <HelperMessage>{help}</HelperMessage> : null}
    </Stack>
  );
}

function PreviewCard({ p, onSeal, busy }) {
  if (!p.feasible) {
    return (
      <SectionMessage appearance="warning" title="This plan cannot be sealed">
        <Text>{p.reason}. Widen the JQL or the baseline, or ask for a smaller reduction.</Text>
      </SectionMessage>
    );
  }
  const rule = p.plan.rule;
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Heading size="small">The plan</Heading>
        <EventsChart data={p.chart} title="Matching nonconformances per month" />
        <Text>
          Baseline: {plural(p.kb, 'nonconformance')} from {fmtDate(p.plan.baseline.start)} to {fmtDate(p.plan.baseline.end)},
          about {p.ratePerYear.toFixed(1)} a year.
        </Text>
        <Text>
          Watch window: {fmtDate(p.window.start)} to {fmtDate(p.window.end)} ({p.window.days} days), counting from
          {` ${p.plan.settleDays}`} days after the fix.
        </Text>
        <Text>
          The fix passes if the window holds at most {plural(p.maxRecurrences, 'recurrence')}: that shows at least
          {` ${Math.round(rule.minReduction * 100)}`}% fewer with a {pct(rule.alpha)} risk of passing by luck.
        </Text>
        <SectionMessage appearance="information" title="Why not a fixed 90 days?">
          <Text>
            At this defect rate a plain "no recurrence in 90 days" check would pass {pct(p.naive90PassChance)} of the
            time even if the fix changed nothing.
            {p.naive90PassChance <= 2 * rule.alpha
              ? ` Ninety days happens to suit a defect this frequent; for one seen 4 times a year the same check passes ${pct(naivePassChance({ kb: 4, tb: 365 }, 90))} of the time.`
              : ''}
            {' '}Holdfast sizes every window from the defect's own rate.
          </Text>
        </SectionMessage>
        {!p.sealedBeforeData ? (
          <SectionMessage appearance="warning" title="The watch window has already started">
            <Text>Sealing now is recorded as "sealed after data", and auditors will see that flag.</Text>
          </SectionMessage>
        ) : null}
        {p.fallbacks > 0 ? (
          <Text size="small">{plural(p.fallbacks, 'matching work item')} had no date in the chosen field; their Created date is used.</Text>
        ) : null}
        <ButtonGroup>
          <Button appearance="primary" onClick={onSeal} isDisabled={busy}>Seal this check</Button>
        </ButtonGroup>
      </Stack>
    </Box>
  );
}

function PlanForm({ data, onSealed }) {
  const s = data.suggestion ?? {};
  const fields = data.dateFields ?? [];
  const fieldOptions = fields.map((f) => ({ label: f.holdfast ? `${f.name} (Holdfast)` : f.name, value: f.id }));
  const [jql, setJql] = useState(s.jql ?? '');
  const [dateField, setDateField] = useState(s.dateField ?? fields.find((f) => f.holdfast)?.id ?? 'created');
  const [fixDate, setFixDate] = useState(s.fixDate ?? addDays(data.clock.today, 7));
  const [settle, setSettle] = useState(String(s.settleDays ?? 14));
  const [reduction, setReduction] = useState(s.minReduction ?? 0.5);
  const [alpha, setAlpha] = useState(s.alpha ?? 0.05);
  const [effect, setEffect] = useState(s.assumedRatio ?? 0);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);

  // Any edit drops the preview: what gets sealed is what was last shown.
  const edit = (setter) => (value) => {
    setter(value);
    setPreview(null);
  };
  const input = () => ({
    jql,
    dateField,
    dateFieldName: fields.find((f) => f.id === dateField)?.name ?? dateField,
    fixDate,
    settleDays: Number(settle),
    minReduction: reduction,
    alpha,
    assumedRatio: effect,
  });
  const doPreview = async () => {
    setBusy(true);
    setError(null);
    const res = await call('preview', { input: input() });
    setBusy(false);
    if (res.ok) setPreview(res.data);
    else {
      setPreview(null);
      setError(res.error);
    }
  };
  const doSeal = async () => {
    setBusy(true);
    setError(null);
    const res = await call('seal', { input: input() });
    setBusy(false);
    setConfirming(false);
    if (res.ok) onSealed(res.data);
    else setError(res.error);
  };

  return (
    <Stack space="space.200">
      <Text>
        Write the bar before the fix. Holdfast counts the nonconformances this CAPA should prevent, works out how long
        to watch, and seals the rule. When the window ends, code reads the result.
      </Text>
      {s.jql ? (
        <SectionMessage appearance="discovery" title="Suggested plan">
          <Text>This sample CAPA came with a suggested metric and fix date. Preview it, then seal it.</Text>
        </SectionMessage>
      ) : null}
      <Field id="hf-jql" label="Nonconformances this CAPA should prevent (JQL)" help="For example: project = QA AND labels = seal-leak">
        <TextArea id="hf-jql" defaultValue={jql} onChange={(e) => edit(setJql)(e.target.value)} />
      </Field>
      <Field
        id="hf-date"
        label="Count each one on"
        help={data.teamManaged
          ? 'The date it happened. Blank dates fall back to Created. A team-managed space can\'t hold Holdfast\'s Occurred on field, so it isn\'t offered here.'
          : 'The date it happened. Blank dates fall back to Created.'}
      >
        <Select id="hf-date" options={fieldOptions} defaultValue={optionFor(fieldOptions, dateField)} onChange={(o) => edit(setDateField)(o.value)} />
      </Field>
      <Inline space="space.200" shouldWrap>
        <Field id="hf-fix" label="Fix takes effect">
          <DatePicker id="hf-fix" value={fixDate} onChange={edit(setFixDate)} />
        </Field>
        <Field id="hf-settle" label="Settle days before counting">
          <Textfield id="hf-settle" type="number" defaultValue={settle} onChange={(e) => edit(setSettle)(e.target.value)} />
        </Field>
      </Inline>
      <Field id="hf-red" label="The fix must show">
        <Select id="hf-red" options={REDUCTIONS} defaultValue={optionFor(REDUCTIONS, reduction)} onChange={(o) => edit(setReduction)(o.value)} />
      </Field>
      <Inline space="space.200" shouldWrap>
        <Field id="hf-alpha" label="Risk of passing by luck">
          <Select id="hf-alpha" options={ALPHAS} defaultValue={optionFor(ALPHAS, alpha)} onChange={(o) => edit(setAlpha)(o.value)} />
        </Field>
        <Field id="hf-effect" label="Plan the window for a fix that">
          <Select id="hf-effect" options={EFFECTS} defaultValue={optionFor(EFFECTS, effect)} onChange={(o) => edit(setEffect)(o.value)} />
        </Field>
      </Inline>
      <ButtonGroup>
        <Button appearance={preview ? 'default' : 'primary'} onClick={doPreview} isLoading={busy && !confirming} isDisabled={!jql.trim()}>
          Preview the plan
        </Button>
      </ButtonGroup>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {preview ? <PreviewCard p={preview} busy={busy} onSeal={() => setConfirming(true)} /> : null}
      <ModalTransition>
        {confirming ? (
          <Modal onClose={() => setConfirming(false)}>
            <ModalHeader><ModalTitle>Seal this effectiveness check?</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>
                  The metric, baseline, window and rule are frozen and hashed. Nobody can edit them afterwards; a change
                  becomes an amendment that stays on the record, marked "after data" if the window has started.
                </Text>
                <Text>A comment with the seal's hash is added to this work item, so Jira's own history dates it.</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button appearance="primary" onClick={doSeal} isLoading={busy}>Seal</Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

function ProgressCard({ e, t }) {
  if (e.phase === 'WAITING') {
    return (
      <SectionMessage appearance="information" title={`Watching starts ${fmtDate(t.window.start)}`}>
        <Text>
          In {plural(e.daysUntilStart, 'day')}: the fix takes effect {fmtDate(t.fix.date)}, then {t.fix.settleDays} settle
          days. The window runs {t.window.days} days to {fmtDate(t.window.end)}; the fix passes with at most
          {` ${plural(e.maxPassing, 'recurrence')}`}.
        </Text>
      </SectionMessage>
    );
  }
  if (e.phase === 'ENDED') {
    return (
      <SectionMessage appearance="information" title="The watch window has ended">
        <Text>The verdict is being computed from the sealed rule. Reload in a moment.</Text>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.100">
      <Text weight="semibold">Day {e.elapsedDays} of {e.windowDays}, ends {fmtDate(t.window.end)}</Text>
      <ProgressBar value={e.elapsedDays / e.windowDays} ariaLabel="Watch window progress" />
      {e.canStillPass ? (
        <SectionMessage appearance="success" title="On track">
          <Text>
            {e.ka === 0 ? 'No recurrences in the window so far' : `${plural(e.ka, 'recurrence')} so far, within the bar`}; the fix
            passes with at most {e.maxPassing}. The verdict comes when the window ends; nobody can call it early.
          </Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance="error" title="This check can no longer read Effective">
          <Text>
            {plural(e.ka, 'recurrence')} in the window already exceed the {e.maxPassing} the sealed bar allows. The verdict
            still waits for the window's end.
          </Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

const VERDICT_TITLES = {
  EFFECTIVE: 'Effective: the fix met the sealed bar',
  NOT_EFFECTIVE: 'Not effective: the reduction fell short of the bar',
  INCONCLUSIVE: 'Inconclusive: not enough evidence either way',
  VOID: 'Void: this check cannot be judged',
};

const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// A rate ratio as a percent, with one decimal where whole percents would round a bound onto 0% or 100%.
function share(x) {
  const r = Math.round(x * 100);
  return (r === 100 && x < 1) || (r === 0 && x > 0) ? `${(x * 100).toFixed(1)}%` : `${r}%`;
}

function rateText(ratio, alpha) {
  if (ratio?.estimate === null || ratio?.estimate === undefined) return '';
  const change = ratio.estimate <= 1
    ? `${Math.round((1 - ratio.estimate) * 100)}% fewer per day`
    : `${Math.round((ratio.estimate - 1) * 100)}% more per day`;
  const bound = Number.isFinite(ratio.upper)
    ? `; with ${Math.round((1 - alpha) * 100)}% confidence the new rate is at most ${share(ratio.upper)} of the old`
    : '';
  return `: ${change}${bound}`;
}

function VerdictCard({ d, t }) {
  const c = d.counts;
  return (
    <SectionMessage appearance={VERDICT_MESSAGE[d.verdict]} title={VERDICT_TITLES[d.verdict]}>
      <Stack space="space.100">
        {VERDICT_TITLES[d.verdict]?.toLowerCase().includes(d.reason.toLowerCase()) ? null : <Text>{sentence(d.reason)}.</Text>}
        <Text>
          Before the fix: {c.kb} in {c.tb} days. In the watch window: {c.ka} in {c.ta} days{rateText(d.ratio, t.rule.alpha)}.
        </Text>
        {d.extraDaysIfQuiet ? (
          <Text>If nothing else recurs, {d.extraDaysIfQuiet} more days would settle it. An extension stays on the record as an amendment after data.</Text>
        ) : null}
        <Text size="small">
          Computed by code on {fmtDate(d.evaluatedOn)}{d.demoClockDays ? ` under the demo clock (+${d.demoClockDays} days)` : ''}.
        </Text>
      </Stack>
    </SectionMessage>
  );
}

function GateMessage({ gate }) {
  return (
    <SectionMessage appearance={gate.pass ? 'success' : 'information'} title={gate.pass ? 'Closure gate: open' : 'Closure gate: blocked'}>
      <Text>{sentence(gate.message.replace(/^Holdfast: /, '').replace(/\d{4}-\d{2}-\d{2}/g, (iso) => fmtDate(iso)))}</Text>
    </SectionMessage>
  );
}

function SealedBar({ t, seal }) {
  return (
    <Stack space="space.100">
      <Text>Metric: <Code>{t.metric.jql}</Code>, counted by {t.metric.dateFieldName}.</Text>
      <Text>Baseline: {t.baseline.events} events from {fmtDate(t.baseline.start)} to {fmtDate(t.baseline.end)} ({t.baseline.days} days).</Text>
      <Text>Fix: {fmtDate(t.fix.date)}, then {t.fix.settleDays} settle days.</Text>
      <Text>Watch window: {fmtDate(t.window.start)} to {fmtDate(t.window.end)} ({t.window.days} days).</Text>
      <Text>
        Rule: at least {Math.round(t.rule.minReduction * 100)}% fewer, alpha {t.rule.alpha}, at least {t.rule.minBaselineEvents} baseline
        events. Planned for {Math.round(t.plan.power * 100)}% power if the fix removes {Math.round((1 - t.plan.assumedRatio) * 100)}% of the
        cause; passes with at most {plural(t.plan.maxRecurrences, 'recurrence')}.
      </Text>
      <Text size="small">Sealed {fmtDate(t.sealedOn)}, {t.sealedBeforeData ? 'before' : 'after'} any watch-window data existed. Seal hash <Code>{shortHash(seal.hash)}</Code>.</Text>
    </Stack>
  );
}

function RecordTable({ records, chain }) {
  const head = { cells: [{ key: 'seq', content: '#' }, { key: 'what', content: 'Record' }, { key: 'by', content: 'By' }, { key: 'when', content: 'When' }, { key: 'hash', content: 'SHA-256' }] };
  const rows = records.map((r) => ({
    key: `r${r.seq}`,
    cells: [
      { key: 'seq', content: String(r.seq) },
      { key: 'what', content: <Text>{r.summary}{r.demoClockDays ? ` (demo clock +${r.demoClockDays})` : ''}</Text> },
      { key: 'by', content: <Author id={r.author} /> },
      { key: 'when', content: fmtDate(r.createdAt) },
      { key: 'hash', content: <Code>{shortHash(r.hash)}</Code> },
    ],
  }));
  return (
    <Stack space="space.100">
      {chain.ok ? (
        <Text size="small">Chain verified: {plural(chain.count, 'record')}, each holding the SHA-256 of the one before. An edit anywhere breaks every later hash.</Text>
      ) : (
        <SectionMessage appearance="error" title="The record chain does not verify">
          <Text>Record {chain.brokenAt}: {chain.reason}. Closure stays blocked until this is investigated.</Text>
        </SectionMessage>
      )}
      <DynamicTable head={head} rows={rows} />
    </Stack>
  );
}

// After a verdict, the recurrences it counted; a later change to the data shows as drift above.
function Recurrences({ e, d }) {
  const head = { cells: [{ key: 'k', content: 'Work item' }, { key: 'd', content: 'Occurred' }] };
  const rows = (d ? d.recurrences ?? [] : e.recurrences).map((r) => ({
    key: r.key,
    cells: [{ key: 'k', content: <Link href={`/browse/${r.key}`}>{r.key}</Link> }, { key: 'd', content: fmtDate(r.date) }],
  }));
  return (
    <Stack space="space.100">
      {!e.integrity.same ? (
        <SectionMessage appearance="warning" title="The baseline changed after sealing">
          <Text>
            Added: {e.integrity.added.join(', ') || 'none'}. Removed: {e.integrity.removed.join(', ') || 'none'}. If this
            stands when the window ends, the verdict is VOID.
          </Text>
        </SectionMessage>
      ) : null}
      <DynamicTable head={head} rows={rows} emptyView={d || e.phase === 'ENDED' ? 'No recurrences in the watch window.' : 'No recurrences in the watch window so far.'} />
    </Stack>
  );
}

function ReasonModal({ title, intro, confirmLabel, appearance, withDays, defaultDays, onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  const [days, setDays] = useState(String(defaultDays ?? 30));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const err = await onConfirm({ reason, days: Number(days) });
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <Modal onClose={onClose}>
      <ModalHeader><ModalTitle>{title}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          <Text>{intro}</Text>
          {withDays ? (
            <Field id="hf-days" label="Extra days">
              <Textfield id="hf-days" type="number" defaultValue={days} onChange={(e) => setDays(e.target.value)} />
            </Field>
          ) : null}
          <Field id="hf-reason" label="Reason (sealed into the record)">
            <TextArea id="hf-reason" defaultValue={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Cancel</Button>
        <Button appearance={appearance} onClick={submit} isLoading={busy}>{confirmLabel}</Button>
      </ModalFooter>
    </Modal>
  );
}

function CheckView({ data, onChange }) {
  const t = data.terms;
  const e = data.evaluation;
  const d = data.decided;
  const [modal, setModal] = useState(null);
  const act = (name) => async (payload) => {
    const res = await call(name, payload);
    if (!res.ok) return res.error;
    setModal(null);
    onChange(res.data);
    return null;
  };
  // The reviewer lives in Rovo chat. Where Rovo isn't on in Jira, say so instead of a button that does nothing.
  const [rovoState, setRovoState] = useState('unknown');
  useEffect(() => {
    let live = true;
    rovo.isEnabled().then(
      (on) => live && setRovoState(on === false ? 'off' : 'on'),
      () => live && setRovoState('unknown'),
    );
    return () => {
      live = false;
    };
  }, []);
  const ask = async () => {
    try {
      await rovo.open({ ...AGENT, prompt: `Review the effectiveness check on ${data.issue.key} for an auditor.` });
    } catch {
      setRovoState('failed');
    }
  };
  return (
    <Stack space="space.200">
      <ClockBanner clock={data.clock} />
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <VerdictLozenge verdict={d?.verdict} phase={e.phase} />
        <Text size="small">Sealed {fmtDate(t.sealedOn)} by</Text>
        <Author id={data.seal.by} />
      </Inline>
      <Flags
        flags={[
          t.sealedBeforeData ? { text: 'Sealed before data', appearance: 'success' } : { text: 'Sealed after data', appearance: 'removed' },
          data.amendments.some((a) => /after data/.test(a.summary)) ? { text: 'Amended after data', appearance: 'removed' } : null,
          data.override ? { text: 'Closed by override', appearance: 'removed' } : null,
          !e.integrity.same ? { text: 'Baseline changed', appearance: 'removed' } : null,
          !data.chain.ok ? { text: 'Record chain broken', appearance: 'removed' } : null,
          data.drift ? { text: 'Data changed since the verdict', appearance: 'moved' } : null,
        ]}
      />
      {d ? <VerdictCard d={d} t={t} /> : <ProgressCard e={e} t={t} />}
      {data.override ? (
        <SectionMessage appearance="error" title="Closed by override, not by evidence">
          <Stack space="space.100">
            <Text>{data.override.reason}</Text>
            <Inline space="space.050" alignBlock="center" shouldWrap>
              <Text size="small">Recorded {fmtDate(data.override.overriddenOn)} by</Text>
              <Author id={data.override.by} />
              <Text size="small">as {data.override.role ?? 'admin'}.</Text>
            </Inline>
            <Text size="small">The verdict at the time: {VERDICT_WORDS[data.override.verdictAtOverride] ?? 'none yet'}.</Text>
          </Stack>
        </SectionMessage>
      ) : null}
      {data.drift ? (
        <SectionMessage appearance="warning" title="The data changed after the verdict">
          <Text>
            Today the same rule would read {data.drift.verdictNow} with {plural(data.drift.kaNow, 'recurrence')}. The recorded verdict
            stands; look at the late or edited work items.
          </Text>
        </SectionMessage>
      ) : null}
      <GateMessage gate={data.gate} />
      <EventsChart data={data.chart} />
      <Tabs id="hf-tabs">
        <TabList>
          <Tab>Recurrences ({d ? d.counts.ka : e.ka})</Tab>
          <Tab>Sealed bar</Tab>
          <Tab>Record</Tab>
        </TabList>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.150' })}><Recurrences e={e} d={d} /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.150' })}><SealedBar t={t} seal={data.seal} /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.150' })}><RecordTable records={data.records} chain={data.chain} /></Box></TabPanel>
      </Tabs>
      {rovoState === 'off' || rovoState === 'failed' ? (
        <SectionMessage appearance="information" title="Rovo chat isn't available on this site">
          <Text>
            {`${rovoState === 'off'
              ? 'Rovo isn\'t on in Jira for this site, so the Effectiveness Reviewer can\'t open here.'
              : 'Jira didn\'t open Rovo chat for the Effectiveness Reviewer.'} A site admin manages Rovo in Atlassian `
              + 'Administration under AI and Rovo. Everything the agent reads is on this panel, and outside agents get the '
              + 'same record through Holdfast\'s MCP tools.'}
          </Text>
        </SectionMessage>
      ) : null}
      <ButtonGroup>
        <Button onClick={ask} isDisabled={rovoState === 'off'}>Ask the Effectiveness Reviewer</Button>
        {d?.verdict === 'INCONCLUSIVE' && !data.override && data.canAdmin ? (
          <Button onClick={() => setModal('extend')}>Extend the window</Button>
        ) : null}
        {!data.override && data.canAdmin && d?.verdict !== 'EFFECTIVE' ? (
          <Button appearance="subtle" onClick={() => setModal('override')}>Record an override</Button>
        ) : null}
      </ButtonGroup>
      <ModalTransition>
        {modal === 'override' ? (
          <ReasonModal
            title="Record an override"
            intro="An override opens the closure gate without evidence. It is sealed into the record with your name and reason, and the panel shows it in red from now on."
            confirmLabel="Record override"
            appearance="danger"
            onClose={() => setModal(null)}
            onConfirm={({ reason }) => act('override')({ reason })}
          />
        ) : null}
        {modal === 'extend' ? (
          <ReasonModal
            title="Extend the watch window"
            intro="Extending after seeing an inconclusive result raises the risk of passing by luck, so the amendment is marked 'after data' on the record."
            confirmLabel="Extend"
            appearance="warning"
            withDays
            defaultDays={d?.extraDaysIfQuiet ?? 30}
            onClose={() => setModal(null)}
            onConfirm={({ reason, days }) => act('extend')({ reason, days })}
          />
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

function App() {
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const load = useCallback(async () => {
    setSt((prev) => ({ ...prev, loading: true, error: null }));
    const res = await call('getPanel');
    setSt(res.ok ? { loading: false, data: res.data, error: null } : { loading: false, data: null, error: res.error });
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  if (st.loading && !st.data) return <Spinner label="Loading the effectiveness check" />;
  if (st.error) {
    return (
      <SectionMessage appearance="error" title="Holdfast could not load this check">
        <Text>{st.error}</Text>
        <Button onClick={load}>Try again</Button>
      </SectionMessage>
    );
  }
  const data = st.data;
  const replace = (next) => setSt({ loading: false, error: null, data: { ...next, canAdmin: data.canAdmin } });
  if (data.state === 'NONE') {
    return (
      <Stack space="space.200">
        <ClockBanner clock={data.clock} />
        <PlanForm data={data} onSealed={replace} />
      </Stack>
    );
  }
  return <CheckView data={data} onChange={replace} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

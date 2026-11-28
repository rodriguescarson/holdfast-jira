import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Button, ButtonGroup, SectionMessage, Spinner, DynamicTable, Link, Badge, xcss,
} from '@forge/react';
import { call, fmtDate, pct, plural, VerdictLozenge, ClockBanner, Flags, VERDICT_WORDS } from './common.jsx';

const card = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
});

function progressText(c) {
  if (c.verdict) return `${plural(c.ka ?? 0, 'recurrence')} in ${c.window.days} days`;
  if (c.phase === 'WAITING') return `Starts ${fmtDate(c.window.start)}`;
  if (c.phase === 'ENDED') return 'Window ended; verdict due';
  return `Day ${c.elapsedDays} of ${c.windowDays}: ${plural(c.ka, 'recurrence')} (passes with at most ${c.maxPassing})`;
}

function ChecksTable({ checks }) {
  const head = {
    cells: [
      { key: 'capa', content: 'CAPA' },
      { key: 'window', content: 'Watch window' },
      { key: 'progress', content: 'Progress' },
      { key: 'verdict', content: 'Verdict' },
      { key: 'flags', content: 'Flags' },
    ],
  };
  const rows = checks.map((c) => ({
    key: c.issueId,
    cells: [
      {
        key: 'capa',
        content: (
          <Stack space="space.025">
            <Link href={`/browse/${c.issueKey}`}>{c.issueKey}</Link>
            {c.title ? <Text size="small">{c.title}</Text> : null}
          </Stack>
        ),
      },
      { key: 'window', content: `${fmtDate(c.window.start)} to ${fmtDate(c.window.end)}` },
      { key: 'progress', content: progressText(c) },
      { key: 'verdict', content: <VerdictLozenge verdict={c.verdict} phase={c.phase} /> },
      {
        key: 'flags',
        content: (
          <Flags
            flags={[
              c.sealedBeforeData ? null : { text: 'Sealed after data', appearance: 'removed' },
              c.afterData && c.sealedBeforeData ? { text: 'Amended after data', appearance: 'removed' } : null,
              c.overridden ? { text: 'Override', appearance: 'removed' } : null,
              c.baselineChanged ? { text: 'Baseline changed', appearance: 'removed' } : null,
              c.verdict && c.verdictDemoClockDays ? { text: 'Demo clock verdict', appearance: 'default' } : null,
              !c.verdict && c.phase === 'RUNNING' && !c.canStillPass ? { text: 'Cannot pass', appearance: 'removed' } : null,
            ]}
          />
        ),
      },
    ],
  }));
  return <DynamicTable head={head} rows={rows} rowsPerPage={20} emptyView="No sealed checks in this project yet. Open a CAPA and use its Effectiveness check panel." />;
}

function Summary({ checks }) {
  const count = (pred) => checks.filter(pred).length;
  const items = [
    { label: 'Watching', n: count((c) => !c.verdict && c.phase !== 'WAITING') },
    { label: 'Not started', n: count((c) => !c.verdict && c.phase === 'WAITING') },
    ...Object.entries(VERDICT_WORDS).map(([v, label]) => ({ label, n: count((c) => c.verdict === v) })),
  ];
  return (
    <Inline space="space.200" shouldWrap>
      {items.map((i) => (
        <Inline key={i.label} space="space.050" alignBlock="center">
          <Badge appearance={i.n ? 'primary' : 'default'}>{i.n}</Badge>
          <Text>{i.label}</Text>
        </Inline>
      ))}
    </Inline>
  );
}

function FalsePassTable({ rows }) {
  const head = {
    cells: [
      { key: 'rate', content: 'Defect seen' },
      { key: 'naive', content: '"No recurrence in 90 days" passes anyway' },
      { key: 'need', content: 'Zero-recurrence window the data needs' },
    ],
  };
  return (
    <DynamicTable
      head={head}
      rows={rows.map((r) => ({
        key: String(r.perYear),
        cells: [
          { key: 'rate', content: `${r.perYear} times a year` },
          { key: 'naive', content: pct(r.naive90) },
          { key: 'need', content: `${r.zeroDays} days` },
        ],
      }))}
    />
  );
}

function DemoTools({ view, reload }) {
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const run = async (name, payload, label) => {
    setBusy(label);
    setNote(null);
    const res = await call(name, payload);
    setBusy(null);
    if (!res.ok) {
      setNote({ appearance: 'error', text: res.error });
      return;
    }
    const r = res.data;
    setNote({ appearance: 'success', text: `Evaluated as of ${fmtDate(r.today)}: ${plural(r.refreshed, 'check')} refreshed, ${plural(r.finalized, 'verdict')} issued${r.failed ? `, ${r.failed} failed` : ''}${r.missing ? `, ${r.missing} set aside (work item deleted)` : ''}.` });
    reload();
  };
  // The load runs as several short calls (Forge limits each UI call to 25 seconds); each creates up to 15 work items.
  const loadSample = async () => {
    setBusy('load');
    setNote({ appearance: 'information', text: 'Creating the sample work items...' });
    let res = await call('loadSample');
    let waits = 0;
    for (let i = 0; i < 40 && res.ok && res.data.state === 'LOADING'; i += 1) {
      setNote({ appearance: 'information', text: `Creating the sample work items: ${res.data.created} of ${res.data.total}...` });
      if (res.data.busy) {
        waits += 1;
        if (waits > 10) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      res = await call('loadSample');
    }
    setBusy(null);
    if (!res.ok) {
      setNote({ appearance: 'error', text: `${res.error} Click Load sample data to start again.` });
    } else if (res.data.state === 'LOADED') {
      const d = res.data;
      setNote({ appearance: 'success', text: `Created ${d.workItems} work items: ${d.capas.map((c) => c.key).join(', ')}. Open ${d.capas[0].key} to plan and seal its check.` });
    } else {
      setNote({ appearance: 'warning', text: 'Another load of the sample is still running. Reload this page in a minute.' });
    }
    reload();
  };
  const days = view.clock.demoDays;
  const sampleState = view.sample?.state;
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Heading size="xsmall">Try it</Heading>
        <Text>
          Load three sample CAPAs from an infusion pump line with a year of nonconformances each. Two come sealed; seal
          the third yourself. Then move the demo clock forward to watch the windows close.
        </Text>
        {view.teamManaged && sampleState !== 'LOADED' ? (
          <SectionMessage appearance="information" title="The sample needs a company-managed space">
            <Text>
              This is a team-managed space. It keeps only its own fields, so Jira would drop the sample's Occurred on
              dates here. Create a company-managed space (Create space, pick a template, then set How your space is
              managed to Company-managed), open its Effectiveness checks page and load the sample there.
            </Text>
          </SectionMessage>
        ) : null}
        <ButtonGroup>
          {view.isProjectAdmin && sampleState !== 'LOADED' && !view.teamManaged ? (
            <Button appearance="primary" isLoading={busy === 'load'} isDisabled={Boolean(busy)} onClick={loadSample}>
              {sampleState === 'LOADING' ? 'Finish loading sample data' : 'Load sample data'}
            </Button>
          ) : null}
          <Button isLoading={busy === 'run'} onClick={() => run('runNow', undefined, 'run')}>Run evaluation now</Button>
        </ButtonGroup>
        {view.isAdmin ? (
          <Stack space="space.100">
            <Text weight="semibold">Demo clock: {days ? `+${days} days (today is ${fmtDate(view.clock.today)})` : 'off'}</Text>
            <ButtonGroup>
              {[30, 130, 430].map((n) => (
                <Button key={n} isDisabled={days === n} isLoading={busy === `c${n}`} onClick={() => run('setClock', { days: n }, `c${n}`)}>+{n} days</Button>
              ))}
              <Button appearance="subtle" isDisabled={!days} isLoading={busy === 'c0'} onClick={() => run('setClock', { days: 0 }, 'c0')}>Reset</Button>
            </ButtonGroup>
            <Text size="small">The demo clock is for trying Holdfast. Every record written while it is on says so.</Text>
          </Stack>
        ) : null}
        {note ? <SectionMessage appearance={note.appearance}><Text>{note.text}</Text></SectionMessage> : null}
      </Stack>
    </Box>
  );
}

function App() {
  const [st, setSt] = useState({ loading: true, view: null, error: null });
  const load = useCallback(async () => {
    setSt((prev) => ({ ...prev, loading: true }));
    const res = await call('getProject');
    setSt(res.ok ? { loading: false, view: res.data, error: null } : { loading: false, view: null, error: res.error });
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  if (st.loading && !st.view) return <Spinner label="Loading effectiveness checks" />;
  if (st.error) {
    return (
      <SectionMessage appearance="error" title="Holdfast could not load this project">
        <Text>{st.error}</Text>
        <Button onClick={load}>Try again</Button>
      </SectionMessage>
    );
  }
  const v = st.view;
  return (
    <Stack space="space.300">
      <Text>Write the bar before the fix. Code, not people, reads the result.</Text>
      <ClockBanner clock={v.clock} />
      <Summary checks={v.checks} />
      <ChecksTable checks={v.checks} />
      <DemoTools view={v} reload={load} />
      <Stack space="space.100">
        <Heading size="small">Why the window is not a fixed 90 days</Heading>
        <Text>
          If a fix changes nothing, a rare defect still goes quiet for a while by chance. A fixed "no recurrence in 90 days"
          check passes such fixes this often; Holdfast sizes each window from the defect's own rate instead (alpha 5%).
        </Text>
        <FalsePassTable rows={v.falsePass} />
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

import React from 'react';
import { Lozenge, SectionMessage, StackBarChart, Text, Inline, User } from '@forge/react';
import { invoke } from '@forge/bridge';

// invoke() that never throws: { ok, data } or { ok: false, error }.
export async function call(name, payload) {
  try {
    const res = await invoke(name, payload);
    return res ?? { ok: false, error: 'No answer from Holdfast.' };
  } catch (err) {
    return { ok: false, error: `Holdfast could not be reached: ${err?.message ?? err}` };
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * 86400000).toISOString().slice(0, 10);
}
// Whole percents, with one decimal under 1% so a small chance never reads as 0%.
export const pct = (x, digits) => {
  if (digits !== undefined) return `${(x * 100).toFixed(digits)}%`;
  if (x > 0 && x < 0.001) return 'under 0.1%';
  return `${(x * 100).toFixed(x > 0 && x < 0.01 ? 1 : 0)}%`;
};
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const shortHash = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-4)}` : '');

export const VERDICT_WORDS = {
  EFFECTIVE: 'Effective',
  NOT_EFFECTIVE: 'Not effective',
  INCONCLUSIVE: 'Inconclusive',
  VOID: 'Void',
};
const VERDICT_LOZENGE = { EFFECTIVE: 'success', NOT_EFFECTIVE: 'removed', INCONCLUSIVE: 'moved', VOID: 'default' };
export const VERDICT_MESSAGE = { EFFECTIVE: 'success', NOT_EFFECTIVE: 'error', INCONCLUSIVE: 'warning', VOID: 'warning' };

export function VerdictLozenge({ verdict, phase }) {
  if (verdict) return <Lozenge appearance={VERDICT_LOZENGE[verdict]} isBold>{VERDICT_WORDS[verdict]}</Lozenge>;
  if (phase === 'WAITING') return <Lozenge appearance="new">Sealed, not started</Lozenge>;
  if (phase === 'ENDED') return <Lozenge appearance="inprogress">Awaiting verdict</Lozenge>;
  return <Lozenge appearance="inprogress">Watching</Lozenge>;
}

export function Author({ id }) {
  if (!id) return <Text>-</Text>;
  if (id === 'holdfast') return <Text>Holdfast (code)</Text>;
  return <User accountId={id} />;
}

export function ClockBanner({ clock }) {
  if (!clock?.demoDays) return null;
  return (
    <SectionMessage appearance="discovery" title={`Demo clock: +${clock.demoDays} days`}>
      <Text>
        Holdfast treats today as {fmtDate(clock.today)} (really {fmtDate(clock.realToday)}). Every record written now
        carries the demo clock, so nobody mistakes it for real elapsed time.
      </Text>
    </SectionMessage>
  );
}

const PALETTE = [
  { key: 'Baseline', value: '#8590A2' },
  { key: 'Before the window', value: '#B8ACF6' },
  { key: 'In the watch window', value: '#E2483D' },
];
export function EventsChart({ data, title }) {
  if (!data?.length) return null;
  return (
    <StackBarChart
      data={data}
      xAccessor="month"
      yAccessor="count"
      colorAccessor="phase"
      colorPalette={PALETTE}
      height={220}
      title={title ?? 'Nonconformances per month'}
      hideMenu
      showBorder={false}
    />
  );
}

export function Flags({ flags }) {
  const shown = flags.filter(Boolean);
  if (!shown.length) return null;
  return (
    <Inline space="space.050" shouldWrap>
      {shown.map((f) => <Lozenge key={f.text} appearance={f.appearance ?? 'default'}>{f.text}</Lozenge>)}
    </Inline>
  );
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_SCENARIOS, SAMPLE_PLAN, sampleEvents } from '../src/engine/sample-plan.js';
import { previewPlan, buildSealBody, evaluate, defaultBaseline, addDays, eventsIn, DEFAULT_RULE } from '../src/engine/check.js';

// Each sample scenario, sealed on load day and read the day after its window ends, gives the verdict its story needs.
for (const today of ['2026-11-21', '2027-01-15', '2027-03-01']) {
  for (const s of SAMPLE_SCENARIOS) {
    test(`sample ${s.id} loaded ${today} reads ${s.expected}`, () => {
      const events = sampleEvents(s, today).map((e, i) => ({ key: `S-${i + 1}`, date: e.date }));
      const baseline = defaultBaseline(today);
      const fixDate = addDays(today, SAMPLE_PLAN.fixInDays);
      const rule = { ...DEFAULT_RULE, alpha: SAMPLE_PLAN.alpha, minReduction: SAMPLE_PLAN.minReduction };
      const preview = previewPlan({ events, baseline, fixDate, settleDays: SAMPLE_PLAN.settleDays, rule, assumedRatio: 0, today });
      assert.equal(preview.kb, s.perYear, 'every baseline event lands inside the baseline year');
      assert.equal(preview.plan.feasible, true);
      const sealed = buildSealBody({
        capa: { key: 'X-1' }, metric: {}, baseline, fixDate, settleDays: SAMPLE_PLAN.settleDays, rule, assumedRatio: 0,
        power: 0.8, preview, sealedOn: today,
      });
      assert.equal(sealed.sealedBeforeData, true);
      const keys = eventsIn(events, baseline.start, baseline.end).map((e) => e.key);
      const end = evaluate(sealed, { baselineKeys: keys, windowEvents: events }, addDays(sealed.window.end, 1));
      assert.equal(end.result.verdict, s.expected, `ka ${end.ka} in ${sealed.window.days} days`);
      // The scripted events after the fix fall where the story puts them.
      const inWindow = s.future.filter((d) => d >= SAMPLE_PLAN.fixInDays + SAMPLE_PLAN.settleDays && d < SAMPLE_PLAN.fixInDays + SAMPLE_PLAN.settleDays + sealed.window.days);
      assert.equal(end.ka, inWindow.length);
    });
  }
}

test('sample events are reproducible', () => {
  const a = sampleEvents(SAMPLE_SCENARIOS[0], '2026-11-21');
  const b = sampleEvents(SAMPLE_SCENARIOS[0], '2026-11-21');
  assert.deepEqual(a, b);
});

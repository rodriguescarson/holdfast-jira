// The sample quality data a judge or trainer can load into a project: three CAPAs on an infusion pump line, a
// year of nonconformances before each fix, and a few scripted events after it. Pure, so tests can check that the
// scenarios end the way the story says (one fix works, one does not, one rare defect needs more time).
import { addDays } from './check.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// fixInDays: the fix takes effect a week after loading, so every sample check is sealed before its data exists.
export const SAMPLE_PLAN = Object.freeze({ fixInDays: 7, settleDays: 14, alpha: 0.05, minReduction: 0.5, assumedRatio: 0 });

export const SAMPLE_SCENARIOS = [
  {
    id: 'seal-leak',
    label: 'hf-seal-leak',
    perYear: 12,
    sealByLoader: false,
    expected: 'EFFECTIVE',
    // One leak during the settle period (before counting starts), then none.
    future: [10],
    capa: {
      summary: 'CAPA: Housing seal leaks on infusion pump IP-200',
      problem: 'Units fail the final helium leak test at the housing seal, about once a month.',
      cause: 'The O-ring groove depth drifts as the moulding tool wears, so the seal is under-compressed.',
      action: 'Replace the groove insert with a hardened one and add a groove-depth check to first-article inspection.',
    },
    nc: (lot) => `NC: Housing seal leak at final leak test (lot ${lot})`,
  },
  {
    id: 'label-misprint',
    label: 'hf-label-misprint',
    perYear: 18,
    sealByLoader: true,
    expected: 'NOT_EFFECTIVE',
    // Retraining did not touch the cause: misprints keep coming at about the old rate or worse.
    future: [24, 31, 39, 48, 57, 70],
    capa: {
      summary: 'CAPA: Lot numbers misprinted on IP-200 carton labels',
      problem: 'Carton labels show a wrong or smudged lot number, caught at packing inspection.',
      cause: 'Thermal printhead pressure drops after ribbon changes.',
      action: 'Retrain packers on the ribbon-change procedure (SOP-PK-014 rev C).',
    },
    nc: (lot) => `NC: Carton label lot number misprinted (lot ${lot})`,
  },
  {
    id: 'sterile-breach',
    label: 'hf-sterile-breach',
    perYear: 4,
    sealByLoader: true,
    expected: 'INCONCLUSIVE',
    // A rare defect: one breach in a long window says little either way.
    future: [190],
    capa: {
      summary: 'CAPA: Sterile barrier seal breach on tubing set trays',
      problem: 'A tray lid seal fails the dye penetration test a few times a year.',
      cause: 'Seal-bar temperature overshoots after long idle periods.',
      action: 'Add a warm-up hold to the sealer start-up sequence and log seal-bar temperature for every batch.',
    },
    nc: (lot) => `NC: Tray lid seal failed dye penetration test (lot ${lot})`,
  },
];

// A year of baseline events spread with jitter, then the scripted events. Offsets are days from `today`.
export function sampleEvents(scenario, today, seed = 20261121) {
  const rand = mulberry32(seed + scenario.perYear);
  const lot = (offset) => `${addDays(today, offset).slice(2, 4)}-${String(100 + Math.floor(rand() * 900))}`;
  const spacing = 365 / scenario.perYear;
  const out = [];
  for (let i = 0; i < scenario.perYear; i += 1) {
    const raw = -365 + Math.floor((i + 0.5) * spacing + (rand() - 0.5) * 0.7 * spacing);
    const offset = Math.min(-1, Math.max(-365, raw));
    out.push({ offset, date: addDays(today, offset), lot: lot(offset) });
  }
  for (const offset of scenario.future) out.push({ offset, date: addDays(today, offset), lot: lot(offset) });
  return out;
}

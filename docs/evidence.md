# Evidence ledger

Every number used in the pitch, with the script that produced it. Re-run before quoting.

## E1. Naive "no recurrence in 90 days" checks vs the sealed rule (measured Nov 21, 2026; re-run Nov 26, same numbers)
Script: `node scripts/sim_false_pass.mjs` (100,000 seeded runs per row; rule: alpha 0.05, at least 50% reduction,
baseline 365 days; "fix did nothing" means the rate after the fix equals the rate before).

| Defect rate | Zero-recurrence window the data needs | Naive 90-day check passes anyway (theory / sim) | Sealed rule reads EFFECTIVE anyway |
|---|---|---|---|
| 4 a year | 406.9 days (plan 407) | 37.3% / 37.1% | 2.49% |
| 6 a year | 236.4 days (plan 237) | 22.8% / 22.9% | 2.16% |
| 12 a year | 103.5 days (plan 104) | 5.2% / 5.2% | 2.25% |
| 24 a year | 48.5 days (plan 49) | 0.3% / 0.3% | 2.15% |

Reading: one fixed window does not fit all CAPAs. For a defect seen four times a year a 90-day check passes by luck
more than one time in three, and close to one in four at six a year; for frequent defects it is fine. The sealed
rule's false-pass rate stays under alpha (the exact conditional test is conservative, about 2.2% at a nominal 5%).

The price of that strictness (closed form, computed with node on Nov 27, 2026): a mid-p test would plan the
zero-recurrence window as `365 × (0.10^(-1/kb) - 1)` instead of `365 × (0.05^(-1/kb) - 1)`, that is 77.2 days (plan
78) instead of 104 at 12 a year, 171 instead of 237 at 6, and 285 instead of 407 at 4. Holdfast keeps the exact test:
in an audit, a false EFFECTIVE costs more than a longer wait. The story quotes the 12 a year pair.

Tests: `pnpm test` (56 pass on Nov 27, 2026; 49 on Nov 21): statistics (including a 20,000-run simulation bound), the record
chain, the check model, the three sample stories at three load dates, and end-to-end service tests against an
in-memory Jira (seal, verdicts under the demo clock, gate, extension, override, a tampered record, late data).

## E2. The sample stories (measured Nov 21, 2026, `test/sample.test.mjs`)
Sealed a week before each fix with alpha 0.05, at least 50% fewer, 14 settle days, planned for a fix that removes the
cause:

| Sample CAPA | Baseline | Window the plan needs | After the fix | Verdict |
|---|---|---|---|---|
| Housing seal leak | 12 a year | 104 days | one leak in the settle period, none in the window | EFFECTIVE |
| Carton label misprint (retraining) | 18 a year | 67 days | 6 in the window | NOT EFFECTIVE |
| Sterile barrier breach | 4 a year | 407 days | 1 in the window | INCONCLUSIVE |

## E3. The regulation (read Nov 26, 2026)
- ISO 13485:2016 clause 8.5.2 (corrective action) requires reviewing the effectiveness of the corrective action
  taken.
- The FDA's Quality Management System Regulation (QMSR, 21 CFR 820) took effect on February 2, 2026 and incorporates
  ISO 13485:2016 by reference.
- Sources: https://www.fda.gov/quality-systems-regulation and the final rule in the Federal Register, document
  2024-01709: https://www.federalregister.gov/documents/2024/02/02/2024-01709/medical-devices-quality-system-regulation-amendments

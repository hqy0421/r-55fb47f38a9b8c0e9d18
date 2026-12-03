import type { ObservationDraft } from '../observations/readings';
import { installTraining } from '../journal/training';
import { SurveyJournal, type JournalStorage } from '../journal/survey';
import type { IdentityDraft } from './identity';
import type { PairingSubmission, PairingSubmissionDraft } from './submission';

export const CHANGE_TIME = '2026-12-01T08:00:00.000Z';

/**
 * Synthetic multi-year scenario at Alder Hollow (Q01):
 * - 2024 used the old O-code grid; four confirmed links renumber O1..O4 to the
 *   canonical E1/E2/I1/I2 points in the 2025 campaign.
 * - The 2025 E1 code is identical to the 2026 summer E1 code, but the field
 *   team confirmed the 2026 stake is a different physical location, so that
 *   code match must never be paired.
 * - Extra 2026 summer readings fill E2/I1/I2 so the 2025→2026 comparison has
 *   real paired deltas.
 */
export const CHANGE_IDENTITIES: readonly IdentityDraft[] = [
  {
    siteId: 'Q01', verdict: 'same-place',
    left: { visitId: 'Q01-S24', cellId: 'O1' }, right: { visitId: 'Q01-S25', cellId: 'E1' },
    basis: 'Old marker stake M-01 and the 2025 E1 post share the same marker hole; photo and track match.',
    confirmedBy: 'avery',
  },
  {
    siteId: 'Q01', verdict: 'same-place',
    left: { visitId: 'Q01-S24', cellId: 'O2' }, right: { visitId: 'Q01-S25', cellId: 'E2' },
    basis: 'North line at 2 m matches the O2 peg and the E2 post; compass bearing rechecked in 2026.',
    confirmedBy: 'avery',
  },
  {
    siteId: 'Q01', verdict: 'same-place',
    left: { visitId: 'Q01-S24', cellId: 'O3' }, right: { visitId: 'Q01-S25', cellId: 'I1' },
    basis: 'Interior point beside the same alder root; root landmarks and offset measurements agree.',
    confirmedBy: 'avery',
  },
  {
    siteId: 'Q01', verdict: 'same-place',
    left: { visitId: 'Q01-S24', cellId: 'O4' }, right: { visitId: 'Q01-S25', cellId: 'I2' },
    basis: 'Far interior peg survives under the log; distances to I2 corners match the 2024 sketch.',
    confirmedBy: 'avery',
  },
  {
    siteId: 'Q01', verdict: 'different-place',
    left: { visitId: 'Q01-S25', cellId: 'E1' }, right: { visitId: 'Q01-B', cellId: 'E1' },
    basis: 'The 2026 E1 stake was re-laid about 14 m from the 2025 marker after the old post was lost; same code, not the same spot.',
    confirmedBy: 'avery',
  },
];

export const CHANGE_HISTORICAL_TRIALS: readonly ObservationDraft[] = [
  // Summer 2024, old register and old codes, Nadia (long-serving crew).
  { visitId: 'Q01-S24', cellId: 'O1', observerId: 'nadia', taxonomyId: '2024a', fields: { M24: '30', S24: '20', F24: '10' } },
  { visitId: 'Q01-S24', cellId: 'O2', observerId: 'nadia', taxonomyId: '2024a', fields: { M24: '40', S24: '15', F24: '12' } },
  { visitId: 'Q01-S24', cellId: 'O3', observerId: 'nadia', taxonomyId: '2024a', fields: { M24: '50', S24: '25', F24: '8' } },
  { visitId: 'Q01-S24', cellId: 'O4', observerId: 'nadia', taxonomyId: '2024a', fields: { M24: '60', S24: '20', F24: '6' } },
  // Summer 2025, canonical codes. E1 moss is 45 before the late backfill.
  { visitId: 'Q01-S25', cellId: 'E1', observerId: 'nadia', taxonomyId: '2025a', fields: { M25: '45', S25: '30', F25: '10' } },
  { visitId: 'Q01-S25', cellId: 'E2', observerId: 'nadia', taxonomyId: '2025a', fields: { M25: '55', S25: '18', F25: '14' } },
  { visitId: 'Q01-S25', cellId: 'I1', observerId: 'nadia', taxonomyId: '2025a', fields: { M25: '45', S25: '28', F25: '9' } },
  { visitId: 'Q01-S25', cellId: 'I2', observerId: 'nadia', taxonomyId: '2025a', fields: { M25: '50', S25: '22', F25: '7' } },
  // Additional 2026 summer readings so 2025→2026 pairs exist beyond E1.
  { visitId: 'Q01-B', cellId: 'E2', observerId: 'mei', taxonomyId: '2026b', fields: { VM: '60', RS: '48', CL: '14' } },
  { visitId: 'Q01-B', cellId: 'I1', observerId: 'mei', taxonomyId: '2026b', fields: { VM: '40', RS: '30', CL: '8' } },
  { visitId: 'Q01-B', cellId: 'I2', observerId: 'mei', taxonomyId: '2026b', fields: { VM: '55', RS: '42', CL: '6' } },
];

/**
 * Frequent historical backfill: Tom's re-measurement of the 2025 E1 moss
 * arrives after the 2024→2025 pairing was submitted. The 27-point moss
 * disagreement reopens the cell review, so the E1 pair becomes pending in the
 * live report while the submitted snapshot keeps the original pairing.
 */
export const CHANGE_BACKFILL: ObservationDraft = {
  visitId: 'Q01-S25', cellId: 'E1', observerId: 'tom', taxonomyId: '2025a',
  fields: { M25: '72', S25: '31', F25: '11' },
};

export const CHANGE_SUBMISSION: PairingSubmissionDraft = {
  siteId: 'Q01',
  earlierVisitId: 'Q01-S24',
  laterVisitId: 'Q01-S25',
  recipient: 'Wei Chen · colleague',
  note: 'Summer paired cover change 2024 → 2025 at Alder Hollow, handed over before the 2025 E1 backfill.',
};

export type SeedOptions = {
  identities?: readonly IdentityDraft[];
  trials?: readonly ObservationDraft[];
  backfill?: ObservationDraft;
  submission?: PairingSubmissionDraft;
  withIdentities?: boolean;
  withTrials?: boolean;
  withSubmission?: boolean;
  withBackfill?: boolean;
};

export type SeedResult = { submission?: PairingSubmission };

/**
 * Drive the full scenario through the real journal write path (revision-gated
 * compare-and-append), so tests and the in-app demo exercise production logic.
 */
export async function seedChangeScenario(journal: SurveyJournal, options: SeedOptions = {}): Promise<SeedResult> {
  const {
    identities = CHANGE_IDENTITIES,
    trials = CHANGE_HISTORICAL_TRIALS,
    backfill = CHANGE_BACKFILL,
    submission = CHANGE_SUBMISSION,
    withIdentities = true,
    withTrials = true,
    withSubmission = true,
    withBackfill = true,
  } = options;

  let state = await journal.snapshot();
  if (withIdentities) {
    for (const draft of identities) {
      await journal.confirmIdentity(state.revision, draft);
      state = await journal.snapshot();
    }
  }
  if (withTrials) {
    for (const draft of trials) {
      await journal.observe(state.revision, draft);
      state = await journal.snapshot();
    }
  }
  let saved: PairingSubmission | undefined;
  if (withSubmission) {
    saved = await journal.submitPairing(state.revision, submission);
    state = await journal.snapshot();
  }
  if (withBackfill) {
    await journal.observe(state.revision, backfill);
  }
  return { submission: saved };
}

/** One-click demo loader for the app: builds the training visit first if needed. */
export async function loadChangeDemo(storage: JournalStorage): Promise<{ alreadyInstalled: boolean }> {
  if ((await storage.read()).length === 0) await installTraining(storage);
  // The scenario is dated at CHANGE_TIME so its qualifications and chronology are
  // reproducible regardless of the device clock; later user writes use the
  // app journal's real clock.
  const journal = new SurveyJournal(storage, undefined, undefined, undefined, () => CHANGE_TIME);
  const state = await journal.snapshot();
  if (state.observations.some((item) => item.visitId === 'Q01-S24')) {
    return { alreadyInstalled: true };
  }
  await seedChangeScenario(journal);
  return { alreadyInstalled: false };
}

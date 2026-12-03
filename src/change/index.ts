/**
 * Public surface for the same-physical-point paired change analysis:
 * identity ledger resolution, paired-delta reports, immutable pairing
 * submissions and the synthetic multi-year demo scenario.
 */
export * from './identity';
export {
  buildPairedChange,
  buildChangeSeries,
  taxonChange,
  EXIT_REASON_LABELS,
  type ChangeInputs,
  type ChangeQuery,
  type PairExitReason,
  type EndpointState,
  type ChangeEndpoint,
  type ChangePair,
  type StratumChange,
  type TaxonChange,
  type UnpairedPoint,
  type PairedChangeReport,
  type ChangeSeriesRow,
} from './pairing';
export {
  assemblePairingSubmission,
  validateSubmissionQuery,
  reproduceSubmission,
  type PairingSubmission,
  type PairingSubmissionDraft,
} from './submission';
export {
  CHANGE_TIME,
  CHANGE_IDENTITIES,
  CHANGE_HISTORICAL_TRIALS,
  CHANGE_BACKFILL,
  CHANGE_SUBMISSION,
  seedChangeScenario,
  loadChangeDemo,
  type SeedOptions,
  type SeedResult,
} from './training';

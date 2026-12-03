import { requiredById, type SurveyPlan } from '../design/plan';
import type { Observation } from '../observations/readings';
import type { Decision } from '../review/decisions';
import type { IdentityRecord } from './identity';
import { buildPairedChange, type ChangeQuery, type PairedChangeReport } from './pairing';

/**
 * A pairing submission is the exact pair list, identity decisions, cover
 * values and exit reasons handed to a colleague at submit time. Like coverage
 * archives it is stored as one journal event and never recomputed: later
 * backfills or reopened reviews change the live report, not this snapshot.
 */
export type PairingSubmission = {
  format: 'quadratfield/pairs/1';
  id: string;
  createdAt: string;
  throughRevision: number;
  siteId: string;
  recipient?: string;
  note?: string;
  query: ChangeQuery;
  plan: SurveyPlan;
  identityRecords: readonly IdentityRecord[];
  observations: readonly Observation[];
  decisions: readonly Decision[];
  report: PairedChangeReport;
};

export type PairingSubmissionDraft = {
  siteId: string;
  earlierVisitId: string;
  laterVisitId: string;
  recipient?: string;
  note?: string;
};

export function validateSubmissionQuery(plan: SurveyPlan, draft: PairingSubmissionDraft): ChangeQuery {
  const site = requiredById(plan.quadrats, draft.siteId, 'site');
  const earlier = requiredById(plan.visits, draft.earlierVisitId, 'visit');
  const later = requiredById(plan.visits, draft.laterVisitId, 'visit');
  if (earlier.quadratId !== site.id || later.quadratId !== site.id) {
    throw new Error('Both visits must belong to the selected site.');
  }
  if (earlier.id === later.id) throw new Error('Choose two different visits.');
  if (earlier.observedOn > later.observedOn) {
    throw new Error('The earlier visit must be on or before the later visit.');
  }
  return { siteId: site.id, earlierVisitId: earlier.id, laterVisitId: later.id };
}

export function assemblePairingSubmission(
  plan: SurveyPlan,
  state: {
    revision: number;
    observations: readonly Observation[];
    decisions: readonly Decision[];
    identities: readonly IdentityRecord[];
  },
  draft: PairingSubmissionDraft,
  createdAt: string,
  id: string,
): PairingSubmission {
  const query = validateSubmissionQuery(plan, draft);
  const report = buildPairedChange(plan, query, state);
  const visitIds = new Set([query.earlierVisitId, query.laterVisitId]);
  const site = requiredById(plan.quadrats, query.siteId, 'site');
  const visits = plan.visits.filter((visit) => visitIds.has(visit.id));
  const identityRecords = state.identities.filter((record) =>
    [record.left.visitId, record.right.visitId].some((visitId) => visitIds.has(visitId)));
  const recipient = draft.recipient?.trim() || undefined;
  const note = draft.note?.trim() || undefined;
  return {
    format: 'quadratfield/pairs/1',
    id,
    createdAt,
    throughRevision: state.revision,
    siteId: query.siteId,
    recipient,
    note,
    query,
    // Slice the plan to the site and the two compared visits so the frozen
    // report can be reproduced from the saved inputs alone.
    plan: { ...plan, quadrats: [site], visits },
    identityRecords,
    observations: state.observations.filter((item) => visitIds.has(item.visitId)),
    decisions: state.decisions.filter((item) => visitIds.has(item.visitId)),
    report,
  };
}

/** Reproduce a frozen submission's report from its own saved inputs. */
export function reproduceSubmission(submission: PairingSubmission): PairedChangeReport {
  return buildPairedChange(submission.plan, submission.query, {
    observations: submission.observations,
    decisions: submission.decisions,
    identities: submission.identityRecords,
  });
}

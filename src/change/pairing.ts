import { calculateCoverage } from '../coverage/summary';
import { visitLayout, type SurveyPlan, type Visit } from '../design/plan';
import type { Observation } from '../observations/readings';
import { evaluateVisit, type CellReview, type Decision } from '../review/decisions';
import {
  identityLabel, matchCellIdentity, refKey,
  type CellRef, type IdentityMatchKind, type IdentityRecord,
} from './identity';

export type ChangeInputs = {
  observations: readonly Observation[];
  decisions: readonly Decision[];
  identities: readonly IdentityRecord[];
};

export type ChangeQuery = {
  siteId: string;
  earlierVisitId: string;
  laterVisitId: string;
};

/** Why a candidate pair does not contribute a cover difference to the stats. */
export type PairExitReason =
  | 'identity-declared-different'
  | 'identity-unconfirmed'
  | 'missing-earlier-reading'
  | 'missing-later-reading'
  | 'pending-review';

export const EXIT_REASON_LABELS: Record<PairExitReason, string> = {
  'identity-declared-different': 'Same code, confirmed as a different place',
  'identity-unconfirmed': 'No confirmed physical identity link',
  'missing-earlier-reading': 'Earlier period has no effective reading',
  'missing-later-reading': 'Later period has no effective reading',
  'pending-review': 'Species result awaiting verification after new evidence',
};

export type EndpointState = 'effective' | 'missing' | 'pending';

export type ChangeEndpoint = CellRef & {
  stratumId: string;
  state: EndpointState;
  observationId?: string;
  percent: number | null;
  conflictTaxa: readonly string[];
};

export type ChangePair = {
  key: string;
  taxonId: string;
  pointLabel: string;
  identityKind: IdentityMatchKind;
  identityRecordId?: string;
  identityBasis?: string;
  earlier: ChangeEndpoint;
  later: ChangeEndpoint;
  delta: number | null;
  status: 'paired' | 'exited';
  exitReason?: PairExitReason;
  exitDetail?: string;
  evidence: string[];
};

export type StratumChange = {
  stratumId: string;
  label: string;
  weight: number;
  pairCount: number;
  earlierMean: number | null;
  laterMean: number | null;
  meanDelta: number | null;
};

export type TaxonChange = {
  taxonId: string;
  pairs: ChangePair[];
  strata: StratumChange[];
  earlierPercent: number | null;
  laterPercent: number | null;
  delta: number | null;
  naiveEarlierPercent: number | null;
  naiveLaterPercent: number | null;
  naiveDelta: number | null;
  pairedCount: number;
  exitedCount: number;
  pendingCount: number;
};

export type UnpairedPoint = {
  side: 'earlier' | 'later';
  ref: CellRef;
  stratumId: string;
  reason: PairExitReason;
  message: string;
};

export type PairedChangeReport = {
  format: 'quadratfield/change/1';
  siteId: string;
  siteLabel: string;
  earlierVisit: Visit;
  laterVisit: Visit;
  query: ChangeQuery;
  taxa: TaxonChange[];
  pairs: ChangePair[];
  unpaired: UnpairedPoint[];
  totals: {
    candidatePairs: number;
    pairedPairs: number;
    exitedPairs: number;
    pendingPairs: number;
    unpairedPoints: number;
  };
};

type Correspondence = {
  key: string;
  pointLabel: string;
  identityKind: IdentityMatchKind;
  identityRecord?: IdentityRecord;
  earlier: CellRef & { stratumId: string };
  later: CellRef & { stratumId: string };
  /** Identity-level rejection (code rules the pair out before cover is read). */
  rejectedReason?: PairExitReason;
  rejectedDetail?: string;
};

function endpointFor(review: CellReview | undefined, ref: CellRef, stratumId: string, taxonId: string): ChangeEndpoint {
  if (!review || review.observations.length === 0) {
    return { ...ref, stratumId, state: 'missing', percent: null, conflictTaxa: [] };
  }
  const reading = review.effective?.readings.find((item) => item.taxonId === taxonId);
  if (review.effective && reading) {
    return {
      ...ref, stratumId, state: 'effective', observationId: review.effective.id,
      percent: reading.percent, conflictTaxa: review.conflictTaxa,
    };
  }
  return {
    ...ref, stratumId, state: 'pending', percent: null,
    conflictTaxa: review.conflictTaxa,
  };
}

function exitFor(earlier: ChangeEndpoint, later: ChangeEndpoint): { reason: PairExitReason; detail: string } | undefined {
  if (earlier.state === 'pending' || later.state === 'pending') {
    const sides: string[] = [];
    if (earlier.state === 'pending') {
      sides.push(`earlier ${earlier.visitId}/${earlier.cellId} has an unresolved review${earlier.conflictTaxa.length ? ` (${earlier.conflictTaxa.join(', ')})` : ''}`);
    }
    if (later.state === 'pending') {
      sides.push(`later ${later.visitId}/${later.cellId} has an unresolved review${later.conflictTaxa.length ? ` (${later.conflictTaxa.join(', ')})` : ''}`);
    }
    return {
      reason: 'pending-review',
      detail: `${sides.join('; ')}. New evidence can reopen the review; this pair stays out of the current change statistic until the species is verified.`,
    };
  }
  if (earlier.state === 'missing') {
    return { reason: 'missing-earlier-reading', detail: `No effective reading at ${earlier.visitId}/${earlier.cellId}.` };
  }
  if (later.state === 'missing') {
    return { reason: 'missing-later-reading', detail: `No effective reading at ${later.visitId}/${later.cellId}.` };
  }
  return undefined;
}

function mean(values: readonly number[]): number | null {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Build the current paired-change report for one site and two visits.
 * Only physical points confirmed (or defaulted by the stable plan grid) on
 * both sides become pairs; every rejected or incomplete candidate is retained
 * with its exit reason so the current report can audit exactly what moved.
 */
export function buildPairedChange(plan: SurveyPlan, query: ChangeQuery, inputs: ChangeInputs): PairedChangeReport {
  const { siteId, earlierVisitId, laterVisitId } = query;
  if (earlierVisitId === laterVisitId) throw new Error('Choose two different visits to compare.');
  const earlierLayout = visitLayout(plan, earlierVisitId);
  const laterLayout = visitLayout(plan, laterVisitId);
  if (earlierLayout.visit.quadratId !== siteId || laterLayout.visit.quadratId !== siteId) {
    throw new Error('Both compared visits must belong to the selected site.');
  }
  if (earlierLayout.visit.observedOn > laterLayout.visit.observedOn) {
    throw new Error('The earlier visit must be on or before the later visit.');
  }

  const earlierReviews = new Map(evaluateVisit(plan, earlierVisitId, inputs.observations, inputs.decisions)
    .map((review) => [review.cellId, review] as const));
  const laterReviews = new Map(evaluateVisit(plan, laterVisitId, inputs.observations, inputs.decisions)
    .map((review) => [review.cellId, review] as const));
  const stratumLabels = new Map(plan.strata.map((stratum) => [stratum.id, stratum]));

  const correspondences = buildCorrespondences(plan, inputs.identities, query, earlierLayout.cells, laterLayout.cells);

  const pairs: ChangePair[] = plan.targetTaxa.flatMap((taxonId) =>
    correspondences.map((correspondence): ChangePair => {
      const earlier = endpointFor(
        earlierReviews.get(correspondence.earlier.cellId),
        { visitId: earlierVisitId, cellId: correspondence.earlier.cellId },
        correspondence.earlier.stratumId, taxonId,
      );
      const later = endpointFor(
        laterReviews.get(correspondence.later.cellId),
        { visitId: laterVisitId, cellId: correspondence.later.cellId },
        correspondence.later.stratumId, taxonId,
      );
      const evidence = [
        earlier.observationId, later.observationId,
        correspondence.identityRecord?.id,
        ...(earlierReviews.get(correspondence.earlier.cellId)?.observations.map((item) => item.id) ?? []),
        ...(laterReviews.get(correspondence.later.cellId)?.observations.map((item) => item.id) ?? []),
      ].filter((id): id is string => !!id);

      if (correspondence.rejectedReason) {
        return {
          key: `${taxonId}:${correspondence.key}`,
          taxonId, pointLabel: correspondence.pointLabel,
          identityKind: correspondence.identityKind,
          identityRecordId: correspondence.identityRecord?.id,
          identityBasis: correspondence.identityRecord?.basis,
          earlier, later, delta: null, status: 'exited',
          exitReason: correspondence.rejectedReason,
          exitDetail: correspondence.rejectedDetail,
          evidence: Array.from(new Set(evidence)),
        };
      }

      const exit = exitFor(earlier, later);
      if (exit || earlier.percent == null || later.percent == null) {
        return {
          key: `${taxonId}:${correspondence.key}`,
          taxonId, pointLabel: correspondence.pointLabel,
          identityKind: correspondence.identityKind,
          identityRecordId: correspondence.identityRecord?.id,
          identityBasis: correspondence.identityRecord?.basis,
          earlier, later, delta: null, status: 'exited',
          exitReason: exit?.reason ?? 'missing-earlier-reading',
          exitDetail: exit?.detail,
          evidence: Array.from(new Set(evidence)),
        };
      }
      return {
        key: `${taxonId}:${correspondence.key}`,
        taxonId, pointLabel: correspondence.pointLabel,
        identityKind: correspondence.identityKind,
        identityRecordId: correspondence.identityRecord?.id,
        identityBasis: correspondence.identityRecord?.basis,
        earlier, later, delta: round1(later.percent - earlier.percent),
        status: 'paired', evidence: Array.from(new Set(evidence)),
      };
    }));

  const naiveEarlier = calculateCoverage(plan, earlierVisitId, inputs.observations, inputs.decisions);
  const naiveLater = calculateCoverage(plan, laterVisitId, inputs.observations, inputs.decisions);

  const taxa: TaxonChange[] = plan.targetTaxa.map((taxonId) => {
    const taxonPairs = pairs.filter((pair) => pair.taxonId === taxonId);
    const included = taxonPairs.filter((pair) => pair.status === 'paired');
    const strata: StratumChange[] = plan.strata.map((stratum) => {
      const layerPairs = included.filter((pair) => pair.later.stratumId === stratum.id);
      const earlierMean = mean(layerPairs.map((pair) => pair.earlier.percent ?? 0));
      const laterMean = mean(layerPairs.map((pair) => pair.later.percent ?? 0));
      const meanDelta = mean(layerPairs.map((pair) => pair.delta ?? 0));
      return {
        stratumId: stratum.id, label: stratum.label, weight: stratum.weight,
        pairCount: layerPairs.length,
        earlierMean: earlierMean == null ? null : round1(earlierMean),
        laterMean: laterMean == null ? null : round1(laterMean),
        meanDelta: meanDelta == null ? null : round1(meanDelta),
      };
    });
    const participating = strata.filter((layer) => layer.meanDelta !== null);
    const weightTotal = participating.reduce((total, layer) => total + layer.weight, 0);
    const weighted = (pick: (layer: StratumChange) => number | null): number | null => {
      if (weightTotal <= 0) return null;
      const value = participating.reduce((total, layer) => total + (pick(layer) ?? 0) * (layer.weight / weightTotal), 0);
      return round1(value);
    };
    const earlierPercent = weighted((layer) => layer.earlierMean);
    const laterPercent = weighted((layer) => layer.laterMean);
    const delta = weighted((layer) => layer.meanDelta);
    const naiveEarlierPercent = naiveEarlier.species.find((item) => item.taxonId === taxonId)?.percent ?? null;
    const naiveLaterPercent = naiveLater.species.find((item) => item.taxonId === taxonId)?.percent ?? null;
    return {
      taxonId, pairs: taxonPairs, strata,
      earlierPercent, laterPercent, delta,
      naiveEarlierPercent, naiveLaterPercent,
      naiveDelta: naiveEarlierPercent == null || naiveLaterPercent == null
        ? null : round1(naiveLaterPercent - naiveEarlierPercent),
      pairedCount: included.length,
      exitedCount: taxonPairs.filter((pair) => pair.status === 'exited').length,
      pendingCount: taxonPairs.filter((pair) => pair.exitReason === 'pending-review').length,
    };
  });

  const unpaired = buildUnpairedPoints(query, correspondences, earlierLayout.cells, laterLayout.cells);
  const candidatePairs = correspondences.length;
  const pairedPairs = pairs.filter((pair) => pair.status === 'paired').length;
  const exitedPairs = pairs.filter((pair) => pair.status === 'exited').length;
  const pendingPairs = pairs.filter((pair) => pair.exitReason === 'pending-review').length;

  return {
    format: 'quadratfield/change/1',
    siteId: earlierLayout.quadrat.id,
    siteLabel: earlierLayout.quadrat.label,
    earlierVisit: earlierLayout.visit,
    laterVisit: laterLayout.visit,
    query,
    taxa, pairs, unpaired,
    totals: { candidatePairs, pairedPairs, exitedPairs, pendingPairs, unpairedPoints: unpaired.length },
  };
}

function correspondenceKey(earlier: CellRef, later: CellRef): string {
  return `${refKey(earlier)}--${refKey(later)}`;
}

function buildCorrespondences(
  plan: SurveyPlan, identities: readonly IdentityRecord[], query: ChangeQuery,
  earlierCells: readonly { id: string; stratumId: string }[],
  laterCells: readonly { id: string; stratumId: string }[],
): Correspondence[] {
  const earlierStrata = new Map(earlierCells.map((cell) => [cell.id, cell.stratumId]));
  const laterStrata = new Map(laterCells.map((cell) => [cell.id, cell.stratumId]));
  const result: Correspondence[] = [];
  const consumedEarlier = new Set<string>();
  const consumedLater = new Set<string>();
  const seenKeys = new Set<string>();

  const add = (correspondence: Correspondence) => {
    if (seenKeys.has(correspondence.key)) return;
    seenKeys.add(correspondence.key);
    result.push(correspondence);
    consumedEarlier.add(refKey(correspondence.earlier));
    consumedLater.add(refKey(correspondence.later));
  };

  // 1) Explicit ledger records that connect exactly the two compared visits.
  //    Several confirmations may touch the same occurrence pair; the newest
  //    journal record is authoritative (a correction can flip same/different).
  const latestRecords = new Map<string, IdentityRecord>();
  for (const record of identities) {
    const eSide = record.left.visitId === query.earlierVisitId ? record.left
      : record.right.visitId === query.earlierVisitId ? record.right : undefined;
    const lSide = record.left.visitId === query.laterVisitId ? record.left
      : record.right.visitId === query.laterVisitId ? record.right : undefined;
    if (!eSide || !lSide || eSide.visitId === lSide.visitId) continue;
    const eStratum = earlierStrata.get(eSide.cellId);
    const lStratum = laterStrata.get(lSide.cellId);
    if (!eStratum || !lStratum) continue; // record refers to a code absent from this layout
    latestRecords.set(correspondenceKey(eSide, lSide), record);
  }
  for (const record of latestRecords.values()) {
    const eSide = record.left.visitId === query.earlierVisitId ? record.left : record.right;
    const lSide = record.left.visitId === query.laterVisitId ? record.left : record.right;
    const eStratum = earlierStrata.get(eSide.cellId) ?? '';
    const lStratum = laterStrata.get(lSide.cellId) ?? '';
    const base = {
      key: correspondenceKey(eSide, lSide),
      earlier: { ...eSide, stratumId: eStratum },
      later: { ...lSide, stratumId: lStratum },
      identityKind: (record.verdict === 'same-place' ? 'confirmed-same' : 'confirmed-different') as IdentityMatchKind,
      identityRecord: record,
    };
    if (record.verdict === 'different-place') {
      add({
        ...base, pointLabel: `${eSide.cellId} = ${lSide.cellId} (code match)`,
        rejectedReason: 'identity-declared-different',
        rejectedDetail: record.basis,
      });
    } else {
      add({ ...base, pointLabel: `${eSide.cellId} → ${lSide.cellId}` });
    }
  }

  // 2) Equal-code candidates the ledger did not already adjudicate.
  for (const earlier of earlierCells) {
    for (const later of laterCells) {
      if (earlier.id !== later.id) continue;
      const eRef: CellRef = { visitId: query.earlierVisitId, cellId: earlier.id };
      const lRef: CellRef = { visitId: query.laterVisitId, cellId: later.id };
      if (consumedEarlier.has(refKey(eRef)) || consumedLater.has(refKey(lRef))) continue;
      const match = matchCellIdentity(plan, identities, eRef, lRef);
      const key = correspondenceKey(eRef, lRef);
      if (match.kind === 'grid-code') {
        add({
          key, pointLabel: `${earlier.id} (shared grid code)`,
          identityKind: 'grid-code', earlier: { ...eRef, stratumId: earlier.stratumId },
          later: { ...lRef, stratumId: later.stratumId },
        });
      } else if (match.kind === 'none') {
        add({
          key, pointLabel: `${earlier.id} = ${later.id}`,
          identityKind: 'none', earlier: { ...eRef, stratumId: earlier.stratumId },
          later: { ...lRef, stratumId: later.stratumId },
          rejectedReason: 'identity-unconfirmed',
          rejectedDetail: 'The shared code is not backed by a confirmed same-place identity in the ledger.',
        });
      }
      // confirmed-same/confirmed-different for a code pair was handled in step 1.
    }
  }
  return result;
}

function buildUnpairedPoints(
  query: ChangeQuery, correspondences: readonly Correspondence[],
  earlierCells: readonly { id: string; stratumId: string }[],
  laterCells: readonly { id: string; stratumId: string }[],
): UnpairedPoint[] {
  const used = new Set(correspondences.flatMap((item) => [
    `${item.earlier.visitId}/${item.earlier.cellId}`,
    `${item.later.visitId}/${item.later.cellId}`,
  ]));
  const unpaired: UnpairedPoint[] = [];
  for (const cell of earlierCells) {
    const key = `${query.earlierVisitId}/${cell.id}`;
    if (used.has(key)) continue;
    unpaired.push({
      side: 'earlier',
      ref: { visitId: query.earlierVisitId, cellId: cell.id },
      stratumId: cell.stratumId,
      reason: 'identity-unconfirmed',
      message: `No confirmed same-place link or matching code for ${cell.id} in ${query.laterVisitId}.`,
    });
  }
  for (const cell of laterCells) {
    const key = `${query.laterVisitId}/${cell.id}`;
    if (used.has(key)) continue;
    unpaired.push({
      side: 'later',
      ref: { visitId: query.laterVisitId, cellId: cell.id },
      stratumId: cell.stratumId,
      reason: 'identity-unconfirmed',
      message: `No confirmed same-place link or matching code for ${cell.id} in ${query.earlierVisitId}.`,
    });
  }
  return unpaired;
}

/** Compact per-taxon lookup used by the UI and CSV export. */
export function taxonChange(report: PairedChangeReport, taxonId: string): TaxonChange {
  const taxon = report.taxa.find((item) => item.taxonId === taxonId);
  if (!taxon) throw new Error(`Unknown target taxon: ${taxonId}`);
  return taxon;
}

export type ChangeSeriesRow = {
  key: string;
  earlierVisit: Visit;
  laterVisit: Visit;
  report: PairedChangeReport;
};

/** Every consecutive pair of a site's visits in calendar order (multi-year). */
export function buildChangeSeries(plan: SurveyPlan, inputs: ChangeInputs, siteId: string): ChangeSeriesRow[] {
  const visits = plan.visits
    .filter((visit) => visit.quadratId === siteId)
    .sort((a, b) => a.observedOn.localeCompare(b.observedOn) || a.id.localeCompare(b.id));
  const rows: ChangeSeriesRow[] = [];
  for (let index = 0; index + 1 < visits.length; index += 1) {
    const earlierVisit = visits[index]!;
    const laterVisit = visits[index + 1]!;
    const query: ChangeQuery = { siteId, earlierVisitId: earlierVisit.id, laterVisitId: laterVisit.id };
    rows.push({
      key: `${earlierVisit.id}--${laterVisit.id}`,
      earlierVisit, laterVisit,
      report: buildPairedChange(plan, query, inputs),
    });
  }
  return rows;
}

export { identityLabel };

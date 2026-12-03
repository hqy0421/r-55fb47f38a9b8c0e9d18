import { requiredById, visitLayout, type SurveyPlan } from '../design/plan';
import type { Observer } from '../taxonomy/register';

/**
 * A cell occurrence is one recorded cell in one visit: the pair that a field
 * code refers to at a particular campaign. Pairing never assumes that two
 * occurrences with the same code are the same physical point.
 */
export type CellRef = { visitId: string; cellId: string };

export type IdentityVerdict = 'same-place' | 'different-place';

/**
 * A confirmed correspondence (or separation) between two cell occurrences.
 * Records are journal events, so a later confirmation can correct an earlier
 * one; the newest record for an unordered ref pair is authoritative.
 */
export type IdentityRecord = {
  id: string;
  siteId: string;
  verdict: IdentityVerdict;
  left: CellRef;
  right: CellRef;
  basis: string;
  confirmedBy: string;
  enteredAt: string;
};

export type IdentityDraft = Pick<
  IdentityRecord, 'siteId' | 'verdict' | 'left' | 'right' | 'basis' | 'confirmedBy'
>;

export type IdentityMatchKind = 'confirmed-same' | 'confirmed-different' | 'grid-code' | 'none';

export type IdentityMatch = {
  kind: IdentityMatchKind;
  record?: IdentityRecord;
};

export function refKey(ref: CellRef): string {
  return `${ref.visitId}/${ref.cellId}`;
}

export function sameRef(a: CellRef, b: CellRef): boolean {
  return a.visitId === b.visitId && a.cellId === b.cellId;
}

/** Validate and materialise an identity confirmation from a write form. */
export function recordIdentity(
  plan: SurveyPlan, roster: readonly Observer[], draft: IdentityDraft,
  id: string, enteredAt: string,
): IdentityRecord {
  const quadrat = requiredById(plan.quadrats, draft.siteId, 'site');
  const validateRef = (ref: CellRef, side: 'left' | 'right') => {
    const { visit, quadrat: visitQuadrat, cells } = visitLayout(plan, ref.visitId);
    if (visit.quadratId !== quadrat.id) {
      throw new Error(`The ${side} cell ${ref.cellId} belongs to another site.`);
    }
    if (!cells.some((cell) => cell.id === ref.cellId)) {
      throw new Error(`Cell ${ref.cellId} is not part of visit ${ref.visitId}.`);
    }
    return visit;
  };
  validateRef(draft.left, 'left');
  validateRef(draft.right, 'right');
  if (sameRef(draft.left, draft.right)) {
    throw new Error('An identity link must compare two different cell occurrences.');
  }
  const basis = draft.basis.trim();
  if (basis.length < 5) throw new Error('Add the field evidence behind the identity confirmation.');
  const member = requiredById(roster, draft.confirmedBy, 'field team member');
  const onDate = enteredAt.slice(0, 10);
  if (onDate < member.from || onDate > member.through) {
    throw new Error(`${member.name} is not qualified to confirm identities on ${onDate}.`);
  }
  if (!Number.isFinite(Date.parse(enteredAt))) throw new Error('The confirmation timestamp is invalid.');
  return {
    id,
    siteId: quadrat.id,
    verdict: draft.verdict,
    left: { ...draft.left },
    right: { ...draft.right },
    basis,
    confirmedBy: member.id,
    enteredAt,
  };
}

function matchesRefPair(record: IdentityRecord, a: CellRef, b: CellRef): boolean {
  const direct = sameRef(record.left, a) && sameRef(record.right, b);
  const reversed = sameRef(record.left, b) && sameRef(record.right, a);
  return direct || reversed;
}

/** Newest journal record for the unordered occurrence pair wins. */
export function latestIdentityBetween(
  identities: readonly IdentityRecord[], a: CellRef, b: CellRef,
): IdentityRecord | undefined {
  for (let index = identities.length - 1; index >= 0; index -= 1) {
    const record = identities[index]!;
    if (matchesRefPair(record, a, b)) return record;
  }
  return undefined;
}

/**
 * Decide whether two occurrences from the two compared visits may be treated as
 * the same physical point. Explicit ledger records override code equality; the
 * fixed plan grid only supplies a default for canonical codes nobody contested.
 */
export function matchCellIdentity(
  plan: SurveyPlan, identities: readonly IdentityRecord[],
  earlier: CellRef, later: CellRef,
): IdentityMatch {
  const recorded = latestIdentityBetween(identities, earlier, later);
  if (recorded) {
    return {
      kind: recorded.verdict === 'same-place' ? 'confirmed-same' : 'confirmed-different',
      record: recorded,
    };
  }
  if (earlier.cellId === later.cellId && isCanonicalGridCell(plan, earlier) && isCanonicalGridCell(plan, later)) {
    return { kind: 'grid-code' };
  }
  return { kind: 'none' };
}

/** A ref uses the quadrat's canonical cell catalog (the stable planned grid). */
export function isCanonicalGridCell(plan: SurveyPlan, ref: CellRef): boolean {
  const { quadrat, cells } = visitLayout(plan, ref.visitId);
  return quadrat.cells.some((cell) => cell.id === ref.cellId)
    && cells.some((cell) => cell.id === ref.cellId);
}

export function identityLabel(match: IdentityMatch): string {
  switch (match.kind) {
    case 'confirmed-same': return 'confirmed same place';
    case 'confirmed-different': return 'confirmed different place';
    case 'grid-code': return 'same planned grid code';
    case 'none': return 'identity unconfirmed';
  }
}

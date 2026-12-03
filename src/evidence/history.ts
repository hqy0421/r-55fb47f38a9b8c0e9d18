import type { SurveyPlan } from '../design/plan';
import { cellPosition } from '../marking/origin';
import type { Event, Row } from '../journal/survey';
import type { Observer } from '../taxonomy/register';

export type Kind = Event['kind'];
export type HistoryQuery = {
  kinds: readonly Kind[];
  visitId?: string;
  quadratId?: string;
  actor?: string;
  search?: string;
  fromRevision?: number;
  throughRevision?: number;
  limit?: number;
};

export type HistoryEntry = {
  revision: number;
  id: string;
  kind: Kind;
  date: string;
  visitId?: string;
  quadratId?: string;
  cellId?: string;
  actor?: string;
  title: string;
  details: string[];
};

export type HistoryPage = {
  entries: HistoryEntry[];
  matching: number;
  nextThrough?: number;
};

export function describeHistory(
  rows: readonly Row[],
  plan: SurveyPlan,
  roster: readonly Observer[],
  query: HistoryQuery,
): HistoryPage {
  const visitSites = new Map(plan.visits.map((visit) => [visit.id, visit.quadratId]));
  const siteNames = new Map(plan.quadrats.map((quadrat) => [quadrat.id, quadrat.label]));
  const memberNames = new Map(roster.map((member) => [member.id, member.name]));
  const words = (query.search ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const pageSize = query.limit ?? 30;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200) {
    throw new Error('History page size must be between 1 and 200.');
  }
  const entries: HistoryEntry[] = [];
  let matching = 0;
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]!;
    if (query.fromRevision != null && row.revision < query.fromRevision) break;
    if (query.throughRevision != null && row.revision > query.throughRevision) continue;
    if (!query.kinds.includes(row.event.kind)) continue;
    const entry = describe(row, visitSites);
    if (query.visitId && entry.visitId !== query.visitId
      && !(entry.kind === 'origin' && entry.quadratId === visitSites.get(query.visitId))) continue;
    if (query.quadratId && entry.quadratId !== query.quadratId) continue;
    if (query.actor && entry.actor !== query.actor) continue;
    const source = [
      entry.title,
      entry.id,
      entry.visitId,
      entry.quadratId,
      entry.cellId,
      entry.actor,
      entry.quadratId ? siteNames.get(entry.quadratId) : undefined,
      entry.actor ? memberNames.get(entry.actor) : undefined,
      ...entry.details,
    ].join(' ').toLowerCase();
    if (!words.every((word) => source.includes(word))) continue;
    matching++;
    if (entries.length < pageSize) entries.push(entry);
  }
  return { entries, matching, nextThrough: matching > entries.length ? entries.at(-1)!.revision - 1 : undefined };
}

function describe(row: Row, visitSites: ReadonlyMap<string, string>): HistoryEntry {
  const { event, revision } = row;
  const base = { revision, kind: event.kind, id: event.data.id };
  switch (event.kind) {
    case 'origin': {
      const { quadratId, offsetM, fix } = event.data;
      const position = cellPosition(event.data, { id: '', stratumId: '', eastM: 0, northM: 0 });
      return {
        ...base,
        quadratId,
        date: fix.takenAt,
        title: 'Origin confirmed',
        details: [
          `${fix.source} · ${position.latitude.toFixed(6)}, ${position.longitude.toFixed(6)}`,
          `Reported accuracy ${fix.accuracyM.toFixed(1)} m · ${offsetM.toFixed(1)} m from plan centre`,
        ],
      };
    }
    case 'observation': {
      const { visitId, cellId, observerId, originId, taxonomyId, readings, enteredAt } = event.data;
      return {
        ...base,
        visitId,
        cellId,
        quadratId: visitSites.get(visitId),
        actor: observerId,
        date: enteredAt,
        title: 'Field readings recorded',
        details: [
          `Origin ${originId} · Register ${taxonomyId}`,
          ...readings.map((reading) => `${reading.code}: ${reading.percent}%`),
        ],
      };
    }
    case 'decision': {
      const { visitId, cellId, reviewerId, chosenId, observationIds, reason, enteredAt } = event.data;
      return {
        ...base,
        visitId,
        cellId,
        quadratId: visitSites.get(visitId),
        actor: reviewerId,
        date: enteredAt,
        title: 'Cell review recorded',
        details: [`Selected ${chosenId}`, reason, `Reviewed ${observationIds.join(', ')}`],
      };
    }
    case 'archive': {
      const { coverage, throughRevision, createdAt } = event.data;
      return {
        ...base,
        visitId: coverage.visitId,
        quadratId: visitSites.get(coverage.visitId),
        date: createdAt,
        title: 'Coverage archive saved',
        details: [
          `Evidence through journal entry ${throughRevision}`,
          `${coverage.effectiveCells} of ${coverage.plannedCells} cells effective`,
          `${coverage.unresolvedCells.length} unresolved · ${coverage.missingCells.length} missing`,
        ],
      };
    }
    case 'identity': {
      const { siteId, verdict, left, right, basis, confirmedBy, enteredAt } = event.data;
      return {
        ...base,
        quadratId: siteId,
        actor: confirmedBy,
        date: enteredAt,
        title: verdict === 'same-place' ? 'Physical point identity confirmed' : 'Same code ruled a different place',
        details: [
          `${left.visitId} ${left.cellId} ↔ ${right.visitId} ${right.cellId}`,
          verdict === 'same-place'
            ? 'Confirmed as the same physical sample point; the code change is bridged by this link.'
            : 'Confirmed as different physical locations; the shared code must not form a pair.',
          basis,
        ],
      };
    }
    case 'pairing': {
      const { report, query, recipient, note, createdAt, throughRevision } = event.data;
      const paired = report.pairs.filter((pair) => pair.status === 'paired').length;
      const exited = report.pairs.filter((pair) => pair.status === 'exited').length;
      const pending = report.pairs.filter((pair) => pair.exitReason === 'pending-review').length;
      return {
        ...base,
        quadratId: event.data.siteId,
        date: createdAt,
        title: 'Paired change result submitted',
        details: [
          `${query.earlierVisitId} → ${query.laterVisitId} · evidence through revision ${throughRevision}`,
          `${paired} paired species rows · ${exited} exited rows · ${pending} pending verification`,
          ...(recipient ? [`Handed to: ${recipient}`] : []),
          ...(note ? [note] : []),
        ],
      };
    }
  }
}

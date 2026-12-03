import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { SQLiteDatabase } from 'expo-sqlite';
import { pairedChangeTable } from '../src/evidence/delimited';
import { describeHistory, type Kind } from '../src/evidence/history';
import { MemoryJournal } from '../src/journal/memory';
import { SQLiteJournal } from '../src/journal/sqlite';
import { StaleSnapshot, SurveyJournal } from '../src/journal/survey';
import { installTraining } from '../src/journal/training';
import { buildChangeSeries, buildPairedChange, type ChangeQuery } from '../src/change/pairing';
import { reproduceSubmission } from '../src/change/submission';
import {
  CHANGE_BACKFILL, CHANGE_IDENTITIES, CHANGE_TIME, loadChangeDemo, seedChangeScenario,
} from '../src/change/training';

const Q: ChangeQuery = { siteId: 'Q01', earlierVisitId: 'Q01-S24', laterVisitId: 'Q01-S25' };

async function freshJournal(clock: () => string = () => CHANGE_TIME) {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage, undefined, undefined, undefined, clock);
  return { storage, journal };
}

function mossReport(state: Awaited<ReturnType<SurveyJournal['snapshot']>>, journal: SurveyJournal, query: ChangeQuery = Q) {
  const report = buildPairedChange(journal.plan, query, state);
  return { report, moss: report.taxa.find((taxon) => taxon.taxonId === 'moss')! };
}

test('confirmed renumbering links old codes to the same points and their deltas enter layer stats', async () => {
  const { journal } = await freshJournal();
  await seedChangeScenario(journal, { withBackfill: false, withSubmission: false });
  const state = await journal.snapshot();
  const { report, moss } = mossReport(state, journal);

  assert.equal(report.totals.candidatePairs, 4);
  assert.deepEqual(report.unpaired, []);
  const sameLinks = state.identities.filter((record) => record.verdict === 'same-place');
  assert.equal(sameLinks.length, 4);

  assert.equal(moss.pairedCount, 4);
  assert.equal(moss.exitedCount, 0);
  assert.equal(moss.delta, 1.5);
  assert.equal(moss.earlierPercent, 47);
  assert.equal(moss.laterPercent, 48.5);
  const edge = moss.strata.find((layer) => layer.stratumId === 'edge')!;
  const inner = moss.strata.find((layer) => layer.stratumId === 'inner')!;
  assert.deepEqual([edge.pairCount, edge.earlierMean, edge.laterMean, edge.meanDelta], [2, 35, 50, 15]);
  assert.deepEqual([inner.pairCount, inner.earlierMean, inner.laterMean, inner.meanDelta], [2, 55, 47.5, -7.5]);

  const paired = moss.pairs.filter((pair) => pair.status === 'paired');
  const byPoint = new Map(paired.map((pair) => [pair.pointLabel, pair]));
  const o1 = byPoint.get('O1 → E1')!;
  assert.equal(o1.identityKind, 'confirmed-same');
  assert.ok(o1.identityRecordId?.startsWith('identity-'));
  assert.equal(o1.earlier.cellId, 'O1');
  assert.equal(o1.earlier.percent, 30);
  assert.equal(o1.later.cellId, 'E1');
  assert.equal(o1.later.percent, 45);
  assert.equal(o1.delta, 15);
  assert.equal(o1.later.stratumId, 'edge');
  const o4 = byPoint.get('O4 → I2')!;
  assert.equal(o4.delta, -10);
  assert.equal(o4.later.stratumId, 'inner');

  // The same physical points feed every target species, not only moss.
  for (const taxonId of ['sedge', 'forb']) {
    const taxon = report.taxa.find((item) => item.taxonId === taxonId)!;
    assert.equal(taxon.pairedCount, 4);
    assert.notEqual(taxon.delta, null);
  }
});

test('late backfill marks the species pair pending with its exit reason in the live report, while the submitted pairing stays frozen and queryable', async () => {
  const { journal } = await freshJournal();
  const { submission } = await seedChangeScenario(journal, { withBackfill: false });
  assert.ok(submission);
  const beforeBackfill = await journal.snapshot();
  const frozenMoss = submission!.report.taxa.find((taxon) => taxon.taxonId === 'moss')!;
  assert.equal(frozenMoss.pairedCount, 4);
  const frozenO1 = frozenMoss.pairs.find((pair) => pair.pointLabel === 'O1 → E1')!;
  assert.equal(frozenO1.status, 'paired');
  assert.equal(frozenO1.delta, 15);

  // Frequent historical backfill arrives after the handover.
  await journal.observe(beforeBackfill.revision, CHANGE_BACKFILL);
  const state = await journal.snapshot();
  assert.equal(state.revision, 26);

  const { moss } = mossReport(state, journal);
  assert.equal(moss.pairedCount, 3);
  assert.equal(moss.pendingCount, 1);
  assert.equal(moss.exitedCount, 1);
  const pending = moss.pairs.find((pair) => pair.pointLabel === 'O1 → E1')!;
  assert.equal(pending.status, 'exited');
  assert.equal(pending.exitReason, 'pending-review');
  assert.match(pending.exitDetail ?? '', /later Q01-S25\/E1 has an unresolved review \(moss\)/);
  assert.equal(pending.later.state, 'pending');
  assert.ok(pending.evidence.some((id) => id.startsWith('observation-')));

  // The other three confirmed pairs still contribute their differences.
  const stillPaired = moss.pairs.filter((pair) => pair.status === 'paired').map((pair) => pair.delta);
  assert.deepEqual(stillPaired, [15, -5, -10]);

  // The previously handed-over result is untouched and reproducible.
  assert.equal(state.pairings.length, 1);
  assert.equal(state.pairings[0]!.id, submission!.id);
  const stored = state.pairings[0]!;
  assert.equal(stored.report.taxa.find((taxon) => taxon.taxonId === 'moss')!.pairedCount, 4);
  assert.deepEqual(reproduceSubmission(stored), stored.report);
  assert.equal(stored.recipient, 'Wei Chen · colleague');

  // The journal chronology keeps both the identity confirmation and submission.
  const history = describeHistory(state.rows, journal.plan, journal.roster, {
    kinds: ['identity', 'pairing'] as Kind[], limit: 50,
  });
  assert.ok(history.entries.some((entry) => entry.title === 'Paired change result submitted'));
  assert.ok(history.entries.some((entry) => entry.title === 'Physical point identity confirmed'));
  const submissionEntry = history.entries.find((entry) => entry.kind === 'pairing')!;
  assert.match(submissionEntry.details.join(' '), /12 paired species rows/);
});

test('same code but confirmed different places never pairs; remaining code pairs aggregate and expose the mean-subtraction bias', async () => {
  const { journal } = await freshJournal();
  await seedChangeScenario(journal);
  const state = await journal.snapshot();

  const query = { siteId: 'Q01', earlierVisitId: 'Q01-S25', laterVisitId: 'Q01-B' } as const;
  const { report, moss } = mossReport(state, journal, query);

  const e1 = moss.pairs.find((pair) => pair.earlier.cellId === 'E1' && pair.later.cellId === 'E1')!;
  assert.equal(e1.status, 'exited');
  assert.equal(e1.exitReason, 'identity-declared-different');
  assert.equal(e1.identityKind, 'confirmed-different');
  assert.ok(e1.identityRecordId?.startsWith('identity-'));
  assert.match(e1.exitDetail ?? '', /14 m/);
  assert.equal(e1.delta, null);

  const paired = new Map(moss.pairs.filter((pair) => pair.status === 'paired')
    .map((pair) => [pair.later.cellId, pair]));
  assert.equal(paired.get('E2')!.delta, 5);
  assert.equal(paired.get('I1')!.delta, -5);
  assert.equal(paired.get('I2')!.delta, 5);
  assert.equal(moss.delta, 2);
  const edge = moss.strata.find((layer) => layer.stratumId === 'edge')!;
  const inner = moss.strata.find((layer) => layer.stratumId === 'inner')!;
  assert.equal(edge.pairCount, 1);
  assert.equal(edge.meanDelta, 5);
  assert.equal(inner.pairCount, 2);
  assert.equal(inner.meanDelta, 0);

  // Naive visit means subtract over different point sets (the backfilled E1 is
  // unresolved and dropped from the 2025 mean; the identity-blocked E1 is a
  // different physical spot anyway): -0.4 vs the honest paired +2.0.
  assert.ok(Math.abs(moss.naiveDelta! - (-0.4)) < 1e-9);
  assert.notEqual(moss.naiveDelta, moss.delta);
  assert.deepEqual(report.unpaired, []);

  const csv = pairedChangeTable(report);
  assert.match(csv, /site_id,site,earlier_visit,earlier_date/);
  assert.match(csv, /identity-declared-different/);
  assert.match(csv, /Q01-S25,2025-08-19,Q01-B,2026-08-18,moss,E1 = E1 \(code match\)/);
  assert.match(csv, /Q01,Alder Hollow/);
});

test('baseline training visits show why subtracting two means is biased and check both periods for pending species', async () => {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage);
  const state = await journal.snapshot();

  // Opening 2026 -> Summer 2026 at Q01, no identity ledger: the stable plan
  // grid supplies the default same-point identity for equal codes.
  const query = { siteId: 'Q01', earlierVisitId: 'Q01-A', laterVisitId: 'Q01-B' } as const;
  const { moss } = mossReport(state, journal, query);

  const e1 = moss.pairs.find((pair) => pair.earlier.cellId === 'E1' && pair.later.cellId === 'E1')!;
  assert.equal(e1.identityKind, 'grid-code');
  assert.equal(e1.status, 'paired');
  assert.equal(e1.earlier.percent, 20);
  assert.equal(e1.later.percent, 48);
  assert.equal(e1.delta, 28);

  // E2 in the opening visit still has the unresolved moss disagreement: the
  // pair exits as pending because of EVIDENCE IN THE EARLIER PERIOD.
  const e2 = moss.pairs.find((pair) => pair.earlier.cellId === 'E2' && pair.later.cellId === 'E2')!;
  assert.equal(e2.status, 'exited');
  assert.equal(e2.exitReason, 'pending-review');
  assert.match(e2.exitDetail ?? '', /earlier Q01-A\/E2 has an unresolved review \(moss\)/);

  // I2 was never measured in the opening visit.
  const i2 = moss.pairs.find((pair) => pair.earlier.cellId === 'I2' && pair.later.cellId === 'I2')!;
  assert.equal(i2.exitReason, 'missing-earlier-reading');

  // Only E1 is effective on both sides, so the paired change is +28 points.
  // The two visit-level means are 44 and 48 -> naive +4, dragged by the
  // different missing/unresolved point sets.
  assert.equal(moss.pairedCount, 1);
  assert.equal(moss.delta, 28);
  assert.equal(moss.naiveEarlierPercent, 44);
  assert.equal(moss.naiveLaterPercent, 48);
  assert.equal(moss.naiveDelta, 4);
});

test('multi-year series orders every consecutive comparison and carries pending counts', async () => {
  const { journal } = await freshJournal();
  await seedChangeScenario(journal);
  const state = await journal.snapshot();
  const series = buildChangeSeries(journal.plan, state, 'Q01');
  assert.deepEqual(series.map((row) => row.key), [
    'Q01-S24--Q01-S25',
    'Q01-S25--Q01-A',
    'Q01-A--Q01-B',
  ]);
  const first = series[0]!.report.taxa.find((taxon) => taxon.taxonId === 'moss')!;
  assert.equal(first.delta, 1.5);
  assert.equal(first.pendingCount, 1);
  const last = series[2]!.report.taxa.find((taxon) => taxon.taxonId === 'moss')!;
  assert.equal(last.delta, -0.8);
});

test('identity and submission writes enforce revisions, references and site scope', async () => {
  const { journal } = await freshJournal();
  const state = await journal.snapshot();

  await assert.rejects(
    journal.confirmIdentity(0, CHANGE_IDENTITIES[0]!),
    StaleSnapshot,
  );
  await assert.rejects(
    journal.confirmIdentity(state.revision, {
      ...CHANGE_IDENTITIES[0]!, left: { visitId: 'Q01-S24', cellId: 'NOPE' },
    }),
    /Cell NOPE is not part of visit Q01-S24/,
  );
  await assert.rejects(
    journal.confirmIdentity(state.revision, { ...CHANGE_IDENTITIES[0]!, basis: 'abc' }),
    /Add the field evidence behind the identity confirmation/,
  );
  await assert.rejects(
    journal.submitPairing(state.revision, {
      siteId: 'Q02', earlierVisitId: 'Q01-S24', laterVisitId: 'Q01-S25',
    }),
    /Both visits must belong to the selected site/,
  );
  await assert.rejects(
    journal.submitPairing(state.revision, {
      siteId: 'Q01', earlierVisitId: 'Q01-B', laterVisitId: 'Q01-S24',
    }),
    /earlier visit must be on or before the later visit/,
  );

  const saved = await journal.confirmIdentity(state.revision, CHANGE_IDENTITIES[0]!);
  assert.equal(saved.id, 'identity-9');
  const after = await journal.snapshot();
  assert.equal(after.identities.length, 1);
  assert.equal(after.revision, state.revision + 1);
});

function portableAdapter(database: DatabaseSync): SQLiteDatabase {
  return {
    async execAsync(sql: string) { database.exec(sql); },
    async runAsync(sql: string, ...params: (number | string)[]) { return database.prepare(sql).run(...params); },
    async getAllAsync(sql: string) { return database.prepare(sql).all(); },
  } as unknown as SQLiteDatabase;
}

test('pairing events persist in production SQLite and the frozen submission reopens unchanged', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'quadratfield-change-'));
  let connection: DatabaseSync | undefined;
  try {
    const file = join(folder, 'change.db');
    connection = new DatabaseSync(file);
    const storage = new SQLiteJournal(portableAdapter(connection));
    await storage.initialize();
    await installTraining(storage);
    const journal = new SurveyJournal(storage, undefined, undefined, undefined, () => CHANGE_TIME);
    const { submission } = await seedChangeScenario(journal);
    assert.ok(submission);
    connection.close();

    connection = new DatabaseSync(file);
    const reopened = new SurveyJournal(new SQLiteJournal(portableAdapter(connection)));
    const state = await reopened.snapshot();
    assert.deepEqual(state.rows.map((row) => row.revision), Array.from({ length: 26 }, (_, index) => index + 1));
    assert.equal(state.identities.length, 5);
    assert.equal(state.pairings.length, 1);
    assert.equal(state.observations.length, 19);
    assert.deepEqual(reproduceSubmission(state.pairings[0]!), state.pairings[0]!.report);

    const { moss } = mossReport(state, reopened);
    assert.equal(moss.pendingCount, 1);
    assert.equal(moss.pairedCount, 3);
    assert.equal(state.pairings[0]!.report.taxa.find((taxon) => taxon.taxonId === 'moss')!.pairedCount, 4);
  } finally {
    connection?.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the one-click demo loader installs training plus the scenario once and is idempotent', async () => {
  const storage = new MemoryJournal();
  const first = await loadChangeDemo(storage);
  assert.equal(first.alreadyInstalled, false);
  const seeded = await new SurveyJournal(storage, undefined, undefined, undefined, () => CHANGE_TIME).snapshot();
  assert.equal(seeded.revision, 26);
  assert.equal(seeded.identities.length, 5);
  assert.equal(seeded.pairings.length, 1);
  assert.equal(seeded.observations.length, 19);
  assert.ok(seeded.observations.some((item) => item.visitId === 'Q01-S24'));

  const second = await loadChangeDemo(storage);
  assert.equal(second.alreadyInstalled, true);
  const again = await new SurveyJournal(storage).snapshot();
  assert.equal(again.revision, 26);
  assert.equal(again.identities.length, 5);
  assert.equal(again.pairings.length, 1);
});

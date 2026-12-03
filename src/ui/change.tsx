import { useMemo, useState } from 'react';
import { Share, Text, TextInput, View } from 'react-native';
import { pairedChangeTable } from '../evidence/delimited';
import { visitLayout, type SurveyPlan, type Visit } from '../design/plan';
import type { Snapshot, SurveyJournal } from '../journal/survey';
import type { Observer } from '../taxonomy/register';
import {
  buildChangeSeries, buildPairedChange, EXIT_REASON_LABELS,
  type PairedChangeReport, type ChangePair,
} from '../change/pairing';
import type { PairingSubmission } from '../change/submission';
import { Action, Panel, Picker } from './controls';
import { ui } from './theme';

type RunOperation = (operation: () => Promise<unknown>, success: string) => Promise<boolean>;

type ChangeScreenProps = {
  state: Snapshot;
  plan: SurveyPlan;
  journal: SurveyJournal;
  roster: readonly Observer[];
  busy: boolean;
  onRun: RunOperation;
  onLoadDemo: () => void;
  onError: (message: string) => void;
};

function signed(value: number | null): string {
  if (value == null) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
}

function siteVisits(plan: SurveyPlan, siteId: string): Visit[] {
  return plan.visits
    .filter((visit) => visit.quadratId === siteId)
    .sort((a, b) => a.observedOn.localeCompare(b.observedOn) || a.id.localeCompare(b.id));
}

function defaultPair(plan: SurveyPlan, siteId: string): { earlier: string; later: string } {
  const visits = siteVisits(plan, siteId).map((visit) => visit.id);
  const preferredEarlier = visits.includes('Q01-S25') ? 'Q01-S25' : visits.at(-2) ?? visits[0] ?? '';
  const preferredLater = visits.includes('Q01-B') && preferredEarlier !== 'Q01-B' ? 'Q01-B' : visits.at(-1) ?? '';
  return { earlier: preferredEarlier, later: preferredLater };
}

export function ChangeScreen({ state, plan, journal, roster, busy, onRun, onLoadDemo, onError }: ChangeScreenProps) {
  const [siteId, setSite] = useState('Q01');
  const [defaults] = useState(() => defaultPair(plan, 'Q01'));
  const [earlierId, setEarlierId] = useState(defaults.earlier);
  const [laterId, setLaterId] = useState(defaults.later);
  const [taxonId, setTaxonId] = useState(plan.targetTaxa[0] ?? 'moss');
  const [pairFilter, setPairFilter] = useState<'all' | 'paired' | 'exited'>('all');

  const [identityLeft, setIdentityLeft] = useState('');
  const [identityRight, setIdentityRight] = useState('');
  const [verdict, setVerdict] = useState<'same-place' | 'different-place'>('same-place');
  const [basis, setBasis] = useState('');
  const [confirmedBy, setConfirmedBy] = useState('avery');
  const [recipient, setRecipient] = useState('');
  const [note, setNote] = useState('');
  const [submissionId, setSubmissionId] = useState<string>();

  const visits = useMemo(() => siteVisits(plan, siteId), [plan, siteId]);
  const earlierLayout = useMemo(() => {
    try { return visitLayout(plan, earlierId); } catch { return undefined; }
  }, [plan, earlierId]);
  const laterLayout = useMemo(() => {
    try { return visitLayout(plan, laterId); } catch { return undefined; }
  }, [plan, laterId]);

  const live = useMemo(() => {
    try {
      return { report: buildPairedChange(plan, { siteId, earlierVisitId: earlierId, laterVisitId: laterId }, state) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Could not build the paired report.' };
    }
  }, [plan, siteId, earlierId, laterId, state]);

  const series = useMemo(() => {
    try { return buildChangeSeries(plan, state, siteId); } catch { return []; }
  }, [plan, state, siteId]);

  const submissions = useMemo(() => [...state.pairings].reverse(), [state.pairings]);
  const selectedSubmission = submissions.find((item) => item.id === submissionId) ?? submissions[0];
  const demoInstalled = state.observations.some((item) => item.visitId === 'Q01-S24');
  const observers = roster.filter((person) => person.role === 'observer' || person.role === 'reviewer');

  function changeSite(id: string) {
    setSite(id);
    const next = defaultPair(plan, id);
    setEarlierId(next.earlier);
    setLaterId(next.later);
    setIdentityLeft('');
    setIdentityRight('');
  }

  function openComparison(earlier: string, later: string) {
    setSite('Q01');
    setEarlierId(earlier);
    setLaterId(later);
    setIdentityLeft('');
    setIdentityRight('');
  }

  async function recordIdentity() {
    const leftCell = identityLeft || earlierLayout?.cells[0]?.id;
    const rightCell = identityRight || laterLayout?.cells[0]?.id;
    if (!leftCell || !rightCell) { onError('Choose the two cell occurrences to compare.'); return; }
    const ok = await onRun(() => journal.confirmIdentity(state.revision, {
      siteId,
      verdict,
      left: { visitId: earlierId, cellId: leftCell },
      right: { visitId: laterId, cellId: rightCell },
      basis,
      confirmedBy,
    }), 'Identity confirmation saved to the journal.');
    if (ok) setBasis('');
  }

  async function submit() {
    const ok = await onRun(() => journal.submitPairing(state.revision, {
      siteId, earlierVisitId: earlierId, laterVisitId: laterId, recipient, note,
    }), 'Pairing result frozen and ready for the colleague.');
    if (ok) { setRecipient(''); setNote(''); }
  }

  async function shareCsv(report: PairedChangeReport) {
    try {
      await Share.share({ message: pairedChangeTable(report) });
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Unable to open the share sheet.');
    }
  }

  async function shareJson(submission: NonNullable<typeof selectedSubmission>) {
    try {
      await Share.share({ message: JSON.stringify(submission, null, 2) });
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Unable to open the share sheet.');
    }
  }

  const taxonReport = live.report?.taxa.find((item) => item.taxonId === taxonId);
  const visiblePairs = taxonReport?.pairs.filter((pair) =>
    pairFilter === 'all' ? true : pairFilter === 'paired' ? pair.status === 'paired' : pair.status === 'exited') ?? [];

  return <>
    <Panel>
      <Text style={ui.title}>Paired cover change</Text>
      <Text style={ui.text}>
        Compare the same physical sample points across visits. Same code is never enough: a code match
        ruled as a different place stays out, and confirmed renumbered points bridge into the layer stats.
      </Text>
      {!demoInstalled && <Action label="Load multi-year change demo" disabled={busy}
        onPress={onLoadDemo} />}
      <Picker label="Site" choices={plan.quadrats} value={siteId} onChange={changeSite} />
      <View style={ui.row}>
        <Action label="2024→2025 renumber" onPress={() => openComparison('Q01-S24', 'Q01-S25')} />
        <Action label="2025→2026 summer" onPress={() => openComparison('Q01-S25', 'Q01-B')} />
        <Action label="2026 opening→summer" onPress={() => openComparison('Q01-A', 'Q01-B')} />
      </View>
      <Picker label="Earlier period" choices={visits.map((visit) => ({ id: visit.id, label: `${visit.observedOn} ${visit.id} · ${visit.label}` }))}
        value={earlierId} onChange={(id) => { setEarlierId(id); setIdentityLeft(''); }} />
      <Picker label="Later period" choices={visits.map((visit) => ({ id: visit.id, label: `${visit.observedOn} ${visit.id} · ${visit.label}` }))}
        value={laterId} onChange={(id) => { setLaterId(id); setIdentityRight(''); }} />
      <Picker label="Species" choices={plan.targetTaxa.map((id) => ({ id, label: id }))} value={taxonId} onChange={setTaxonId} />
      {live.error && <Text accessibilityRole="alert" style={ui.notice}>{live.error}</Text>}
    </Panel>

    {live.report && taxonReport && <Panel>
      <Text style={ui.subtitle}>Current report · {taxonId}</Text>
      <Text style={ui.bold}>
        Paired change {signed(taxonReport.delta)} points
        {' · '}{taxonReport.pairedCount} same-point pairs
      </Text>
      <Text style={ui.text}>
        Exited {taxonReport.exitedCount} rows · {taxonReport.pendingCount} awaiting verification
      </Text>
      <Text style={ui.text}>
        Naive visit means (different point sets): {taxonReport.naiveEarlierPercent == null ? '—' : `${taxonReport.naiveEarlierPercent.toFixed(1)}%`}
        {' → '}{taxonReport.naiveLaterPercent == null ? '—' : `${taxonReport.naiveLaterPercent.toFixed(1)}%`}
        {' = '}{signed(taxonReport.naiveDelta)} points. The paired figure uses only the same physical points on both sides.
      </Text>
      {taxonReport.strata.map((layer) => <View key={layer.stratumId} style={ui.separator}>
        <Text style={ui.bold}>{layer.label} layer · weight {layer.weight} · {layer.pairCount} pairs</Text>
        <Text style={ui.text}>
          Paired means {layer.earlierMean == null ? '—' : `${layer.earlierMean.toFixed(1)}%`} → {layer.laterMean == null ? '—' : `${layer.laterMean.toFixed(1)}%`}
          {' · Δ '}{signed(layer.meanDelta)}
        </Text>
      </View>)}
      <View style={ui.row}>
        <Action label="Share live paired CSV" onPress={() => { void shareCsv(live.report!); }} />
      </View>
      <Picker label="Pair list" choices={[
        { id: 'all', label: `All rows (${taxonReport.pairs.length})` },
        { id: 'paired', label: `Paired (${taxonReport.pairedCount})` },
        { id: 'exited', label: `Exited (${taxonReport.exitedCount})` },
      ]} value={pairFilter} onChange={(id) => setPairFilter(id as typeof pairFilter)} />
      {visiblePairs.map((pair) => <PairCard key={pair.key} pair={pair} />)}
    </Panel>}

    <Panel>
      <Text style={ui.subtitle}>Confirm physical identity</Text>
      <Text style={ui.text}>
        Record field evidence that two cell occurrences are the same place after a renumbering, or that
        an identical code is actually a different location. The newest confirmation wins.
      </Text>
      <Picker label="Earlier cell" choices={(earlierLayout?.cells ?? []).map((cell) => ({ id: cell.id, label: `${cell.id} · ${cell.stratumId}` }))}
        value={identityLeft || earlierLayout?.cells[0]?.id} onChange={setIdentityLeft} />
      <Picker label="Later cell" choices={(laterLayout?.cells ?? []).map((cell) => ({ id: cell.id, label: `${cell.id} · ${cell.stratumId}` }))}
        value={identityRight || laterLayout?.cells[0]?.id} onChange={setIdentityRight} />
      <Picker label="Identity verdict" choices={[
        { id: 'same-place', label: 'Confirmed same place (bridge code change)' },
        { id: 'different-place', label: 'Same code but different place (do not pair)' },
      ]} value={verdict} onChange={(id) => setVerdict(id as typeof verdict)} />
      <Picker label="Confirmed by" choices={observers.map((person) => ({ id: person.id, label: person.name }))}
        value={confirmedBy} onChange={setConfirmedBy} />
      <TextInput accessibilityLabel="Identity evidence" style={ui.input} multiline value={basis}
        onChangeText={setBasis} placeholder="Marker, photo, track or sketch evidence (at least 5 characters)" />
      <Action label="Save identity confirmation" disabled={busy || basis.trim().length < 5}
        onPress={() => { void recordIdentity(); }} />
    </Panel>

    <Panel>
      <Text style={ui.subtitle}>Submit pairing to colleague</Text>
      <Text style={ui.text}>
        Freeze the exact pairs, values and exit reasons as of this journal revision. Later backfills and
        reviews change the live report but never this submitted result.
      </Text>
      <TextInput accessibilityLabel="Recipient" style={ui.input} value={recipient}
        onChangeText={setRecipient} placeholder="Colleague or team (optional)" />
      <TextInput accessibilityLabel="Submission note" style={ui.input} multiline value={note}
        onChangeText={setNote} placeholder="Handover note (optional)" />
      <Action label="Submit current pairing" disabled={busy} onPress={() => { void submit(); }} />
    </Panel>

    <Panel>
      <Text style={ui.subtitle}>Multi-year sequence · {siteId}</Text>
      {series.length === 0 && <Text style={ui.text}>This site has only one scheduled visit.</Text>}
      {series.map((row) => {
        const moss = row.report.taxa.find((item) => item.taxonId === 'moss');
        return <View key={row.key} style={ui.separator}>
          <Text style={ui.bold}>{row.earlierVisit.observedOn} → {row.laterVisit.observedOn}</Text>
          <Text style={ui.text}>{row.earlierVisit.id} · {row.earlierVisit.label} → {row.laterVisit.id} · {row.laterVisit.label}</Text>
          <Text style={ui.text}>
            moss paired change {signed(moss?.delta ?? null)} pts · {moss?.pairedCount ?? 0} pairs ·
            {' '}{moss?.pendingCount ?? 0} pending · {moss?.exitedCount ?? 0} exited rows
          </Text>
          <Action label="Open this comparison" onPress={() => openComparison(row.earlierVisit.id, row.laterVisit.id)} />
        </View>;
      })}
    </Panel>

    <Panel>
      <Text style={ui.subtitle}>Submitted pairing results</Text>
      {submissions.length === 0 && <Text style={ui.text}>
        No pairing has been submitted yet. Submit a comparison above; each submission stays queryable after later evidence arrives.
      </Text>}
      {submissions.length > 0 && <>
        <Picker label="Open submission" choices={submissions.map((item) => ({
          id: item.id,
          label: `${item.id} · ${item.query.earlierVisitId}→${item.query.laterVisitId} · ${item.createdAt.slice(0, 10)}`,
        }))} value={selectedSubmission?.id} onChange={setSubmissionId} />
        {selectedSubmission && <SubmissionView submission={selectedSubmission} onShareJson={() => { void shareJson(selectedSubmission); }}
          onShareCsv={() => { void shareCsv(selectedSubmission.report); }} />}
      </>}
    </Panel>
  </>;
}

function PairCard({ pair }: { pair: ChangePair }) {
  const included = pair.status === 'paired';
  return <View style={ui.separator}>
    <Text style={ui.bold}>
      {pair.pointLabel} · {pair.identityKind.replaceAll('-', ' ')}
      {pair.identityRecordId ? ` · ${pair.identityRecordId}` : ''}
    </Text>
    <Text style={ui.text}>
      {pair.earlier.visitId} / {pair.earlier.cellId} · {pair.earlier.percent == null ? 'no value' : `${pair.earlier.percent}%`}
      {' → '}
      {pair.later.visitId} / {pair.later.cellId} · {pair.later.percent == null ? 'no value' : `${pair.later.percent}%`}
      {pair.delta != null ? ` · Δ ${signed(pair.delta)} pts` : ''}
    </Text>
    {included
      ? <Text style={ui.bold}>Included in the {pair.later.stratumId} layer statistic</Text>
      : <Text style={ui.notice}>Exited · {pair.exitReason ? EXIT_REASON_LABELS[pair.exitReason] : 'Not paired'}</Text>}
    {pair.exitDetail ? <Text style={ui.text}>{pair.exitDetail}</Text> : null}
    {pair.identityBasis ? <Text style={ui.text}>Identity evidence: {pair.identityBasis}</Text> : null}
  </View>;
}

function SubmissionView({ submission, onShareJson, onShareCsv }: {
  submission: PairingSubmission;
  onShareJson: () => void;
  onShareCsv: () => void;
}) {
  const report: PairedChangeReport = submission.report;
  return <View style={ui.stack}>
    <Text style={ui.text}>{submission.createdAt} · through journal revision {submission.throughRevision}</Text>
    <Text style={ui.text}>{submission.query.earlierVisitId} → {submission.query.laterVisitId} · {submission.siteId}</Text>
    {submission.recipient ? <Text style={ui.bold}>Handed to: {submission.recipient}</Text> : null}
    {submission.note ? <Text style={ui.text}>{submission.note}</Text> : null}
    <Text style={ui.text}>
      Frozen at submission: {report.totals.pairedPairs} paired rows · {report.totals.exitedPairs} exited rows ·
      {' '}{report.totals.pendingPairs} pending
    </Text>
    {report.taxa.map((taxon) => <View key={taxon.taxonId} style={ui.separator}>
      <Text style={ui.bold}>{taxon.taxonId} · frozen paired change {signed(taxon.delta)} pts · {taxon.pairedCount} pairs</Text>
      {taxon.pairs.filter((pair) => pair.status === 'exited').map((pair) => (
        <Text key={pair.key} style={ui.text}>
          Exit {pair.taxonId} · {pair.pointLabel}: {pair.exitReason ? EXIT_REASON_LABELS[pair.exitReason] : 'not paired'}
        </Text>
      ))}
    </View>)}
    <View style={ui.row}>
      <Action label="Share frozen JSON" onPress={onShareJson} />
      <Action label="Share frozen CSV" onPress={onShareCsv} />
    </View>
  </View>;
}

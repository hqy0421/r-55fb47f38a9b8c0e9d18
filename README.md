# QuadratField

QuadratField is an Expo mobile field notebook for stratified plant-cover surveys. The notebook runs offline and stores the field journal in SQLite. The built-in plan, coordinates, people and taxon names are synthetic training data.

## Launch

Use Node.js 22.13 or later with npm. From the repository root run:

```sh
npm ci
npm run typecheck
npm test
npm run bundle:android
npm start
```

Open the Metro project on an Android or iOS device with a client compatible with Expo SDK 54. If a matching Expo Go build is unavailable, install the native SDK and run `npx expo run:android` or `npx expo run:ios`. Dependency installation requires npm registry access or a prewarmed cache. Once installed, surveys and the training mode need no network access. The Android export is a bundle check. A native device or emulator is needed for SQLite, location, touch and share-sheet checks.

## Replay a visit

1. Open the **Origin** tab in a fresh install and tap **Load training visit**. Alder Hollow is marked, and the app adds seven raw observations across the opening and summer visits. Shale Shoulder remains unmarked. To start without fixtures, select a quadrat, choose a training or device fix and confirm it.
2. In **Sample**, choose Alder Hollow, Opening survey and E1. Mei's original and repeat and Jules's reading all appear. The visit counts E1 once. You can enter another reading by filling all species percentages and saving. Zero records a confirmed absence. Open Summer revisit to see its separate history.
3. In **Review**, E2 shows a moss disagreement. Choose Avery and observation-6, add a short reason and resolve the conflict. E2 now counts with 70% moss. E1 counts with 20% and I1 with 60%.
4. In **Archive**, the opening moss estimate is 44% before review and 54% after review. Save an archive, open it by ID and share its JSON if needed. Adding another E2 reading later reopens the old decision in the live view. The archived result stays available after that change and after closing the app.

## Replay a multi-year paired-change study

Open **Tools → Change pairs** on a fresh install and tap **Load multi-year change demo**. The loader first installs the training visits, then adds the Alder Hollow 2024 revisit (old `O1`–`O4` codes on a renumbered grid), the 2025 revisit (`E1`/`E2`/`I1`/`I2`), five physical-identity confirmations by Avery, eleven historical readings by the long-serving Nadia and Tom, a pairing submission handed to a colleague, and finally Tom's late 2025 `E1` backfill. All of it goes through the same revision-gated journal writes as the app itself.

1. The default comparison is **2025 → 2026 summer**. The 2025 `E1` and the 2026 summer `E1` share a code but carry a confirmed `different-place` verdict (the 2026 stake was re-laid about 14 m away), so that row exits with reason `identity-declared-different` and its field basis. `E2`, `I1` and `I2` pair on the stable grid code; their moss deltas are +5, −5 and +5, giving a paired change of **+2.0 points** (edge layer +5 over one pair, inner layer 0 over two). Subtracting the two visit-wide moss means instead gives **−0.4** because the backfilled `E1` is unresolved and dropped from the 2025 mean — the missing-point bias the paired view exists to remove.
2. Tap **2024→2025 renumber**. Four confirmed `same-place` links bridge `O1→E1`, `O2→E2`, `O3→I1`, `O4→I2`. Moss within-pair deltas are +15, +15, −5 and −10; the edge layer mean is +15 (2 pairs) and the inner layer mean −7.5 (2 pairs), combined with the existing stratum weights renormalized over participating layers to **+1.5**. The report shows the naive visit means (47.0 → 48.5) alongside the paired figure.
3. The demo's submission was frozen at revision 25, *before* Tom's revision-26 backfill. The live 2024→2025 report now lists `O1 → E1` as exited with `pending-review`: the backfill's 72% moss conflicts with Nadia's 45% (27 points over the 15-point threshold), reopening the cell review in the later period. The other three pairs still contribute their deltas.
4. In **Submitted pairing results**, open `pairing-25` (recipient *Wei Chen · colleague*). Its frozen moss report still shows four paired pairs and +1.5, with the exact pair set, values, identity records and exit reasons captured at submission. **Share frozen JSON** exports the whole snapshot (plan slice plus inputs and report) and **Share frozen CSV** exports its 21-column table; `reproduceSubmission` rebuilds the report from the saved inputs and deep-equals the stored one. The identity confirmations and submission also appear in **Evidence** under the *Identity links* and *Pair submissions* filters.
5. The **Multi-year sequence** card lists every consecutive comparison for the site — 2024→2025, 2025→2026 opening and 2026 opening→summer — with moss delta, pair and pending counts, and **Open this comparison** loads each one. Use the identity form to record further `same-place`/`different-place` verdicts (the newest record for an unordered cell pair wins) and the submit form to freeze any current comparison for a colleague.

## Notebook tools

Open the **Tools** tab after loading the training visit or starting a notebook of your own.

- **Change pairs** compares the same physical sample points across multiple years at one site. Identity is resolved explicitly: confirmed `same-place` records bridge renumbered codes (the cell's before/after difference enters its later stratum's mean), confirmed `different-place` records and unconfirmed code mismatches leave the pair with a reason, and equal codes default to a pair only on the stable planned grid. The headline figure combines within-pair deltas per stratum with the plan weights renormalized over participating layers; the naive subtraction of two visit-wide means is shown next to it to expose missing-point bias. New evidence that reopens a review in either period moves the affected pair to `pending-review` in the live report. **Submit current pairing** freezes the exact pair set, values, identity decisions, exit reasons and reproducible inputs as an immutable journal event; submitted results stay queryable and shareable (JSON/CSV) after frequent historical backfills. A multi-year sequence card opens every consecutive annual comparison, and **Load multi-year change demo** installs the full 2024–2026 scenario described above.
- **Worklist** groups scheduled visits by day and shows missing origins, cells and reviews. Choose a visit to open the next action.
- **Layout** displays the local sample grid and cell status. Select a point to open its observations, or choose missing or disputed cells to plan a walk. The internal GeoJSON share includes recorded coordinates when available.
- **Evidence** lets you search the journal by event and team member, and follow each reading through reviews and archived reports. Share the selected raw evidence as CSV.
- **Calibration** compares field repeats using their original observations. Filter by species, stratum and observer relationship. Export individual pairs or the summary to inspect crew measurement agreement.
- **Campaign** groups existing coverage results and field effort across visits. Select live results or filed reports and share a CSV.
- **Directory** shows date-based crew qualifications and the original taxonomic codes used during the selected visit.
- **Checklist** highlights unresolved review, missing planned cells and reports issued before new evidence arrived. Open the relevant field or archive workspace directly.

## Survey rules

- A cell belongs to one quadrat and one stratum. During a visit, all observations at that cell belong to one effective sample unit. Every successful save still retains its own raw record.
- Qualify the observer and reviewer against the plan's visit date. Both taxonomy versions preserve their original codes and map them to stable taxon IDs. Species can overlap.
- Across different observers, a difference greater than 15 percentage points in any target species opens a conflict. Agreeing repeats use the first saved observation. A conflict requires a reviewer to select one original observation against the exact evidence seen at review time.
- Calculate each stratum mean over effective samples. Combine the nonempty strata using their configured weights, renormalized over the participating strata. Unobserved and unresolved cells are listed separately. Cells using zero readings contribute to the denominator.
- An archive holds the observed cell rows, review decisions, plan slice, origin, registers, roster and result from one revision. Results can be reproduced with the coverage calculation using its saved inputs. The app stores the result and the evidence in one event.
- Physical-point identity is separate from cell code. An identity ledger stores `same-place`/`different-place` verdicts between two cell occurrences (visit + cell id) with field basis and a confirmer qualified on the entry date; the newest record for an unordered occurrence pair wins and can correct an earlier confirmation. A code match only implies identity when both occurrences use the quadrat's canonical grid catalog.
- A paired-change report has one row per target species × correspondence. Non-paired rows carry one exit reason — `identity-declared-different`, `identity-unconfirmed`, `missing-earlier-reading`, `missing-later-reading`, or `pending-review` (an unresolved review in either period) — plus a human-readable detail and evidence ids. Layer and site change figures use only included paired deltas; the report also computes the two naive visit means over their own effective point sets for comparison.
- A pairing submission is an immutable snapshot (`quadratfield/pairs/1`) of the sliced plan, identity records touching the compared visits, observations, decisions and the computed report at `throughRevision`. `reproduceSubmission` rebuilds the report from those inputs and deep-equals the stored one; later journal events never mutate a submission. Identity and pairing events are part of the evidence chronology and the CSV export pipeline.
- Production writes use a SQLite compare-and-append statement, preventing stale review and archive forms from writing after a new survey revision. The checks use an in-memory journal for domain paths and Node's SQLite for the production SQL and disk reopen.

The synthetic plan uses fixed origins, cells and visit dates. The application supports one local notebook per installation.


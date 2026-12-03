# Reservoir intelligence: formation-level evidence and rock-first discovery (2 December 2026)

Brief: "MINERALFLOW AI — AUTONOMOUS RESERVOIR INTELLIGENCE" (Cooper, 2 December). It joins MineralFlow's
existing geology, petrophysics, reservoir engineering and production work into one system that finds overlooked
hydrocarbon opportunities through Mineral Finder. Contracts are in `frontend/lib/intelligence/contracts.ts`.

## Rules that hold everywhere

- **Evidence classes.** Every statement about the subsurface is tagged with one class:
  - measured;
  - calculated (by our engines, from measured inputs);
  - published regional estimate;
  - offset analog;
  - hypothesis.

  An unknown is null with a reason.
- **Rock first.** Opportunities are ordered by the advisor's hierarchy, not by a weighted score:
  1. rock quality;
  2. development cost;
  3. economics;
  4. upside.

  Ordering is lexicographic over the tiers in the contracts. Age, status and proximity only find candidates; they never
  rank them.
- **Penetrated is not productive.** An uncompleted formation is a question, not a resource. Without measured rock
  evidence (R1 or R2), a candidate is at most a research lead. A "supported opportunity" needs:
  - measured rock (R1 or R2);
  - hydrocarbon evidence in that formation;
  - no contradicting evidence found.
- **No silent assumptions.** The engines run only on inputs the evidence holds. Any assumption is disclosed with its
  basis, as the engines already require. Development cost in dollars appears only with a cited source; otherwise it
  is a tier with its basis.
- **Data access.**
  - Screening runs on MineralFlow's TRRC bulk store, the well-log catalog and field tables. Screening never sends
    volume queries to TRRC's public query apps.
  - Deep investigations keep today's sparing per-investigation lookups.
  - TRRC Neubus, ScienceBase and other CAPTCHA-protected sites are never automated.
  - BEG material is used under its stated terms only. `MINERAL_FINDER_BEG_METADATA_ACCESS` stays unset until Cooper
    confirms permission.
- **The December 5 benchmark stays independent.** Before the ODC report is frozen on December 4:
  - nothing in this work changes the prompts, gates or report sections of existing investigation kinds;
  - new behaviour lives in new modules, tools and kinds;
  - the geologist's report is not opened.

## Parts

### 1. Regional geology (`lib/intelligence/formation/` + `lib/geology/`)

- **Nomenclature.** Extend `lib/geology/formations.ts` beyond the Permian. Today it matches 75% of the 1.33 million
  filed W-2 tops. The rest are mostly:
  - Gulf Coast, East Texas and Fort Worth units (Edwards, Eagle Ford, Austin Chalk, Wilcox, Frio, Yegua, Olmos,
    Travis Peak, Cotton Valley …);
  - filing qualifiers such as "- H2S" and "- DISPOSAL", which are stripped and kept as flags.
- **Picks.**
  - Subsea tops per canonical formation per well, from the bulk W-2 table (TVD, elevation, datum, with the
    datum-shift fit).
  - Conflicting picks for one well are reconciled by the rules of `reconcile_formation_picks`.
  - Picks that disagree with a robust local surface are flagged, not dropped.
- **Surfaces and uncertainty.**
  - A surface per formation from filed tops.
  - Uncertainty from spatial cross-validation: hold out blocks of wells, predict them, and report P50 and P90 error
    with the sample, by formation and by area (county; play where one is defined).
  - The EIA layers are validated against W-2 tops filed after each layer's publication. This is the full run that
    the 30 November study could not finish through TRRC's query apps.
- **BEG.** Conventional reservoir maps and core-analysis datasets are integrated where their terms allow. Facts are
  cited from copyrighted reports without reproducing them. Core availability is indexed from BEG's public core lists.

### 2. Formation intelligence (`profileSubject`)

For a well, lease, field or location, it returns a `SubjectFormationProfile`. For every identifiable penetrated
formation, it gives:
- penetration status and basis;
- top, base and thickness;
- subsea top and structural position against the surface's measured uncertainty;
- completion history and tests;
- uncompleted intervals;
- hydrocarbon indications at the subject and in offsets;
- reservoir quality (only from logs, core or published studies);
- production from the same formation nearby;
- continuity in offsets;
- depletion;
- remaining potential (only from an engine with evidence-based inputs);
- hypotheses, each with the test that would decide it.

It is deterministic and costs no model calls. It is exposed to the Brain as a new tool, `formation_profile`, and used
by campaign stage 1. It reuses the existing analysis tools (`interval_inventory`, `structure_from_tops`,
`reconcile_formation_picks`) rather than duplicating them.

### 3–6. Discovery campaigns through Mineral Finder (`lib/intelligence/discovery/`)

- **Request.** A requester writes a request in plain language and may draw an area on the map. A deterministic parser
  builds a `CampaignSpec` from vocabularies: Texas counties, RRC districts, TRRC field names, canonical formations
  and aliases, opportunity and status terms. The spec is shown back, with the words it did not use. A model is never
  asked to invent the query.
  - Well-level opportunity types need an area.
  - Field-level screens (secondary and tertiary recovery, ROZ) may run statewide.
- **Stage 0, candidates (free, deterministic).** One generator per opportunity type, run on the bulk store:
  - **Untested formation and bypassed pay:** the well penetrated the formation (filed top, or TD below the surface by
    more than its P90 error), never completed in it, and the formation produces within the radius.
  - **Plugged redevelopment:** the same tests, restricted to plugged wellbores.
  - **ROZ:** formations and fields named by published ROZ studies.
  - **Secondary or tertiary recovery:** fields with large cumulative production and declining output, screened
    against published EOR criteria.
  - **Marginal optimization:** low-rate wells. This is limited until lease production is held in bulk (TRRC's
    production dump needs Cooper's approval).
  - **Reservoir extension:** penetrations beyond a field's producing wells, never completed in its formation.
  - **Infill:** gaps between producers in the same formation.
- **Stage 1, profile and rock-first tiers (free).** Each candidate gets `profileSubject` and a `RockFirstAssessment`.
  Candidates are rejected when the penetration is uncertain, when there is no hydrocarbon evidence in the formation
  nearby, or when evidence contradicts the opportunity. The rest are ranked by the hierarchy.
- **Stage 2, deep investigations (paid, capped).** The top candidates, within the requester's limit (default 3,
  maximum 5) and budget (each investigation capped at $5), are investigated by the Brain one at a time. Each uses the
  existing kinds, with the stage-1 profile passed as context to verify, never as evidence.
- **Stage 3, compare and rank.** Deep results update the tiers; for example, a log evaluation turns R3 into R1. The
  final list states for each candidate what the evidence establishes and what it does not. Weak candidates are
  rejected with reasons. A lead whose rock evidence stays insufficient remains a research lead.

Campaigns run on the worker, where the bulk store is, in new tables owned per user with row-level security. The UI
lives on the Mineral Finder page.

### Reservoir engineering

The existing engines are reused:
- oil in place, depletion, remaining oil and recovery scenarios;
- waterflood and CO2-EOR;
- forecasts, economics, sensitivity and uncertainty.

Missing pieces are added only where an engine does not exist. Development cost is one: a cited cost reference per
basin and well type, or a tier with no dollars. The report's recovery section must show the CO2-EOR screen when it
ran.

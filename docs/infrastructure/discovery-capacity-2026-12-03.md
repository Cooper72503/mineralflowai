# Discovery campaigns: performance, isolation and worker capacity (2026-12-03/04)

Branch `ws/perf` (merged with `feat/master-integration` 8295766). Every number below was measured; the commands that
produce them are under [Reproduce](#reproduce). Estimates for the droplet are labelled as estimates, with their basis.

## Summary

- **Same results.** Candidate ids, classes, rock and cost tiers, ranks and full formation profiles are identical to
  the unmodified engine for Fisher County, Scurry County and an 8-mile circle in the Midland Basin (Spraberry and Dean
  request), both before and after merging the integration branch ([Golden comparison](#golden-comparison)).
- **Faster.** On the Mac (Apple M5), one campaign screen (stages 0–1, 200 profiles): Fisher 345 s → 6 s, Scurry
  1,422 s → 40 s, Midland circle 2,637 s → 142–183 s (3,755 → 221 CPU-seconds). The production Fisher campaign that took 3,210 s on
  the droplet is estimated at under a minute after the change ([Droplet](#the-droplet-before-and-after)).
- **Isolated.** Stages 0 and 1 now run in a child process at lower CPU priority. On one Linux CPU, a 20 ms timer in
  the worker fired at most 3 ms late during a Fisher screen (45 ms in the Midland circle), against 601 ms with
  screening in the worker process and not at all for 664 s with the engine before this work. This is the fix for the
  Brain investigation that froze behind campaign b475dbf8.
- **Resumable.** A screen saves stage 0 and every batch of 20 subjects (migration `060`, written, not applied); a
  worker restart resumes after the last saved batch and stores the same candidates.
- **Droplet.** Recommendation: Vultr High Performance 4 vCPU / 8 GB / 180 GB NVMe at $48/month (now: Regular
  Performance 1 vCPU / 2 GB at $10/month, identified from the machine's specs). The minimum that runs a dense-Permian
  campaign beside Brain and TRRC jobs is High Performance 2 vCPU / 4 GB at $24/month. Cooper's 4 vCPU / 8 GB
  proposal is $40 (Regular Performance) or $48 (High Performance) ([Recommendation](#vultr-recommendation)).

## Production incident: a campaign froze a Brain investigation

Campaign b475dbf8 ran stage 1 (200 profiles) inside the worker process while a user's Brain investigation was
running. Stage 1's profiling was synchronous: it held the droplet's only CPU and the worker's event loop, and the
investigation made no model turn, tool call or heartbeat for about 10 minutes, until its lease expired. Campaigns
were switched off on the droplet (`DISCOVERY_CAMPAIGNS_ENABLED=false`).

**Fix (`screen-process.ts`, `screen-child.ts`, `screen-runner.ts`).** The worker forks a child process for each
campaign screening step and sends it the work: stage 0 for the campaign, then stage 1 one batch of subjects at a time.
The worker's event loop only sends a message and awaits the reply. The child:

- runs at niceness `DISCOVERY_SCREEN_NICE` (default 10), so on one vCPU the scheduler serves the worker first;
- has its own heap (`DISCOVERY_SCREEN_HEAP_MB`, default V8's limit for the machine) and, on Linux, `oom_score_adj` 500,
  so if memory runs out the kernel ends the child before the worker; its death fails the step, not the worker;
- runs the same functions the worker ran (`runStage0`, `screenSubjects`) wired the same way on the store the step
  names, and returns assessed candidates without their profiles (the campaign never stored profiles);
- reports its peak RSS and CPU time to the worker log when the step ends.

Orchestration stays in the worker: saving progress, ranking (stage 3 sorts at most 25 rows), storing candidates.
`DISCOVERY_SCREEN_ISOLATION=inline` keeps screening in the worker process.

Within the child (and in the inline path), stages 0 and 1 also yield the event loop every 25 ms
(`DISCOVERY_YIELD_MS`), and the long synchronous loops found while profiling (below) were removed.

**Measured: a timer in the worker while a campaign screens.** `scripts/perf/isolation-bench.mjs` runs one campaign
step through the worker's own bundle (`worker/dist/discovery-engine.mjs`, `runCampaignStep`) against an in-memory
database, while a 20 ms timer stands in for the worker's other work and records how late it fires. Linux, one CPU
(Docker on the Mac's Colima VM, `--cpuset-cpus=0 --memory=1600m`, Node 24.22):

| Area | Engine | Wall s | Timer fired | Late p99 ms | Late max ms | Late > 100 ms | Late > 1 s | Screening RSS MB / CPU s | Stored candidates sha256 |
|---|---|---|---|---|---|---|---|---|---|
| Fisher | before (8295766, screening in the worker, no yields) | 664.3 | **0 times in 664 s** | – | ≥ 664,000 | – | – | 449 / 652.6 (worker) | a814e69f… |
| Fisher | after, `inline` | 8.8 | 162 | 484 | 601 | 10 | 0 | 395 / 8.7 (worker) | a814e69f… |
| Fisher | after, `process` (default) | 9.0 | 444 | **3** | **3** | 0 | 0 | 401 / 8.8 (child) | a814e69f… |
| Scurry | after, `inline` | 38.7 | 894 | 194 | 597 | 26 | 0 | 630 / 38.3 (worker) | 9d8816d4… |
| Scurry | after, `process` | 44.3 | 2,199 | **3** | **6** | 0 | 0 | 611 / 43.5 (child) | 9d8816d4… |
| Midland circle | after, `inline` | 220.7 | 2,056 | 819 | 2,233 | 504 | 14 | 951 / 216.2 (worker) | a9a6e667… |
| Midland circle | after, `process` | 209.5 | 10,388 | **3** | **45** | 0 | 0 | 966 / 204.6 (child) | a9a6e667… |

In the "before" run the timer never fired: the event loop was held for the whole step, which is what the Brain
investigation saw. With the child process the worker's own process stayed under 63 MB RSS and used under 1 s of CPU;
the event-loop delay histogram's p99 was 12–13 ms (its 10 ms resolution included). Screening in the child costs
little or nothing in wall time on one CPU (Fisher +0.2 s, Scurry +5.6 s, Midland −11 s).

On the Mac (Node 24.14, scripts/discovery-bench-db.ts, Fisher, same 20 ms timer): inline p99 345 ms / max 365 ms;
child process p99 2 ms / max 2 ms. Stored candidates identical in every pair (sha256 printed by each run).

Tests: `lib/intelligence/discovery/__tests__/screen-process.test.ts` checks that the child stores exactly what the
inline path stores while a 10 ms timer keeps firing (bound 250 ms), and that a child that dies (forced out of memory)
fails the step without harming the worker.

## What was slow (Fisher County, unmodified engine, Mac)

Measured with `scripts/discovery-bench.ts` (concurrency 4, as Cooper's baseline), a V8 CPU profile and counters on
file reads, GC and the event loop.

| Bottleneck | Measured |
|---|---|
| Formation-name normalisation (`normaliseFormation`: fuzzy matching with per-call regular expressions and edit distances) | 59.6% of CPU self time |
| County file thrash: the bulk store's LRU of 3 counties held fewer counties than one profile's radius touches | 15,178 file reads in stage 1 (3.3 GB gzip, 35.7 GB inflated) for 29 distinct files; `part()` 24.7% of CPU |
| The whole stage 1 ran without yielding the event loop | one 320 s block on the Mac (Scurry: 1,408 s; Midland circle: 19,430 s) |
| Garbage collection from re-parsed counties | 12.9 s (Fisher), 97 s (Midland circle) |
| Surfaces | 2% in Fisher; in the dense Midland circle (after the fixes above) the robust plane fit (`localSurface`) was 46% and its memo key 25% |
| Stage 0 infill | all-pairs nearest-neighbour distances per producing cluster: one 26 s event-loop block in the Midland circle |

## What changed (all exact)

Every change keeps the computation the same; the caches are pure functions of their keys and the bulk store.

| Where | Change | Functions |
|---|---|---|
| `lib/geology/formations.ts` | memoise `normaliseFormation` (copy on return; `MINERALFLOW_FORMATION_NAME_CACHE`, default 50,000) | `normaliseFormation` |
| `lib/geology/bulk/store.ts` | per-county spatial index of well locations (0.02° grid, built once, `MINERALFLOW_BULK_INDEX_COUNTIES`, default 64): radius queries read only nearby wells and do not reload counties; new `wellsNear`; field production by number and name maps; county files parsed line by line from the inflated buffer, least recently used part let go before a new one is read | `picksNear`, `wellsNear`, `countyIndex`, `within`, `fieldProduction`, `part` |
| `lib/intelligence/formation/profile.ts` | per-store caches shared across profiles and campaigns in one process: wells' derived data (`DISCOVERY_WELL_CACHE`, 4,000), control picks (`DISCOVERY_CONTROL_CACHE`, 200,000), surface fits keyed by their exact inputs and verified on a hit (`DISCOVERY_SURFACE_CACHE`, 20,000); two-generation caches; sub-basin lookup once per point; `wellsNear` for the neighbourhood; yields | `cachedWellData`, `controlPicks`, `memoEstimate`, `resolveWells`, `profileSubject`, `surfaceAt`, `addCompactControl`, `clearProfileCaches`, `profileCacheStats` |
| `lib/intelligence/formation/surface.ts` | `localSurface`: a triple's residuals stop once it cannot beat the best median, and only a better triple is sorted (same plane chosen; 101 → 27 µs per 16-well fit; checked bit for bit against the old search in `surface-exact.test.ts`); `surfaceEstimate` accepts an `estimate` function | `localSurface`, `surfaceEstimate` |
| `lib/intelligence/discovery/stage0.ts`, `geo.ts` | `Grid` keyed by numbers; related producer grids per formation key computed once; infill nearest-neighbour and gap distances from a `PlaneIndex` (exactly the scan's minimum) instead of all pairs; yields | `runStage0` (evidenceNear, infill), `Grid`, `PlaneIndex` |
| `lib/intelligence/discovery/stage1.ts` | split into `stage1Subjects` / `screenSubjects` / `finishStage1` (`runStage1` composes them); subjects profiled in Z order of 0.25° cells (work order only) | `runStage1`, `spatialOrder` |
| `lib/intelligence/discovery/campaign.ts`, `job.ts` | batched, resumable screen (`CampaignDb.screen`, migration 060); screening through a `ScreenRunner` (child process in the worker) | `stepCampaign`, `supabaseCampaignDb`, `runCampaignStep` |
| `worker/src/campaign-jobs.ts` | lease renewed for `DISCOVERY_LEASE_MINUTES` (default 5, was 15) so a restarted worker reclaims sooner | `leaseMinutes` |

The geology agent's `surface.ts` work (uncertainty bias) is merged in; only `localSurface` and `surfaceEstimate`
changed here.

## Results

### Mac (Apple M5, 10 cores, 16 GB; Node 24.14; bulk store of 2026-12-01)

`scripts/discovery-bench.ts`: stages 0 and 1 as a campaign runs them (200 profiles, concurrency 4). Wall, CPU and
peak RSS from `/usr/bin/time -l`. "Before" is `main` at beed1cb; "after" is `ws/perf`. The Mac was kept awake
(`caffeinate`); runs made while it slept are not used for wall time.

| Area | Before: wall s / CPU s / peak RSS MB | After: wall s / CPU s / peak RSS MB | Stage 1 county-file reads before → after | GC s before → after | Longest event-loop block before → after |
|---|---|---|---|---|---|
| Fisher County (1,777 candidates, 194 subjects) | 345.1 / 479.2 / 698 | **6.1 / 8.4** / 974 | 15,178 → 128 | 12.9 → 0.3 | all of stage 1 (338 s) → 0.4 s |
| Scurry County (9,224 candidates, 195 subjects) | 1,422.3 / 1,332.7 / 1,148 | **40.1 / 42.4** / 927 | 588 → 56 | 21.7 → 1.2 | 1,408.7 s → 0.6 s |
| Midland circle, 8 mi (2,407 candidates, 192 subjects) | 2,637.1 / 3,755.3 / 1,901 (8295766, see note) | **183.0 / 220.5** / 1,477 | 5,862 → 157 | 93.3 → 8.4 | all of stage 1 (2,556 s) → 4.3 s |

The "after" runs were made with one other benchmark process running on the machine; an earlier quieter run of the
Midland circle took 142 s (185.5 CPU s), so its figure varies by about ±20% with load. In this harness screening runs
in-process; in the worker it runs in the child process, where the worker's own event loop is not blocked (above).

Notes. Peak RSS in this harness is not the campaign's: the harness holds all 200 profiles to compare them, at
concurrency 4. The campaign path holds one batch (below). The Midland-circle "before" at beed1cb used 3,549.4 CPU s,
but the Mac slept during it, so its wall time is not usable; the row shows the unmodified engine at 8295766 (the same
algorithms plus the integration's uncertainty notes), run awake but beside other benchmarks.

### Campaign path under the droplet's memory limit

`scripts/discovery-bench-db.ts` runs the campaign step by step (`stepCampaign`, profiles built, batches of 20,
concurrency 1) with the V8 heap limited as on the droplet (843 MB, its measured `heap_size_limit`; on Node 24 that is
`--max-old-space-size=651`):

| Area | Wall s | CPU s | Peak RSS MB | Peak heap MB | Max event-loop block ms |
|---|---|---|---|---|---|
| Fisher | 8.3 | 12.2 | 602 | 380 | 460 |
| Scurry | 65.7 | 61.9 | 756 | 441 | 689 |
| Midland circle | 290.3 | 573.6 | 1,147 | 606 | 948 |

All three completed. (At a 512 MB limit, below the droplet's, an earlier state of this branch ran out of heap in the
Midland circle.) CPU exceeds wall in the Midland run because V8 collects garbage on other threads under heap
pressure; on one vCPU that time is serial. These runs screened in-process; with the child process the same limit
applies to the child.

### Golden comparison

`scripts/discovery-golden.ts` compares the full canonical output (spec, stage 0 candidates, every candidate's order,
rank, class, rock, cost and economics tiers, assessment and profile, stage 1 summary; run times and build times
excluded).

| Comparison | Fisher | Scurry | Midland circle |
|---|---|---|---|
| beed1cb vs ws/perf before the merge | IDENTICAL | IDENTICAL | IDENTICAL |
| feat/master-integration 8295766 vs ws/perf merged | IDENTICAL | IDENTICAL | IDENTICAL |

Campaign rows (what the job stores, canonical JSON) are identical between the old engine, the batched screen, a
screen interrupted after 3 batches and resumed, a screen interrupted after 5 batches with real profiles, the 843 MB
constrained run and the child-process path (Fisher; sha256 printed by the benches).

### Database calls per phase (Fisher, `discovery-bench-db.ts`)

| Phase | Before: calls / round trips / KB written | After: calls / round trips / KB written |
|---|---|---|
| screen | 7 / 9 / 102 | 20 / 34 / 1,131 |
| deep (33 polls) and rank | 143 / 182 / 21 | 143 / 182 / 21 |

The screen's extra calls are the progress it saves (stage 0 once, 241 KB; ten batches, 788 KB), one load and one
clear; the worker also writes one stage line per batch. A resumed screen reads its progress once (530 KB for
Fisher). Deep and rank phases are unchanged; each poll still reads all stored candidates (about 100 KB).

## The droplet: before and after

**Measured before (production, engine at beed1cb).** Campaign a3c529ba, Fisher County, on the droplet at default
settings: stage 0 about 60 s, stage 1 about 52 min for 200 profiles, step ended at 3,210 s (coordinator's account).
The worker's sampler (`/root/campaign-prof-a3c529ba.csv`, 900 samples about 2.1 s apart over 1,918 s, read-only):
CPU mean 93.6% (59–96%), worker RSS 198–559 MB, available memory never below 898 MB, swap 38–42 MB. (The coordinator's
summary gave 517 MB and 957 MB; the figures here are from the file.)

**The machine** (read-only): 1 vCPU, Intel Xeon Processor (Skylake, IBRS) at 2.6 GHz, 1,637 MB RAM, 52 GB root
filesystem, Node 22.23.1, V8 heap limit 843 MB, pm2 starts the worker with `--env-file=.env` only.

**Estimate after.** The same engine (8295766, before this work) took 664.3 s for the Fisher step on one pinned CPU of
the Mac's Linux VM and 3,210 s on the droplet: the droplet is about **4.8 times** slower for this workload (one
measured pair; the droplet also ran its other jobs, and runs Node 22 against Node 24 here). Applying that factor to
the one-CPU runs with the child process (stage 0, stage 1, ranking and storage; deep investigations excluded):

| Area | One CPU (measured) | Droplet (estimate, ×4.8) | Screening child peak RSS (measured) |
|---|---|---|---|
| Fisher County | 9.0 s | about 45 s (was 3,210 s measured) | 401 MB |
| Scurry County | 44.3 s | about 3.5 min | 611 MB |
| Midland circle, 8 mi, Spraberry and Dean | 209.5 s | about 17 min | 966 MB |

The new code spends its time in different functions than the old (surface fits rather than name matching and file
parsing), so the factor is an assumption, not a measurement, for the "after" column. Memory: the droplet has 1,637 MB
and about 1,306 MB available at idle (read-only `free -m`); a dense-area child near 1 GB beside the worker fits only
while Chromium and OCR are quiet. If memory runs out, the kernel ends the child first (`oom_score_adj` 500) and the
step fails; the worker and its Brain investigation continue. `MINERALFLOW_BULK_COUNTIES=2` or
`DISCOVERY_SCREEN_HEAP_MB` lower the child's memory at the cost of time.

## Vultr recommendation

Prices read from https://www.vultr.com/pricing/ on 2026-12-04 (read only; no sign-in). Vultr notes that some
locations price differently; the console shows the exact figure.

**Current plan (identified, not confirmed in the console):** Cloud Compute, Regular Performance, 1 vCPU / 2 GB /
55 GB SSD / 2 TB: **$10.00/month**. Basis: the droplet's CPU is a previous-generation Intel Xeon (Skylake), the
plan family Vultr describes as "previous generation Intel CPUs and regular SSD"; 1,637 MB total RAM; a 52 GB root
filesystem fits the 55 GB plan (High Performance 1 vCPU / 2 GB has 50 GB NVMe at $12; High Frequency 64 GB at $12).

What the worker runs at once: a campaign's screening child (one core for minutes; measured up to 1.15 GB RSS in a
dense Permian area at the droplet's heap limit), Brain investigations (mostly waiting on the model API, with PDF/OCR
bursts), TRRC package and title jobs with Playwright Chromium (`MAX_CONCURRENT=3`), and the worker itself (about 330 MB
used on the machine at idle, 559 MB peak during a3c529ba). Chromium's and OCR's memory were not measured here.

| Option | Plan | $/month | For |
|---|---|---|---|
| Now | Regular Performance 1 vCPU / 2 GB / 55 GB | 10 | Fisher- and Scurry-sized screens now fit and no longer stall the worker; a dense-Permian screen (1.1 GB child) beside Chromium or OCR risks running out of memory (the child is ended first) |
| Minimum | High Performance 2 vCPU / 4 GB / 100 GB NVMe | 24 | one campaign on one core while Brain and Chromium use the other; room for the dense-area child |
| **Recommended** | **High Performance 4 vCPU / 8 GB / 180 GB NVMe** | **48** | a campaign, a Brain investigation and three TRRC Chromium jobs at the same time with memory to spare; room to hold more counties in memory (`MINERALFLOW_BULK_COUNTIES`) for dense areas |
| Cooper's proposal | 4 vCPU / 8 GB: Regular Performance 160 GB SSD / High Performance 180 GB NVMe | 40 / 48 | same capacity; Regular is previous-generation Intel |
| Dedicated CPU | Optimized Cloud Compute General Purpose 2 vCPU / 8 GB / 50 GB; CPU Optimized 4 vCPU / 8 GB / 75 GB | 60 / 80 | no noisy neighbours; not needed for this load |
| VX1 | General Purpose 2 vCPU / 8 GB, block storage | $0.060/hour (about $43.80 for 730 hours, storage extra) | dedicated CPU, hourly |

Why High Performance over Regular at 4 vCPU / 8 GB: a campaign is single-threaded, so its run time follows one core's
speed, and High Performance is newer AMD EPYC or Intel Xeon with NVMe. How much faster than the current Skylake vCPU is
**not measured**; run `scripts/perf/isolation-bench.mjs` on the new machine to find out. More cores do not speed one
campaign (profiles run on one thread); they serve the other jobs.

Whatever the plan: deploy the child-process isolation first; it is what keeps Brain and TRRC jobs responsive.

## Environment variables (all optional; defaults sized for 1 vCPU / 1.6 GB)

| Variable | Default | Effect |
|---|---|---|
| `DISCOVERY_SCREEN_ISOLATION` | `process` | `inline` screens in the worker process |
| `DISCOVERY_SCREEN_NICE` | 10 | the screening child's niceness (0–19) |
| `DISCOVERY_SCREEN_HEAP_MB` | V8 default | the child's old-space limit |
| `DISCOVERY_PROFILE_CONCURRENCY` | 1 | profiles in flight in the child (one thread; more only overlaps reads) |
| `DISCOVERY_SCREEN_BATCH` | 20 | subjects per saved stage-1 batch |
| `DISCOVERY_HEAP_BUDGET_MB` | 60% of heap limit | heap above which profile caches are emptied between batches |
| `DISCOVERY_YIELD_MS` | 25 | longest stretch the screen holds its event loop |
| `DISCOVERY_LEASE_MINUTES` | 5 | campaign claim lease, renewed every minute (worker) |
| `DISCOVERY_WELL_CACHE`, `DISCOVERY_CONTROL_CACHE`, `DISCOVERY_SURFACE_CACHE` | 4,000 / 200,000 / 20,000 | profile caches (0 turns one off) |
| `MINERALFLOW_BULK_COUNTIES` (existing) | 3 | counties' parsed files held |
| `MINERALFLOW_BULK_INDEX_COUNTIES` | 64 | county spatial indexes held |
| `MINERALFLOW_FORMATION_NAME_CACHE` | 50,000 | normalised formation names held |

A smaller limit makes a campaign slower, never less thorough. Documented in `lib/intelligence/discovery/config.ts`,
`screen-process.ts` and the `.env` template in `worker/deploy.sh`.

## Deployment notes

- Migration `supabase/migrations/060_discovery_campaign_progress.sql` is written, not applied. Until it is, the job
  detects the missing column and table and screens in one step as before (tested).
- The worker build now also emits `dist/discovery-screen-child.mjs` beside `dist/discovery-engine.mjs`.
- Saving progress resets the campaign's `attempts`, so the three-attempt limit counts interruptions without progress.

## Reproduce

From `frontend/` (bulk store at `$S`, results to `$G`):

```sh
# stages 0-1, timing, CPU, memory, file reads, event loop, golden output
/usr/bin/time -l npx tsx scripts/discovery-bench.ts --store $S "Find overlooked conventional oil opportunities in Fisher County." \
  --label fisher --report $G/fisher.report.json --golden $G/fisher.json.gz 2> $G/fisher.time
npx tsx scripts/discovery-bench.ts --store $S "Find overlooked opportunities in the Spraberry and Dean in this area" --circle 31.99,-102.08,8 ...
npx tsx scripts/discovery-golden.ts $G/before.json.gz $G/after.json.gz        # IDENTICAL or the differences
npx tsx scripts/perf/summarise.ts $G <label> [<label> …]                       # table rows
node --cpu-prof --cpu-prof-dir=$G/prof --import tsx scripts/discovery-bench.ts …; npx tsx scripts/perf/cpuprofile-top.ts $G/prof/*.cpuprofile
# campaign path: database calls, interrupt and resume, rows, heap limit, child process, timer
node --max-old-space-size=651 --import tsx scripts/discovery-bench-db.ts --store $S "<request>" [--isolate] [--interrupt-after 3] --rows $G/rows.json --report $G/db.json
npx tsx scripts/perf/local-surface-speed.ts                                     # localSurface before/after, µs per fit
node --expose-gc --import tsx scripts/perf/cache-memory.ts $S 31.99 -102.08 12  # heap of caches and county files
# one CPU, Linux, the worker's own bundle (worker: npm run build)
docker run --rm --cpuset-cpus=0 --memory=1600m -v $PWD/../worker/dist:/work/dist:ro -v $S:/store:ro -v $PWD/scripts/perf:/bench:ro \
  -e MINERALFLOW_BULK_DIR=/store -e DISCOVERY_SCREEN_ISOLATION=process --entrypoint node <image with Node> /bench/isolation-bench.mjs /bench/specs/fisher.json
```

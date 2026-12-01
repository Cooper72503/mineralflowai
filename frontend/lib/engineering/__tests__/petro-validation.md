# Log-petrophysics validation (petrophysics-logs.ts), 2026-11-30

Reproduce: `cd frontend && npx tsx lib/engineering/__tests__/petro-validation.mts <dir with FORCE CSVs>`.
Data (outside git): `~/Mineral-ai-worktrees/petro-validation/force2020/`. The files are
`leaderboard_test_features.csv` (sha256 4688d937…6550781) and `leaderboard_test_target.csv` (sha256 4fe5e598…27ef382),
from github.com/bolgebrygg/Force-2020-Machine-Learning-competition. They are FORCE 2020, CC BY 4.0, Zenodo
10.5281/zenodo.4351156: 10 Norwegian wells, 136,786 labelled samples, about 35 MB. No login was needed.

## (a) Published worked values

| Check | Source | Result |
|---|---|---|
| Wyllie with Δtma 46.0 and Δtf 150 µs/ft reproduces Lucia's three-log-porosity–Δt line (intercept 46.0, slope 104) | Lucia, Wang and Kerans 1995, p. 24 | φ 0.05–0.20 recovered exactly (error < 1e-4) |
| Neutron rescaling with CNL dolomite 4 pu and fluid 100 pu, compared with Kerans' "true porosity 4 pu below CNL limestone porosity" | Kerans and others 1992, p. 139 / Table 9 | Engine is 0.25, 0.67 and 1.08 pu above a constant 4-pu shift at CNL 10, 20 and 30 pu. The difference comes from linear matrix-to-fluid scaling. |
| Separate-vug equation as printed (`φsv = 2.766e-4·10^[−0.1526(Δt − 141.5φ)]`), at points read from Fig. 13 | Lucia 1995, p. 24 eq. 1; Fig. 13, p. 25 | **Fails.** The equation gives φsv of about 2e-10 to 1e-9 where Fig. 13 shows 0–8%. The engine implements the equation as published, and the tool flags when φsv is below 0.1 pu everywhere, because m then collapses to the 1.76 intercept. The coefficient needs checking against Kerans 1992 eq. 10 (p. 143). |
| Model identities: Simandoux and Indonesia reduce to Archie at Vsh 0; RHG forward/inverse; Larionov, Clavier and Steiber endpoints | Equations as cited in code | Unit tests (`petrophysics-logs.test.ts`) |

## (b) Independent lithology labels (FORCE 2020)

The labels are interpreters' lithofacies, not core mineralogy. The set is siliciclastic: shale 83,975, sandstone 24,048,
sandstone/shale 17,558, limestone 4,798, marl 3,306, chalk 625, dolomite 416, anhydrite 125.

**b1. Density–PE mineral solution** (quartz, calcite and dolomite, with end members from the KGS *Geological Log Analysis* web
bulletin). 20,467 samples were scored.
- Accuracy 51.8% overall; 66.7% inside the end-member polygon.
- Recall: limestone 94.0%, chalk 100%, sandstone 42.5%, dolomite 1.0%.
- The likely cause is PEF that is not from the formation. Sandstone-labelled samples have median PEF 3.89 and P90 11.9,
  against quartz 1.81 and calcite 5.08. This is consistent with barite mud; this was not verified. "Dolomite" labels read
  median PEF 4.84. In these wells PE does not discriminate.

**b2. Density–neutron on the carbonate and evaporite labels only.** This is the San Andres question: limestone vs dolomite
vs anhydrite.
- End members: calcite 2.71 g/cm3 and 0 pu (limestone-scale definition); dolomite 2.87 g/cm3 (KGS) and 4 pu, and anhydrite
  2.95 g/cm3 and −0.2 pu (Kerans Table 9, a Seminole calibration); fluid 1.0 g/cm3 and 100 pu. FORCE NPHI was taken as
  limestone-scaled; the dataset does not state its scale.
- 4,949 samples were scored. Accuracy 59.0%; 67.9% inside the polygon.
- Recall: dolomite 93.5% (232 samples, 4 wells), anhydrite 47.5% (99 samples, 2 wells), chalk 93.8%, limestone 51.8%
  (48.2% called dolomite).
- Shaly or argillaceous limestone reads a high neutron, so it plots as dolomite when no shale end member is supplied.

## Limits and what was not validated

- Porosity and Sw were not scored against an independent interpretation. No openly licensed dataset with computed
  porosity/Sw or core was obtained without a login. Crain's handbook requires one, and Volve requires accepting terms.
- No published neutron end members for quartz were found in an open source, so sandstone was not scored by density–neutron.
- Carbonate classes are small and come from few wells. The North Sea is not the Permian Basin, and FORCE has no San
  Andres-type anhydritic dolomite with vugs.
- Lithology confidence without measurement tolerances is a uniqueness measure only. Tolerances must come from evidence.

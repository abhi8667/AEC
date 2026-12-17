# Cricklytics

Cricklytics is a T20 selection website with a plain HTML, CSS, and JavaScript frontend and a Python analytics backend. It provides an Archetype Explorer, Workload Monitor, and Playing XI Builder.

## How the selection tools fit together

- **Archetype Explorer** uses phase statistics from the powerplay, middle overs, and death overs. Separate batting and bowling K-means models supply the role labels, and a five-nearest-neighbor vote assigns profiles to those roles.
- **Workload Monitor** compares the previous seven days of bowling attempts with the weekly average over the previous 28 days. The traffic-light bands and daily trend describe recorded match exposure. Unknown values indicate inadequate archive coverage or a sparse baseline.
- **Playing XI Builder** compares a performance-only lineup with a workload-aware lineup under the same tactical quotas. It shows eligible swaps and exports the comparison as JSON.
- **Guided demo** follows a bowler through the example roster. Change the bowler's seven-day attempts to see the overlapping 28-day baseline and workload flag recalculate, then compare both XIs for that scenario. The hypothetical counts stay in the demo.
- **Match Simulator** is a scripted showcase. The home workload-aware XI always beats the away performance-only XI. Each new match can have a different winning margin, and Replay keeps the same deliveries and score. Both batters cross for each completed run. Fours roll to the rope and sixes clear it in the air. Showcase results are separate from the measured evaluation and the builder's selection scores.
- **Team Workspace** saves your own squads and profiles in the current browser. Start with an empty roster or copy an IPL squad, then log each player's match and training deliveries. Open a saved team in Playing XI to apply its own logs and role settings. All 28 prior days need entries, including confirmed zero-delivery days, for a workload ratio. Team logs never mix with the public archive.

The original presentation used a simulated prototype to illustrate this workflow. The website uses the bundled IPL and Syed Mushtaq Ali Trophy archives and keeps the measured evaluation in `data/evaluation.json`.

The hero uses a locally served, ImageGen-created WebP with pointer-driven perspective tilt. The image brief was a transparent, full-body 3D-style cricket batter finishing a cover drive in navy and teal kit with white pads, under teal rim lighting and without branding. The illustration depicts a fictional player.

## Run locally

Use Python 3.10 or newer. From this directory, run:

```sh
python3 server.py
```

Open [http://localhost:8000](http://localhost:8000) to use the selection workspace. Pick an archived IPL squad, check player availability and role eligibility, and generate the recommended XI. The original example roster and optional CSV import are under the roster tools. The site runs without installing Python or JavaScript packages.

Open the guided demo at [http://localhost:8000/#demo](http://localhost:8000/#demo). The walkthrough uses a fixed archive date from its example roster. Its team picker opens the chosen squad in the selection workspace.

The ten squad presets use player appearances in the archived 2026 IPL season. The preset date is the day after the final archived match. The tactical criteria are suggested minimums based on eligible roles in the preset and can be edited. Generate the same presets with `python3 prepare_squads.py /path/to/ipl_json.zip` after rebuilding the snapshot.

Player photos are local WebP crops of credited Wikimedia Commons files. `data/portraits.json` and the website footer list each original, author, and license. The cropped photos retain their source licenses. Players without a bundled photo use their initials.

`data/example-roster.csv` is the example roster used in the browser. The CSV requires these columns:

| Field | Value |
| --- | --- |
| id | Cricsheet registry identifier |
| available | true or false |
| keeper | true or false |
| opener | true or false |
| bowler | true or false |

Dates are limited to the 2026 evaluation period and the day after the last available match. Workload estimates reflect bowling attempts recorded in the included archives. An unknown status can represent an incomplete date window or a sparse baseline.

## Reproduce the study

Download the original [IPL archive](https://cricsheet.org/downloads/ipl_json.zip) and [SMAT archive](https://cricsheet.org/downloads/sma_json.zip). Then run:

```sh
python3 prepare.py --ipl /path/to/ipl_json.zip --smat /path/to/sma_json.zip --output reproduced
python3 -m unittest -v
```

Compare input SHA-256 values in the original and reproduced snapshots before comparing results. An upstream archive revision can change the results. The JSON in `data/evaluation.json` includes per-date lineup summaries, five development folds per discipline, held-out role agreement, confusion matrices, the historical congestion screen, and workload sensitivity counts. The sensitivity compares the default rolling baseline with a 28-day baseline ending before the acute window and with the prototype's 65-attempt weekly floor. The evaluation selects reconstructed cross-team pools from prior appearances. Read the paper for the eligibility rules and limitations.

## Deploy the website

The included command starts a loopback development server. For a hosted copy, run the WSGI callable `application:app` on a Python-capable host with a production WSGI server and HTTPS. Serve the included frontend and API from the same origin. A static-only host lacks the Python selector and workload API.

```sh
python3 -m pip install gunicorn
gunicorn --bind "0.0.0.0:${PORT:-8000}" application:app
```

## Research files

The IEEE-format PDF and editable IEEEtran `main.tex` are under `research/`. The similarity PDF is a dated check against a limited source corpus and targeted public searches. The project contains its data provenance and policy settings so the findings can be reproduced.

## Data attribution

The snapshot transforms ball-by-ball data from [Cricsheet](https://cricsheet.org/) by aggregating deliveries into player-match phase counts and adding computed role models. Original archive licensing and attribution notices are included under `data/notices/` and in the snapshot metadata. See [Cricsheet licensing](https://cricsheet.org/licensing/).

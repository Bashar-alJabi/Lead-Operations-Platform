# Evidence archive: how to run it safely

> **Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.**

These are the scripts and results behind the review reports. The full list, with the purpose, findings, results and limits of each script, is in [claude-evidence-index.md](../claude-evidence-index.md).

Nothing here is part of the application. The project's build, tests and Playwright settings do not read this folder. Do not import from it, and do not copy these scripts into `test/`, `test-integration/` or `test-e2e/`.

## Rules

1. Run the scripts only in a disposable workspace outside the repository. Never run them in the real checkout.
2. Never point them at a real database. They create their own PostgreSQL servers on free ports of `127.0.0.1`.
3. Never put a real `.env`, key or token into the workspace. Every name, phone number, key and message is synthetic.
4. All providers are simulated. Do not replace a simulated provider with a real one.
5. Do not touch the owner's Docker services, `.env` or `.local/`.

`harness/review-guard.mjs` enforces much of this. It stops a script when:

- `REVIEW_WORKSPACE` is not set, the marker file is missing, or the current folder is not the workspace's `repo`;
- the clone contains a `.env` file;
- a database address is on another computer, uses another user, or belongs to no running server of this workspace;
- a delete would leave the workspace, pass through a link, or remove a database that is still running.

It cannot protect against edits that remove it, and the two `.spec.ts` files do not load it. Start those only through `e2e.mjs`, which does.

## Requirements

- 64-bit Windows, Git, and Node 24 or later. The review used Node 26.13.1. On another system, set `REVIEW_PG_CTL` to the `pg_ctl` of the matching `@embedded-postgres` package. This was not tried.
- The project's locked dependencies. They already contain `embedded-postgres` and Playwright.
- Microsoft Edge for the `browser` scripts.
- Git Bash for `load/thr.sh`.
- About 2 GB of free disk space. The load tests need far more: 1.7 GB for 100,000 leads, 8.4 GB for 500,000 and 16 GB for one million.

## Prepare once

PowerShell, starting in the repository:

```powershell
$repo = (Get-Location).Path
$ws = "D:\review-ws"          # a new folder outside the repository
node docs\claude-independent-review\evidence\harness\prepare-workspace.mjs $ws $repo
Set-Location "$ws\repo"
npm ci
npm run build
npm run web:build
$env:REVIEW_WORKSPACE = $ws
node mktemplate.mjs
```

`prepare-workspace.mjs` clones revision `b43b29d` and copies the scripts next to its `package.json`. To test a later revision, add its commit as a third argument. `npm ci` downloads packages. The review itself copied the existing `node_modules` folder instead, so `npm ci` was not tried here.

## Run

Run every script from `<workspace>/repo`. Output goes to the screen, and for most scripts also to `<workspace>/out`.

| Group | Commands, in order |
|---|---|
| Confirmed findings | `node repro-make.mjs`, then `node repro-par.mjs repro-warning.js`. The other generators work the same way; the index names each pair |
| First webhook reproduction | `node repro-bsuid-make.mjs`, then `node one.mjs bsuid 90 repro-bsuid.test.js` |
| Failing AI follow-up | `node poison.mjs` |
| Deadlock | `node make-comparison-build.mjs`, `node dl.mjs before dist 100`, `node dl.mjs after dist-fix 100`, `node failq.mjs` |
| Business lifecycle | `node biz1.mjs` and so on. Do not run `biz8` and `biz8b` at the same time: they share a database |
| Analytics | `node an.mjs`, `node dst.mjs` |
| Month | `node month.mjs 42 1 keep`, then `node mc-1.mjs 1`, `node mc-2.mjs 2`, `node mc-3.mjs 3`, `node mc-4.mjs 4`, `node mled.mjs`, `node mca.mjs`, `node dashq.mjs` |
| Screens | After the month: `node ui-server.mjs` in a second window (fixed port 61555; set `REVIEW_WORKSPACE` there too). Run `ui5-cases.mjs` before `ui5.mjs`, and `ui7-cases.mjs` before `ui7.mjs` and `ui10.mjs`. `ui3.mjs` needs a lead ID |
| Ended session | `node e2e.mjs sess 90 test-e2e/zz-session.spec.ts` |
| Isolation | First fill a database: `node e2e.mjs p1 300 agent-restrictions.spec.ts <more spec files>`. More files reach more routes. Then `node sweep.mjs p1` and `node sw.mjs` |
| Load | `node load-pg.mjs`, `node load-seed.mjs <url> 0 10000 510`, `node load-run.mjs 10k 10:5000,50:5000 12`. The address is in `out/load-pg.json` |
| Endurance | `node stack.mjs stack 40`, `node soak.mjs 12`, `node --expose-gc leak.mjs 3000`. `node --expose-gc leakin.mjs` needs the database left by `dl.mjs after` |
| Broken guards | `node mut2.mjs`, or with numbers: `node mut2.mjs 1,5`. For `mut3.mjs`, first set `T` to a test file name, for example `$env:T = "ai-operations-facts"`; use `3,4` as numbers |

Run the deadlock, load and endurance scripts alone. Other work on the computer changes their figures. Do not stop them early: `dl.mjs` needs 75 seconds, and `soak.mjs` more than a minute, after the load ends.

## Clean up

```powershell
node stop-clusters.mjs        # month and load leave their database running on purpose
```

Close the `ui-server.mjs` window yourself. Then check the path and delete the workspace folder by hand.

## Files

- `provenance.json`: for each file, where it came from, what was changed while archiving, and short hashes of the original and the archived text.
- `*/results/`: results from the original review. Lines starting with `#` at the top are notes added while archiving.
- `verification/`: what was run again from this archive, and what it showed.

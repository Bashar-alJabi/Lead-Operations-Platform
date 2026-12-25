#!/usr/bin/env bash
# Independent Claude Review evidence. Measures where reports become slow: 100,000 and 250,000 leads.
# Findings: CLAUDE-021, 035. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
set -u; [ "$(cat ../.claude-review-workspace 2>/dev/null)" = "disposable review workspace" ] || { echo "refused: not a review workspace"; exit 97; }
rm -f ../out/load-ctx.json ../out/thr.txt; node load-pg.mjs; U=$(node -p "JSON.parse(require('fs').readFileSync('../out/load-pg.json')).url")
meas(){ echo "== $1" | tee -a ../out/thr.txt; Q='analytics/overview|analytics/overview?calendarPeriod=MONTH|leads?limit=30&q=zzzzqq|leads?limit=30&attention=YES|dashboard'; for r in SUPER_ADMIN MANAGER AGENT; do timeout 100 node f2.mjs $r "$Q" 2>&1 | tee -a ../out/thr.txt; done; }
node load-seed.mjs "$U" 0 100000 510 > ../out/thr-seed.txt 2>&1; meas 100k
node load-seed.mjs "$U" 100000 250000 510 >> ../out/thr-seed.txt 2>&1; meas 250k
echo THRDONE >> ../out/thr.txt

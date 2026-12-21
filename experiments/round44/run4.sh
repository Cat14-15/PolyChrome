#!/bin/bash
cd /c/Users/user/Desktop/Data/Project/PolyChrome/app
for h in cur strict2; do for set in facts_hard facts_questions; do
node kb/evalfacts.js --set $set --only B --hdr $h --out ../experiments/round44/r4_${set}_$h.json > ../experiments/round44/r4_${set}_$h.log 2>&1
done; done

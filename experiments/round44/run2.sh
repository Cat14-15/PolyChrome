#!/bin/bash
cd /c/Users/user/Desktop/Data/Project/PolyChrome/app
node kb/evalfacts.js --set facts_hard --only B --limit 2 --chars 2000 --out ../experiments/round44/hard_l2c2000.json > ../experiments/round44/hard_l2c2000.log 2>&1
node kb/evalfacts.js --set facts_hard --only B --limit 1 --chars 1500 --out ../experiments/round44/hard_l1c1500.json > ../experiments/round44/hard_l1c1500.log 2>&1

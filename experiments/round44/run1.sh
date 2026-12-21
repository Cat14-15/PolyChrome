#!/bin/bash
cd /c/Users/user/Desktop/Data/Project/PolyChrome/app
node kb/evalfacts.js --set facts_hard --out ../experiments/round44/hard_l3c4500.json > ../experiments/round44/hard_l3c4500.log 2>&1
node kb/evalfacts.js --set facts_hard --only B --limit 5 --chars 7000 --out ../experiments/round44/hard_l5c7000.json > ../experiments/round44/hard_l5c7000.log 2>&1
node kb/evalfacts.js --set facts_hard --only B --limit 2 --chars 3000 --out ../experiments/round44/hard_l2c3000.json > ../experiments/round44/hard_l2c3000.log 2>&1

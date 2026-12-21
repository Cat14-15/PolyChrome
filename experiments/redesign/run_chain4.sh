#!/bin/bash
cd "$(dirname "$0")"
python run_cyan_eval.py --evalset cyan_eval_v1.jsonl --model ../../models/Qwen3.5-9B-UD-IQ2_M.gguf --tag p1_loop_780m --k 4 --device Vulkan0 --schema --repair 3 > results/p1_loop_780m.log 2>&1
echo "P1_LOOP_DONE $(date)"

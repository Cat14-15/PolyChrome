#!/bin/bash
cd "$(dirname "$0")"
for spec in "iq2m:Qwen3.5-9B-UD-IQ2_M.gguf" "q4:Qwen3.5-9B-Q4_K_M.gguf" "q3:Qwen3.5-9B-Q3_K_M.gguf"; do
  tag=${spec%%:*}; f=${spec#*:}
  python run_cyan_eval.py --evalset cyan_eval_v1.jsonl --model ../../models/$f --tag h1_$tag --k 4 --device Vulkan1 > results/h1_$tag.log 2>&1
done

#!/bin/bash
cd "$(dirname "$0")"
while ! grep -q PHASE2_TRAIN_DONE results/chain2.log; do sleep 30; done
cd ../..
if grep -q '"status": "completed"' experiments/round42/runs/lora_phase2/progress.json; then
  .venv-training/Scripts/python.exe tools/llama.cpp-b12428/convert_lora_to_gguf.py --base models/Qwen3.5-9B-training experiments/round42/runs/lora_phase2/adapter --outfile experiments/redesign/adapters/round42_lora_phase2.gguf > experiments/redesign/results/r42p2_convert.log 2>&1
  cd experiments/redesign
  python run_cyan_eval.py --evalset cyan_eval_v1.jsonl --model ../../models/Qwen3.5-9B-UD-IQ2_M.gguf --lora adapters/round42_lora_phase2.gguf --tag h6_r42p2 --k 4 --device Vulkan1 > results/h6_r42p2.log 2>&1
  echo "P2_EVAL_DONE $(date)"
else
  echo "P2_TRAIN_NOT_COMPLETED $(date)"
fi

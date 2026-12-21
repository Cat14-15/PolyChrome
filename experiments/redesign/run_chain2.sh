#!/bin/bash
cd "$(dirname "$0")"
while tasklist | grep -q " 48604 "; do sleep 20; done
python run_cyan_eval.py --evalset cyan_eval_v1.jsonl --model ../../models/Qwen3.5-9B-UD-IQ2_M.gguf --lora adapters/round42_lora.gguf --tag h6_r42p1 --k 4 --device Vulkan1 > results/h6_r42p1.log 2>&1
echo "LORA_EVAL_DONE $(date)" 
cd ../..
.venv-training/Scripts/python.exe experiments/round42/train_phase2.py --mode lora > experiments/redesign/results/r42p2_train.log 2>&1
echo "PHASE2_TRAIN_DONE $(date)"

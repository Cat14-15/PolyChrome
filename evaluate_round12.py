"""Replay the same eight Unity tasks with all model layers requested on GPU."""
import argparse
import evaluate_baseline as runner
import evaluate_extended

parser = argparse.ArgumentParser()
parser.add_argument('--model', choices=['m', 'xxs'], required=True)
args = parser.parse_args()
if args.model == 'm':
    runner.MODEL = runner.ROOT / 'models/Qwen3.5-9B-UD-IQ2_M.gguf'
    runner.MODEL_SHA256 = 'a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7'
else:
    runner.MODEL = runner.ROOT / 'models/Qwen3.5-9B-UD-IQ2_XXS.gguf'
    runner.MODEL_SHA256 = '570ce2bbc92545cffbcb01df43cba59d86093dadc34c25da9f554d256bc70b91'
runner.GPU_LAYERS = 'all'
runner.FIT_MODE = 'off'

if __name__ == '__main__': runner.main()

"""Replay the eight Unity baseline prompts with the official Q3 quantization."""
import evaluate_baseline as runner
import evaluate_extended

runner.MODEL = runner.ROOT / 'models' / 'Qwen3.5-9B-Q3_K_M.gguf'
runner.MODEL_SHA256 = '8fed90306e4f019e2bf35f3766470b7bc59ea1a9dae00f5ceb20b43cb5514393'

if __name__ == '__main__':
    runner.main()

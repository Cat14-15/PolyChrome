import pathlib,sys
root=pathlib.Path.cwd();sys.path.insert(0,str(root));import evaluate_baseline as r
r.MODEL=root/'models/Qwen3.5-9B-UD-IQ2_M.gguf';r.MODEL_SHA256='a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7';r.GPU_LAYERS='all';r.FIT_MODE='off';r.CASES={'web':'Return only a complete HTML document containing a form with a required email input and a submit button.'};r.main()

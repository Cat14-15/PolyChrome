"""LoRA training of Amber's behaviour (short greetings, search gate, citing, abstaining) on amber/data/amber_train.jsonl.

Same recipe as experiments/round39/train.py (NF4 base from models/Qwen3.5-9B-training, embeddings on the CPU so it fits an
8 GB GPU, loss only on answer tokens), adapted for multi-turn / tool-call records: only the FINAL assistant message is trained.
Saves a PEFT adapter after every epoch; convert_lora_to_gguf turns it into a file llama-server can load with --lora.
"""
import argparse, datetime, hashlib, json, pathlib, random, time
import torch
import torch.nn.functional as F
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import AutoTokenizer, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration

H = pathlib.Path(__file__).resolve().parent
R = H.parent
DATA = H / "data" / "amber_train.jsonl"
BASE = R / "models" / "Qwen3.5-9B-training"
TARGETS = r".*language_model.*\.(q_proj|k_proj|v_proj|o_proj|in_proj_qkv|in_proj_z|out_proj|gate_proj|up_proj|down_proj)"


class CpuEmbedding(torch.nn.Module):
    def __init__(self, embedding, device):
        super().__init__(); self.embedding = embedding.to("cpu"); self.output_device = device
    @property
    def weight(self): return self.embedding.weight
    def forward(self, ids): return self.embedding(ids.to("cpu")).to(self.output_device)


def for_template(messages):
    """The chat template wants tool-call arguments as a mapping, the stored records keep them as JSON text."""
    out = []
    for m in messages:
        m = dict(m)
        if m.get("tool_calls"):
            m["tool_calls"] = [{**c, "function": {**c["function"], "arguments": json.loads(c["function"]["arguments"])}} for c in m["tool_calls"]]
        out.append(m)
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--epochs", type=int, default=2)
    p.add_argument("--lr", type=float, default=1e-4)
    p.add_argument("--rank", type=int, default=16)
    p.add_argument("--accum", type=int, default=4)
    p.add_argument("--kinds", default="", help="comma list: train only these record kinds (smoke test)")
    p.add_argument("--limit", type=int, default=0, help="train on the first N records only (smoke test)")
    a = p.parse_args()
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = H / "runs" / f"amber-lora-{stamp}"; out.mkdir(parents=True)
    torch.manual_seed(42); rnd = random.Random(42)
    log = {"status": "running", "train_sha256": hashlib.sha256(DATA.read_bytes()).hexdigest(), "epochs": a.epochs, "lr": a.lr, "rank": a.rank,
           "accum": a.accum, "targets": TARGETS, "steps": 0}
    t0 = time.perf_counter()
    def write(): (out / "progress.json").write_text(json.dumps(log, indent=1), encoding="utf8")
    write()
    try:
        rows = [json.loads(l) for l in DATA.read_text(encoding="utf8").splitlines() if l.strip()]
        if a.kinds: rows = [r for r in rows if r["kind"] in a.kinds.split(",")]
        records = [r["messages"] for r in rows]
        if a.limit: records = records[: a.limit]
        log["records"] = len(records); write()
        tok = AutoTokenizer.from_pretrained(BASE, local_files_only=True)
        quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16, bnb_4bit_use_double_quant=True)
        model = Qwen3_5ForConditionalGeneration.from_pretrained(BASE, local_files_only=True, quantization_config=quant, device_map={"": 0}, dtype=torch.bfloat16)
        model.config.use_cache = False
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
        model = get_peft_model(model, LoraConfig(r=a.rank, lora_alpha=2 * a.rank, lora_dropout=0.0, target_modules=TARGETS, task_type="CAUSAL_LM"))
        trainable = [x for x in model.parameters() if x.requires_grad]
        log["trainable_parameters"] = sum(x.numel() for x in trainable); write()
        core = model.get_base_model()
        emb = core.model.language_model.embed_tokens
        core.model.language_model.embed_tokens = CpuEmbedding(emb, emb.weight.device)  # keeps ~2 GB of embeddings off the GPU
        optim = torch.optim.AdamW(trainable, lr=a.lr)
        model.train()

        def answer_loss(ids, labels):
            hidden = core.model(input_ids=ids, use_cache=False).last_hidden_state
            target = labels[:, 1:]; mask = target.ne(-100)
            return F.cross_entropy(core.lm_head(hidden[:, :-1, :][mask]).float(), target[mask], reduction="mean")

        def encode(messages):
            msgs = for_template(messages)
            prefix = tok.apply_chat_template(msgs[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
            full = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False, enable_thinking=False)
            pre = tok(prefix, add_special_tokens=False)["input_ids"]
            ids = tok(full, add_special_tokens=False, return_tensors="pt").input_ids
            if ids[0, : len(pre)].tolist() != pre: raise ValueError("prompt prefix does not match the full text")
            labels = ids.clone(); labels[:, : len(pre)] = -100
            return ids.to("cuda"), labels.to("cuda"), ids.shape[1]

        total = a.epochs * len(records); done = 0; running = []
        for epoch in range(1, a.epochs + 1):
            order = list(range(len(records))); rnd.shuffle(order)
            for j, idx in enumerate(order):
                ids, labels, n = encode(records[idx])
                if n > 3072: continue  # stays well inside the 8 GB budget
                loss = answer_loss(ids, labels)
                if not torch.isfinite(loss): raise ValueError("nonfinite loss")
                (loss / a.accum).backward()
                done += 1; running.append(float(loss.detach().cpu()))
                if done % a.accum == 0:
                    torch.nn.utils.clip_grad_norm_(trainable, 1.0); optim.step(); optim.zero_grad(set_to_none=True)
                log["steps"] = done; log["epoch"] = epoch; log["last_loss"] = running[-1]
                log["mean_loss_last_20"] = sum(running[-20:]) / len(running[-20:])
                if done % 5 == 0: write()
                print(f"epoch {epoch} {done}/{total} len {n} loss {running[-1]:.4f} mean20 {log['mean_loss_last_20']:.4f}", flush=True)
            model.save_pretrained(out / f"adapter_e{epoch}")
            log[f"saved_epoch_{epoch}"] = True; write()
        log["status"] = "completed"
    except Exception as e:
        log["status"] = "failed"; log["error"] = repr(e); raise
    finally:
        log["wall_seconds"] = round(time.perf_counter() - t0, 1)
        log["peak_cuda_allocated_bytes"] = torch.cuda.max_memory_allocated() if torch.cuda.is_available() else None
        write(); print("run:", out, flush=True)


if __name__ == "__main__":
    main()

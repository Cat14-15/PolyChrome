"""[초안 — 아직 실행하지 않음] 9B(Qwen3.5-9B) QLoRA: flywheel 의 검증 통과 에이전트 대화(sft_convert.py 출력)로 Unity 도구 사용 루프를 학습.

amber/train_amber.py 와 같은 레시피(NF4 베이스, 임베딩 CPU, bf16, 그래디언트 체크포인팅, AdamW) 를 쓰되
 - 데이터: experiments/flywheel/sft/agent_sft.jsonl (sft_convert.py 기본 turns 레코드: assistant 턴 하나당 한 레코드)
 - 손실: 레코드의 마지막 assistant 턴에만 준다(프롬프트/도구 결과 RESULT 는 -100). 대화의 모든 턴이 각각 레코드가 되므로 결국 전 턴을 학습한다.
 - 시퀀스가 길다: 실측(648 레코드) 최소 5.7k·중앙 6.7k·최대 9.6k 토큰(첫 프롬프트에 프로젝트 파일 포함). --max-len 은 자르지 않고 넘으면 건너뛴다(기본 8192 -> 약 628/648 사용).
   amber 레시피는 3072 까지만 8GB 에 맞춘다고 확인했으므로 8k 토큰이 8GB 에 들어가는지는 미검증(OOM 가능): 안 들어가면 SFT 용으로 프롬프트의 'Other project files' 문맥을 줄여 재생성하거나 --max-len 을 낮춘다. 먼저 --limit 3 으로 시험.
설치가 필요한 패키지는 없다(torch, transformers, peft, bitsandbytes, accelerate 만 사용 — trl/datasets 는 쓰지 않는다).
학습 뒤 어댑터는 llama.cpp convert_lora_to_gguf 로 GGUF LoRA 로 바꾼다(gguf 패키지 필요: 아직 미설치 — 설치 목록 참고).
사용: python train_agent_qlora.py --data sft/agent_sft.jsonl --epochs 2 [--limit N] [--max-len 4096]
"""
import argparse, datetime, hashlib, json, pathlib, random, time
import torch
import torch.nn.functional as F
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import AutoTokenizer, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration

H = pathlib.Path(__file__).resolve().parent
R = H.parent.parent
BASE = R / "models" / "Qwen3.5-9B-training"
TARGETS = r".*language_model.*\.(q_proj|k_proj|v_proj|o_proj|in_proj_qkv|in_proj_z|out_proj|gate_proj|up_proj|down_proj)"


class CpuEmbedding(torch.nn.Module):
    def __init__(self, embedding, device):
        super().__init__(); self.embedding = embedding.to("cpu"); self.output_device = device
    @property
    def weight(self): return self.embedding.weight
    def forward(self, ids): return self.embedding(ids.to("cpu")).to(self.output_device)


def encode(tok, rec, max_len):
    """turns 레코드(messages 의 마지막이 학습할 assistant 턴) -> (ids, labels).
    추론 때 llama-server 가 보는 프롬프트(앞선 메시지 + 생성 프롬프트)와 똑같이 prefix 를 만들고, 그 뒤의 마지막 assistant 턴 토큰에만 손실을 준다.
    (대화 전체를 한 번에 렌더링하면 템플릿이 앞선 assistant 턴의 think 블록을 다르게 처리해서 prefix 가 어긋난다 -> 턴 단위 레코드를 쓴다.)"""
    msgs = rec["messages"]
    prefix = tok.apply_chat_template(msgs[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    full = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False, enable_thinking=False)
    pre = tok(prefix, add_special_tokens=False)["input_ids"]
    ids = tok(full, add_special_tokens=False, return_tensors="pt").input_ids
    if ids[0, : len(pre)].tolist() != pre: raise ValueError("chat template prefix mismatch")
    if ids.shape[1] > max_len: return None
    labels = ids.clone(); labels[:, : len(pre)] = -100
    return ids.to("cuda"), labels.to("cuda"), ids.shape[1]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--data", default=str(H / "sft" / "agent_sft.jsonl"))
    p.add_argument("--epochs", type=int, default=2); p.add_argument("--lr", type=float, default=1e-4)
    p.add_argument("--rank", type=int, default=16); p.add_argument("--accum", type=int, default=4)
    p.add_argument("--max-len", type=int, default=8192); p.add_argument("--limit", type=int, default=0)
    a = p.parse_args()
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = H / "runs" / f"agent-lora-{stamp}"; out.mkdir(parents=True)
    torch.manual_seed(42); rnd = random.Random(42)
    data = pathlib.Path(a.data)
    log = {"status": "running", "train_sha256": hashlib.sha256(data.read_bytes()).hexdigest(), "epochs": a.epochs, "lr": a.lr, "rank": a.rank, "accum": a.accum, "max_len": a.max_len, "steps": 0}
    t0 = time.perf_counter()
    def write(): (out / "progress.json").write_text(json.dumps(log, indent=1), encoding="utf8")
    write()
    try:
        recs = [json.loads(l) for l in data.read_text(encoding="utf8").splitlines() if l.strip()]
        if a.limit: recs = recs[: a.limit]
        log["records"] = len(recs); write()
        tok = AutoTokenizer.from_pretrained(BASE, local_files_only=True)
        quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16, bnb_4bit_use_double_quant=True)
        model = Qwen3_5ForConditionalGeneration.from_pretrained(BASE, local_files_only=True, quantization_config=quant, device_map={"": 0}, dtype=torch.bfloat16)
        model.config.use_cache = False
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
        model = get_peft_model(model, LoraConfig(r=a.rank, lora_alpha=2 * a.rank, lora_dropout=0.0, target_modules=TARGETS, task_type="CAUSAL_LM"))
        trainable = [x for x in model.parameters() if x.requires_grad]
        core = model.get_base_model(); emb = core.model.language_model.embed_tokens
        core.model.language_model.embed_tokens = CpuEmbedding(emb, emb.weight.device)
        optim = torch.optim.AdamW(trainable, lr=a.lr); model.train()

        def answer_loss(ids, labels):
            hidden = core.model(input_ids=ids, use_cache=False).last_hidden_state
            target = labels[:, 1:]; mask = target.ne(-100)
            return F.cross_entropy(core.lm_head(hidden[:, :-1, :][mask]).float(), target[mask], reduction="mean")

        done = 0; running = []; skipped = 0
        for epoch in range(1, a.epochs + 1):
            order = list(range(len(recs))); rnd.shuffle(order)
            for idx in order:
                enc = encode(tok, recs[idx], a.max_len)
                if enc is None: skipped += 1; log["skipped_too_long"] = skipped; continue
                ids, labels, n = enc
                loss = answer_loss(ids, labels)
                if not torch.isfinite(loss): raise ValueError("nonfinite loss")
                (loss / a.accum).backward(); done += 1; running.append(float(loss.detach().cpu()))
                if done % a.accum == 0:
                    torch.nn.utils.clip_grad_norm_(trainable, 1.0); optim.step(); optim.zero_grad(set_to_none=True)
                log.update(steps=done, epoch=epoch, last_loss=running[-1], mean_loss_last_20=sum(running[-20:]) / len(running[-20:]))
                if done % 5 == 0: write()
                print(f"epoch {epoch} {done} len {n} loss {running[-1]:.4f}", flush=True)
            model.save_pretrained(out / f"adapter_e{epoch}"); log[f"saved_epoch_{epoch}"] = True; write()
        log["status"] = "completed"
    except Exception as e:
        log["status"] = "failed"; log["error"] = repr(e); raise
    finally:
        log["wall_seconds"] = round(time.perf_counter() - t0, 1)
        log["peak_cuda_allocated_bytes"] = torch.cuda.max_memory_allocated() if torch.cuda.is_available() else None
        write(); print("run:", out, flush=True)


if __name__ == "__main__":
    main()

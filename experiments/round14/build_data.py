"""Build original, tested multi-file repair examples without including holdouts."""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
TRAIN = ROOT / 'unity_train14/Assets'
OUT = ROOT / 'training/round14_train.jsonl'
cases = [
    ('shop', ['CraftWallet.cs','CraftShop.cs'], 'Purchase must reject a missing wallet, nonpositive or unaffordable cost, and spend exactly once on success.', {
        'CraftWallet.cs':'public class CraftWallet { public int Credits { get; private set; } public CraftWallet(int initial) { Credits = initial; } public bool TrySpend(int cost) { Credits -= cost; return true; } }',
        'CraftShop.cs':'public static class CraftShop { public static bool Purchase(CraftWallet wallet, int cost) { return wallet.Spend(cost); } }'}),
    ('pickup', ['SupplyBank.cs','SupplyPickup.cs'], 'Collect must reject null bank and nonpositive amount without consuming the pickup; a valid pickup adds once only.', {
        'SupplyBank.cs':'public class SupplyBank { public int Amount { get; private set; } public void Add(int amount) { Amount += amount; } }',
        'SupplyPickup.cs':'public class SupplyPickup { private bool collected; public bool Collect(SupplyBank bank, int amount) { collected = true; bank.Add(amount); return true; } }'}),
    ('warp', ['AnchorData.cs','WarpAction.cs'], 'Warp must reject a missing player or anchor and otherwise copy the anchor world position to player.', {
        'AnchorData.cs':'using UnityEngine; public class AnchorData : MonoBehaviour { }',
        'WarpAction.cs':'using UnityEngine; public static class WarpAction { public static bool Warp(Transform player, AnchorData anchor) { player.position = anchor.position; return true; } }'}),
    ('cooldown', ['CooldownState.cs','ActionTool.cs'], 'Cooldown starts ready at time zero, rejects calls before its nonnegative duration, and accepts calls at the exact boundary; ActionTool rejects null.', {
        'CooldownState.cs':'public class CooldownState { private float duration; private float readyAt; public CooldownState(float seconds) { duration = seconds; } public bool TryUse(float now) { if (now <= readyAt) return false; readyAt = now + duration; return true; } }',
        'ActionTool.cs':'public static class ActionTool { public static bool Activate(CooldownState cooldown, float now) { return cooldown.CanUse(now); } }'}),
    ('damage', ['DamagePool.cs','DamageRelay.cs'], 'Hit rejects missing target and nonpositive amount; a valid hit subtracts and clamps Remaining at zero.', {
        'DamagePool.cs':'public class DamagePool { public int Remaining { get; private set; } public DamagePool(int amount) { Remaining = amount; } public void Apply(int amount) { Remaining -= amount; } }',
        'DamageRelay.cs':'public static class DamageRelay { public static bool Hit(DamagePool target, int amount) { target.Damage(amount); return true; } }'}),
]
rows = []
for case, names, requirement, broken in cases:
    prompt = ('Fix the Unity C# project. Preserve the public class names, constructors and method signatures. '
              'Return only one valid JSON object mapping each listed filename to the complete corrected file contents. '
              'Do not use Markdown. Requirements: ' + requirement + '\nFiles:\n' + json.dumps(broken, ensure_ascii=False))
    answers = {name:(TRAIN / name).read_text(encoding='utf-8') for name in names}
    rows.append({'messages':[{'role':'user','content':prompt},{'role':'assistant','content':json.dumps(answers, ensure_ascii=False)}], 'case':case, 'source':'original project examples authored for this experiment', 'validation':'unity_train14_check.log'})
OUT.write_text(''.join(json.dumps(row, ensure_ascii=False)+'\n' for row in rows), encoding='utf-8')
print('Training examples:', len(rows), 'output:', OUT)

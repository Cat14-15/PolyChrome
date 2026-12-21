"""Write independent multi-file repair prompts; reference solutions remain private."""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
cases = [
    ('event', ['EventEmitter.cs','EventObserver.cs'], 'EventEmitter.Fire raises its Fired event. EventObserver.Connect subscribes exactly once to the supplied emitter, switches away from an old emitter, and treats null as disconnect. Disconnect is safe repeatedly. Count increases once per event only while connected.', {
        'EventEmitter.cs':'using System; public class EventEmitter { public event Action Fired; public void Fire() { } }',
        'EventObserver.cs':'public class EventObserver { public int Count { get; private set; } public void Connect(EventEmitter source) { source.OnFired += Count++; } public void Disconnect() { } }'}),
    ('door', ['AccessKey.cs','LockedDoor.cs'], 'TryOpen rejects null or already-used keys without opening the door, consumes a valid key once and opens the door, and rejects attempts when already open.', {
        'AccessKey.cs':'public class AccessKey { public bool Available { get; private set; } public AccessKey(bool available) { Available = available; } public bool Consume() { return Available; } }',
        'LockedDoor.cs':'public class LockedDoor { public bool IsOpen { get; private set; } public bool TryOpen(AccessKey key) { if (key.HasKey) { IsOpen = true; return true; } return false; } }'}),
    ('move', ['MoveSettings.cs','MoveDriver.cs'], 'MoveSettings clamps negative Speed to zero. Step ignores missing Settings and nonpositive delta; otherwise it moves in normalized world direction at Speed units per second.', {
        'MoveSettings.cs':'public class MoveSettings { public float Speed { get; private set; } public MoveSettings(float speed) { Speed = speed; } }',
        'MoveDriver.cs':'using UnityEngine; public class MoveDriver : MonoBehaviour { public MoveSettings Settings; public void Step(Vector3 direction, float delta) { transform.position += direction * Settings.speed; } }'}),
]
level_source = (ROOT/'experiments/round14/reference/LevelTable.cs').read_text(encoding='utf-8')
old_line = 'int idx = Mathf.Clamp(level, 1, Count) - 1;'
if old_line not in level_source: raise ValueError('Expected original source line not found')
cases.append(('level', ['LevelTable.cs','LevelProbe.cs'], 'LevelProbe.RowCount returns the row count for the requested 1-based level; out-of-range levels are clamped. Preserve all level data and all existing public behavior, including AccelPerHit and IsFinal.', {
    'LevelTable.cs':level_source.replace(old_line, 'int idx = level;'),
    'LevelProbe.cs':'namespace MorBreaker { public static class LevelProbe { public static int RowCount(int level) { return LevelTable.Get(level).RowCount; } } }'}))
out = ROOT / 'experiments/round14/holdout.jsonl'
rows = []
for case, names, requirement, broken in cases:
    prompt = ('Fix the Unity C# project. Preserve the public class names, constructors and method signatures. '
              'Return only one valid JSON object mapping each listed filename to the complete corrected file contents. '
              'Do not use Markdown. Requirements: ' + requirement + '\nFiles:\n' + json.dumps(broken, ensure_ascii=False))
    rows.append({'id':case, 'files':names, 'prompt':prompt, 'source': ('MorBreaker MIT, commit a61bc6354c78fb396dc44ee69a1c419484103504; LevelTable modified to introduce a fault' if case == 'level' else 'original synthetic task authored for this experiment')})
out.write_text(''.join(json.dumps(row, ensure_ascii=False)+'\n' for row in rows), encoding='utf-8')
print('Holdout tasks (3 synthetic, 1 adapted from a real project):', len(rows))

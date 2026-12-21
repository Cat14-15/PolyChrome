"""Small paired test of explicit Unity reference context (not model training)."""
import argparse
import evaluate_baseline as runner

parser = argparse.ArgumentParser()
parser.add_argument('--model', choices=['q3', 'iq2'], required=True)
parser.add_argument('--reference', action='store_true')
args = parser.parse_args()

if args.model == 'q3':
    runner.MODEL = runner.ROOT / 'models/Qwen3.5-9B-Q3_K_M.gguf'
    runner.MODEL_SHA256 = '8fed90306e4f019e2bf35f3766470b7bc59ea1a9dae00f5ceb20b43cb5514393'
else:
    runner.MODEL = runner.ROOT / 'models/Qwen3.5-9B-UD-IQ2_M.gguf'
    runner.MODEL_SHA256 = 'a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7'

cases = {
    'checkpoint': 'Write one complete Unity C# MonoBehaviour named OnceCheckpoint. It exposes public int Count with a private setter, initially zero. When a 3D trigger is entered by a collider tagged Player, increase Count only on the first such entry; ignore other colliders and all later entries. Return complete code only.',
    'battery': 'Write one complete plain C# class named EnergyBank. Its constructor takes an int initial value and clamps it to at least zero. Expose public read-only int Charge. public void Recharge(int amount) ignores nonpositive values, otherwise adds amount. public bool Spend(int amount) rejects nonpositive or unaffordable values without changing Charge; otherwise subtracts exactly amount and returns true. Return complete code only.',
    'heading': 'Write one complete Unity C# MonoBehaviour named FaceBeacon. In Update, turn this object only around world Y toward a serialized Transform target at a serialized nonnegative degreesPerSecond rate, using Time.deltaTime and without overshooting. Ignore missing target or zero horizontal direction. Return complete code only.',
}

reference = ('Unity 6 API reference notes: The 3D trigger callback is OnTriggerEnter(Collider other); '
             'OnTriggerEnter3D is not the 3D callback. Mathf.MoveTowardsAngle(current, target, maxDelta) '
             'handles wraparound in degrees; maxDelta must not be negative. '
             'For IEnumerator coroutine methods include System.Collections. '
             'Preserve the requested public API and verify all branches, edge cases, and namespaces.\n\n')
runner.CASES = {(args.model + ('_reference_' if args.reference else '_plain_') + key): (reference + value if args.reference else value) for key, value in cases.items()}
if __name__ == '__main__': runner.main()

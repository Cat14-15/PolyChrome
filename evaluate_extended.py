"""Additional held-out Unity baseline cases; uses the original baseline runner."""
import evaluate_baseline as runner

runner.CASES = {
    'health': 'Write a complete Unity C# MonoBehaviour named Health with serialized private int maxHealth = 100, public read-only Current, and public void Damage(int amount). Initialize Current to maxHealth in Awake. Ignore zero or negative damage, clamp Current to zero, and log "dead" exactly once when health first reaches zero. Return code only.',
    'trigger_once': 'Write a complete Unity C# MonoBehaviour named Pickup. On a 3D trigger entering, if the other collider has tag Player, log "collected" exactly once and disable this gameObject. Ignore other tags. Return code only.',
    'null_fix': 'Fix this Unity C# script so it does not throw if target is missing and moves the assigned target by speed units per second along world X using Time.deltaTime. Return a complete script only: using UnityEngine; public class MoveTarget : MonoBehaviour { public Transform target; public float speed = 3f; void Update() { target.position += Vector3.right * speed; } }',
    'coroutine': 'Write a complete Unity C# MonoBehaviour named DelayedAction. OnEnable starts one coroutine that waits 2 seconds of scaled game time and logs "done". OnDisable stops the pending coroutine, and repeated enable/disable cycles must not accumulate coroutines or log after disable. Return code only.',
    'list_removal': 'Write a complete Unity C# MonoBehaviour named EnemyRegistry with a private List<GameObject>. Expose public void Add(GameObject enemy), ignoring null and duplicates, and public void RemoveDestroyed() that removes all destroyed or null objects without throwing or skipping adjacent entries. Return code only.',
    'angle': 'Write a complete Unity C# MonoBehaviour named FaceTarget with a serialized Transform target and float degreesPerSecond = 90f. In Update, if target exists and horizontal direction to it is nonzero, rotate this object towards it only around world Y, at no more than degreesPerSecond using Time.deltaTime. Handle coincident positions. Return code only.',
    'inventory': 'Write a complete Unity C# class named Inventory (not MonoBehaviour), storing counts by string item ID. Public void Add(string id, int count) ignores null or empty IDs and nonpositive counts. Public bool TryRemove(string id, int count) returns false and changes nothing for invalid arguments or insufficient stock; otherwise subtracts exactly count and returns true. Public int Count(string id) returns zero for invalid or absent IDs. Return code only.',
    'scene_guard': 'Write a complete Unity C# MonoBehaviour named SceneLoader with public void LoadIfAvailable(string sceneName). If sceneName is null or empty, or Application.CanStreamedLevelBeLoaded(sceneName) is false, log a warning and do not load. Otherwise use UnityEngine.SceneManagement.SceneManager.LoadScene(sceneName). Return code only.',
}

if __name__ == '__main__':
    runner.main()

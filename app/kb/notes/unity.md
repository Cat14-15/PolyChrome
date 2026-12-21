# Unity 핵심 정리 (직접 작성, Unity 6 기준)

## 이벤트 함수 실행 순서
Awake -> OnEnable -> Start(첫 Update 직전) -> FixedUpdate(물리, 고정 간격) -> Update(매 프레임) -> LateUpdate(Update 이후, 카메라 따라가기) -> OnDisable -> OnDestroy.
Awake 는 오브젝트가 꺼져 있어도 씬 로드 때 불리고, Start 는 켜진 뒤 처음 한 번 불린다. 자기 컴포넌트는 Awake 에서 잡고, 남의 오브젝트를 쓰는 일은 Start 에서 하는 것이 안전하다.

## 코루틴
IEnumerator 를 반환하고 StartCoroutine 으로 시작한다. yield return null 은 다음 프레임, WaitForSeconds(2f) 는 시간, WaitForFixedUpdate, WaitUntil(() => 조건). StopCoroutine 또는 StopAllCoroutines 로 멈춘다. 오브젝트가 비활성화되면 코루틴도 멈춘다. Time.timeScale 이 0 이면 WaitForSeconds 는 흐르지 않는다(WaitForSecondsRealtime 사용).
Unity 6 에는 Awaitable 이 있어 async 메서드에서 await Awaitable.NextFrameAsync() 같은 식으로도 쓴다.

## 인스펙터와 직렬화
public 필드 또는 [SerializeField] private 필드가 인스펙터에 보인다. 직렬화 가능한 것: 기본형, string, enum, 구조체/클래스([System.Serializable]), UnityEngine.Object 참조, 이것들의 배열·List. Dictionary 는 직렬화되지 않는다. [Header], [Range(0,10)], [Tooltip], [RequireComponent(typeof(Rigidbody))] 로 편하게 만든다.

## 물리
Rigidbody 는 FixedUpdate 에서 다룬다. Unity 6 에서 Rigidbody.velocity 는 linearVelocity 로, drag 는 linearDamping 으로 바뀌었다(angularDrag -> angularDamping). 힘: AddForce(방향, ForceMode.Impulse/Force/VelocityChange). 콜라이더는 OnCollisionEnter(Collision), 트리거(Is Trigger 체크)는 OnTriggerEnter(Collider). 둘 중 하나는 Rigidbody 가 있어야 이벤트가 온다. 2D 는 Rigidbody2D, Collider2D, OnCollisionEnter2D, OnTriggerEnter2D 로 이름이 따로 있다.
땅 확인: Physics.Raycast(transform.position, Vector3.down, 1.1f) 또는 Physics.CheckSphere.

## 입력
새 Input System 패키지: Keyboard.current.spaceKey.wasPressedThisFrame, Mouse.current.leftButton.isPressed, 또는 InputAction/PlayerInput. 옛 방식 Input.GetKeyDown(KeyCode.Space) 은 Active Input Handling 이 Old 또는 Both 일 때만 된다. 설정은 Project Settings > Player > Active Input Handling.

## 흔한 오류
- NullReferenceException: 인스펙터에서 연결을 안 했거나 GetComponent 결과가 null. 오류 줄 번호의 변수를 먼저 확인.
- MissingReferenceException: Destroy 된 오브젝트를 계속 씀. 사용 전 if (obj != null) 확인(Unity 의 == 연산은 파괴된 것도 null 로 취급).
- 코루틴이 안 돈다: 비활성 오브젝트에서 StartCoroutine 하면 오류.
- Update 안 GetComponent/Find 는 느리다. Awake/Start 에서 캐시한다.
- 이동량은 Time.deltaTime 을 곱한다.
- 씬 이동: SceneManager.LoadScene("이름") 은 Build Profiles(Build Settings)의 Scenes In Build 에 있어야 한다.
- 프리팹은 Instantiate(prefab, position, rotation) 로 생성한다.

## ScriptableObject
데이터 덩어리를 에셋으로 저장한다. [CreateAssetMenu(menuName="Data/Item")] public class Item : ScriptableObject { public string label; } 로 만들고 Create 메뉴에서 에셋을 만든다. 씬과 상관없이 공유되는 설정값에 좋다.

## 성능 기본
GC 를 줄이려면 매 프레임 new 와 문자열 합치기를 피한다. 자주 만들고 없애는 것은 오브젝트 풀(UnityEngine.Pool.ObjectPool<T>). Profiler(Window > Analysis > Profiler)로 먼저 재고 고친다.

'use strict';
// 12-07 한영 용어집: 한국어 질문 -> 영어 API 검색어. 시험지(eval/questions.json)에 맞추지 않고 Unity·C# 일반 용어로 넓게 적었다.
// 키는 질문에 '포함'되면 맞는다(긴 키부터). 값은 공백으로 나눈 영어 낱말(클래스·멤버 이름 위주).
const G = {
  // ---- Unity 물리 ----
  '리지드바디': 'Rigidbody', '강체': 'Rigidbody', '물리': 'Physics Rigidbody', '중력': 'gravity useGravity', '질량': 'mass',
  '힘을': 'AddForce force', '힘 ': 'AddForce force', '밀어': 'AddForce', '토크': 'AddTorque torque', '점프': 'AddForce jump velocity',
  '속도': 'velocity linearVelocity speed', '가속': 'acceleration AddForce', '마찰': 'friction PhysicsMaterial', '튕기': 'bounciness PhysicsMaterial',
  '충돌': 'collision OnCollisionEnter Collider', '부딪': 'collision OnCollisionEnter Collider', '닿았': 'OnTriggerEnter OnCollisionEnter Collider', '트리거': 'trigger OnTriggerEnter isTrigger',
  '콜라이더': 'Collider', '충돌체': 'Collider', '레이캐스트': 'Raycast RaycastHit', '광선': 'Raycast Ray', '레이 ': 'Ray Raycast', '쏴서': 'Raycast',
  '겹치': 'Overlap OverlapSphere OverlapCircle', '주변': 'OverlapSphere OverlapCircle', '반경': 'radius OverlapSphere', '범위 안': 'OverlapSphere OverlapCircle',
  '키네마틱': 'isKinematic', '물리 재질': 'PhysicsMaterial', '관절': 'Joint HingeJoint', '스프링': 'SpringJoint spring',
  '2d': 'Physics2D Rigidbody2D Collider2D', '2D': 'Physics2D Rigidbody2D Collider2D', '3d': 'Physics', '3D': 'Physics',
  // ---- Transform·수학 ----
  '이동': 'Translate position MovePosition move', '움직': 'Translate position move', '옮기': 'Translate position', '앞으로': 'forward Translate',
  '회전': 'Rotate rotation Quaternion', '돌리': 'Rotate rotation', '바라보': 'LookAt LookRotation', '쳐다': 'LookAt',
  '위치': 'position', '좌표': 'position', '로컬': 'localPosition local', '월드': 'world', '크기': 'localScale scale size', '스케일': 'localScale scale',
  '부모': 'parent SetParent', '자식': 'child GetChild childCount', '방향': 'direction forward normalized',
  '거리': 'Distance magnitude', '길이': 'magnitude length', '정규화': 'Normalize normalized', '내적': 'Dot', '외적': 'Cross',
  '보간': 'Lerp Slerp', '부드럽게': 'Lerp SmoothDamp Slerp', '서서히': 'Lerp MoveTowards SmoothDamp', '선형': 'Lerp linear',
  '오일러': 'Euler eulerAngles', '각도': 'Angle eulerAngles angle', '쿼터니언': 'Quaternion', '사원수': 'Quaternion',
  '벡터': 'Vector3 Vector2', '제한': 'Clamp', '사이로': 'Clamp', '최소': 'Min min', '최대': 'Max max', '절댓값': 'Abs', '반올림': 'Round RoundToInt',
  '올림': 'Ceil CeilToInt', '내림': 'Floor FloorToInt', '제곱근': 'Sqrt', '거듭제곱': 'Pow', '사인': 'Sin', '코사인': 'Cos', '라디안': 'Deg2Rad Rad2Deg',
  '무작위': 'Random Range', '랜덤': 'Random Range', '난수': 'Random Range Next',
  // ---- 오브젝트·컴포넌트 ----
  '게임 오브젝트': 'GameObject', '게임오브젝트': 'GameObject', '오브젝트': 'GameObject Object', '컴포넌트': 'Component GetComponent AddComponent',
  '가져오기': 'Get GetComponent', '붙이': 'AddComponent', '추가': 'Add AddComponent',
  '찾기': 'Find', '찾아': 'Find', '이름으로': 'Find name', '태그': 'tag CompareTag FindWithTag', '레이어': 'layer LayerMask',
  '레이어 마스크': 'LayerMask GetMask', '레이어마스크': 'LayerMask GetMask',
  '활성화': 'SetActive activeSelf enabled', '비활성': 'SetActive enabled', '켜기': 'SetActive enabled', '끄기': 'SetActive enabled', '숨기': 'SetActive enabled visible',
  '생성': 'Instantiate', '복제': 'Instantiate', '소환': 'Instantiate', '스폰': 'Instantiate spawn', '프리팹': 'Instantiate prefab',
  '파괴': 'Destroy', '삭제': 'Destroy Remove Delete', '제거': 'Destroy Remove', '없애': 'Destroy',
  '사라지지': 'DontDestroyOnLoad', '유지': 'DontDestroyOnLoad', '싱글톤': 'DontDestroyOnLoad instance',
  // ---- 시간·코루틴·이벤트 함수 ----
  '코루틴': 'Coroutine StartCoroutine IEnumerator', '기다리': 'WaitForSeconds wait Delay', '기다렸다': 'WaitForSeconds wait Delay', '대기': 'WaitForSeconds wait',
  '몇 초': 'WaitForSeconds seconds Invoke', '초 후': 'Invoke WaitForSeconds', '나중에': 'Invoke WaitForSeconds', '반복': 'InvokeRepeating repeat',
  '프레임': 'deltaTime frameCount Update', '걸린 시간': 'deltaTime', '경과': 'time deltaTime', '시간': 'Time time deltaTime',
  '일시정지': 'timeScale pause', '멈추': 'timeScale Stop', '느리게': 'timeScale', '슬로우': 'timeScale',
  '시작할 때': 'Start Awake', '처음에': 'Start Awake', '매 프레임': 'Update', '물리 업데이트': 'FixedUpdate', '고정 업데이트': 'FixedUpdate',
  // ---- 입력 ----
  '키보드': 'Input GetKey KeyCode', '키를': 'Input GetKey GetKeyDown KeyCode', '눌렀': 'GetKeyDown GetButtonDown GetMouseButtonDown', '누르': 'GetKey GetKeyDown',
  '스페이스': 'Space KeyCode GetKeyDown', '마우스': 'mouse mousePosition GetMouseButton', '클릭': 'GetMouseButtonDown click', '터치': 'touch Touch touchCount',
  '조이스틱': 'GetAxis joystick', '축': 'GetAxis axis', '방향키': 'GetAxis Horizontal Vertical', '커서': 'Cursor lockState visible', '잠그': 'lockState Locked',
  // ---- 카메라·화면·렌더 ----
  '카메라': 'Camera main', '화면': 'Screen', '화면 좌표': 'ScreenToWorldPoint WorldToScreenPoint', '월드 좌표': 'ScreenToWorldPoint world',
  '너비': 'width', '높이': 'height', '해상도': 'resolution Screen', '전체화면': 'fullScreen',
  '스프라이트': 'Sprite SpriteRenderer', '뒤집': 'flipX flipY', '좌우': 'flipX', '색': 'color Color', '색깔': 'color Color', '투명': 'alpha color',
  '머티리얼': 'material Material', '재질': 'material', '셰이더': 'Shader shader', '텍스처': 'Texture texture', '조명': 'Light', '빛': 'Light intensity',
  '선 그리': 'LineRenderer SetPosition DrawLine', '선을': 'LineRenderer DrawLine', '기즈모': 'Gizmos OnDrawGizmos', '씬 뷰': 'Gizmos OnDrawGizmos', '디버그 선': 'DrawLine DrawRay',
  '파티클': 'ParticleSystem Play', '이펙트': 'ParticleSystem', '트레일': 'TrailRenderer',
  // ---- 소리·애니메이션 ----
  '소리': 'AudioSource Play PlayOneShot audio', '효과음': 'PlayOneShot AudioSource AudioClip', '사운드': 'AudioSource audio', '음악': 'AudioSource music', '볼륨': 'volume',
  '애니메이션': 'Animator Animation', '애니메이터': 'Animator', '트리거 설정': 'SetTrigger', '파라미터': 'SetFloat SetBool SetInteger parameter',
  // ---- 씬·저장·리소스 ----
  '씬': 'SceneManager LoadScene scene', '장면': 'SceneManager LoadScene', '불러오': 'Load LoadScene', '로드': 'Load LoadScene',
  '저장': 'Save PlayerPrefs SetInt', '점수': 'score PlayerPrefs', '설정값': 'PlayerPrefs', '리소스': 'Resources Load', '에셋': 'asset Resources Load',
  'json': 'JsonUtility ToJson FromJson JsonSerializer', 'JSON': 'JsonUtility ToJson FromJson JsonSerializer', '직렬화': 'Serialize ToJson',
  '게임 종료': 'Application Quit', '종료': 'Quit Exit', '프레임레이트': 'targetFrameRate', '플랫폼': 'platform Application',
  '길찾기': 'NavMeshAgent SetDestination NavMesh', '내비': 'NavMeshAgent NavMesh', '목적지': 'SetDestination destination',
  '캐릭터 컨트롤러': 'CharacterController Move', '캐릭터컨트롤러': 'CharacterController Move', '땅에': 'isGrounded ground', '바닥': 'isGrounded ground',
  '로그': 'Debug Log', '콘솔': 'Debug Log', '출력': 'Log Print Write', '경고': 'LogWarning', '오류 출력': 'LogError',
  'ui': 'UI', 'UI': 'UI', '버튼': 'Button onClick', '텍스트': 'Text text', '슬라이더': 'Slider value',
  // ---- C#·.NET ----
  '딕셔너리': 'Dictionary', '사전': 'Dictionary', '키로': 'key TryGetValue ContainsKey', '값을': 'value', '키가 있는지': 'ContainsKey',
  '리스트': 'List', '목록': 'List', '배열': 'Array', '정렬': 'Sort OrderBy', '뒤집기': 'Reverse', '섞': 'Shuffle Random',
  '큐': 'Queue Enqueue Dequeue', '스택': 'Stack Push Pop', '집합': 'HashSet', '중복': 'Distinct HashSet', '해시셋': 'HashSet',
  '문자열': 'String string', '나누': 'Split', '자르': 'Substring Split', '합치': 'Join Concat', '이어 붙': 'Append Concat StringBuilder', '붙이기': 'Append',
  '바꾸기': 'Replace Convert', '비었': 'IsNullOrEmpty IsNullOrWhiteSpace', '비어 있': 'IsNullOrEmpty', '공백': 'Trim IsNullOrWhiteSpace', '대문자': 'ToUpper', '소문자': 'ToLower',
  '포맷': 'Format', '형식': 'Format', '포함': 'Contains', '시작하는지': 'StartsWith', '끝나는지': 'EndsWith', '인덱스': 'IndexOf index',
  '정수로': 'Int32 Parse TryParse', '숫자로': 'Parse TryParse Int32', '실수로': 'Single Parse float', '변환': 'Convert Parse',
  '링크': 'Linq Enumerable', 'linq': 'Linq Enumerable', 'LINQ': 'Linq Enumerable', '조건에 맞는': 'Where FindAll', '고르기': 'Where Select', '첫 번째': 'First FirstOrDefault',
  '기본값': 'Default FirstOrDefault', '개수': 'Count Length', '합계': 'Sum', '평균': 'Average', '모두 만족': 'All', '하나라도': 'Any',
  '비동기': 'async Task await', '병렬': 'Parallel WhenAll', '취소': 'Cancel CancellationToken CancellationTokenSource', '스레드': 'Thread', '잠금': 'lock Monitor',
  '파일': 'File', '읽기': 'Read ReadAllText', '읽': 'Read ReadAllText', '쓰기': 'Write WriteAllText', '파일이 있는지': 'File Exists', '폴더': 'Directory', '디렉터리': 'Directory',
  '경로': 'Path Combine', '확장자': 'GetExtension', '스트림': 'Stream StreamReader',
  '정규식': 'Regex', '패턴': 'Regex Match', '날짜': 'DateTime', '현재 시간': 'DateTime Now', '시간 간격': 'TimeSpan', '초를': 'FromSeconds TimeSpan',
  '실행 시간': 'Stopwatch Elapsed', '측정': 'Stopwatch', '고유': 'Guid NewGuid', '아이디': 'Guid id', '열거형': 'Enum', '이넘': 'Enum',
  '예외': 'Exception throw', '널': 'null Nullable', '해제': 'Dispose IDisposable', '이벤트': 'event Action EventHandler', '델리게이트': 'delegate Action Func',
  '인터페이스': 'interface', '상속': 'inheritance abstract override', '제네릭': 'generic', '확장 메서드': 'extension this', '속성': 'property',
  'int': 'Int32', 'float': 'Single', 'bool': 'Boolean', 'long': 'Int64', 'double': 'Double', 'string': 'String',
};

// 12-07 뒤에 더한 용어(Unreal·C++·웹·여러 언어). 같은 낱말이 앞에 있으면 덮어쓰지 않고 영어 검색어를 합친다.
const G2 = {
  // ---- 12-07 직접 쓴 정리 노트(Unreal·C++·웹)용 ----
  '언리얼': 'Unreal UPROPERTY UFUNCTION AActor', '블루프린트': 'Blueprint BlueprintCallable UFUNCTION', '액터': 'AActor Actor SpawnActor', '틱': 'Tick bCanEverTick',
  '델리게이트': 'delegate Broadcast AddDynamic', '타이머': 'SetTimer TimerManager', '향상된 입력': 'Enhanced Input', '리플렉션': 'UPROPERTY UFUNCTION GENERATED_BODY',
  '스마트 포인터': 'unique_ptr shared_ptr weak_ptr', '스마트포인터': 'unique_ptr shared_ptr weak_ptr', '소유권': 'unique_ptr move RAII', '이동 생성자': 'move RAII Rule', '댕글링': 'dangling',
  '플렉스': 'flexbox flex justify-content align-items', '그리드': 'grid grid-template-columns', '가운데 정렬': 'center flex justify-content align-items', '반응형': 'media query responsive',
  '약속': 'Promise async await', '비동기': 'async await Promise Task', '타입스크립트': 'TypeScript interface strict', '자바스크립트': 'JavaScript const let async', '박스 모델': 'box-sizing padding margin border',
  // ---- 12-07 공식 문서 팩(Python·Rust·Go·Kotlin·Swift·C/C++·Lua·SQL·웹)용 ----
  '파이썬': 'Python', '리스트 컴프리헨션': 'list comprehension', '리스트 내포': 'list comprehension', '딕셔너리': 'dict dictionary', '튜플': 'tuple', '데코레이터': 'decorator', '제너레이터': 'generator yield', '가상환경': 'venv virtual environment',
  '러스트': 'Rust', '소유권': 'ownership borrow move', '빌림': 'borrow reference', '수명': 'lifetime', '트레이트': 'trait impl', '러스트 열거형': 'enum Option Result match',
  '고루틴': 'goroutine channel', '채널': 'channel goroutine', '고 언어': 'Go', '인터페이스': 'interface',
  '코틀린': 'Kotlin', '코루틴': 'coroutine suspend launch async', '데이터 클래스': 'data class', '널 안전': 'null safety nullable',
  '스위프트': 'Swift', '옵셔널': 'optional unwrap', '프로토콜': 'protocol', '클로저': 'closure',
  '루아': 'Lua', '메타테이블': 'metatable __index', '테이블': 'table', 'sql': 'SELECT JOIN INDEX', '쿼리': 'SELECT query', '조인': 'JOIN', '인덱스': 'INDEX CREATE INDEX', '트랜잭션': 'transaction BEGIN COMMIT',
  '반복자': 'iterator', '템플릿': 'template', '람다': 'lambda', '네임스페이스': 'namespace', '표준 라이브러리': 'standard library std', '정렬': 'sort', '문자열': 'string',
  '모듈': 'module import export', '프로미스': 'Promise then catch', '이벤트': 'event addEventListener', '노드': 'Node.js', '파일 읽기': 'readFile read file', '요청': 'fetch request', '쿠키': 'cookie', '캐시': 'cache Cache-Control',
};
// ---- 12-08 일반 개발 용어(웹·Python·Rust·Go·Kotlin·Swift·SQL 문서용). 이미 있는 키는 뒤에 이어 붙인다 ----
const G3 = {
  '환경 변수': 'environment variable env', '환경변수': 'environment variable env', '명령줄': 'command line option flag', '옵션': 'option flag', '플래그': 'flag option',
  '지연 로딩': 'lazy import lazy loading', '지연 평가': 'lazy evaluation', '지연': 'lazy deferred', '이터레이터': 'iterator iter', '반복자': 'iterator', '제너레이터': 'generator yield',
  '타입 힌트': 'type hints annotation', '타입 추론': 'type inference', '널 안전': 'null safety nullable', '옵셔널': 'Optional optional', '패턴 매칭': 'pattern matching match',
  '이벤트 루프': 'event loop', '프로미스': 'Promise', '콜백': 'callback', '워커': 'worker thread', '동시성': 'concurrency concurrent', '병렬': 'parallel', '뮤텍스': 'mutex lock', '채널': 'channel',
  '메모리 누수': 'memory leak', '가비지 컬렉션': 'garbage collection GC', '스마트 포인터': 'smart pointer unique_ptr shared_ptr', '수명': 'lifetime', '빌림': 'borrow', '이동': 'move',
  '데코레이터': 'decorator', '컨텍스트 매니저': 'context manager with', '가상 환경': 'virtual environment venv', '패키지 관리': 'package manager', '의존성': 'dependency dependencies',
  '직렬화': 'serialize serialization JSON', '파싱': 'parse parser', '인코딩': 'encoding', '정규 표현식': 'regular expression regex', '쿼리': 'query', '트랜잭션': 'transaction', '인덱스': 'index', '조인': 'JOIN',
  '커밋': 'commit', '브랜치': 'branch', '병합': 'merge', '리베이스': 'rebase', '스태시': 'stash', '체리픽': 'cherry-pick', '되돌리': 'revert reset', '충돌 해결': 'merge conflict resolve', '원격 저장소': 'remote repository', '풀 리퀘스트': 'pull request', '태그 달': 'tag', '깃': 'git',
  '쿠키': 'cookie', '세션': 'session', '인증': 'authentication auth', '권한': 'permission', '캐시': 'cache', '스트림': 'stream', '파일 읽기': 'read file', '파일 쓰기': 'write file',
};
for (const [k, v] of Object.entries(G3)) G2[k] = G2[k] ? G2[k] + ' ' + v : v;
for (const [k, v] of Object.entries(G2)) G[k] = G[k] ? G[k] + ' ' + v : v;
module.exports = { GLOSSARY: G };

'use strict';
// 12-07 목소리(한국어 모델)가 영어를 잘 못 읽어서("3D" -> "삼디") 소리 내기 전에 한글 발음으로 바꾼다.
//   1) C#·C++·.NET 같은 기호 이름  2) 3D·2D·4K 처럼 작은 숫자 + 대문자 -> 영어 숫자("쓰리디")
//   3) Vector3 처럼 낱말 + 숫자 한 자리 -> "벡터 쓰리"  4) 자주 쓰는 개발 낱말 사전(CamelCase 는 쪼개서)
//   5) 대문자 약어(API·UI·FPS) -> 알파벳 이름. 사전에 없는 낱말은 그대로 둔다(억지로 바꾸면 더 이상해짐).
const LETTER = { A: '에이', B: '비', C: '씨', D: '디', E: '이', F: '에프', G: '지', H: '에이치', I: '아이', J: '제이', K: '케이', L: '엘', M: '엠', N: '엔', O: '오', P: '피', Q: '큐', R: '알', S: '에스', T: '티', U: '유', V: '브이', W: '더블유', X: '엑스', Y: '와이', Z: '지' };
const EN_NUM = ['제로', '원', '투', '쓰리', '포', '파이브', '식스', '세븐', '에잇', '나인', '텐'];
const SYMBOL = [[/C#/g, '씨샵'], [/C\+\+/g, '씨플플'], [/\.NET\b/gi, '닷넷'], [/\bF#/g, '에프샵']];
const WORDS = {
  unity: '유니티', unreal: '언리얼', engine: '엔진', editor: '에디터', script: '스크립트', scripts: '스크립트', scene: '씬', prefab: '프리팹', asset: '에셋', assets: '에셋',
  game: '게임', object: '오브젝트', component: '컴포넌트', transform: '트랜스폼', position: '포지션', rotation: '로테이션', scale: '스케일', vector: '벡터', quaternion: '쿼터니언', euler: '오일러',
  update: '업데이트', fixed: '픽스드', late: '레이트', start: '스타트', awake: '어웨이크', enable: '이네이블', enabled: '이네이블드', disable: '디세이블', destroy: '디스트로이', instantiate: '인스턴시에이트',
  on: '온', trigger: '트리거', enter: '엔터', exit: '엑시트', stay: '스테이', collision: '콜리전', collider: '콜라이더', rigidbody: '리지드바디', rigid: '리지드', body: '바디', kinematic: '키네마틱', physics: '피직스',
  mono: '모노', behaviour: '비헤이비어', behavior: '비헤이비어', debug: '디버그', log: '로그', console: '콘솔', error: '에러', warning: '워닝', exception: '익셉션', inspector: '인스펙터', hierarchy: '하이어라키',
  camera: '카메라', light: '라이트', input: '인풋', get: '겟', set: '셋', add: '애드', force: '포스', velocity: '벨로시티', time: '타임', delta: '델타', frame: '프레임', rate: '레이트',
  play: '플레이', player: '플레이어', controller: '컨트롤러', move: '무브', jump: '점프', animator: '애니메이터', animation: '애니메이션', audio: '오디오', source: '소스', sound: '사운드',
  mesh: '메시', renderer: '렌더러', material: '머티리얼', shader: '셰이더', texture: '텍스처', sprite: '스프라이트', canvas: '캔버스', button: '버튼', text: '텍스트', image: '이미지',
  list: '리스트', array: '어레이', string: '스트링', int: '인트', float: '플로트', bool: '불', true: '트루', false: '폴스', null: '널', void: '보이드', public: '퍼블릭', private: '프라이빗', class: '클래스', static: '스태틱', return: '리턴',
  coroutine: '코루틴', yield: '일드', raycast: '레이캐스트', ray: '레이', cast: '캐스트', hit: '히트', layer: '레이어', tag: '태그', mask: '마스크', find: '파인드', child: '차일드', parent: '페어런트', active: '액티브',
  mouse: '마우스', key: '키', down: '다운', up: '업', axis: '액시스', horizontal: '호리즌털', vertical: '버티컬', lerp: '러프', smooth: '스무스', damp: '댐프', angle: '앵글', distance: '디스턴스', normalize: '노멀라이즈', normalized: '노멀라이즈드', magnitude: '매그니튜드',
  enemy: '에너미', attack: '어택', health: '헬스', damage: '대미지', spawn: '스폰', spawner: '스포너', manager: '매니저', bullet: '불릿', weapon: '웨폰', item: '아이템', inventory: '인벤토리', level: '레벨', score: '스코어',
  project: '프로젝트', settings: '세팅', setting: '세팅', build: '빌드', package: '패키지', plugin: '플러그인', folder: '폴더', file: '파일', code: '코드', bug: '버그', test: '테스트', mode: '모드', model: '모델', token: '토큰', server: '서버',
  is: '이즈', has: '해즈', can: '캔', ok: '오케이', okay: '오케이', blender: '블렌더', python: '파이썬', java: '자바', javascript: '자바스크립트', typescript: '타입스크립트', json: '제이슨', web: '웹', github: '깃허브', windows: '윈도우',
  chroma: '크로마', luma: '루마', prism: '프리즘', cyan: '시안', amber: '앰버', crimson: '크림슨', quartz: '쿼츠', polychrome: '폴리크롬', celnua: '셀누아', blueprint: '블루프린트', actor: '액터', pawn: '폰', widget: '위젯', niagara: '나이아가라',
};
const spell = (w) => w.toUpperCase().split('').map((c) => LETTER[c] || c).join('');
function word(w) {
  const lw = w.toLowerCase();
  if (WORDS[lw]) return WORDS[lw];
  if (/^[A-Z]{2,5}$/.test(w)) return spell(w);                    // API, UI, FPS
  if (/^[A-Z]{2,5}s$/.test(w)) return spell(w.slice(0, -1)) + '스'; // APIs
  if (lw.endsWith('s') && WORDS[lw.slice(0, -1)]) return WORDS[lw.slice(0, -1)] + '스';
  // CamelCase·밑줄 이름: 조각이 모두 사전에 있을 때만 바꾼다
  const parts = w.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|_/).filter(Boolean);
  if (parts.length > 1) { const ko = parts.map((p) => word(p)); if (ko.every((k, i) => k !== parts[i])) return ko.join(' '); }
  return w;
}
function readEnglish(text) {
  let s = String(text);
  for (const [re, ko] of SYMBOL) s = s.replace(re, ko);
  s = s.replace(/\.(cs|js|ts|py|cpp|hpp|h|json|md|txt|png|jpg|fbx|uasset)(?![A-Za-z0-9])/gi, (_, e) => ' 닷 ' + spell(e)); // PlayerController.cs
  s = s.replace(/([A-Za-z])\.(?=[A-Za-z])/g, '$1 ');                                                                 // GameObject.Find
  s = s.replace(/(?<![A-Za-z0-9.])(10|[0-9])([A-Z])(?![A-Za-z0-9])/g, (_, n, l) => EN_NUM[Number(n)] + LETTER[l]);       // 3D, 2D, 4K
  s = s.replace(/(?<![A-Za-z0-9])(10|[0-9])d(?![A-Za-z0-9])/g, (_, n) => EN_NUM[Number(n)] + '디');                     // 3d
  s = s.replace(/\b([A-Za-z][A-Za-z_]*[A-Za-z])([0-9])\b/g, (_, w, n) => `${word(w)} ${EN_NUM[Number(n)]}`);           // Vector3
  s = s.replace(/[A-Za-z][A-Za-z_]*/g, (w) => word(w));
  return s;
}
module.exports = { readEnglish, WORDS };

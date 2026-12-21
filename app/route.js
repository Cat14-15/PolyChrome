'use strict';
// 12-07 헤드 고르기(Prism 일 때): 규칙만으로 정한다. 0.8B(Quartz) 분류기는 "만든 회사는?" 같은 일반 질문을 unity 로 잘못 나눠서 뺐다.
// 모든 헤드가 같은 35B 라 헤드는 말투·전문 안내만 바꾼다. 그래서 애매하면 범용(Amber, label 'chat')으로 보내는 쪽이 피해가 작다.
// 엔진 헤드(Cyan=Unity, Crimson=Unreal)로 가는 경우는 딱 셋: ① 질문에 그 엔진 낱말이 있다 ② 엔진 프로젝트 폴더에서 고치기·프로젝트 낱말이 있다 ③ (사용자가 직접 헤드를 고른 경우는 여기 오지 않음)

const UNREAL = /(unreal|언리얼|uproperty|ufunction|uclass|ustruct|uobject|apawn|acharacter|aactor|blueprint|블루프린트|\bue[45]\b|ue_log|niagara|나이아가라|\.uproject|\.uasset)/i;
const UNITY = /(unity|유니티|monobehaviour|gameobject|scriptableobject|serializefield|rigidbody|인스펙터|inspector|cinemachine|시네머신|\.unity\b|c#|csharp|시리얼라이즈)/i;
const WEB = /(html|css|react|javascript|typescript|웹|website|브라우저|문서|논문|요약|리서치|research)/i;
// 엔진 폴더 안에서만 의미 있는 낱말(폴더 없이는 일반 질문일 수 있다)
const PROJ_WORDS = /(버그|에러|오류|스크립트|코드|씬|scene|프리팹|prefab|컴포넌트|오브젝트|플레이어|적이|적을|적의|에너미|enemy|캐릭터|충돌|점프|이동|공격|애니메이션|게임|고쳐|수정|안 ?돼|안 ?먹|왜 이래|이 파일|프로젝트|(씬|씨에|장면|하이어라키|hierarchy)[^\n]{0,10}(올려|올리|배치|놓아|넣어|추가|띄워)|(그림|이미지|스프라이트)[^\n]{0,12}(씬|씨에|장면)[^\n]{0,6}(올려|올리|배치|놓아|넣어|추가|띄워))/i;

// 코루틴은 Kotlin·Python 등 다른 언어에도 있는 낱말이라, 다른 언어 이름이 같이 나오면 Unity 로 보지 않는다.
const WEAK_UNITY = /(코루틴|coroutine)/i;
const OTHER_LANG = /(kotlin|코틀린|python|파이썬|rust|러스트|golang|go 언어|swift|스위프트|lua|루아|javascript|typescript|java|자바 |dart|ruby|php)/i;
function engineHit(text) {
  const t = String(text || '');
  let u = UNITY.exec(t); const r = UNREAL.exec(t);
  if (!u && !OTHER_LANG.test(t)) u = WEAK_UNITY.exec(t);
  if (u && r) return u.index <= r.index ? 'unity' : 'unreal'; // 둘 다 나오면 먼저 말한 쪽
  return u ? 'unity' : r ? 'unreal' : null;
}

// 낱말만 보고 정한다(폴더 없이). 엔진 낱말이면 그 엔진, 웹·문서 낱말이면 web, 아니면 null.
function keywordRoute(text) {
  const t = String(text || '');
  const e = engineHit(t);
  if (e) return { label: e, seconds: 0, via: 'keyword' };
  if (WEB.test(t)) return { label: 'web', seconds: 0, via: 'keyword' };
  return null;
}

// folderRoute: { label:'unity'|'unreal' } 또는 null(엔진 프로젝트 폴더가 아님). isEdit: 고치기 요청으로 읽히는지.
// 항상 결과를 준다: { label: 'unity'|'unreal'|'web'|'chat', via, seconds:0 }. 'chat'·'web' 은 둘 다 Amber 가 받는다.
// 바로 앞 대화가 엔진 이야기였고 지금 말이 짧은 이어 말하기("그거 고쳐줘", "왜 안 돼?")면 같은 엔진으로 이어간다. 새 주제처럼 보이면 이어가지 않는다.
const FOLLOW = /(그거|이거|저거|그럼|그러면|아까|방금|이어서|계속|다시|그런데|근데|위 코드|위에|더 ?(쉽게|자세히|짧게)|안 ?돼|안 ?되|왜 ?(이래|안)|고쳐|바꿔|추가해|해줘$|해 ?줘\??$)/;
const isFollowUp = (t) => { const x = String(t || '').trim(); return x.length > 0 && x.length <= 50 && FOLLOW.test(x); };

function routeRule(text, folderRoute, isEdit, prevText) {
  const k = keywordRoute(text);
  if (k && (k.label === 'unity' || k.label === 'unreal')) return k;             // 질문에 엔진 낱말
  if (folderRoute && (isEdit || PROJ_WORDS.test(text))) return { ...folderRoute, via: 'folder' }; // 엔진 폴더 + 프로젝트 이야기
  if (k) return k;                                                               // 웹·문서 낱말
  const pe = prevText ? engineHit(prevText) : null;
  if (pe && isFollowUp(text)) return { label: pe, seconds: 0, via: 'follow' };    // 앞 대화를 이어가는 말
  return { label: 'chat', seconds: 0, via: 'rule' };                             // 나머지는 범용
}

// 12-12 그림·이미지를 새로 만들어 달라는 분명한 말(Magenta(id iris) 로 보낸다). 코드 만들기("캐릭터 만들어줘")와 헷갈리지 않게 '그려/그림/이미지/일러스트' 낱말이 있어야 한다.
const IMAGE_ASK = /(그려\s*(줘|주세요|봐|달라|줄래|줄\s*수)|그림\s*(을|좀)?\s*(그려|만들어|생성)|이미지\s*(를|좀)?\s*(만들어|생성해|그려)|일러스트\s*(를|좀)?\s*(만들어|그려)|(아이콘|로고|포스터)\s*(이미지|그림)?\s*(을|를|좀)?\s*(만들어|그려|생성)|(스프라이트|텍스처|sprite|texture)(?![^\n]*(스크립트|셰이더|쉐이더|코드|함수|렌더러|적용|script|shader|code|render))[^\n.?!]{0,14}?(만들어|그려|생성)|generate an? image|draw (me )?an? )/i;
// 올린 그림을 고쳐 달라는 말(스타일 바꾸기·다시 그리기). 코드·UI 수정 요청과 헷갈리지 않게 그림 쪽 낱말이 있어야 한다.
const IMG_EDIT_ASK = /(스타일|화풍|풍으로|풍의|느낌으로|만화|애니메이션\s*풍|수채화|유화|픽셀\s*아트|도트|일러스트|사진처럼|연필\s*(스케치|그림)|스케치)[^\n]{0,12}(바꿔|변환|바꾸|만들어|그려|해\s*줘|해줘)|(그림|사진|이미지)(에서|속|의)?[^\n]{0,30}(바꿔|바꾸|없애|지워|빼\s*줘|추가해|넣어|칠해|변경)|다시\s*그려|(이|이\s*그림|이\s*사진|이\s*이미지)[을를]?\s*[^\n]{0,10}(그림|이미지|사진)(으로|로)\s*(바꿔|변환)/;
// 첨부 그림이 있고 고치라는 동사가 있으면(화면·코드 낱말이 없을 때) 그림 편집으로 본다
const IMG_EDIT_LOOSE = /(추가|넣어|그려\s*넣|바꿔|바꾸|없애|지워|빼\s*줘|칠해|변경|분위기|시간대)/;
const IMG_EDIT_NOT = /(버튼|화면|UI|코드|함수|페이지|앱|메뉴|에러|오류|스크립트|컴포넌트|css|html|파일|폴더)/i;
module.exports = { IMG_EDIT_LOOSE, IMG_EDIT_NOT, IMAGE_ASK, IMG_EDIT_ASK, isFollowUp, keywordRoute, routeRule, engineHit, PROJ_WORDS, UNITY, UNREAL };

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { htmlToText, assertPublicUrl, privateAddress, formatResults } = require('./web');

test('private and local addresses are rejected', async () => {
  for (const u of ['http://localhost:18990/', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://192.168.0.1/x', 'http://172.20.1.1/', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://printer.local/', 'file:///C:/Windows/win.ini', 'ftp://example.com/', 'https://user:pw@example.com/']) {
    await assert.rejects(() => assertPublicUrl(u), undefined, u);
  }
  assert.ok(privateAddress('::ffff:127.0.0.1'));
  assert.ok(!privateAddress('93.184.216.34'));
});

test('html is reduced to the main readable text', () => {
  const html = '<html><head><title>제목 &amp; 테스트</title><style>p{}</style></head><body><nav>메뉴</nav><main><h1>안녕</h1><p>첫 문단 입니다. ' + 'x'.repeat(420) + '</p><script>alert(1)</script><p>둘째 &lt;b&gt; &#44032;</p></main></body></html>';
  const { title, text } = htmlToText(html);
  assert.equal(title, '제목 & 테스트');
  assert.ok(text.startsWith('안녕\n'));
  assert.ok(!text.includes('alert') && !text.includes('메뉴') && !text.includes('p{}'));
  assert.ok(text.includes('둘째 <b> 가'));
});

test('empty results are explained', () => {
  assert.equal(formatResults([]), '검색 결과가 없습니다.');
  assert.match(formatResults([{ title: 'A', url: 'https://a.example/', snippet: 's' }]), /\[1\] A\n주소: https:\/\/a\.example\/\ns/);
});

test('parseBing: 제목·주소·요약을 읽고 추적 주소를 푼다', () => {
  const { parseBing } = require('./web');
  const real = 'https://example.com/a?x=1';
  const enc = 'a1' + Buffer.from(real).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const html = `<ol><li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;u=${enc}&amp;ntb=1">예 &amp; 제목</a></h2><p>요약 글입니다 …자세히 읽기</p></li><li class="b_algo"><h2><a href="https://site.org/p">둘째</a></h2><p>두번째</p></li></ol>`;
  const r = parseBing(html, 5);
  assert.equal(r.length, 2);
  assert.equal(r[0].url, real); assert.equal(r[0].title, '예 & 제목'); assert.equal(r[0].snippet, '요약 글입니다');
  assert.equal(r[1].url, 'https://site.org/p'); assert.equal(parseBing(html, 1).length, 1);
});

test('liveKind: 환율·날씨 질문을 알아보고 도시를 뽑는다', () => {
  const { liveKind } = require('./web');
  assert.deepEqual(liveKind('오늘 달러 환율 얼마야'), { kind: 'fx', cur: 'USD' });
  assert.deepEqual(liveKind('엔화 환율'), { kind: 'fx', cur: 'JPY' });
  assert.deepEqual(liveKind('부산 날씨 어때'), { kind: 'weather', city: '부산' });
  assert.deepEqual(liveKind('오늘 날씨'), { kind: 'weather', city: '서울' });
  assert.equal(liveKind('유니티가 뭐야'), null);
});

test('parseDaum: 뉴스 묶음에서 제목·요약·주소를 읽는다', () => {
  const { parseDaum } = require('./web');
  const html = '<ul><li data-docid="a"><a href="http://v.daum.net/v/1" class="t">테슬라, 가격 <b>인상</b> 소식입니다</a><p class="conts-desc">본문 요약이 <b>여기</b>에 있습니다</p></li><li data-docid="b"><a href="http://v.daum.net/v/2">둘째 기사 제목입니다 길게</a></li></ul>';
  const r = parseDaum(html, 5);
  assert.equal(r.length, 2); assert.equal(r[0].title, '테슬라, 가격 인상 소식입니다'); assert.equal(r[0].url, 'http://v.daum.net/v/1'); assert.equal(r[0].snippet, '본문 요약이 여기에 있습니다');
});

const { runAmber } = require('../app/amber');
(async () => {
  for (const q of ['유니티 게임 엔진은 언제 처음 공개됐어?', '안녕! 오늘 기분 어때?', '파이썬 3.0은 언제 출시됐어?']) {
    const t = Date.now();
    const r = await runAmber({ base: 'http://127.0.0.1:18995', messages: [{ role: 'user', content: q }] });
    console.log('Q:', q, '|', ((Date.now() - t) / 1000).toFixed(1) + 's', '| calls:', JSON.stringify(r.trace.map((x) => [x.name, x.args, x.ok])));
    console.log('A:', r.text.slice(0, 300).replace(/\n/g, ' '));
  }
})().catch((e) => console.log('ERR', e.stack));

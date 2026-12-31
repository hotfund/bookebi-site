// 정적 홈(index.html + bk-attr.js) 유입 추적 시험 — 로컬 정적 서버 + 합성 Supabase 응답만. 실서버·실계정 없음.
// 실행: PW_DIR=<playwright 폴더> node tests/home-attribution-e2e.mjs   (저장소 루트에서)
import { createRequire } from 'module';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const require = createRequire((process.env.PW_DIR || process.cwd()) + '/package.json');
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0; const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' :: ' + x)); };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

// ── 정적 검사: 원본 홈과 달라진 것은 스크립트 1줄뿐, 앱 로직과 동일
const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'bk-attr.js'), 'utf8');
ok('index.html 에 추적 스크립트 1줄만 추가', (home.match(/<script src="\/bk-attr\.js" defer><\/script>/g) || []).length === 1);
ok('CTA 무료회원가입 링크는 그대로 /login?signup=1', home.includes('href="/login?signup=1">무료 회원가입</a>'));
for (const k of ['bkb_ft_v1', 'bkb_visit_day_v1', 'domain=.bookebi.kr', 'withRetainedSrc', 'isBotAgent', 'record_visit']) ok(`스크립트에 ${k} 포함`, script.includes(k));
ok('서비스 키·비밀 값 없음(공개 publishable 키만)', !/service_role|sb_secret|eyJ[A-Za-z0-9_-]{30,}/.test(script) && /sb_publishable_/.test(script));

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); let f = u.pathname === '/' ? '/index.html' : u.pathname;
  if (f === '/login') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<title>login</title>'); }
  const p = path.join(root, path.normalize(f)); if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r)); const APP = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {});
async function open({ width = 1280, ua = UA, wd = false, denyStorage = false, fail500 = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, userAgent: ua });
  await ctx.addInitScript(([w, d]) => { try { Object.defineProperty(navigator, 'webdriver', { get: () => w, configurable: true }); } catch {}
    if (d) { try { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); }, configurable: true }); } catch {} } }, [wd, denyStorage]);
  const calls = [];
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === APP) return route.continue();
    if (url.host !== 'uddoxntbwhrbwbjvtdxq.supabase.co') return route.abort();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    calls.push({ name: url.pathname.split('/').pop(), body: route.request().postDataJSON?.() || {}, auth: route.request().headers()['authorization'] });
    return route.fulfill({ status: fail500 ? 500 : 204, headers: cors, body: '' });
  });
  return { ctx, calls };
}
const visits = (calls) => calls.filter((c) => c.name === 'record_visit');
for (const width of [1280, 390]) {
  for (const code of ['01011', '01012', '01013']) {
    const { ctx, calls } = await open({ width }); const p = await ctx.newPage();
    await p.goto(`${APP}/?src=${code}`); await p.waitForTimeout(900);
    ok(`${width}px ${code} 홈 방문 → record_visit 1건, src 문자열 유지`, visits(calls).length === 1 && visits(calls)[0].body.p_src === code, JSON.stringify(calls));
    ok(`${width}px ${code} 공개 키로만 호출`, calls.every((c) => /^Bearer sb_publishable_/.test(c.auth || '')));
    const ft = await p.evaluate(() => JSON.parse(localStorage.getItem('bkb_ft_v1') || 'null'));
    ok(`${width}px ${code} 첫 접촉 보관(앞 0 유지, 방문자 번호 있음)`, ft?.touch?.src === code && /^[0-9a-f-]{36}$/.test(ft?.vid || ''), JSON.stringify(ft));
    ok(`${width}px ${code} 쿠키에도 복사`, (await ctx.cookies()).some((c) => c.name === 'bkb_ft_v1' && decodeURIComponent(c.value).includes(`"${code}"`)));
    // CTA 클릭 → 앱(/login)으로 가도 같은 origin 저장소의 방문자 번호·코드가 그대로(앱 Attribution 이 같은 값을 읽는다)
    await p.locator('a.bk-primary').first().click(); await p.waitForURL('**/login**'); 
    const ft2 = await p.evaluate(() => JSON.parse(localStorage.getItem('bkb_ft_v1') || 'null'));
    ok(`${width}px ${code} 무료 회원가입 CTA 이동 뒤에도 같은 방문자·코드`, ft2?.vid === ft?.vid && ft2?.touch?.src === code);
    await p.goto(`${APP}/`); await p.waitForTimeout(700);
    ok(`${width}px ${code} 같은 날 코드 없이 다시 와도 방문 중복 전송 없음`, visits(calls).length === 1, JSON.stringify(visits(calls).length));
    await ctx.close();
  }
  { const { ctx, calls } = await open({ width }); const p = await ctx.newPage();
    await p.goto(`${APP}/?src=01011`); await p.waitForTimeout(700); await p.goto(`${APP}/?src=01012`); await p.waitForTimeout(700);
    const ft = await p.evaluate(() => JSON.parse(localStorage.getItem('bkb_ft_v1')));
    ok(`${width}px 첫 유효 코드 고정(다른 태그 링크가 덮지 않음)`, ft.touch.src === '01011'); await ctx.close(); }
  { const { ctx, calls } = await open({ width }); const p = await ctx.newPage();
    await p.goto(`${APP}/`); await p.waitForTimeout(700); await p.goto(`${APP}/?src=01013`); await p.waitForTimeout(900);
    ok(`${width}px 같은 날 일반 홈 → 코드 링크: 방문 2회 전송(미확인→01013 보정)`, visits(calls).length === 2 && visits(calls)[0].body.p_src == null && visits(calls)[1].body.p_src === '01013', JSON.stringify(visits(calls).map((c) => c.body.p_src))); await ctx.close(); }
  { const { ctx, calls } = await open({ width, ua: 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/130.0 Safari/537.36' }); const p = await ctx.newPage();
    await p.goto(`${APP}/?src=01011`); await p.waitForTimeout(800); ok(`${width}px 식별된 봇은 방문 기록 0`, visits(calls).length === 0); await ctx.close(); }
  { const { ctx, calls } = await open({ width, wd: true }); const p = await ctx.newPage();
    await p.goto(`${APP}/?src=01011`); await p.waitForTimeout(800); ok(`${width}px 자동화 브라우저(webdriver) 방문 기록 0`, visits(calls).length === 0); await ctx.close(); }
  { const { ctx, calls } = await open({ width, denyStorage: true }); const p = await ctx.newPage();
    await p.goto(`${APP}/?src=01012`); await p.waitForTimeout(900);
    ok(`${width}px 저장소 접근 오류여도 쿠키로 진행·방문 기록`, visits(calls).some((c) => c.body.p_src === '01012') && (await ctx.cookies()).some((c) => c.name === 'bkb_ft_v1')); await ctx.close(); }
  { const { ctx, calls } = await open({ width, fail500: true }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto(`${APP}/?src=01011`); await p.waitForTimeout(900);
    ok(`${width}px 서버 오류여도 화면 오류·예외 없음`, errs.length === 0 && (await p.locator('a.bk-primary').count()) > 0, errs.join()); await ctx.close(); }
  { const { ctx, calls } = await open({ width }); const p = await ctx.newPage();
    await p.goto(`${APP}/`); await p.waitForTimeout(800);
    ok(`${width}px 코드 없는 일반 방문도 미확인으로 방문 1건`, visits(calls).length === 1 && visits(calls)[0].body.p_src == null);
    ok(`${width}px 가로 넘침 없음`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); await ctx.close(); }
}
await browser.close(); server.close(); console.log(`\n통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);

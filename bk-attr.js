/* 북깨비 정적 홈 유입 추적 — 앱의 lib/attribution.js(hotfund/bookmaking-ai-claude main 83f6fa7)를 그대로 옮긴 것.
 * 같은 KEY(bkb_ft_v1)·쿠키(.bookebi.kr)·첫 유효 코드 고정·봇/webdriver 제외·같은 날 갱신 규칙. 이메일·원고·토큰·전체 주소는 다루지 않는다.
 * 서버 호출은 공개(anon) 키로 record_visit 한 가지뿐. 로직을 바꿀 때는 앱의 lib/attribution.js 를 먼저 고치고 이 파일을 다시 만든다. */
(function () {
'use strict';
// 첫 방문 유입(src·표준 UTM·리퍼러 도메인·첫 경로)을 브라우저에 보관했다가, 방문 1회·가입 직후 1회만 서버에 보낸다.
// 보내는 값: 임의 방문자 번호, src, UTM 5종, 리퍼러 「도메인만」, 첫 경로 한 단계. 이메일·원고·토큰·전체 주소는 다루지 않는다.
const KEY = 'bkb_ft_v1', SENT = 'bkb_ft_sent_v1', VISIT_DAY = 'bkb_visit_day_v1';
// 로그인 왕복 중 리퍼러로 찍히는 외부 로그인·인증 주소는 유입이 아니다.
const AUTH_HOSTS = ['accounts.google.com', 'kauth.kakao.com', 'accounts.kakao.com', 'nid.naver.com', 'appleid.apple.com', 'github.com'];
const clean = (v, n) => (typeof v === 'string' && v.length > 0 && v.length <= n && !/[\s<>"'&;/\\?#=@]/.test(v) ? v : null);

function parseTouch({ search = '', referrer = '', host = '', pathname = '/' } = {}) {
  const q = new URLSearchParams(search);
  let ref = null;
  try {
    const h = new URL(referrer).hostname.toLowerCase();
    const own = String(host).toLowerCase().replace(/^www\./, '');
    const hh = h.replace(/^www\./, '');
    if (h && /^[a-z0-9.-]{1,100}$/.test(h) && hh !== own && !h.endsWith('.supabase.co') && !AUTH_HOSTS.includes(h)) ref = h;
  } catch { /* 리퍼러 없음 */ }
  const seg = '/' + String(pathname || '/').split('/')[1];
  return {
    src: clean(q.get('src'), 40), utm_source: clean(q.get('utm_source'), 60), utm_medium: clean(q.get('utm_medium'), 60),
    utm_campaign: clean(q.get('utm_campaign'), 60), utm_term: clean(q.get('utm_term'), 60), utm_content: clean(q.get('utm_content'), 60),
    ref_host: ref, path: /^\/[A-Za-z0-9_-]{0,40}$/.test(seg) ? seg : null,
  };
}
// 식별된 봇·자동화 브라우저는 방문으로 세지 않는다(검색·미리보기 로봇은 대개 스크립트를 돌리지 않지만, 돌리는 경우를 막는다).
const BOT_RE = /bot|crawl|spider|slurp|headless|preview|facebookexternalhit|embedly|whatsapp|telegram|lighthouse|pagespeed|gtmetrix|python-requests|curl\//i;
const isBotAgent = (ua = '', webdriver = false) => !!webdriver || BOT_RE.test(String(ua));
const hasSignal = (t) => !!(t && (t.src || t.utm_source || t.ref_host));

const read = (store, k) => { try { return JSON.parse(store.getItem(k) || 'null'); } catch { return null; } };
const write = (store, k, v) => { try { store.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const newId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : null);
const kstDay = (d = new Date()) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

// 첫 접촉 보관: 처음엔 무조건 저장. 신호 없이(unknown) 저장돼 있으면 신호가 있는 방문으로 한 번 갱신한다.
function captureFirstTouch(touch, store, now = new Date()) {
  const ft = read(store, KEY);
  if (!ft) {
    const vid = newId(); if (!vid) return null;
    const fresh = { v: 1, vid, at: now.toISOString(), touch };
    write(store, KEY, fresh); return fresh;
  }
  if (!hasSignal(ft.touch) && hasSignal(touch)) { const upd = { ...ft, at: now.toISOString(), touch }; write(store, KEY, upd); return upd; }
  // 검색·광고 등 다른 신호로 먼저 왔어도 그룹 코드(src)가 처음 생기면 보태 저장한다(기존 신호·기존 src 는 그대로).
  if (!ft.touch?.src && touch?.src) { const upd = { ...ft, touch: { ...ft.touch, src: touch.src } }; write(store, KEY, upd); return upd; }
  return ft;
}

const args = (t) => ({ p_src: t.src, p_utm_source: t.utm_source, p_utm_medium: t.utm_medium, p_utm_campaign: t.utm_campaign, p_utm_term: t.utm_term, p_utm_content: t.utm_content, p_ref_host: t.ref_host, p_path: t.path });

// 방문 기록: 방문자·KST 날짜당 1번만 보낸다. 이 방문 자체의 신호(없으면 미확인)를 보낸다.
// 그룹 코드(src)는 첫 접촉에서 보관한 값을 이후 방문에도 유지한다(코드 없이 다시 들어와도 같은 그룹의 방문으로 센다).
// 첫 유효 코드가 고정이다: 보관된 첫 접촉에 코드가 있으면 이후 방문(다른 날·다른 태그 링크)도 그 코드로 센다(방문 분모·가입 분자 일치).
const withRetainedSrc = (touch, ft) => (ft?.touch?.src ? { ...touch, src: ft.touch.src } : touch);
async function logVisit(supabase, ft, touch0, store, now = new Date()) {
  if (!supabase || !ft?.vid) return 'skip';
  const touch = withRetainedSrc(touch0, ft);
  const day = kstDay(now);
  // 같은 날 한 번 보낸다. 단, 먼저 보낸 방문이 출처 미확인이었고 이번에 첫 유효 신호가 생기면 한 번 더 보내 그 방문을 유효 출처로 바로잡는다(서버는 미확인 → 유효 방향으로만 갱신).
  const sent = read(store, VISIT_DAY), known = hasSignal(touch), mark = touch?.src ? day + '#' : known ? day + '*' : day;
  if (sent === day + '#' || (sent === day + '*' && !touch?.src) || (sent === day && !known)) return 'already';
  const { error } = await supabase.rpc('record_visit', { p_visitor: ft.vid, ...args(touch) });
  if (error) return 'error';
  write(store, VISIT_DAY, mark); return typeof sent === 'string' && sent.startsWith(day) ? 'upgraded' : 'sent';
}

let inflight = false;
// 가입 직후 1회: 로그인한 계정 기준으로 계정당 한 번만 보낸다(서버도 계정당 1건·72시간 제한).
async function flushSignupAttribution(supabase, store) {
  if (!supabase || inflight) return 'skip';
  inflight = true;
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data?.session?.user?.id;
    if (!uid) return 'no_session';
    if (read(store, SENT) === uid) return 'already';
    const ft = read(store, KEY);
    if (!ft?.vid) return 'no_touch';
    const { data: res, error } = await supabase.rpc('record_signup_attribution', { p_visitor: ft.vid, p_first_seen: ft.at, ...args(ft.touch || {}) });
    if (error) return 'error';
    if (res === 'recorded' || res === 'duplicate' || res === 'too_late' || res === 'not_acquired') write(store, SENT, uid);
    return res;
  } finally { inflight = false; }
}

// 로그인한 계정이 대표·AI 에이전트·테스트 계정이면 서버가 이 브라우저를 집계에서 뺀다(로그인 전 방문 포함).
async function markVisitorIfInternal(supabase, store) {
  if (!supabase) return 'skip';
  const ft = read(store, KEY); if (!ft?.vid) return 'no_touch';
  const { data } = await supabase.auth.getSession(); if (!data?.session?.user?.id) return 'no_session';
  const { data: res, error } = await supabase.rpc('attr_mark_visitor', { p_visitor: ft.vid });
  return error ? 'error' : res;
}

// 첫 접촉 보관 저장소: localStorage 를 주로 쓰고, 첫 접촉 값만 쿠키에도 복사한다(저장소가 막힌 브라우저·www/루트 도메인 이동 대비).
// 쿠키에는 방문자 번호·유입 코드·UTM·리퍼러 도메인만 들어 있다(이메일·토큰 없음).
const COOKIE_DOMAIN_RE = /(^|\.)bookebi\.kr$/i;
// 쿠키 보관 기간: 가입 귀속은 가입 직후 1회뿐이라 길 필요가 없다(후보 30일, HQ 검토).
const COOKIE_DAYS = 30;
function layeredStore(ls, doc, host = '') {
  const dom = COOKIE_DOMAIN_RE.test(host) ? '; domain=.bookebi.kr' : '';
  const getCookie = () => { try { const m = String(doc?.cookie || '').match(new RegExp('(?:^|; )' + KEY + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; } catch { return null; } };
  return {
    getItem(k) { let v = null; try { v = ls?.getItem(k) ?? null; } catch {} if (v == null && k === KEY) v = getCookie(); return v; },
    setItem(k, v) {
      let stored = false; try { ls.setItem(k, v); stored = true; } catch {}
      if (k === KEY) { try { doc.cookie = `${KEY}=${encodeURIComponent(v)}; max-age=${60 * 60 * 24 * COOKIE_DAYS}; path=/; samesite=lax${dom}${/^https:/.test(doc.location?.protocol || '') ? '; secure' : ''}`; stored = true; } catch {} }
      if (!stored) throw new Error('no storage');
    },
  };
}

if (typeof window === 'undefined' || window.__bkAttr) return;
window.__bkAttr = 1;
var SB_URL = 'https://uddoxntbwhrbwbjvtdxq.supabase.co', SB_KEY = 'sb_publishable_lrPOR9DEgH2VS3NqfJqnoQ_QzZW-VSx';
function rpcClient() {
  return { rpc: function (name, args) {
    return fetch(SB_URL + '/rest/v1/rpc/' + name, { method: 'POST', keepalive: true,
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
      .then(function (r) { return { data: null, error: r.ok ? null : { status: r.status } }; }, function () { return { data: null, error: { status: 0 } }; });
  } };
}
window.__bkAttrApi = { parseTouch: parseTouch, captureFirstTouch: captureFirstTouch, logVisit: logVisit, layeredStore: layeredStore, isBotAgent: isBotAgent, withRetainedSrc: withRetainedSrc };
try {
  if (isBotAgent(navigator.userAgent, navigator.webdriver)) return;
  var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; }
  var store = layeredStore(ls, document, window.location.hostname);
  var touch = parseTouch({ search: window.location.search, referrer: document.referrer, host: window.location.hostname, pathname: window.location.pathname });
  var ft = captureFirstTouch(touch, store);
  logVisit(rpcClient(), ft, touch, store).catch(function () {});
} catch (e) { /* 추적 실패는 화면에 영향을 주지 않는다 */ }
})();

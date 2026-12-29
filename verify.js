// 핀 표시 버그 검증 하네스
// window.kakao 를 흉내낸 가짜 객체로 index.html 을 실행하고,
// "지도에 붙어 있고 + 보이는" 핀 개수를 단계별로 센다.
const fs = require('fs');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync('index.html', 'utf8');

// ── 가짜 카카오맵 SDK ──
function makeKakao(state) {
  class LatLng {
    constructor(lat, lng) { this._la = lat; this._ln = lng; }
    getLat() { return this._la; } getLng() { return this._ln; }
  }
  class LatLngBounds {
    constructor(sw, ne) { this.sw = sw; this.ne = ne; }
    extend(ll) {
      if (!this.sw) { this.sw = new LatLng(ll.getLat(), ll.getLng()); this.ne = new LatLng(ll.getLat(), ll.getLng()); return; }
      this.sw = new LatLng(Math.min(this.sw.getLat(), ll.getLat()), Math.min(this.sw.getLng(), ll.getLng()));
      this.ne = new LatLng(Math.max(this.ne.getLat(), ll.getLat()), Math.max(this.ne.getLng(), ll.getLng()));
    }
    getSouthWest() { return this.sw; } getNorthEast() { return this.ne; }
  }
  const listeners = {};
  class Map {
    constructor(el, opt) { this._c = opt.center; this._lv = opt.level; }
    setCenter(c) { this._c = c; } getCenter() { return this._c; }
    setLevel(l) { this._lv = l; } getLevel() { return this._lv; }
    setMaxLevel() {} relayout() {} setBounds() {}
    // 폰에서 화면이 좁을 때를 흉내: 중심 기준 ±0.003도(약 330m)만 보인다
    getBounds() {
      const la = this._c.getLat(), ln = this._c.getLng();
      return new LatLngBounds(new LatLng(la - 0.003, ln - 0.003), new LatLng(la + 0.003, ln + 0.003));
    }
  }
  class CustomOverlay {
    constructor(o) { this._content = o.content; this._map = null; state.overlays.push(this); }
    setMap(m) { this._map = m; }
    getMap() { return this._map; }
    getContent() {
      if (typeof this._content === 'string') {
        const d = state.dom.window.document.createElement('div');
        d.innerHTML = this._content;
        this._content = d.firstElementChild || d;
      }
      return this._content;
    }
    setPosition() {} setZIndex() {}
  }
  const stub = class { constructor() {} setMap() {} setPath() {} setOptions() {} };
  return {
    maps: {
      LatLng, LatLngBounds, Map, CustomOverlay,
      Marker: stub, Polyline: stub, Circle: stub, Size: stub, Point: stub,
      MarkerImage: stub, InfoWindow: stub,
      event: {
        addListener: (t, ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
        removeListener: () => {},
        trigger: (ev) => (listeners[ev] || []).forEach(f => { try { f(); } catch (e) {} }),
      },
      load: (cb) => cb(),
      services: { Geocoder: stub, Places: stub, Status: { OK: 'OK' } },
      _listeners: listeners,
    }
  };
}

(async () => {
  const state = { overlays: [], dom: null };

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://kyokyo123.github.io/earth-matjido/',
    beforeParse(win) {
      state.dom = { window: win };
      win.kakao = makeKakao(state);
      win.fetch = () => Promise.reject(new Error('net off'));  // Supabase 호출 차단
      win.alert = () => {};
      win.scrollTo = () => {};
      win.matchMedia = win.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {} }));
    }
  });
  state.dom = dom;
  const win = dom.window;

  await new Promise(r => setTimeout(r, 400));

  // 외부 SDK는 jsdom이 안 불러오므로 onload 콜백을 직접 호출한다
  try { win.eval('initKakao()'); } catch(e) { console.log('initKakao 오류:', e.message); }
  await new Promise(r => setTimeout(r, 500));
  // P 는 const 라 window 속성이 아니다 — 스크립트 스코프에서 꺼낸다
  const P = win.eval('P');
  if (!P) { console.log('FAIL: P 전역이 없음'); process.exit(1); }

  // 보이는 핀 세기: 지도에 붙어 있고 visibility 가 hidden 이 아닌 것
  function visibleCount() {
    let n = 0;
    P.forEach(p => {
      if (!p._ov || !p._ov.getMap()) return;
      const v = p._ov.getContent().style.visibility;
      if (v !== 'hidden') n++;
    });
    return n;
  }
  function attachedCount() { return P.filter(p => p._ov && p._ov.getMap()).length; }

  const area = P.filter(p => !p.gyodae);   // 기본 사옥(합정)
  const results = [];
  const chk = (label, got, want) => {
    const ok = got === want;
    results.push({ label, got, want, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${got} (기대 ${want})`);
    return ok;
  };

  console.log(`합정 가게 ${area.length}곳 / 교대 ${P.length - area.length}곳\n`);

  // 1) 초기 로드 — 합정 전체가 보여야 한다
  chk('초기 로드 보이는 핀', visibleCount(), area.length);

  // 2) 지도 idle 이벤트 발생(예전엔 여기서 화면 밖 핀이 사라졌음)
  win.kakao.maps.event.trigger('idle');
  await new Promise(r => setTimeout(r, 300));
  chk('idle 이벤트 후', visibleCount(), area.length);

  // 3) dragend / zoom_changed 도 쏴본다
  win.kakao.maps.event.trigger('dragend');
  win.kakao.maps.event.trigger('zoom_changed');
  win.kakao.maps.event.trigger('idle');
  await new Promise(r => setTimeout(r, 400));
  chk('드래그·확대 후', visibleCount(), area.length);

  // 4) 카드 열기 — 1곳만 보여야 한다
  win.eval('openPanel(P.filter(x=>!x.gyodae)[0])');
  chk('카드 열었을 때', visibleCount(), 1);

  // 5) 카드가 열린 채로 applyFilter 가 돌아도(배지 갱신 등) 1곳 유지
  win.eval('applyFilter()');
  chk('카드 열린 채 applyFilter', visibleCount(), 1);

  // 6) 카드 닫기 — 전체 복원
  win.eval('closePanel()');
  await new Promise(r => setTimeout(r, 200));
  chk('카드 닫은 뒤 복원', visibleCount(), area.length);

  // 7) 핵심 회귀 테스트: 카드를 닫지 않고 applyFilter 만 호출
  //    (closePanel 을 안 거치는 경로 — 예전엔 핀이 안 보이게 남았음)
  win.eval('openPanel(P.filter(x=>!x.gyodae)[0])');
  win.eval('curOpen=null');             // 카드가 닫힌 것으로 취급
  win.eval('applyFilter()');
  chk('closePanel 없이 복원(안전장치)', visibleCount(), area.length);

  // 8) 사옥 전환(교대) 후 교대 가게만 보이기
  win.eval('closePanel()');
  win.eval("switchOffice('gyodae')");
  await new Promise(r => setTimeout(r, 300));
  win.kakao.maps.event.trigger('idle');
  await new Promise(r => setTimeout(r, 300));
  chk('교대 전환 후', visibleCount(), P.length - area.length);

  // 9) 합정으로 복귀
  win.eval("switchOffice('square')");
  await new Promise(r => setTimeout(r, 300));
  chk('합정 복귀', visibleCount(), area.length);

  // 10) 지도에 붙은 총 개수 = 보이는 개수 (유령 핀 없음)
  chk('붙은 핀 = 보이는 핀', attachedCount(), visibleCount());

  // ── 11) 회귀: 초기화가 두 번 들어와도 핀이 사라지지 않아야 한다 ──
  // SDK는 300ms 안에 떴는데 kakao.maps.load 콜백이 늦으면, 재시도 타이머가
  // initKakao 를 다시 불러 buildMap 이 두 번 돌면서 핀이 전부 사라지던 실제 버그.
  win.eval('initKakao()');   // 재시도 타이머가 한 번 더 부르는 상황
  win.eval('buildMap()');    // 가드를 뚫고 직접 불러도 안전해야 함
  await new Promise(r => setTimeout(r, 300));
  chk('초기화 2회 후에도 핀 유지', visibleCount(), area.length);

  // 12) 검색: '이쪽' 입력 시 가게가 나와야 한다
  win.eval("q='이쪽'; applyFilter()");
  chk("'이쪽' 검색 결과", win.eval("P.filter(matchCat).map(p=>p.n).join()"), '이쪽 김치삼겹살');
  console.log('도보', win.eval("P.find(p=>p.n==='이쪽 김치삼겹살').walk"), '분(추정)');
  win.eval("q=''; applyFilter()");

  // 13) 상호를 헷갈려 쳐도(청화옥) 실제 가게(청와옥)가 나와야 한다
  for (const w of ['청화옥','청와옥']) {
    win.eval(`q='${w}'; applyFilter()`);
    chk(`'${w}' 검색 결과`, win.eval("P.filter(matchCat).map(p=>p.n).join()"), '청와옥 합정역직영점');
  }
  win.eval("q=''; applyFilter()");

  // 14) 모든 사옥에서 경로(실선)가 없는 가게가 0곳이어야 한다 → 있으면 node add-routes.js
  chk('경로 없는 가게', win.eval("Object.keys(TMAP_ROUTES_ALL).reduce((a,k)=>a+P.filter(p=>(k==='gyodae')===!!p.gyodae&&!TMAP_ROUTES_ALL[k][p.n]).length,0)"), 0);
  // 15) 카드를 열면 직선 점선이 아니라 경로 선 3겹이 그려져야 한다
  win.eval("openPanel(P.find(p=>p.n==='이쪽 김치삼겹살'))");
  chk('이쪽 카드 경로 선', win.eval('curLines.length'), 3);
  win.eval('closePanel()');

  // 16) 점심 룰렛 300회 → 점심에 안 여는 가게가 한 번도 나오면 안 된다
  win.eval(`window.__realSetTimeout=setTimeout; window.__pools=[]; window.__origReel=spinMainReel;
    spinMainReel=(pool)=>{ __pools.push(...pool.map(p=>p.n)); }; playLeverPull=()=>{};
    window.__mealKind='lunch'; setTimeout=(f)=>f();`);
  for (let i = 0; i < 300; i++) win.eval('spinSlotAuto(MEAL_CATS.lunch)');
  await new Promise(r => setTimeout(r, 300));
  win.eval('setTimeout=window.__realSetTimeout; spinMainReel=window.__origReel; spinning=false;');
  const seen = new Set(win.eval('__pools'));
  chk('점심 룰렛이 실제로 돌았나', seen.size > 50, true);
  chk('점심 룰렛에 점심 미영업 가게', win.eval('P.filter(p=>noLunchNote(p)).map(p=>p.n)').filter(n => seen.has(n)).join(), '');
  // 17) 팀 점심에도 안 나와야 한다
  chk('팀 점심에 점심 미영업 가게', win.eval("tlWalk=99; P.filter(p=>tlEligible(p)&&noLunchNote(p)).length"), 0);
  // 18) 데이터: 이름 중복 없음
  chk('이름 중복', P.length - new Set(P.map(p => p.n)).size, 0);

  // 19) 고급 칩: 고급 가게만, 이름표와 함께 보이고, 해제하면 원래대로
  const fine = P.filter(p => p.fine);
  const chip = t => [...win.document.querySelectorAll('#chips .chip')].find(b => b.textContent.includes(t));
  chip('고급').click();
  chk('고급 칩 보이는 핀', visibleCount(), fine.length);
  const cards = [...win.document.querySelectorAll('#fineList .tl-name')];
  chk('고급 목록 가게 수', cards.length, fine.length);
  chk('고급 목록 창 열림', win.document.getElementById('fineBg').classList.contains('open'), true);
  cards[0].click();
  chk('목록에서 가게 열기', win.eval('curOpen&&curOpen.n'), cards[0].textContent);
  win.eval('closePanel()');
  chip('전체').click();
  chk('전체 복귀', visibleCount(), P.filter(p => !p.gyodae).length);
  // 20) 고가 코스는 무작위 점심 뽑기에 안 나와야 한다
  chk('점심 룰렛에 고가 코스', P.filter(p => p.course && seen.has(p.n)).length, 0);
  // 21) 교대에는 고급 가게가 없으니 칩도 없어야 한다
  win.eval("switchOffice('gyodae')");
  chk('교대에 고급 칩', !!chip('고급'), false);
  win.eval("switchOffice('square')");

  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 통과`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('하네스 오류:', e.message); process.exit(2); });

// TMAP 경로가 없는 가게의 도보 경로를 OpenStreetMap(FOSSGIS OSRM, 키 불필요)으로 채운다.
//   node add-routes.js          → 빠진 경로 채우기
//   node add-routes.js --check  → 기존 TMAP 경로 표본과 비교만 (파일 안 바꿈)
const fs = require('fs'), { execFileSync } = require('child_process');
const F = __dirname + '/index.html';
const L = fs.readFileSync(F, 'utf8').split('\n');
const at = n => L.findIndex(l => l.startsWith(`const ${n}=`));
const get = n => JSON.parse(L[at(n)].slice(7 + n.length).replace(/;\s*$/, ''));
const P = get('P'), R = get('TMAP_ROUTES_ALL');
const O = {};
for (const m of L.join('\n').matchAll(/\{key:"(\w+)",[^}]*?lat:([\d.]+),\s*lng:([\d.]+)/g)) O[m[1]] = { lat: +m[2], lng: +m[3] };
const SPEED = (() => { let d = 0, t = 0; for (const k in R) for (const n in R[k]) { d += R[k][n].d; t += R[k][n].t; } return d / t; })(); // TMAP 평균 보행속도에 맞춤
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function route(o, p) {
  const u = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${o.lng},${o.lat};${p.lng},${p.lat}?overview=full&geometries=geojson`;
  const j = JSON.parse(execFileSync('curl', ['-sSf', '-m', '30', '-A', 'earth-matjido route filler', u], { encoding: 'utf8' }));
  sleep(1100); // 공개 서버 예의: 초당 1회 이하
  if (j.code !== 'Ok') throw Error(j.code);
  const r = j.routes[0], d = Math.round(r.distance);
  return { r: { d, t: Math.round(d / SPEED), pts: r.geometry.coordinates.map(c => [+c[1].toFixed(5), +c[0].toFixed(5)]), src: 'osm' }, snap: j.waypoints.map(w => Math.round(w.distance)) };
}
const min = r => Math.max(1, Math.round(r.t / 60));
if (process.argv.includes('--check')) {
  console.log('사옥', O, 'TMAP 속도', SPEED.toFixed(2), 'm/s');
  const H = P.filter(p => !p.gyodae && R.square[p.n] && R.square[p.n].src !== 'osm').filter((_, i) => i % 11 === 0);
  const e = H.map(p => { const x = route(O.square, p).r, y = R.square[p.n]; console.log(p.n, `TMAP ${y.d}m/${min(y)}분`, `OSM ${x.d}m/${min(x)}분`); return Math.abs(min(x) - min(y)); });
  console.log(`표본 ${e.length} | 오차 ≤1분 ${e.filter(x => x <= 1).length} | ≤2분 ${e.filter(x => x <= 2).length} | 최대 ${Math.max(...e)}분`);
} else {
  let n = 0;
  for (const k in R) for (const p of P) if ((k === 'gyodae') === !!p.gyodae && !R[k][p.n]) {
    const x = route(O[k], p); R[k][p.n] = x.r; n++;
    console.log(k, p.n, `${x.r.d}m ${min(x.r)}분, 점 ${x.r.pts.length}개, 도로까지 거리(출발/도착) ${x.snap}m`);
  }
  if (n) { L[at('TMAP_ROUTES_ALL')] = 'const TMAP_ROUTES_ALL=' + JSON.stringify(R) + ';'; fs.writeFileSync(F, L.join('\n')); }
  console.log('채운 경로', n);
}

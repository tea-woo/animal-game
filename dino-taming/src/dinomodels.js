// DINO TAMER — 공룡 54종 3D 모델 & 절차적 애니메이션
import THREE from './three.js?v=20261227b';
import { skinTexture, dinoSkinTexture, sailTexture, SKIN_STYLE, SAIL_STYLE } from './textures.js?v=20261227b';
import { clamp, lerp, smoothstep, rgb, mixRgb, TAU } from './util.js?v=20261227b';
import { SPECIES } from './species.js?v=20261227b';

/* ── 공용 머티리얼·지오메트리 헬퍼 ─────────────────── */
const vcolMats = {}, colMats = {}, plainMats = {};
function vcolMat(kind) {
  if (!vcolMats[kind]) {
    const t = skinTexture(kind);
    vcolMats[kind] = new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.4, vertexColors: true, roughness: 0.76, metalness: 0.02, flatShading: true });
  }
  return vcolMats[kind];
}
function toColor(c) { return Array.isArray(c) ? new THREE.Color(c[0], c[1], c[2]) : c; }
function colMat(kind, color) {
  const key = kind + ':' + (Array.isArray(color) ? color.map((v) => v.toFixed(3)).join(',') : color);
  if (!colMats[key]) {
    const t = skinTexture(kind);
    colMats[key] = new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.35, color: toColor(color), roughness: 0.8, metalness: 0.02, flatShading: true });
  }
  return colMats[key];
}
function plainMat(color, opts = {}) {
  const key = color + ':' + (opts.roughness ?? 0.6) + ':' + (opts.metalness ?? 0) + ':' + (opts.emissive ?? 0) + ':' + (opts.side ?? 0) + ':' + (opts.flat ? 1 : 0);
  if (!plainMats[key]) {
    plainMats[key] = new THREE.MeshStandardMaterial({
      color, roughness: opts.roughness ?? 0.6, metalness: opts.metalness ?? 0,
      emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissiveIntensity ?? 0,
      side: opts.side ?? THREE.FrontSide, flatShading: opts.flat !== false, map: opts.map || null, bumpMap: opts.map || null, bumpScale: 0.3,
    });
  }
  return plainMats[key];
}
function texMat(color, kind, opts = {}) {
  const key = 'tm:' + color + ':' + kind + ':' + (opts.emissive ?? 0) + ':' + (opts.side ?? 0);
  if (!plainMats[key]) {
    const t = skinTexture(kind);
    plainMats[key] = new THREE.MeshStandardMaterial({
      map: t, bumpMap: t, bumpScale: 0.4, color, roughness: opts.roughness ?? 0.75, metalness: opts.metalness ?? 0.02,
      emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissiveIntensity ?? 0,
      side: opts.side ?? THREE.FrontSide, flatShading: true,
    });
  }
  return plainMats[key];
}

/* ══════════════════════════════════════════════════════
   20261227a: 로우폴리(6~8각) + 픽셀 비늘 텍스처 업그레이드
   — 4각 박스 스윕/박스 다리 → 6~8각 테이퍼 스윕·근육질 로우폴리 다리
   — 몸통·목·꼬리·머리: 종별 풀컬러 픽셀 텍스처(NearestFilter) + 둘레 UV(등→배→등)
   ══════════════════════════════════════════════════════ */
const capCache = {}, limbCache = {};
// 20261227a: 6각 로우폴리 원뿔대 — 팔·발가락·돛살·뿔·지느러미 살 (기존 각진 박스 대체, 시그니처 동일: len=길이, r=반지름)
function capsuleGeo(len, r) {
  const L = Math.max(0.03, len), R = Math.min(r, L * 0.49);
  const key = L.toFixed(3) + '_' + R.toFixed(3);
  if (!capCache[key]) capCache[key] = new THREE.CylinderGeometry(R * 0.72, R, L, 6, 1, false);
  return capCache[key];
}
// 20261227a: 다리 전용 — 허벅지 굵고 무릎·발목으로 갈수록 가늘어지는 6각 근육 프리즘
function limbGeo(len, rTop, rBot, sides = 6) {
  const L = Math.max(0.03, len), RT = Math.max(0.008, Math.min(rTop, L * 0.8)), RB = Math.max(0.006, Math.min(rBot, RT));
  const key = L.toFixed(3) + '_' + RT.toFixed(3) + '_' + RB.toFixed(3) + '_' + sides;
  if (!limbCache[key]) limbCache[key] = new THREE.CylinderGeometry(RT, RB, L, sides, 1, false);
  return limbCache[key];
}
let _unitSphere = null;
// 20261227a: 2×2×2 박스 → 12면체 로우폴리 볼 (눈·판·돔·관절·발)
function unitSphereGeo() {
  if (!_unitSphere) _unitSphere = new THREE.DodecahedronGeometry(1, 0);
  return _unitSphere;
}

/* ── 종별 스킨 컨텍스트 (buildDino가 세우고 bodyMesh가 첫 링으로 지연 초기화) ── */
let _skinCtx = null;
const SKIN_MATS = {};
function lumaL(c) { return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722; }
function linToS255(v) { v = clamp(v, 0, 1); return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); }
function rgbTo255(c) { return [linToS255(c[0]), linToS255(c[1]), linToS255(c[2])]; }
const cscale255 = (c, k) => [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];
const cluma255 = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;

function beginSkin(id) { _skinCtx = { id, ready: false, bodyMat: null, bellyMat: null, refTop: 1, refBelly: 1 }; }
function initSkin(rings, kind) {
  const ctx = _skinCtx || (_skinCtx = { id: '_', ready: false });
  let top = rings[0].top, belly = rings[0].belly || rings[0].top, darkC = rings[0].top;
  let maxT = -1, minT = 1e9, maxB = -1;
  for (const r of rings) {
    if (!r.top) continue;
    const lt = lumaL(r.top);
    if (lt > maxT) { maxT = lt; top = r.top; }
    if (lt < minT) { minT = lt; darkC = r.top; }
    const lb = lumaL(r.belly || r.top);
    if (lb > maxB) { maxB = lb; belly = r.belly || r.top; }
  }
  ctx.refTop = Math.max(1e-4, maxT); ctx.refBelly = Math.max(1e-4, maxB);
  const id = ctx.id;
  const style = SKIN_STYLE[id];
  let pal;
  if (style) {
    pal = { id, pattern: style.pattern, top: style.top, dark: style.dark, belly: style.belly, accent: style.accent };
  } else {
    const t255 = rgbTo255(top), b255 = rgbTo255(belly);
    let d255 = rgbTo255(darkC);
    if (cluma255(d255) > cluma255(t255) * 0.78) d255 = cscale255(t255, 0.55); // 링 색이 거의 같으면 줄무늬·얼룩용 진한 색을 자동 생성
    const pat = (kind === 'stripes' || kind === 'mottle' || kind === 'rough' || kind === 'armor') ? kind : 'scales';
    pal = { id, pattern: pat, top: t255, dark: d255, belly: b255 };
  }
  const tex = dinoSkinTexture(pal);
  if (!SKIN_MATS[id]) {
    SKIN_MATS[id] = {
      body: new THREE.MeshStandardMaterial({ map: tex.body, vertexColors: true, roughness: 0.74, metalness: 0.02, flatShading: true }),
      belly: new THREE.MeshStandardMaterial({ map: tex.belly, vertexColors: true, roughness: 0.78, metalness: 0.02, flatShading: true }),
    };
  }
  ctx.bodyMat = SKIN_MATS[id].body; ctx.bellyMat = SKIN_MATS[id].belly;
  ctx.ready = true;
  return ctx;
}

// 20261227a: 6~8각 로우폴리 스윕 — 타원 단면을 z축으로 쌓아 부드럽게 각진 근육·테이퍼링 실루엣
//   shade=false(기본): 정점 색 = 실제 링 색(장식 부품용) / shade=true: 종별 풀컬러 텍스처 위에 곱할 명암 배율
//   UV: u = 길이 방향(1m ≈ 0.8타일), v = 0(등 정중선) → 0.5(배) → 1(등 정중선) (배 기준 좌우 대칭)
export function sweepGeometry(ringsIn, radial = 8, shade = false) {
  const rings = [...ringsIn].sort((a, b) => a.z - b.z);
  const N = Math.max(6, Math.min(8, Math.round(radial || 8)));
  const pos = [], col = [], uv = [], idx = [];
  const n = rings.length;
  const ctx = shade && _skinCtx && _skinCtx.ready ? _skinCtx : null;
  const us = [0];
  for (let i = 1; i < n; i++) us.push(us[i - 1] + Math.max(0.02, rings[i].z - rings[i - 1].z) * 0.8);
  const uOff = Math.abs(rings[0].z * 1.371) % 1;
  for (let i = 0; i < n; i++) {
    const r = rings[i];
    const top = r.top, belly = r.belly || r.top;
    const y0 = r.y || 0, x0 = r.x || 0;
    let mt = 1, mb = 1;
    if (ctx) {
      mt = clamp(lumaL(top) / ctx.refTop, 0.78, 1.22);
      mb = clamp(lumaL(belly) / ctx.refBelly, 0.78, 1.18);
    }
    for (let j = 0; j < N; j++) {
      const a = (j / N) * TAU;
      const sx = -Math.sin(a), cy = Math.cos(a); // 등(0) → 왼쪽 → 배 → 오른쪽 (밖을 향하는 CCW)
      pos.push(x0 + sx * r.rx, y0 + cy * r.ry, r.z);
      if (shade) {
        const w = smoothstep(-0.42, 0.42, cy);
        const m = lerp(mb, mt, w);
        col.push(m, m, m);
      } else {
        const w = smoothstep(-0.2, 0.2, cy);
        col.push(lerp(belly[0], top[0], w), lerp(belly[1], top[1], w), lerp(belly[2], top[2], w));
      }
      const ang = a <= Math.PI ? a : TAU - a;
      uv.push(us[i] + uOff, (ang / Math.PI) * 0.5);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < N; j++) {
      const a = i * N + j, b = a + N, c = i * N + ((j + 1) % N), d = (i + 1) * N + ((j + 1) % N);
      idx.push(a, c, b, b, c, d);
    }
  }
  // 양 끝 단면 (뒤 = -Z, 앞 = +Z)
  const b0 = 0, f0 = (n - 1) * N;
  for (let j = 1; j < N - 1; j++) {
    idx.push(b0, b0 + j + 1, b0 + j);
    idx.push(f0, f0 + j, f0 + j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function addMesh(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function bodyMesh(parent, rings, kind, radial = 8) {
  if (!_skinCtx) _skinCtx = { id: '_', ready: false };
  const first = !_skinCtx.ready;
  if (first) initSkin(rings, kind);
  const mid = rings[Math.floor(rings.length / 2)] || rings[0];
  const mt = mid.top || mid.belly, mb = mid.belly || mid.top;
  // 아래턱·배 같은 밝은 단색 부품은 전용 배 텍스처를 쓴다
  const isBelly = !first && (lumaL(mt) > _skinCtx.refTop * 1.9 || lumaL(mt) > lumaL(mb) * 0.94);
  const mat = isBelly ? _skinCtx.bellyMat : _skinCtx.bodyMat;
  return addMesh(parent, sweepGeometry(rings, radial, true), mat || vcolMat(kind));
}
// 몸색 스윕을 체인 그룹(목 관절 등)에 직접 붙일 때
function sweepSkin(rings, radial = 8) {
  if (_skinCtx && _skinCtx.ready) return new THREE.Mesh(sweepGeometry(rings, radial, true), _skinCtx.bodyMat);
  return new THREE.Mesh(sweepGeometry(rings, radial), vcolMat('rough'));
}

// 20261217a: 대형 종 몸통 슬리밍 — 가로 폭(w)·배 두께(h)를 줄여 뚱뚱한 공 모양 실루엣을 탄탄하게.
// 메시 자신의 바운딩박스 중심을 축으로 축소해 목·다리·꼬리 등 부속 부품과의 정렬을 유지한다.
function slimTorso(mesh, w = 1, h = 1, l = 1) {
  if (!mesh || (w === 1 && h === 1 && l === 1)) return mesh;
  mesh.geometry.computeBoundingBox();
  const bb = mesh.geometry.boundingBox;
  const cx = (bb.min.x + bb.max.x) * 0.5;
  // 높이(h)는 등(윗면)을 축으로 줄여 등 가시·골판이 몸에서 뜨지 않고 배만 올라가게 하고,
  // 길이(l)는 꼬리 쪽 끝을 축으로 늘려 목·꼬리 연결부가 벌어지지 않게 한다
  const topY = bb.max.y, rearZ = bb.min.z;
  mesh.scale.set(w, h, l);
  mesh.position.set(cx * (1 - w), topY * (1 - h), rearZ * (1 - l));
  return mesh;
}

function tailChain(parent, { x, y, z, lens, r0, r1, kind, top, belly, radial = 9, flat = 1.05 }) {
  const joints = [];
  let cur = new THREE.Group();
  cur.position.set(x, y, z);
  parent.add(cur);
  const n = lens.length;
  const ctx = _skinCtx && _skinCtx.ready ? _skinCtx : null;
  for (let i = 0; i < n; i++) {
    // 20261227a: 비선형 테이퍼링 — 뿌리에서 빠르게 가늘어져 끝이 가늘고 길게 쭉 뻗는다
    const ra = lerp(r0, r1, Math.pow(i / n, 0.86)), rb = lerp(r0, r1, Math.pow((i + 1) / n, 0.86));
    const len = lens[i];
    const rings = [
      { z: 0.03, y: 0, rx: ra, ry: ra * flat, top, belly },
      { z: -len * 0.5, y: 0, rx: (ra + rb) / 2, ry: ((ra + rb) / 2) * flat, top, belly },
      { z: -len, y: 0, rx: rb, ry: rb * flat, top, belly },
    ];
    if (ctx) cur.add(new THREE.Mesh(sweepGeometry(rings, radial, true), ctx.bodyMat));
    else cur.add(new THREE.Mesh(sweepGeometry(rings, radial), vcolMat(kind)));
    joints.push(cur);
    if (i < n - 1) {
      const nxt = new THREE.Group();
      nxt.position.set(0, 0, -len);
      cur.add(nxt);
      cur = nxt;
    }
  }
  return joints;
}

// 20261227a: 6각 로우폴리 역관절 다리 — 허벅지 근육 덩어리(앞으로 부푼 볼) + 가늘어지는 정강이 + 무릎·발목 관절 볼 + 4각 발톱
function buildLeg(parent, o) {
  const kind = o.kind;
  const hip = new THREE.Group();
  hip.position.set(o.x, o.y, o.z);
  parent.add(hip);
  const upperMat = colMat(kind, o.color);
  const lowerMat = colMat(kind, o.colorLower || o.color);
  const uL = o.upperLen, lL = o.lowerLen;
  const uR = Math.min(o.upperR, uL * 0.78);
  const lR = Math.min(o.lowerR ?? o.upperR * 0.6, lL * 0.7);
  const upper = addMesh(hip, limbGeo(uL, uR * 1.04, uR * 0.56), upperMat, 0, -uL / 2, 0);
  // 허벅지 근육 덩어리 — 앞쪽으로 살짝 부푼 로우폴리 볼
  const thigh = addMesh(hip, unitSphereGeo(), upperMat, 0, -uL * 0.32, uR * 0.22);
  thigh.scale.set(uR * 0.84, uL * 0.3, uR * 0.74);
  const knee = new THREE.Group();
  knee.position.y = -uL;
  hip.add(knee);
  const kneeBall = addMesh(knee, unitSphereGeo(), lowerMat, 0, 0, 0);
  kneeBall.scale.set(uR * 0.5, uR * 0.44, uR * 0.5);
  const lower = addMesh(knee, limbGeo(lL, lR, lR * 0.52), lowerMat, 0, -lL / 2, 0);
  const ankle = new THREE.Group();
  ankle.position.y = -lL;
  knee.add(ankle);
  const ankleBall = addMesh(ankle, unitSphereGeo(), lowerMat, 0, 0, 0);
  ankleBall.scale.set(lR * 0.58, lR * 0.5, lR * 0.6);
  const footLen = o.footLen ?? 0.3, footR = o.footR ?? 0.1, footH = o.footH ?? 0.07;
  const foot = addMesh(ankle, unitSphereGeo(), colMat(kind, o.footColor || o.colorLower || o.color), 0, -footH / 2, footLen * 0.32);
  foot.scale.set(footR, footH, footLen);
  const toes = o.toes ?? 3;
  const toeMat = colMat(kind, o.footColor || o.colorLower || o.color);
  const clawMat = plainMat(o.clawColor ?? 0xf0e8d4, { roughness: 0.45 });
  for (let i = 0; i < toes; i++) {
    const off = (i - (toes - 1) / 2) * footR * 0.78;
    const toe = addMesh(ankle, capsuleGeo(footLen * 0.9, footR * 0.42), toeMat, off, -footH * 0.78, footLen * 0.52);
    toe.rotation.x = Math.PI / 2;
    if (o.claws !== false) {
      const cl = addMesh(ankle, new THREE.ConeGeometry(footR * 0.36, footR * 1.08, 4), clawMat, off, -footH * 0.62, footLen * 1.27);
      cl.rotation.x = Math.PI / 2 + 0.4;
    }
  }
  if (o.sickle) {
    const sk = addMesh(ankle, new THREE.ConeGeometry(footR * 0.3, footR * 1.7, 4), clawMat, -o.side * footR * 1.15, -footH * 0.35, footLen * 0.7);
    sk.rotation.x = Math.PI / 2 - 0.5;
    sk.rotation.z = 0.35 * o.side;
    knee.userData.sickle = sk;
  }
  return { hip, knee, ankle, base: { x: 0, y: 0, z: 0 }, baseK: 0, baseA: 0, upper, lower, foot };
}

function addTeeth(parent, opts) {
  const { z0, z1, yTop, yBot, rows, perRow = 6, size = 0.05, dir = -1, mat, xAt, xA, xB } = opts;
  for (let r = 0; r < rows; r++) {
    const xr = typeof xAt === 'function' ? xAt(r) : xAt;
    for (let i = 0; i < perRow; i++) {
      const t = perRow === 1 ? 0.5 : i / (perRow - 1);
      const z = lerp(z0, z1, t);
      const y = lerp(yTop, yBot, t);
      const x = (xA !== undefined || xB !== undefined) ? lerp(xA ?? xr, xB ?? xr, t) : xr;
      const s = size * (12 / (12 + i * 1.1));
      for (const sx of [x, -x]) {
        const cone = addMesh(parent, new THREE.ConeGeometry(s * 0.55, s * 2.2, 4), mat, sx, y, z);
        cone.rotation.x = dir < 0 ? Math.PI : 0;
      }
    }
  }
}

function addEyes(parent, x, y, z, r, iris = 0xf2a23a) {
  const dark = plainMat(0x0c0c0c, { roughness: 0.08 });
  const glow = plainMat(iris, { roughness: 0.25, emissive: iris, emissiveIntensity: 0.5 });
  for (const s of [1, -1]) {
    addMesh(parent, unitSphereGeo(), dark, s * x, y, z).scale.setScalar(r);
    addMesh(parent, unitSphereGeo(), glow, s * (x + r * 0.55), y + r * 0.1, z + r * 0.35).scale.setScalar(r * 0.42);
    const brow = addMesh(parent, capsuleGeo(r * 1.1, r * 0.36), plainMat(0x2a2018, { roughness: 0.8 }), s * (x * 0.98), y + r * 0.82, z + r * 0.1);
    brow.rotation.z = Math.PI / 2 + s * 0.18;
  }
}

/* ── 20261227a: 아치형 등 돛(sail) — 벌집 세포 텍스처가 돛 전체에 UV 1:1로 펼쳐진다 ── */
const sailMats = {};
function buildArcSail(parent, { z0, z1, baseAt, hAt, key = 'spino', rays = 8, rayColor = 0x3a2a1c, samples = 28, scaleS = 1 }) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const z = lerp(z0, z1, t);
    const by = baseAt(z);
    const h = Math.max(0.02, hAt(t));
    // 돛 막을 살짝 양쪽으로 벌려(z자형 단면) 두께감 — 옆에서 보면 두 겹으로 보인다
    pos.push(0, by, z, 0, by + h, z);
    uv.push(t, 0, t, 1);
    if (i < samples) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  if (!sailMats[key]) {
    sailMats[key] = new THREE.MeshStandardMaterial({ map: sailTexture(key), roughness: 0.7, metalness: 0.02, side: THREE.DoubleSide, emissive: 0x140c06, emissiveIntensity: 0.32 });
  }
  const mesh = new THREE.Mesh(geo, sailMats[key]);
  parent.add(mesh);
  // 돛살(가시대) — 밑변에서 상단 직전까지 솟은 얇은 5각 막대 (경사에 맞춰 살짝 기울임)
  const rayMat = plainMat(rayColor, { roughness: 0.7 });
  for (let i = 0; i < rays; i++) {
    const t = 0.07 + (i / Math.max(1, rays - 1)) * 0.86;
    const z = lerp(z0, z1, t);
    const h = Math.max(0.06, hAt(t));
    const by = baseAt(z);
    const len = h * 0.92;
    const ta = Math.max(0, t - 0.03), tb = Math.min(1, t + 0.03);
    const slope = Math.atan2(hAt(tb) - hAt(ta), (tb - ta) * (z1 - z0));
    const ray = addMesh(parent, limbGeo(len, Math.max(0.022 * scaleS, h * 0.03), 0.012 * scaleS, 5), rayMat, 0, by + len * 0.46, z);
    ray.rotation.x = slope * 0.75;
  }
  return mesh;
}

function makeRig(group, extra) {
  const rig = {
    group, act: { name: null, t: 0, dur: 1 }, phase: 0,
    play(name, dur = 0.7) { this.act.name = name; this.act.t = 0; this.act.dur = dur; },
    ...extra,
  };
  return rig;
}
function stepAct(rig, dt) {
  if (rig.act.name) {
    rig.act.t += dt;
    if (rig.act.t >= rig.act.dur) rig.act.name = null;
  }
}
// 0→1→0 곡선
function bump(p) { return p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p); }
function actP(rig) { return clamp(rig.act.t / (rig.act.dur || 1), 0, 1); }

/* ══════════════════════════════════════════════════════
   1. 벨로시랩터
   ══════════════════════════════════════════════════════ */
function buildRaptor() {
  const g = new THREE.Group();
  const kind = 'stripes';
  const top = rgb(158, 88, 44), belly = rgb(228, 208, 168);
  const body = new THREE.Group(); g.add(body);
  bodyMesh(body, [
    { z: -0.62, y: 1.03, rx: 0.17, ry: 0.19, top, belly },
    { z: -0.38, y: 1.03, rx: 0.27, ry: 0.31, top, belly },
    { z: -0.08, y: 1.04, rx: 0.31, ry: 0.37, top, belly },
    { z: 0.26, y: 1.06, rx: 0.30, ry: 0.36, top, belly },
    { z: 0.54, y: 1.10, rx: 0.25, ry: 0.30, top, belly },
    { z: 0.80, y: 1.16, rx: 0.17, ry: 0.21, top, belly },
  ], kind);

  const tail = tailChain(body, { x: 0, y: 1.05, z: -0.55, lens: [0.58, 0.55, 0.5, 0.46, 0.4, 0.3], r0: 0.17, r1: 0.022, kind, top, belly });
  // 꼬리 깃털
  const fMat = plainMat(0xb23a2a, { roughness: 0.85, side: THREE.DoubleSide });
  for (let i = 0; i < 3; i++) {
    const f = addMesh(tail[tail.length - 1], new THREE.ConeGeometry(0.035, 0.42, 5), fMat, (i - 1) * 0.06, 0.03 + i * 0.02, -0.42);
    f.rotation.x = -1.9; f.rotation.z = (i - 1) * 0.3;
  }

  const neck = new THREE.Group();
  neck.position.set(0, 1.18, 0.72);
  neck.rotation.x = -0.62;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: -0.02, rx: 0.17, ry: 0.19, top, belly },
    { z: 0.25, y: 0.02, rx: 0.15, ry: 0.17, top, belly },
    { z: 0.56, y: 0.05, rx: 0.125, ry: 0.14, top, belly },
  ], kind);
  // 목 깃털
  for (let i = 0; i < 4; i++) {
    const f = addMesh(neck, new THREE.ConeGeometry(0.03, 0.26, 5), fMat, 0, 0.17 - i * 0.01, 0.12 + i * 0.09);
    f.rotation.x = 2.3;
  }

  const head = new THREE.Group();
  head.position.set(0, 0.05, 0.56);
  head.rotation.x = 0.62;
  neck.add(head);
  bodyMesh(head, [
    { z: -0.1, y: 0.02, rx: 0.15, ry: 0.15, top, belly },
    { z: 0.1, y: 0.035, rx: 0.16, ry: 0.16, top, belly },
    { z: 0.3, y: 0.01, rx: 0.125, ry: 0.115, top, belly },
    { z: 0.52, y: -0.01, rx: 0.095, ry: 0.08, top, belly },
    { z: 0.66, y: -0.025, rx: 0.06, ry: 0.05, top, belly },
  ], kind);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.085, 0.05);
  head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: -0.01, rx: 0.115, ry: 0.055, top: rgb(216, 196, 158), belly: rgb(232, 216, 184) },
    { z: 0.3, y: -0.02, rx: 0.09, ry: 0.045, top: rgb(216, 196, 158), belly: rgb(232, 216, 184) },
    { z: 0.58, y: -0.03, rx: 0.055, ry: 0.035, top: rgb(216, 196, 158), belly: rgb(232, 216, 184) },
  ], kind);
  const teethMat = plainMat(0xf4ecd8, { roughness: 0.35 });
  addTeeth(head, { z0: 0.24, z1: 0.58, yTop: -0.06, yBot: -0.045, rows: 1, perRow: 5, size: 0.032, dir: -1, mat: teethMat, xAt: (r) => (r ? 0.08 : 0.105) });
  addTeeth(jaw, { z0: 0.12, z1: 0.5, yTop: 0.025, yBot: 0.012, rows: 1, perRow: 4, size: 0.024, dir: 1, mat: teethMat, xAt: 0.07 });
  addEyes(head, 0.13, 0.085, 0.2, 0.045);
  // 머리 볏 깃털
  for (let i = 0; i < 4; i++) {
    const f = addMesh(head, new THREE.ConeGeometry(0.045, 0.36, 5), fMat, (i % 2 ? 0.055 : -0.055), 0.19, -0.02 - i * 0.055);
    f.rotation.x = -0.95 - i * 0.08; f.rotation.z = (i % 2 ? -1 : 1) * 0.28;
  }
  // 앞다리
  const arms = [];
  for (const s of [1, -1]) {
    const sh = new THREE.Group();
    sh.position.set(s * 0.23, 1.0, 0.5);
    sh.rotation.x = -0.85; sh.rotation.z = s * 0.25;
    body.add(sh);
    addMesh(sh, capsuleGeo(0.3, 0.065), colMat(kind, top), 0, -0.15, 0);
    const el = new THREE.Group(); el.position.y = -0.3; el.rotation.x = -0.95; sh.add(el);
    addMesh(el, capsuleGeo(0.26, 0.05), colMat(kind, belly), 0, -0.13, 0);
    for (let k = 0; k < 3; k++) {
      const cl = addMesh(el, new THREE.ConeGeometry(0.018, 0.15, 5), teethMat, (k - 1) * 0.035, -0.3, 0.02);
      cl.rotation.x = Math.PI - 0.5;
    }
    arms.push({ sh, el });
  }
  // 다리
  const legL = buildLeg(body, { x: -0.27, y: 0.96, z: 0.0, upperLen: 0.42, upperR: 0.16, lowerLen: 0.48, lowerR: 0.09, footLen: 0.36, footR: 0.075, footH: 0.065, kind, color: top, colorLower: top, footColor: top, side: -1, sickle: true });
  const legR = buildLeg(body, { x: 0.27, y: 0.96, z: 0.0, upperLen: 0.42, upperR: 0.16, lowerLen: 0.48, lowerR: 0.09, footLen: 0.36, footR: 0.075, footH: 0.065, kind, color: top, colorLower: top, footColor: top, side: 1, sickle: true });

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'raptor', radius: 0.85, height: 1.75, seat: { x: 0, y: 1.33, z: -0.08 }, kind: 'biped' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    const cadence = 1.05;
    rig.phase += dt * (2.4 + gait * 10.5) * cadence;
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.68 * gait;
    legL.hip.rotation.x = s * amp;
    legR.hip.rotation.x = -s * amp;
    legL.knee.rotation.x = 0.2 + Math.max(0, -c) * 0.95 * gait;
    legR.knee.rotation.x = 0.2 + Math.max(0, c) * 0.95 * gait;
    legL.ankle.rotation.x = -0.15 - Math.max(0, -s) * 0.35 * gait;
    legR.ankle.rotation.x = -0.15 - Math.max(0, s) * 0.35 * gait;
    body.position.y = bodyBaseY + (Math.sin(ph * 2) * 0.035 * gait + Math.sin(time * 2.2) * 0.012 * (1 - gait));
    body.rotation.x = 0.04 + Math.sin(ph * 2) * 0.025 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 2.0 - i * 0.55) * (0.07 + gait * 0.03);
      j.rotation.x = Math.sin(time * 1.6 - i * 0.5) * 0.025 + (i === 0 ? 0.03 : 0.01);
    });
    arms[0].sh.rotation.x = -0.85 + Math.sin(time * 1.8) * 0.08;
    arms[1].sh.rotation.x = -0.85 + Math.sin(time * 1.8 + 1.1) * 0.08;

    let neckRX = -0.62 + Math.sin(time * 1.4) * 0.05 + Math.sin(ph * 2) * 0.03 * gait;
    let headRX = 0.62 + Math.sin(time * 1.1 + 0.6) * 0.04;
    let jawOpen = 0.04 + Math.max(0, Math.sin(time * 0.7)) * 0.05;
    let headRY = Math.sin(time * 0.6) * 0.16 * (1 - gait);
    let lunge = 0;

    if (rig.act.name === 'roar') {
      const p = actP(rig), e = bump(p);
      neckRX = -0.62 - 0.5 * e;
      headRX = 0.62 - 0.35 * e;
      jawOpen = 0.04 + 0.72 * e;
      headRY = Math.sin(p * 46) * 0.06 * e;
      body.rotation.x = 0.04 - 0.12 * e;
    } else if (rig.act.name === 'attack') {
      const p = actP(rig), e = bump(Math.min(1, p * 1.25));
      neckRX = -0.62 - 0.25 * e + 0.1 * Math.sin(p * Math.PI * 2);
      jawOpen = 0.04 + 0.75 * Math.abs(Math.sin(p * Math.PI * 1.4));
      lunge = 0.28 * e;
      headRX = 0.62 + 0.12 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.62 + 1.25 * e;   // 고개 숙여 먹기
      headRX = 0.62 - 0.65 * e;
      jawOpen = 0.06 + Math.abs(Math.sin(time * 15)) * 0.35 * e;
    }
    neck.rotation.x = neckRX;
    head.rotation.x = headRX;
    head.rotation.y = headRY;
    jaw.rotation.x = jawOpen;
    body.position.z = lunge;

    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.42;
      g.rotation.z = lerp(g.rotation.z, 0.22, 1 - Math.exp(-5 * dt));
      neck.rotation.x = 0.55 + Math.sin(time * 4) * 0.05;
      jaw.rotation.x = 0.25 + Math.sin(time * 6) * 0.1;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-6 * dt));
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   2. 트리케라톱스
   ══════════════════════════════════════════════════════ */
function buildTrike() {
  const g = new THREE.Group();
  const kind = 'rough';
  const top = rgb(142, 158, 74), belly = rgb(222, 206, 158);
  const body = new THREE.Group(); g.add(body);
  const rings = [
    { z: -1.75, y: 1.5, rx: 0.35, ry: 0.4, top, belly },
    { z: -1.25, y: 1.6, rx: 0.85, ry: 0.8, top, belly },
    { z: -0.55, y: 1.72, rx: 1.02, ry: 0.98, top: rgb(126, 144, 66), belly },
    { z: 0.25, y: 1.78, rx: 1.05, ry: 1.05, top: rgb(152, 168, 82), belly },
    { z: 1.05, y: 1.7, rx: 0.95, ry: 1.0, top, belly },
    { z: 1.65, y: 1.55, rx: 0.72, ry: 0.82, top, belly },
    { z: 1.95, y: 1.45, rx: 0.42, ry: 0.5, top, belly },
  ];
  slimTorso(bodyMesh(body, rings, kind, 14), 0.86, 0.84, 1.04);
  const tail = tailChain(body, { x: 0, y: 1.5, z: -1.65, lens: [0.8, 0.75, 0.65, 0.55], r0: 0.42, r1: 0.05, kind, top, belly });

  const legs = [
    buildLeg(body, { x: -0.72, y: 1.3, z: 1.1, upperLen: 0.6, upperR: 0.3, lowerLen: 0.58, lowerR: 0.22, footLen: 0.5, footR: 0.26, footH: 0.12, kind, color: rgb(122, 138, 66), colorLower: rgb(112, 126, 60), footColor: rgb(104, 116, 58), clawColor: 0x40342a }),
    buildLeg(body, { x: 0.72, y: 1.3, z: 1.1, upperLen: 0.6, upperR: 0.3, lowerLen: 0.58, lowerR: 0.22, footLen: 0.5, footR: 0.26, footH: 0.12, kind, color: rgb(122, 138, 66), colorLower: rgb(112, 126, 60), footColor: rgb(104, 116, 58), clawColor: 0x40342a }),
    buildLeg(body, { x: -0.75, y: 1.36, z: -1.0, upperLen: 0.62, upperR: 0.33, lowerLen: 0.62, lowerR: 0.25, footLen: 0.55, footR: 0.28, footH: 0.12, kind, color: rgb(128, 144, 68), colorLower: rgb(112, 126, 60), footColor: rgb(104, 116, 58), clawColor: 0x40342a }),
    buildLeg(body, { x: 0.75, y: 1.36, z: -1.0, upperLen: 0.62, upperR: 0.33, lowerLen: 0.62, lowerR: 0.25, footLen: 0.55, footR: 0.28, footH: 0.12, kind, color: rgb(128, 144, 68), colorLower: rgb(112, 126, 60), footColor: rgb(104, 116, 58), clawColor: 0x40342a }),
  ];

  const head = new THREE.Group();
  head.position.set(0, 1.85, 1.9);
  head.rotation.x = 0.1;
  body.add(head);
  bodyMesh(head, [
    { z: -0.15, y: 0, rx: 0.42, ry: 0.45, top, belly },
    { z: 0.15, y: -0.02, rx: 0.44, ry: 0.48, top, belly },
    { z: 0.55, y: -0.08, rx: 0.34, ry: 0.36, top, belly },
    { z: 0.9, y: -0.16, rx: 0.24, ry: 0.24, top, belly },
    { z: 1.12, y: -0.24, rx: 0.13, ry: 0.12, top: rgb(168, 178, 96), belly: rgb(190, 184, 148) },
  ], kind, 12);
  // 부리
  const beakMat = plainMat(0x3a322a, { roughness: 0.45 });
  addMesh(head, new THREE.ConeGeometry(0.17, 0.46, 7), beakMat, 0, -0.24, 1.28).rotation.x = Math.PI / 2;
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.34, 0.42);
  head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.26, ry: 0.1, top: rgb(190, 184, 140), belly: rgb(200, 194, 150) },
    { z: 0.45, y: 0.02, rx: 0.18, ry: 0.08, top: rgb(190, 184, 140), belly: rgb(200, 194, 150) },
    { z: 0.72, y: 0.04, rx: 0.1, ry: 0.06, top: rgb(190, 184, 140), belly: rgb(200, 194, 150) },
  ], kind, 8);
  addMesh(jaw, new THREE.ConeGeometry(0.09, 0.3, 6), beakMat, 0, 0.03, 0.88).rotation.x = Math.PI / 2;
  // 프릴 (물결 가장자리 원판)
  const frill = new THREE.Group();
  frill.position.set(0, 0.45, -0.12);
  frill.rotation.x = -0.32;
  head.add(frill);
  {
    const shape = new THREE.Shape();
    const N = 120;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const knobs = 20;
      const r = 1.22 + 0.12 * Math.abs(Math.sin(a * knobs * 0.5)) + 0.05 * Math.cos(a);
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.05, bevelSegments: 2, curveSegments: 4 });
    geo.translate(0, 0, -0.07);
    const fm = texMat(0xc2643a, 'frill', { roughness: 0.72, side: THREE.DoubleSide, emissive: 0x3a1206, emissiveIntensity: 0.15 });
    const fmesh = addMesh(frill, geo, fm);
    fmesh.scale.set(1, 1.02, 1);
    // 프릴 테두리 뿔
    for (let i = 0; i < 12; i++) {
      const a = -0.15 + (i / 11) * (Math.PI + 0.3);
      const sp = addMesh(frill, new THREE.ConeGeometry(0.07, 0.26, 6), plainMat(0xe6d8b8, { roughness: 0.4 }), Math.cos(a) * 1.3, Math.sin(a) * 1.32, 0.02);
      sp.rotation.z = a - Math.PI / 2;
    }
  }
  // 뿔 3개
  const hornMat = plainMat(0xeadfc2, { roughness: 0.4 });
  for (const s of [1, -1]) {
    const bh = addMesh(head, new THREE.ConeGeometry(0.12, 1.15, 8), hornMat, s * 0.28, 0.42, 0.42);
    bh.rotation.x = 0.72; bh.rotation.z = -s * 0.14;
    // 눈 위 작은 뿔
    const sb = addMesh(head, new THREE.ConeGeometry(0.06, 0.24, 6), hornMat, s * 0.42, 0.26, 0.18);
    sb.rotation.x = 0.5; sb.rotation.z = -s * 0.4;
  }
  const nh = addMesh(head, new THREE.ConeGeometry(0.11, 0.46, 7), hornMat, 0, 0.2, 0.88);
  nh.rotation.x = 0.32;
  addEyes(head, 0.35, 0.08, 0.36, 0.055);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'trike', radius: 1.7, height: 3.2, seat: { x: 0, y: 2.78, z: -0.45 }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.0 + gait * 7.2);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.5 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp;
    legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.55 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.55 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.55 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.55 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.05 * gait + Math.sin(time * 1.6) * 0.02 * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.025 * gait;
    body.rotation.x = Math.sin(ph * 2) * 0.02 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 1.6 - i * 0.55) * 0.1;
      j.rotation.x = Math.sin(time * 1.3 - i * 0.5) * 0.02;
    });
    let headRX = 0.1 + Math.sin(time * 1.1) * 0.03 + Math.sin(ph * 2) * 0.025 * gait;
    let headRY = Math.sin(time * 0.5) * 0.12 * (1 - gait);
    let jawOpen = 0.03;
    frill.rotation.x = -0.32 + Math.sin(time * 1.3) * 0.03;
    if (rig.act.name === 'roar') {
      const e = bump(actP(rig));
      headRX = 0.1 - 0.4 * e; jawOpen = 0.03 + 0.35 * e; headRY = Math.sin(time * 36) * 0.05 * e;
      frill.rotation.x = -0.32 - 0.15 * e;
    } else if (rig.act.name === 'attack') {
      const p = actP(rig), e = bump(p);
      headRX = 0.1 + 0.5 * e; // 뿔을 앞으로 숙임
      body.rotation.x = 0.08 * e;
      body.position.z = 0.3 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      headRX = 0.1 + 0.75 * e; head.position.y = 1.85 - 0.35 * e;
      jawOpen = 0.05 + Math.abs(Math.sin(time * 12)) * 0.25 * e;
    } else {
      head.position.y = 1.85; body.position.z = 0;
    }
    head.rotation.x = headRX; head.rotation.y = headRY; jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.55;
      for (const l of legs) l.knee.rotation.x = 1.0;
      head.position.y = 1.85 - 0.55; headRX = 0.5; head.rotation.x = headRX;
      jawOpen = 0.2; jaw.rotation.x = jawOpen;
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   3. 스테고사우루스
   ══════════════════════════════════════════════════════ */
function buildStego() {
  const g = new THREE.Group();
  const kind = 'rough';
  const top = rgb(96, 138, 64), belly = rgb(220, 208, 160);
  const body = new THREE.Group(); g.add(body);
  const rings = [
    { z: -1.9, y: 1.95, rx: 0.38, ry: 0.42, top, belly },
    { z: -1.35, y: 2.1, rx: 0.9, ry: 0.95, top, belly },
    { z: -0.6, y: 2.22, rx: 1.05, ry: 1.18, top, belly },
    { z: 0.1, y: 2.05, rx: 0.95, ry: 1.08, top, belly },
    { z: 0.85, y: 1.78, rx: 0.72, ry: 0.82, top, belly },
    { z: 1.55, y: 1.52, rx: 0.5, ry: 0.56, top, belly },
    { z: 2.0, y: 1.4, rx: 0.33, ry: 0.36, top, belly },
  ];
  slimTorso(bodyMesh(body, rings, kind, 14), 0.86, 0.84, 1.04);
  const tail = tailChain(body, { x: 0, y: 1.88, z: -1.8, lens: [0.75, 0.7, 0.62, 0.55, 0.45], r0: 0.4, r1: 0.06, kind, top, belly });
  // 꼬리 가시 (테고마이저) 4개
  const spikeMat = plainMat(0xe6d8b4, { roughness: 0.4 });
  const tailEnd = tail[tail.length - 1];
  for (const s of [1, -1]) {
    const sp1 = addMesh(tailEnd, new THREE.ConeGeometry(0.075, 0.82, 6), spikeMat, s * 0.13, 0.02, 0.12);
    sp1.rotation.z = -s * 1.15; sp1.rotation.x = 0.25;
    const sp2 = addMesh(tailEnd, new THREE.ConeGeometry(0.06, 0.68, 6), spikeMat, s * 0.09, 0.05, -0.1);
    sp2.rotation.z = -s * 1.0; sp2.rotation.x = -0.5;
  }

  // 등 골판 (두 줄 교차)
  const topAt = (z) => {
    for (let i = 0; i < rings.length - 1; i++) {
      if (z >= rings[i].z && z <= rings[i + 1].z) {
        const t = (z - rings[i].z) / (rings[i + 1].z - rings[i].z);
        return lerp(rings[i].y + rings[i].ry, rings[i + 1].y + rings[i + 1].ry, t);
      }
    }
    return rings[0].y;
  };
  const plateMats = [
    texMat(0xc0602f, 'rough', { roughness: 0.62, side: THREE.DoubleSide, emissive: 0x521a06, emissiveIntensity: 0.28 }),
    texMat(0xd17a3a, 'rough', { roughness: 0.62, side: THREE.DoubleSide, emissive: 0x521a06, emissiveIntensity: 0.22 }),
  ];
  const plateBlue = texMat(0x9aa04a, 'rough', { roughness: 0.7, side: THREE.DoubleSide });
  const plates = [];
  const N = 9;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const z = lerp(-1.5, 1.72, t);
    const h = 0.42 + 1.15 * Math.pow(Math.sin(Math.PI * clamp(t * 0.94 + 0.06, 0, 1)), 0.9);
    const w = h * 0.92;
    const y = topAt(z) - 0.16;
    for (const s of [1, -1]) {
      const shape = new THREE.Shape();
      shape.moveTo(-w * 0.5, 0);
      shape.quadraticCurveTo(-w * 0.34, h * 0.55, 0, h);
      shape.quadraticCurveTo(w * 0.34, h * 0.55, w * 0.5, 0);
      shape.lineTo(-w * 0.5, 0);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.075, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.025, bevelSegments: 1, curveSegments: 6 });
      geo.translate(0, 0, -0.0375);
      const m = addMesh(body, geo, i % 3 === 0 ? plateBlue : plateMats[(i + (s > 0 ? 1 : 0)) % 2], s * 0.16, y, z + (s > 0 ? 0.16 : 0));
      m.rotation.y = -Math.PI / 2;
      m.rotation.z = s * 0.05;
      plates.push(m);
    }
  }

  const legs = [
    buildLeg(body, { x: -0.6, y: 1.42, z: 1.1, upperLen: 0.62, upperR: 0.26, lowerLen: 0.64, lowerR: 0.19, footLen: 0.42, footR: 0.2, footH: 0.12, kind, color: rgb(92, 130, 62), footColor: rgb(86, 120, 58), clawColor: 0x3a2e22 }),
    buildLeg(body, { x: 0.6, y: 1.42, z: 1.1, upperLen: 0.62, upperR: 0.26, lowerLen: 0.64, lowerR: 0.19, footLen: 0.42, footR: 0.2, footH: 0.12, kind, color: rgb(92, 130, 62), footColor: rgb(86, 120, 58), clawColor: 0x3a2e22 }),
    buildLeg(body, { x: -0.72, y: 1.84, z: -0.85, upperLen: 0.85, upperR: 0.36, lowerLen: 0.85, lowerR: 0.26, footLen: 0.5, footR: 0.24, footH: 0.14, kind, color: rgb(98, 138, 66), footColor: rgb(86, 120, 58), clawColor: 0x3a2e22 }),
    buildLeg(body, { x: 0.72, y: 1.84, z: -0.85, upperLen: 0.85, upperR: 0.36, lowerLen: 0.85, lowerR: 0.26, footLen: 0.5, footR: 0.24, footH: 0.14, kind, color: rgb(98, 138, 66), footColor: rgb(86, 120, 58), clawColor: 0x3a2e22 }),
  ];

  const neck = new THREE.Group();
  neck.position.set(0, 1.35, 1.85);
  neck.rotation.x = -0.18;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: 0, rx: 0.34, ry: 0.34, top, belly },
    { z: 0.5, y: 0.02, rx: 0.26, ry: 0.27, top, belly },
    { z: 1.0, y: 0.0, rx: 0.2, ry: 0.21, top, belly },
  ], kind, 10);
  const head = new THREE.Group();
  head.position.set(0, -0.02, 1.0);
  head.rotation.x = 0.22;
  neck.add(head);
  bodyMesh(head, [
    { z: -0.1, y: 0, rx: 0.2, ry: 0.21, top, belly },
    { z: 0.2, y: 0.0, rx: 0.19, ry: 0.18, top, belly },
    { z: 0.48, y: -0.04, rx: 0.15, ry: 0.13, top, belly },
    { z: 0.68, y: -0.08, rx: 0.095, ry: 0.08, top, belly },
    { z: 0.8, y: -0.11, rx: 0.055, ry: 0.05, top, belly },
  ], kind, 10);
  const beakMat = plainMat(0x3a322a, { roughness: 0.5 });
  const jaw = new THREE.Group(); jaw.position.set(0, -0.12, 0.12); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.14, ry: 0.06, top: rgb(206, 190, 144), belly: rgb(212, 198, 154) },
    { z: 0.55, y: -0.02, rx: 0.075, ry: 0.045, top: rgb(206, 190, 144), belly: rgb(212, 198, 154) },
  ], kind, 8);
  addMesh(head, new THREE.ConeGeometry(0.085, 0.26, 6), beakMat, 0, -0.1, 0.86).rotation.x = Math.PI / 2;
  addEyes(head, 0.16, 0.06, 0.26, 0.048);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'stego', radius: 1.7, height: 4.6, seat: { x: 0, y: 3.42, z: -0.05 }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (1.9 + gait * 6.4);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.42 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp;
    legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.42 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.42 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.42 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.42 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.045 * gait + Math.sin(time * 1.5) * 0.02 * (1 - gait);
    body.rotation.x = Math.sin(ph * 2) * 0.018 * gait;
    body.rotation.z = Math.sin(ph) * 0.02 * gait;

    let tailY = 0;
    let tailAmp = 0.08, tailSpd = 1.5;
    let neckRX = -0.18 + Math.sin(time * 1.2) * 0.05;
    let headRX = 0.22 + Math.sin(time * 1.0 + 0.5) * 0.05;
    let jawOpen = 0.03 + Math.max(0, Math.sin(time * 0.6)) * 0.04;
    let bodyPitch = 0;

    if (rig.act.name === 'attack' || rig.act.name === 'roar') {
      const p = actP(rig), e = bump(p);
      // 꼬리를 옆으로 크게 휘두름
      const swing = smoothstep(0.05, 0.35, p) * (1 - smoothstep(0.35, 0.95, p));
      const dir = p < 0.42 ? 1 : -1;
      tailY = dir * 1.35 * (p < 0.42 ? smoothstep(0.02, 0.3, p) : 1 - smoothstep(0.42, 0.95, p) * 0.9);
      tailAmp = 0.04 + 0.12 * swing;
      if (rig.act.name === 'roar') { neckRX = -0.18 - 0.35 * e; jawOpen = 0.03 + 0.4 * e; }
      bodyPitch = 0.04 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.18 + 0.8 * e;
      headRX = 0.22 + 0.15 * e;
      jawOpen = 0.05 + Math.abs(Math.sin(time * 12)) * 0.25 * e;
    }
    tail.forEach((j, i) => {
      const bias = i / (tail.length - 1);
      j.rotation.y = tailY * (0.35 + bias * 0.55) + Math.sin(time * tailSpd - i * 0.6) * tailAmp * (0.6 + bias);
      j.rotation.x = Math.sin(time * 1.2 - i * 0.5) * 0.02 - (bias * 0.1 * (tailY !== 0 ? 1 : 0));
    });
    neck.rotation.x = neckRX;
    head.rotation.x = headRX;
    jaw.rotation.x = jawOpen;
    body.rotation.x += bodyPitch;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.6;
      for (const l of legs) l.knee.rotation.x = 1.05;
      neck.rotation.x = 0.35; head.rotation.x = 0.1; jaw.rotation.x = 0.2;
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   4. 프테라노돈
   ══════════════════════════════════════════════════════ */
function wingShapeGeo(pts, seg = 10) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p.length === 4) shape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else shape.lineTo(p[0], p[1]);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape, seg);
  geo.rotateX(-Math.PI / 2); // shape +y → -z(뒤쪽), shape -y → +z(앞쪽)
  return geo;
}

function buildPtera() {
  const g = new THREE.Group();
  const kind = 'rough';
  const top = rgb(190, 144, 92), belly = rgb(240, 228, 200);
  const body = new THREE.Group(); g.add(body);
  bodyMesh(body, [
    { z: -0.55, y: 1.1, rx: 0.12, ry: 0.12, top, belly },
    { z: -0.3, y: 1.1, rx: 0.22, ry: 0.22, top, belly },
    { z: 0.05, y: 1.13, rx: 0.25, ry: 0.26, top, belly },
    { z: 0.35, y: 1.18, rx: 0.19, ry: 0.2, top, belly },
    { z: 0.52, y: 1.23, rx: 0.13, ry: 0.14, top, belly },
  ], kind, 10);
  const tailJ = tailChain(body, { x: 0, y: 1.1, z: -0.52, lens: [0.26, 0.22, 0.18], r0: 0.075, r1: 0.02, kind, top, belly, radial: 7 });

  // 다리 (작고 접힘)
  const legs = [];
  for (const s of [-1, 1]) {
    legs.push(buildLeg(body, { x: s * 0.19, y: 0.9, z: -0.18, upperLen: 0.42, upperR: 0.07, lowerLen: 0.42, lowerR: 0.05, footLen: 0.22, footR: 0.06, footH: 0.045, kind, color: top, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }));
  }

  // 목 & 머리
  const neck = new THREE.Group();
  neck.position.set(0, 1.26, 0.45);
  neck.rotation.x = -0.62;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: 0, rx: 0.13, ry: 0.14, top, belly },
    { z: 0.38, y: 0.03, rx: 0.115, ry: 0.12, top, belly },
    { z: 0.74, y: 0.08, rx: 0.105, ry: 0.11, top, belly },
  ], kind, 9);
  const head = new THREE.Group();
  head.position.set(0, 0.1, 0.74);
  head.rotation.x = 0.7;
  neck.add(head);
  bodyMesh(head, [
    { z: -0.14, y: 0, rx: 0.14, ry: 0.15, top, belly },
    { z: 0.1, y: 0.02, rx: 0.16, ry: 0.16, top, belly },
    { z: 0.32, y: 0.0, rx: 0.11, ry: 0.11, top, belly },
  ], kind, 9);
  // 뒤로 솟은 머리 볏
  {
    const crestTop = rgb(224, 128, 58), crestBelly = rgb(240, 170, 90);
    const cr = new THREE.Group(); cr.position.set(0, 0.14, -0.06); cr.rotation.x = -1.08; head.add(cr);
    const cg = sweepGeometry([
      { z: 0, y: 0, rx: 0.12, ry: 0.2, top: crestTop, belly: crestBelly },
      { z: 0.4, y: 0, rx: 0.085, ry: 0.16, top: crestTop, belly: crestBelly },
      { z: 0.85, y: 0, rx: 0.055, ry: 0.1, top: crestTop, belly: crestBelly },
      { z: 1.25, y: 0, rx: 0.025, ry: 0.05, top: crestTop, belly: crestBelly },
    ], 8);
    cr.add(new THREE.Mesh(cg, vcolMat('rough')));
  }
  // 긴 부리
  const beakU = addMesh(head, new THREE.ConeGeometry(0.105, 0.98, 8), plainMat(0xe6d6ac, { roughness: 0.45 }), 0, 0.0, 0.8);
  beakU.rotation.x = Math.PI / 2;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.07, 0.2); head.add(jaw);
  const beakL = addMesh(jaw, new THREE.ConeGeometry(0.076, 0.76, 7), plainMat(0xd4c294, { roughness: 0.5 }), 0, -0.02, 0.44);
  beakL.rotation.x = Math.PI / 2;
  addEyes(head, 0.125, 0.075, 0.14, 0.045);

  // 날개 (좌우 대칭: 왼쪽은 scale.x=-1)
  const wingTex = skinTexture('wing');
  const membraneMat = new THREE.MeshStandardMaterial({ map: wingTex, bumpMap: wingTex, bumpScale: 0.3, color: 0xcf9b6c, roughness: 0.78, side: THREE.DoubleSide });
  const boneMat = colMat('rough', top);
  function buildWing(side) {
    const root = new THREE.Group();
    root.position.set(side * 0.2, 1.24, 0.12);
    root.scale.x = side;
    body.add(root);
    const innerGeo = wingShapeGeo([[0, -0.28], [0.35, -0.4, 0.95, -0.46], [1.45, -0.36], [1.45, 0.42], [0.95, 0.66, 0.25, 0.74], [0, 0.56]]);
    addMesh(root, innerGeo, membraneMat);
    // 상완골
    const b1 = addMesh(root, capsuleGeo(1.42, 0.055), boneMat, 0.72, 0.02, 0.32);
    b1.rotation.z = Math.PI / 2;
    // 팔꿈치
    const elbow = new THREE.Group();
    elbow.position.set(1.45, 0, 0);
    root.add(elbow);
    const outerGeo = wingShapeGeo([[0, -0.36], [0.55, -0.44], [1.3, -0.28, 2.15, 0.06], [2.32, 0.3], [1.85, 0.52, 1.1, 0.74], [0.45, 0.84], [0, 0.42]]);
    addMesh(elbow, outerGeo, membraneMat);
    const b2 = addMesh(elbow, capsuleGeo(2.25, 0.045), boneMat, 1.12, 0.02, 0.02);
    b2.rotation.z = Math.PI / 2; b2.rotation.y = -0.18;
    // 손가락 뼈대 (날개 막을 살짝 눌러줌)
    const b3 = addMesh(elbow, capsuleGeo(1.75, 0.028), boneMat, 0.85, 0.02, -0.22);
    b3.rotation.z = Math.PI / 2; b3.rotation.y = 0.32;
    // 날개 발톱 (손목)
    const claw = addMesh(root, new THREE.ConeGeometry(0.035, 0.22, 5), plainMat(0xe6d6ac, { roughness: 0.4 }), 1.48, 0.04, 0.42);
    claw.rotation.x = Math.PI / 2;
    return { root, elbow };
  }
  const wR = buildWing(1), wL = buildWing(-1);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'ptera', radius: 1.1, height: 2.0, seat: { x: 0, y: 1.44, z: -0.12 }, kind: 'ptera' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const flying = !!state.flying;
    const ph = rig.phase;
    rig.phase += dt * (3 + gait * 7);
    const s = Math.sin(ph);

    // 다리: 비행 중 접고, 지상에선 뒤뚱뒤뚱
    for (let i = 0; i < 2; i++) {
      const L = legs[i], side = i === 0 ? -1 : 1;
      if (flying) {
        L.hip.rotation.x = 1.15; L.knee.rotation.x = -1.25;
      } else {
        L.hip.rotation.x = Math.sin(ph + (side > 0 ? Math.PI : 0)) * 0.55 * gait;
        L.knee.rotation.x = 0.2 + Math.max(0, Math.cos(ph + (side > 0 ? 0 : Math.PI))) * 0.5 * gait;
      }
    }
    // 날개: 접힘 ↔ 펼침(퍼덕임)
    let rootX = 0.12, rootY = 1.22, rootZ = -0.32, elbowY = 0.55, elbowZ = 0.12, flap = 0;
    if (flying) {
      flap = Math.sin(time * 7.5) * 0.55 + 0.12;
      rootX = 0; rootY = 0; rootZ = flap;
      elbowY = 0; elbowZ = flap * 0.65 + 0.06;
    } else if (state.spread) {
      rootY = 0.45; rootZ = 0.25; elbowY = 0.1;
    }
    for (const w of [wR, wL]) {
      w.root.rotation.x = lerp(w.root.rotation.x, rootX, 1 - Math.exp(-10 * dt));
      w.root.rotation.y = lerp(w.root.rotation.y, rootY, 1 - Math.exp(-10 * dt));
      w.root.rotation.z = flying ? rootZ : lerp(w.root.rotation.z, rootZ, 1 - Math.exp(-10 * dt));
      w.elbow.rotation.y = lerp(w.elbow.rotation.y, elbowY, 1 - Math.exp(-10 * dt));
      w.elbow.rotation.z = flying ? elbowZ : lerp(w.elbow.rotation.z, elbowZ, 1 - Math.exp(-10 * dt));
    }
    if (flying) {
      body.position.y = bodyBaseY + Math.sin(time * 3.2) * 0.12;
      body.rotation.x = 0.12 + Math.sin(time * 7.5 + 1) * 0.03;
      body.rotation.z = Math.sin(time * 0.7) * 0.04;
      g.rotation.z = 0;
    } else {
      body.position.y = bodyBaseY + Math.abs(Math.sin(ph)) * 0.05 * gait + Math.sin(time * 2) * 0.015;
      body.rotation.x = Math.sin(ph * 2) * 0.03 * gait;
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-6 * dt));
    }
    tailJ.forEach((j, i) => { j.rotation.y = Math.sin(time * 2 - i * 0.5) * 0.08; });

    let neckRX = -0.62 + Math.sin(time * 1.3) * 0.05;
    let headRX = 0.7 + Math.sin(time * 1.0) * 0.04;
    let jawOpen = 0.05 + Math.max(0, Math.sin(time * 0.8)) * 0.05;
    if (flying) { neckRX = -0.5; headRX = 0.55; jawOpen = 0.08; }
    if (rig.act.name === 'roar' || rig.act.name === 'attack') {
      const e = bump(actP(rig));
      neckRX = -0.62 - 0.25 * e; headRX = 0.7 - 0.2 * e; jawOpen = 0.05 + 0.55 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.62 + 1.1 * e; headRX = 0.7 - 0.4 * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 12)) * 0.3 * e;
    }
    neck.rotation.x = neckRX; head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.5;
      rootY = 1.05; rootZ = -0.6; elbowY = 0.9; elbowZ = -0.2;
      for (const w of [wR, wL]) { w.root.rotation.y = rootY; w.root.rotation.z = rootZ; w.elbow.rotation.y = elbowY; w.elbow.rotation.z = elbowZ; }
      neck.rotation.x = 0.2; head.rotation.x = 0.2; jaw.rotation.x = 0.25;
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   5. 티라노사우루스
   ══════════════════════════════════════════════════════ */
function buildRex() {
  const g = new THREE.Group();
  const kind = 'stripes';
  const top = rgb(98, 72, 54), belly = rgb(214, 194, 158), dark = rgb(74, 54, 42);
  const body = new THREE.Group(); g.add(body);
  slimTorso(bodyMesh(body, [
    { z: -2.4, y: 2.82, rx: 0.45, ry: 0.5, top, belly },
    { z: -1.7, y: 2.95, rx: 1.1, ry: 1.25, top, belly },
    { z: -0.8, y: 3.1, rx: 1.5, ry: 1.65, top, belly },
    { z: 0.15, y: 3.15, rx: 1.52, ry: 1.72, top: dark, belly },
    { z: 1.05, y: 3.0, rx: 1.28, ry: 1.45, top, belly },
    { z: 1.75, y: 2.9, rx: 0.9, ry: 1.0, top: dark, belly },
    { z: 2.2, y: 2.95, rx: 0.62, ry: 0.72, top, belly },
  ], kind, 14), 0.84, 0.74, 1.12);
  const tail = tailChain(body, { x: 0, y: 2.9, z: -2.2, lens: [1.15, 1.1, 1.02, 0.94, 0.82, 0.68, 0.5], r0: 0.7, r1: 0.03, kind, top, belly });
  // 등 가시 줄
  const ridgeMat = plainMat(0x3a2a20, { roughness: 0.8 });
  for (let i = 0; i < 7; i++) {
    const z = lerp(-2.0, 1.6, i / 6);
    const sp = addMesh(body, new THREE.ConeGeometry(0.09, 0.3, 5), ridgeMat, 0, 4.2 + Math.sin((i / 6) * Math.PI) * 0.55, z);
    sp.rotation.x = -0.25;
  }

  const legs = [
    buildLeg(body, { x: -0.85, y: 2.96, z: -0.15, upperLen: 1.45, upperR: 0.62, lowerLen: 1.35, lowerR: 0.3, footLen: 1.0, footR: 0.36, footH: 0.16, kind, color: dark, colorLower: top, footColor: top, clawColor: 0xf0e8d4, toes: 3 }),
    buildLeg(body, { x: 0.85, y: 2.96, z: -0.15, upperLen: 1.45, upperR: 0.62, lowerLen: 1.35, lowerR: 0.3, footLen: 1.0, footR: 0.36, footH: 0.16, kind, color: dark, colorLower: top, footColor: top, clawColor: 0xf0e8d4, toes: 3 }),
  ];

  // 작은 앞발
  const arms = [];
  for (const s of [1, -1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.68, 2.72, 1.72); sh.rotation.x = -0.55; sh.rotation.z = s * 0.2; body.add(sh);
    addMesh(sh, capsuleGeo(0.46, 0.13), colMat(kind, top), 0, -0.23, 0);
    const el = new THREE.Group(); el.position.y = -0.46; el.rotation.x = -1.25; sh.add(el);
    addMesh(el, capsuleGeo(0.4, 0.1), colMat(kind, top), 0, -0.2, 0);
    for (let k = 0; k < 2; k++) {
      const cl = addMesh(el, new THREE.ConeGeometry(0.035, 0.2, 5), plainMat(0xf0e8d4, { roughness: 0.4 }), (k - 0.5) * 0.06, -0.44, 0.03);
      cl.rotation.x = Math.PI - 0.5;
    }
    arms.push({ sh, el });
  }

  // 목 & 거대한 머리
  const neck = new THREE.Group();
  neck.position.set(0, 3.42, 2.0);
  neck.rotation.x = -0.48;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: 0, rx: 0.72, ry: 0.76, top, belly },
    { z: 0.45, y: 0.08, rx: 0.66, ry: 0.7, top, belly },
    { z: 0.86, y: 0.16, rx: 0.58, ry: 0.6, top: dark, belly },
  ], kind, 12);
  const head = new THREE.Group();
  head.position.set(0, 0.2, 0.86);
  head.rotation.x = 0.5;
  head.scale.setScalar(1.42);
  neck.add(head);
  bodyMesh(head, [
    { z: -0.14, y: 0.05, rx: 0.5, ry: 0.52, top: dark, belly },
    { z: 0.2, y: 0.08, rx: 0.58, ry: 0.6, top, belly },
    { z: 0.62, y: 0.02, rx: 0.52, ry: 0.48, top, belly },
    { z: 1.02, y: -0.05, rx: 0.42, ry: 0.36, top, belly },
    { z: 1.32, y: -0.08, rx: 0.32, ry: 0.28, top, belly },
    { z: 1.5, y: -0.1, rx: 0.21, ry: 0.2, top, belly },
  ], kind, 14);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.26, 0.12);
  head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: -0.02, rx: 0.44, ry: 0.16, top: rgb(156, 126, 98), belly: rgb(206, 186, 150) },
    { z: 0.5, y: -0.05, rx: 0.36, ry: 0.13, top: rgb(156, 126, 98), belly: rgb(206, 186, 150) },
    { z: 1.0, y: -0.06, rx: 0.26, ry: 0.1, top: rgb(156, 126, 98), belly: rgb(206, 186, 150) },
    { z: 1.34, y: -0.05, rx: 0.16, ry: 0.08, top: rgb(156, 126, 98), belly: rgb(206, 186, 150) },
  ], kind, 10);
  const teethMat = plainMat(0xf2e8d0, { roughness: 0.35 });
  addTeeth(head, { z0: 0.52, z1: 1.44, yTop: -0.28, yBot: -0.2, rows: 1, perRow: 8, size: 0.095, dir: -1, mat: teethMat, xAt: (r) => (r ? 0.2 : 0.36) });
  addTeeth(jaw, { z0: 0.28, z1: 1.26, yTop: 0.11, yBot: 0.08, rows: 1, perRow: 7, size: 0.075, dir: 1, mat: teethMat, xAt: 0.27 });
  // 콧구멍
  for (const s of [1, -1]) addMesh(head, unitSphereGeo(), plainMat(0x2a1e18, { roughness: 1 }), s * 0.1, 0.08, 1.46).scale.setScalar(0.055);
  addEyes(head, 0.42, 0.22, 0.4, 0.075, 0xf0a030);
  // 이마 뿔 융기
  for (const s of [1, -1]) {
    const br = addMesh(head, new THREE.ConeGeometry(0.12, 0.32, 6), colMat(kind, dark), s * 0.44, 0.4, 0.34);
    br.rotation.x = -0.5; br.rotation.z = -s * 0.3;
  }

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'rex', radius: 2.2, height: 5.5, seat: { x: 0, y: 4.72, z: -0.32 }, kind: 'biped', saddleHint: { halfW: 1.28, topY: 4.86, bottomY: 2.32 } });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.0 + gait * 6.2);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.5 * gait;
    legs[0].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = 0.12 + Math.max(0, -c) * 0.72 * gait;
    legs[1].knee.rotation.x = 0.12 + Math.max(0, c) * 0.72 * gait;
    legs[0].ankle.rotation.x = -0.08 - Math.max(0, -s) * 0.28 * gait;
    legs[1].ankle.rotation.x = -0.08 - Math.max(0, s) * 0.28 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.07 * gait + Math.sin(time * 1.4) * 0.025 * (1 - gait);
    body.rotation.x = 0.02 + Math.sin(ph * 2) * 0.02 * gait;
    body.rotation.z = Math.sin(ph) * 0.025 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 1.5 - i * 0.5) * (0.07 + gait * 0.02);
      j.rotation.x = Math.sin(time * 1.2 - i * 0.45) * 0.035 + (i === 0 ? 0.06 : 0.02);
    });
    arms[0].sh.rotation.x = -0.55 + Math.sin(time * 1.7) * 0.06;
    arms[1].sh.rotation.x = -0.55 + Math.sin(time * 1.7 + 1.2) * 0.06;

    let neckRX = -0.48 + Math.sin(time * 1.1) * 0.04 + Math.sin(ph * 2) * 0.025 * gait;
    let headRX = 0.5 + Math.sin(time * 0.9 + 0.5) * 0.03;
    let headRY = Math.sin(time * 0.45) * 0.12 * (1 - gait);
    let jawOpen = 0.16 + Math.max(0, Math.sin(time * 0.6)) * 0.05;
    let lunge = 0;
    if (rig.act.name === 'roar') {
      const p = actP(rig), e = bump(p);
      neckRX = -0.48 - 0.42 * e; headRX = 0.5 - 0.28 * e; jawOpen = 0.16 + 0.66 * e;
      headRY = Math.sin(p * 44) * 0.05 * e; body.rotation.x = 0.02 - 0.1 * e;
    } else if (rig.act.name === 'attack') {
      const p = actP(rig), e = bump(Math.min(1, p * 1.2));
      neckRX = -0.48 - 0.15 * e; headRX = 0.5 + 0.2 * e;
      jawOpen = 0.05 + 0.78 * Math.abs(Math.sin(p * Math.PI * 1.35));
      lunge = 0.62 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.48 + 1.1 * e; headRX = 0.5 - 0.55 * e;
      jawOpen = 0.06 + Math.abs(Math.sin(time * 13)) * 0.32 * e;
    }
    neck.rotation.x = neckRX; head.rotation.x = headRX; head.rotation.y = headRY; jaw.rotation.x = jawOpen;
    body.position.z = lunge;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 1.15;
      legs[0].knee.rotation.x = 1.5; legs[1].knee.rotation.x = 1.5;
      legs[0].hip.rotation.x = -0.5; legs[1].hip.rotation.x = -0.5;
      g.rotation.z = lerp(g.rotation.z, 0.32, 1 - Math.exp(-4 * dt));
      neck.rotation.x = 0.5 + Math.sin(time * 3.4) * 0.05; head.rotation.x = 0.1; jaw.rotation.x = 0.25 + Math.sin(time * 5) * 0.1;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   6. 브라키오사우루스
   ══════════════════════════════════════════════════════ */
function buildBrachio() {
  const g = new THREE.Group();
  const kind = 'mottle';
  const top = rgb(122, 138, 112), belly = rgb(206, 208, 184), dark = rgb(104, 120, 98);
  const body = new THREE.Group(); g.add(body);
  slimTorso(bodyMesh(body, [
    { z: -2.6, y: 3.8, rx: 0.7, ry: 0.8, top, belly },
    { z: -1.7, y: 3.95, rx: 1.5, ry: 1.55, top, belly },
    { z: -0.5, y: 4.1, rx: 1.95, ry: 1.95, top, belly },
    { z: 0.7, y: 4.15, rx: 1.85, ry: 1.85, top: dark, belly },
    { z: 1.7, y: 3.85, rx: 1.35, ry: 1.3, top, belly },
    { z: 2.3, y: 3.5, rx: 0.85, ry: 0.85, top, belly },
  ], kind, 16), 0.88, 0.88, 1.04);
  const tail = tailChain(body, { x: 0, y: 3.5, z: -2.4, lens: [1.5, 1.4, 1.3, 1.2, 1.1, 1.0, 0.8], r0: 0.72, r1: 0.05, kind, top, belly });

  const legs = [
    buildLeg(body, { x: -1.15, y: 3.05, z: 1.35, upperLen: 1.45, upperR: 0.5, lowerLen: 1.35, lowerR: 0.4, footLen: 0.95, footR: 0.46, footH: 0.22, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
    buildLeg(body, { x: 1.15, y: 3.05, z: 1.35, upperLen: 1.45, upperR: 0.5, lowerLen: 1.35, lowerR: 0.4, footLen: 0.95, footR: 0.46, footH: 0.22, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
    buildLeg(body, { x: -1.2, y: 2.75, z: -1.3, upperLen: 1.3, upperR: 0.55, lowerLen: 1.25, lowerR: 0.44, footLen: 0.95, footR: 0.46, footH: 0.2, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
    buildLeg(body, { x: 1.2, y: 2.75, z: -1.3, upperLen: 1.3, upperR: 0.55, lowerLen: 1.25, lowerR: 0.44, footLen: 0.95, footR: 0.46, footH: 0.2, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
  ];

  // 긴 목: 6관절 체인
  const neckJoints = [];
  let cur = new THREE.Group();
  cur.position.set(0, 4.85, 1.95);
  cur.rotation.x = -0.98;
  body.add(cur);
  const NSEG = 6, segLen = 1.12;
  for (let i = 0; i < NSEG; i++) {
    const ra = lerp(0.74, 0.28, i / NSEG), rb = lerp(0.74, 0.28, (i + 1) / NSEG);
    const rings = [
      { z: -0.03, y: 0, rx: ra, ry: ra * 1.05, top, belly },
      { z: segLen * 0.5, y: 0, rx: (ra + rb) / 2, ry: (ra + rb) / 2 * 1.05, top, belly },
      { z: segLen, y: 0, rx: rb, ry: rb * 1.05, top, belly },
    ];
    cur.add(new THREE.Mesh(sweepGeometry(rings, 12, true), _skinCtx.bodyMat));
    neckJoints.push(cur);
    const nxt = new THREE.Group();
    nxt.position.set(0, 0, segLen);
    nxt.rotation.x = i === 0 ? 0.02 : 0.11;
    cur.add(nxt);
    cur = nxt;
  }
  const head = new THREE.Group();
  head.position.set(0, 0, segLen + 0.32);
  head.rotation.x = 0.38;
  head.scale.setScalar(1.35);
  cur.add(head);
  bodyMesh(head, [
    { z: -0.4, y: 0, rx: 0.28, ry: 0.3, top, belly },
    { z: 0.0, y: 0.04, rx: 0.36, ry: 0.38, top, belly },
    { z: 0.35, y: 0.02, rx: 0.31, ry: 0.3, top, belly },
    { z: 0.68, y: -0.04, rx: 0.24, ry: 0.2, top, belly },
    { z: 0.92, y: -0.08, rx: 0.17, ry: 0.13, top, belly },
    { z: 1.04, y: -0.1, rx: 0.08, ry: 0.07, top, belly },
  ], kind, 12);
  // 머리 위 콧등 융기
  const dome = addMesh(head, unitSphereGeo(), colMat(kind, dark), 0, 0.4, 0.28);
  dome.scale.set(0.26, 0.22, 0.38);
  const nostrilMat = plainMat(0x2a2620, { roughness: 1 });
  for (const s of [1, -1]) addMesh(head, unitSphereGeo(), nostrilMat, s * 0.13, 0.36, 0.62).scale.setScalar(0.05);
  const jaw = new THREE.Group(); jaw.position.set(0, -0.2, 0.1); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.26, ry: 0.12, top: rgb(190, 192, 168), belly: rgb(206, 208, 184) },
    { z: 0.5, y: -0.02, rx: 0.2, ry: 0.09, top: rgb(190, 192, 168), belly: rgb(206, 208, 184) },
    { z: 0.82, y: -0.02, rx: 0.1, ry: 0.06, top: rgb(190, 192, 168), belly: rgb(206, 208, 184) },
  ], kind, 9);
  const teethMat = plainMat(0xeee4cc, { roughness: 0.4 });
  addTeeth(head, { z0: 0.5, z1: 0.96, yTop: -0.12, yBot: -0.14, rows: 1, perRow: 5, size: 0.04, dir: -1, mat: teethMat, xAt: 0.19 });
  addTeeth(jaw, { z0: 0.3, z1: 0.8, yTop: 0.05, yBot: 0.04, rows: 1, perRow: 4, size: 0.035, dir: 1, mat: teethMat, xAt: 0.15 });
  addEyes(head, 0.3, 0.14, 0.34, 0.06);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'brachio', radius: 2.6, height: 10.2, seat: { x: 0, y: 5.72, z: 1.15 }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (1.6 + gait * 5.0);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.34 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp;
    legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.34 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.34 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.34 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.34 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.05 * gait + Math.sin(time * 1.2) * 0.03 * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.018 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 1.3 - i * 0.5) * 0.09;
      j.rotation.x = Math.sin(time * 1.1 - i * 0.4) * 0.025;
    });
    let neckWave = Math.sin(time * 0.9) * 0.06;
    let stomp = 0;
    if (rig.act.name === 'attack' || rig.act.name === 'roar') {
      const p = actP(rig), e = bump(p);
      neckWave = -0.3 * e + Math.sin(time * 0.9) * 0.03;
      // 앞발 들어 찍기
      const lift = smoothstep(0.05, 0.42, p) * (1 - smoothstep(0.42, 0.62, p));
      const hit = p > 0.42 && p < 0.62 ? 1 : 0;
      legs[0].hip.rotation.x = -lift * 0.85; legs[1].hip.rotation.x = -lift * 0.85;
      legs[0].knee.rotation.x = lift * 0.7; legs[1].knee.rotation.x = lift * 0.7;
      body.rotation.x = -lift * 0.08 + hit * 0.05;
      body.position.y += hit * -0.08;
      stomp = hit;
    } else {
      body.rotation.x = 0;
    }
    neckJoints.forEach((j, i) => {
      j.rotation.y = neckWave * (0.4 + i * 0.28) + (i === 0 ? Math.sin(time * 0.55) * 0.08 : 0);
      const base = [-0.98, 0.02, 0.11, 0.11, 0.11, 0.11][i] ?? 0.11;
      if (rig.act.name === 'eat') {
        const e = clamp(rig.act.t * 2.2, 0, 1);
        j.rotation.x = base - (i === 0 ? 0.5 * e : (i === 1 ? 0.16 * e : 0.04 * e));
      } else {
        j.rotation.x = lerp(j.rotation.x, base + (i === 0 ? (rig.act.name === 'roar' ? -0.15 : 0) : 0), 1 - Math.exp(-8 * dt));
      }
    });
    let headRX = 0.38 + Math.sin(time * 0.9 + 0.7) * 0.05;
    let jawOpen = 0.04 + Math.max(0, Math.sin(time * 0.5)) * 0.05;
    if (rig.act.name === 'roar') jawOpen = 0.04 + 0.4 * bump(actP(rig));
    if (rig.act.name === 'eat') jawOpen = 0.05 + Math.abs(Math.sin(time * 2.4)) * 0.28;
    head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    rig.stomp = stomp;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 1.5;
      legs[0].knee.rotation.x = 1.35; legs[1].knee.rotation.x = 1.35; legs[2].knee.rotation.x = 1.35; legs[3].knee.rotation.x = 1.35;
      for (let i = 0; i < neckJoints.length; i++) if (i > 0) neckJoints[i].rotation.x += 0.22;
      jawOpen = 0.22; jaw.rotation.x = jawOpen;
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   7. 스피노사우루스 (등 돛 + 악어 주둥이)
   ══════════════════════════════════════════════════════ */
function buildSpino() {
  const g = new THREE.Group();
  const kind = 'stripes';
  const top = rgb(62, 72, 52), belly = rgb(150, 148, 132), dark = rgb(30, 36, 28);
  const body = new THREE.Group(); g.add(body);
  // 20261227a: 길고 날렵한 몸통 — 허리는 잘록, 등은 매끈한 아치형 스윕(8각)
  const rings = [
    { z: -2.35, y: 2.46, rx: 0.34, ry: 0.42, top, belly },
    { z: -1.68, y: 2.56, rx: 0.86, ry: 1.0, top, belly },
    { z: -0.85, y: 2.72, rx: 1.14, ry: 1.28, top, belly },
    { z: 0.15, y: 2.78, rx: 1.08, ry: 1.34, top: dark, belly },
    { z: 0.98, y: 2.7, rx: 0.86, ry: 1.02, top, belly },
    { z: 1.58, y: 2.62, rx: 0.54, ry: 0.66, top, belly },
    { z: 1.95, y: 2.62, rx: 0.32, ry: 0.38, top, belly },
  ];
  slimTorso(bodyMesh(body, rings, kind, 16), 0.8, 0.74, 1.14);
  const topAt = (z) => {
    for (let i = 0; i < rings.length - 1; i++) {
      if (z >= rings[i].z && z <= rings[i + 1].z) {
        const t = (z - rings[i].z) / (rings[i + 1].z - rings[i].z);
        return lerp(rings[i].y + rings[i].ry, rings[i + 1].y + rings[i + 1].ry, t);
      }
    }
    return rings[rings.length - 1].y + rings[rings.length - 1].ry;
  };
  // 20261227a: 참고 사진의 부채꼴 아치형 등 돛 — 길고 낮은 아치(폭:높이 ≈ 2.2:1) + 벌집 세포 무늬 1:1 UV + 상단 물결 + 돛살
  {
    const sz0 = -1.86, sz1 = 1.44;
    const hAt = (t) => {
      const tt = clamp(t, 0, 1);
      const arch = Math.pow(Math.max(0, Math.sin(Math.PI * tt)), 0.6);
      const hump = 0.9 + 0.1 * Math.cos((tt - 0.5) * 4.2);
      const scallop = 0.96 + 0.04 * Math.abs(Math.cos(tt * Math.PI * 6));
      return 1.86 * arch * hump * scallop + 0.03;
    };
    buildArcSail(body, {
      z0: sz0, z1: sz1, baseAt: (z) => topAt(clamp(z, rings[0].z, rings[rings.length - 1].z)) - 0.24,
      hAt, key: 'spino', rays: 9, rayColor: 0x2e2a1c, samples: 30, scaleS: 1.2,
    });
  }
  // 길고 가늘게 쭉 뻗는 테이퍼링 꼬리
  const tail = tailChain(body, { x: 0, y: 2.5, z: -2.2, lens: [0.95, 0.92, 0.88, 0.82, 0.72, 0.6, 0.46], r0: 0.5, r1: 0.025, kind, top, belly });

  const legs = [
    buildLeg(body, { x: -0.68, y: 2.46, z: -0.1, upperLen: 1.22, upperR: 0.48, lowerLen: 1.1, lowerR: 0.25, footLen: 0.78, footR: 0.28, footH: 0.14, kind, color: rgb(58, 66, 48), colorLower: rgb(46, 54, 40), footColor: rgb(42, 48, 38), clawColor: 0xe8e0c8, toes: 3, side: -1 }),
    buildLeg(body, { x: 0.68, y: 2.46, z: -0.1, upperLen: 1.22, upperR: 0.48, lowerLen: 1.1, lowerR: 0.25, footLen: 0.78, footR: 0.28, footH: 0.14, kind, color: rgb(58, 66, 48), colorLower: rgb(46, 54, 40), footColor: rgb(42, 48, 38), clawColor: 0xe8e0c8, toes: 3, side: 1 }),
  ];
  // 3발가락 앞다리 — 길고 날카로운 발톱 3개
  const arms = [];
  const clawMatA = plainMat(0xe6dcc0, { roughness: 0.42 });
  for (const s of [1, -1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.5, 2.62, 1.36); sh.rotation.x = -0.75; sh.rotation.z = s * 0.28; body.add(sh);
    addMesh(sh, capsuleGeo(0.48, 0.13), colMat(kind, dark), 0, -0.24, 0);
    const el = new THREE.Group(); el.position.y = -0.48; el.rotation.x = -1.0; sh.add(el);
    addMesh(el, capsuleGeo(0.46, 0.095), colMat(kind, top), 0, -0.23, 0);
    for (let k = 0; k < 3; k++) {
      const cl = addMesh(el, new THREE.ConeGeometry(0.042, 0.34, 4), clawMatA, (k - 1) * 0.07, -0.46, 0.04);
      cl.rotation.x = Math.PI - 0.5; cl.rotation.z = (k - 1) * 0.16;
    }
    arms.push({ sh, el });
  }

  // 알록달록 S자로 굽은 목 — 앞으로 길게 뻗는다
  const neck = new THREE.Group();
  neck.position.set(0, 3.02, 1.82);
  neck.rotation.x = -0.42;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: 0, rx: 0.4, ry: 0.44, top, belly },
    { z: 0.4, y: 0.05, rx: 0.32, ry: 0.36, top, belly },
    { z: 0.82, y: 0.12, rx: 0.27, ry: 0.3, top, belly },
    { z: 1.2, y: 0.09, rx: 0.235, ry: 0.26, top, belly },
  ], kind, 12);
  const head = new THREE.Group();
  head.position.set(0, 0.05, 1.16);
  head.rotation.x = 0.42;
  neck.add(head);
  // 길고 납작한 악어형 주둥이 — 콧등 좁은 능선 + 끝까지 이어지는 이빨 줄
  bodyMesh(head, [
    { z: -0.14, y: 0.03, rx: 0.28, ry: 0.3, top: dark, belly },
    { z: 0.18, y: 0.06, rx: 0.27, ry: 0.28, top, belly },
    { z: 0.5, y: 0.02, rx: 0.19, ry: 0.19, top, belly },
    { z: 0.95, y: 0.0, rx: 0.14, ry: 0.125, top, belly },
    { z: 1.32, y: -0.01, rx: 0.115, ry: 0.105, top, belly },
    { z: 1.6, y: -0.02, rx: 0.085, ry: 0.08, top, belly },
    { z: 1.7, y: -0.03, rx: 0.05, ry: 0.05, top, belly },
  ], kind, 12);
  // 콧등 융기(작은 볏 능선)
  const dome = addMesh(head, capsuleGeo(0.52, 0.06), colMat(kind, dark), 0, 0.2, 0.5);
  dome.rotation.x = Math.PI / 2 - 0.03;
  const headRidge = addMesh(head, unitSphereGeo(), colMat(kind, dark), 0, 0.27, 0.16);
  headRidge.scale.set(0.18, 0.1, 0.26);
  const nostrilMat = plainMat(0x14110e, { roughness: 1 });
  for (const s of [1, -1]) addMesh(head, unitSphereGeo(), nostrilMat, s * 0.045, 0.055, 1.58).scale.setScalar(0.032);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.14, 0.06);
  head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.24, ry: 0.1, top: rgb(186, 150, 120), belly: rgb(216, 198, 166) },
    { z: 0.5, y: -0.01, rx: 0.17, ry: 0.08, top: rgb(186, 150, 120), belly: rgb(216, 198, 166) },
    { z: 1.0, y: -0.02, rx: 0.115, ry: 0.062, top: rgb(186, 150, 120), belly: rgb(216, 198, 166) },
    { z: 1.52, y: -0.02, rx: 0.078, ry: 0.05, top: rgb(186, 150, 120), belly: rgb(216, 198, 166) },
  ], kind, 10);
  const teethMat = plainMat(0xf4ecd4, { roughness: 0.35 });
  addTeeth(head, { z0: 0.3, z1: 1.62, yTop: -0.085, yBot: -0.055, rows: 1, perRow: 12, size: 0.056, dir: -1, mat: teethMat, xA: 0.175, xB: 0.07 });
  addTeeth(jaw, { z0: 0.22, z1: 1.5, yTop: 0.055, yBot: 0.04, rows: 1, perRow: 10, size: 0.046, dir: 1, mat: teethMat, xA: 0.15, xB: 0.065 });
  addEyes(head, 0.235, 0.18, 0.14, 0.052);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'spino', radius: 2.0, height: 6.0, seat: { x: 0, y: 4.04, z: 0.78 }, kind: 'biped', saddleHint: { halfW: 1.05, topY: 4.13, bottomY: 2.1 } });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.0 + gait * 6.4);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.52 * gait;
    legs[0].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = 0.12 + Math.max(0, -c) * 0.72 * gait;
    legs[1].knee.rotation.x = 0.12 + Math.max(0, c) * 0.72 * gait;
    legs[0].ankle.rotation.x = -0.08 - Math.max(0, -s) * 0.26 * gait;
    legs[1].ankle.rotation.x = -0.08 - Math.max(0, s) * 0.26 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.06 * gait + Math.sin(time * 1.4) * 0.02 * (1 - gait);
    body.rotation.x = 0.03 + Math.sin(ph * 2) * 0.02 * gait;
    body.rotation.z = Math.sin(ph) * 0.02 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 1.7 - i * 0.5) * (0.09 + gait * 0.04);
      j.rotation.x = Math.sin(time * 1.3 - i * 0.45) * 0.03 + (i === 0 ? 0.04 : 0.015);
    });
    let neckRX = -0.42 + Math.sin(time * 1.2) * 0.05 + Math.sin(ph * 2) * 0.025 * gait;
    let headRX = 0.36 + Math.sin(time * 1.0 + 0.5) * 0.04;
    let headRY = Math.sin(time * 0.5) * 0.12 * (1 - gait);
    let jawOpen = 0.05;
    if (rig.act.name === 'roar') {
      const e = bump(actP(rig));
      neckRX = -0.42 - 0.45 * e; headRX = 0.36 - 0.3 * e; jawOpen = 0.05 + 0.6 * e; headRY = Math.sin(time * 40) * 0.05 * e;
    } else if (rig.act.name === 'attack') {
      const p = actP(rig), e = bump(Math.min(1, p * 1.2));
      neckRX = -0.42 - 0.2 * e; headRX = 0.36 + 0.15 * e;
      jawOpen = 0.05 + 0.7 * Math.abs(Math.sin(p * Math.PI * 1.4));
      body.position.z = 0.4 * e;
      // 몸 회전 강타
      g.rotation.y = Math.sin(p * Math.PI * 2) * 0.4;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.42 + 1.1 * e; headRX = 0.36 - 0.5 * e;
      jawOpen = 0.06 + Math.abs(Math.sin(time * 13)) * 0.32 * e;
    } else {
      g.rotation.y = lerp(g.rotation.y, 0, 1 - Math.exp(-8 * dt));
      body.position.z = 0;
    }
    neck.rotation.x = neckRX; head.rotation.x = headRX; head.rotation.y = headRY; jaw.rotation.x = jawOpen;
    arms[0].sh.rotation.x = -0.7 + Math.sin(time * 1.6) * 0.07;
    arms[1].sh.rotation.x = -0.7 + Math.sin(time * 1.6 + 1.1) * 0.07;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.95;
      legs[0].knee.rotation.x = 1.5; legs[1].knee.rotation.x = 1.5;
      g.rotation.z = lerp(g.rotation.z, 0.28, 1 - Math.exp(-4 * dt));
      neck.rotation.x = 0.45; head.rotation.x = 0.15; jaw.rotation.x = 0.25;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   8. 안킬로사우루스 (갑옷 + 꼬리 곤봉)
   ══════════════════════════════════════════════════════ */
function buildAnky() {
  const g = new THREE.Group();
  const kind = 'armor';
  const top = rgb(146, 128, 88), belly = rgb(212, 198, 156), dark = rgb(112, 96, 66);
  const body = new THREE.Group(); g.add(body);
  const rings = [
    { z: -1.75, y: 0.95, rx: 0.5, ry: 0.42, top, belly },
    { z: -1.2, y: 1.02, rx: 0.95, ry: 0.72, top, belly },
    { z: -0.4, y: 1.08, rx: 1.1, ry: 0.82, top: dark, belly },
    { z: 0.45, y: 1.05, rx: 1.15, ry: 0.78, top, belly },
    { z: 1.15, y: 0.98, rx: 0.9, ry: 0.66, top, belly },
    { z: 1.65, y: 0.9, rx: 0.52, ry: 0.46, top, belly },
    { z: 1.9, y: 0.86, rx: 0.32, ry: 0.3, top, belly },
  ];
  slimTorso(bodyMesh(body, rings, kind, 14), 0.88, 0.88, 1.02);
  const topAt = (z) => {
    for (let i = 0; i < rings.length - 1; i++) {
      if (z >= rings[i].z && z <= rings[i + 1].z) {
        const t = (z - rings[i].z) / (rings[i + 1].z - rings[i].z);
        return lerp(rings[i].y + rings[i].ry, rings[i + 1].y + rings[i + 1].ry, t);
      }
    }
    return rings[0].y;
  };
  const rxAt = (z) => {
    for (let i = 0; i < rings.length - 1; i++) {
      if (z >= rings[i].z && z <= rings[i + 1].z) {
        const t = (z - rings[i].z) / (rings[i + 1].z - rings[i].z);
        return lerp(rings[i].rx, rings[i + 1].rx, t);
      }
    }
    return 0.8;
  };
  // 등 갑옷 판 & 측면 가시
  const armorMat = texMat(0xa8956a, 'armor', { roughness: 0.7 });
  const boneMat = plainMat(0xe2d2a8, { roughness: 0.42 });
  for (let i = 0; i < 9; i++) {
    const z = lerp(-1.35, 1.45, i / 8);
    const y = topAt(z);
    for (const s of [1, -1]) {
      const plate = addMesh(body, unitSphereGeo(), armorMat, s * 0.34, y - 0.06, z);
      plate.scale.set(0.34, 0.14, 0.3);
      plate.rotation.z = -s * 0.35;
      // 등 가시
      const sp = addMesh(body, new THREE.ConeGeometry(0.11, 0.34, 6), boneMat, s * 0.48, y + 0.12, z + 0.08);
      sp.rotation.z = -s * 0.55; sp.rotation.x = -0.15;
      // 옆구리 가시
      const side = addMesh(body, new THREE.ConeGeometry(0.1, 0.36, 6), boneMat, s * (rxAt(z) - 0.06), 0.98, z);
      side.rotation.z = -s * (Math.PI / 2 - 0.15);
    }
  }
  // 꼬리 & 곤봉
  const tail = tailChain(body, { x: 0, y: 0.95, z: -1.6, lens: [0.72, 0.68, 0.64, 0.6, 0.52], r0: 0.3, r1: 0.17, kind, top, belly });
  const tailEnd = tail[tail.length - 1];
  for (let i = 0; i < 2; i++) {
    const club = addMesh(tailEnd, unitSphereGeo(), armorMat, 0, 0, -0.62 - i * 0.15);
    club.scale.set(i ? 0.34 : 0.48, i ? 0.3 : 0.42, i ? 0.36 : 0.5);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * 1.57 + 0.4;
    const kn = addMesh(tailEnd, new THREE.ConeGeometry(0.1, 0.3, 5), boneMat, Math.cos(a) * 0.42, Math.sin(a) * 0.36, -0.62);
    kn.rotation.z = -Math.cos(a) * 1.4; kn.rotation.x = Math.sin(a) * 0.6;
  }

  const legs = [
    buildLeg(body, { x: -0.75, y: 0.99, z: 1.12, upperLen: 0.48, upperR: 0.3, lowerLen: 0.41, lowerR: 0.24, footLen: 0.46, footR: 0.24, footH: 0.1, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x2e241c, toes: 4 }),
    buildLeg(body, { x: 0.75, y: 0.99, z: 1.12, upperLen: 0.48, upperR: 0.3, lowerLen: 0.41, lowerR: 0.24, footLen: 0.46, footR: 0.24, footH: 0.1, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x2e241c, toes: 4 }),
    buildLeg(body, { x: -0.75, y: 1.06, z: -0.98, upperLen: 0.52, upperR: 0.32, lowerLen: 0.44, lowerR: 0.26, footLen: 0.5, footR: 0.26, footH: 0.1, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x2e241c, toes: 4 }),
    buildLeg(body, { x: 0.75, y: 1.06, z: -0.98, upperLen: 0.52, upperR: 0.32, lowerLen: 0.44, lowerR: 0.26, footLen: 0.5, footR: 0.26, footH: 0.1, kind, color: dark, colorLower: top, footColor: dark, clawColor: 0x2e241c, toes: 4 }),
  ];

  const head = new THREE.Group();
  head.position.set(0, 0.98, 1.88);
  head.rotation.x = 0.06;
  body.add(head);
  bodyMesh(head, [
    { z: -0.1, y: 0, rx: 0.42, ry: 0.36, top: dark, belly },
    { z: 0.15, y: 0, rx: 0.46, ry: 0.38, top, belly },
    { z: 0.45, y: -0.04, rx: 0.4, ry: 0.3, top, belly },
    { z: 0.68, y: -0.08, rx: 0.28, ry: 0.2, top, belly },
    { z: 0.8, y: -0.1, rx: 0.16, ry: 0.12, top, belly },
  ], kind, 12);
  const beakMat = plainMat(0x3a322a, { roughness: 0.5 });
  addMesh(head, new THREE.ConeGeometry(0.15, 0.28, 6), beakMat, 0, -0.1, 0.9).rotation.x = Math.PI / 2;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.22, 0.15); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.3, ry: 0.09, top: rgb(190, 178, 138), belly: rgb(200, 190, 150) },
    { z: 0.5, y: -0.02, rx: 0.17, ry: 0.075, top: rgb(190, 178, 138), belly: rgb(200, 190, 150) },
  ], kind, 8);
  // 뒤통수 뿔 4쌍
  for (const s of [1, -1]) {
    const h1 = addMesh(head, new THREE.ConeGeometry(0.085, 0.36, 6), boneMat, s * 0.4, 0.18, 0.0);
    h1.rotation.x = -1.25; h1.rotation.z = -s * 0.5;
    const h2 = addMesh(head, new THREE.ConeGeometry(0.075, 0.3, 6), boneMat, s * 0.44, -0.08, 0.1);
    h2.rotation.x = -0.7; h2.rotation.z = -s * 1.1;
    const h3 = addMesh(head, new THREE.ConeGeometry(0.06, 0.22, 6), boneMat, s * 0.36, 0.06, 0.42);
    h3.rotation.x = 0.2; h3.rotation.z = -s * 0.9;
  }
  addEyes(head, 0.36, 0.08, 0.26, 0.05);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'anky', radius: 1.9, height: 2.6, seat: { x: 0, y: 1.88, z: 0.05 }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.0 + gait * 7.0);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.45 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp;
    legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.5 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.5 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.5 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.5 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.04 * gait + Math.sin(time * 1.7) * 0.02 * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.035 * gait;
    let tailY = 0, tailSwing = 0;
    if (rig.act.name === 'attack') {
      const p = actP(rig);
      const dir = p < 0.45 ? 1 : -1;
      tailY = dir * 1.15 * (p < 0.45 ? smoothstep(0.02, 0.3, p) : 1 - smoothstep(0.5, 0.95, p) * 0.85);
      tailSwing = bump(p);
      body.rotation.y = Math.sin(clamp(p * 1.2, 0, 1) * Math.PI) * 0.28 * (p < 0.5 ? 1 : -1);
    } else {
      body.rotation.y = lerp(body.rotation.y, 0, 1 - Math.exp(-8 * dt));
    }
    tail.forEach((j, i) => {
      const bias = i / (tail.length - 1);
      j.rotation.y = tailY * (0.3 + bias * 0.6) + Math.sin(time * 1.5 - i * 0.55) * (0.07 + tailSwing * 0.06);
      j.rotation.x = Math.sin(time * 1.2 - i * 0.5) * 0.025;
      j.rotation.z = 0;
    });
    let headRX = 0.06 + Math.sin(time * 1.2) * 0.03;
    let jawOpen = 0.03;
    if (rig.act.name === 'roar') { const e = bump(actP(rig)); headRX = 0.06 - 0.3 * e; jawOpen = 0.03 + 0.4 * e; }
    head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.42;
      for (const l of legs) l.knee.rotation.x = 1.0;
      head.rotation.x = 0.25; jaw.rotation.x = 0.2;
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   9. 파라사우롤로푸스 (긴 머리 볏)
   ══════════════════════════════════════════════════════ */
function buildPara() {
  const g = new THREE.Group();
  const kind = 'stripes';
  const top = rgb(72, 152, 132), belly = rgb(218, 214, 178), dark = rgb(52, 118, 104);
  const body = new THREE.Group(); g.add(body);
  bodyMesh(body, [
    { z: -1.6, y: 1.75, rx: 0.3, ry: 0.34, top, belly },
    { z: -1.1, y: 1.82, rx: 0.62, ry: 0.66, top, belly },
    { z: -0.45, y: 1.9, rx: 0.72, ry: 0.8, top, belly },
    { z: 0.25, y: 1.9, rx: 0.68, ry: 0.78, top: dark, belly },
    { z: 0.9, y: 1.85, rx: 0.55, ry: 0.62, top, belly },
    { z: 1.4, y: 1.85, rx: 0.36, ry: 0.42, top, belly },
  ], kind, 12);
  const tail = tailChain(body, { x: 0, y: 1.75, z: -1.5, lens: [0.8, 0.75, 0.65, 0.6, 0.5], r0: 0.34, r1: 0.05, kind, top, belly });

  const legs = [
    buildLeg(body, { x: -0.45, y: 1.28, z: 0.9, upperLen: 0.62, upperR: 0.18, lowerLen: 0.58, lowerR: 0.12, footLen: 0.3, footR: 0.09, footH: 0.08, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }),
    buildLeg(body, { x: 0.45, y: 1.28, z: 0.9, upperLen: 0.62, upperR: 0.18, lowerLen: 0.58, lowerR: 0.12, footLen: 0.3, footR: 0.09, footH: 0.08, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }),
    buildLeg(body, { x: -0.48, y: 1.72, z: -0.5, upperLen: 0.85, upperR: 0.3, lowerLen: 0.78, lowerR: 0.16, footLen: 0.44, footR: 0.11, footH: 0.09, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }),
    buildLeg(body, { x: 0.48, y: 1.72, z: -0.5, upperLen: 0.85, upperR: 0.3, lowerLen: 0.78, lowerR: 0.16, footLen: 0.44, footR: 0.11, footH: 0.09, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }),
  ];

  const neck = new THREE.Group();
  neck.position.set(0, 2.02, 1.35);
  neck.rotation.x = -0.72;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: 0, rx: 0.32, ry: 0.34, top, belly },
    { z: 0.45, y: 0.02, rx: 0.25, ry: 0.27, top, belly },
    { z: 0.94, y: 0.02, rx: 0.2, ry: 0.22, top, belly },
  ], kind, 10);
  const head = new THREE.Group();
  head.position.set(0, 0.08, 0.94);
  head.rotation.x = 0.72;
  neck.add(head);
  bodyMesh(head, [
    { z: -0.12, y: 0.0, rx: 0.27, ry: 0.28, top, belly },
    { z: 0.12, y: 0.02, rx: 0.28, ry: 0.29, top, belly },
    { z: 0.42, y: -0.03, rx: 0.2, ry: 0.22, top, belly },
    { z: 0.68, y: -0.1, rx: 0.16, ry: 0.17, top, belly },
    { z: 0.82, y: -0.14, rx: 0.11, ry: 0.1, top, belly },
  ], kind, 12);
  // 오리 부리
  const billMat = plainMat(0x4a4638, { roughness: 0.55 });
  const bill = addMesh(head, unitSphereGeo(), billMat, 0, -0.17, 0.92);
  bill.scale.set(0.2, 0.06, 0.28);
  const jaw = new THREE.Group(); jaw.position.set(0, -0.2, 0.3); head.add(jaw);
  const billL = addMesh(jaw, unitSphereGeo(), billMat, 0, -0.02, 0.6);
  billL.scale.set(0.17, 0.05, 0.26);
  // 뒤로 길게 뻗은 관 모양 볏
  {
    const cTop = rgb(226, 118, 46), cBelly = rgb(244, 170, 72);
    const cr = new THREE.Group();
    cr.position.set(0, 0.24, 0.02);
    cr.rotation.x = -2.3;
    head.add(cr);
    const cg = sweepGeometry([
      { z: 0, y: 0, rx: 0.16, ry: 0.18, top: cTop, belly: cBelly },
      { z: 0.42, y: 0.02, rx: 0.145, ry: 0.155, top: cTop, belly: cBelly },
      { z: 0.85, y: 0.02, rx: 0.115, ry: 0.12, top: cTop, belly: cBelly },
      { z: 1.25, y: -0.02, rx: 0.09, ry: 0.095, top: cTop, belly: cBelly },
      { z: 1.58, y: -0.07, rx: 0.07, ry: 0.075, top: cTop, belly: cBelly },
      { z: 1.74, y: -0.12, rx: 0.04, ry: 0.045, top: cTop, belly: cBelly },
    ], 10);
    cr.add(new THREE.Mesh(cg, vcolMat('rough')));
  }
  addEyes(head, 0.24, 0.1, 0.22, 0.05);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'para', radius: 1.4, height: 3.2, seat: { x: 0, y: 2.62, z: -0.02 }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.2 + gait * 7.6);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.52 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp * 0.9;
    legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp * 0.9;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.62 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.55 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.62 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.55 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.05 * gait + Math.sin(time * 1.7) * 0.018 * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.02 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 1.8 - i * 0.5) * (0.09 + gait * 0.04);
      j.rotation.x = Math.sin(time * 1.3 - i * 0.45) * 0.025;
    });
    let neckRX = -0.72 + Math.sin(time * 1.3) * 0.05 - gait * 0.1;
    let headRX = 0.72 + Math.sin(time * 1.0) * 0.04;
    let jawOpen = 0.03;
    if (rig.act.name === 'roar' || rig.act.name === 'attack') {
      const e = bump(actP(rig));
      neckRX = -0.72 - 0.3 * e; headRX = 0.72 - 0.25 * e; jawOpen = 0.03 + 0.42 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.72 + 0.9 * e; headRX = 0.72 - 0.4 * e; jawOpen = 0.04 + Math.abs(Math.sin(time * 12)) * 0.3 * e;
    }
    neck.rotation.x = neckRX; head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.55;
      for (const l of legs) l.knee.rotation.x = 1.15;
      neck.rotation.x = 0.15; head.rotation.x = 0.25; jaw.rotation.x = 0.2;
      g.rotation.z = lerp(g.rotation.z, 0.25, 1 - Math.exp(-4 * dt));
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   10. 파키케팔로사우루스 (돔 머리 박치기)
   ══════════════════════════════════════════════════════ */
function buildPachy() {
  const g = new THREE.Group();
  const kind = 'mottle';
  const top = rgb(176, 128, 64), belly = rgb(232, 214, 172), dark = rgb(128, 90, 44);
  const body = new THREE.Group(); g.add(body);
  bodyMesh(body, [
    { z: -0.75, y: 1.1, rx: 0.2, ry: 0.22, top, belly },
    { z: -0.45, y: 1.12, rx: 0.34, ry: 0.38, top, belly },
    { z: -0.1, y: 1.15, rx: 0.38, ry: 0.44, top, belly },
    { z: 0.25, y: 1.18, rx: 0.34, ry: 0.4, top: dark, belly },
    { z: 0.55, y: 1.22, rx: 0.24, ry: 0.28, top, belly },
    { z: 0.75, y: 1.26, rx: 0.16, ry: 0.19, top, belly },
  ], kind, 12);
  const tail = tailChain(body, { x: 0, y: 1.12, z: -0.68, lens: [0.5, 0.48, 0.44, 0.4, 0.34], r0: 0.24, r1: 0.045, kind, top, belly });

  const legs = [
    buildLeg(body, { x: -0.3, y: 1.03, z: 0.0, upperLen: 0.46, upperR: 0.19, lowerLen: 0.5, lowerR: 0.1, footLen: 0.38, footR: 0.085, footH: 0.07, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }),
    buildLeg(body, { x: 0.3, y: 1.03, z: 0.0, upperLen: 0.46, upperR: 0.19, lowerLen: 0.5, lowerR: 0.1, footLen: 0.38, footR: 0.085, footH: 0.07, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }),
  ];
  const arms = [];
  for (const s of [1, -1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.26, 1.1, 0.5); sh.rotation.x = -0.85; sh.rotation.z = s * 0.25; body.add(sh);
    addMesh(sh, capsuleGeo(0.28, 0.07), colMat(kind, dark), 0, -0.14, 0);
    const el = new THREE.Group(); el.position.y = -0.28; el.rotation.x = -0.9; sh.add(el);
    addMesh(el, capsuleGeo(0.24, 0.055), colMat(kind, belly), 0, -0.12, 0);
    for (let k = 0; k < 3; k++) {
      const cl = addMesh(el, new THREE.ConeGeometry(0.018, 0.12, 5), plainMat(0xe6d6b0), (k - 1) * 0.035, -0.27, 0.02);
      cl.rotation.x = Math.PI - 0.5;
    }
    arms.push({ sh, el });
  }

  const neck = new THREE.Group();
  neck.position.set(0, 1.28, 0.68);
  neck.rotation.x = -0.55;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: 0, rx: 0.17, ry: 0.19, top, belly },
    { z: 0.2, y: 0.02, rx: 0.165, ry: 0.18, top, belly },
    { z: 0.42, y: 0.04, rx: 0.16, ry: 0.17, top, belly },
  ], kind, 10);
  const head = new THREE.Group();
  head.position.set(0, 0.06, 0.42);
  head.rotation.x = 0.55;
  neck.add(head);
  bodyMesh(head, [
    { z: -0.12, y: 0.0, rx: 0.22, ry: 0.22, top, belly },
    { z: 0.08, y: 0.03, rx: 0.25, ry: 0.23, top, belly },
    { z: 0.24, y: 0.0, rx: 0.19, ry: 0.16, top, belly },
    { z: 0.44, y: -0.04, rx: 0.15, ry: 0.13, top, belly },
    { z: 0.58, y: -0.08, rx: 0.09, ry: 0.09, top, belly },
  ], kind, 12);
  // 두꺼운 돔 머리
  const domeMat = texMat(0x6e4a2c, 'armor', { roughness: 0.5 });
  const dome = addMesh(head, unitSphereGeo(), domeMat, 0, 0.17, 0.04);
  dome.scale.set(0.31, 0.23, 0.38);
  const boneMat = plainMat(0xe6d8b8, { roughness: 0.42 });
  // 돔 둘레 뼈 가시
  for (let i = 0; i < 7; i++) {
    const a = -1.25 + (i / 6) * 2.5;
    const sp = addMesh(head, new THREE.ConeGeometry(0.055, 0.2, 6), boneMat, Math.sin(a) * 0.31, 0.14 + Math.cos(a) * 0.06, -0.05 - Math.cos(a) * 0.28);
    sp.rotation.x = -1.9; sp.rotation.z = a * 0.9;
  }
  // 이마 혹
  for (const s of [1, -1]) {
    const b = addMesh(head, unitSphereGeo(), domeMat, s * 0.15, 0.25, 0.22);
    b.scale.set(0.09, 0.07, 0.12);
  }
  const beakMat = plainMat(0x3f382e, { roughness: 0.5 });
  addMesh(head, new THREE.ConeGeometry(0.085, 0.26, 6), beakMat, 0, -0.08, 0.68).rotation.x = Math.PI / 2;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.15, 0.08); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.14, ry: 0.06, top: rgb(206, 186, 148), belly: rgb(214, 196, 158) },
    { z: 0.44, y: -0.01, rx: 0.09, ry: 0.045, top: rgb(206, 186, 148), belly: rgb(214, 196, 158) },
  ], kind, 8);
  addEyes(head, 0.2, 0.05, 0.24, 0.047);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'pachy', radius: 1.2, height: 2.15, seat: { x: 0, y: 1.62, z: -0.12 }, kind: 'biped' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.4 + gait * 9.4);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.66 * gait;
    legs[0].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = 0.15 + Math.max(0, -c) * 0.9 * gait;
    legs[1].knee.rotation.x = 0.15 + Math.max(0, c) * 0.9 * gait;
    legs[0].ankle.rotation.x = -0.1 - Math.max(0, -s) * 0.32 * gait;
    legs[1].ankle.rotation.x = -0.1 - Math.max(0, s) * 0.32 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.04 * gait + Math.sin(time * 2.0) * 0.012 * (1 - gait);
    body.rotation.x = 0.08 + Math.sin(ph * 2) * 0.025 * gait + gait * 0.1;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 2.0 - i * 0.55) * (0.08 + gait * 0.04);
      j.rotation.x = Math.sin(time * 1.5 - i * 0.5) * 0.025 + (i === 0 ? 0.03 : 0.01);
    });
    let neckRX = -0.55 + Math.sin(time * 1.5) * 0.05 + gait * 0.18;
    let headRX = 0.55 + Math.sin(time * 1.1) * 0.04 + gait * 0.12;
    let jawOpen = 0.03 + Math.max(0, Math.sin(time * 0.7)) * 0.05;
    let lunge = 0;
    if (rig.act.name === 'attack') {
      const p = actP(rig), e = bump(Math.min(1, p * 1.15));
      neckRX = -0.55 + 0.42 * e; headRX = 0.55 + 0.3 * e;
      jawOpen = 0.03 + 0.35 * Math.abs(Math.sin(p * Math.PI * 1.3));
      lunge = 0.38 * e; body.rotation.x = 0.08 + 0.22 * e;
    } else if (rig.act.name === 'roar') {
      const e = bump(actP(rig));
      neckRX = -0.55 - 0.3 * e; headRX = 0.55 - 0.2 * e; jawOpen = 0.03 + 0.5 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.55 + 1.1 * e; headRX = 0.55 - 0.5 * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 14)) * 0.3 * e;
    }
    neck.rotation.x = neckRX; head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    body.position.z = lunge;
    arms[0].sh.rotation.x = -0.85 + Math.sin(time * 2) * 0.08;
    arms[1].sh.rotation.x = -0.85 + Math.sin(time * 2 + 1.1) * 0.08;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.45;
      legs[0].knee.rotation.x = 1.35; legs[1].knee.rotation.x = 1.35;
      g.rotation.z = lerp(g.rotation.z, 0.25, 1 - Math.exp(-4 * dt));
      neck.rotation.x = 0.5; head.rotation.x = 0.2; jaw.rotation.x = 0.22;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   11. 딜로포사우루스 (쌍볏 + 목 프릴)
   ══════════════════════════════════════════════════════ */
function buildDilo() {
  const g = new THREE.Group();
  const kind = 'stripes';
  const top = rgb(170, 148, 62), belly = rgb(232, 220, 176), dark = rgb(128, 110, 46);
  const body = new THREE.Group(); g.add(body);
  bodyMesh(body, [
    { z: -0.9, y: 1.28, rx: 0.18, ry: 0.2, top, belly },
    { z: -0.6, y: 1.3, rx: 0.32, ry: 0.36, top, belly },
    { z: -0.2, y: 1.33, rx: 0.36, ry: 0.42, top, belly },
    { z: 0.25, y: 1.36, rx: 0.34, ry: 0.4, top: dark, belly },
    { z: 0.6, y: 1.42, rx: 0.25, ry: 0.3, top, belly },
    { z: 0.86, y: 1.5, rx: 0.17, ry: 0.2, top, belly },
  ], kind, 12);
  const tail = tailChain(body, { x: 0, y: 1.3, z: -0.82, lens: [0.62, 0.6, 0.55, 0.5, 0.42], r0: 0.2, r1: 0.04, kind, top, belly });

  const legs = [
    buildLeg(body, { x: -0.31, y: 1.18, z: 0.0, upperLen: 0.52, upperR: 0.19, lowerLen: 0.58, lowerR: 0.105, footLen: 0.4, footR: 0.085, footH: 0.075, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3, side: -1 }),
    buildLeg(body, { x: 0.31, y: 1.18, z: 0.0, upperLen: 0.52, upperR: 0.19, lowerLen: 0.58, lowerR: 0.105, footLen: 0.4, footR: 0.085, footH: 0.075, kind, color: dark, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3, side: 1 }),
  ];
  const arms = [];
  for (const s of [1, -1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.27, 1.3, 0.6); sh.rotation.x = -0.8; sh.rotation.z = s * 0.25; body.add(sh);
    addMesh(sh, capsuleGeo(0.38, 0.08), colMat(kind, dark), 0, -0.19, 0);
    const el = new THREE.Group(); el.position.y = -0.38; el.rotation.x = -0.9; sh.add(el);
    addMesh(el, capsuleGeo(0.34, 0.06), colMat(kind, belly), 0, -0.17, 0);
    for (let k = 0; k < 3; k++) {
      const cl = addMesh(el, new THREE.ConeGeometry(0.02, 0.16, 5), plainMat(0xe6d6b0), (k - 1) * 0.04, -0.37, 0.02);
      cl.rotation.x = Math.PI - 0.5;
    }
    arms.push({ sh, el });
  }

  const neck = new THREE.Group();
  neck.position.set(0, 1.52, 0.78);
  neck.rotation.x = -0.5;
  body.add(neck);
  bodyMesh(neck, [
    { z: -0.05, y: 0, rx: 0.18, ry: 0.2, top, belly },
    { z: 0.25, y: 0.02, rx: 0.155, ry: 0.175, top, belly },
    { z: 0.55, y: 0.05, rx: 0.135, ry: 0.15, top, belly },
  ], kind, 10);
  // 목 프릴 (평소 접혀 있다가 포효/공격 때 활짝)
  const frill = new THREE.Group();
  frill.position.set(0, 0.3, 0.28);
  neck.add(frill);
  {
    const fg = new THREE.ConeGeometry(0.66, 0.62, 16, 1, true);
    fg.rotateX(-Math.PI / 2);
    // 원뿔 밑면이 뒤(머리쪽)로 벌어지도록: 꼭짓점을 앞(+z)으로
    const fm = texMat(0xd9642e, 'wing', { roughness: 0.7, side: THREE.DoubleSide, emissive: 0x4a1606, emissiveIntensity: 0.3 });
    const mesh = addMesh(frill, fg, fm);
    mesh.position.z = -0.05;
    mesh.scale.set(1, 0.86, 1);
    frill.scale.setScalar(0.22);
  }
  const head = new THREE.Group();
  head.position.set(0, 0.07, 0.54);
  head.rotation.x = 0.5;
  neck.add(head);
  bodyMesh(head, [
    { z: -0.12, y: 0.02, rx: 0.17, ry: 0.17, top, belly },
    { z: 0.1, y: 0.04, rx: 0.18, ry: 0.18, top, belly },
    { z: 0.35, y: 0.0, rx: 0.14, ry: 0.12, top, belly },
    { z: 0.56, y: -0.03, rx: 0.1, ry: 0.085, top, belly },
    { z: 0.68, y: -0.05, rx: 0.06, ry: 0.05, top, belly },
  ], kind, 10);
  // 쌍볏
  const crestMat = plainMat(0xd94b2c, { roughness: 0.55, emissive: 0x4a1206, emissiveIntensity: 0.25 });
  for (const s of [1, -1]) {
    const cr = addMesh(head, new THREE.ConeGeometry(0.07, 0.56, 6), crestMat, s * 0.085, 0.2, -0.02);
    cr.rotation.x = -0.72; cr.rotation.z = -s * 0.14;
    cr.scale.set(0.55, 1, 1.5);
    // 작은 뿔
    const horn = addMesh(head, new THREE.ConeGeometry(0.03, 0.14, 5), plainMat(0xe6d8b8), s * 0.13, 0.16, 0.05);
    horn.rotation.x = -0.5; horn.rotation.z = -s * 0.35;
  }
  // 연결 볏 능선
  {
    const ridge = addMesh(head, new THREE.CapsuleGeometry(0.03, 0.3, 2, 5), crestMat, 0, 0.19, -0.1);
    ridge.rotation.x = -0.75;
  }
  const jaw = new THREE.Group(); jaw.position.set(0, -0.085, 0.05); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: -0.01, rx: 0.12, ry: 0.06, top: rgb(216, 200, 156), belly: rgb(232, 220, 180) },
    { z: 0.3, y: -0.02, rx: 0.095, ry: 0.048, top: rgb(216, 200, 156), belly: rgb(232, 220, 180) },
    { z: 0.56, y: -0.03, rx: 0.06, ry: 0.036, top: rgb(216, 200, 156), belly: rgb(232, 220, 180) },
  ], kind, 8);
  const teethMat = plainMat(0xf4ecd8, { roughness: 0.35 });
  addTeeth(head, { z0: 0.22, z1: 0.56, yTop: -0.06, yBot: -0.045, rows: 1, perRow: 4, size: 0.036, dir: -1, mat: teethMat, xAt: 0.1 });
  addTeeth(jaw, { z0: 0.12, z1: 0.5, yTop: 0.028, yBot: 0.012, rows: 1, perRow: 4, size: 0.026, dir: 1, mat: teethMat, xAt: 0.075 });
  addEyes(head, 0.145, 0.09, 0.2, 0.046);

  const bodyBaseY = body.position.y;
  const rig = makeRig(g, { speciesId: 'dilo', radius: 1.1, height: 2.25, seat: { x: 0, y: 1.78, z: -0.1 }, kind: 'biped' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.3 + gait * 9.6);
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = 0.68 * gait;
    legs[0].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = 0.16 + Math.max(0, -c) * 0.92 * gait;
    legs[1].knee.rotation.x = 0.16 + Math.max(0, c) * 0.92 * gait;
    legs[0].ankle.rotation.x = -0.1 - Math.max(0, -s) * 0.32 * gait;
    legs[1].ankle.rotation.x = -0.1 - Math.max(0, s) * 0.32 * gait;
    body.position.y = bodyBaseY + Math.sin(ph * 2) * 0.04 * gait + Math.sin(time * 2) * 0.012 * (1 - gait);
    body.rotation.x = 0.04 + Math.sin(ph * 2) * 0.025 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 2.0 - i * 0.55) * (0.08 + gait * 0.04);
      j.rotation.x = Math.sin(time * 1.6 - i * 0.5) * 0.025 + (i === 0 ? 0.03 : 0.01);
    });
    arms[0].sh.rotation.x = -0.8 + Math.sin(time * 1.9) * 0.08;
    arms[1].sh.rotation.x = -0.8 + Math.sin(time * 1.9 + 1.1) * 0.08;
    let neckRX = -0.5 + Math.sin(time * 1.5) * 0.05 + Math.sin(ph * 2) * 0.03 * gait;
    let headRX = 0.5 + Math.sin(time * 1.1 + 0.6) * 0.04;
    let headRY = Math.sin(time * 0.6) * 0.15 * (1 - gait);
    let jawOpen = 0.03 + Math.max(0, Math.sin(time * 0.8)) * 0.05;
    let frillTarget = 0.22;
    let lunge = 0;
    if (rig.act.name === 'roar' || rig.act.name === 'attack') {
      const p = actP(rig), e = bump(p);
      neckRX = -0.5 - 0.38 * e; headRX = 0.5 - 0.25 * e; jawOpen = 0.03 + 0.72 * e;
      headRY = Math.sin(p * 46) * 0.06 * e;
      frillTarget = 0.22 + 0.85 * Math.min(1, p * 2.2);
      lunge = rig.act.name === 'attack' ? 0.3 * e : 0;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -0.5 + 1.2 * e; headRX = 0.5 - 0.6 * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 15)) * 0.33 * e;
    }
    frill.scale.setScalar(lerp(frill.scale.x, frillTarget, 1 - Math.exp(-12 * dt)));
    neck.rotation.x = neckRX; head.rotation.x = headRX; head.rotation.y = headRY; jaw.rotation.x = jawOpen;
    body.position.z = lunge;
    if (state.exhausted) {
      body.position.y = bodyBaseY - 0.45;
      legs[0].knee.rotation.x = 1.3; legs[1].knee.rotation.x = 1.3;
      g.rotation.z = lerp(g.rotation.z, 0.24, 1 - Math.exp(-4 * dt));
      neck.rotation.x = 0.5; head.rotation.x = 0.1; jaw.rotation.x = 0.25;
      frill.scale.setScalar(0.22);
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   해양 생물 4종 — 몸 중심이 원점(y=0)이고 +Z가 정면
   ══════════════════════════════════════════════════════ */
function addTeethRow(parent, { z0, z1, x0, x1, y0, y1, n, size = 0.07, dir = -1, mat }) {
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const z = lerp(z0, z1, t), x = lerp(x0, x1, t), y = lerp(y0, y1, t);
    const s = size * (12 / (12 + i * 1.3));
    for (const sx of [x, -x]) {
      const c = addMesh(parent, new THREE.ConeGeometry(s * 0.55, s * 2.1, 5), mat, sx, y, z);
      c.rotation.x = dir < 0 ? Math.PI : 0;
    }
  }
}

function makeFlipper(parent, { x, y, z, len, width, thick = 0.1, side, color, kind, drop = 0, sweep = 0 }) {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  parent.add(grp);
  const m = addMesh(grp, unitSphereGeo(), colMat(kind, color), side * len * 0.46, drop, -sweep);
  m.scale.set(len / 2, thick, width / 2);
  m.rotation.y = side * 0.22;
  return grp;
}

function finMesh(color, kind, pts, depth = 0.12) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p.length === 4) shape.quadraticCurveTo(p[0], p[1], p[2], p[3]); else shape.lineTo(p[0], p[1]);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 6 });
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(-Math.PI / 2); // shape x → world +z
  return new THREE.Mesh(geo, texMat(color, kind, { roughness: 0.72, side: THREE.DoubleSide, emissive: 0x000000 }));
}

function buildMosa() {
  const g = new THREE.Group();
  const kind = 'mottle';
  const top = rgb(54, 88, 122), belly = rgb(202, 216, 210), dark = rgb(38, 66, 96);
  const body = new THREE.Group(); g.add(body);
  slimTorso(bodyMesh(body, [
    { z: -3.2, y: 0, rx: 0.22, ry: 0.28, top, belly },
    { z: -2.2, y: 0.02, rx: 0.55, ry: 0.62, top, belly },
    { z: -1.0, y: 0.05, rx: 0.82, ry: 0.86, top, belly },
    { z: 0.2, y: 0.06, rx: 0.9, ry: 0.95, top: dark, belly },
    { z: 1.3, y: 0.05, rx: 0.72, ry: 0.78, top, belly },
    { z: 2.1, y: 0.03, rx: 0.5, ry: 0.52, top, belly },
    { z: 2.6, y: 0.02, rx: 0.34, ry: 0.34, top, belly },
  ], kind, 14), 0.82, 0.86);
  const tail = tailChain(body, { x: 0, y: 0.0, z: -3.05, lens: [1.1, 1.05, 1.0, 0.9, 0.8, 0.7], r0: 0.46, r1: 0.07, kind, top, belly, flat: 0.78 });
  // 꼬리 세로 지느러미
  const fluke = finMesh(0x3a5f88, 'wing', [[0.55, 0.15], [-0.85, 1.35], [-0.55, 0.1], [-0.9, -0.95], [-0.4, -0.6], [0.5, -0.15]], 0.1);
  fluke.position.set(0, 0, -0.55);
  tail[tail.length - 1].add(fluke);
  // 등 융기
  for (let i = 0; i < 3; i++) {
    const rd = addMesh(body, new THREE.ConeGeometry(0.2 - i * 0.03, 0.5 - i * 0.06, 4), colMat(kind, dark), 0, 0.86 - i * 0.02, -0.4 - i * 1.1);
    rd.rotation.y = Math.PI / 4; rd.scale.z = 0.4; rd.rotation.x = -0.3;
  }
  // 지느러미 4개
  const fl = [
    makeFlipper(body, { x: -0.72, y: -0.18, z: 0.95, len: 1.25, width: 0.62, side: -1, color: dark, kind, drop: -0.05, sweep: 0.15 }),
    makeFlipper(body, { x: 0.72, y: -0.18, z: 0.95, len: 1.25, width: 0.62, side: 1, color: dark, kind, drop: -0.05, sweep: 0.15 }),
    makeFlipper(body, { x: -0.58, y: -0.18, z: -1.05, len: 0.85, width: 0.46, side: -1, color: dark, kind, drop: -0.05, sweep: -0.1 }),
    makeFlipper(body, { x: 0.58, y: -0.18, z: -1.05, len: 0.85, width: 0.46, side: 1, color: dark, kind, drop: -0.05, sweep: -0.1 }),
  ];
  // 머리 & 긴 턱
  const head = new THREE.Group();
  head.position.set(0, 0.1, 2.5);
  body.add(head);
  bodyMesh(head, [
    { z: -0.15, y: 0.04, rx: 0.36, ry: 0.34, top: dark, belly },
    { z: 0.25, y: 0.06, rx: 0.34, ry: 0.3, top, belly },
    { z: 0.7, y: 0.04, rx: 0.26, ry: 0.22, top, belly },
    { z: 1.15, y: 0.02, rx: 0.19, ry: 0.16, top, belly },
    { z: 1.5, y: 0.0, rx: 0.1, ry: 0.09, top, belly },
  ], kind, 12);
  const jaw = new THREE.Group(); jaw.position.set(0, -0.17, 0.1); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.3, ry: 0.1, top: rgb(170, 184, 180), belly: rgb(200, 212, 206) },
    { z: 0.6, y: -0.01, rx: 0.22, ry: 0.08, top: rgb(170, 184, 180), belly: rgb(200, 212, 206) },
    { z: 1.25, y: -0.01, rx: 0.12, ry: 0.06, top: rgb(170, 184, 180), belly: rgb(200, 212, 206) },
  ], kind, 10);
  const teethMat = plainMat(0xf2ead4, { roughness: 0.35 });
  addTeethRow(head, { z0: 0.45, z1: 1.44, x0: 0.26, x1: 0.08, y0: -0.14, y1: -0.07, n: 8, size: 0.06, dir: -1, mat: teethMat });
  addTeethRow(jaw, { z0: 0.25, z1: 1.2, x0: 0.24, x1: 0.08, y0: 0.07, y1: 0.03, n: 7, size: 0.05, dir: 1, mat: teethMat });
  for (const s of [1, -1]) addMesh(head, unitSphereGeo(), plainMat(0x1c1a18, { roughness: 1 }), s * 0.07, 0.14, 1.4).scale.setScalar(0.045);
  addEyes(head, 0.3, 0.2, 0.42, 0.06, 0xf2c24a);

  const rig = makeRig(g, { speciesId: 'mosa', radius: 2.2, height: 1.9, seat: { x: 0, y: 0.92, z: -0.35 }, kind: 'marine', water: true });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const spd = 0.35 + gait * 0.65;
    body.position.y = Math.sin(time * 1.3) * 0.08;
    body.rotation.z = Math.sin(time * 1.4 + 0.5) * 0.05;
    body.rotation.x = Math.sin(time * 1.1) * 0.03;
    body.rotation.y = Math.sin(time * 2.2) * 0.07 * spd;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 2.6 * spd - i * 0.62) * (0.18 + i * 0.035);
    });
    fl.forEach((f, i) => {
      const ph = time * 2.4 * spd + (i < 2 ? 0 : Math.PI) + (i % 2 ? 0 : 0.3);
      f.rotation.z = (i % 2 ? 1 : -1) * Math.sin(ph) * 0.42;
      f.rotation.y = Math.sin(ph + 0.8) * 0.22;
    });
    let headRX = Math.sin(time * 1.2) * 0.04;
    let jawOpen = 0.05 + Math.max(0, Math.sin(time * 0.8)) * 0.05;
    let spin = 0;
    if (rig.act.name === 'roar' || rig.act.name === 'attack') {
      const p = actP(rig), e = bump(p);
      headRX = -0.3 * e;
      jawOpen = 0.05 + 0.72 * e;
      body.position.z = 0.35 * e;
      spin = Math.sin(p * Math.PI * 2) * 0.5;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      jawOpen = 0.06 + Math.abs(Math.sin(time * 13)) * 0.35 * e;
      headRX = 0.3 * e;
    }
    body.rotation.y += spin;
    head.rotation.x = headRX;
    jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      g.rotation.z = lerp(g.rotation.z, 0.32, 1 - Math.exp(-4 * dt));
      jaw.rotation.x = 0.25;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

function buildPlesio() {
  const g = new THREE.Group();
  const kind = 'mottle';
  const top = rgb(86, 162, 160), belly = rgb(214, 226, 214), dark = rgb(66, 132, 132);
  const body = new THREE.Group(); g.add(body);
  slimTorso(bodyMesh(body, [
    { z: -1.5, y: 0, rx: 0.18, ry: 0.2, top, belly },
    { z: -0.9, y: 0, rx: 0.55, ry: 0.5, top, belly },
    { z: -0.1, y: 0.02, rx: 0.82, ry: 0.72, top, belly },
    { z: 0.7, y: 0.02, rx: 0.78, ry: 0.7, top, belly },
    { z: 1.35, y: 0.02, rx: 0.5, ry: 0.48, top: dark, belly },
    { z: 1.6, y: 0.02, rx: 0.3, ry: 0.3, top, belly },
  ], kind, 14), 0.86, 0.88);
  const tail = tailChain(body, { x: 0, y: 0, z: -1.45, lens: [0.55, 0.5, 0.45], r0: 0.22, r1: 0.04, kind, top, belly, flat: 0.62 });
  // 꼬리 지느러미
  const tf = finMesh(0x3f7d7c, 'wing', [[0.25, 0.05], [-0.55, 0.5], [-0.35, 0.0], [-0.55, -0.45], [-0.1, -0.2], [0.25, -0.05]], 0.07);
  tf.position.set(0, 0, -0.35);
  tail[tail.length - 1].add(tf);
  const fl = [
    makeFlipper(body, { x: -0.68, y: -0.12, z: 0.8, len: 2.0, width: 0.72, thick: 0.09, side: -1, color: dark, kind, drop: -0.04, sweep: 0.2 }),
    makeFlipper(body, { x: 0.68, y: -0.12, z: 0.8, len: 2.0, width: 0.72, thick: 0.09, side: 1, color: dark, kind, drop: -0.04, sweep: 0.2 }),
    makeFlipper(body, { x: -0.56, y: -0.1, z: -0.95, len: 1.6, width: 0.6, thick: 0.08, side: -1, color: dark, kind, drop: -0.04, sweep: -0.15 }),
    makeFlipper(body, { x: 0.56, y: -0.1, z: -0.95, len: 1.6, width: 0.6, thick: 0.08, side: 1, color: dark, kind, drop: -0.04, sweep: -0.15 }),
  ];
  // 긴 목 체인
  const neckJoints = [];
  let cur = new THREE.Group();
  cur.position.set(0, 0.3, 1.5);
  cur.rotation.x = -0.62;
  body.add(cur);
  const NSEG = 7, SEG = 0.62;
  for (let i = 0; i < NSEG; i++) {
    const ra = lerp(0.34, 0.15, i / NSEG), rb = lerp(0.34, 0.15, (i + 1) / NSEG);
    cur.add(new THREE.Mesh(sweepGeometry([
      { z: -0.03, y: 0, rx: ra, ry: ra * 1.03, top, belly },
      { z: SEG * 0.5, y: 0, rx: (ra + rb) / 2, ry: (ra + rb) / 2 * 1.03, top, belly },
      { z: SEG, y: 0, rx: rb, ry: rb * 1.03, top, belly },
    ], 10, true), _skinCtx.bodyMat));
    neckJoints.push(cur);
    const nxt = new THREE.Group();
    nxt.position.set(0, 0, SEG);
    nxt.rotation.x = i === 0 ? 0.0 : 0.035;
    cur.add(nxt);
    cur = nxt;
  }
  const head = new THREE.Group();
  head.position.set(0, 0, SEG + 0.14);
  head.rotation.x = 0.66;
  cur.add(head);
  bodyMesh(head, [
    { z: -0.12, y: 0.02, rx: 0.2, ry: 0.21, top: dark, belly },
    { z: 0.15, y: 0.04, rx: 0.22, ry: 0.22, top, belly },
    { z: 0.45, y: 0.0, rx: 0.16, ry: 0.15, top, belly },
    { z: 0.68, y: -0.04, rx: 0.1, ry: 0.09, top, belly },
    { z: 0.78, y: -0.06, rx: 0.06, ry: 0.05, top, belly },
  ], kind, 12);
  const jaw = new THREE.Group(); jaw.position.set(0, -0.09, 0.08); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.15, ry: 0.06, top: rgb(200, 214, 200), belly: rgb(220, 230, 218) },
    { z: 0.36, y: -0.01, rx: 0.11, ry: 0.05, top: rgb(200, 214, 200), belly: rgb(220, 230, 218) },
    { z: 0.6, y: -0.01, rx: 0.06, ry: 0.035, top: rgb(200, 214, 200), belly: rgb(220, 230, 218) },
  ], kind, 8);
  const teethMat = plainMat(0xf2ead4, { roughness: 0.35 });
  addTeethRow(head, { z0: 0.2, z1: 0.66, x0: 0.16, x1: 0.06, y0: -0.07, y1: -0.05, n: 5, size: 0.04, dir: -1, mat: teethMat });
  addTeethRow(jaw, { z0: 0.1, z1: 0.55, x0: 0.13, x1: 0.05, y0: 0.035, y1: 0.02, n: 4, size: 0.032, dir: 1, mat: teethMat });
  addEyes(head, 0.17, 0.08, 0.25, 0.05, 0xf2c24a);

  const rig = makeRig(g, { speciesId: 'plesio', radius: 1.7, height: 2.6, seat: { x: 0, y: 0.78, z: -0.3 }, kind: 'marine', water: true });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const spd = 0.4 + gait * 0.6;
    body.position.y = Math.sin(time * 1.4) * 0.06;
    body.rotation.z = Math.sin(time * 1.5 + 0.4) * 0.045;
    body.rotation.x = Math.sin(time * 1.2) * 0.025;
    body.rotation.y = Math.sin(time * 2.0) * 0.04 * spd;
    tail.forEach((j, i) => { j.rotation.y = Math.sin(time * 2.4 * spd - i * 0.6) * 0.2; });
    fl.forEach((f, i) => {
      const front = i < 2, side = i % 2 ? 1 : -1;
      const ph = time * 2.2 * spd + (front ? 0 : Math.PI);
      f.rotation.y = Math.sin(ph) * (front ? 0.55 : 0.38);
      f.rotation.z = side * (Math.sin(ph + 1.3) * (front ? 0.34 : 0.22));
    });
    let sway = Math.sin(time * 1.1) * 0.06;
    let thrust = 0;
    let jawOpen = 0.04 + Math.max(0, Math.sin(time * 0.7)) * 0.04;
    if (rig.act.name === 'roar' || rig.act.name === 'attack') {
      const p = actP(rig), e = bump(p);
      thrust = e;
      jawOpen = 0.04 + 0.62 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      jawOpen = 0.05 + Math.abs(Math.sin(time * 13)) * 0.3 * e;
      thrust = e * 0.6;
    }
    neckJoints.forEach((j, i) => {
      const base = i === 0 ? -0.62 : 0.035;
      j.rotation.y = sway * (0.5 + i * 0.3);
      j.rotation.x = base + (i === 0 ? 0.36 * thrust + (rig.act.name === 'roar' ? -0.3 * thrust : 0) : -0.07 * thrust);
    });
    head.rotation.x = 0.66 - 0.4 * thrust + Math.sin(time * 1.0) * 0.04;
    jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      g.rotation.z = lerp(g.rotation.z, 0.3, 1 - Math.exp(-4 * dt));
      neckJoints[0].rotation.x = 0.2;
      jaw.rotation.x = 0.22;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

function buildMegalodon() {
  const g = new THREE.Group();
  const kind = 'rough';
  const top = rgb(98, 126, 150), belly = rgb(232, 238, 242), dark = rgb(72, 98, 122);
  const body = new THREE.Group(); g.add(body);
  slimTorso(bodyMesh(body, [
    { z: -2.6, y: 0, rx: 0.1, ry: 0.2, top, belly },
    { z: -1.9, y: 0, rx: 0.34, ry: 0.55, top, belly },
    { z: -1.0, y: 0, rx: 0.62, ry: 0.82, top, belly },
    { z: 0.0, y: 0, rx: 0.8, ry: 0.92, top: dark, belly },
    { z: 0.9, y: 0, rx: 0.74, ry: 0.86, top, belly },
    { z: 1.6, y: 0, rx: 0.54, ry: 0.62, top, belly },
    { z: 2.1, y: -0.02, rx: 0.3, ry: 0.36, top, belly },
    { z: 2.42, y: -0.04, rx: 0.12, ry: 0.14, top, belly },
  ], kind, 14), 0.84, 0.86);
  // 꼬리 (수직 꼬리지느러미 달린 체인)
  const tail = tailChain(body, { x: 0, y: 0, z: -2.5, lens: [0.7, 0.65, 0.55], r0: 0.36, r1: 0.08, kind, top, belly, flat: 1.15 });
  const cfin = finMesh(0x48627c, 'rough', [[0.5, 0.25], [-0.85, 1.5], [-0.9, 0.5], [-0.6, 0.0], [-0.8, -0.8], [-0.35, -0.55], [0.5, -0.2]], 0.12);
  cfin.position.set(0, 0, -0.5);
  tail[tail.length - 1].add(cfin);
  // 등지느러미
  const dorsal = finMesh(0x48627c, 'rough', [[0.55, 0], [-0.1, 1.25], [-0.55, 0]], 0.14);
  dorsal.position.set(0, 0.78, 0.2);
  body.add(dorsal);
  const dorsal2 = finMesh(0x48627c, 'rough', [[0.22, 0], [-0.05, 0.36], [-0.22, 0]], 0.1);
  dorsal2.position.set(0, 0.5, -1.25);
  body.add(dorsal2);
  // 가슴/배 지느러미
  const sideFins = [];
  for (const s of [1, -1]) {
    const grp = new THREE.Group();
    grp.position.set(s * 0.68, -0.26, 0.75);
    body.add(grp);
    const m = addMesh(grp, unitSphereGeo(), colMat(kind, dark), s * 0.82, -0.12, -0.3);
    m.scale.set(1.05, 0.08, 0.44);
    m.rotation.y = s * 0.5; m.rotation.z = -s * 0.28;
    sideFins.push({ grp, s });
    const pv = addMesh(body, unitSphereGeo(), colMat(kind, dark), s * 0.42, -0.38, -0.95);
    pv.scale.set(0.42, 0.06, 0.24); pv.rotation.y = s * 0.5;
  }
  // 아가미
  for (const s of [1, -1]) {
    for (let i = 0; i < 5; i++) {
      const gl = addMesh(body, new THREE.BoxGeometry(0.03, 0.34 - i * 0.02, 0.045), plainMat(0x2a3844, { roughness: 0.9 }), s * (0.72 - i * 0.025), -0.04, 1.18 - i * 0.085);
      gl.rotation.z = s * 0.1;
    }
  }
  // 입 & 이빨
  const teethMat = plainMat(0xf4eedc, { roughness: 0.3 });
  addTeethRow(body, { z0: 1.35, z1: 2.3, x0: 0.5, x1: 0.15, y0: -0.42, y1: -0.24, n: 8, size: 0.085, dir: -1, mat: teethMat });
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.5, 1.15);
  body.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.5, ry: 0.14, top: rgb(206, 214, 220), belly: rgb(228, 234, 240) },
    { z: 0.5, y: -0.02, rx: 0.4, ry: 0.12, top: rgb(206, 214, 220), belly: rgb(228, 234, 240) },
    { z: 0.95, y: -0.02, rx: 0.24, ry: 0.09, top: rgb(206, 214, 220), belly: rgb(228, 234, 240) },
  ], kind, 10);
  addTeethRow(jaw, { z0: 0.15, z1: 0.95, x0: 0.42, x1: 0.16, y0: 0.12, y1: 0.06, n: 7, size: 0.07, dir: 1, mat: teethMat });
  // 입 안 (붉은 목구멍)
  const mouthIn = addMesh(body, unitSphereGeo(), plainMat(0x7a2c2c, { roughness: 0.8 }), 0, -0.46, 1.72);
  mouthIn.scale.set(0.44, 0.14, 0.62);
  addEyes(body, 0.58, 0.14, 1.38, 0.06, 0x1a1a1a);

  const rig = makeRig(g, { speciesId: 'megalodon', radius: 2.0, height: 2.2, seat: { x: 0, y: 0.84, z: -0.42 }, kind: 'marine', water: true });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const spd = 0.45 + gait * 0.75;
    body.position.y = Math.sin(time * 1.6) * 0.05;
    body.rotation.x = Math.sin(time * 1.3) * 0.025;
    body.rotation.z = Math.sin(time * 1.8 + 0.4) * 0.04;
    body.rotation.y = Math.sin(time * 3.0 * spd) * 0.075;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 3.4 * spd - i * 0.7) * (0.24 + i * 0.1);
    });
    sideFins.forEach(({ grp, s }) => {
      grp.rotation.z = -s * (0.1 + Math.sin(time * 1.8) * 0.1);
      grp.rotation.y = Math.sin(time * 1.8 + 0.8) * 0.1;
    });
    let jawOpen = 0.06 + Math.max(0, Math.sin(time * 0.7)) * 0.05;
    let lunge = 0, thrash = 0;
    if (rig.act.name === 'roar' || rig.act.name === 'attack') {
      const p = actP(rig), e = bump(p);
      jawOpen = 0.06 + 0.72 * e;
      lunge = 0.55 * e;
      thrash = e;
      body.rotation.y += Math.sin(p * 30) * 0.12 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      jawOpen = 0.06 + Math.abs(Math.sin(time * 13)) * 0.32 * e;
    }
    body.position.z = lunge;
    tail.forEach((j, i) => { j.rotation.y += Math.sin(time * 14 - i) * 0.14 * thrash; });
    jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      g.rotation.z = lerp(g.rotation.z, 0.35, 1 - Math.exp(-4 * dt));
      jaw.rotation.x = 0.25;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

function buildArchelon() {
  const g = new THREE.Group();
  const kind = 'rough';
  const top = rgb(96, 114, 86), belly = rgb(214, 200, 158), dark = rgb(72, 90, 66);
  const body = new THREE.Group(); g.add(body);
  // 등껍질
  const shellMat = texMat(0x5c6e4e, 'armor', { roughness: 0.7 });
  const shell = addMesh(body, unitSphereGeo(), shellMat, 0, 0.25, 0);
  shell.scale.set(1.68, 0.78, 2.02);
  const rim = addMesh(body, unitSphereGeo(), colMat(kind, rgb(150, 164, 126)), 0, 0.08, 0);
  rim.scale.set(1.8, 0.24, 2.15);
  const plastron = addMesh(body, unitSphereGeo(), colMat(kind, belly), 0, -0.26, 0);
  plastron.scale.set(1.52, 0.44, 1.86);
  // 껍질 융기 줄
  for (let r = -1; r <= 1; r++) {
    for (let i = 0; i < 5; i++) {
      const z = lerp(-1.4, 1.4, i / 4);
      const x = r * 0.62 * Math.cos(z / 2.2);
      const y = 0.25 + 0.78 * Math.sqrt(Math.max(0.05, 1 - (x / 1.68) ** 2 - (z / 2.02) ** 2)) + 0.02;
      const b = addMesh(body, unitSphereGeo(), colMat(kind, dark), x, y, z);
      b.scale.set(0.2, 0.07, 0.26);
    }
  }
  // 앞/뒤 물갈퀴
  const fl = [
    makeFlipper(body, { x: -1.25, y: 0.02, z: 0.72, len: 2.5, width: 0.86, thick: 0.1, side: -1, color: dark, kind, drop: -0.02, sweep: 0.25 }),
    makeFlipper(body, { x: 1.25, y: 0.02, z: 0.72, len: 2.5, width: 0.86, thick: 0.1, side: 1, color: dark, kind, drop: -0.02, sweep: 0.25 }),
    makeFlipper(body, { x: -1.02, y: -0.02, z: -0.98, len: 1.3, width: 0.6, thick: 0.08, side: -1, color: dark, kind, drop: -0.02, sweep: -0.2 }),
    makeFlipper(body, { x: 1.02, y: -0.02, z: -0.98, len: 1.3, width: 0.6, thick: 0.08, side: 1, color: dark, kind, drop: -0.02, sweep: -0.2 }),
  ];
  // 꼬리
  const tail = addMesh(body, new THREE.ConeGeometry(0.16, 0.6, 7), colMat(kind, dark), 0, -0.08, -2.15);
  tail.rotation.x = -Math.PI / 2 + 0.15;
  // 목 & 머리
  const headG = new THREE.Group();
  headG.position.set(0, 0.16, 1.86);
  body.add(headG);
  bodyMesh(headG, [
    { z: -0.3, y: 0, rx: 0.34, ry: 0.3, top, belly },
    { z: 0.15, y: 0.04, rx: 0.32, ry: 0.3, top, belly },
    { z: 0.5, y: 0.05, rx: 0.32, ry: 0.3, top: dark, belly },
    { z: 0.82, y: 0.02, rx: 0.27, ry: 0.24, top, belly },
    { z: 1.05, y: -0.04, rx: 0.17, ry: 0.15, top, belly },
    { z: 1.16, y: -0.06, rx: 0.09, ry: 0.08, top, belly },
  ], kind, 12);
  // 부리
  const beakMat = plainMat(0xd8c898, { roughness: 0.5 });
  const beak = addMesh(headG, new THREE.ConeGeometry(0.14, 0.3, 6), beakMat, 0, -0.05, 1.25);
  beak.rotation.x = Math.PI / 2 + 0.15;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.14, 0.72); headG.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.22, ry: 0.075, top: rgb(206, 190, 148), belly: rgb(216, 200, 158) },
    { z: 0.36, y: -0.01, rx: 0.15, ry: 0.06, top: rgb(206, 190, 148), belly: rgb(216, 200, 158) },
  ], kind, 8);
  addMesh(jaw, new THREE.ConeGeometry(0.09, 0.2, 6), beakMat, 0, 0.0, 0.44).rotation.x = Math.PI / 2;
  addEyes(headG, 0.26, 0.1, 0.78, 0.055, 0x2a2418);

  const rig = makeRig(g, { speciesId: 'archelon', radius: 1.9, height: 1.8, seat: { x: 0, y: 1.02, z: -0.15 }, kind: 'marine', water: true });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const spd = 0.4 + gait * 0.6;
    body.position.y = Math.sin(time * 1.3) * 0.06;
    body.rotation.z = Math.sin(time * 1.5 + 0.3) * 0.05;
    body.rotation.x = Math.sin(time * 1.1) * 0.03;
    fl.forEach((f, i) => {
      const front = i < 2, side = i % 2 ? 1 : -1;
      const ph = time * 2.0 * spd + (front ? 0 : 0.7);
      if (front) {
        f.rotation.z = side * (0.1 + Math.sin(ph) * 0.48);
        f.rotation.y = Math.sin(ph + 1.2) * 0.42;
      } else {
        f.rotation.z = side * (0.06 + Math.sin(ph) * 0.14);
        f.rotation.y = -Math.sin(time * 1.4 * spd) * 0.22;
      }
    });
    let headRX = Math.sin(time * 1.1) * 0.04;
    let jawOpen = 0.04;
    let spin = 0, lunge = 0;
    if (rig.act.name === 'roar' || rig.act.name === 'attack') {
      const p = actP(rig), e = bump(p);
      headRX = -0.35 * e;
      jawOpen = 0.04 + 0.6 * e;
      lunge = 0.3 * e;
      spin = Math.sin(p * Math.PI * 2) * 0.45;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      jawOpen = 0.05 + Math.abs(Math.sin(time * 12)) * 0.3 * e;
      headRX = 0.25 * e;
    }
    headG.rotation.x = headRX;
    headG.position.z = 1.86 + lunge;
    jaw.rotation.x = jawOpen;
    body.rotation.y = spin;
    if (state.exhausted) {
      g.rotation.z = lerp(g.rotation.z, 0.28, 1 - Math.exp(-4 * dt));
      jaw.rotation.x = 0.2;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-5 * dt));
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   가족형 파라미터 빌더 (신규 21종)
   ══════════════════════════════════════════════════════ */
function stdLens(total, n) { const a = []; for (let i = 0; i < n; i++) a.push(total / n); return a; }

function buildTheropod(cfg) {
  const S = cfg.S, bulk = cfg.bulk || 1;
  const kind = cfg.kind || 'stripes';
  const top = cfg.colors.top, belly = cfg.colors.belly, dark = cfg.colors.dark || top;
  const g = new THREE.Group();
  const body = new THREE.Group(); g.add(body);
  const baseRings = [
    [-0.62, 1.03, 0.17, 0.19], [-0.38, 1.03, 0.27, 0.31], [-0.08, 1.04, 0.31, 0.37],
    [0.26, 1.06, 0.30, 0.36], [0.54, 1.1, 0.25, 0.3], [0.8, 1.16, 0.17, 0.21],
  ];
  slimTorso(bodyMesh(body, baseRings.map(([z, y, rx, ry], i) => ({ z: z * S, y: y * S, rx: rx * S * bulk, ry: ry * S * bulk, top: i % 2 ? top : dark, belly })), kind, 12), cfg.girth ?? 1, cfg.girthH ?? (cfg.girth ? 1 - (1 - cfg.girth) * 0.9 : 1));

  const nTail = cfg.tailSegs || 5;
  const tailTotal = (cfg.tailLen || 2.3) * S;
  const tail = tailChain(body, { x: 0, y: 1.05 * S, z: -0.55 * S, lens: stdLens(tailTotal, nTail), r0: 0.18 * S * bulk, r1: 0.03 * S, kind, top, belly });
  const crestColorHex = cfg.crestColor ?? 0xb23a2a;
  const fMat = plainMat(crestColorHex, { roughness: 0.85, side: THREE.DoubleSide });
  if (cfg.feathers) {
    for (let i = 0; i < 3; i++) {
      const f = addMesh(tail[tail.length - 1], new THREE.ConeGeometry(0.035 * S, 0.42 * S, 5), fMat, (i - 1) * 0.06 * S, 0.03 * S + i * 0.02 * S, -(tailTotal / nTail) * 0.8);
      f.rotation.x = -1.9; f.rotation.z = (i - 1) * 0.3;
    }
  }
  // 20261225a: 등 가시 능선 (인도미누스 렉스 — 몸통과 꼬리를 따라 솟은 가시)
  if (cfg.dorsalSpikes) {
    const dsMat = plainMat(cfg.spikeColor ?? 0xd8d4c8, { roughness: 0.5 });
    const dsLen = (cfg.dorsalSpikes === true ? 0.34 : cfg.dorsalSpikes) * S;
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const z = lerp(-0.5 * S, 0.72 * S, t);
      const y = (1.34 + 0.07 * Math.sin(t * Math.PI)) * S * bulk;
      const sp = addMesh(body, new THREE.ConeGeometry(0.055 * S, dsLen * (0.72 + 0.28 * Math.sin(t * Math.PI)), 5), dsMat, 0, y, z);
      sp.rotation.x = -0.34; sp.scale.z = 0.42;
    }
    tail.forEach((j, i) => {
      if (i > 3) return;
      const sp = addMesh(j, new THREE.ConeGeometry(0.05 * S, dsLen * (0.68 - i * 0.09), 5), dsMat, 0, 0.16 * S * bulk, -(tailTotal / nTail) * 0.45);
      sp.rotation.x = -0.52; sp.scale.z = 0.42;
    });
  }
  // 20261225a: 꼬리 가시깃·독침 꼬리 (스콜피오스 렉스)
  if (cfg.tailQuills) {
    const qMat = plainMat(cfg.quillColor ?? 0x2f2620, { roughness: 0.45 });
    tail.forEach((j, i) => {
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + i * 0.55;
        const q = addMesh(j, new THREE.ConeGeometry(0.038 * S, (0.34 - i * 0.022) * S, 5), qMat, Math.cos(a) * 0.1 * S, Math.sin(a) * 0.1 * S + 0.05 * S, -(tailTotal / nTail) * 0.5);
        q.rotation.z = -Math.cos(a) * 1.1; q.rotation.x = -0.55 - Math.sin(a) * 0.5;
      }
    });
    if (cfg.stinger) {
      const last = tail[tail.length - 1];
      const lastLen = tailTotal / nTail;
      const st1 = addMesh(last, new THREE.ConeGeometry(0.075 * S, 0.42 * S, 6), qMat, 0, 0.12 * S, -lastLen * 0.75);
      st1.rotation.x = -1.15;
      const st2 = addMesh(last, new THREE.ConeGeometry(0.045 * S, 0.34 * S, 6), qMat, 0, 0.42 * S, -lastLen * 0.95);
      st2.rotation.x = -0.25;
    }
  }
  // 등 융기(바리오닉스 등) / 작은 돛
  if (cfg.spineRidge) {
    for (let i = 0; i < 6; i++) {
      const z = lerp(-0.45 * S, 0.7 * S, i / 5);
      const y = (1.04 + 0.37 * Math.max(0, Math.sin(((i / 5) * 0.8 + 0.1) * Math.PI))) * S * bulk;
      const sp = addMesh(body, new THREE.ConeGeometry(0.06 * S, (cfg.spineRidge === true ? 0.3 : cfg.spineRidge) * S, 4), colMat(kind, dark), 0, y - 0.02 * S, z);
      sp.rotation.y = Math.PI / 4; sp.scale.z = 0.4;
    }
  }
  // 20261227a: 낮은 아치형 등 돛 (바리오닉스) — 스피노와 같은 벌집 무늬 텍스처
  if (cfg.sail) {
    const sf = cfg.sail;
    const z0 = (sf.z0 ?? -0.62) * S, z1 = (sf.z1 ?? 0.74) * S;
    const hAt = (t) => (sf.h ?? 0.42) * S * Math.pow(Math.max(0, Math.sin(Math.PI * clamp(t, 0, 1))), 0.5) * (0.86 + 0.14 * Math.cos((t - 0.48) * 4.6)) * (0.94 + 0.06 * Math.abs(Math.cos(t * Math.PI * 5))) + 0.01 * S;
    buildArcSail(body, { z0, z1, baseAt: () => 1.39 * S * bulk, hAt, key: sf.key || 'baryonyx', rays: 7, rayColor: sf.rayColor ?? 0x2a3a34, samples: 22, scaleS: S });
  }
  const tilt = cfg.neckTilt ?? 0.62;
  const neckEl = cfg.neck || 1;
  const neck = new THREE.Group();
  neck.position.set(0, 1.18 * S, 0.72 * S);
  neck.rotation.x = -tilt;
  body.add(neck);
  const neckLen = 0.56 * S * neckEl;
  bodyMesh(neck, cfg.neckSegs ? Array.from({ length: cfg.neckSegs + 1 }, (_, i) => {
    const t = i / cfg.neckSegs;
    return { z: lerp(-0.05 * S, neckLen, t), y: lerp(-0.02, 0.05, t) * S, rx: lerp(0.17, 0.125, t) * S * bulk, ry: lerp(0.19, 0.14, t) * S * bulk, top, belly };
  }) : [
    { z: -0.05 * S, y: -0.02 * S, rx: 0.17 * S * bulk, ry: 0.19 * S * bulk, top, belly },
    { z: neckLen, y: 0.05 * S, rx: 0.125 * S * bulk, ry: 0.14 * S * bulk, top, belly },
  ], kind, 10);
  if (cfg.feathers) {
    for (let i = 0; i < 4; i++) {
      const f = addMesh(neck, new THREE.ConeGeometry(0.03 * S, 0.26 * S, 5), fMat, 0, 0.17 * S * bulk - i * 0.01 * S, 0.12 * S + i * 0.09 * S * neckEl);
      f.rotation.x = 2.3;
    }
  }
  const hs = S * (cfg.head || 1) * (bulk * 0.45 + 0.55);
  const sn = cfg.snout || 1;
  const head = new THREE.Group();
  head.position.set(0, 0.05 * S, neckLen);
  head.rotation.x = cfg.headTilt ?? tilt;
  neck.add(head);
  bodyMesh(head, [
    { z: -0.1 * hs, y: 0.02 * hs, rx: 0.15 * hs, ry: 0.15 * hs, top, belly },
    { z: 0.1 * hs, y: 0.035 * hs, rx: 0.16 * hs, ry: 0.16 * hs, top, belly },
    { z: 0.3 * hs * sn, y: 0.01 * hs, rx: 0.125 * hs, ry: 0.115 * hs, top, belly },
    { z: 0.52 * hs * sn, y: -0.01 * hs, rx: 0.095 * hs, ry: 0.08 * hs, top, belly },
    { z: 0.66 * hs * sn, y: -0.025 * hs, rx: 0.06 * hs, ry: 0.05 * hs, top, belly },
  ], kind, 12);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.085 * hs, 0.05 * hs);
  head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: -0.01 * hs, rx: 0.115 * hs, ry: 0.055 * hs, top: belly, belly },
    { z: 0.3 * hs * sn, y: -0.02 * hs, rx: 0.09 * hs, ry: 0.045 * hs, top: belly, belly },
    { z: 0.58 * hs * sn, y: -0.03 * hs, rx: 0.055 * hs, ry: 0.035 * hs, top: belly, belly },
  ], kind, 8);
  const boneMat = plainMat(cfg.hornColor ?? 0xe6d8b8, { roughness: 0.42 });
  if (cfg.beak) {
    const bk = plainMat(cfg.beakColor ?? 0x3f382e, { roughness: 0.45 });
    addMesh(head, new THREE.ConeGeometry(0.085 * hs, 0.3 * hs, 6), bk, 0, -0.04 * hs, 0.78 * hs * sn).rotation.x = Math.PI / 2;
    addMesh(jaw, new THREE.ConeGeometry(0.06 * hs, 0.24 * hs, 6), bk, 0, -0.02 * hs, 0.68 * hs * sn).rotation.x = Math.PI / 2;
  } else {
    const teethMat = plainMat(0xf4ecd8, { roughness: 0.35 });
    addTeeth(head, { z0: 0.22 * hs * sn, z1: 0.58 * hs * sn, yTop: -0.06 * hs, yBot: -0.045 * hs, rows: 1, perRow: 6, size: 0.042 * hs * (cfg.teeth || 1), dir: -1, mat: teethMat, xAt: () => 0.09 * hs });
    addTeeth(jaw, { z0: 0.12 * hs * sn, z1: 0.5 * hs * sn, yTop: 0.025 * hs, yBot: 0.012 * hs, rows: 1, perRow: 5, size: 0.032 * hs * (cfg.teeth || 1), dir: 1, mat: teethMat, xAt: () => 0.075 * hs });
  }
  addEyes(head, 0.13 * hs, 0.085 * hs, 0.2 * hs, 0.045 * hs);
  if (cfg.crest === 'feathers') {
    for (let i = 0; i < 4; i++) {
      const f = addMesh(head, new THREE.ConeGeometry(0.045 * hs, 0.38 * hs, 5), fMat, (i % 2 ? 0.055 : -0.055) * hs, 0.19 * hs, -0.02 * hs - i * 0.055 * hs);
      f.rotation.x = -0.95 - i * 0.08; f.rotation.z = (i % 2 ? -1 : 1) * 0.28;
    }
  } else if (cfg.crest === 'ridge') {
    const rm = colMat(kind, cfg.ridgeColor ?? dark);
    for (let i = 0; i < 3; i++) {
      const rdg = addMesh(head, capsuleGeo(0.16, 0.035 * hs), rm, 0, (0.17 - i * 0.02) * hs, (0.04 + i * 0.14) * hs);
      rdg.rotation.x = Math.PI / 2 - 0.12;
    }
    for (const s of [1, -1]) {
      const h = addMesh(head, new THREE.ConeGeometry(0.05 * hs, 0.22 * hs, 5), rm, s * 0.13 * hs, 0.19 * hs, 0.06 * hs);
      h.rotation.x = -0.5; h.rotation.z = -s * 0.4;
    }
  } else if (cfg.crest === 'fan') {
    for (let i = 0; i < 5; i++) {
      const a = -0.6 + (i / 4) * 1.2;
      const f = addMesh(head, new THREE.ConeGeometry(0.05 * hs, 0.34 * hs, 5), fMat, Math.sin(a) * 0.06 * hs, 0.2 * hs, -0.02 * hs - Math.cos(a) * 0.03 * hs);
      f.rotation.x = -0.55 - Math.cos(a) * 0.5; f.rotation.z = -Math.sin(a) * 0.7; f.scale.x = 0.45;
    }
  } else if (cfg.crest === 'helm') {
    for (const s of [1, -1]) {
      const h = addMesh(head, new THREE.ConeGeometry(0.075 * hs, 0.56 * hs, 6), boneMat, s * 0.14 * hs, 0.24 * hs, 0.04 * hs);
      h.rotation.x = -0.45; h.rotation.z = -s * 0.42;
      const b = addMesh(head, unitSphereGeo(), colMat(kind, dark), s * 0.12 * hs, 0.2 * hs, -0.05 * hs);
      b.scale.set(0.1 * hs, 0.07 * hs, 0.16 * hs);
    }
  } else if (cfg.crest === 'browHorns') {
    for (const s of [1, -1]) {
      const h = addMesh(head, new THREE.ConeGeometry(0.045 * hs, 0.2 * hs, 5), boneMat, s * 0.14 * hs, 0.196 * hs, 0.2 * hs);
      h.rotation.x = -0.6; h.rotation.z = -s * 0.3;
    }
  } else if (cfg.crest === 'cerato') {
    // 20261225a: 케라토사우루스 — 코 위 뚜렷한 뿔 + 눈 위 볏
    const hMat = plainMat(cfg.hornColor ?? 0xe2d6ba, { roughness: 0.42 });
    const nose = addMesh(head, new THREE.ConeGeometry(0.075 * hs, 0.36 * hs, 7), hMat, 0, 0.17 * hs, 0.56 * hs * sn);
    nose.rotation.x = 0.34;
    for (const s of [1, -1]) {
      const r1 = addMesh(head, capsuleGeo(0.3 * hs, 0.045 * hs), hMat, s * 0.12 * hs, 0.21 * hs, 0.16 * hs);
      r1.rotation.x = Math.PI / 2 + 0.18; r1.rotation.z = -s * 0.15;
      const r2 = addMesh(head, new THREE.ConeGeometry(0.035 * hs, 0.16 * hs, 5), hMat, s * 0.13 * hs, 0.25 * hs, 0.05 * hs);
      r2.rotation.x = -0.9;
    }
  } else if (cfg.crest === 'quills') {
    // 20261225a: 인도랩터·스콜피오스 렉스 — 뒤통수 깃털 가시
    const qMat = plainMat(cfg.quillColor ?? 0x2a2420, { roughness: 0.6 });
    const qMat2 = plainMat(cfg.crestColor ?? 0xd0a23c, { roughness: 0.6 });
    for (let i = 0; i < 6; i++) {
      const q = addMesh(head, new THREE.ConeGeometry(0.03 * hs, (0.46 - i * 0.03) * hs, 5), i % 2 ? qMat2 : qMat, (i % 2 ? 0.06 : -0.06) * hs, 0.2 * hs, (0.06 - i * 0.05) * hs);
      q.rotation.x = -1.15 - i * 0.06; q.rotation.z = (i % 2 ? -1 : 1) * 0.3;
    }
  } else if (cfg.crest === 'crown') {
    // 20261225a: 스티기몰로크 — 돔 머리 뒤로 솟은 긴 뿔 왕관
    const domeMat = plainMat(cfg.domeColor ?? 0x8a6a44, { roughness: 0.55 });
    const dm = addMesh(head, unitSphereGeo(), domeMat, 0, 0.16 * hs, 0.02 * hs);
    dm.scale.set(0.2 * hs, 0.15 * hs, 0.25 * hs);
    for (let i = 0; i < 7; i++) {
      const a = -1.2 + (i / 6) * 2.4;
      const h = addMesh(head, new THREE.ConeGeometry(0.055 * hs, (0.58 + Math.cos(a) * 0.1) * hs, 6), boneMat, Math.sin(a) * 0.18 * hs, 0.2 * hs + Math.cos(a) * 0.03 * hs, -0.1 * hs);
      h.rotation.x = -1.3; h.rotation.z = a * 0.75;
    }
    for (const s of [1, -1]) {
      const b = addMesh(head, unitSphereGeo(), domeMat, s * 0.1 * hs, 0.22 * hs, 0.16 * hs);
      b.scale.set(0.08 * hs, 0.06 * hs, 0.1 * hs);
    }
  } else if (cfg.crest === 'helmCrest') {
    // 20261225a: 코리토사우루스 — 반원형 투구 모양 머리 볏
    const cR = 0.34 * hs;
    const shape = new THREE.Shape();
    shape.moveTo(-cR * 1.05, 0);
    shape.quadraticCurveTo(-cR * 0.9, cR * 0.95, -cR * 0.12, cR * 1.02);
    shape.quadraticCurveTo(cR * 0.72, cR * 0.92, cR * 0.95, 0);
    shape.lineTo(-cR * 1.05, 0);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.09 * hs, bevelEnabled: true, bevelThickness: 0.025 * hs, bevelSize: 0.03 * hs, bevelSegments: 2, curveSegments: 8 });
    geo.translate(0, 0, -0.045 * hs);
    const cm = addMesh(head, geo, texMat(cfg.crestColor ?? 0xc8582e, 'frill', { roughness: 0.65, side: THREE.DoubleSide }), 0, 0.11 * hs, 0.06 * hs);
    cm.rotation.y = -Math.PI / 2;
  }
  // 앞발
  const arms = [];
  const armLen = (cfg.armLen ?? 0.3) * S;
  const armR = 0.065 * S * (bulk * 0.4 + 0.6);
  const clawLen = (cfg.clawLen ?? 0.15) * S;
  const armBase = cfg.armBase ?? -0.85;
  const clawMat2 = plainMat(cfg.clawColor ?? 0xe6d6b0, { roughness: 0.42 });
  for (const s of [1, -1]) {
    const sh = new THREE.Group();
    sh.position.set(s * 0.23 * S * bulk, 1.0 * S, 0.5 * S);
    sh.rotation.x = armBase; sh.rotation.z = s * 0.25;
    body.add(sh);
    addMesh(sh, capsuleGeo(armLen, armR), colMat(kind, top), 0, -armLen / 2, 0);
    const el = new THREE.Group(); el.position.y = -armLen; el.rotation.x = -0.95; sh.add(el);
    addMesh(el, capsuleGeo(armLen * 0.85, armR * 0.78), colMat(kind, belly), 0, -armLen * 0.42, 0);
    for (let k = 0; k < 3; k++) {
      const cl = addMesh(el, new THREE.ConeGeometry(armR * 0.34, clawLen, 5), clawMat2, (k - 1) * armR * 0.55, -armLen * 0.86 - clawLen * 0.35, 0.02 * S);
      cl.rotation.x = Math.PI - 0.5;
    }
    arms.push({ sh, el });
  }
  // 20261225a: 앞다리 깃털 (피로랩터 — 붉은 날개깃)
  if (cfg.armFeathers) {
    for (const a of arms) {
      for (let i = 0; i < 4; i++) {
        const f = addMesh(a.el, new THREE.ConeGeometry(0.035 * S, (0.3 + i * 0.07) * S, 5), fMat, (i % 2 ? 1 : -1) * 0.03 * S, -armLen * 0.35 - i * 0.05 * S, -0.06 * S - i * 0.02 * S);
        f.rotation.x = -2.2; f.rotation.z = (i % 2 ? -1 : 1) * 0.25;
      }
    }
  }
  // 다리
  const legColor = cfg.colors.leg || top;
  const legL = buildLeg(body, { x: -0.27 * S * bulk, y: 0.96 * S, z: 0, upperLen: 0.42 * S, upperR: 0.16 * S * bulk, lowerLen: 0.48 * S, lowerR: 0.115 * S * bulk, footLen: 0.38 * S, footR: 0.095 * S * bulk, footH: 0.07 * S, kind, color: legColor, colorLower: top, footColor: top, clawColor: 0xf0e8d4, side: -1, sickle: !!cfg.sickle });
  const legR = buildLeg(body, { x: 0.27 * S * bulk, y: 0.96 * S, z: 0, upperLen: 0.42 * S, upperR: 0.16 * S * bulk, lowerLen: 0.48 * S, lowerR: 0.115 * S * bulk, footLen: 0.38 * S, footR: 0.095 * S * bulk, footH: 0.07 * S, kind, color: legColor, colorLower: top, footColor: top, clawColor: 0xf0e8d4, side: 1, sickle: !!cfg.sickle });

  const rig = makeRig(g, {
    speciesId: cfg.id, radius: Math.max(0.45, 0.85 * S * (bulk * 0.5 + 0.5)), height: 1.75 * S,
    seat: cfg.seat || { x: 0, y: 1.33 * S * (bulk * 0.25 + 0.75), z: -0.08 * S }, kind: 'biped',
    saddleHint: { halfW: 0.31 * S * bulk * (cfg.girth ?? 1), topY: 1.4 * S * bulk, bottomY: 0.68 * S * bulk },
  });
  const cadence = clamp(1.05 / Math.pow(S, 0.45), 0.5, 2.3);
  const bodyBase = 0;
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase;
    rig.phase += dt * (2.4 + gait * 10.5) * cadence;
    const s = Math.sin(ph), c = Math.cos(ph);
    const amp = (cfg.stride ?? 0.68) * gait;
    legL.hip.rotation.x = s * amp; legR.hip.rotation.x = -s * amp;
    legL.knee.rotation.x = 0.2 + Math.max(0, -c) * 0.95 * gait; legR.knee.rotation.x = 0.2 + Math.max(0, c) * 0.95 * gait;
    legL.ankle.rotation.x = -0.15 - Math.max(0, -s) * 0.35 * gait; legR.ankle.rotation.x = -0.15 - Math.max(0, s) * 0.35 * gait;
    body.position.y = bodyBase + Math.sin(ph * 2) * 0.035 * S * gait + Math.sin(time * 2.2) * 0.012 * S * (1 - gait);
    body.rotation.x = 0.04 + Math.sin(ph * 2) * 0.025 * gait;
    tail.forEach((j, i) => {
      j.rotation.y = Math.sin(time * 2.0 - i * 0.55) * (0.07 + gait * 0.03);
      j.rotation.x = Math.sin(time * 1.6 - i * 0.5) * 0.025 + (i === 0 ? 0.03 : 0.01);
    });
    arms[0].sh.rotation.x = armBase + Math.sin(time * 1.8) * 0.08;
    arms[1].sh.rotation.x = armBase + Math.sin(time * 1.8 + 1.1) * 0.08;
    let neckRX = -tilt + Math.sin(time * 1.4) * 0.05 + Math.sin(ph * 2) * 0.03 * gait;
    let headRX = (cfg.headTilt ?? tilt) + Math.sin(time * 1.1 + 0.6) * 0.04;
    let jawOpen = 0.15 + Math.max(0, Math.sin(time * 0.7)) * 0.05;
    let headRY = Math.sin(time * 0.6) * 0.16 * (1 - gait);
    let lunge = 0;
    if (rig.act.name === 'roar') {
      const p = actP(rig), e = bump(p);
      neckRX = -tilt - 0.5 * e; headRX = (cfg.headTilt ?? tilt) - 0.35 * e; jawOpen = 0.04 + 0.72 * e;
      headRY = Math.sin(p * 46) * 0.06 * e; body.rotation.x = 0.04 - 0.12 * e;
    } else if (rig.act.name === 'attack') {
      const p = actP(rig), e = bump(Math.min(1, p * 1.25));
      neckRX = -tilt - 0.25 * e + 0.1 * Math.sin(p * Math.PI * 2);
      jawOpen = 0.04 + 0.75 * Math.abs(Math.sin(p * Math.PI * 1.4));
      lunge = 0.28 * S * e; headRX = (cfg.headTilt ?? tilt) + 0.12 * e;
    } else if (rig.act.name === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -tilt + 1.25 * e; headRX = (cfg.headTilt ?? tilt) - 0.65 * e; jawOpen = 0.06 + Math.abs(Math.sin(time * 15)) * 0.35 * e;
    }
    neck.rotation.x = neckRX; head.rotation.x = headRX; head.rotation.y = headRY; jaw.rotation.x = jawOpen; body.position.z = lunge;
    if (state.exhausted) {
      body.position.y = bodyBase - 0.42 * S;
      g.rotation.z = lerp(g.rotation.z, 0.22, 1 - Math.exp(-5 * dt));
      neck.rotation.x = 0.55; jaw.rotation.x = 0.25 + Math.sin(time * 6) * 0.1;
    } else {
      g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-6 * dt));
    }
  };
  return rig;
}

function buildCeratopsian(cfg) {
  const S = cfg.S, bulk = cfg.bulk || 1, kind = cfg.kind || 'rough';
  const top = cfg.colors.top, belly = cfg.colors.belly, dark = cfg.colors.dark || top;
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const baseRings = [
    [-1.75, 1.5, 0.35, 0.4], [-1.25, 1.6, 0.85, 0.8], [-0.55, 1.72, 1.02, 0.98], [0.25, 1.78, 1.05, 1.05],
    [1.05, 1.7, 0.95, 1.0], [1.65, 1.55, 0.72, 0.82], [1.95, 1.45, 0.42, 0.5],
  ];
  slimTorso(bodyMesh(body, baseRings.map(([z, y, rx, ry], i) => ({ z: z * S, y: y * S, rx: rx * S * bulk, ry: ry * S * bulk, top: i === 2 || i === 3 ? dark : top, belly })), kind, 14), cfg.girth ?? 1, cfg.girthH ?? (cfg.girth ? 1 - (1 - cfg.girth) * 0.9 : 1));
  const tail = tailChain(body, { x: 0, y: 1.5 * S, z: -1.65 * S, lens: [0.8, 0.75, 0.65, 0.55].map((v) => v * S), r0: 0.42 * S * bulk, r1: 0.05 * S, kind, top, belly });
  const lc = cfg.colors.leg || dark;
  const legs = [
    buildLeg(body, { x: -0.72 * S * bulk, y: 1.3 * S, z: 1.1 * S, upperLen: 0.6 * S, upperR: 0.3 * S * bulk, lowerLen: 0.58 * S, lowerR: 0.22 * S * bulk, footLen: 0.5 * S, footR: 0.26 * S, footH: 0.12 * S, kind, color: lc, footColor: top }),
    buildLeg(body, { x: 0.72 * S * bulk, y: 1.3 * S, z: 1.1 * S, upperLen: 0.6 * S, upperR: 0.3 * S * bulk, lowerLen: 0.58 * S, lowerR: 0.22 * S * bulk, footLen: 0.5 * S, footR: 0.26 * S, footH: 0.12 * S, kind, color: lc, footColor: top }),
    buildLeg(body, { x: -0.75 * S * bulk, y: 1.36 * S, z: -1.0 * S, upperLen: 0.62 * S, upperR: 0.33 * S * bulk, lowerLen: 0.62 * S, lowerR: 0.25 * S * bulk, footLen: 0.55 * S, footR: 0.28 * S, footH: 0.12 * S, kind, color: lc, footColor: top }),
    buildLeg(body, { x: 0.75 * S * bulk, y: 1.36 * S, z: -1.0 * S, upperLen: 0.62 * S, upperR: 0.33 * S * bulk, lowerLen: 0.62 * S, lowerR: 0.25 * S * bulk, footLen: 0.55 * S, footR: 0.28 * S, footH: 0.12 * S, kind, color: lc, footColor: top }),
  ];
  const head = new THREE.Group();
  head.position.set(0, 1.85 * S, 1.9 * S);
  head.rotation.x = 0.1;
  body.add(head);
  const hS = S * (cfg.head || 1);
  bodyMesh(head, [
    { z: -0.15 * hS, y: 0, rx: 0.42 * hS, ry: 0.45 * hS, top, belly },
    { z: 0.15 * hS, y: -0.02 * hS, rx: 0.44 * hS, ry: 0.48 * hS, top, belly },
    { z: 0.55 * hS, y: -0.08 * hS, rx: 0.34 * hS, ry: 0.36 * hS, top, belly },
    { z: 0.9 * hS, y: -0.16 * hS, rx: 0.24 * hS, ry: 0.24 * hS, top, belly },
    { z: 1.12 * hS, y: -0.24 * hS, rx: 0.13 * hS, ry: 0.12 * hS, top, belly },
  ], kind, 12);
  const beakMat = plainMat(0x3a322a, { roughness: 0.45 });
  addMesh(head, new THREE.ConeGeometry(0.17 * hS, 0.46 * hS, 7), beakMat, 0, -0.24 * hS, 1.28 * hS).rotation.x = Math.PI / 2;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.34 * hS, 0.42 * hS); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.26 * hS, ry: 0.1 * hS, top: belly, belly },
    { z: 0.45 * hS, y: 0.02 * hS, rx: 0.18 * hS, ry: 0.08 * hS, top: belly, belly },
    { z: 0.72 * hS, y: 0.04 * hS, rx: 0.1 * hS, ry: 0.06 * hS, top: belly, belly },
  ], kind, 8);
  addMesh(jaw, new THREE.ConeGeometry(0.09 * hS, 0.3 * hS, 6), beakMat, 0, 0.03 * hS, 0.88 * hS).rotation.x = Math.PI / 2;
  // 프릴
  const frill = new THREE.Group();
  frill.position.set(0, 0.45 * hS, -0.12 * hS);
  frill.rotation.x = -0.32;
  head.add(frill);
  const fR = 1.22 * hS * (cfg.frill || 1);
  {
    const shape = new THREE.Shape();
    const N = 120, knobs = cfg.frillKnobs || 20;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const r = fR * (1 + 0.09 * Math.abs(Math.sin(a * knobs * 0.5)) + 0.04 * Math.cos(a));
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    if (cfg.frillHoles) {
      // 20261225a: 시노케라톱스 — 프릴에 뚫린 두 구멍
      for (const s of [1, -1]) {
        const hole = new THREE.Path();
        const hr = fR * 0.135;
        hole.absellipse(s * fR * 0.4, fR * 0.32, hr, hr * 1.2, 0, Math.PI * 2, true, 0);
        shape.holes.push(hole);
      }
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.14 * hS, bevelEnabled: true, bevelThickness: 0.04 * hS, bevelSize: 0.05 * hS, bevelSegments: 2, curveSegments: 4 });
    geo.translate(0, 0, -0.07 * hS);
    addMesh(frill, geo, texMat(cfg.frillColor ?? 0xc2643a, 'frill', { roughness: 0.72, side: THREE.DoubleSide, emissive: 0x3a1206, emissiveIntensity: 0.15 }));
  }
  const boneMat = plainMat(0xeadfc2, { roughness: 0.4 });
  const nSp = cfg.frillSpikes || 0, spLen = (cfg.frillSpikeLen || 0.42) * hS;
  for (let i = 0; i < nSp; i++) {
    const a = 0.3 + (i / Math.max(1, nSp - 1)) * (Math.PI - 0.6);
    const sp = addMesh(frill, new THREE.ConeGeometry(0.075 * hS, spLen, 6), boneMat, Math.cos(a) * fR * 1.02, Math.sin(a) * fR * 1.02, 0.02);
    sp.rotation.z = a - Math.PI / 2;
  }
  const browLen = (cfg.browHorns || 0) * hS;
  if (browLen > 0) {
    for (const s of [1, -1]) {
      const bh = addMesh(head, new THREE.ConeGeometry(0.12 * hS * (cfg.browHorns > 0.5 ? 1 : 0.7), Math.max(0.15 * hS, browLen), 8), boneMat, s * 0.28 * hS, 0.42 * hS, 0.42 * hS);
      bh.rotation.x = 0.72; bh.rotation.z = -s * 0.14;
    }
  }
  if (cfg.browBoss) {
    for (const s of [1, -1]) {
      const b = addMesh(head, unitSphereGeo(), colMat(kind, cfg.colors.boss ?? dark), s * 0.3 * hS, 0.3 * hS, 0.42 * hS);
      b.scale.set(0.2 * hS, 0.16 * hS, 0.26 * hS);
    }
  }
  // 20261225a: 나수토케라톱스 — 황소처럼 앞으로 굽어 뻗은 긴 두 뿔
  if (cfg.bullHorns) {
    const hornLen = (cfg.bullHorns === true ? 1.0 : cfg.bullHorns) * hS;
    for (const s of [1, -1]) {
      const hg = new THREE.Group();
      hg.position.set(s * 0.3 * hS, 0.42 * hS, 0.4 * hS);
      hg.rotation.x = 0.22; hg.rotation.z = -s * 0.38;
      head.add(hg);
      let cur = hg;
      const nSeg = 5, segL = hornLen / nSeg;
      for (let i = 0; i < nSeg; i++) {
        const rr = Math.max(0.032 * hS, (0.15 - i * 0.028) * hS);
        addMesh(cur, capsuleGeo(segL, rr), boneMat, 0, segL / 2, 0);
        const nxt = new THREE.Group();
        nxt.position.y = segL; nxt.rotation.x = 0.3;
        cur.add(nxt); cur = nxt;
      }
      const tip = addMesh(cur, new THREE.ConeGeometry(0.038 * hS, 0.18 * hS, 6), boneMat, 0, 0.09 * hS, 0);
      tip.rotation.x = 0.3;
    }
  }
  if (cfg.boss) {
    const b = addMesh(head, unitSphereGeo(), colMat(kind, cfg.colors.boss ?? dark), 0, 0.2 * hS, 0.86 * hS);
    b.scale.set(0.3 * hS, 0.2 * hS, 0.36 * hS);
  } else if (cfg.noseHorn) {
    const nh = addMesh(head, new THREE.ConeGeometry(0.11 * hS, cfg.noseHorn * hS, 7), boneMat, 0, 0.2 * hS, 0.88 * hS);
    nh.rotation.x = 0.32;
  }
  for (const s of [1, -1]) {
    const sb = addMesh(head, new THREE.ConeGeometry(0.055 * hS, 0.24 * hS, 6), boneMat, s * 0.42 * hS, 0.26 * hS, 0.18 * hS);
    sb.rotation.x = 0.5; sb.rotation.z = -s * 0.4;
  }
  addEyes(head, 0.35 * hS, 0.08 * hS, 0.36 * hS, 0.055 * hS);

  const rig = makeRig(g, { speciesId: cfg.id, radius: 1.7 * S * (bulk * 0.5 + 0.5), height: 3.2 * S, seat: { x: 0, y: 2.78 * S, z: -0.45 * S }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase; rig.phase += dt * (2.0 + gait * 7.2) / Math.pow(S, 0.4);
    const s = Math.sin(ph), c = Math.cos(ph), amp = 0.5 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.55 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.55 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.55 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.55 * gait;
    body.position.y = Math.sin(ph * 2) * 0.05 * S * gait + Math.sin(time * 1.6) * 0.02 * S * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.025 * gait; body.rotation.x = Math.sin(ph * 2) * 0.02 * gait;
    tail.forEach((j, i) => { j.rotation.y = Math.sin(time * 1.6 - i * 0.55) * 0.1; });
    let headRX = 0.1 + Math.sin(time * 1.1) * 0.03, headRY = Math.sin(time * 0.5) * 0.12 * (1 - gait), jawOpen = 0.03;
    frill.rotation.x = -0.32 + Math.sin(time * 1.3) * 0.03;
    if (rig.act.name === 'roar') { const e = bump(actP(rig)); headRX = 0.1 - 0.4 * e; jawOpen = 0.03 + 0.35 * e; headRY = Math.sin(time * 36) * 0.05 * e; frill.rotation.x = -0.32 - 0.15 * e; }
    else if (rig.act.name === 'attack') { const p = actP(rig), e = bump(p); headRX = 0.1 + 0.5 * e; body.rotation.x = 0.08 * e; body.position.z = 0.3 * S * e; }
    else if (rig.act.name === 'eat') { const e = clamp(rig.act.t * 3, 0, 1); headRX = 0.1 + 0.75 * e; head.position.y = 1.85 * S - 0.35 * S * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 12)) * 0.25 * e; }
    else { head.position.y = 1.85 * S; body.position.z = 0; }
    head.rotation.x = headRX; head.rotation.y = headRY; jaw.rotation.x = jawOpen;
    if (state.exhausted) { body.position.y = -0.55 * S; for (const l of legs) l.knee.rotation.x = 1.0; head.position.y = 1.85 * S - 0.55 * S; head.rotation.x = 0.5; jaw.rotation.x = 0.2; }
  };
  return rig;
}

function buildSauropod(cfg) {
  const S = cfg.S, bulk = cfg.bulk || 1, kind = cfg.kind || 'mottle';
  const top = cfg.colors.top, belly = cfg.colors.belly, dark = cfg.colors.dark || top;
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const baseRings = [
    [-2.6, 3.8, 0.7, 0.8], [-1.7, 3.95, 1.5, 1.55], [-0.5, 4.1, 1.95, 1.95], [0.7, 4.15, 1.85, 1.85], [1.7, 3.85, 1.35, 1.3], [2.3, 3.5, 0.85, 0.85],
  ];
  slimTorso(bodyMesh(body, baseRings.map(([z, y, rx, ry], i) => ({ z: z * S, y: y * S, rx: rx * S * bulk, ry: ry * S * bulk, top: i === 3 ? dark : top, belly })), kind, 16), cfg.girth ?? 1, cfg.girthH ?? (cfg.girth ? 1 - (1 - cfg.girth) * 0.9 : 1));
  const nTail = cfg.tailSegs || 7, tailTotal = (cfg.tailLen || 8.4) * S;
  const tail = tailChain(body, { x: 0, y: 3.5 * S, z: -2.4 * S, lens: stdLens(tailTotal, nTail), r0: 0.72 * S * bulk, r1: (cfg.whip ? 0.02 : 0.06) * S, kind, top, belly });
  const lc = cfg.colors.leg || dark;
  const legs = [
    buildLeg(body, { x: -1.15 * S * bulk, y: 3.05 * S, z: 1.35 * S, upperLen: 1.45 * S, upperR: 0.5 * S * bulk, lowerLen: 1.35 * S, lowerR: 0.4 * S * bulk, footLen: 0.95 * S, footR: 0.46 * S, footH: 0.22 * S, kind, color: lc, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
    buildLeg(body, { x: 1.15 * S * bulk, y: 3.05 * S, z: 1.35 * S, upperLen: 1.45 * S, upperR: 0.5 * S * bulk, lowerLen: 1.35 * S, lowerR: 0.4 * S * bulk, footLen: 0.95 * S, footR: 0.46 * S, footH: 0.22 * S, kind, color: lc, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
    buildLeg(body, { x: -1.2 * S * bulk, y: 2.75 * S, z: -1.3 * S, upperLen: 1.3 * S, upperR: 0.55 * S * bulk, lowerLen: 1.25 * S, lowerR: 0.44 * S * bulk, footLen: 0.95 * S, footR: 0.46 * S, footH: 0.2 * S, kind, color: lc, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
    buildLeg(body, { x: 1.2 * S * bulk, y: 2.75 * S, z: -1.3 * S, upperLen: 1.3 * S, upperR: 0.55 * S * bulk, lowerLen: 1.25 * S, lowerR: 0.44 * S * bulk, footLen: 0.95 * S, footR: 0.46 * S, footH: 0.2 * S, kind, color: lc, colorLower: top, footColor: dark, clawColor: 0x3a3228, toes: 4 }),
  ];
  const nSeg = cfg.neckSegs || 6, segLen = 1.12 * S * (cfg.segLen || 1);
  const neckJoints = [];
  let cur = new THREE.Group();
  cur.position.set(0, 4.85 * S, 1.95 * S);
  cur.rotation.x = cfg.neckTilt ?? -0.98;
  body.add(cur);
  for (let i = 0; i < nSeg; i++) {
    const ra = lerp(0.76, 0.36, i / nSeg) * S * bulk, rb = lerp(0.76, 0.36, (i + 1) / nSeg) * S * bulk;
    cur.add(new THREE.Mesh(sweepGeometry([
      { z: -0.03 * S, y: 0, rx: ra, ry: ra * 1.05, top, belly },
      { z: segLen * 0.5, y: 0, rx: (ra + rb) / 2, ry: (ra + rb) / 2 * 1.05, top, belly },
      { z: segLen, y: 0, rx: rb, ry: rb * 1.05, top, belly },
    ], 12, true), _skinCtx.bodyMat));
    neckJoints.push(cur);
    const nxt = new THREE.Group();
    nxt.position.set(0, 0, segLen);
    nxt.rotation.x = i === 0 ? 0.02 : (cfg.jointTilt ?? 0.11);
    cur.add(nxt);
    cur = nxt;
  }
  const hS = S * (cfg.head || 1);
  // 20261225a: 목 끝(마지막 목 관절 원점)에 머리를 바로 끼워 연결 — 기존엔 한 세그먼트만큼 떠 보였음
  const head = new THREE.Group(); head.position.set(0, 0, 0.3 * S); head.rotation.x = cfg.headTilt ?? 0.38; head.scale.setScalar(1.35); cur.add(head);
  bodyMesh(head, [
    { z: -0.4 * hS, y: 0, rx: 0.28 * hS, ry: 0.3 * hS, top, belly },
    { z: 0, y: 0.04 * hS, rx: 0.36 * hS, ry: 0.38 * hS, top, belly },
    { z: 0.35 * hS, y: 0.02 * hS, rx: 0.31 * hS, ry: 0.3 * hS, top, belly },
    { z: 0.68 * hS, y: -0.04 * hS, rx: 0.24 * hS, ry: 0.2 * hS, top, belly },
    { z: 0.92 * hS, y: -0.08 * hS, rx: 0.17 * hS, ry: 0.13 * hS, top, belly },
    { z: 1.04 * hS, y: -0.1 * hS, rx: 0.08 * hS, ry: 0.07 * hS, top, belly },
  ], kind, 12);
  const dome = addMesh(head, unitSphereGeo(), colMat(kind, dark), 0, 0.4 * hS, 0.28 * hS);
  dome.scale.set(0.26 * hS, 0.22 * hS, 0.38 * hS);
  const nostrilMat = plainMat(0x2a2620, { roughness: 1 });
  for (const s of [1, -1]) addMesh(head, unitSphereGeo(), nostrilMat, s * 0.13 * hS, 0.36 * hS, 0.62 * hS).scale.setScalar(0.05 * hS);
  const jaw = new THREE.Group(); jaw.position.set(0, -0.2 * hS, 0.1 * hS); head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: 0, rx: 0.26 * hS, ry: 0.12 * hS, top: belly, belly },
    { z: 0.5 * hS, y: -0.02 * hS, rx: 0.2 * hS, ry: 0.09 * hS, top: belly, belly },
    { z: 0.82 * hS, y: -0.02 * hS, rx: 0.1 * hS, ry: 0.06 * hS, top: belly, belly },
  ], kind, 9);
  const teethMat = plainMat(0xeee4cc, { roughness: 0.4 });
  if (!cfg.noTeeth) {
    addTeeth(head, { z0: 0.5 * hS, z1: 0.96 * hS, yTop: -0.12 * hS, yBot: -0.14 * hS, rows: 1, perRow: 5, size: 0.04 * hS, dir: -1, mat: teethMat, xAt: () => 0.19 * hS });
    addTeeth(jaw, { z0: 0.3 * hS, z1: 0.8 * hS, yTop: 0.05 * hS, yBot: 0.04 * hS, rows: 1, perRow: 4, size: 0.035 * hS, dir: 1, mat: teethMat, xAt: () => 0.15 * hS });
  }
  addEyes(head, 0.3 * hS, 0.14 * hS, 0.34 * hS, 0.06 * hS);
  const seat = cfg.seat ? { x: 0, y: cfg.seat.y * S, z: cfg.seat.z * S } : { x: 0, y: 5.72 * S, z: 1.15 * S };
  const rig = makeRig(g, { speciesId: cfg.id, radius: 2.6 * S * (bulk * 0.5 + 0.5), height: 10.2 * S, seat, kind: 'quad' });
  const baseTilt = cfg.neckTilt ?? -0.98;
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase; rig.phase += dt * (1.6 + gait * 5.0) / Math.pow(S, 0.4);
    const s = Math.sin(ph), c = Math.cos(ph), amp = 0.34 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.34 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.34 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.34 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.34 * gait;
    body.position.y = Math.sin(ph * 2) * 0.05 * S * gait + Math.sin(time * 1.2) * 0.03 * S * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.018 * gait;
    tail.forEach((j, i) => { j.rotation.y = Math.sin(time * 1.3 - i * 0.5) * 0.09; j.rotation.x = Math.sin(time * 1.1 - i * 0.4) * 0.025; });
    let neckWave = Math.sin(time * 0.9) * 0.06;
    if (rig.act.name === 'attack' || rig.act.name === 'roar') {
      const p = actP(rig), e = bump(p);
      neckWave = -0.3 * e + Math.sin(time * 0.9) * 0.03;
      const lift = smoothstep(0.05, 0.42, p) * (1 - smoothstep(0.42, 0.62, p));
      const hit = p > 0.42 && p < 0.62 ? 1 : 0;
      legs[0].hip.rotation.x = -lift * 0.85; legs[1].hip.rotation.x = -lift * 0.85;
      legs[0].knee.rotation.x = lift * 0.7; legs[1].knee.rotation.x = lift * 0.7;
      body.rotation.x = -lift * 0.08 + hit * 0.05; body.position.y += hit * -0.08 * S;
    } else body.rotation.x = 0;
    neckJoints.forEach((j, i) => {
      j.rotation.y = neckWave * (0.4 + i * 0.28) + (i === 0 ? Math.sin(time * 0.55) * 0.08 : 0);
      const base = i === 0 ? baseTilt : (cfg.jointTilt ?? 0.11);
      if (rig.act.name === 'eat') {
        const e = clamp(rig.act.t * 2.2, 0, 1);
        j.rotation.x = base - (i === 0 ? 0.5 * e : (i === 1 ? 0.16 * e : 0.04 * e));
      } else j.rotation.x = lerp(j.rotation.x, base + (i === 0 && rig.act.name === 'roar' ? -0.15 : 0), 1 - Math.exp(-8 * dt));
    });
    head.rotation.x = (cfg.headTilt ?? 0.38) + Math.sin(time * 0.9 + 0.7) * 0.05;
    let jawOpen = 0.04 + Math.max(0, Math.sin(time * 0.5)) * 0.05;
    if (rig.act.name === 'roar') jawOpen = 0.04 + 0.4 * bump(actP(rig));
    if (rig.act.name === 'eat') jawOpen = 0.05 + Math.abs(Math.sin(time * 2.4)) * 0.28;
    jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      body.position.y = -1.5 * S;
      for (const l of legs) l.knee.rotation.x = 1.35;
      jaw.rotation.x = 0.22;
    }
  };
  return rig;
}

function buildStegoVariant(cfg) {
  const S = cfg.S, kind = cfg.kind || 'rough';
  const top = cfg.colors.top, belly = cfg.colors.belly, dark = cfg.colors.dark || top;
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const baseRings = [
    [-1.9, 1.95, 0.38, 0.42], [-1.35, 2.1, 0.9, 0.95], [-0.6, 2.22, 1.05, 1.18], [0.1, 2.05, 0.95, 1.08], [0.85, 1.78, 0.72, 0.82], [1.55, 1.52, 0.5, 0.56], [2.0, 1.4, 0.33, 0.36],
  ];
  const rings = baseRings.map(([z, y, rx, ry], i) => ({ z: z * S, y: y * S, rx: rx * S, ry: ry * S, top: i === 2 || i === 3 ? dark : top, belly }));
  slimTorso(bodyMesh(body, rings, kind, 14), cfg.girth ?? 1, cfg.girthH ?? (cfg.girth ? 1 - (1 - cfg.girth) * 0.9 : 1));
  const topAt = (z) => { for (let i = 0; i < rings.length - 1; i++) if (z >= rings[i].z && z <= rings[i + 1].z) { const t = (z - rings[i].z) / (rings[i + 1].z - rings[i].z); return lerp(rings[i].y + rings[i].ry, rings[i + 1].y + rings[i + 1].ry, t); } return rings[0].y; };
  const tail = tailChain(body, { x: 0, y: 1.88 * S, z: -1.8 * S, lens: [0.75, 0.7, 0.62, 0.55, 0.45].map((v) => v * S), r0: 0.4 * S, r1: 0.06 * S, kind, top, belly });
  const spikeMat = plainMat(cfg.spikeColor ?? 0xe6d8b4, { roughness: 0.4 });
  const tailSpLen = (cfg.tailSpikeLen ?? 0.82) * S;
  const tailEnd = tail[tail.length - 1];
  for (const s of [1, -1]) {
    const sp1 = addMesh(tailEnd, new THREE.ConeGeometry(0.075 * S, tailSpLen, 6), spikeMat, s * 0.13 * S, 0.02 * S, 0.12 * S);
    sp1.rotation.z = -s * 1.15; sp1.rotation.x = 0.25;
    const sp2 = addMesh(tailEnd, new THREE.ConeGeometry(0.06 * S, tailSpLen * 0.85, 6), spikeMat, s * 0.09 * S, 0.05 * S, -0.1 * S);
    sp2.rotation.z = -s * 1.0; sp2.rotation.x = -0.5;
  }
  // 골판
  const plateMats = [
    texMat(cfg.plateColors?.[0] ?? 0xc0602f, kind, { roughness: 0.62, side: THREE.DoubleSide, emissive: 0x521a06, emissiveIntensity: 0.24 }),
    texMat(cfg.plateColors?.[1] ?? 0xd17a3a, kind, { roughness: 0.62, side: THREE.DoubleSide, emissive: 0x521a06, emissiveIntensity: 0.2 }),
  ];
  const N = cfg.plateCount || 9, pH = (cfg.plateH ?? 1.15) * S, pW = (cfg.plateW ?? 0.92) * S;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const z = lerp(-1.5, 1.72, t) * S;
    const h = (0.35 * S) + pH * Math.pow(Math.sin(Math.PI * clamp(t * 0.94 + 0.06, 0, 1)), 0.9);
    const w = h * pW;
    const y = topAt(z) - 0.16 * S;
    for (const s of [1, -1]) {
      const shape = new THREE.Shape();
      shape.moveTo(-w * 0.5, 0); shape.quadraticCurveTo(-w * 0.34, h * 0.55, 0, h); shape.quadraticCurveTo(w * 0.34, h * 0.55, w * 0.5, 0); shape.lineTo(-w * 0.5, 0);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.075 * S, bevelEnabled: true, bevelThickness: 0.02 * S, bevelSize: 0.025 * S, bevelSegments: 1, curveSegments: 6 });
      geo.translate(0, 0, -0.0375 * S);
      const m = addMesh(body, geo, plateMats[(i + (s > 0 ? 1 : 0)) % 2], s * 0.16 * S, y, z + (s > 0 ? 0.16 * S : 0));
      m.rotation.y = -Math.PI / 2; m.rotation.z = s * 0.05;
    }
  }
  // 어깨 가시 (켄트로사우루스)
  if (cfg.shoulderSpikes) {
    const L = cfg.shoulderSpikes * S;
    for (const s of [1, -1]) {
      const sp = addMesh(body, new THREE.ConeGeometry(0.1 * S, L, 6), spikeMat, s * 0.88 * S, 2.25 * S, 0.55 * S);
      sp.rotation.z = -s * 1.15; sp.rotation.x = -0.2;
      const sp2 = addMesh(body, new THREE.ConeGeometry(0.07 * S, L * 0.7, 6), spikeMat, s * 0.82 * S, 2.1 * S, -0.4 * S);
      sp2.rotation.z = -s * 1.2; sp2.rotation.x = 0.1;
    }
  }
  const lc = cfg.colors.leg || top;
  const legs = [
    buildLeg(body, { x: -0.6 * S, y: 1.42 * S, z: 1.1 * S, upperLen: 0.62 * S, upperR: 0.26 * S, lowerLen: 0.64 * S, lowerR: 0.19 * S, footLen: 0.42 * S, footR: 0.2 * S, footH: 0.12 * S, kind, color: lc, footColor: top }),
    buildLeg(body, { x: 0.6 * S, y: 1.42 * S, z: 1.1 * S, upperLen: 0.62 * S, upperR: 0.26 * S, lowerLen: 0.64 * S, lowerR: 0.19 * S, footLen: 0.42 * S, footR: 0.2 * S, footH: 0.12 * S, kind, color: lc, footColor: top }),
    buildLeg(body, { x: -0.72 * S, y: 1.84 * S, z: -0.85 * S, upperLen: 0.85 * S, upperR: 0.36 * S, lowerLen: 0.85 * S, lowerR: 0.26 * S, footLen: 0.5 * S, footR: 0.24 * S, footH: 0.14 * S, kind, color: lc, footColor: top }),
    buildLeg(body, { x: 0.72 * S, y: 1.84 * S, z: -0.85 * S, upperLen: 0.85 * S, upperR: 0.36 * S, lowerLen: 0.85 * S, lowerR: 0.26 * S, footLen: 0.5 * S, footR: 0.24 * S, footH: 0.14 * S, kind, color: lc, footColor: top }),
  ];
  const neck = new THREE.Group(); neck.position.set(0, 1.35 * S, 1.85 * S); neck.rotation.x = -0.18; body.add(neck);
  bodyMesh(neck, [{ z: -0.05 * S, y: 0, rx: 0.34 * S, ry: 0.34 * S, top, belly }, { z: 0.5 * S, y: 0.02 * S, rx: 0.26 * S, ry: 0.27 * S, top, belly }, { z: 1.0 * S, y: 0, rx: 0.2 * S, ry: 0.21 * S, top, belly }], kind, 10);
  const head = new THREE.Group(); head.position.set(0, -0.02 * S, 1.0 * S); head.rotation.x = 0.22; neck.add(head);
  bodyMesh(head, [{ z: -0.1 * S, y: 0, rx: 0.2 * S, ry: 0.21 * S, top, belly }, { z: 0.2 * S, y: 0, rx: 0.19 * S, ry: 0.18 * S, top, belly }, { z: 0.48 * S, y: -0.04 * S, rx: 0.15 * S, ry: 0.13 * S, top, belly }, { z: 0.68 * S, y: -0.08 * S, rx: 0.095 * S, ry: 0.08 * S, top, belly }, { z: 0.8 * S, y: -0.11 * S, rx: 0.055 * S, ry: 0.05 * S, top, belly }], kind, 10);
  const beakMat = plainMat(0x3a322a, { roughness: 0.5 });
  const jaw = new THREE.Group(); jaw.position.set(0, -0.12 * S, 0.12 * S); head.add(jaw);
  bodyMesh(jaw, [{ z: 0, y: 0, rx: 0.14 * S, ry: 0.06 * S, top: belly, belly }, { z: 0.55 * S, y: -0.02 * S, rx: 0.075 * S, ry: 0.045 * S, top: belly, belly }], kind, 8);
  addMesh(head, new THREE.ConeGeometry(0.085 * S, 0.26 * S, 6), beakMat, 0, -0.1 * S, 0.86 * S).rotation.x = Math.PI / 2;
  addEyes(head, 0.16 * S, 0.06 * S, 0.26 * S, 0.048 * S);
  const rig = makeRig(g, { speciesId: cfg.id, radius: 1.7 * S, height: 4.6 * S, seat: { x: 0, y: 3.42 * S, z: -0.05 * S }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase; rig.phase += dt * (1.9 + gait * 6.4) / Math.pow(S, 0.4);
    const s = Math.sin(ph), c = Math.cos(ph), amp = 0.42 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.42 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.42 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.42 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.42 * gait;
    body.position.y = Math.sin(ph * 2) * 0.045 * S * gait + Math.sin(time * 1.5) * 0.02 * S * (1 - gait);
    body.rotation.x = Math.sin(ph * 2) * 0.018 * gait; body.rotation.z = Math.sin(ph) * 0.02 * gait;
    let tailY = 0, tailAmp = 0.08, neckRX = -0.18 + Math.sin(time * 1.2) * 0.05, headRX = 0.22 + Math.sin(time * 1.0 + 0.5) * 0.05, jawOpen = 0.03 + Math.max(0, Math.sin(time * 0.6)) * 0.04, bodyPitch = 0;
    if (rig.act.name === 'attack' || rig.act.name === 'roar') {
      const p = actP(rig), e = bump(p);
      const swing = smoothstep(0.05, 0.35, p) * (1 - smoothstep(0.35, 0.95, p));
      const dir = p < 0.42 ? 1 : -1;
      tailY = dir * 1.35 * (p < 0.42 ? smoothstep(0.02, 0.3, p) : 1 - smoothstep(0.42, 0.95, p) * 0.9);
      tailAmp = 0.04 + 0.12 * swing;
      if (rig.act.name === 'roar') { neckRX = -0.18 - 0.35 * e; jawOpen = 0.03 + 0.4 * e; }
      bodyPitch = 0.04 * e;
    } else if (rig.act.name === 'eat') { const e = clamp(rig.act.t * 3, 0, 1); neckRX = -0.18 + 0.8 * e; headRX = 0.22 + 0.15 * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 12)) * 0.25 * e; }
    tail.forEach((j, i) => {
      const bias = i / (tail.length - 1);
      j.rotation.y = tailY * (0.35 + bias * 0.55) + Math.sin(time * 1.5 - i * 0.6) * tailAmp * (0.6 + bias);
      j.rotation.x = Math.sin(time * 1.2 - i * 0.5) * 0.02;
    });
    neck.rotation.x = neckRX; head.rotation.x = headRX; jaw.rotation.x = jawOpen; body.rotation.x += bodyPitch;
    if (state.exhausted) { body.position.y = -0.6 * S; for (const l of legs) l.knee.rotation.x = 1.05; neck.rotation.x = 0.35; head.rotation.x = 0.1; jaw.rotation.x = 0.2; }
  };
  return rig;
}

function buildClubAnky(cfg) {
  const S = cfg.S, kind = cfg.kind || 'armor';
  const top = cfg.colors.top, belly = cfg.colors.belly, dark = cfg.colors.dark || top;
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const baseRings = [
    [-1.75, 0.95, 0.5, 0.42], [-1.2, 1.02, 0.95, 0.72], [-0.4, 1.08, 1.1, 0.82], [0.45, 1.05, 1.15, 0.78], [1.15, 0.98, 0.9, 0.66], [1.65, 0.9, 0.52, 0.46], [1.9, 0.86, 0.32, 0.3],
  ];
  const rings = baseRings.map(([z, y, rx, ry], i) => ({ z: z * S, y: y * S, rx: rx * S, ry: ry * S, top: i === 2 || i === 3 ? dark : top, belly }));
  slimTorso(bodyMesh(body, rings, kind, 14), cfg.girth ?? 1, cfg.girthH ?? (cfg.girth ? 1 - (1 - cfg.girth) * 0.9 : 1));
  const topAt = (z) => { for (let i = 0; i < rings.length - 1; i++) if (z >= rings[i].z && z <= rings[i + 1].z) { const t = (z - rings[i].z) / (rings[i + 1].z - rings[i].z); return lerp(rings[i].y + rings[i].ry, rings[i + 1].y + rings[i + 1].ry, t); } return rings[0].y; };
  const rxAt = (z) => { for (let i = 0; i < rings.length - 1; i++) if (z >= rings[i].z && z <= rings[i + 1].z) { const t = (z - rings[i].z) / (rings[i + 1].z - rings[i].z); return lerp(rings[i].rx, rings[i + 1].rx, t); } return 0.8 * S; };
  const armorMat = texMat(cfg.armorColor ?? 0xa8956a, 'armor', { roughness: 0.7 });
  const boneMat = plainMat(cfg.spikeColor ?? 0xe2d2a8, { roughness: 0.42 });
  for (let i = 0; i < 9; i++) {
    const z = lerp(-1.35, 1.45, i / 8) * S, y = topAt(z);
    for (const s of [1, -1]) {
      const plate = addMesh(body, unitSphereGeo(), armorMat, s * 0.34 * S, y - 0.06 * S, z);
      plate.scale.set(0.34 * S, 0.14 * S, 0.3 * S); plate.rotation.z = -s * 0.35;
      const sp = addMesh(body, new THREE.ConeGeometry(0.11 * S, (cfg.spikeLen ?? 0.34) * S, 6), boneMat, s * 0.48 * S, y + 0.12 * S, z + 0.08 * S);
      sp.rotation.z = -s * 0.55; sp.rotation.x = -0.15;
      const side = addMesh(body, new THREE.ConeGeometry(0.1 * S, 0.36 * S, 6), boneMat, s * (rxAt(z) - 0.06 * S), 0.98 * S, z);
      side.rotation.z = -s * (Math.PI / 2 - 0.15);
    }
  }
  const tail = tailChain(body, { x: 0, y: 0.95 * S, z: -1.6 * S, lens: [0.72, 0.68, 0.64, 0.6, 0.52].map((v) => v * S), r0: 0.3 * S, r1: 0.17 * S, kind, top, belly });
  const tailEnd = tail[tail.length - 1];
  const cs = (cfg.club || 1) * S;
  for (let i = 0; i < 2; i++) {
    const club = addMesh(tailEnd, unitSphereGeo(), armorMat, 0, 0, -0.62 * S - i * 0.15 * S);
    club.scale.set((i ? 0.34 : 0.48) * cs, (i ? 0.3 : 0.42) * cs, (i ? 0.36 : 0.5) * cs);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * 1.57 + 0.4;
    const kn = addMesh(tailEnd, new THREE.ConeGeometry(0.1 * S, 0.3 * cs, 5), boneMat, Math.cos(a) * 0.42 * cs, Math.sin(a) * 0.36 * cs, -0.62 * S);
    kn.rotation.z = -Math.cos(a) * 1.4; kn.rotation.x = Math.sin(a) * 0.6;
  }
  const lc = cfg.colors.leg || dark;
  const legs = [
    buildLeg(body, { x: -0.75 * S, y: 0.99 * S, z: 1.12 * S, upperLen: 0.48 * S, upperR: 0.3 * S, lowerLen: 0.41 * S, lowerR: 0.24 * S, footLen: 0.46 * S, footR: 0.24 * S, footH: 0.1 * S, kind, color: lc, colorLower: top, footColor: dark, toes: 4 }),
    buildLeg(body, { x: 0.75 * S, y: 0.99 * S, z: 1.12 * S, upperLen: 0.48 * S, upperR: 0.3 * S, lowerLen: 0.41 * S, lowerR: 0.24 * S, footLen: 0.46 * S, footR: 0.24 * S, footH: 0.1 * S, kind, color: lc, colorLower: top, footColor: dark, toes: 4 }),
    buildLeg(body, { x: -0.75 * S, y: 1.06 * S, z: -0.98 * S, upperLen: 0.52 * S, upperR: 0.32 * S, lowerLen: 0.44 * S, lowerR: 0.26 * S, footLen: 0.5 * S, footR: 0.26 * S, footH: 0.1 * S, kind, color: lc, colorLower: top, footColor: dark, toes: 4 }),
    buildLeg(body, { x: 0.75 * S, y: 1.06 * S, z: -0.98 * S, upperLen: 0.52 * S, upperR: 0.32 * S, lowerLen: 0.44 * S, lowerR: 0.26 * S, footLen: 0.5 * S, footR: 0.26 * S, footH: 0.1 * S, kind, color: lc, colorLower: top, footColor: dark, toes: 4 }),
  ];
  const head = new THREE.Group(); head.position.set(0, 0.98 * S, 1.88 * S); head.rotation.x = 0.06; body.add(head);
  bodyMesh(head, [{ z: -0.1 * S, y: 0, rx: 0.42 * S, ry: 0.36 * S, top: dark, belly }, { z: 0.15 * S, y: 0, rx: 0.46 * S, ry: 0.38 * S, top, belly }, { z: 0.45 * S, y: -0.04 * S, rx: 0.4 * S, ry: 0.3 * S, top, belly }, { z: 0.68 * S, y: -0.08 * S, rx: 0.28 * S, ry: 0.2 * S, top, belly }, { z: 0.8 * S, y: -0.1 * S, rx: 0.16 * S, ry: 0.12 * S, top, belly }], kind, 12);
  const beakMat = plainMat(0x3a322a, { roughness: 0.5 });
  addMesh(head, new THREE.ConeGeometry(0.15 * S, 0.28 * S, 6), beakMat, 0, -0.1 * S, 0.9 * S).rotation.x = Math.PI / 2;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.22 * S, 0.15 * S); head.add(jaw);
  bodyMesh(jaw, [{ z: 0, y: 0, rx: 0.3 * S, ry: 0.09 * S, top: belly, belly }, { z: 0.5 * S, y: -0.02 * S, rx: 0.17 * S, ry: 0.075 * S, top: belly, belly }], kind, 8);
  for (const s of [1, -1]) {
    const h1 = addMesh(head, new THREE.ConeGeometry(0.085 * S, 0.36 * S, 6), boneMat, s * 0.4 * S, 0.18 * S, 0); h1.rotation.x = -1.25; h1.rotation.z = -s * 0.5;
    const h2 = addMesh(head, new THREE.ConeGeometry(0.075 * S, 0.3 * S, 6), boneMat, s * 0.44 * S, -0.08 * S, 0.1 * S); h2.rotation.x = -0.7; h2.rotation.z = -s * 1.1;
    const h3 = addMesh(head, new THREE.ConeGeometry(0.06 * S, 0.22 * S, 6), boneMat, s * 0.36 * S, 0.06 * S, 0.42 * S); h3.rotation.x = 0.2; h3.rotation.z = -s * 0.9;
  }
  addEyes(head, 0.36 * S, 0.08 * S, 0.26 * S, 0.05 * S);
  const rig = makeRig(g, { speciesId: cfg.id, radius: 1.9 * S, height: 2.6 * S, seat: { x: 0, y: 1.88 * S, z: 0.05 * S }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase; rig.phase += dt * (2.0 + gait * 7.0) / Math.pow(S, 0.4);
    const s = Math.sin(ph), c = Math.cos(ph), amp = 0.45 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.5 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.5 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.5 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.5 * gait;
    body.position.y = Math.sin(ph * 2) * 0.04 * S * gait + Math.sin(time * 1.7) * 0.02 * S * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.035 * gait;
    let tailY = 0, tailSwing = 0;
    if (rig.act.name === 'attack') {
      const p = actP(rig); const dir = p < 0.45 ? 1 : -1;
      tailY = dir * 1.15 * (p < 0.45 ? smoothstep(0.02, 0.3, p) : 1 - smoothstep(0.5, 0.95, p) * 0.85);
      tailSwing = bump(p);
      body.rotation.y = Math.sin(clamp(p * 1.2, 0, 1) * Math.PI) * 0.28 * (p < 0.5 ? 1 : -1);
    } else body.rotation.y = lerp(body.rotation.y, 0, 1 - Math.exp(-8 * dt));
    tail.forEach((j, i) => { const bias = i / (tail.length - 1); j.rotation.y = tailY * (0.3 + bias * 0.6) + Math.sin(time * 1.5 - i * 0.55) * (0.07 + tailSwing * 0.06); j.rotation.x = Math.sin(time * 1.2 - i * 0.5) * 0.025; });
    let headRX = 0.06 + Math.sin(time * 1.2) * 0.03, jawOpen = 0.03;
    if (rig.act.name === 'roar') { const e = bump(actP(rig)); headRX = 0.06 - 0.3 * e; jawOpen = 0.03 + 0.4 * e; }
    head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    if (state.exhausted) { body.position.y = -0.42 * S; for (const l of legs) l.knee.rotation.x = 1.0; head.rotation.x = 0.25; jaw.rotation.x = 0.2; }
  };
  return rig;
}

function buildPteraVariant(cfg) {
  const S = cfg.S, kind = cfg.kind || 'rough';
  const top = cfg.colors.top, belly = cfg.colors.belly, dark = cfg.colors.dark || top;
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  bodyMesh(body, [
    { z: -0.55 * S, y: 1.1 * S, rx: 0.12 * S, ry: 0.12 * S, top, belly },
    { z: -0.3 * S, y: 1.1 * S, rx: 0.22 * S, ry: 0.22 * S, top, belly },
    { z: 0.05 * S, y: 1.13 * S, rx: 0.25 * S, ry: 0.26 * S, top, belly },
    { z: 0.35 * S, y: 1.18 * S, rx: 0.19 * S, ry: 0.2 * S, top, belly },
    { z: 0.52 * S, y: 1.23 * S, rx: 0.13 * S, ry: 0.14 * S, top, belly },
  ], kind, 10);
  const nT = cfg.tailSegs || 3, tLen = (cfg.tailLen || 0.66) * S;
  const tailJ = tailChain(body, { x: 0, y: 1.1 * S, z: -0.52 * S, lens: stdLens(tLen, nT), r0: 0.075 * S, r1: 0.02 * S, kind, top, belly, radial: 7 });
  if (cfg.tailVane) {
    const vane = finMesh(cfg.vaneColor ?? 0xd9642e, 'wing', [[0.22 * S, 0], [-0.2 * S, 0.34 * S], [-0.45 * S, 0], [-0.2 * S, -0.34 * S]], 0.05 * S);
    vane.position.set(0, 0, -(tLen / nT) * 0.5);
    tailJ[tailJ.length - 1].add(vane);
  }
  const legs = [];
  for (const s of [-1, 1]) {
    legs.push(buildLeg(body, { x: s * 0.19 * S, y: 0.9 * S, z: -0.18 * S, upperLen: 0.42 * S, upperR: 0.07 * S, lowerLen: 0.42 * S, lowerR: 0.05 * S, footLen: 0.22 * S, footR: 0.06 * S, footH: 0.045 * S, kind, color: top, colorLower: top, footColor: top, clawColor: 0x2e241c, toes: 3 }));
  }
  const tilt = cfg.neckTilt ?? 0.62;
  const neckEl = cfg.neckLen || 1;
  const neck = new THREE.Group(); neck.position.set(0, 1.26 * S, 0.45 * S); neck.rotation.x = -tilt; body.add(neck);
  const nL = 0.74 * S * neckEl;
  bodyMesh(neck, [{ z: -0.05 * S, y: 0, rx: 0.13 * S, ry: 0.14 * S, top, belly }, { z: nL * 0.55, y: 0.05 * S, rx: 0.115 * S, ry: 0.12 * S, top, belly }, { z: nL, y: 0.08 * S, rx: 0.105 * S, ry: 0.11 * S, top, belly }], kind, 9);
  const hS = S * (cfg.head || 1);
  const head = new THREE.Group(); head.position.set(0, 0.1 * S, nL); head.rotation.x = tilt - 0.15; neck.add(head);
  bodyMesh(head, [{ z: -0.14 * hS, y: 0, rx: 0.14 * hS, ry: 0.15 * hS, top, belly }, { z: 0.1 * hS, y: 0.02 * hS, rx: 0.16 * hS, ry: 0.16 * hS, top, belly }, { z: 0.32 * hS, y: 0, rx: 0.11 * hS, ry: 0.11 * hS, top, belly }], kind, 9);
  if (cfg.crest === 'back') {
    const crestTop = cfg.crestColors?.top || rgb(224, 128, 58), crestBelly = cfg.crestColors?.belly || rgb(240, 170, 90);
    const cr = new THREE.Group(); cr.position.set(0, 0.14 * hS, -0.06 * hS); cr.rotation.x = -(cfg.crestAngle ?? 1.08); head.add(cr);
    const cl = (cfg.crestLen || 1.25) * hS;
    cr.add(new THREE.Mesh(sweepGeometry([
      { z: 0, y: 0, rx: 0.12 * hS, ry: 0.2 * hS, top: crestTop, belly: crestBelly },
      { z: cl * 0.35, y: 0, rx: 0.085 * hS, ry: 0.16 * hS, top: crestTop, belly: crestBelly },
      { z: cl * 0.7, y: 0, rx: 0.055 * hS, ry: 0.1 * hS, top: crestTop, belly: crestBelly },
      { z: cl, y: 0, rx: 0.025 * hS, ry: 0.05 * hS, top: crestTop, belly: crestBelly },
    ], 8), vcolMat('rough')));
  } else if (cfg.crest === 'small') {
    for (const s of [1, -1]) {
      const h = addMesh(head, new THREE.ConeGeometry(0.05 * hS, 0.3 * hS, 5), plainMat(cfg.crestColor ?? 0xd9642e, { roughness: 0.6 }), s * 0.08 * hS, 0.16 * hS, -0.02 * hS);
      h.rotation.x = -0.9; h.rotation.z = -s * 0.25;
    }
  }
  const bk = plainMat(cfg.beakColor ?? 0xe6d6ac, { roughness: 0.45 });
  const bLen = (cfg.beakLen || 0.98) * hS;
  const beakU = addMesh(head, new THREE.ConeGeometry(0.105 * hS, bLen, 8), bk, 0, 0.0, 0.32 * hS + bLen * 0.5 - 0.02 * hS); beakU.rotation.x = Math.PI / 2;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.07 * hS, 0.2 * hS); head.add(jaw);
  const beakL = addMesh(jaw, new THREE.ConeGeometry(0.076 * hS, bLen * 0.78, 7), plainMat(cfg.beakColor2 ?? 0xd4c294, { roughness: 0.5 }), 0, -0.02 * hS, 0.24 * hS + bLen * 0.39); beakL.rotation.x = Math.PI / 2;
  if (cfg.teeth) {
    const tm = plainMat(0xf4ecd8, { roughness: 0.35 });
    for (let i = 0; i < 4; i++) {
      const z = 0.42 * hS + i * bLen * 0.16;
      for (const s of [1, -1]) {
        const t1 = addMesh(head, new THREE.ConeGeometry(0.022 * hS, 0.09 * hS, 5), tm, s * 0.085 * hS, -0.07 * hS, z); t1.rotation.x = Math.PI;
        const t2 = addMesh(jaw, new THREE.ConeGeometry(0.02 * hS, 0.08 * hS, 5), tm, s * 0.065 * hS, 0.03 * hS, z + 0.02);
      }
    }
  }
  addEyes(head, 0.125 * hS, 0.075 * hS, 0.14 * hS, 0.045 * hS);

  // 날개 (좌우 대칭)
  const wingTex = skinTexture('wing');
  const membraneMat = new THREE.MeshStandardMaterial({ map: wingTex, bumpMap: wingTex, bumpScale: 0.3, color: cfg.membrane ?? 0xcf9b6c, roughness: 0.78, side: THREE.DoubleSide });
  const boneMat = colMat(kind, top);
  const WS = S * (cfg.wing || 1);
  function buildWing(side) {
    const root = new THREE.Group();
    root.position.set(side * 0.2 * S, 1.24 * S, 0.12 * S);
    root.scale.x = side;
    body.add(root);
    const innerGeo = wingShapeGeo([[0, -0.28], [0.35, -0.4, 0.95, -0.46], [1.45, -0.36], [1.45, 0.42], [0.95, 0.66, 0.25, 0.74], [0, 0.56]].map((p) => p.map((v) => v * WS)));
    addMesh(root, innerGeo, membraneMat);
    const b1 = addMesh(root, capsuleGeo(1.42 * WS, 0.055 * WS), boneMat, 0.72 * WS, 0.02 * WS, 0.32 * WS); b1.rotation.z = Math.PI / 2;
    const elbow = new THREE.Group(); elbow.position.set(1.45 * WS, 0, 0); root.add(elbow);
    const outerGeo = wingShapeGeo([[0, -0.36], [0.55, -0.44], [1.3, -0.28, 2.15, 0.06], [2.32, 0.3], [1.85, 0.52, 1.1, 0.74], [0.45, 0.84], [0, 0.42]].map((p) => p.map((v) => v * WS)));
    addMesh(elbow, outerGeo, membraneMat);
    const b2 = addMesh(elbow, capsuleGeo(2.25 * WS, 0.045 * WS), boneMat, 1.12 * WS, 0.02 * WS, 0.02 * WS); b2.rotation.z = Math.PI / 2; b2.rotation.y = -0.18;
    const claw = addMesh(root, new THREE.ConeGeometry(0.035 * WS, 0.22 * WS, 5), plainMat(0xe6d6ac, { roughness: 0.4 }), 1.48 * WS, 0.04 * WS, 0.42 * WS); claw.rotation.x = Math.PI / 2;
    return { root, elbow };
  }
  const wR = buildWing(1), wL = buildWing(-1);

  const rig = makeRig(g, { speciesId: cfg.id, radius: Math.max(0.6, 1.1 * S * (cfg.wing || 1)), height: 2.0 * S, seat: { x: 0, y: 1.44 * S, z: -0.12 * S }, kind: 'ptera' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const flying = !!state.flying;
    const ph = rig.phase; rig.phase += dt * (3 + gait * 7) / Math.pow(S, 0.35);
    for (let i = 0; i < 2; i++) {
      const L = legs[i], side = i === 0 ? -1 : 1;
      if (flying) { L.hip.rotation.x = 1.15; L.knee.rotation.x = -1.25; }
      else { L.hip.rotation.x = Math.sin(ph + (side > 0 ? Math.PI : 0)) * 0.55 * gait; L.knee.rotation.x = 0.2 + Math.max(0, Math.cos(ph + (side > 0 ? 0 : Math.PI))) * 0.5 * gait; }
    }
    let rootX = 0.12, rootY = 1.22, rootZ = -0.32, elbowY = 0.55, elbowZ = 0.12;
    if (flying) {
      const flap = Math.sin(time * (cfg.flapSpd || 7.5) * Math.pow(1 / S, 0.4)) * 0.55 + 0.12;
      rootX = 0; rootY = 0; rootZ = flap; elbowY = 0; elbowZ = flap * 0.65 + 0.06;
    } else if (state.spread) { rootY = 0.45; rootZ = 0.25; elbowY = 0.1; }
    for (const w of [wR, wL]) {
      w.root.rotation.x = lerp(w.root.rotation.x, rootX, 1 - Math.exp(-10 * dt));
      w.root.rotation.y = lerp(w.root.rotation.y, rootY, 1 - Math.exp(-10 * dt));
      w.root.rotation.z = flying ? rootZ : lerp(w.root.rotation.z, rootZ, 1 - Math.exp(-10 * dt));
      w.elbow.rotation.y = lerp(w.elbow.rotation.y, elbowY, 1 - Math.exp(-10 * dt));
      w.elbow.rotation.z = flying ? elbowZ : lerp(w.elbow.rotation.z, elbowZ, 1 - Math.exp(-10 * dt));
    }
    if (flying) {
      body.position.y = Math.sin(time * 3.2) * 0.12 * S; body.rotation.x = 0.12 + Math.sin(time * 7.5 + 1) * 0.03; body.rotation.z = Math.sin(time * 0.7) * 0.04; g.rotation.z = 0;
    } else {
      body.position.y = Math.abs(Math.sin(ph)) * 0.05 * S * gait + Math.sin(time * 2) * 0.015 * S; body.rotation.x = Math.sin(ph * 2) * 0.03 * gait; g.rotation.z = lerp(g.rotation.z, 0, 1 - Math.exp(-6 * dt));
    }
    tailJ.forEach((j, i) => { j.rotation.y = Math.sin(time * 2 - i * 0.5) * 0.08; });
    let neckRX = -tilt + Math.sin(time * 1.3) * 0.05, headRX = tilt - 0.15 + Math.sin(time * 1.0) * 0.04, jawOpen = 0.05 + Math.max(0, Math.sin(time * 0.8)) * 0.05;
    if (flying) { neckRX = -tilt + 0.12; headRX = tilt - 0.3; jawOpen = 0.08; }
    if (rig.act.name === 'roar' || rig.act.name === 'attack') { const e = bump(actP(rig)); neckRX = -tilt - 0.25 * e; headRX = tilt - 0.15 - 0.2 * e; jawOpen = 0.05 + 0.55 * e; }
    else if (rig.act.name === 'eat') { const e = clamp(rig.act.t * 3, 0, 1); neckRX = -tilt + 1.1 * e; headRX = tilt - 0.15 - 0.4 * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 12)) * 0.3 * e; }
    neck.rotation.x = neckRX; head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    if (state.exhausted) {
      body.position.y = -0.5 * S;
      for (const w of [wR, wL]) { w.root.rotation.y = 1.05; w.root.rotation.z = -0.6; w.elbow.rotation.y = 0.9; w.elbow.rotation.z = -0.2; }
      neck.rotation.x = 0.2; head.rotation.x = 0.2; jaw.rotation.x = 0.25;
    }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   20261225a: 디메트로돈 (거대한 등 돛을 세운 사족보행 단궁류)
   ══════════════════════════════════════════════════════ */
function buildDimetrodon() {
  const S = 1.0;
  const kind = 'stripes';
  const top = rgb(126, 100, 68), belly = rgb(224, 208, 172), dark = rgb(86, 66, 44);
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const baseRings = [
    [-1.45, 1.12, 0.26, 0.28], [-1.05, 1.18, 0.4, 0.46], [-0.45, 1.22, 0.5, 0.58],
    [0.2, 1.22, 0.48, 0.56], [0.85, 1.2, 0.38, 0.44], [1.25, 1.18, 0.26, 0.3],
  ];
  bodyMesh(body, baseRings.map(([z, y, rx, ry], i) => ({ z: z * S, y: y * S, rx: rx * S, ry: ry * S, top: i === 2 || i === 3 ? dark : top, belly })), kind, 14);
  const tail = tailChain(body, { x: 0, y: 1.14 * S, z: -1.35 * S, lens: [0.62, 0.58, 0.52, 0.46, 0.4, 0.34].map((v) => v * S), r0: 0.31 * S, r1: 0.04 * S, kind, top, belly });
  // 20261227a: 거대한 등 돛 — 아치형 얇은 판 + 벌집 세포 무늬 텍스처(1:1 UV) + 돛살
  const z0 = -1.5 * S, z1 = 1.38 * S, baseY = 1.42 * S;
  const sailH = (t) => 1.52 * S * Math.pow(Math.sin(Math.PI * clamp(t * 0.96 + 0.02, 0, 1)), 0.6) * (0.86 + 0.14 * Math.cos((t - 0.48) * 4.4)) * (0.93 + 0.07 * Math.abs(Math.cos(t * Math.PI * 6))) + 0.02 * S;
  buildArcSail(body, {
    z0, z1, baseAt: () => baseY, hAt: sailH, key: 'dimetrodon', rays: 10, rayColor: 0x4f3620, samples: 26, scaleS: S,
  });
  // 네 다리 (옆으로 벌린 파충류 자세)
  const lc = rgb(104, 82, 54);
  const mkLeg = (x, z, rear) => buildLeg(body, { x: x * S, y: (rear ? 1.0 : 1.02) * S, z: z * S, upperLen: (rear ? 0.44 : 0.4) * S, upperR: 0.17 * S, lowerLen: (rear ? 0.38 : 0.36) * S, lowerR: 0.1 * S, footLen: 0.3 * S, footR: 0.09 * S, footH: 0.07 * S, kind, color: lc, colorLower: top, footColor: dark, clawColor: 0x2e241c, toes: 4 });
  const legs = [mkLeg(-0.5, 0.84, false), mkLeg(0.5, 0.84, false), mkLeg(-0.54, -0.82, true), mkLeg(0.54, -0.82, true)];
  legs[0].hip.rotation.z = -0.46; legs[1].hip.rotation.z = 0.46; legs[2].hip.rotation.z = -0.42; legs[3].hip.rotation.z = 0.42;
  const neck = new THREE.Group(); neck.position.set(0, 1.3 * S, 1.12 * S); neck.rotation.x = -0.22; body.add(neck);
  bodyMesh(neck, [{ z: -0.06 * S, y: 0, rx: 0.26 * S, ry: 0.27 * S, top, belly }, { z: 0.26 * S, y: 0.02 * S, rx: 0.23 * S, ry: 0.24 * S, top, belly }, { z: 0.46 * S, y: 0.03 * S, rx: 0.21 * S, ry: 0.22 * S, top, belly }], kind, 10);
  const head = new THREE.Group(); head.position.set(0, 0.03 * S, 0.46 * S); head.rotation.x = 0.2; neck.add(head);
  bodyMesh(head, [
    { z: -0.14 * S, y: 0.02 * S, rx: 0.22 * S, ry: 0.24 * S, top, belly },
    { z: 0.1 * S, y: 0.03 * S, rx: 0.24 * S, ry: 0.25 * S, top, belly },
    { z: 0.36 * S, y: 0, rx: 0.19 * S, ry: 0.19 * S, top, belly },
    { z: 0.58 * S, y: -0.02 * S, rx: 0.15 * S, ry: 0.14 * S, top, belly },
    { z: 0.72 * S, y: -0.04 * S, rx: 0.09 * S, ry: 0.08 * S, top, belly },
  ], kind, 12);
  const jaw = new THREE.Group(); jaw.position.set(0, -0.12 * S, 0.08 * S); head.add(jaw);
  bodyMesh(jaw, [{ z: 0, y: 0, rx: 0.18 * S, ry: 0.07 * S, top: belly, belly }, { z: 0.4 * S, y: -0.01 * S, rx: 0.13 * S, ry: 0.055 * S, top: belly, belly }, { z: 0.56 * S, y: -0.01 * S, rx: 0.075 * S, ry: 0.04 * S, top: belly, belly }], kind, 8);
  const teethMat = plainMat(0xf0e6d0, { roughness: 0.4 });
  addTeeth(head, { z0: 0.3 * S, z1: 0.66 * S, yTop: -0.05 * S, yBot: -0.07 * S, rows: 1, perRow: 5, size: 0.032 * S, dir: -1, mat: teethMat, xAt: () => 0.115 * S });
  addTeeth(jaw, { z0: 0.18 * S, z1: 0.5 * S, yTop: 0.035 * S, yBot: 0.02 * S, rows: 1, perRow: 4, size: 0.026 * S, dir: 1, mat: teethMat, xAt: () => 0.09 * S });
  addEyes(head, 0.19 * S, 0.08 * S, 0.2 * S, 0.045 * S);
  const rig = makeRig(g, { speciesId: 'dimetrodon', radius: 1.7 * S, height: 3.2 * S, seat: { x: 0, y: 1.92 * S, z: -0.1 * S }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase; rig.phase += dt * (1.9 + gait * 6.6);
    const s = Math.sin(ph), c = Math.cos(ph), amp = 0.46 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.46 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.46 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.46 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.46 * gait;
    body.position.y = Math.sin(ph * 2) * 0.045 * S * gait + Math.sin(time * 1.5) * 0.02 * S * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.025 * gait; body.rotation.x = Math.sin(ph * 2) * 0.02 * gait;
    tail.forEach((j, i) => { j.rotation.y = Math.sin(time * 1.5 - i * 0.55) * 0.12; });
    let neckRX = -0.22 + Math.sin(time * 1.2) * 0.04, headRX = 0.2 + Math.sin(time * 1.0 + 0.4) * 0.04, jawOpen = 0.03 + Math.max(0, Math.sin(time * 0.6)) * 0.04;
    if (rig.act.name === 'roar') { const e = bump(actP(rig)); neckRX = -0.22 - 0.42 * e; headRX = 0.2 - 0.25 * e; jawOpen = 0.03 + 0.55 * e; body.rotation.x = 0.02 - 0.1 * e; }
    else if (rig.act.name === 'attack') { const p = actP(rig), e = bump(p); neckRX = -0.22 - 0.15 * e; headRX = 0.2 + 0.3 * e; jawOpen = 0.03 + 0.6 * Math.abs(Math.sin(p * Math.PI * 1.4)); body.position.z = 0.24 * S * e; }
    else if (rig.act.name === 'eat') { const e = clamp(rig.act.t * 3, 0, 1); neckRX = -0.22 + 0.9 * e; headRX = 0.2 + 0.25 * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 13)) * 0.25 * e; }
    else body.position.z = 0;
    neck.rotation.x = neckRX; head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    if (state.exhausted) { body.position.y = -0.5 * S; for (const l of legs) l.knee.rotation.x = 1.0; neck.rotation.x = 0.35; head.rotation.x = 0.15; jaw.rotation.x = 0.2; }
  };
  return rig;
}

/* ══════════════════════════════════════════════════════
   20261225a: 리스트로사우루스 (짧고 뭉툭한 몸 + 두 엄니 단궁류)
   ══════════════════════════════════════════════════════ */
function buildLystro() {
  const kind = 'rough';
  const top = rgb(126, 118, 82), belly = rgb(226, 214, 178), dark = rgb(88, 82, 56);
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  bodyMesh(body, [
    { z: -0.72, y: 0.6, rx: 0.22, ry: 0.24, top, belly },
    { z: -0.4, y: 0.64, rx: 0.4, ry: 0.4, top: dark, belly },
    { z: 0.0, y: 0.66, rx: 0.47, ry: 0.44, top, belly },
    { z: 0.38, y: 0.68, rx: 0.4, ry: 0.39, top: dark, belly },
    { z: 0.64, y: 0.72, rx: 0.26, ry: 0.27, top, belly },
  ], kind, 14);
  const tail = tailChain(body, { x: 0, y: 0.6, z: -0.62, lens: [0.3, 0.26, 0.22, 0.16], r0: 0.2, r1: 0.04, kind, top, belly });
  const lc = rgb(100, 92, 64);
  const mkLeg = (x, z, rear) => buildLeg(body, { x, y: 0.5, z, upperLen: rear ? 0.26 : 0.24, upperR: 0.15, lowerLen: 0.22, lowerR: 0.115, footLen: 0.24, footR: 0.125, footH: 0.07, kind, color: lc, footColor: dark, clawColor: 0x2e241c, toes: 4 });
  const legs = [mkLeg(-0.44, 0.32, false), mkLeg(0.44, 0.32, false), mkLeg(-0.42, -0.34, true), mkLeg(0.42, -0.34, true)];
  legs[0].hip.rotation.z = -0.22; legs[1].hip.rotation.z = 0.22; legs[2].hip.rotation.z = -0.22; legs[3].hip.rotation.z = 0.22;
  const neck = new THREE.Group(); neck.position.set(0, 0.84, 0.66); neck.rotation.x = -0.12; body.add(neck);
  bodyMesh(neck, [{ z: -0.06, y: 0, rx: 0.23, ry: 0.23, top, belly }, { z: 0.26, y: 0.02, rx: 0.2, ry: 0.2, top, belly }], kind, 10);
  const head = new THREE.Group(); head.position.set(0, 0.02, 0.28); head.rotation.x = 0.12; neck.add(head);
  bodyMesh(head, [
    { z: -0.14, y: 0.02, rx: 0.2, ry: 0.19, top, belly },
    { z: 0.08, y: 0.03, rx: 0.24, ry: 0.21, top, belly },
    { z: 0.28, y: -0.01, rx: 0.17, ry: 0.15, top, belly },
    { z: 0.42, y: -0.05, rx: 0.1, ry: 0.09, top, belly },
  ], kind, 12);
  const beakMat = plainMat(0x4a3d2c, { roughness: 0.5 });
  addMesh(head, new THREE.ConeGeometry(0.09, 0.16, 6), beakMat, 0, -0.05, 0.47).rotation.x = Math.PI / 2;
  const jaw = new THREE.Group(); jaw.position.set(0, -0.12, 0.08); head.add(jaw);
  bodyMesh(jaw, [{ z: 0, y: 0, rx: 0.17, ry: 0.06, top: belly, belly }, { z: 0.3, y: -0.01, rx: 0.1, ry: 0.05, top: belly, belly }], kind, 8);
  // 두 엄니 — 위턱 양옆에서 아래로 뻗은 짧은 상아
  const tuskMat = plainMat(0xe8dcc0, { roughness: 0.42 });
  for (const s of [1, -1]) {
    const tk = addMesh(head, new THREE.ConeGeometry(0.036, 0.22, 6), tuskMat, s * 0.12, -0.17, 0.34);
    tk.rotation.x = Math.PI - 0.28; tk.rotation.z = s * 0.2;
  }
  addEyes(head, 0.17, 0.09, 0.18, 0.042);
  const rig = makeRig(g, { speciesId: 'lystro', radius: 0.7, height: 1.1, seat: { x: 0, y: 0.95, z: -0.05 }, kind: 'quad' });
  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const ph = rig.phase; rig.phase += dt * (2.4 + gait * 8.0);
    const s = Math.sin(ph), c = Math.cos(ph), amp = 0.52 * gait;
    legs[0].hip.rotation.x = s * amp; legs[3].hip.rotation.x = s * amp; legs[1].hip.rotation.x = -s * amp; legs[2].hip.rotation.x = -s * amp;
    legs[0].knee.rotation.x = Math.max(0, -c) * 0.5 * gait; legs[3].knee.rotation.x = Math.max(0, -c) * 0.5 * gait;
    legs[1].knee.rotation.x = Math.max(0, c) * 0.5 * gait; legs[2].knee.rotation.x = Math.max(0, c) * 0.5 * gait;
    body.position.y = Math.sin(ph * 2) * 0.04 * gait + Math.sin(time * 1.8) * 0.015 * (1 - gait);
    body.rotation.z = Math.sin(ph) * 0.05 * gait; body.rotation.x = Math.sin(ph * 2) * 0.02 * gait;
    tail.forEach((j, i) => { j.rotation.y = Math.sin(time * 1.8 - i * 0.6) * 0.14; });
    let neckRX = -0.12 + Math.sin(time * 1.4) * 0.05, headRX = 0.12 + Math.sin(time * 1.1 + 0.4) * 0.04, jawOpen = 0.03 + Math.max(0, Math.sin(time * 0.7)) * 0.05;
    if (rig.act.name === 'roar') { const e = bump(actP(rig)); neckRX = -0.12 - 0.35 * e; headRX = 0.12 - 0.2 * e; jawOpen = 0.03 + 0.45 * e; }
    else if (rig.act.name === 'attack') { const p = actP(rig), e = bump(p); neckRX = -0.12 + 0.3 * e; headRX = 0.12 + 0.35 * e; body.rotation.x = 0.1 * e; body.position.z = 0.22 * e; }
    else if (rig.act.name === 'eat') { const e = clamp(rig.act.t * 3, 0, 1); neckRX = -0.12 + 0.85 * e; headRX = 0.12 + 0.2 * e; jawOpen = 0.05 + Math.abs(Math.sin(time * 14)) * 0.25 * e; }
    else body.position.z = 0;
    neck.rotation.x = neckRX; head.rotation.x = headRX; jaw.rotation.x = jawOpen;
    if (state.exhausted) { body.position.y = -0.34; for (const l of legs) l.knee.rotation.x = 1.0; neck.rotation.x = 0.35; jaw.rotation.x = 0.2; }
  };
  return rig;
}

const FAMILY_DEFS = {
  allosaurus: () => buildTheropod({ id: 'allosaurus', S: 1.9, bulk: 1.0, kind: 'stripes', colors: { top: rgb(140, 104, 72), belly: rgb(224, 208, 176), dark: rgb(104, 74, 50) }, neckTilt: 0.58, crest: 'ridge', armLen: 0.42, clawLen: 0.2, girth: 0.86 }),
  giganotosaurus: () => buildTheropod({ id: 'giganotosaurus', S: 2.85, bulk: 1.08, kind: 'mottle', colors: { top: rgb(118, 92, 86), belly: rgb(220, 208, 190), dark: rgb(84, 62, 62) }, neckTilt: 0.55, snout: 1.12, head: 0.92, crest: 'ridge', armLen: 0.34, clawLen: 0.2, girth: 0.8 }),
  carnotaurus: () => buildTheropod({ id: 'carnotaurus', S: 1.9, bulk: 0.9, kind: 'mottle', colors: { top: rgb(168, 96, 72), belly: rgb(236, 218, 190), dark: rgb(124, 66, 50) }, neckTilt: 0.58, crest: 'helm', snout: 0.9, armLen: 0.16, clawLen: 0.06, head: 0.95 }),
  baryonyx: () => buildTheropod({ id: 'baryonyx', S: 2.0, bulk: 0.98, kind: 'stripes', colors: { top: rgb(96, 122, 108), belly: rgb(226, 222, 196), dark: rgb(64, 90, 82) }, neckTilt: 0.55, snout: 1.38, crest: 'ridge', sail: { z0: -0.62, z1: 0.74, h: 0.5, key: 'baryonyx' }, armLen: 0.55, clawLen: 0.46, head: 0.9 }),
  deinonychus: () => buildTheropod({ id: 'deinonychus', S: 1.15, bulk: 0.96, kind: 'stripes', colors: { top: rgb(166, 92, 52), belly: rgb(232, 214, 176), dark: rgb(112, 60, 36) }, neckTilt: 0.62, crest: 'feathers', feathers: true, crestColor: 0xd6762c, armLen: 0.36, clawLen: 0.18, sickle: true, tailSegs: 6 }),
  utahraptor: () => buildTheropod({ id: 'utahraptor', S: 1.55, bulk: 1.04, kind: 'stripes', colors: { top: rgb(176, 164, 154), belly: rgb(240, 236, 228), dark: rgb(118, 106, 102) }, neckTilt: 0.6, crest: 'feathers', feathers: true, crestColor: 0xc9d4e0, armLen: 0.42, clawLen: 0.26, sickle: true, tailSegs: 6 }),
  compy: () => buildTheropod({ id: 'compy', S: 0.55, bulk: 0.9, kind: 'stripes', colors: { top: rgb(196, 140, 84), belly: rgb(240, 226, 190), dark: rgb(146, 98, 54) }, neckTilt: 0.58, crest: 'feathers', feathers: true, crestColor: 0xd9822e, armLen: 0.3, clawLen: 0.1, tailSegs: 6, stride: 0.8 }),
  oviraptor: () => buildTheropod({ id: 'oviraptor', S: 0.86, bulk: 0.95, kind: 'stripes', colors: { top: rgb(178, 112, 128), belly: rgb(238, 220, 200), dark: rgb(126, 76, 92) }, neckTilt: 0.6, crest: 'fan', crestColor: 0xe0662e, beak: true, feathers: true, armLen: 0.38, clawLen: 0.18, tailSegs: 6 }),
  therizino: () => buildTheropod({ id: 'therizino', S: 2.3, bulk: 1.28, kind: 'mottle', colors: { top: rgb(150, 132, 96), belly: rgb(232, 222, 194), dark: rgb(106, 92, 66) }, neckTilt: 0.5, neck: 1.5, neckSegs: 4, head: 0.5, beak: true, feathers: true, crestColor: 0x7a6a48, armLen: 1.05, armBase: -0.95, clawLen: 0.82, clawColor: 0xe8dcc0, tailSegs: 5, girth: 0.78 }),
  galli: () => buildTheropod({ id: 'galli', S: 1.42, bulk: 0.8, kind: 'stripes', colors: { top: rgb(196, 150, 88), belly: rgb(242, 228, 196), dark: rgb(146, 104, 56) }, neckTilt: 0.42, neck: 1.55, neckSegs: 4, head: 0.48, beak: true, armLen: 0.4, clawLen: 0.08, tailSegs: 6, stride: 0.78 }),
  edmonto: () => buildTheropod({ id: 'edmonto', S: 2.15, bulk: 1.2, kind: 'stripes', colors: { top: rgb(112, 132, 116), belly: rgb(232, 224, 200), dark: rgb(78, 98, 86) }, neckTilt: 0.5, neck: 1.25, neckSegs: 3, head: 0.72, beak: true, armLen: 0.65, clawLen: 0.1, tailSegs: 6, girth: 0.82 }),
  iguanodon: () => buildTheropod({ id: 'iguanodon', S: 2.0, bulk: 1.22, kind: 'mottle', colors: { top: rgb(112, 128, 86), belly: rgb(226, 220, 190), dark: rgb(78, 94, 60) }, neckTilt: 0.5, neck: 1.15, neckSegs: 3, head: 0.74, beak: true, armLen: 0.62, clawLen: 0.32, clawColor: 0xe6d8b8, tailSegs: 6, girth: 0.82 }),
  styraco: () => buildCeratopsian({ id: 'styraco', S: 0.92, kind: 'rough', colors: { top: rgb(156, 128, 82), belly: rgb(228, 212, 172), dark: rgb(116, 92, 56) }, frill: 0.92, frillColor: 0xb8543a, frillKnobs: 16, frillSpikes: 6, frillSpikeLen: 0.72, noseHorn: 0.82, browHorns: 0.28, girth: 0.88 }),
  pachyrhino: () => buildCeratopsian({ id: 'pachyrhino', S: 1.0, kind: 'rough', colors: { top: rgb(138, 126, 108), belly: rgb(228, 218, 194), dark: rgb(98, 88, 76), boss: rgb(112, 98, 84) }, frill: 1.02, frillColor: 0x9a7e66, frillKnobs: 14, frillSpikes: 4, frillSpikeLen: 0.44, boss: true, browBoss: true, girth: 0.88 }),
  kentro: () => buildStegoVariant({ id: 'kentro', S: 0.78, kind: 'rough', colors: { top: rgb(150, 118, 66), belly: rgb(232, 218, 182), dark: rgb(110, 84, 46), leg: rgb(128, 98, 54) }, plateH: 0.85, plateW: 0.62, plateCount: 9, plateColors: [0xb8542e, 0xd68344], shoulderSpikes: 1.05, tailSpikeLen: 0.95, spikeColor: 0xeadfc4, girth: 0.9 }),
  euoplo: () => buildClubAnky({ id: 'euoplo', S: 0.85, kind: 'armor', colors: { top: rgb(126, 112, 88), belly: rgb(216, 204, 170), dark: rgb(92, 80, 62), leg: rgb(102, 90, 70) }, club: 1.15, spikeLen: 0.3, armorColor: 0x9a8a68, spikeColor: 0xe6d8b8, girth: 0.9 }),
  diplo: () => buildSauropod({ id: 'diplo', S: 1.02, bulk: 1.0, kind: 'mottle', colors: { top: rgb(112, 132, 96), belly: rgb(214, 214, 186), dark: rgb(84, 102, 72), leg: rgb(92, 110, 80) }, neckSegs: 8, segLen: 0.98, neckTilt: -0.32, jointTilt: 0.055, headTilt: -0.2, tailSegs: 9, tailLen: 10.5, whip: true, head: 0.7, seat: { y: 5.6, z: 1.2 }, girth: 0.88 }),
  apato: () => buildSauropod({ id: 'apato', S: 1.05, bulk: 1.25, kind: 'mottle', colors: { top: rgb(120, 112, 98), belly: rgb(222, 214, 190), dark: rgb(86, 78, 68), leg: rgb(100, 92, 78) }, neckSegs: 6, segLen: 1.0, neckTilt: -0.78, jointTilt: 0.11, tailSegs: 8, tailLen: 9.5, whip: true, seat: { y: 5.7, z: 1.15 }, girth: 0.88 }),
  argentino: () => buildSauropod({ id: 'argentino', S: 1.32, bulk: 1.38, kind: 'mottle', colors: { top: rgb(142, 130, 104), belly: rgb(226, 216, 190), dark: rgb(100, 90, 70), leg: rgb(112, 100, 80) }, neckSegs: 7, segLen: 1.08, neckTilt: -1.0, jointTilt: 0.1, tailSegs: 8, tailLen: 9.0, seat: { y: 5.4, z: 1.25 }, girth: 0.88 }),
  quetzal: () => buildPteraVariant({ id: 'quetzal', S: 1.75, wing: 1.35, kind: 'rough', colors: { top: rgb(172, 146, 112), belly: rgb(240, 230, 208), dark: rgb(128, 104, 78) }, neckLen: 2.1, neckTilt: 0.5, head: 0.82, beakLen: 1.75, crest: 'back', crestLen: 0.8, crestAngle: 0.95, crestColors: { top: rgb(206, 112, 70), belly: rgb(226, 152, 96) }, membrane: 0xd0a67a, flapSpd: 5.4 }),
  dimorpho: () => buildPteraVariant({ id: 'dimorpho', S: 0.58, wing: 1.0, kind: 'rough', colors: { top: rgb(96, 116, 132), belly: rgb(234, 232, 224), dark: rgb(66, 84, 100) }, neckLen: 0.7, neckTilt: 0.7, head: 1.45, beakLen: 0.82, beakColor: 0xe6d2a8, crest: 'small', crestColor: 0xd9642e, teeth: true, tailLen: 1.5, tailSegs: 4, tailVane: true, vaneColor: 0xd9642e, membrane: 0xbcae9c }),
  // ── 20261225a: 쥬라기 공원·월드 영화 시리즈 신규 18종 ──────────
  indominus: () => buildTheropod({ id: 'indominus', S: 3.05, bulk: 1.04, kind: 'stripes', colors: { top: rgb(226, 224, 216), belly: rgb(240, 238, 228), dark: rgb(158, 158, 152), leg: rgb(196, 194, 186) }, neckTilt: 0.56, snout: 1.08, head: 0.94, crest: 'ridge', ridgeColor: rgb(120, 120, 116), dorsalSpikes: 0.34, spikeColor: 0xcfccc2, armLen: 0.5, armBase: -0.95, clawLen: 0.42, clawColor: 0x4a4640, tailSegs: 6, girth: 0.84 }),
  indoraptor: () => buildTheropod({ id: 'indoraptor', S: 1.62, bulk: 0.92, kind: 'stripes', colors: { top: rgb(34, 32, 32), belly: rgb(206, 180, 122), dark: rgb(202, 158, 44), leg: rgb(42, 40, 38) }, neckTilt: 0.58, snout: 1.1, head: 0.95, crest: 'quills', quillColor: 0x1e1c1c, crestColor: 0xd6a432, armLen: 0.44, clawLen: 0.26, sickle: true, tailSegs: 6, girth: 0.9 }),
  scorpios: () => buildTheropod({ id: 'scorpios', S: 2.15, bulk: 1.0, kind: 'mottle', colors: { top: rgb(74, 58, 44), belly: rgb(192, 172, 142), dark: rgb(46, 36, 30) }, neckTilt: 0.56, snout: 1.02, head: 0.96, crest: 'quills', quillColor: 0x2d241c, crestColor: 0x8a6a3c, spineRidge: 0.55, tailQuills: true, stinger: true, armLen: 0.4, clawLen: 0.2, tailSegs: 7, girth: 0.86 }),
  cerato: () => buildTheropod({ id: 'cerato', S: 2.0, bulk: 0.98, kind: 'stripes', colors: { top: rgb(146, 74, 54), belly: rgb(232, 212, 176), dark: rgb(98, 48, 36), leg: rgb(116, 58, 42) }, neckTilt: 0.56, snout: 1.08, head: 0.95, crest: 'cerato', hornColor: 0xe6d8b8, armLen: 0.32, clawLen: 0.16, tailSegs: 6, girth: 0.88 }),
  pyroraptor: () => buildTheropod({ id: 'pyroraptor', S: 1.22, bulk: 0.95, kind: 'stripes', colors: { top: rgb(202, 66, 36), belly: rgb(240, 214, 176), dark: rgb(122, 30, 20) }, neckTilt: 0.6, crest: 'feathers', feathers: true, armFeathers: true, crestColor: 0xdc4a26, armLen: 0.38, clawLen: 0.2, sickle: true, tailSegs: 6 }),
  atrociraptor: () => buildTheropod({ id: 'atrociraptor', S: 1.24, bulk: 1.02, kind: 'stripes', colors: { top: rgb(62, 54, 46), belly: rgb(212, 198, 170), dark: rgb(150, 132, 104), leg: rgb(74, 64, 54) }, neckTilt: 0.6, snout: 0.88, head: 1.06, crest: 'ridge', ridgeColor: rgb(124, 108, 86), armLen: 0.36, clawLen: 0.2, sickle: true, tailSegs: 6, girth: 1.02 }),
  moros: () => buildTheropod({ id: 'moros', S: 0.72, bulk: 0.9, kind: 'stripes', colors: { top: rgb(148, 116, 78), belly: rgb(238, 224, 190), dark: rgb(96, 72, 46) }, neckTilt: 0.58, crest: 'feathers', feathers: true, crestColor: 0xc98a3e, armLen: 0.3, clawLen: 0.12, tailSegs: 6, stride: 0.78 }),
  stygimoloch: () => buildTheropod({ id: 'stygimoloch', S: 1.28, bulk: 0.96, kind: 'mottle', colors: { top: rgb(168, 122, 66), belly: rgb(232, 214, 172), dark: rgb(116, 80, 42) }, neckTilt: 0.54, head: 1.02, crest: 'crown', domeColor: 0x8a6238, armLen: 0.3, clawLen: 0.14, tailSegs: 6, girth: 0.9 }),
  corytho: () => buildTheropod({ id: 'corytho', S: 2.05, bulk: 1.14, kind: 'stripes', colors: { top: rgb(104, 126, 108), belly: rgb(232, 224, 200), dark: rgb(70, 92, 78) }, neckTilt: 0.5, neck: 1.25, neckSegs: 3, head: 0.72, beak: true, crest: 'helmCrest', crestColor: 0xc65a2e, armLen: 0.62, clawLen: 0.1, tailSegs: 6, girth: 0.82 }),
  herrera: () => buildTheropod({ id: 'herrera', S: 1.7, bulk: 0.92, kind: 'stripes', colors: { top: rgb(134, 112, 86), belly: rgb(228, 214, 184), dark: rgb(88, 70, 52), leg: rgb(108, 88, 66) }, neckTilt: 0.58, snout: 1.06, head: 0.92, armLen: 0.4, clawLen: 0.22, sickle: true, tailSegs: 6, girth: 0.9 }),
  metria: () => buildTheropod({ id: 'metria', S: 2.35, bulk: 1.02, kind: 'stripes', colors: { top: rgb(156, 108, 62), belly: rgb(236, 220, 186), dark: rgb(92, 62, 36), leg: rgb(124, 86, 50) }, neckTilt: 0.55, snout: 1.05, head: 0.94, crest: 'ridge', ridgeColor: rgb(92, 62, 36), spineRidge: 0.86, armLen: 0.36, clawLen: 0.2, tailSegs: 6, girth: 0.86 }),
  sinoceratops: () => buildCeratopsian({ id: 'sinoceratops', S: 0.95, kind: 'rough', colors: { top: rgb(154, 124, 82), belly: rgb(228, 212, 172), dark: rgb(112, 88, 56) }, frill: 1.0, frillColor: 0xb65a3a, frillKnobs: 16, frillSpikes: 10, frillSpikeLen: 0.5, frillHoles: true, noseHorn: 0.62, browHorns: 0.3, girth: 0.88 }),
  nasuto: () => buildCeratopsian({ id: 'nasuto', S: 0.9, kind: 'rough', colors: { top: rgb(164, 132, 84), belly: rgb(232, 216, 178), dark: rgb(118, 92, 56) }, frill: 0.96, frillColor: 0xc2703e, frillKnobs: 14, frillSpikes: 0, noseHorn: 0.3, browHorns: 0, bullHorns: 1.55, girth: 0.88 }),
  microceratus: () => buildCeratopsian({ id: 'microceratus', S: 0.31, kind: 'rough', colors: { top: rgb(176, 150, 96), belly: rgb(240, 228, 196), dark: rgb(128, 104, 66) }, frill: 0.72, frillColor: 0xd08a52, frillKnobs: 10, frillSpikes: 0, noseHorn: 0.16, browHorns: 0, girth: 0.84 }),
  mamenchi: () => buildSauropod({ id: 'mamenchi', S: 1.1, bulk: 1.06, kind: 'mottle', colors: { top: rgb(122, 128, 96), belly: rgb(224, 220, 192), dark: rgb(86, 94, 68), leg: rgb(100, 106, 78) }, neckSegs: 10, segLen: 1.3, neckTilt: -0.5, jointTilt: 0.08, headTilt: -0.12, tailSegs: 8, tailLen: 10.0, whip: true, head: 0.68, seat: { y: 5.6, z: 1.2 }, girth: 0.86 }),
  dreadnoughtus: () => buildSauropod({ id: 'dreadnoughtus', S: 1.32, bulk: 1.44, kind: 'mottle', colors: { top: rgb(158, 140, 108), belly: rgb(232, 222, 196), dark: rgb(112, 98, 74), leg: rgb(126, 112, 86) }, neckSegs: 7, segLen: 1.05, neckTilt: -0.88, jointTilt: 0.1, tailSegs: 8, tailLen: 9.6, whip: true, seat: { y: 5.4, z: 1.25 }, girth: 0.84 }),
};

/* ── 빌더 맵 & 공개 API ─────────────────────────────── */
const BUILDERS = {
  raptor: buildRaptor,
  trike: buildTrike,
  stego: buildStego,
  ptera: buildPtera,
  rex: buildRex,
  brachio: buildBrachio,
  spino: buildSpino,
  anky: buildAnky,
  para: buildPara,
  pachy: buildPachy,
  dilo: buildDilo,
  mosa: buildMosa,
  plesio: buildPlesio,
  megalodon: buildMegalodon,
  archelon: buildArchelon,
  dimetrodon: buildDimetrodon,
  lystro: buildLystro,
  ...FAMILY_DEFS,
};

// 같은 부모·같은 머티리얼의 정적 메시를 하나로 병합 (드로우 콜 절감)
function mergeChildren(group) {
  const buckets = new Map();
  for (const ch of group.children) {
    if (!ch.isMesh || ch.isSkinnedMesh || ch.isSprite) continue;
    const g = ch.geometry;
    if (!g || !g.attributes || !g.attributes.position) continue;
    const sig = ch.material.uuid + '|' + ['position', 'normal', 'uv', 'color'].map((k) => (g.attributes[k] ? 1 : 0)).join('');
    if (!buckets.has(sig)) buckets.set(sig, []);
    buckets.get(sig).push(ch);
  }
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const g0 = list[0].geometry;
    const hasUV = !!g0.attributes.uv, hasColor = !!g0.attributes.color, hasNormal = !!g0.attributes.normal;
    let vCount = 0, iCount = 0;
    for (const m of list) {
      m.updateMatrix();
      vCount += m.geometry.attributes.position.count;
      iCount += m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count;
    }
    const pos = new Float32Array(vCount * 3), nor = new Float32Array(vCount * 3);
    const uv = hasUV ? new Float32Array(vCount * 2) : null;
    const col = hasColor ? new Float32Array(vCount * 3) : null;
    const idx = new Uint32Array(iCount);
    const nm = new THREE.Matrix3();
    const v = new THREE.Vector3();
    let vo = 0, io = 0;
    for (const m of list) {
      const g = m.geometry, p = g.attributes.position, n = g.attributes.normal;
      nm.getNormalMatrix(m.matrix);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrix);
        pos[(vo + i) * 3] = v.x; pos[(vo + i) * 3 + 1] = v.y; pos[(vo + i) * 3 + 2] = v.z;
        if (hasNormal && n) { v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); nor[(vo + i) * 3] = v.x; nor[(vo + i) * 3 + 1] = v.y; nor[(vo + i) * 3 + 2] = v.z; }
        if (hasUV) { uv[(vo + i) * 2] = g.attributes.uv.getX(i); uv[(vo + i) * 2 + 1] = g.attributes.uv.getY(i); }
        if (hasColor) { col[(vo + i) * 3] = g.attributes.color.getX(i); col[(vo + i) * 3 + 1] = g.attributes.color.getY(i); col[(vo + i) * 3 + 2] = g.attributes.color.getZ(i); }
      }
      const gi = g.index;
      if (gi) { for (let k = 0; k < gi.count; k++) idx[io + k] = gi.getX(k) + vo; io += gi.count; }
      else { for (let k = 0; k < p.count; k++) idx[io + k] = k + vo; io += p.count; }
      vo += p.count;
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (hasUV) merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (hasColor) merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    merged.computeBoundingSphere();
    const mm = new THREE.Mesh(merged, list[0].material);
    for (const m of list) group.remove(m);
    group.add(mm);
  }
}
function mergeRig(group) {
  const groups = [];
  group.traverse((o) => { if (o.children && o.children.length > 1 && !o.isMesh) groups.push(o); });
  for (const g of groups) mergeChildren(g);
}

// 20261226b: 안장 티어(1~4) — 공룡의 강함(HP·공격력)에 따라, 하이브리드는 무조건 최상급 티어 4
const SADDLE_TIER4_IDS = new Set(['indominus', 'indoraptor', 'scorpios']);
export function saddleTierFor(id) {
  const sp = SPECIES[id];
  if (!sp) return 1;
  if (SADDLE_TIER4_IDS.has(id)) return 4;
  const score = sp.hp + sp.dmg * 6;
  if (score >= 520) return 4;
  if (score >= 360) return 3;
  if (score >= 230) return 2;
  return 1;
}

// 20261225a: 안장·하네스 — 탑승/안장 착용 시 공룡 등에 가죽 안장과 배·꼬리 스트랩을 보여 준다 (기본 숨김)
// 20261226b: 강한 공룡일수록 4단계로 점점 화려해지는 블록 안장
//   티어1 기본 가죽 / 티어2 짙은 가죽·옆구리 가방·은색 버클·이중 스트랩 / 티어3 철제 장갑판·등 스파이크·붉은 천 / 티어4 흑요석·금테·방패 플레이트·발광 코어·크레스트 깃발
function attachSaddle(rig) {
  const seat = rig.seat || { x: 0, y: rig.height * 0.62, z: 0 };
  const hint = rig.saddleHint || { halfW: rig.radius * 0.55, topY: seat.y, bottomY: Math.max(0.3, seat.y - rig.height * 0.45) };
  const k = clamp(rig.radius * 0.55, 0.34, 1.35);
  const tier = saddleTierFor(rig.speciesId);
  const g = new THREE.Group();
  g.name = 'saddle';
  g.position.set(seat.x || 0, seat.y, seat.z || 0);
  g.userData.saddleTier = tier;
  rig.saddleTier = tier;
  const leather = plainMat(tier === 1 ? 0x8a5226 : tier === 2 ? 0x6b3c1c : tier === 3 ? 0x3c3a40 : 0x23202a, { roughness: 0.82 });
  const dark = plainMat(tier === 1 ? 0x4e2e14 : tier === 2 ? 0x3c2410 : tier === 3 ? 0x26252b : 0x141218, { roughness: 0.86 });
  const light = tier === 4 ? plainMat(0xd4a437, { roughness: 0.32, metalness: 0.7, emissive: 0x5a3d0a, emissiveIntensity: 0.4 })
    : plainMat(tier === 1 ? 0xc08a4a : tier === 2 ? 0x9a6a36 : 0x6a7078, { roughness: tier === 3 ? 0.42 : 0.72, metalness: tier === 3 ? 0.45 : 0 });
  const add = (geo, mat, x, y, z) => addMesh(g, geo, mat, x, y, z);
  // 깔개 + 가죽 안장 시트 + 앞뒤 단단한 가방(폼멜·캔틀)
  add(new THREE.BoxGeometry(0.8 * k, 0.07 * k, 1.05 * k), light, 0, -0.07 * k, 0);
  add(new THREE.BoxGeometry(0.62 * k, 0.15 * k, 0.86 * k), leather, 0, 0.0, 0);
  add(new THREE.BoxGeometry(0.5 * k, 0.17 * k, 0.16 * k), dark, 0, 0.1 * k, 0.42 * k);
  add(new THREE.BoxGeometry(0.5 * k, 0.21 * k, 0.16 * k), dark, 0, 0.12 * k, -0.42 * k);
  // 옆구리 스트랩 — 안장에서 몸 옆면을 타고 배 쪽으로 내려가는 가죽 끈 + 버클
  const hw = hint.halfW + 0.035 * k;
  const strapH = Math.max(0.3, hint.topY - hint.bottomY + 0.12);
  const strapMidY = (hint.topY + hint.bottomY) * 0.5 - seat.y;
  for (const s of [1, -1]) {
    for (const zz of [0.2 * k, -0.26 * k]) {
      add(new THREE.BoxGeometry(0.07 * k, strapH, 0.15 * k), dark, s * hw, strapMidY, zz);
      add(new THREE.BoxGeometry(0.12 * k, 0.1 * k, 0.13 * k), light, s * hw, strapMidY + 0.05 * k, zz);
    }
  }
  // 꼬리 스트랩 — 안장 뒤쪽에서 꼬리 뿌리를 감는 끈
  const tailZ = -Math.max(0.62 * k, 0.5);
  add(new THREE.BoxGeometry(0.52 * k, 0.1 * k, 0.14 * k), dark, 0, -0.2 * k, tailZ);
  for (const s of [1, -1]) add(new THREE.BoxGeometry(0.07 * k, 0.42 * k, 0.14 * k), dark, s * 0.26 * k, -0.4 * k, tailZ);

  const silver = plainMat(0xc9d0d8, { roughness: 0.3, metalness: 0.75 });
  const ironPlate = plainMat(tier === 3 ? 0x7c848e : 0x3a3d46, { roughness: 0.42, metalness: 0.6 });
  const gold = plainMat(0xd4a437, { roughness: 0.28, metalness: 0.72, emissive: 0x4a3308, emissiveIntensity: 0.35 });
  const obsidian = plainMat(0x17151d, { roughness: 0.26, metalness: 0.45 });
  const redCloth = plainMat(0xb2322a, { roughness: 0.82 });
  const energy = plainMat(0x7fe8ff, { roughness: 0.2, emissive: 0x4fd2ff, emissiveIntensity: 1.5 });

  if (tier >= 2) {
    // 티어2+: 옆구리 가방 2개 + 은색 버클 + 이중 스트랩
    for (const s of [1, -1]) {
      add(new THREE.BoxGeometry(0.24 * k, 0.3 * k, 0.34 * k), leather, s * (hw + 0.13 * k), strapMidY * 0.52, 0.02 * k);
      add(new THREE.BoxGeometry(0.26 * k, 0.09 * k, 0.36 * k), dark, s * (hw + 0.13 * k), strapMidY * 0.52 + 0.17 * k, 0.02 * k);
      add(new THREE.BoxGeometry(0.05 * k, 0.1 * k, 0.14 * k), silver, s * (hw + 0.015 * k), strapMidY + 0.2 * k, 0.2 * k);
      add(new THREE.BoxGeometry(0.06 * k, strapH * 0.8, 0.12 * k), dark, s * hw, strapMidY - 0.02 * k, 0.02 * k);
    }
  }
  if (tier >= 3) {
    // 티어3+: 철제/다크메탈 장갑판 + 등 뒤 보호 가드·스파이크 + 붉은 천 장식
    add(new THREE.BoxGeometry(0.7 * k, 0.08 * k, 0.5 * k), ironPlate, 0, 0.11 * k, 0);
    add(new THREE.BoxGeometry(0.66 * k, 0.1 * k, 0.18 * k), ironPlate, 0, 0.15 * k, -0.36 * k);
    for (const s of [1, -1]) {
      add(new THREE.BoxGeometry(0.1 * k, 0.34 * k, 0.5 * k), ironPlate, s * 0.36 * k, -0.02 * k, 0);
      for (let i = 0; i < 3; i++) {
        const sp = add(new THREE.ConeGeometry(0.09 * k, 0.3 * k, 4), ironPlate, 0, 0.14 * k, (-0.56 - i * 0.16) * k);
        sp.rotation.x = -0.35;
      }
    }
    const cl1 = add(new THREE.BoxGeometry(0.36 * k, 0.06 * k, 0.46 * k), redCloth, 0, -0.02 * k, -0.72 * k); cl1.rotation.x = 0.5;
    const cl2 = add(new THREE.BoxGeometry(0.3 * k, 0.05 * k, 0.3 * k), redCloth, 0, -0.22 * k, -0.95 * k); cl2.rotation.x = 0.95;
  }
  if (tier >= 4) {
    // 티어4(최강·하이브리드): 흑요석 + 금색 림 트림 + 옆구리 방패 플레이트 + 발광 에너지 코어 + 등 뒤 크레스트 깃발
    for (const s of [1, -1]) add(new THREE.BoxGeometry(0.06 * k, 0.1 * k, 0.92 * k), gold, s * 0.42 * k, 0.08 * k, 0);
    add(new THREE.BoxGeometry(0.74 * k, 0.09 * k, 0.07 * k), gold, 0, 0.1 * k, 0.48 * k);
    add(new THREE.BoxGeometry(0.74 * k, 0.09 * k, 0.07 * k), gold, 0, 0.11 * k, -0.48 * k);
    for (const s of [1, -1]) {
      add(new THREE.BoxGeometry(0.1 * k, 0.42 * k, 0.62 * k), obsidian, s * (hw + 0.11 * k), strapMidY * 0.72, 0);
      add(new THREE.BoxGeometry(0.055 * k, 0.5 * k, 0.7 * k), gold, s * (hw + 0.17 * k), strapMidY * 0.72, 0);
      add(new THREE.BoxGeometry(0.07 * k, 0.2 * k, 0.2 * k), gold, s * (hw + 0.06 * k), strapMidY + 0.3 * k, 0.32 * k);
    }
    // 발광 에너지 코어
    add(new THREE.BoxGeometry(0.34 * k, 0.16 * k, 0.2 * k), obsidian, 0, 0.22 * k, -0.3 * k);
    add(new THREE.BoxGeometry(0.22 * k, 0.1 * k, 0.22 * k), energy, 0, 0.26 * k, -0.3 * k);
    // 등 뒤 뾰족 크레스트 깃발 5개 (흑요석·금 교차)
    for (let i = 0; i < 5; i++) {
      const zz = (-0.56 - i * 0.15) * k;
      const hh = (0.52 - i * 0.05) * k;
      const crest = add(new THREE.ConeGeometry(0.075 * k, hh, 4), i % 2 ? gold : obsidian, 0, 0.16 * k + hh * 0.42, zz);
      crest.rotation.x = -0.42;
    }
    // 좌우 깃발 장식
    for (const s of [1, -1]) {
      const flag = add(new THREE.BoxGeometry(0.05 * k, 0.24 * k, 0.44 * k), redCloth, s * 0.5 * k, 0.16 * k, -0.66 * k); flag.rotation.x = 0.35;
      add(new THREE.BoxGeometry(0.06 * k, 0.06 * k, 0.48 * k), gold, s * 0.5 * k, 0.28 * k, -0.66 * k);
    }
  }
  g.visible = false;
  rig.group.add(g);
  rig.saddle = g;
  return g;
}

export function buildDino(id) {
  const b = BUILDERS[id];
  if (!b) throw new Error('unknown dino: ' + id);
  beginSkin(id);
  let rig;
  try {
    rig = b();
    rig.group.rotation.order = 'YXZ';
    try { attachSaddle(rig); } catch (err) { console.warn('saddle skip', id, err); }
    try { mergeRig(rig.group); } catch (err) { console.warn('merge skip', id, err); }
  } finally {
    _skinCtx = null;
  }
  return rig;
}
export const DINO_IDS = Object.keys(BUILDERS);

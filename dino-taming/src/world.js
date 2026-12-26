// DINO TAMER — 선사시대 오픈 월드 (초원·정글·화산·사막·설원·해변/바다 바이옴)
// 20261216b: 월드 반경 140m → 800m (1,600m × 1,600m, 면적 약 32배) 대확장
import THREE from './three.js?v=20261226c';
import { clamp, lerp, smoothstep, mulberry32, rgb, mixRgb, TAU } from './util.js?v=20261226c';
import { groundTexture, skyTexture, cloudTexture, glowTexture } from './textures.js?v=20261226c';

export const WORLD = {
  radius: 800,          // 대륙 반경 — 지름 1,600m (기존 280m의 약 5.7배)
  playRadius: 782,      // 플레이어·공룡 이동 한계 반경
  boundary: 795,        // 외곽 산맥 시작 반경
  mountainTop: 945,     // 외곽 산맥 정상 반경
  waterY: -0.55,
  // 20261216b 추가: 바다 대확장·심해화 + 설원에서 초원을 가로질러 바다로 흐르는 강
  ocean: { x: 500, z: -280, r: 370, deep: 230, maxDepth: 36 },
  river: { width: 16, bank: 30, ribbon: 26, depth: 3.0 },
  volcano: { x: -390, z: -360, r: 200 },
  jungle: { x: 350, z: 320, r: 265 },
  desert: { x: 10, z: -560, r: 200 },
  snow: { x: -480, z: 200, r: 265 },
  camp: { x: 0, z: 4 },
};

// 강 경로 — 설원 고원(-365,130)에서 초원을 구불구불 가로질러 바다(235,-130)로 합류
const RIVER_CTRL = [
  [-365, 130], [-285, 105], [-205, 55], [-140, 5], [-70, -28], [5, -55], [82, -66], [140, -82], [185, -102], [235, -130],
];
const _riverCurve = new THREE.CatmullRomCurve3(RIVER_CTRL.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'catmullrom', 0.5);
export const RIVER = _riverCurve.getPoints(48).map((v) => ({ x: v.x, z: v.z }));
const RIVER_SEGS = [];
for (let i = 0; i < RIVER.length - 1; i++) RIVER_SEGS.push([RIVER[i].x, RIVER[i].z, RIVER[i + 1].x, RIVER[i + 1].z]);

/** (x,z)에서 강 중심선까지의 최단 거리(m) — 강 밖 먼 곳은 빠르게 999 반환 */
export function riverDist(x, z) {
  if (x < -420 || x > 290 || z < -190 || z > 190) return 999;
  let best = 1e9;
  for (let i = 0; i < RIVER_SEGS.length; i++) {
    const s = RIVER_SEGS[i];
    const vx = s[2] - s[0], vz = s[3] - s[1];
    const wx = x - s[0], wz = z - s[1];
    const L2 = vx * vx + vz * vz || 1;
    let t = (wx * vx + wz * vz) / L2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = wx - vx * t, dz = wz - vz * t;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

export const BIOMES = {
  plains: { id: 'plains', name: '초원', icon: '🌾', fog: 0xcfd8bd, near: 120, far: 440, sun: 2.6, sunColor: 0xfff0d0, hemi: 1.15, hemiSky: 0xcfe8ff, hemiGround: 0x6f7a4a, bg: 0x8fc0e0 },
  jungle: { id: 'jungle', name: '정글', icon: '🌴', fog: 0xa4c79c, near: 80, far: 340, sun: 2.05, sunColor: 0xfff2d8, hemi: 0.95, hemiSky: 0xbfe6cf, hemiGround: 0x3f5a34, bg: 0x8fc0e0 },
  volcano: { id: 'volcano', name: '화산 지대', icon: '🌋', fog: 0x6e4c40, near: 70, far: 280, sun: 1.85, sunColor: 0xffb68a, hemi: 0.82, hemiSky: 0xd6a58a, hemiGround: 0x3a2a24, bg: 0x3a3330 },
  desert: { id: 'desert', name: '사막', icon: '🏜️', fog: 0xf0d8a8, near: 115, far: 430, sun: 3.0, sunColor: 0xfff2c8, hemi: 1.25, hemiSky: 0xdff0ff, hemiGround: 0xb99a66, bg: 0x9fc6e6 },
  snow: { id: 'snow', name: '설원', icon: '❄️', fog: 0xdbe8f4, near: 85, far: 360, sun: 2.2, sunColor: 0xeaf3ff, hemi: 1.3, hemiSky: 0xe6f2ff, hemiGround: 0x9aa8b8, bg: 0xa8c4dc },
  beach: { id: 'beach', name: '해변', icon: '🏖️', fog: 0xc8e0e8, near: 130, far: 460, sun: 2.8, sunColor: 0xfff4dc, hemi: 1.2, hemiSky: 0xcfeaff, hemiGround: 0xa89a6a, bg: 0x8fc8e8 },
  ocean: { id: 'ocean', name: '바다', icon: '🌊', fog: 0xbcdcf0, near: 130, far: 460, sun: 2.8, sunColor: 0xfff4dc, hemi: 1.2, hemiSky: 0xcfeaff, hemiGround: 0x3a6a84, bg: 0x8fc8e8 },
};

export function heightAt(x, z) {
  const d = Math.hypot(x, z);
  const flat = smoothstep(18, 190, d);
  let h = (0.9 * Math.sin(x * 0.0076) + 0.7 * Math.cos(z * 0.0088) + 0.5 * Math.sin((x + z) * 0.0052) + 0.3 * Math.sin(x * 0.021 + z * 0.013)) * flat;

  // 정글 고원
  const dj = Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z);
  h += 2.4 * (1 - smoothstep(50, 310, dj));

  // 화산
  const dv = Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z);
  const cone = Math.max(0, 1 - smoothstep(14, 235, dv));
  h += 34 * Math.pow(cone, 1.25);
  h -= 11 * (1 - smoothstep(0, 30, dv));

  // 사막 모래언덕
  const dd = Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z);
  const wd = 1 - smoothstep(60, 270, dd);
  h += wd * (3.2 + 2.8 * Math.sin(x * 0.03 + z * 0.01) * Math.cos(z * 0.025));

  // 설원 고원
  const ds = Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z);
  const ws = 1 - smoothstep(60, 330, ds);
  h += ws * (3.4 + 3.0 * Math.sin(x * 0.017) * Math.sin(z * 0.015 + 1) + 1.6 * Math.sin((x + z) * 0.0095));

  // 바다 분지 (해변 → 점점 깊어지는 대양 심해)
  const doo = Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
  const t = 1 - smoothstep(WORLD.ocean.deep, WORLD.ocean.r, doo);
  if (t > 0) h = h * (1 - t) - WORLD.ocean.maxDepth * Math.pow(t, 1.15);

  // 강: 설원 고원에서 초원을 가로질러 바다로 흐르는 구비진 물결
  const dr = riverDist(x, z);
  if (dr < WORLD.river.bank) {
    const rk = 1 - smoothstep(WORLD.river.width * 0.5, WORLD.river.bank, dr);
    h = lerp(h, WORLD.waterY - WORLD.river.depth, rk);
  }

  // 세계 외곽 산맥
  h += 58 * smoothstep(WORLD.boundary, WORLD.mountainTop, d);
  // 20261225a: 네모네모 복셀 지형 — 육지는 일정 높이 계단(1.6m)으로 스냅. 지형 메시와 충돌·발 위치가 모두 이 heightAt를 쓰므로 정확히 일치한다
  if (h > WORLD.waterY + 0.6) h = Math.round(h / 1.6) * 1.6;
  return h;
}

export function isWater(x, z) { return heightAt(x, z) < WORLD.waterY + 0.1; }
export function isDeepWater(x, z) { return heightAt(x, z) < WORLD.waterY - 1.1; }

export function biomeAt(x, z) {
  const h = heightAt(x, z);
  const doo = Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
  if (doo < WORLD.ocean.r + 46 && h < WORLD.waterY + 0.15) return BIOMES.ocean;
  if (doo < WORLD.ocean.r + 52 && h < WORLD.waterY + 2.3) return BIOMES.beach;
  if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 200) return BIOMES.volcano;
  if (Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z) < 265) return BIOMES.jungle;
  if (Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z) < 265) return BIOMES.snow;
  if (Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z) < 200) return BIOMES.desert;
  if (h > 20) return BIOMES.snow;
  return BIOMES.plains;
}

/* ── 식생·지형 소품 빌더 ──────────────────────────────── */

function frondGeometry(len, width, arch = 1.05, segs = 8, colA = rgb(52, 110, 44), colB = rgb(108, 168, 62)) {
  const pos = [], col = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = len * t;
    const y = arch * len * (Math.sin(t * Math.PI * 0.62) * 0.55 - t * t * 0.62);
    const w = width * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.93)), 0.65) * (1 - t * 0.25);
    const c = mixRgb(colA, colB, t);
    pos.push(-w, y - w * 0.28, z);
    pos.push(0, y + w * 0.14, z);
    pos.push(w, y - w * 0.28, z);
    col.push(c[0] * 0.86, c[1] * 0.86, c[2] * 0.86, c[0], c[1], c[2], c[0] * 0.86, c[1] * 0.86, c[2] * 0.86);
    if (i < segs) {
      const a = i * 3, b = (i + 1) * 3;
      idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

let _frondMat = null;
function leafMat() {
  if (!_frondMat) _frondMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, side: THREE.DoubleSide });
  return _frondMat;
}

const TRUNK_COLORS = [0x8a6a44, 0x7a5c3a, 0x94744c, 0x6e5538, 0x9a7a52];
const barkMats = TRUNK_COLORS.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 }));

export function makePalm(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = barkMats[Math.floor(rng() * barkMats.length)];
  const H = (5.2 + rng() * 2.6) * scale;
  const bend = (rng() - 0.5) * 0.35;
  let y = 0, x = 0, ang = 0;
  const segs = 6, segH = H / segs;
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const r0 = lerp(0.34, 0.17, t) * scale, r1 = lerp(0.34, 0.17, t + 1 / segs) * scale;
    const seg = new THREE.Mesh(new THREE.BoxGeometry(r1 * 2, segH * 1.08, r1 * 2), mat);
    ang = bend * t;
    x += Math.sin(ang) * segH;
    seg.position.set(x, y + segH / 2, 0);
    seg.rotation.z = -ang;
    g.add(seg);
    y += Math.cos(ang) * segH;
  }
  const frondMat = new THREE.MeshStandardMaterial({ color: 0x4f9a3e, roughness: 0.86, flatShading: true });
  const frondMat2 = new THREE.MeshStandardMaterial({ color: 0x6fb24a, roughness: 0.86, flatShading: true });
  const n = 8;
  for (let i = 0; i < n; i++) {
    const len = (2.5 + rng() * 0.9) * scale;
    const fr = new THREE.Group();
    fr.position.set(x, y - 0.08, 0);
    fr.rotation.y = (i / n) * TAU + rng() * 0.3;
    fr.rotation.x = -0.32 - rng() * 0.25;
    for (let k = 0; k < 3; k++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry((0.62 - k * 0.12) * scale, 0.07 * scale, len * 0.42), k % 2 ? frondMat2 : frondMat);
      blade.position.set(0, -k * 0.16 * scale - 0.05, len * (0.2 + k * 0.3));
      blade.rotation.x = k * 0.28;
      fr.add(blade);
    }
    g.add(fr);
  }
  if (rng() < 0.6) {
    const cm = new THREE.MeshStandardMaterial({ color: 0x5a4028, roughness: 0.9, flatShading: true });
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.3 * scale, 0.3 * scale, 0.3 * scale), cm);
      c.position.set(x + Math.cos(i * 2.1) * 0.22 * scale, y - 0.32 * scale, Math.sin(i * 2.1) * 0.22 * scale);
      g.add(c);
    }
  }
  return g;
}

const PINE_GREENS = [0x2f6038, 0x356b3c, 0x2a5634, 0x3d7744];
const SNOW_CAP = new THREE.MeshStandardMaterial({ color: 0xf2f7fb, roughness: 0.85, flatShading: true });

export function makePine(rng, scale = 1, snowy = false) {
  const g = new THREE.Group();
  const H = (4.6 + rng() * 2.4) * scale;
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(0.46 * scale, H * 0.62, 0.46 * scale), barkMats[Math.floor(rng() * barkMats.length)]);
  trunk.position.y = H * 0.31;
  g.add(trunk);
  const mat = new THREE.MeshStandardMaterial({ color: PINE_GREENS[Math.floor(rng() * PINE_GREENS.length)], roughness: 0.9, flatShading: true });
  const tiers = 5;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const r = lerp(1.85, 0.5, t) * scale * (0.9 + rng() * 0.2);
    const h = lerp(1.75, 1.05, t) * scale;
    const cy = H * 0.42 + t * H * 0.52;
    const cone = new THREE.Mesh(new THREE.BoxGeometry(r * 1.75, h * 0.62, r * 1.75), mat);
    cone.position.y = cy;
    cone.rotation.y = rng() * TAU;
    g.add(cone);
    const top = new THREE.Mesh(new THREE.BoxGeometry(r * 1.1, h * 0.5, r * 1.1), mat);
    top.position.y = cy + h * 0.42;
    top.rotation.y = cone.rotation.y;
    g.add(top);
    if (snowy) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(r * 0.95, h * 0.26, r * 0.95), SNOW_CAP);
      cap.position.y = cy + h * 0.52;
      cap.rotation.y = cone.rotation.y;
      g.add(cap);
    }
  }
  return g;
}

export function makeBroadleaf(rng, scale = 1, autumn = false) {
  const g = new THREE.Group();
  const H = (3.4 + rng() * 1.8) * scale;
  const mat = barkMats[Math.floor(rng() * barkMats.length)];
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(0.62 * scale, H, 0.62 * scale), mat);
  trunk.position.y = H / 2;
  g.add(trunk);
  for (let i = 0; i < 2; i++) {
    const br = new THREE.Mesh(new THREE.BoxGeometry(0.22 * scale, 1.6 * scale, 0.22 * scale), mat);
    br.position.set((rng() - 0.5) * 0.6, H * 0.82, (rng() - 0.5) * 0.6);
    br.rotation.z = (rng() - 0.5) * 1.3;
    br.rotation.x = (rng() - 0.5) * 1.0;
    g.add(br);
  }
  const palettes = autumn
    ? [[0xb87a32, 0xcf963e, 0xa06328]]
    : [[0x4d8a3c, 0x5e9d44, 0x3f7834], [0x6b9a3a, 0x7cae44, 0x568a34], [0x4a8444, 0x5f9a50, 0x3c7038]];
  const pal = palettes[Math.floor(rng() * palettes.length)];
  const blobs = 5 + Math.floor(rng() * 2);
  for (let i = 0; i < blobs; i++) {
    const r = (1.25 + rng() * 0.75) * scale;
    const m = new THREE.MeshStandardMaterial({ color: pal[Math.floor(rng() * pal.length)], roughness: 0.9, flatShading: true });
    const blob = new THREE.Mesh(new THREE.BoxGeometry(r * 1.55, r * 1.25, r * 1.55), m);
    const a = (i / blobs) * TAU + rng();
    blob.position.set(Math.cos(a) * (0.75 + rng() * 0.7) * scale, H + (rng() * 1.2 - 0.15) * scale, Math.sin(a) * (0.75 + rng() * 0.7) * scale);
    blob.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI, (rng() - 0.5) * 0.25);
    g.add(blob);
  }
  return g;
}

export function makeDeadTree(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3a322e, roughness: 1 });
  const H = (3.0 + rng() * 1.5) * scale;
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(0.4 * scale, H, 0.4 * scale), mat);
  trunk.position.y = H / 2; trunk.rotation.z = (rng() - 0.5) * 0.2;
  g.add(trunk);
  for (let i = 0; i < 3; i++) {
    const br = new THREE.Mesh(new THREE.BoxGeometry(0.18 * scale, (1.3 + rng() * 1.1) * scale, 0.18 * scale), mat);
    const a = rng() * TAU;
    br.position.set(Math.cos(a) * 0.55 * scale, H * (0.55 + rng() * 0.35), Math.sin(a) * 0.55 * scale);
    br.rotation.z = Math.cos(a) * 1.05;
    br.rotation.x = -Math.sin(a) * 1.05;
    g.add(br);
  }
  return g;
}

export function makeCactus(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: rng() < 0.5 ? 0x4f8a52 : 0x5b9460, roughness: 0.85, flatShading: true });
  const H = (1.5 + rng() * 1.6) * scale;
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(0.48 * scale, H + 0.44 * scale, 0.48 * scale), mat);
  trunk.position.y = H / 2 + 0.22 * scale;
  g.add(trunk);
  for (let i = 0; i < 2; i++) {
    if (rng() < 0.3) continue;
    const s = i ? 1 : -1;
    const ax = new THREE.Mesh(new THREE.BoxGeometry(0.5 * scale, 0.3 * scale, 0.3 * scale), mat);
    ax.position.set(s * 0.42 * scale, H * 0.55 + rng() * 0.3, 0);
    g.add(ax);
    const upH = (0.5 + rng() * 0.35) * scale;
    const up = new THREE.Mesh(new THREE.BoxGeometry(0.3 * scale, upH, 0.3 * scale), mat);
    up.position.set(s * 0.66 * scale, H * 0.55 + 0.42 * scale + upH * 0.4, 0);
    g.add(up);
  }
  const fm = new THREE.MeshStandardMaterial({ color: rng() < 0.5 ? 0xf27aa0 : 0xf5d04a, roughness: 0.6, flatShading: true });
  const fl = new THREE.Mesh(new THREE.BoxGeometry(0.2 * scale, 0.2 * scale, 0.2 * scale), fm);
  fl.position.set(0, H + 0.35 * scale, 0);
  g.add(fl);
  return g;
}

export function makeDryBush(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xa08a58, roughness: 1, flatShading: true });
  for (let i = 0; i < 7; i++) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(0.07 * scale, (0.5 + rng() * 0.5) * scale, 0.07 * scale), mat);
    const a = (i / 7) * TAU + rng();
    st.position.set(Math.cos(a) * 0.14 * scale, 0.25 * scale, Math.sin(a) * 0.14 * scale);
    st.rotation.z = -Math.cos(a) * 0.6; st.rotation.x = Math.sin(a) * 0.6;
    g.add(st);
  }
  return g;
}

function jitterGeo(geo, amt, rng) {
  const p = geo.attributes.position;
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(2)},${p.getY(i).toFixed(2)},${p.getZ(i).toFixed(2)}`;
    let o = seen.get(key);
    if (!o) { o = [(rng() - 0.5) * amt, (rng() - 0.5) * amt, (rng() - 0.5) * amt]; seen.set(key, o); }
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

const rockGeos = { boulders: [], spires: [], slabs: [], smalls: [] };
export function initRockGeos() {
  if (rockGeos.boulders.length) return;
  const r = mulberry32(777);
  for (let i = 0; i < 6; i++) {
    const g = new THREE.DodecahedronGeometry(1, i % 2 ? 1 : 0);
    jitterGeo(g, 0.42, r);
    g.scale(1, 0.72 + r() * 0.35, 1);
    g.computeVertexNormals();
    rockGeos.boulders.push(g);
  }
  for (let i = 0; i < 4; i++) {
    const g = new THREE.ConeGeometry(1, 2.6 + r(), 6, 2);
    jitterGeo(g, 0.3, r);
    rockGeos.spires.push(g);
  }
  for (let i = 0; i < 4; i++) {
    const g = new THREE.DodecahedronGeometry(1, 1);
    jitterGeo(g, 0.25, r);
    g.scale(1.7, 0.38, 1.25);
    g.computeVertexNormals();
    rockGeos.slabs.push(g);
  }
  for (let i = 0; i < 3; i++) {
    const g = new THREE.DodecahedronGeometry(1, 0);
    jitterGeo(g, 0.3, r);
    g.computeVertexNormals();
    rockGeos.smalls.push(g);
  }
}

const ROCK_MATS = {
  gray: new THREE.MeshStandardMaterial({ color: 0x979083, roughness: 0.96, flatShading: true }),
  warm: new THREE.MeshStandardMaterial({ color: 0xa39680, roughness: 0.96, flatShading: true }),
  dark: new THREE.MeshStandardMaterial({ color: 0x4b4541, roughness: 0.95, flatShading: true }),
  basalt: new THREE.MeshStandardMaterial({ color: 0x3a3432, roughness: 0.95, flatShading: true }),
  mossy: new THREE.MeshStandardMaterial({ color: 0x7b8570, roughness: 0.98, flatShading: true }),
  red: new THREE.MeshStandardMaterial({ color: 0xa86f52, roughness: 0.96, flatShading: true }),
  sand: new THREE.MeshStandardMaterial({ color: 0xcda46c, roughness: 0.97, flatShading: true }),
  snow: new THREE.MeshStandardMaterial({ color: 0xe2eaf1, roughness: 0.9, flatShading: true }),
};

export function makeRock(rng, kind, matName) {
  const g = new THREE.Group();
  const mat = ROCK_MATS[matName] || ROCK_MATS.gray;
  const r = rng();
  let colliderR = 0; // 20261225b: 바위 클러스터의 수평 충돌 반경 (스케일 적용 전 값)
  // 20261225a: 네모난 블록 바위 — 둥근 다면체 대신 BoxGeometry 조각들을 겹쳐 쌓은 클러스터
  if (kind === 'boulder') {
    const s = 0.7 + rng() * 1.9;
    colliderR = s * 1.15;
    const m = new THREE.Mesh(new THREE.BoxGeometry(s * 1.7 * (0.85 + r * 0.3), s * 1.15, s * 1.5 * (0.8 + rng() * 0.3)), mat);
    m.position.y = s * 0.55; m.rotation.y = (rng() - 0.5) * 0.5;
    g.add(m);
    const m2 = new THREE.Mesh(new THREE.BoxGeometry(s * 0.95, s * 0.85, s * 0.9), mat);
    m2.position.set(s * 0.72, s * 0.38, s * 0.32); m2.rotation.y = rng() * 0.6;
    g.add(m2);
    if (rng() < 0.45) {
      const m3 = new THREE.Mesh(new THREE.BoxGeometry(s * 0.6, s * 0.5, s * 0.55), mat);
      m3.position.set(-s * 0.7, s * 0.24, -s * 0.35); m3.rotation.y = rng() * 0.8;
      g.add(m3);
    }
  } else if (kind === 'spire') {
    const s = 0.8 + rng() * 1.3;
    colliderR = s * 0.72;
    const h = s * (1.1 + rng() * 0.7);
    let yy = 0;
    for (let i = 0; i < 3; i++) {
      const w = s * (1.15 - i * 0.27), hh = h * (0.62 - i * 0.09);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, w), mat);
      m.position.set((rng() - 0.5) * 0.18 * s, yy + hh / 2, (rng() - 0.5) * 0.18 * s);
      m.rotation.y = (rng() - 0.5) * 0.5;
      g.add(m); yy += hh * 0.82;
    }
  } else if (kind === 'slab') {
    const s = 0.9 + rng() * 1.5;
    colliderR = s * 1.45;
    const base = new THREE.Mesh(new THREE.BoxGeometry(s * 3.0, s * 0.5, s * 2.2), mat);
    base.position.y = s * 0.25; base.rotation.y = (rng() - 0.5) * 0.4;
    g.add(base);
    const top = new THREE.Mesh(new THREE.BoxGeometry(s * 1.8, s * 0.34, s * 1.3), mat);
    top.position.set(s * 0.3, s * 0.62, -s * 0.2); top.rotation.y = rng() * 0.8;
    g.add(top);
  } else {
    colliderR = 0.65;
    for (let i = 0; i < 3; i++) {
      const s = 0.22 + rng() * 0.4;
      const m = new THREE.Mesh(new THREE.BoxGeometry(s * 1.5, s * 1.1, s * 1.3), mat);
      m.position.set((rng() - 0.5) * 1.0, s * 0.55, (rng() - 0.5) * 1.0);
      m.rotation.y = rng() * 3;
      g.add(m);
    }
  }
  g.userData.colliderR = colliderR;
  return g;
}

export function makeFern(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3d8a3a, roughness: 0.86, flatShading: true });
  const mat2 = new THREE.MeshStandardMaterial({ color: 0x63b04a, roughness: 0.86, flatShading: true });
  const n = 6 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const len = (0.8 + rng() * 0.7) * scale;
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.16 * scale, 0.05 * scale, len), i % 2 ? mat : mat2);
    f.position.set((rng() - 0.5) * 0.2, 0.16 + rng() * 0.1, (rng() - 0.5) * 0.2);
    f.rotation.y = (i / n) * TAU + rng() * 0.4;
    f.rotation.x = 0.4 + rng() * 0.35;
    g.add(f);
  }
  return g;
}

export function makeBush(rng, scale = 1) {
  const g = new THREE.Group();
  const cols = [0x3f7a3a, 0x4c8a42, 0x356b34];
  for (let i = 0; i < 4; i++) {
    const w = (0.75 + rng() * 0.5) * scale;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, w * 0.72, w), new THREE.MeshStandardMaterial({ color: cols[Math.floor(rng() * 3)], roughness: 0.95, flatShading: true }));
    m.position.set((rng() - 0.5) * 0.9 * scale, (0.3 + rng() * 0.25) * scale, (rng() - 0.5) * 0.9 * scale);
    m.rotation.y = rng() * Math.PI;
    g.add(m);
  }
  return g;
}

/* ── 채집 가능한 채소·열매 모델 ───────────────────────── */
export function makeCarrot() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.5, 0.26), new THREE.MeshStandardMaterial({ color: 0xf07f22, roughness: 0.65, flatShading: true }));
  body.position.y = 0.3;
  g.add(body);
  const tip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), body.material);
  tip.position.y = 0.02; g.add(tip);
  const leafM = new THREE.MeshStandardMaterial({ color: 0x4f9f3c, roughness: 0.8, flatShading: true });
  for (let i = 0; i < 4; i++) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.42, 0.07), leafM);
    l.position.set(Math.cos(i * 1.57) * 0.07, 0.84, Math.sin(i * 1.57) * 0.07);
    l.rotation.z = Math.cos(i * 1.57) * 0.32;
    l.rotation.x = -Math.sin(i * 1.57) * 0.32;
    g.add(l);
  }
  return g;
}

export function makeCabbage() {
  const g = new THREE.Group();
  const inner = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.42, 0.5), new THREE.MeshStandardMaterial({ color: 0xbfe07a, roughness: 0.75, flatShading: true }));
  inner.position.y = 0.28;
  g.add(inner);
  const outerM = new THREE.MeshStandardMaterial({ color: 0x6fb24c, roughness: 0.8, flatShading: true });
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.5), outerM);
    const a = (i / 7) * TAU;
    leaf.position.set(Math.cos(a) * 0.28, 0.18 + (i % 2) * 0.05, Math.sin(a) * 0.28);
    leaf.rotation.y = -a + Math.PI / 2; leaf.rotation.z = 0.3;
    g.add(leaf);
  }
  return g;
}

export function makePumpkin() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xe87b1e, roughness: 0.55, flatShading: true });
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.48), mat);
  core.position.y = 0.36; g.add(core);
  const side = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.5, 0.62), mat);
  side.position.y = 0.36; g.add(side);
  for (const s of [1, -1]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.44, 0.42), mat);
    l.position.set(s * 0.38, 0.36, 0); g.add(l);
  }
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.12), new THREE.MeshStandardMaterial({ color: 0x4c6b2e, roughness: 0.9, flatShading: true }));
  stem.position.y = 0.74; stem.rotation.z = 0.25;
  g.add(stem);
  return g;
}

export function makeBerryBush(berryColor = 0xd9344a) {
  const g = new THREE.Group();
  const leafM = new THREE.MeshStandardMaterial({ color: 0x3d7d3f, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 5; i++) {
    const w = 0.5 + (i % 2) * 0.16;
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, w * 0.7, w), leafM);
    b.position.set(Math.cos(i * 1.4) * 0.3, 0.34 + (i % 3) * 0.12, Math.sin(i * 1.4) * 0.3);
    b.rotation.y = i * 0.7;
    g.add(b);
  }
  const berryM = new THREE.MeshStandardMaterial({ color: berryColor, roughness: 0.35, emissive: berryColor, emissiveIntensity: 0.18, flatShading: true });
  const spots = [[0.3, 0.5, 0.28], [-0.3, 0.44, 0.26], [0.12, 0.62, -0.32], [-0.24, 0.58, -0.24], [0.36, 0.36, -0.1], [-0.06, 0.74, 0.1], [0.05, 0.4, 0.42]];
  for (const [x, y, z] of spots) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.15), berryM);
    b.position.set(x, y, z);
    g.add(b);
  }
  return g;
}

export function makeFernShoot() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x4a9a44, roughness: 0.85, flatShading: true });
  const mat2 = new THREE.MeshStandardMaterial({ color: 0x86c45a, roughness: 0.85, flatShading: true });
  for (let i = 0; i < 5; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.07, 0.55), i % 2 ? mat : mat2);
    f.position.set(Math.cos((i / 5) * TAU) * 0.1, 0.2, Math.sin((i / 5) * TAU) * 0.1);
    f.rotation.y = (i / 5) * TAU;
    f.rotation.x = 0.6;
    g.add(f);
  }
  return g;
}

export function makeAvocado() {
  const g = new THREE.Group();
  // 반으로 잘린 아보카도(네모 블록 버전) — 껍질, 크림색 과육, 씨앗
  const skin = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.58), new THREE.MeshStandardMaterial({ color: 0x3f6b2a, roughness: 0.55, flatShading: true }));
  skin.position.y = 0.11;
  g.add(skin);
  const flesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.5), new THREE.MeshStandardMaterial({ color: 0xd9e07a, roughness: 0.6, flatShading: true }));
  flesh.position.y = 0.25;
  g.add(flesh);
  const pit = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.17), new THREE.MeshStandardMaterial({ color: 0x7a4a26, roughness: 0.45, flatShading: true }));
  pit.position.set(0, 0.34, -0.04);
  g.add(pit);
  return g;
}

export function makeShell() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0xf0d8c0, roughness: 0.55, flatShading: true });
  const s = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.4), m);
  s.position.y = 0.07;
  g.add(s);
  for (let i = 0; i < 4; i++) {
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.26), m);
    r.position.set((i - 1.5) * 0.065, 0.15, 0); r.rotation.y = (i - 1.5) * 0.2;
    g.add(r);
  }
  return g;
}

/* ── 20261226b: 자연 공룡알 둥지 · 하이브리드 알 (네모네모 블록) ──────── */
// 자연 공룡알 둥지 — 흰 껍질에 갈색 점박이 블록 알 3개가 나뭇가지 둥지에 둥실. 빈손으로 탭해 획득한다
export function makeDinoEggNest() {
  const g = new THREE.Group();
  const twigM = new THREE.MeshStandardMaterial({ color: 0x8a663c, roughness: 0.95, flatShading: true });
  const twigD = new THREE.MeshStandardMaterial({ color: 0x5f4426, roughness: 0.95, flatShading: true });
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.16, 1.75), twigD); base.position.y = 0.08; g.add(base);
  const ring = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.1, 1.45), twigM); ring.position.y = 0.17; g.add(ring);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2, r = 0.86;
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.2, 0.2), i % 2 ? twigM : twigD);
    t.position.set(Math.cos(a) * r, 0.2 + (i % 2) * 0.06, Math.sin(a) * r);
    t.rotation.y = -a + Math.PI / 2; t.rotation.z = ((i % 3) - 1) * 0.12;
    g.add(t);
  }
  const eggM = new THREE.MeshStandardMaterial({ color: 0xf5eedc, roughness: 0.7, flatShading: true });
  const spotM = new THREE.MeshStandardMaterial({ color: 0x9a7b4e, roughness: 0.8, flatShading: true });
  const eggs = [[0, 0.52, 0.02, 0, 1.12], [0.38, 0.48, 0.24, 0.55, 1], [-0.36, 0.48, -0.2, -0.45, 1]];
  for (const [ex, ey, ez, ry, sc] of eggs) {
    const e = new THREE.Group();
    e.position.set(ex, ey, ez); e.rotation.y = ry; e.rotation.z = ex * 0.32; e.scale.setScalar(sc);
    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.58, 0.44), eggM); e.add(shell);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.28), eggM); top.position.y = 0.33; e.add(top);
    const bot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), eggM); bot.position.y = -0.32; e.add(bot);
    for (const [sx, sy, sz] of [[0.23, 0.12, 0.06], [-0.21, -0.08, 0.14], [0.06, 0.24, 0.23], [-0.13, -0.22, -0.23], [0.22, -0.16, -0.16], [-0.06, 0.06, -0.23]]) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.05), spotM);
      sp.position.set(sx, sy, sz); e.add(sp);
    }
    g.add(e);
  }
  g.userData.dinoEggNest = true;
  return g;
}

// 바닥에 설치하는 하이브리드 알 — 크고 네모난 껍질에 색색의 빛나는 균열(인도미누스=백색/청록, 인도랩터=흑금, 스콜피오스=갈색/독녹)
export function makeHybridEgg(color = 0x3a3540, glow = 0xb58cff) {
  const g = new THREE.Group();
  const shellM = new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.15, flatShading: true, emissive: glow, emissiveIntensity: 0.16 });
  const glowM = new THREE.MeshStandardMaterial({ color: glow, roughness: 0.3, flatShading: true, emissive: glow, emissiveIntensity: 0.95 });
  const nestM = new THREE.MeshStandardMaterial({ color: 0x3b2c1c, roughness: 0.95, flatShading: true });
  const nest = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 2.2), nestM); nest.position.y = 0.09; g.add(nest);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.22), nestM);
    t.position.set(Math.cos(a) * 1.05, 0.22, Math.sin(a) * 1.05); t.rotation.y = -a + Math.PI / 2; t.rotation.z = ((i % 2) ? 0.14 : -0.14);
    g.add(t);
  }
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.2, 1.0), shellM); body.position.y = 0.86; g.add(body);
  const mid = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.48, 1.26), shellM); mid.position.y = 0.82; g.add(mid);
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.42, 0.66), shellM); top.position.y = 1.62; g.add(top);
  const crack = [[0.52, 0.95, 0.1, 0.06, 0.4, 0.06], [-0.52, 0.86, -0.18, 0.06, 0.3, 0.06], [0.2, 1.1, 0.52, 0.34, 0.06, 0.06], [-0.14, 0.7, -0.52, 0.3, 0.06, 0.06], [0.24, 1.5, 0.24, 0.14, 0.16, 0.14], [-0.42, 1.02, 0.42, 0.12, 0.12, 0.12]];
  for (const [x, y, z, sx, sy, sz] of crack) {
    const cr = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), glowM); cr.position.set(x, y, z); g.add(cr);
  }
  g.userData.hybridEgg = true;
  return g;
}

/* ── 메인 월드 빌드 ──────────────────────────────────── */

export function buildWorld(scene) {
  const rng = mulberry32(20261216);
  const root = new THREE.Group();
  scene.add(root);

  // 하늘
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1400, 32, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false })
  );
  sky.rotation.y = 1.4;
  sky.renderOrder = -10;
  root.add(sky);
  scene.background = new THREE.Color(0x8fc0e0);
  scene.fog = new THREE.Fog(0xcfd8bd, 120, 440);

  // 조명
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x6f7a4a, 1.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.35);
  sun.position.set(70, 95, 45);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xbfd8ff, 0.45);
  fill.position.set(-60, 40, -70);
  scene.add(fill);

  // 지면 — 2,400m 사각 평면(외곽 산맥 너머까지) · 200×200 세그먼트(12m 격자)
  const SEG = 200, SIZE = 2400;
  const gg = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  gg.rotateX(-Math.PI / 2);
  const pos = gg.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cGrassA = rgb(116, 170, 76), cGrassB = rgb(88, 142, 62);
  const cJungleA = rgb(62, 112, 56), cJungleB = rgb(46, 88, 46);
  const cVolcA = rgb(56, 48, 44), cVolcB = rgb(102, 48, 30);
  const cDesertA = rgb(226, 192, 134), cDesertB = rgb(198, 160, 102);
  const cSnowA = rgb(240, 245, 250), cSnowB = rgb(208, 222, 236);
  const cSand = rgb(232, 212, 162), cSand2 = rgb(212, 188, 138);
  const cMud = rgb(184, 164, 118);
  const cRock = rgb(124, 114, 100), cPeak = rgb(226, 232, 238);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);

    const n1 = 0.5 + 0.5 * Math.sin(x * 0.022 + z * 0.012) * Math.cos(z * 0.019 - x * 0.009);
    const n2 = 0.5 + 0.5 * Math.sin(x * 0.07 + 1.3) * Math.sin(z * 0.063 + 0.4);
    let c = mixRgb(cGrassA, cGrassB, n1 * 0.75 + n2 * 0.25);

    const dj = Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z);
    const wj = 1 - smoothstep(50, 300, dj);
    if (wj > 0) c = mixRgb(c, mixRgb(cJungleA, cJungleB, n2), wj * 0.95);

    const dv = Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z);
    const wv = 1 - smoothstep(55, 235, dv);
    if (wv > 0) c = mixRgb(c, mixRgb(cVolcA, cVolcB, clamp(1 - dv / 92, 0, 1) * 0.7 + n2 * 0.3), wv);

    const dd = Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z);
    const wd = 1 - smoothstep(55, 255, dd);
    if (wd > 0) {
      const dune = 0.5 + 0.5 * Math.sin(x * 0.03 + z * 0.01) * Math.cos(z * 0.025 + 0.6);
      c = mixRgb(c, mixRgb(cDesertA, cDesertB, dune * 0.8 + n2 * 0.2), wd);
    }

    const ds = Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z);
    const ws = 1 - smoothstep(55, 290, ds);
    if (ws > 0) c = mixRgb(c, mixRgb(cSnowA, cSnowB, n1 * 0.7 + n2 * 0.3), ws);

    // 바다 기슭 모래 / 수중
    const doo = Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
    if (doo < WORLD.ocean.r + 70) {
      const shore = 1 - smoothstep(WORLD.waterY + 2.6, WORLD.waterY + 0.3, h);
      const shoreW = clamp(shore, 0, 1) * (1 - smoothstep(WORLD.ocean.r + 25, WORLD.ocean.r + 70, doo));
      if (shoreW > 0) c = mixRgb(c, mixRgb(cSand, cSand2, n2), shoreW);
      if (h < WORLD.waterY - 0.15) c = mixRgb(cMud, c, 0.15);
    }

    if (h > 18 && doo > WORLD.ocean.r + 30) {
      c = mixRgb(c, cRock, smoothstep(18, 32, h));
      c = mixRgb(c, cPeak, smoothstep(34, 58, h) * 0.9);
    }
    const sh = 0.92 + n2 * 0.12;
    colors[i * 3] = c[0] * sh; colors[i * 3 + 1] = c[1] * sh; colors[i * 3 + 2] = c[2] * sh;
  }
  gg.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // 20261225a: 논인덱스 + 평면 셰이딩으로 딱 떨어지는 각진 블록 지면
  const ggFlat = gg.toNonIndexed();
  ggFlat.computeVertexNormals();
  const ground = new THREE.Mesh(ggFlat, new THREE.MeshStandardMaterial({ vertexColors: true, map: groundTexture(200), roughness: 1, metalness: 0, flatShading: true }));
  root.add(ground);

  // 바다 물
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(WORLD.ocean.r + 26, 96),
    new THREE.MeshStandardMaterial({ color: 0x2f8fc4, transparent: true, opacity: 0.86, roughness: 0.1, metalness: 0.4, depthWrite: false })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(WORLD.ocean.x, WORLD.waterY, WORLD.ocean.z);
  root.add(water);

  // 강 물 메시 — 같은 강 경로를 따라 흐르는 리본 (수면은 바다와 같은 높이)
  {
    const pts = RIVER, hw = WORLD.river.ribbon;
    const rpos = [], ridx = [], ruv = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b.x - a.x, tz = b.z - a.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const nx = -tz, nz = tx;
      rpos.push(p.x + nx * hw, 0, p.z + nz * hw, p.x - nx * hw, 0, p.z - nz * hw);
      ruv.push(0, i * 0.25, 1, i * 0.25);
      if (i < pts.length - 1) { const k = i * 2; ridx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(ruv, 2));
    rg.setIndex(ridx);
    rg.computeVertexNormals();
    const riverMesh = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: 0x3aa2d6, transparent: true, opacity: 0.86, roughness: 0.12, metalness: 0.35, depthWrite: false, side: THREE.DoubleSide }));
    riverMesh.position.y = WORLD.waterY + 0.025;
    riverMesh.renderOrder = 1;
    root.add(riverMesh);
  }
  // 깊은 바다 색 그라데이션 (중앙 짙은 원)
  const deepWater = new THREE.Mesh(
    new THREE.CircleGeometry(WORLD.ocean.deep * 1.12, 56),
    new THREE.MeshBasicMaterial({ color: 0x14588a, transparent: true, opacity: 0.5, depthWrite: false })
  );
  deepWater.rotation.x = -Math.PI / 2;
  deepWater.position.set(WORLD.ocean.x, WORLD.waterY + 0.02, WORLD.ocean.z);
  root.add(deepWater);
  const rippleMat = new THREE.MeshBasicMaterial({ color: 0xcfeeff, transparent: true, opacity: 0.35, depthWrite: false });
  const ripples = [];
  for (let i = 0; i < 14; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 40), rippleMat.clone());
    r.rotation.x = -Math.PI / 2;
    const a = rng() * TAU, d = Math.sqrt(rng()) * WORLD.ocean.r * 0.8;
    const rx = WORLD.ocean.x + Math.cos(a) * d, rz = WORLD.ocean.z + Math.sin(a) * d;
    r.position.set(rx, WORLD.waterY + 0.05, rz);
    r.scale.setScalar(2.4 + rng() * 2.2);
    r.userData = { t: rng() * 5, x: rx, z: rz };
    root.add(r); ripples.push(r);
  }

  // 화산 분화구 용암 + 연기 + 불씨
  const vTop = heightAt(WORLD.volcano.x, WORLD.volcano.z);
  const lavaMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, toneMapped: false });
  const lava = new THREE.Mesh(new THREE.CircleGeometry(24, 32), lavaMat);
  lava.rotation.x = -Math.PI / 2;
  lava.position.set(WORLD.volcano.x, vTop + 0.25, WORLD.volcano.z);
  root.add(lava);
  const lavaLight = new THREE.PointLight(0xff7a2a, 5200, 320, 1.6);
  lavaLight.position.set(WORLD.volcano.x, vTop + 8, WORLD.volcano.z);
  root.add(lavaLight);
  const craterGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('255,140,50'), transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
  craterGlow.scale.set(112, 112, 1);
  craterGlow.position.set(WORLD.volcano.x, vTop + 8, WORLD.volcano.z);
  root.add(craterGlow);
  for (let k = 0; k < 4; k++) {
    const a = k * 1.57 + 0.6 + rng() * 0.4;
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const d = 16 + i * 8.5;
      const x = WORLD.volcano.x + Math.cos(a) * d + Math.sin(i * 1.3 + k) * 3.2;
      const z = WORLD.volcano.z + Math.sin(a) * d + Math.cos(i * 1.1 + k) * 3.2;
      pts.push(new THREE.Vector3(x, heightAt(x, z) + 0.35, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    root.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 26, 1.2, 6, false), lavaMat));
  }
  const smokeTex = cloudTexture();
  const smokes = [];
  for (let i = 0; i < 14; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, color: 0x5c544e, transparent: true, opacity: 0.4, depthWrite: false }));
    s.userData = { t: i / 14, ox: (rng() - 0.5) * 26, oz: (rng() - 0.5) * 26, drift: (rng() - 0.5) * 16 };
    root.add(s); smokes.push(s);
  }
  const embers = [];
  for (let i = 0; i < 36; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('255,150,60'), transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.userData = { t: rng(), sp: 0.05 + rng() * 0.07, ox: (rng() - 0.5) * 34, oz: (rng() - 0.5) * 34, ph: rng() * TAU };
    root.add(s); embers.push(s);
  }
  // 구름
  const clouds = [];
  for (let i = 0; i < 16; i++) {
    const c = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTexture(), transparent: true, opacity: 0.85, depthWrite: false, fog: false }));
    const a = rng() * TAU, d = 350 + rng() * 700;
    c.position.set(Math.cos(a) * d, 180 + rng() * 110, Math.sin(a) * d);
    const w = 190 + rng() * 220;
    c.scale.set(w, w * 0.42, 1);
    c.userData = { sp: 2.0 + rng() * 2.4 };
    root.add(c); clouds.push(c);
  }

  // 날씨 파티클 (눈 / 모래 먼지)
  const snowTex2 = glowTexture('255,255,255');
  const snow = [];
  for (let i = 0; i < 70; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: snowTex2, transparent: true, opacity: 0.9, depthWrite: false, fog: false }));
    const sc = 0.12 + rng() * 0.16;
    s.scale.set(sc, sc, 1);
    s.userData = { ox: (rng() - 0.5) * 34, oy: rng() * 18, oz: (rng() - 0.5) * 34, sp: 1.2 + rng() * 1.6, ph: rng() * TAU };
    s.visible = false;
    root.add(s); snow.push(s);
  }
  const dust = [];
  for (let i = 0; i < 34; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: snowTex2, color: 0xe8c98a, transparent: true, opacity: 0.22, depthWrite: false, fog: false }));
    const sc = 1.4 + rng() * 2.4;
    s.scale.set(sc, sc * 0.5, 1);
    s.userData = { ox: (rng() - 0.5) * 46, oy: 0.5 + rng() * 3, oz: (rng() - 0.5) * 46, ph: rng() * TAU, spv: 2 + rng() * 3 };
    s.visible = false;
    root.add(s); dust.push(s);
  }

  // 야영지 — 20261218a: 랜덤 스폰 지점으로 통째로 옮길 수 있게 로컬 좌표 기준으로 배치
  const camp = new THREE.Group();
  root.add(camp);
  const campItems = [];
  // 20261225b: 단단한 장애물 충돌 목록 — 정적 소품(scatter·바위)은 colliders, 야영지 소품은 campColliders(이동 시 함께 갱신)
  const colliders = [];
  const campColliders = [];
  const addCampCollider = (lx, lz, r, kind) => {
    const c = { x: lx, z: lz, r, kind: kind || 'camp', active: true, camp: true, lx, lz };
    campColliders.push(c); colliders.push(c);
    return c;
  };
  const place = (obj, x, z, ry = 0, yOff = 0) => {
    campItems.push({ obj, lx: x, lz: z, ry, yOff });
    obj.position.set(x, heightAt(x, z) + yOff, z);
    obj.rotation.y = ry;
    camp.add(obj);
    return obj;
  };
  {
    const t = new THREE.Group();
    const tentM = new THREE.MeshStandardMaterial({ color: 0xd8c498, roughness: 0.9, flatShading: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.9, 1.5, 2.9), tentM);
    body.position.y = 0.75; t.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.15, 2.0), tentM);
    roof.position.y = 1.95; t.add(roof);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 2.2), new THREE.MeshStandardMaterial({ color: 0xc8b283, roughness: 0.9, flatShading: true }));
    ridge.position.y = 2.68; t.add(ridge);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.25, 0.08), new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 1, flatShading: true }));
    door.position.set(0, 0.66, 1.47); t.add(door);
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 0.1), new THREE.MeshStandardMaterial({ color: 0x6a4f30, flatShading: true }));
    pole.position.y = 3.15; t.add(pole);
    place(t, 4.6, -3.2, -0.5);
  }
  {
    const t = new THREE.Group();
    const tentM2 = new THREE.MeshStandardMaterial({ color: 0xa6532f, roughness: 0.9, flatShading: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.25, 2.4), tentM2);
    body.position.y = 0.62; t.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.95, 1.6), tentM2);
    roof.position.y = 1.6; t.add(roof);
    place(t, -5.2, -2.4, 0.7);
  }
  const fire = new THREE.Group();
  {
    const stoneM = ROCK_MATS.gray;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.34), stoneM);
      st.position.set(Math.cos(a) * 0.72, 0.12, Math.sin(a) * 0.72);
      st.rotation.y = rng() * 3;
      fire.add(st);
    }
    const logM = new THREE.MeshStandardMaterial({ color: 0x5a3f26, roughness: 1, flatShading: true });
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.17, 0.17), logM);
      log.rotation.z = -0.35; log.rotation.y = i * 2.1; log.position.y = 0.14;
      fire.add(log);
    }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.95, 7), new THREE.MeshBasicMaterial({ color: 0xff8a24, toneMapped: false, transparent: true, opacity: 0.92 }));
    flame.position.y = 0.62; fire.add(flame);
    const flame2 = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.62, 6), new THREE.MeshBasicMaterial({ color: 0xffe27a, toneMapped: false }));
    flame2.position.y = 0.52; fire.add(flame2);
    fire.userData.flame = flame; fire.userData.flame2 = flame2;
    const fl = new THREE.PointLight(0xffa040, 90, 22, 1.8);
    fl.position.y = 1.2; fire.add(fl);
    fire.userData.light = fl;
    place(fire, 0.2, -1.4, 0);
  }
  {
    const woodM = new THREE.MeshStandardMaterial({ color: 0x8a6438, roughness: 0.9 });
    const crate = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), woodM);
      b.position.set(i === 1 ? 0.85 : 0, i === 2 ? 1.6 : 0.4, 0);
      crate.add(b);
    }
    place(crate, -2.8, 2.2, 0.4);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.95, 0.82), new THREE.MeshStandardMaterial({ color: 0x6e4c2c, roughness: 0.85, flatShading: true }));
    barrel.position.y = 0.48; place(barrel, -1.5, 3.1, 0);
  }
  {
    const fg = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.11, 4.2, 0.11), new THREE.MeshStandardMaterial({ color: 0x6a4f30, flatShading: true }));
    pole.position.y = 2.1; fg.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.85, 4, 1), new THREE.MeshStandardMaterial({ color: 0xe8762f, side: THREE.DoubleSide, roughness: 0.85 }));
    flag.position.set(0.78, 3.6, 0); fg.add(flag);
    place(fg, -6.6, 1.2, 0.3);
  }
  // 20261225b: 야영지 큰 소품만 충돌 — 텐트 2개·상자 더미·통·깃대 (모닥불은 밟고 지나갈 수 있게 제외)
  addCampCollider(4.6, -3.2, 1.6, 'tent');
  addCampCollider(-5.2, -2.4, 1.45, 'tent');
  addCampCollider(-2.35, 2.2, 0.95, 'crate');
  addCampCollider(-1.5, 3.1, 0.6, 'barrel');
  addCampCollider(-6.6, 1.2, 0.25, 'flag');

  /* ── 식생·바위 배치 (확장 대륙용 · 공간 해시 배치 + 거리 컬링 + 정적 행렬 고정) ── */
  const props = [];
  // 야영지를 옮길 때 그 자리 주변의 기존 소품(나무·바위 등)이 텐트와 겹치지 않게 숨긴다
  function hidePropsNear(cx, cz, r = 13) {
    let n = 0;
    for (const p of props) {
      if (Math.hypot(p.x - cx, p.z - cz) < r) {
        if (!p.hidden) { p.hidden = true; if (p.collider) p.collider.active = false; n++; }
      }
    }
    return n;
  }
  // 야영지(모닥불·텐트·상자·깃발)를 (cx, cz) 기준으로 이동 — 로컬 좌표 유지, 각 소품 높이는 지형에 맞춤
  function moveCamp(cx, cz) {
    for (const it of campItems) {
      const wx = cx + it.lx, wz = cz + it.lz;
      it.obj.position.set(wx, heightAt(wx, wz) + it.yOff, wz);
      it.obj.rotation.y = it.ry;
    }
    for (const c of campColliders) { c.x = cx + c.lx; c.z = cz + c.lz; }
  }
  const PROP_CULL2 = 300 * 300; // 300m 밖 정적 소품은 숨겨 드로우콜 절약 (프러스텀 컬링과 이중)
  const freezeStatics = (obj) => { obj.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; }); };
  const obstacles = [];
  const GRID = 24;
  const grid = new Map();
  const gKey = (cx, cz) => cx + ',' + cz;
  function spotOk(x, z, r) {
    if (Math.hypot(x, z) > WORLD.playRadius - 8) return false;
    if (heightAt(x, z) < WORLD.waterY + 0.45) return false;
    if (Math.hypot(x - 0, z - 2) < 30) return false;
    if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 34) return false;
    const cx = Math.floor(x / GRID), cz = Math.floor(z / GRID);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const arr = grid.get(gKey(cx + i, cz + j));
      if (!arr) continue;
      for (const o of arr) {
        const dx = o.x - x, dz = o.z - z;
        if (dx * dx + dz * dz < (o.r + r) * (o.r + r)) return false;
      }
    }
    return true;
  }
  function scatter(count, r, zoneFn, buildFn, minGap, acceptFn, colR = 0) {
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 36) {
      tries++;
      let x = 0, z = 0, ok = false;
      for (let k = 0; k < 8 && !ok; k++) {
        const a = rng() * TAU, d = Math.sqrt(rng()) * r;
        const c = zoneFn();
        x = c.x + Math.cos(a) * d; z = c.z + Math.sin(a) * d;
        ok = spotOk(x, z, minGap) && (!acceptFn || acceptFn(x, z));
      }
      if (!ok) continue;
      const obj = buildFn();
      obj.position.set(x, heightAt(x, z) - 0.08, z);
      obj.rotation.y = rng() * TAU;
      freezeStatics(obj);
      root.add(obj);
      obstacles.push({ x, z, r: minGap });
      // 20261225b: 충돌 반경이 있는 소품만 colliders에 등록 (나무는 줄기 반경, 바위는 클러스터 반경)
      let collider = null;
      const cr = typeof colR === 'function' ? colR(obj) : colR;
      if (cr > 0) {
        collider = { x, z, r: Math.min(cr, 12), kind: 'prop', active: true };
        colliders.push(collider);
      }
      const kx = Math.floor(x / GRID), kz = Math.floor(z / GRID);
      const gk = gKey(kx, kz);
      if (!grid.has(gk)) grid.set(gk, []);
      grid.get(gk).push({ x, z, r: minGap });
      props.push({ obj, x, z, collider });
      placed++;
    }
  }
  const C = WORLD.camp;
  const O = WORLD.ocean, V = WORLD.volcano, J = WORLD.jungle, D = WORLD.desert, S = WORLD.snow;
  const inZone = (b, f = 0.92) => (x, z) => Math.hypot(x - b.x, z - b.z) < b.r * f;
  // 초원 소품은 다른 바이옴 영역과 바다·캠프를 피해 배치
  const alongRiver = (x, z) => { const d = riverDist(x, z); return d > WORLD.river.ribbon * 0.92 && d < WORLD.river.ribbon * 2.5; };
  const riverPoint = () => { const p = RIVER[Math.floor(rng() * RIVER.length)]; return { x: p.x, z: p.z }; };
  const inPlains = (x, z) => {
    if (Math.hypot(x - V.x, z - V.z) < V.r * 0.92) return false;
    if (Math.hypot(x - J.x, z - J.z) < J.r * 0.92) return false;
    if (Math.hypot(x - D.x, z - D.z) < D.r * 0.92) return false;
    if (Math.hypot(x - S.x, z - S.z) < S.r * 0.92) return false;
    if (Math.hypot(x - O.x, z - O.z) < O.r + 18) return false;
    if (Math.hypot(x, z - 4) < 44) return false;
    return true;
  };

  // 야자수 — 정글 + 해변 + 초원
  scatter(52, 230, () => J, () => makePalm(rng, 0.95 + rng() * 0.35), 2.2, null, 0.5);
  scatter(56, 430, () => O, () => makePalm(rng, 0.85 + rng() * 0.35), 2.3, null, 0.5);
  scatter(16, 430, () => C, () => makePalm(rng, 0.9 + rng() * 0.3), 2.4, inPlains, 0.5);
  // 강변 식생 — 강을 따라 완충지대 숲
  scatter(20, 34, riverPoint, () => makePalm(rng, 0.85 + rng() * 0.3), 2.2, alongRiver, 0.5);
  // 소나무 — 초원 + 설원(눈 덮인 소나무) + 정글
  scatter(48, 430, () => C, () => makePine(rng, 0.85 + rng() * 0.55), 2.2, inPlains, 0.55);
  scatter(56, 255, () => S, () => makePine(rng, 0.9 + rng() * 0.6, true), 2.3, inZone(S), 0.58);
  scatter(16, 230, () => J, () => makePine(rng, 0.9 + rng() * 0.4), 2.3, null, 0.55);
  // 활엽수 — 정글 + 초원 + 사막 오아시스(가을빛) + 강변
  scatter(44, 230, () => J, () => makeBroadleaf(rng, 0.9 + rng() * 0.55), 2.3, null, 0.65);
  scatter(38, 480, () => C, () => makeBroadleaf(rng, 0.85 + rng() * 0.5), 2.3, inPlains, 0.62);
  scatter(28, 36, riverPoint, () => makeBroadleaf(rng, 0.85 + rng() * 0.5), 2.2, alongRiver, 0.6);
  scatter(8, 95, () => ({ x: D.x + 65, z: D.z + 75 }), () => makeBroadleaf(rng, 0.8 + rng() * 0.4, true), 2.4, null, 0.6);
  // 고사목 — 화산 + 사막
  scatter(20, 180, () => V, () => makeDeadTree(rng, 0.9 + rng() * 0.5), 2.0, inZone(V, 0.86), 0.5);
  scatter(16, 175, () => D, () => makeDeadTree(rng, 0.8 + rng() * 0.4), 2.0, inZone(D, 0.86), 0.45);
  // 선인장 + 마른 덤불 — 사막
  scatter(44, 180, () => D, () => makeCactus(rng, 0.85 + rng() * 0.55), 1.6, inZone(D, 0.88), 0.55);
  scatter(20, 170, () => D, () => makeDryBush(rng, 0.9 + rng() * 0.5), 1.0, inZone(D, 0.86));

  // 바위
  const rockMatByZone = (zone) => {
    if (zone === 'volcano') return rng() < 0.6 ? 'basalt' : 'dark';
    if (zone === 'jungle') return rng() < 0.65 ? 'mossy' : 'gray';
    if (zone === 'desert') return rng() < 0.5 ? 'red' : rng() < 0.7 ? 'sand' : 'warm';
    if (zone === 'snow') return rng() < 0.8 ? 'snow' : 'gray';
    return rng() < 0.3 ? 'warm' : rng() < 0.12 ? 'red' : 'gray';
  };
  const rockKind = () => ['boulder', 'boulder', 'slab', 'spire', 'small'][Math.floor(rng() * 5)];
  const rockCol = (o) => (o.userData && o.userData.colliderR) || 0;
  scatter(26, 180, () => V, () => makeRock(rng, rng() < 0.5 ? 'spire' : rockKind(), rockMatByZone('volcano')), 2.6, inZone(V, 0.86), rockCol);
  scatter(30, 230, () => J, () => makeRock(rng, rockKind(), rockMatByZone('jungle')), 2.2, null, rockCol);
  scatter(46, 500, () => C, () => makeRock(rng, rockKind(), rockMatByZone('plains')), 2.0, inPlains, rockCol);
  scatter(34, 180, () => D, () => makeRock(rng, rng() < 0.4 ? 'spire' : rockKind(), rockMatByZone('desert')), 2.2, inZone(D, 0.88), rockCol);
  scatter(36, 245, () => S, () => makeRock(rng, rockKind(), rockMatByZone('snow')), 2.3, inZone(S), rockCol);
  scatter(34, 430, () => O, () => makeRock(rng, rng() < 0.5 ? 'slab' : rockKind(), rng() < 0.5 ? 'warm' : 'gray'), 2.3, null, rockCol);
  scatter(30, 500, () => C, () => makeRock(rng, 'small', rockMatByZone('plains')), 1.2, inPlains, rockCol);
  // 외곽 거대 바위 (외곽 산맥 기슭)
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * TAU + 0.2;
    const d = WORLD.boundary - 8 + rng() * 24;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const rk = makeRock(rng, rng() < 0.55 ? 'spire' : 'boulder', rng() < 0.5 ? 'gray' : 'warm');
    rk.scale.setScalar(3.2 + rng() * 3.0);
    rk.position.set(x, heightAt(x, z) - 0.5, z);
    rk.rotation.y = rng() * TAU;
    freezeStatics(rk);
    root.add(rk);
    // 20261225b: 외곽 거대 바위도 충돌 반경 등록 (스케일 반영, 최대 12m)
    const ocr = Math.min(12, ((rk.userData && rk.userData.colliderR) || 1.5) * rk.scale.x);
    const oc = { x, z, r: ocr, kind: 'prop', active: true };
    colliders.push(oc);
    props.push({ obj: rk, x, z, collider: oc });
  }

  // 양치식물 & 덤불
  scatter(64, 230, () => J, () => makeFern(rng, 0.9 + rng() * 0.6), 1.2, null, 0.35);
  scatter(34, 430, () => C, () => makeFern(rng, 0.8 + rng() * 0.5), 1.2, inPlains, 0.35);
  scatter(24, 34, riverPoint, () => makeFern(rng, 0.9 + rng() * 0.5), 1.2, alongRiver, 0.35);
  scatter(36, 440, () => C, () => makeBush(rng, 0.85 + rng() * 0.5), 1.4, inPlains);
  scatter(26, 230, () => J, () => makeBush(rng, 0.9 + rng() * 0.5), 1.4);
  scatter(26, 245, () => S, () => makeRock(rng, 'small', 'snow'), 1.2, inZone(S), rockCol);
  // 조개 껍질 (해변)
  scatter(34, 430, () => O, () => makeShell(), 1.2);

  /* ── 업데이트 ─────────────────────────────────── */
  const state = { biome: 'plains' };
  function update(dt, time, playerPos, biomeId) {
    state.biome = biomeId || state.biome;
    water.position.y = WORLD.waterY + Math.sin(time * 0.7) * 0.03;
    for (const r of ripples) {
      r.userData.t += dt;
      const t = (r.userData.t % 5) / 5;
      r.scale.setScalar(2.6 + t * 14);
      r.material.opacity = 0.34 * (1 - t);
      r.position.set(r.userData.x, WORLD.waterY + 0.06, r.userData.z);
    }
    const fl = fire.userData;
    const k = 0.85 + 0.25 * Math.sin(time * 13) + 0.12 * Math.sin(time * 23.7);
    fl.flame.scale.set(k, 0.9 + 0.25 * Math.sin(time * 17), k);
    fl.flame2.scale.set(1, 0.85 + 0.3 * Math.sin(time * 21 + 1), 1);
    fl.light.intensity = 80 + 30 * Math.sin(time * 11) + 15 * Math.sin(time * 29);

    for (let i = 0; i < smokes.length; i++) {
      const s = smokes[i];
      const u = s.userData;
      u.t = (u.t + dt * 0.085) % 1;
      const t = u.t;
      s.position.set(
        WORLD.volcano.x + u.ox * (0.5 + t * 3.4) + u.drift * t * 10,
        vTop + 8 + t * 150,
        WORLD.volcano.z + u.oz * (0.5 + t * 3.4) + t * 26
      );
      const sc = 18 + t * 78;
      s.scale.set(sc, sc * 0.72, 1);
      s.material.opacity = 0.46 * Math.sin(Math.min(1, t * 1.15) * Math.PI) * (1 - t * 0.35);
      s.material.rotation = t * 0.8 + i;
    }
    for (const s of embers) {
      const u = s.userData;
      u.t += dt * u.sp;
      if (u.t > 1) { u.t = 0; u.ox = (Math.random() - 0.5) * 34; u.oz = (Math.random() - 0.5) * 34; }
      const t = u.t;
      s.position.set(
        WORLD.volcano.x + u.ox * (0.5 + t) + Math.sin(time * 2 + u.ph) * 2.4,
        vTop + 1 + t * 60,
        WORLD.volcano.z + u.oz * (0.5 + t) + Math.cos(time * 1.7 + u.ph) * 2.4
      );
      const sc = 1.6 + Math.sin(t * Math.PI) * 3.8;
      s.scale.set(sc, sc, 1);
      s.material.opacity = (1 - t) * 0.95;
    }
    for (const c of clouds) {
      c.position.x += c.userData.sp * dt;
      if (c.position.x > 1100) c.position.x = -1100;
    }
    // 정적 소품 거리 컬링 (300m 밖은 숨겨 드로우콜 억제 · 프러스텀 컬링과 병행)
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      const dx = p.x - (playerPos ? playerPos.x : 0), dz = p.z - (playerPos ? playerPos.z : 0);
      const vis = !p.hidden && dx * dx + dz * dz < PROP_CULL2;
      if (p.obj.visible !== vis) p.obj.visible = vis;
    }
    // 눈 / 모래 먼지 (플레이어 주변)
    const px = playerPos ? playerPos.x : 0, pz = playerPos ? playerPos.z : 0, py = playerPos ? playerPos.y : 0;
    const showSnow = state.biome === 'snow';
    for (const s of snow) {
      if (s.visible !== showSnow) s.visible = showSnow;
      if (!showSnow) continue;
      const u = s.userData;
      u.oy -= u.sp * dt;
      if (u.oy < 0) { u.oy = 18; u.ox = (Math.random() - 0.5) * 34; u.oz = (Math.random() - 0.5) * 34; }
      s.position.set(px + u.ox + Math.sin(time * 0.9 + u.ph) * 0.8, py + u.oy, pz + u.oz + Math.cos(time * 0.7 + u.ph) * 0.6);
    }
    const showDust = state.biome === 'desert';
    for (const s of dust) {
      if (s.visible !== showDust) s.visible = showDust;
      if (!showDust) continue;
      const u = s.userData;
      u.ox += u.spv * dt;
      if (u.ox > 23) u.ox = -23;
      s.position.set(px + u.ox, py + u.oy + Math.sin(time * 1.3 + u.ph) * 0.4, pz + u.oz);
      s.material.opacity = 0.14 + 0.1 * Math.sin(time * 0.8 + u.ph);
    }
  }

  return { root, update, obstacles, colliders, campColliders, hemi, sun, fill, water, camp, moveCamp, hidePropsNear };
}

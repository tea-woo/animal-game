// DRAGON TAMER — 판타지 3D 대륙 (초원·숲·화산 협곡·사막·설산·해변/바다·하늘 부유섬)
// 20261216b: 월드 반경 140m → 800m (1,600m × 1,600m, 면적 약 32배) 대확장
import THREE from './three.js?v=20261218a';
import { clamp, lerp, smoothstep, mulberry32, rgb, mixRgb, TAU } from './util.js?v=20261218a';
import { groundTexture, skyTexture, cloudTexture, glowTexture } from './textures.js?v=20261218a';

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
  jungle: { id: 'jungle', name: '숲', icon: '🌲', fog: 0xa4c79c, near: 80, far: 340, sun: 2.05, sunColor: 0xfff2d8, hemi: 0.95, hemiSky: 0xbfe6cf, hemiGround: 0x3f5a34, bg: 0x8fc0e0 },
  volcano: { id: 'volcano', name: '화산 협곡', icon: '🌋', fog: 0x6e4c40, near: 70, far: 280, sun: 1.85, sunColor: 0xffb68a, hemi: 0.82, hemiSky: 0xd6a58a, hemiGround: 0x3a2a24, bg: 0x3a3330 },
  desert: { id: 'desert', name: '사막', icon: '🏜️', fog: 0xf0d8a8, near: 115, far: 430, sun: 3.0, sunColor: 0xfff2c8, hemi: 1.25, hemiSky: 0xdff0ff, hemiGround: 0xb99a66, bg: 0x9fc6e6 },
  snow: { id: 'snow', name: '설산', icon: '❄️', fog: 0xdbe8f4, near: 85, far: 360, sun: 2.2, sunColor: 0xeaf3ff, hemi: 1.3, hemiSky: 0xe6f2ff, hemiGround: 0x9aa8b8, bg: 0xa8c4dc },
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
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, segH * 1.08, 7, 1), mat);
    ang = bend * t;
    x += Math.sin(ang) * segH;
    seg.position.set(x, y + segH / 2, 0);
    seg.rotation.z = -ang;
    g.add(seg);
    y += Math.cos(ang) * segH;
  }
  const frondMat = leafMat();
  const n = 8;
  for (let i = 0; i < n; i++) {
    const len = (2.5 + rng() * 0.9) * scale;
    const f = new THREE.Mesh(frondGeometry(len, 0.62 * scale, 0.95, 7, rgb(44, 98, 40), rgb(112, 170, 66)), frondMat);
    f.position.set(x, y - 0.08, 0);
    f.rotation.y = (i / n) * TAU + rng() * 0.3;
    f.rotation.x = -0.25 - rng() * 0.3;
    g.add(f);
  }
  if (rng() < 0.6) {
    const cm = new THREE.MeshStandardMaterial({ color: 0x5a4028, roughness: 0.9 });
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.SphereGeometry(0.16 * scale, 7, 6), cm);
      c.position.set(x + Math.cos(i * 2.1) * 0.22, y - 0.32, Math.sin(i * 2.1) * 0.22);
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
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * scale, 0.34 * scale, H * 0.62, 7), barkMats[Math.floor(rng() * barkMats.length)]);
  trunk.position.y = H * 0.31;
  g.add(trunk);
  const mat = new THREE.MeshStandardMaterial({ color: PINE_GREENS[Math.floor(rng() * PINE_GREENS.length)], roughness: 0.9, flatShading: true });
  const tiers = 5;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const r = lerp(1.85, 0.5, t) * scale * (0.9 + rng() * 0.2);
    const h = lerp(1.75, 1.05, t) * scale;
    const cy = H * 0.42 + t * H * 0.52;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8, 1), mat);
    cone.position.y = cy;
    cone.rotation.y = rng() * TAU;
    g.add(cone);
    if (snowy) {
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.82, h * 0.5, 8, 1), SNOW_CAP);
      cap.position.y = cy + h * 0.26;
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
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * scale, 0.42 * scale, H, 8), mat);
  trunk.position.y = H / 2;
  g.add(trunk);
  for (let i = 0; i < 2; i++) {
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.08 * scale, 0.14 * scale, 1.6 * scale, 6), mat);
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
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), m);
    const a = (i / blobs) * TAU + rng();
    blob.position.set(Math.cos(a) * (0.75 + rng() * 0.7) * scale, H + (rng() * 1.2 - 0.15) * scale, Math.sin(a) * (0.75 + rng() * 0.7) * scale);
    blob.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    blob.scale.set(1, 0.82, 1);
    g.add(blob);
  }
  return g;
}

export function makeDeadTree(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3a322e, roughness: 1 });
  const H = (3.0 + rng() * 1.5) * scale;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * scale, 0.36 * scale, H, 6), mat);
  trunk.position.y = H / 2; trunk.rotation.z = (rng() - 0.5) * 0.2;
  g.add(trunk);
  for (let i = 0; i < 3; i++) {
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.04 * scale, 0.13 * scale, (1.3 + rng() * 1.1) * scale, 5), mat);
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
  const mat = new THREE.MeshStandardMaterial({ color: rng() < 0.5 ? 0x4f8a52 : 0x5b9460, roughness: 0.85 });
  const H = (1.5 + rng() * 1.6) * scale;
  const trunk = new THREE.Mesh(new THREE.CapsuleGeometry(0.24 * scale, H, 4, 8), mat);
  trunk.position.y = H / 2 + 0.22 * scale;
  g.add(trunk);
  for (let i = 0; i < 2; i++) {
    if (rng() < 0.3) continue;
    const s = i ? 1 : -1;
    const ax = new THREE.Mesh(new THREE.CapsuleGeometry(0.15 * scale, 0.5 * scale, 3, 7), mat);
    ax.rotation.z = s * Math.PI / 2;
    ax.position.set(s * 0.45 * scale, H * 0.55 + rng() * 0.3, 0);
    g.add(ax);
    const upH = (0.5 + rng() * 0.35) * scale;
    const up = new THREE.Mesh(new THREE.CapsuleGeometry(0.15 * scale, upH, 3, 7), mat);
    up.position.set(s * 0.74 * scale, H * 0.55 + 0.42 * scale + upH * 0.4, 0);
    g.add(up);
  }
  const fm = new THREE.MeshStandardMaterial({ color: rng() < 0.5 ? 0xf27aa0 : 0xf5d04a, roughness: 0.6 });
  const fl = new THREE.Mesh(new THREE.SphereGeometry(0.1 * scale, 6, 5), fm);
  fl.position.set(0, H + 0.35 * scale, 0);
  g.add(fl);
  return g;
}

export function makeDryBush(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xa08a58, roughness: 1 });
  for (let i = 0; i < 7; i++) {
    const st = new THREE.Mesh(new THREE.ConeGeometry(0.03 * scale, (0.5 + rng() * 0.5) * scale, 4), mat);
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
  initRockGeos();
  const g = new THREE.Group();
  const mat = ROCK_MATS[matName] || ROCK_MATS.gray;
  const r = rng();
  if (kind === 'boulder') {
    const geo = rockGeos.boulders[Math.floor(rng() * rockGeos.boulders.length)];
    const m = new THREE.Mesh(geo, mat);
    const s = 0.7 + rng() * 1.9;
    m.scale.set(s * (0.85 + r * 0.3), s, s * (0.8 + rng() * 0.3));
    m.rotation.y = rng() * TAU;
    m.position.y = s * 0.42;
    g.add(m);
    if (rng() < 0.55) {
      const m2 = new THREE.Mesh(rockGeos.smalls[Math.floor(rng() * 3)], mat);
      const s2 = s * 0.38;
      m2.scale.setScalar(s2);
      m2.position.set(s * 0.95, s2 * 0.45, s * 0.3);
      m2.rotation.y = rng() * TAU;
      g.add(m2);
    }
  } else if (kind === 'spire') {
    const geo = rockGeos.spires[Math.floor(rng() * rockGeos.spires.length)];
    const m = new THREE.Mesh(geo, mat);
    const s = 0.8 + rng() * 1.3;
    m.scale.set(s, s * (0.8 + rng() * 0.7), s);
    m.position.y = s * 1.3;
    m.rotation.z = (rng() - 0.5) * 0.25;
    m.rotation.y = rng() * TAU;
    g.add(m);
  } else if (kind === 'slab') {
    const geo = rockGeos.slabs[Math.floor(rng() * rockGeos.slabs.length)];
    const m = new THREE.Mesh(geo, mat);
    const s = 0.9 + rng() * 1.5;
    m.scale.setScalar(s);
    m.position.y = s * 0.2;
    m.rotation.y = rng() * TAU;
    g.add(m);
  } else {
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(rockGeos.smalls[Math.floor(rng() * 3)], mat);
      const s = 0.22 + rng() * 0.4;
      m.scale.setScalar(s);
      m.position.set((rng() - 0.5) * 1.1, s * 0.5, (rng() - 0.5) * 1.1);
      m.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      g.add(m);
    }
  }
  return g;
}

export function makeFern(rng, scale = 1) {
  const g = new THREE.Group();
  const mat = leafMat();
  const n = 6 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const len = (0.8 + rng() * 0.7) * scale;
    const f = new THREE.Mesh(frondGeometry(len, 0.34 * scale, 1.25, 5, rgb(46, 100, 46), rgb(120, 178, 72)), mat);
    f.position.set((rng() - 0.5) * 0.2, 0.05, (rng() - 0.5) * 0.2);
    f.rotation.y = (i / n) * TAU + rng() * 0.4;
    f.rotation.x = -0.35 - rng() * 0.35;
    g.add(f);
  }
  return g;
}

export function makeBush(rng, scale = 1) {
  const g = new THREE.Group();
  const cols = [0x3f7a3a, 0x4c8a42, 0x356b34];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry((0.5 + rng() * 0.35) * scale, 1), new THREE.MeshStandardMaterial({ color: cols[Math.floor(rng() * 3)], roughness: 0.95, flatShading: true }));
    m.position.set((rng() - 0.5) * 0.9 * scale, (0.3 + rng() * 0.25) * scale, (rng() - 0.5) * 0.9 * scale);
    m.scale.y = 0.75;
    g.add(m);
  }
  return g;
}

/* ── 채집 가능한 채소·열매 모델 ───────────────────────── */
export function makeCarrot() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.62, 9), new THREE.MeshStandardMaterial({ color: 0xf07f22, roughness: 0.65 }));
  body.rotation.x = Math.PI; body.position.y = 0.33;
  g.add(body);
  const leafM = new THREE.MeshStandardMaterial({ color: 0x4f9f3c, roughness: 0.8 });
  for (let i = 0; i < 5; i++) {
    const l = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.46, 5), leafM);
    l.position.set(Math.cos(i * 1.26) * 0.07, 0.86, Math.sin(i * 1.26) * 0.07);
    l.rotation.z = Math.cos(i * 1.26) * 0.45;
    l.rotation.x = -Math.sin(i * 1.26) * 0.45;
    g.add(l);
  }
  return g;
}

export function makeCabbage() {
  const g = new THREE.Group();
  const inner = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1), new THREE.MeshStandardMaterial({ color: 0xbfe07a, roughness: 0.75, flatShading: true }));
  inner.position.y = 0.3; inner.scale.y = 0.85;
  g.add(inner);
  const outerM = new THREE.MeshStandardMaterial({ color: 0x6fb24c, roughness: 0.8, flatShading: true });
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.28, 7, 5), outerM);
    const a = (i / 7) * TAU;
    leaf.scale.set(0.95, 0.3, 0.75);
    leaf.position.set(Math.cos(a) * 0.26, 0.2 + (i % 2) * 0.05, Math.sin(a) * 0.26);
    leaf.rotation.y = -a; leaf.rotation.z = 0.35;
    g.add(leaf);
  }
  return g;
}

export function makePumpkin() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xe87b1e, roughness: 0.55 });
  const lobes = 8;
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * TAU;
    const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), mat);
    lobe.scale.set(0.7, 0.92, 1.0);
    lobe.position.set(Math.cos(a) * 0.2, 0.36, Math.sin(a) * 0.2);
    lobe.rotation.y = -a + Math.PI / 2;
    g.add(lobe);
  }
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), mat);
  core.position.y = 0.36; core.scale.y = 0.82;
  g.add(core);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, 0.2, 6), new THREE.MeshStandardMaterial({ color: 0x4c6b2e, roughness: 0.9 }));
  stem.position.y = 0.74; stem.rotation.z = 0.25;
  g.add(stem);
  return g;
}

export function makeBerryBush(berryColor = 0xd9344a) {
  const g = new THREE.Group();
  const leafM = new THREE.MeshStandardMaterial({ color: 0x3d7d3f, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 5; i++) {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.34 + (i % 2) * 0.12, 1), leafM);
    b.position.set(Math.cos(i * 1.4) * 0.3, 0.34 + (i % 3) * 0.12, Math.sin(i * 1.4) * 0.3);
    b.scale.y = 0.8;
    g.add(b);
  }
  const berryM = new THREE.MeshStandardMaterial({ color: berryColor, roughness: 0.35, emissive: berryColor, emissiveIntensity: 0.18 });
  const spots = [[0.3, 0.5, 0.28], [-0.3, 0.44, 0.26], [0.12, 0.62, -0.32], [-0.24, 0.58, -0.24], [0.36, 0.36, -0.1], [-0.06, 0.74, 0.1], [0.05, 0.4, 0.42]];
  for (const [x, y, z] of spots) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.075, 7, 6), berryM);
    b.position.set(x, y, z);
    g.add(b);
  }
  return g;
}

export function makeFernShoot() {
  const g = new THREE.Group();
  const mat = leafMat();
  for (let i = 0; i < 5; i++) {
    const f = new THREE.Mesh(frondGeometry(0.55, 0.2, 1.35, 4, rgb(64, 124, 50), rgb(150, 200, 84)), mat);
    f.rotation.y = (i / 5) * TAU;
    f.rotation.x = -0.55;
    g.add(f);
  }
  return g;
}

export function makeAvocado() {
  const g = new THREE.Group();
  // 반으로 잘린 아보카도 — 껍질, 크림색 과육, 씨앗
  const skin = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3f6b2a, roughness: 0.55 }));
  skin.scale.set(0.95, 1.1, 1.35);
  skin.position.y = 0.02;
  g.add(skin);
  const flesh = new THREE.Mesh(new THREE.SphereGeometry(0.235, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd9e07a, roughness: 0.6 }));
  flesh.scale.set(0.95, 1.1, 1.35);
  flesh.position.y = 0.08;
  g.add(flesh);
  const pit = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), new THREE.MeshStandardMaterial({ color: 0x7a4a26, roughness: 0.45 }));
  pit.scale.set(1, 0.8, 1);
  pit.position.set(0, 0.22, -0.04);
  g.add(pit);
  return g;
}

export function makeShell() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0xf0d8c0, roughness: 0.55 });
  const s = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), m);
  s.scale.set(1, 0.35, 1.25); s.position.y = 0.06;
  g.add(s);
  for (let i = 0; i < 4; i++) {
    const r = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 4), m);
    r.scale.set(0.5, 0.4, 1.4); r.position.set((i - 1.5) * 0.07, 0.1, 0); r.rotation.y = (i - 1.5) * 0.25;
    g.add(r);
  }
  return g;
}

/* ── 드래곤 먹이·자원 채집물 (불꽃열매·황금사과·물고기·고기·돌) ─────── */
export function makeEmberFruit() {
  const g = new THREE.Group();
  const leafM = new THREE.MeshStandardMaterial({ color: 0x3a2a24, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24 + (i % 2) * 0.08, 1), leafM);
    b.position.set(Math.cos(i * 1.6) * 0.2, 0.22 + (i % 3) * 0.09, Math.sin(i * 1.6) * 0.2);
    b.scale.y = 0.8; g.add(b);
  }
  const fruitM = new THREE.MeshStandardMaterial({ color: 0xff6a2a, roughness: 0.45, emissive: 0xff5218, emissiveIntensity: 0.85 });
  for (const [x, y, z] of [[0.24, 0.5, 0.2], [-0.24, 0.44, 0.2], [0.08, 0.64, -0.26], [-0.2, 0.56, -0.2], [0.0, 0.42, 0.38]]) {
    const f = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), fruitM);
    f.position.set(x, y, z); f.scale.set(1, 1.15, 1); g.add(f);
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.14, 5), new THREE.MeshBasicMaterial({ color: 0xffd05a, toneMapped: false }));
    fl.position.set(x, y + 0.12, z); g.add(fl);
  }
  return g;
}

export function makeGoldAppleTree() {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 0.72, 7), new THREE.MeshStandardMaterial({ color: 0x7a5a34, roughness: 0.92 }));
  trunk.position.y = 0.36; g.add(trunk);
  const leafM = new THREE.MeshStandardMaterial({ color: 0x4f9a40, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3 + (i % 2) * 0.1, 1), leafM);
    b.position.set(Math.cos(i * 1.6) * 0.24, 0.86 + (i % 3) * 0.12, Math.sin(i * 1.6) * 0.24);
    b.scale.y = 0.85; g.add(b);
  }
  const appleM = new THREE.MeshStandardMaterial({ color: 0xffcf3a, roughness: 0.25, metalness: 0.55, emissive: 0xffb020, emissiveIntensity: 0.4 });
  for (const [x, y, z] of [[0.28, 0.88, 0.22], [-0.26, 0.84, 0.2], [0.06, 1.12, -0.28], [-0.1, 1.0, 0.32]]) {
    const a = new THREE.Mesh(new THREE.SphereGeometry(0.1, 9, 7), appleM);
    a.position.set(x, y, z); g.add(a);
  }
  return g;
}

export function makeFishPickup() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x8fb6cc, roughness: 0.35, metalness: 0.35 });
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 7), m); b.scale.set(0.55, 0.9, 1.7); b.position.y = 0.16; g.add(b);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.26, 4), m); tail.rotation.x = -Math.PI / 2; tail.position.set(0, 0.16, -0.42); tail.scale.x = 0.25; g.add(tail);
  const eyeM = new THREE.MeshStandardMaterial({ color: 0x111111 });
  for (const s of [1, -1]) { const e2 = new THREE.Mesh(new THREE.SphereGeometry(0.03, 5, 4), eyeM); e2.position.set(s * 0.09, 0.2, 0.24); g.add(e2); }
  return g;
}

export function makeMeatChunk() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0xb8483d, roughness: 0.55 });
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), m); b.scale.set(1.25, 0.82, 1.0); b.position.y = 0.2; g.add(b);
  const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), new THREE.MeshStandardMaterial({ color: 0xd96b5e, roughness: 0.5 })); b2.position.set(0.12, 0.3, 0.08); g.add(b2);
  const boneM = new THREE.MeshStandardMaterial({ color: 0xf1e7d3, roughness: 0.5 });
  const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 7), boneM); bone.rotation.z = Math.PI / 2; bone.position.set(0.08, 0.3, 0); g.add(bone);
  for (const s of [1, -1]) { const k = new THREE.Mesh(new THREE.SphereGeometry(0.07, 7, 5), boneM); k.position.set(0.08 + s * 0.25, 0.3, 0); g.add(k); }
  return g;
}

export function makeStonePickup() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x9c988e, roughness: 0.95, flatShading: true });
  const a = new THREE.Mesh(new THREE.DodecahedronGeometry(0.2, 0), m);
  a.scale.set(1.05, 0.78, 1); a.position.y = 0.15; a.rotation.set(0.4, 0.9, 0.2); g.add(a);
  const b = new THREE.Mesh(new THREE.DodecahedronGeometry(0.13, 0), m);
  b.position.set(0.22, 0.1, 0.12); b.rotation.set(0.2, 1.7, 0.5); g.add(b);
  const c = new THREE.Mesh(new THREE.DodecahedronGeometry(0.1, 0), m);
  c.position.set(-0.18, 0.08, -0.14); c.rotation.set(0.8, 0.3, 0.1); g.add(c);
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
  gg.computeVertexNormals();
  const ground = new THREE.Mesh(gg, new THREE.MeshStandardMaterial({ vertexColors: true, map: groundTexture(200), roughness: 1, metalness: 0 }));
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

  // ── 하늘 부유섬 (판타지 대륙 상공) ──
  {
    const skyGroup = new THREE.Group();
    root.add(skyGroup);
    const isleRock = new THREE.MeshStandardMaterial({ color: 0x7a6a86, roughness: 0.95, flatShading: true });
    const isleGrass = new THREE.MeshStandardMaterial({ color: 0x6fbb62, roughness: 0.9, flatShading: true });
    const isleGrass2 = new THREE.MeshStandardMaterial({ color: 0x58a5c8, roughness: 0.85, flatShading: true });
    const crystalCols = [0x8fd8ff, 0xffa25a, 0xc58cff, 0x8ff0b0, 0xffe27a];
    const spots = [[-210, 64, -120, 20], [160, 78, 135, 24], [330, 58, -210, 15], [-330, 72, 200, 18], [40, 88, -330, 26], [-120, 52, 320, 14], [420, 66, 220, 17], [-460, 60, -80, 16], [240, 94, -40, 13]];
    for (let i = 0; i < spots.length; i++) {
      const [ix, iy, iz, ir] = spots[i];
      const ig = new THREE.Group();
      const base = new THREE.Mesh(new THREE.ConeGeometry(ir, ir * 1.5, 9, 2), isleRock);
      base.rotation.x = Math.PI; base.position.y = -ir * 0.75; base.rotation.y = rng() * TAU;
      ig.add(base);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(ir * 1.02, ir * 0.94, ir * 0.2, 11), i % 3 === 0 ? isleGrass2 : isleGrass);
      top.position.y = 0.0; ig.add(top);
      // 부유섬 위 나무·수정
      for (let k = 0; k < 4; k++) {
        const a = rng() * TAU, d = rng() * ir * 0.62;
        const tr = makePine(rng, 1.1 + rng() * 0.5, i % 4 === 0);
        tr.position.set(Math.cos(a) * d, 0.08 + ir * 0.1, Math.sin(a) * d);
        tr.scale.setScalar(1.2 + ir * 0.05);
        ig.add(tr);
      }
      const cMat = new THREE.MeshBasicMaterial({ color: crystalCols[i % crystalCols.length], toneMapped: false });
      for (let k = 0; k < 2; k++) {
        const c = new THREE.Mesh(new THREE.OctahedronGeometry(ir * 0.16, 0), cMat);
        c.position.set((rng() - 0.5) * ir * 0.6, ir * 0.28 + rng() * ir * 0.12, (rng() - 0.5) * ir * 0.5);
        c.scale.y = 1.7; ig.add(c);
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('220,235,255'), transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.scale.set(ir * 2.6, ir * 1.5, 1); glow.position.y = -ir * 0.4; ig.add(glow);
      ig.position.set(ix, iy, iz);
      skyGroup.add(ig);
      // 작은 부유 바위 조각
      for (let k = 0; k < 3; k++) {
        const rb = new THREE.Mesh(new THREE.DodecahedronGeometry(ir * (0.08 + rng() * 0.09), 0), isleRock);
        rb.position.set((rng() - 0.5) * ir * 2.2, -ir * (0.5 + rng() * 0.6), (rng() - 0.5) * ir * 2.2);
        rb.rotation.set(rng() * 3, rng() * 3, rng() * 3);
        ig.add(rb);
      }
    }
  }

  // 야영지 — 20261218a: 랜덤 스폰 지점으로 통째로 옮길 수 있게 로컬 좌표 기준으로 배치
  const camp = new THREE.Group();
  root.add(camp);
  const campItems = [];
  const place = (obj, x, z, ry = 0, yOff = 0) => {
    campItems.push({ obj, lx: x, lz: z, ry, yOff });
    obj.position.set(x, heightAt(x, z) + yOff, z);
    obj.rotation.y = ry;
    camp.add(obj);
    return obj;
  };
  {
    const t = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(2.3, 2.5, 4, 1), new THREE.MeshStandardMaterial({ color: 0xd8c498, roughness: 0.9, flatShading: true }));
    body.rotation.y = Math.PI / 4; body.position.y = 1.25; t.add(body);
    const door = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.45, 3, 1), new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 1, flatShading: true }));
    door.rotation.y = Math.PI; door.position.set(0, 0.72, 1.32); door.scale.z = 0.25; t.add(door);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 5), new THREE.MeshStandardMaterial({ color: 0x6a4f30 }));
    pole.position.y = 2.85; t.add(pole);
    place(t, 4.6, -3.2, -0.5);
  }
  {
    const t = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(1.8, 2.05, 4, 1), new THREE.MeshStandardMaterial({ color: 0xa6532f, roughness: 0.9, flatShading: true }));
    body.rotation.y = Math.PI / 4; body.position.y = 1.02; t.add(body);
    place(t, -5.2, -2.4, 0.7);
  }
  const fire = new THREE.Group();
  {
    const stoneM = ROCK_MATS.gray;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), stoneM);
      st.position.set(Math.cos(a) * 0.72, 0.1, Math.sin(a) * 0.72);
      st.rotation.set(rng() * 3, rng() * 3, 0);
      fire.add(st);
    }
    const logM = new THREE.MeshStandardMaterial({ color: 0x5a3f26, roughness: 1 });
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 1.15, 6), logM);
      log.rotation.z = Math.PI / 2 - 0.35; log.rotation.y = i * 2.1; log.position.y = 0.14;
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
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.95, 12), new THREE.MeshStandardMaterial({ color: 0x6e4c2c, roughness: 0.85 }));
    barrel.position.y = 0.48; place(barrel, -1.5, 3.1, 0);
  }
  {
    const fg = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 4.2, 6), new THREE.MeshStandardMaterial({ color: 0x6a4f30 }));
    pole.position.y = 2.1; fg.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.85, 4, 1), new THREE.MeshStandardMaterial({ color: 0x8a5ad8, side: THREE.DoubleSide, roughness: 0.85 }));
    flag.position.set(0.78, 3.6, 0); fg.add(flag);
    place(fg, -6.6, 1.2, 0.3);
  }

  /* ── 식생·바위 배치 (확장 대륙용 · 공간 해시 배치 + 거리 컬링 + 정적 행렬 고정) ── */
  const props = [];
  // 야영지를 옮길 때 그 자리 주변의 기존 소품(나무·바위 등)이 텐트와 겹치지 않게 숨긴다
  function hidePropsNear(cx, cz, r = 13) {
    let n = 0;
    for (const p of props) {
      if (Math.hypot(p.x - cx, p.z - cz) < r) { if (!p.hidden) { p.hidden = true; n++; } }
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
  function scatter(count, r, zoneFn, buildFn, minGap, acceptFn) {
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
      const kx = Math.floor(x / GRID), kz = Math.floor(z / GRID);
      const gk = gKey(kx, kz);
      if (!grid.has(gk)) grid.set(gk, []);
      grid.get(gk).push({ x, z, r: minGap });
      props.push({ obj, x, z });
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
  scatter(52, 230, () => J, () => makePalm(rng, 0.95 + rng() * 0.35), 2.2);
  scatter(56, 430, () => O, () => makePalm(rng, 0.85 + rng() * 0.35), 2.3);
  scatter(16, 430, () => C, () => makePalm(rng, 0.9 + rng() * 0.3), 2.4, inPlains);
  // 강변 식생 — 강을 따라 완충지대 숲
  scatter(20, 34, riverPoint, () => makePalm(rng, 0.85 + rng() * 0.3), 2.2, alongRiver);
  // 소나무 — 초원 + 설원(눈 덮인 소나무) + 정글
  scatter(48, 430, () => C, () => makePine(rng, 0.85 + rng() * 0.55), 2.2, inPlains);
  scatter(56, 255, () => S, () => makePine(rng, 0.9 + rng() * 0.6, true), 2.3, inZone(S));
  scatter(16, 230, () => J, () => makePine(rng, 0.9 + rng() * 0.4), 2.3);
  // 활엽수 — 정글 + 초원 + 사막 오아시스(가을빛) + 강변
  scatter(44, 230, () => J, () => makeBroadleaf(rng, 0.9 + rng() * 0.55), 2.3);
  scatter(38, 480, () => C, () => makeBroadleaf(rng, 0.85 + rng() * 0.5), 2.3, inPlains);
  scatter(28, 36, riverPoint, () => makeBroadleaf(rng, 0.85 + rng() * 0.5), 2.2, alongRiver);
  scatter(8, 95, () => ({ x: D.x + 65, z: D.z + 75 }), () => makeBroadleaf(rng, 0.8 + rng() * 0.4, true), 2.4);
  // 고사목 — 화산 + 사막
  scatter(20, 180, () => V, () => makeDeadTree(rng, 0.9 + rng() * 0.5), 2.0, inZone(V, 0.86));
  scatter(16, 175, () => D, () => makeDeadTree(rng, 0.8 + rng() * 0.4), 2.0, inZone(D, 0.86));
  // 선인장 + 마른 덤불 — 사막
  scatter(44, 180, () => D, () => makeCactus(rng, 0.85 + rng() * 0.55), 1.6, inZone(D, 0.88));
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
  scatter(26, 180, () => V, () => makeRock(rng, rng() < 0.5 ? 'spire' : rockKind(), rockMatByZone('volcano')), 2.6, inZone(V, 0.86));
  scatter(30, 230, () => J, () => makeRock(rng, rockKind(), rockMatByZone('jungle')), 2.2);
  scatter(46, 500, () => C, () => makeRock(rng, rockKind(), rockMatByZone('plains')), 2.0, inPlains);
  scatter(34, 180, () => D, () => makeRock(rng, rng() < 0.4 ? 'spire' : rockKind(), rockMatByZone('desert')), 2.2, inZone(D, 0.88));
  scatter(36, 245, () => S, () => makeRock(rng, rockKind(), rockMatByZone('snow')), 2.3, inZone(S));
  scatter(34, 430, () => O, () => makeRock(rng, rng() < 0.5 ? 'slab' : rockKind(), rng() < 0.5 ? 'warm' : 'gray'), 2.3);
  scatter(30, 500, () => C, () => makeRock(rng, 'small', rockMatByZone('plains')), 1.2, inPlains);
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
    props.push({ obj: rk, x, z });
  }

  // 양치식물 & 덤불
  scatter(64, 230, () => J, () => makeFern(rng, 0.9 + rng() * 0.6), 1.2);
  scatter(34, 430, () => C, () => makeFern(rng, 0.8 + rng() * 0.5), 1.2, inPlains);
  scatter(24, 34, riverPoint, () => makeFern(rng, 0.9 + rng() * 0.5), 1.2, alongRiver);
  scatter(36, 440, () => C, () => makeBush(rng, 0.85 + rng() * 0.5), 1.4, inPlains);
  scatter(26, 230, () => J, () => makeBush(rng, 0.9 + rng() * 0.5), 1.4);
  scatter(26, 245, () => S, () => makeRock(rng, 'small', 'snow'), 1.2, inZone(S));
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

  return { root, update, obstacles, hemi, sun, fill, water, camp, moveCamp, hidePropsNear, islandCount: 9 };
}

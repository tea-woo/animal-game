// DINO TAMER — 선사시대 오픈 월드 (초원·정글·화산·사막·설원·해변/바다 바이옴)
import THREE from './three.js?v=20261216a';
import { clamp, lerp, smoothstep, mulberry32, rgb, mixRgb, TAU } from './util.js?v=20261216a';
import { groundTexture, skyTexture, cloudTexture, glowTexture } from './textures.js?v=20261216a';

export const WORLD = {
  radius: 140,
  waterY: -0.55,
  ocean: { x: 80, z: -56, r: 47, deep: 24 },
  volcano: { x: -68, z: -62, r: 34 },
  jungle: { x: 60, z: 54, r: 46 },
  desert: { x: 2, z: -96, r: 34 },
  snow: { x: -82, z: 34, r: 46 },
  camp: { x: 0, z: 4 },
};

export const BIOMES = {
  plains: { id: 'plains', name: '초원', icon: '🌾', fog: 0xcfd8bd, near: 95, far: 350, sun: 2.6, sunColor: 0xfff0d0, hemi: 1.15, hemiSky: 0xcfe8ff, hemiGround: 0x6f7a4a, bg: 0x8fc0e0 },
  jungle: { id: 'jungle', name: '정글', icon: '🌴', fog: 0xa4c79c, near: 55, far: 235, sun: 2.05, sunColor: 0xfff2d8, hemi: 0.95, hemiSky: 0xbfe6cf, hemiGround: 0x3f5a34, bg: 0x8fc0e0 },
  volcano: { id: 'volcano', name: '화산 지대', icon: '🌋', fog: 0x6e4c40, near: 42, far: 170, sun: 1.85, sunColor: 0xffb68a, hemi: 0.82, hemiSky: 0xd6a58a, hemiGround: 0x3a2a24, bg: 0x3a3330 },
  desert: { id: 'desert', name: '사막', icon: '🏜️', fog: 0xf0d8a8, near: 85, far: 330, sun: 3.0, sunColor: 0xfff2c8, hemi: 1.25, hemiSky: 0xdff0ff, hemiGround: 0xb99a66, bg: 0x9fc6e6 },
  snow: { id: 'snow', name: '설원', icon: '❄️', fog: 0xdbe8f4, near: 55, far: 240, sun: 2.2, sunColor: 0xeaf3ff, hemi: 1.3, hemiSky: 0xe6f2ff, hemiGround: 0x9aa8b8, bg: 0xa8c4dc },
  beach: { id: 'beach', name: '해변', icon: '🏖️', fog: 0xc8e0e8, near: 100, far: 360, sun: 2.8, sunColor: 0xfff4dc, hemi: 1.2, hemiSky: 0xcfeaff, hemiGround: 0xa89a6a, bg: 0x8fc8e8 },
  ocean: { id: 'ocean', name: '바다', icon: '🌊', fog: 0xbcdcf0, near: 100, far: 380, sun: 2.8, sunColor: 0xfff4dc, hemi: 1.2, hemiSky: 0xcfeaff, hemiGround: 0x3a6a84, bg: 0x8fc8e8 },
};

export function heightAt(x, z) {
  const d = Math.hypot(x, z);
  const flat = smoothstep(10, 40, d);
  let h = (1.5 * Math.sin(x * 0.042) + 1.2 * Math.cos(z * 0.048) + 0.9 * Math.sin((x + z) * 0.03) + 0.4 * Math.sin(x * 0.11 + z * 0.07)) * flat;

  // 정글 고원
  const dj = Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z);
  h += 1.8 * (1 - smoothstep(8, 54, dj));

  // 화산
  const dv = Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z);
  const cone = Math.max(0, 1 - smoothstep(2, 40, dv));
  h += 22 * Math.pow(cone, 1.25);
  h -= 3.4 * (1 - smoothstep(0, 6.5, dv));

  // 사막 모래언덕
  const dd = Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z);
  const wd = 1 - smoothstep(14, 46, dd);
  h += wd * (1.7 + 1.5 * Math.sin(x * 0.16 + z * 0.05) * Math.cos(z * 0.13));

  // 설원 고원
  const ds = Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z);
  const ws = 1 - smoothstep(14, 58, ds);
  h += ws * (2.6 + 2.2 * Math.sin(x * 0.09) * Math.sin(z * 0.08 + 1) + 1.2 * Math.sin((x + z) * 0.05));

  // 바다 분지 (해변 → 깊은 바다)
  const doo = Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
  const t = 1 - smoothstep(WORLD.ocean.deep, WORLD.ocean.r, doo);
  if (t > 0) h = h * (1 - t) - 9.5 * t;

  // 세계 외곽 산맥
  h += 36 * smoothstep(140, 174, d);
  return h;
}

export function isWater(x, z) { return heightAt(x, z) < WORLD.waterY + 0.1; }
export function isDeepWater(x, z) { return heightAt(x, z) < WORLD.waterY - 1.1; }

export function biomeAt(x, z) {
  const h = heightAt(x, z);
  const doo = Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
  if (doo < WORLD.ocean.r + 8 && h < WORLD.waterY + 0.15) return BIOMES.ocean;
  if (doo < WORLD.ocean.r + 9 && h < WORLD.waterY + 2.3) return BIOMES.beach;
  if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 36) return BIOMES.volcano;
  if (Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z) < 46) return BIOMES.jungle;
  if (Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z) < 48) return BIOMES.snow;
  if (Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z) < 36) return BIOMES.desert;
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

/* ── 메인 월드 빌드 ──────────────────────────────────── */

export function buildWorld(scene) {
  const rng = mulberry32(20261216);
  const root = new THREE.Group();
  scene.add(root);

  // 하늘
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(430, 32, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false })
  );
  sky.rotation.y = 1.4;
  sky.renderOrder = -10;
  root.add(sky);
  scene.background = new THREE.Color(0x8fc0e0);
  scene.fog = new THREE.Fog(0xcfd8bd, 95, 350);

  // 조명
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x6f7a4a, 1.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.35);
  sun.position.set(70, 95, 45);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xbfd8ff, 0.45);
  fill.position.set(-60, 40, -70);
  scene.add(fill);

  // 지면
  const SEG = 128, SIZE = 380;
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

    const n1 = 0.5 + 0.5 * Math.sin(x * 0.13 + z * 0.07) * Math.cos(z * 0.11 - x * 0.05);
    const n2 = 0.5 + 0.5 * Math.sin(x * 0.41 + 1.3) * Math.sin(z * 0.37 + 0.4);
    let c = mixRgb(cGrassA, cGrassB, n1 * 0.75 + n2 * 0.25);

    const dj = Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z);
    const wj = 1 - smoothstep(10, 52, dj);
    if (wj > 0) c = mixRgb(c, mixRgb(cJungleA, cJungleB, n2), wj * 0.95);

    const dv = Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z);
    const wv = 1 - smoothstep(12, 40, dv);
    if (wv > 0) c = mixRgb(c, mixRgb(cVolcA, cVolcB, clamp(1 - dv / 16, 0, 1) * 0.7 + n2 * 0.3), wv);

    const dd = Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z);
    const wd = 1 - smoothstep(12, 44, dd);
    if (wd > 0) {
      const dune = 0.5 + 0.5 * Math.sin(x * 0.16 + z * 0.05) * Math.cos(z * 0.13 + 0.6);
      c = mixRgb(c, mixRgb(cDesertA, cDesertB, dune * 0.8 + n2 * 0.2), wd);
    }

    const ds = Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z);
    const ws = 1 - smoothstep(12, 50, ds);
    if (ws > 0) c = mixRgb(c, mixRgb(cSnowA, cSnowB, n1 * 0.7 + n2 * 0.3), ws);

    // 바다 기슭 모래 / 수중
    const doo = Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
    if (doo < 58) {
      const shore = 1 - smoothstep(WORLD.waterY + 2.6, WORLD.waterY + 0.3, h);
      const shoreW = clamp(shore, 0, 1) * (1 - smoothstep(50, 58, doo));
      if (shoreW > 0) c = mixRgb(c, mixRgb(cSand, cSand2, n2), shoreW);
      if (h < WORLD.waterY - 0.15) c = mixRgb(cMud, c, 0.15);
    }

    if (h > 16 && doo > 48) {
      c = mixRgb(c, cRock, smoothstep(16, 30, h));
      c = mixRgb(c, cPeak, smoothstep(30, 50, h) * 0.9);
    }
    const sh = 0.92 + n2 * 0.12;
    colors[i * 3] = c[0] * sh; colors[i * 3 + 1] = c[1] * sh; colors[i * 3 + 2] = c[2] * sh;
  }
  gg.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  gg.computeVertexNormals();
  const ground = new THREE.Mesh(gg, new THREE.MeshStandardMaterial({ vertexColors: true, map: groundTexture(), roughness: 1, metalness: 0 }));
  root.add(ground);

  // 바다 물
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(48, 64),
    new THREE.MeshStandardMaterial({ color: 0x2f8fc4, transparent: true, opacity: 0.86, roughness: 0.1, metalness: 0.4, depthWrite: false })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(WORLD.ocean.x, WORLD.waterY, WORLD.ocean.z);
  root.add(water);
  // 깊은 바다 색 그라데이션 (중앙 짙은 원)
  const deepWater = new THREE.Mesh(
    new THREE.CircleGeometry(26, 40),
    new THREE.MeshBasicMaterial({ color: 0x14588a, transparent: true, opacity: 0.5, depthWrite: false })
  );
  deepWater.rotation.x = -Math.PI / 2;
  deepWater.position.set(WORLD.ocean.x, WORLD.waterY + 0.02, WORLD.ocean.z);
  root.add(deepWater);
  const rippleMat = new THREE.MeshBasicMaterial({ color: 0xcfeeff, transparent: true, opacity: 0.35, depthWrite: false });
  const ripples = [];
  for (let i = 0; i < 7; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 40), rippleMat.clone());
    r.rotation.x = -Math.PI / 2;
    const a = rng() * TAU, d = Math.sqrt(rng()) * 36;
    const rx = WORLD.ocean.x + Math.cos(a) * d, rz = WORLD.ocean.z + Math.sin(a) * d;
    r.position.set(rx, WORLD.waterY + 0.05, rz);
    r.userData = { t: rng() * 5, x: rx, z: rz };
    root.add(r); ripples.push(r);
  }

  // 화산 분화구 용암 + 연기 + 불씨
  const vTop = heightAt(WORLD.volcano.x, WORLD.volcano.z);
  const lavaMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, toneMapped: false });
  const lava = new THREE.Mesh(new THREE.CircleGeometry(5.6, 26), lavaMat);
  lava.rotation.x = -Math.PI / 2;
  lava.position.set(WORLD.volcano.x, vTop + 0.25, WORLD.volcano.z);
  root.add(lava);
  const lavaLight = new THREE.PointLight(0xff7a2a, 900, 95, 1.6);
  lavaLight.position.set(WORLD.volcano.x, vTop + 4, WORLD.volcano.z);
  root.add(lavaLight);
  const craterGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('255,140,50'), transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
  craterGlow.scale.set(34, 34, 1);
  craterGlow.position.set(WORLD.volcano.x, vTop + 2.5, WORLD.volcano.z);
  root.add(craterGlow);
  for (let k = 0; k < 4; k++) {
    const a = k * 1.57 + 0.6 + rng() * 0.4;
    const pts = [];
    for (let i = 0; i <= 7; i++) {
      const d = 4.5 + i * 2.4;
      const x = WORLD.volcano.x + Math.cos(a) * d + Math.sin(i * 1.3 + k) * 1.1;
      const z = WORLD.volcano.z + Math.sin(a) * d + Math.cos(i * 1.1 + k) * 1.1;
      pts.push(new THREE.Vector3(x, heightAt(x, z) + 0.18, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    root.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.42, 5, false), lavaMat));
  }
  const smokeTex = cloudTexture();
  const smokes = [];
  for (let i = 0; i < 14; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, color: 0x5c544e, transparent: true, opacity: 0.4, depthWrite: false }));
    s.userData = { t: i / 14, ox: (rng() - 0.5) * 5, oz: (rng() - 0.5) * 5, drift: (rng() - 0.5) * 6 };
    root.add(s); smokes.push(s);
  }
  const embers = [];
  for (let i = 0; i < 24; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('255,150,60'), transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.userData = { t: rng(), sp: 0.08 + rng() * 0.1, ox: (rng() - 0.5) * 10, oz: (rng() - 0.5) * 10, ph: rng() * TAU };
    root.add(s); embers.push(s);
  }
  // 구름
  const clouds = [];
  for (let i = 0; i < 9; i++) {
    const c = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTexture(), transparent: true, opacity: 0.85, depthWrite: false, fog: false }));
    const a = rng() * TAU, d = 120 + rng() * 180;
    c.position.set(Math.cos(a) * d, 60 + rng() * 36, Math.sin(a) * d);
    const w = 60 + rng() * 70;
    c.scale.set(w, w * 0.42, 1);
    c.userData = { sp: 0.6 + rng() * 0.9 };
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

  // 야영지
  const camp = new THREE.Group();
  root.add(camp);
  const place = (obj, x, z, ry = 0, yOff = 0) => { obj.position.set(x, heightAt(x, z) + yOff, z); obj.rotation.y = ry; camp.add(obj); return obj; };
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
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.85, 4, 1), new THREE.MeshStandardMaterial({ color: 0xe8762f, side: THREE.DoubleSide, roughness: 0.85 }));
    flag.position.set(0.78, 3.6, 0); fg.add(flag);
    place(fg, -6.6, 1.2, 0.3);
  }

  /* ── 식생·바위 배치 ─────────────────────────────── */
  const obstacles = [];
  function spotOk(x, z, r) {
    if (Math.hypot(x, z) > 136) return false;
    if (heightAt(x, z) < WORLD.waterY + 0.45) return false;
    if (Math.hypot(x - 0, z - 2) < 14) return false;
    if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 5.5) return false;
    for (const o of obstacles) {
      const dx = o.x - x, dz = o.z - z;
      if (dx * dx + dz * dz < (o.r + r) * (o.r + r)) return false;
    }
    return true;
  }
  function scatter(count, r, zoneFn, buildFn, minGap) {
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 36) {
      tries++;
      let x = 0, z = 0, ok = false;
      for (let k = 0; k < 8 && !ok; k++) {
        const a = rng() * TAU, d = Math.sqrt(rng()) * r;
        const c = zoneFn();
        x = c.x + Math.cos(a) * d; z = c.z + Math.sin(a) * d;
        ok = spotOk(x, z, minGap);
      }
      if (!ok) continue;
      const obj = buildFn();
      obj.position.set(x, heightAt(x, z) - 0.08, z);
      obj.rotation.y = rng() * TAU;
      root.add(obj);
      obstacles.push({ x, z, r: minGap });
      placed++;
    }
  }
  const C = WORLD.camp;
  const O = WORLD.ocean, V = WORLD.volcano, J = WORLD.jungle, D = WORLD.desert, S = WORLD.snow;

  // 야자수 — 정글 + 해변 + 초원
  scatter(28, 42, () => J, () => makePalm(rng, 0.95 + rng() * 0.35), 2.2);
  scatter(22, 58, () => O, () => makePalm(rng, 0.85 + rng() * 0.35), 2.3);
  scatter(7, 60, () => C, () => makePalm(rng, 0.9 + rng() * 0.3), 2.4);
  // 소나무 — 초원 + 설원(눈 덮인 소나무) + 정글
  scatter(22, 72, () => C, () => makePine(rng, 0.85 + rng() * 0.55), 2.2);
  scatter(26, 46, () => S, () => makePine(rng, 0.9 + rng() * 0.6, true), 2.3);
  scatter(6, 40, () => J, () => makePine(rng, 0.9 + rng() * 0.4), 2.3);
  // 활엽수 — 정글 + 초원 + 사막 오아시스(가을빛)
  scatter(20, 42, () => J, () => makeBroadleaf(rng, 0.9 + rng() * 0.55), 2.3);
  scatter(16, 80, () => C, () => makeBroadleaf(rng, 0.85 + rng() * 0.5), 2.3);
  scatter(5, 30, () => ({ x: D.x + 12, z: D.z + 14 }), () => makeBroadleaf(rng, 0.8 + rng() * 0.4, true), 2.4);
  // 고사목 — 화산 + 사막
  scatter(9, 30, () => V, () => makeDeadTree(rng, 0.9 + rng() * 0.5), 2.0);
  scatter(6, 30, () => D, () => makeDeadTree(rng, 0.8 + rng() * 0.4), 2.0);
  // 선인장 + 마른 덤불 — 사막
  scatter(22, 32, () => D, () => makeCactus(rng, 0.85 + rng() * 0.55), 1.6);
  scatter(10, 30, () => D, () => makeDryBush(rng, 0.9 + rng() * 0.5), 1.0);

  // 바위
  const rockMatByZone = (zone) => {
    if (zone === 'volcano') return rng() < 0.6 ? 'basalt' : 'dark';
    if (zone === 'jungle') return rng() < 0.65 ? 'mossy' : 'gray';
    if (zone === 'desert') return rng() < 0.5 ? 'red' : rng() < 0.7 ? 'sand' : 'warm';
    if (zone === 'snow') return rng() < 0.8 ? 'snow' : 'gray';
    return rng() < 0.3 ? 'warm' : rng() < 0.12 ? 'red' : 'gray';
  };
  const rockKind = () => ['boulder', 'boulder', 'slab', 'spire', 'small'][Math.floor(rng() * 5)];
  scatter(16, 34, () => V, () => makeRock(rng, rng() < 0.5 ? 'spire' : rockKind(), rockMatByZone('volcano')), 2.6);
  scatter(16, 42, () => J, () => makeRock(rng, rockKind(), rockMatByZone('jungle')), 2.2);
  scatter(26, 92, () => C, () => makeRock(rng, rockKind(), rockMatByZone('plains')), 2.0);
  scatter(20, 32, () => D, () => makeRock(rng, rng() < 0.4 ? 'spire' : rockKind(), rockMatByZone('desert')), 2.2);
  scatter(20, 44, () => S, () => makeRock(rng, rockKind(), rockMatByZone('snow')), 2.3);
  scatter(16, 58, () => O, () => makeRock(rng, rng() < 0.5 ? 'slab' : rockKind(), rng() < 0.5 ? 'warm' : 'gray'), 2.3);
  scatter(16, 88, () => C, () => makeRock(rng, 'small', rockMatByZone('plains')), 1.2);
  // 외곽 거대 바위
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * TAU + 0.2;
    const d = 136 + rng() * 12;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const rk = makeRock(rng, rng() < 0.55 ? 'spire' : 'boulder', rng() < 0.5 ? 'gray' : 'warm');
    rk.scale.setScalar(2.0 + rng() * 1.6);
    rk.position.set(x, heightAt(x, z) - 0.3, z);
    rk.rotation.y = rng() * TAU;
    root.add(rk);
  }

  // 양치식물 & 덤불
  scatter(40, 42, () => J, () => makeFern(rng, 0.9 + rng() * 0.6), 1.2);
  scatter(24, 74, () => C, () => makeFern(rng, 0.8 + rng() * 0.5), 1.2);
  scatter(20, 62, () => C, () => makeBush(rng, 0.85 + rng() * 0.5), 1.4);
  scatter(12, 40, () => J, () => makeBush(rng, 0.9 + rng() * 0.5), 1.4);
  scatter(14, 44, () => S, () => makeRock(rng, 'small', 'snow'), 1.2);
  // 조개 껍질 (해변)
  scatter(18, 54, () => O, () => makeShell(), 1.2);

  /* ── 업데이트 ─────────────────────────────────── */
  const state = { biome: 'plains' };
  function update(dt, time, playerPos, biomeId) {
    state.biome = biomeId || state.biome;
    water.position.y = WORLD.waterY + Math.sin(time * 0.7) * 0.03;
    for (const r of ripples) {
      r.userData.t += dt;
      const t = (r.userData.t % 5) / 5;
      r.scale.setScalar(0.6 + t * 4.2);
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
        WORLD.volcano.x + u.ox * (0.4 + t * 2.2) + u.drift * t * 4,
        vTop + 3 + t * 46,
        WORLD.volcano.z + u.oz * (0.4 + t * 2.2) + t * 8
      );
      const sc = 5 + t * 26;
      s.scale.set(sc, sc * 0.72, 1);
      s.material.opacity = 0.46 * Math.sin(Math.min(1, t * 1.15) * Math.PI) * (1 - t * 0.35);
      s.material.rotation = t * 0.8 + i;
    }
    for (const s of embers) {
      const u = s.userData;
      u.t += dt * u.sp;
      if (u.t > 1) { u.t = 0; u.ox = (Math.random() - 0.5) * 10; u.oz = (Math.random() - 0.5) * 10; }
      const t = u.t;
      s.position.set(
        WORLD.volcano.x + u.ox * (0.5 + t) + Math.sin(time * 2 + u.ph) * 0.8,
        vTop + 1 + t * 20,
        WORLD.volcano.z + u.oz * (0.5 + t) + Math.cos(time * 1.7 + u.ph) * 0.8
      );
      const sc = 0.5 + Math.sin(t * Math.PI) * 1.1;
      s.scale.set(sc, sc, 1);
      s.material.opacity = (1 - t) * 0.95;
    }
    for (const c of clouds) {
      c.position.x += c.userData.sp * dt;
      if (c.position.x > 330) c.position.x = -330;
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

  return { root, update, obstacles, hemi, sun, fill, water };
}

// DRAGON TAMER — 드래곤 24종 3D 모델 & 절차적 애니메이션 (진화 단계 1~3: 덩치·뿔·날개·오라 강화)
import THREE from './three.js?v=20261220a';
import { skinTexture, glowTexture } from './textures.js?v=20261220a';
import { clamp, lerp, smoothstep, rgb, mixRgb, TAU } from './util.js?v=20261220a';
import { SPECIES, ELEMENTS, STAGE_MUL } from './species.js?v=20261220a';

/* ── 공용 머티리얼·지오메트리 헬퍼 ─────────────────── */
const vcolMats = {}, colMats = {}, plainMats = {}, glowMats = {};
function vcolMat(kind) {
  if (!vcolMats[kind]) {
    const t = skinTexture(kind);
    vcolMats[kind] = new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.4, vertexColors: true, roughness: 0.74, metalness: 0.04 });
  }
  return vcolMats[kind];
}
function toColor(c) { return Array.isArray(c) ? new THREE.Color(c[0], c[1], c[2]) : c; }
function colMat(kind, color) {
  const key = kind + ':' + (Array.isArray(color) ? color.map((v) => v.toFixed(3)).join(',') : color);
  if (!colMats[key]) {
    const t = skinTexture(kind);
    colMats[key] = new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.35, color: toColor(color), roughness: 0.78, metalness: 0.04 });
  }
  return colMats[key];
}
function plainMat(color, opts = {}) {
  const key = color + ':' + (opts.roughness ?? 0.6) + ':' + (opts.metalness ?? 0) + ':' + (opts.emissive ?? 0) + ':' + (opts.side ?? 0) + ':' + (opts.flat ? 1 : 0) + ':' + (opts.emissiveIntensity ?? 0);
  if (!plainMats[key]) {
    plainMats[key] = new THREE.MeshStandardMaterial({
      color, roughness: opts.roughness ?? 0.6, metalness: opts.metalness ?? 0,
      emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissiveIntensity ?? 0,
      side: opts.side ?? THREE.FrontSide, flatShading: !!opts.flat, map: opts.map || null,
    });
  }
  return plainMats[key];
}
// 발광 재료 (속성별 — 진화 단계마다 밝아지는 개별 인스턴스)
function glowMat(hex, intensity = 1.0) {
  const key = hex + ':' + intensity.toFixed(2);
  if (!glowMats[key]) glowMats[key] = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: intensity, roughness: 0.3, metalness: 0.1 });
  return glowMats[key];
}

const capCache = {};
function capsuleGeo(len, r) {
  const L = Math.max(0.03, len), R = Math.min(r, L * 0.49);
  const key = L.toFixed(2) + '_' + R.toFixed(2);
  if (!capCache[key]) capCache[key] = new THREE.CapsuleGeometry(R, Math.max(0.01, L - 2 * R), 3, 8);
  return capCache[key];
}
let _unitSphere = null;
function unitSphereGeo() { if (!_unitSphere) _unitSphere = new THREE.SphereGeometry(1, 10, 8); return _unitSphere; }
let _crystalGeo = null;
function crystalGeo() { if (!_crystalGeo) _crystalGeo = new THREE.OctahedronGeometry(1, 0); return _crystalGeo; }

// 몸통 스윕 지오메트리 (타원 단면을 z축으로 쓸어 올린 유기적 튜브)
export function sweepGeometry(ringsIn, radial = 12) {
  const rings = [...ringsIn].sort((a, b) => a.z - b.z);
  const pos = [], col = [], uv = [], idx = [];
  const n = rings.length;
  for (let i = 0; i < n; i++) {
    const r = rings[i];
    const top = r.top, belly = r.belly || r.top;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU;
      const cx = Math.cos(a), sy = Math.sin(a);
      pos.push(cx * r.rx, (r.y || 0) + sy * r.ry, r.z);
      const k = smoothstep(-0.25, 0.5, sy);
      let c = mixRgb(belly, top, k);
      if (sy > 0.72) { const d = ((sy - 0.72) / 0.28) * 0.16; c = [c[0] * (1 - d), c[1] * (1 - d), c[2] * (1 - d)]; }
      col.push(c[0], c[1], c[2]);
      uv.push((j / radial) * 2, i * 0.26);
    }
  }
  const row = radial + 1;
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) { const a = i * row + j, b = a + row, c = a + 1, d = b + 1; idx.push(a, c, b, b, c, d); }
  const first = rings[0], last = rings[n - 1];
  const cA = mixRgb(first.belly || first.top, first.top, 0.3);
  const c0 = pos.length / 3;
  pos.push(0, first.y || 0, first.z - 0.015); col.push(cA[0], cA[1], cA[2]); uv.push(0.5, 0);
  for (let j = 0; j < radial; j++) idx.push(c0, j + 1, j);
  const cB = mixRgb(last.belly || last.top, last.top, 0.3);
  const c1 = pos.length / 3;
  pos.push(0, last.y || 0, last.z + 0.015); col.push(cB[0], cB[1], cB[2]); uv.push(0.5, n * 0.26);
  const base = (n - 1) * row;
  for (let j = 0; j < radial; j++) idx.push(c1, base + j, base + j + 1);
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
function bodyMesh(parent, rings, kind, radial = 12) {
  return addMesh(parent, sweepGeometry(rings, radial), vcolMat(kind));
}
// 두 점 (x1,z1)→(x2,z2) 사이를 잇는 원기둥 뼈대 (날개 손가락뼈 등)
const _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3(), _mid = new THREE.Vector3(), _q = new THREE.Quaternion();
function boneBetween(parent, mat, x1, z1, x2, z2, r, y = 0.02) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const m = new THREE.Mesh(capsuleGeo(len, r), mat);
  _dir.set(x2 - x1, 0, z2 - z1).normalize();
  _q.setFromUnitVectors(_up, _dir);
  m.quaternion.copy(_q);
  _mid.set((x1 + x2) / 2, y, (z1 + z2) / 2);
  m.position.copy(_mid);
  parent.add(m);
  return m;
}

function tailChain(parent, { x, y, z, lens, r0, r1, kind, top, belly, radial = 9, flat = 1.05 }) {
  const joints = [];
  let cur = new THREE.Group();
  cur.position.set(x, y, z);
  parent.add(cur);
  const n = lens.length;
  for (let i = 0; i < n; i++) {
    const ra = lerp(r0, r1, i / n), rb = lerp(r0, r1, (i + 1) / n);
    const len = lens[i];
    const rings = [
      { z: 0.03, y: 0, rx: ra, ry: ra * flat, top, belly },
      { z: -len * 0.5, y: 0, rx: (ra + rb) / 2, ry: ((ra + rb) / 2) * flat, top, belly },
      { z: -len, y: 0, rx: rb, ry: rb * flat, top, belly },
    ];
    cur.add(new THREE.Mesh(sweepGeometry(rings, radial), vcolMat(kind)));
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

function buildLeg(parent, o) {
  const kind = o.kind;
  const hip = new THREE.Group();
  hip.position.set(o.x, o.y, o.z);
  parent.add(hip);
  const upper = addMesh(hip, capsuleGeo(o.upperLen, o.upperR), colMat(kind, o.color), 0, -o.upperLen / 2, 0);
  const knee = new THREE.Group();
  knee.position.y = -o.upperLen;
  hip.add(knee);
  const lower = addMesh(knee, capsuleGeo(o.lowerLen, o.lowerR), colMat(kind, o.colorLower || o.color), 0, -o.lowerLen / 2, 0);
  const ankle = new THREE.Group();
  ankle.position.y = -o.lowerLen;
  knee.add(ankle);
  const footLen = o.footLen ?? 0.3, footR = o.footR ?? 0.1, footH = o.footH ?? 0.07;
  const foot = addMesh(ankle, unitSphereGeo(), colMat(kind, o.footColor || o.colorLower || o.color), 0, -footH / 2, footLen * 0.32);
  foot.scale.set(footR, footH, footLen);
  const toes = o.toes ?? 3;
  const toeMat = colMat(kind, o.footColor || o.colorLower || o.color);
  const clawMat = plainMat(o.clawColor ?? 0x33281f, { roughness: 0.45 });
  for (let i = 0; i < toes; i++) {
    const off = (i - (toes - 1) / 2) * footR * 0.78;
    const toe = addMesh(ankle, capsuleGeo(footLen * 0.9, footR * 0.42), toeMat, off, -footH * 0.78, footLen * 0.52);
    toe.rotation.x = Math.PI / 2;
    if (o.claws !== false) {
      const cl = addMesh(ankle, new THREE.ConeGeometry(footR * 0.36, footR * 1.05, 5), clawMat, off, -footH * 0.62, footLen * 1.27);
      cl.rotation.x = Math.PI / 2 + 0.4;
    }
  }
  return { hip, knee, ankle, upper, lower, foot, side: o.side || 0 };
}

function addEyes(parent, x, y, z, r, irisHex, intensity = 1.4) {
  const dark = plainMat(0x0c0c0c, { roughness: 0.08 });
  const glow = glowMat(irisHex, intensity);
  for (const s of [1, -1]) {
    addMesh(parent, unitSphereGeo(), dark, s * x, y, z).scale.setScalar(r);
    addMesh(parent, unitSphereGeo(), glow, s * (x + r * 0.5), y + r * 0.08, z + r * 0.32).scale.setScalar(r * 0.52);
    const brow = addMesh(parent, new THREE.CapsuleGeometry(r * 0.34, r * 1.1, 2, 6), plainMat(0x241a14, { roughness: 0.85 }), s * (x * 0.98), y + r * 0.86, z + r * 0.05);
    brow.rotation.z = Math.PI / 2 + s * 0.24;
  }
}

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

function makeRig(group, extra) {
  const rig = {
    group, act: { name: null, t: 0, dur: 1 }, phase: 0,
    play(name, dur = 0.7) { this.act.name = name; this.act.t = 0; this.act.dur = dur; },
    ...extra,
  };
  return rig;
}
function stepAct(rig, dt) { if (rig.act.name) { rig.act.t += dt; if (rig.act.t >= rig.act.dur) rig.act.name = null; } }
function bump(p) { return p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p); }
function actP(rig) { return clamp(rig.act.t / (rig.act.dur || 1), 0, 1); }

/* ── 색 헬퍼 ───────────────────────────────────────── */
function hexLin(hex) {
  if (typeof hex === 'number') hex = '#' + hex.toString(16).padStart(6, '0');
  const h = hex.replace('#', '');
  return rgb(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16));
}
function lighten(c, t) { return mixRgb(c, rgb(248, 240, 222), t); }
function darken(c, t) { return [c[0] * (1 - t), c[1] * (1 - t), c[2] * (1 - t)]; }

/* ── 종별 체형·장식 설정 ───────────────────────────── */
// arch: whelp(아기) | wyvern(두 발+날개 팔) | drake(네 발)
// horns: small | spike | ram | crown | antlers | fin | moon
// tailFin: flame | spade | spikes | club | crystal | leaf | fin
// wingStyle: bat | crystal | feather | storm
const CFG = {
  emberling: { arch: 'whelp', horns: 'small', tailFin: 'flame', wingStyle: 'bat', skin: 'scales' },
  flamedragon: { arch: 'drake', horns: 'spike', tailFin: 'flame', wingStyle: 'bat', skin: 'stripes', spikes: 6 },
  magmawyvern: { arch: 'wyvern', horns: 'ram', tailFin: 'spade', wingStyle: 'bat', skin: 'mottle', spikes: 5 },
  infernodrake: { arch: 'drake', horns: 'crown', tailFin: 'flame', wingStyle: 'crystal', skin: 'mottle', spikes: 8, bulk: 1.08 },
  frostwhelp: { arch: 'whelp', horns: 'small', tailFin: 'crystal', wingStyle: 'crystal', skin: 'scales' },
  frostdragon: { arch: 'drake', horns: 'spike', tailFin: 'crystal', wingStyle: 'crystal', skin: 'scales', spikes: 5 },
  glacierwyvern: { arch: 'wyvern', horns: 'antlers', tailFin: 'crystal', wingStyle: 'crystal', skin: 'scales', spikes: 5 },
  blizzarddrake: { arch: 'drake', horns: 'crown', tailFin: 'crystal', wingStyle: 'crystal', skin: 'mottle', spikes: 8, bulk: 1.06 },
  squallwhelp: { arch: 'whelp', horns: 'small', tailFin: 'spikes', wingStyle: 'storm', skin: 'stripes' },
  stormdragon: { arch: 'drake', horns: 'spike', tailFin: 'spikes', wingStyle: 'storm', skin: 'stripes', spikes: 5 },
  lightningwyvern: { arch: 'wyvern', horns: 'moon', tailFin: 'spikes', wingStyle: 'storm', skin: 'stripes', spikes: 5 },
  thunderdrake: { arch: 'drake', horns: 'crown', tailFin: 'spikes', wingStyle: 'storm', skin: 'mottle', spikes: 8, bulk: 1.08 },
  blossomdrake: { arch: 'whelp', horns: 'small', tailFin: 'leaf', wingStyle: 'feather', skin: 'mottle' },
  mossdrake: { arch: 'drake', horns: 'antlers', tailFin: 'leaf', wingStyle: 'feather', skin: 'mottle', spikes: 5 },
  forestwyvern: { arch: 'wyvern', horns: 'antlers', tailFin: 'leaf', wingStyle: 'feather', skin: 'mottle', spikes: 5 },
  emerald: { arch: 'drake', horns: 'crown', tailFin: 'leaf', wingStyle: 'feather', skin: 'scales', spikes: 6 },
  tidedragon: { arch: 'drake', horns: 'fin', tailFin: 'fin', wingStyle: 'bat', skin: 'scales', spikes: 4 },
  aquawyvern: { arch: 'wyvern', horns: 'fin', tailFin: 'fin', wingStyle: 'bat', skin: 'stripes', spikes: 4 },
  abyssdrake: { arch: 'drake', horns: 'moon', tailFin: 'fin', wingStyle: 'bat', skin: 'mottle', spikes: 6, bulk: 1.06 },
  shadowdragon: { arch: 'wyvern', horns: 'moon', tailFin: 'spade', wingStyle: 'bat', skin: 'rough', spikes: 7, bulk: 1.05 },
  moondragon: { arch: 'drake', horns: 'moon', tailFin: 'spade', wingStyle: 'crystal', skin: 'scales', spikes: 4 },
  cosmicdragon: { arch: 'wyvern', horns: 'crown', tailFin: 'crystal', wingStyle: 'crystal', skin: 'mottle', spikes: 6 },
  goldendragon: { arch: 'drake', horns: 'crown', tailFin: 'spade', wingStyle: 'feather', skin: 'armor', spikes: 6, bulk: 1.04 },
  solardragon: { arch: 'drake', horns: 'crown', tailFin: 'flame', wingStyle: 'crystal', skin: 'armor', spikes: 7, bulk: 1.04 },
};

/* ══════════════════════════════════════════════════════
   범용 드래곤 빌더
   ══════════════════════════════════════════════════════ */
function buildDragonRig(spId, stage = 1) {
  const sp = SPECIES[spId];
  const cfg = { arch: 'drake', horns: 'spike', tailFin: 'spade', wingStyle: 'bat', skin: 'scales', spikes: 5, bulk: 1, ...(CFG[spId] || {}) };
  const el = ELEMENTS[sp.el] || ELEMENTS.fire;
  const glowHex = el.hex;
  const stageMul = STAGE_MUL[stage] || STAGE_MUL[1];

  const outer = new THREE.Group();
  const g = new THREE.Group();
  outer.add(g);

  const S = (sp.height / 2.55) * stageMul.scale;
  g.scale.setScalar(S);

  const kind = cfg.skin;
  const base = hexLin(sp.color);
  const top = base;
  const belly = lighten(base, 0.6);
  const dark = darken(base, 0.4);
  const hornCol = mixRgb(dark, rgb(236, 226, 200), 0.45);
  const clawCol = mixRgb(dark, rgb(245, 238, 220), 0.5);

  const arch = cfg.arch;
  const bulk = cfg.bulk * (arch === 'whelp' ? 0.86 : 1);
  const isWyvern = arch === 'wyvern';
  const isWhelp = arch === 'whelp';
  const bodyY = isWhelp ? 1.28 : 1.48;

  const body = new THREE.Group();
  g.add(body);

  // ── 몸통 ──
  const bl = isWhelp ? 0.82 : 1.0;
  bodyMesh(body, [
    { z: -0.95 * bl, y: bodyY - 0.06, rx: 0.30 * bulk, ry: 0.32 * bulk, top, belly },
    { z: -0.55 * bl, y: bodyY - 0.03, rx: 0.46 * bulk, ry: 0.48 * bulk, top, belly },
    { z: -0.05 * bl, y: bodyY, rx: 0.52 * bulk, ry: 0.56 * bulk, top, belly },
    { z: 0.45 * bl, y: bodyY + 0.06, rx: 0.46 * bulk, ry: 0.5 * bulk, top, belly },
    { z: 0.85 * bl, y: bodyY + 0.16, rx: 0.34 * bulk, ry: 0.38 * bulk, top, belly },
    { z: 1.05 * bl, y: bodyY + 0.24, rx: 0.24 * bulk, ry: 0.28 * bulk, top, belly },
  ], kind, 12);

  // ── 가슴 속성 코어 (발광) ──
  const core = addMesh(body, unitSphereGeo(), glowMat(glowHex, 0.75 + stage * 0.18), 0, bodyY - 0.2, 0.62 * bl);
  core.scale.setScalar(0.13 * bulk);

  // ── 등 가시 (진화할수록 촘촘·화려) ──
  const spikeN = (cfg.spikes || 5) + (stage - 1) * 2;
  for (let i = 0; i < spikeN; i++) {
    const t = i / Math.max(1, spikeN - 1);
    const z = lerp(0.78 * bl, -0.88 * bl, t);
    const y = bodyY + 0.5 * bulk - Math.abs(t - 0.42) * 0.12 + (z > 0.3 ? (z - 0.3) * 0.3 : 0);
    const h = (0.34 - t * 0.16) * (1 + (stage - 1) * 0.18);
    const spike = addMesh(body, new THREE.ConeGeometry(0.07 * bulk, h, 5), stage >= 3 ? glowMat(glowHex, 1.1) : plainMat(0x3a2e28, { roughness: 0.5 }), 0, y, z);
    spike.rotation.x = -0.28;
  }

  // ── 꼬리 ──
  const tailLensBase = isWhelp ? [0.34, 0.32, 0.3, 0.26, 0.22] : [0.44, 0.42, 0.38, 0.34, 0.3, 0.26, 0.22];
  const tailJ = tailChain(body, {
    x: 0, y: bodyY - 0.06, z: -0.9 * bl, lens: tailLensBase,
    r0: 0.3 * bulk, r1: 0.05, kind, top, belly, radial: 8, flat: 1.02,
  });
  // 꼬리 끝 장식
  {
    const last = tailJ[tailJ.length - 1];
    const tailLen = tailLensBase[tailLensBase.length - 1];
    const fin = cfg.tailFin;
    if (fin === 'flame') {
      const f1 = addMesh(last, new THREE.ConeGeometry(0.2, 0.7, 6), glowMat(glowHex, 1.5), 0, 0.05, -tailLen - 0.22);
      f1.rotation.x = -Math.PI / 2 + 0.25;
      const f2 = addMesh(last, new THREE.ConeGeometry(0.12, 0.5, 5), glowMat(glowHex, 1.9), 0.08, 0.12, -tailLen - 0.12);
      f2.rotation.x = -Math.PI / 2 + 0.5;
    } else if (fin === 'spade') {
      const sp = addMesh(last, new THREE.ConeGeometry(0.32, 0.6, 4), plainMat(darken(base, 0.15), { roughness: 0.6, flat: true }), 0, 0.02, -tailLen - 0.18);
      sp.rotation.x = -Math.PI / 2; sp.scale.set(1, 1, 0.28);
    } else if (fin === 'spikes') {
      for (let k = 0; k < 3; k++) {
        const s = addMesh(last, new THREE.ConeGeometry(0.07, 0.42, 5), glowMat(glowHex, 1.2), 0, 0.08, -tailLen + 0.02 - k * 0.12);
        s.rotation.x = -Math.PI / 2 - 0.2 + k * 0.22;
      }
    } else if (fin === 'crystal') {
      const c = addMesh(last, crystalGeo(), glowMat(glowHex, 1.4), 0, 0.05, -tailLen - 0.2);
      c.scale.set(0.16, 0.42, 0.16); c.rotation.x = -0.5;
      const c2 = addMesh(last, crystalGeo(), glowMat(glowHex, 1.2), 0.1, 0.08, -tailLen - 0.06);
      c2.scale.set(0.1, 0.26, 0.1); c2.rotation.z = 0.5;
    } else if (fin === 'leaf') {
      const leaf = addMesh(last, wingShapeGeo([[0, -0.3], [0.22, -0.1, 0.34, 0.25], [0.2, 0.5, 0, 0.86], [-0.2, 0.5, -0.34, 0.25], [-0.22, -0.1, 0, -0.3]], 6), new THREE.MeshStandardMaterial({ color: 0x4fae52, roughness: 0.7, side: THREE.DoubleSide, emissive: glowHex, emissiveIntensity: 0.15 }), 0, 0.03, -tailLen - 0.05);
      leaf.rotation.x = 0.2;
    } else if (fin === 'fin') {
      const fm = addMesh(last, wingShapeGeo([[0, -0.28], [0.2, 0.05, 0.36, 0.5], [0.2, 0.7, 0, 0.82], [-0.2, 0.7, -0.36, 0.5], [-0.2, 0.05, 0, -0.28]], 6), new THREE.MeshStandardMaterial({ color: new THREE.Color(sp.color).getHex(), roughness: 0.55, side: THREE.DoubleSide, emissive: glowHex, emissiveIntensity: 0.2 }), 0, 0.05, -tailLen - 0.04);
      fm.rotation.x = 0.25;
    }
  }

  // ── 다리 ──
  const legs = [];
  const legCol = mixRgb(top, dark, 0.25);
  const mkLegs = (defs) => {
    for (const d of defs) {
      legs.push(buildLeg(body, {
        x: d.x, y: d.y, z: d.z, side: d.side,
        upperLen: d.uL, upperR: d.uR, lowerLen: d.lL, lowerR: d.lR,
        footLen: d.fL, footR: d.fR, footH: d.fH, toes: d.toes ?? 3,
        kind, color: legCol, colorLower: top, footColor: top, clawColor: clawCol,
      }));
    }
  };
  if (isWhelp) {
    mkLegs([
      { x: -0.3, y: 1.04, z: 0.42, side: -1, uL: 0.4, uR: 0.16, lL: 0.34, lR: 0.13, fL: 0.3, fR: 0.13, fH: 0.09 },
      { x: 0.3, y: 1.04, z: 0.42, side: 1, uL: 0.4, uR: 0.16, lL: 0.34, lR: 0.13, fL: 0.3, fR: 0.13, fH: 0.09 },
      { x: -0.34, y: 1.06, z: -0.5, side: -1, uL: 0.42, uR: 0.18, lL: 0.36, lR: 0.14, fL: 0.32, fR: 0.14, fH: 0.09 },
      { x: 0.34, y: 1.06, z: -0.5, side: 1, uL: 0.42, uR: 0.18, lL: 0.36, lR: 0.14, fL: 0.32, fR: 0.14, fH: 0.09 },
    ]);
  } else if (isWyvern) {
    mkLegs([
      { x: -0.42 * bulk, y: 1.3, z: -0.45, side: -1, uL: 0.62, uR: 0.22, lL: 0.55, lR: 0.15, fL: 0.42, fR: 0.17, fH: 0.11 },
      { x: 0.42 * bulk, y: 1.3, z: -0.45, side: 1, uL: 0.62, uR: 0.22, lL: 0.55, lR: 0.15, fL: 0.42, fR: 0.17, fH: 0.11 },
    ]);
  } else {
    mkLegs([
      { x: -0.36 * bulk, y: 1.24, z: 0.58, side: -1, uL: 0.55, uR: 0.19, lL: 0.5, lR: 0.14, fL: 0.38, fR: 0.15, fH: 0.1 },
      { x: 0.36 * bulk, y: 1.24, z: 0.58, side: 1, uL: 0.55, uR: 0.19, lL: 0.5, lR: 0.14, fL: 0.38, fR: 0.15, fH: 0.1 },
      { x: -0.4 * bulk, y: 1.28, z: -0.58, side: -1, uL: 0.6, uR: 0.21, lL: 0.52, lR: 0.15, fL: 0.4, fR: 0.16, fH: 0.1 },
      { x: 0.4 * bulk, y: 1.28, z: -0.58, side: 1, uL: 0.6, uR: 0.21, lL: 0.52, lR: 0.15, fL: 0.4, fR: 0.16, fH: 0.1 },
    ]);
  }

  // ── 목 & 머리 ──
  const neckTilt = isWhelp ? 0.42 : (isWyvern ? 0.62 : 0.52);
  const neckBase = new THREE.Group();
  neckBase.position.set(0, bodyY + 0.36 * bulk, 0.92 * bl);
  neckBase.rotation.x = -neckTilt;
  body.add(neckBase);
  const neckLen = isWhelp ? 0.36 : 0.58;
  bodyMesh(neckBase, [
    { z: -0.08, y: 0, rx: 0.24 * bulk, ry: 0.27 * bulk, top, belly },
    { z: neckLen * 0.55, y: 0.02, rx: 0.21 * bulk, ry: 0.23 * bulk, top, belly },
    { z: neckLen, y: 0.03, rx: 0.18 * bulk, ry: 0.2 * bulk, top, belly },
  ], kind, 10);

  const headScale = (isWhelp ? 1.22 : 1.0) * (stage >= 2 ? 1.04 : 1) * bulk;
  const head = new THREE.Group();
  head.position.set(0, 0.06, neckLen);
  head.rotation.x = neckTilt * 0.86;
  neckBase.add(head);
  const hs = headScale;
  const snout = spId === 'abyssdrake' || spId === 'shadowdragon' ? 1.08 : 1.0;
  bodyMesh(head, [
    { z: -0.2 * hs, y: 0, rx: 0.21 * hs, ry: 0.21 * hs, top, belly },
    { z: 0.02 * hs, y: 0.03 * hs, rx: 0.25 * hs, ry: 0.24 * hs, top, belly },
    { z: 0.34 * hs * snout, y: 0.0, rx: 0.19 * hs, ry: 0.17 * hs, top, belly },
    { z: 0.66 * hs * snout, y: -0.03 * hs, rx: 0.13 * hs, ry: 0.11 * hs, top, belly },
    { z: 0.86 * hs * snout, y: -0.05 * hs, rx: 0.07 * hs, ry: 0.06 * hs, top, belly },
  ], kind, 10);
  // 콧등 뿔/능선
  if (stage >= 2) {
    const nr = addMesh(head, new THREE.ConeGeometry(0.05 * hs, 0.24 * hs, 5), glowMat(glowHex, 1.0), 0, 0.17 * hs, 0.42 * hs * snout);
    nr.rotation.x = -0.5;
  }
  // 아래턱
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.1 * hs, 0.06 * hs);
  head.add(jaw);
  bodyMesh(jaw, [
    { z: 0, y: -0.02 * hs, rx: 0.19 * hs, ry: 0.085 * hs, top: belly, belly: belly },
    { z: 0.34 * hs * snout, y: -0.05 * hs, rx: 0.15 * hs, ry: 0.065 * hs, top: belly, belly: lighten(base, 0.75) },
    { z: 0.66 * hs * snout, y: -0.04 * hs, rx: 0.09 * hs, ry: 0.045 * hs, top: belly, belly: lighten(base, 0.75) },
  ], kind, 8);
  // 이빨
  const toothMat = plainMat(0xf4f0e2, { roughness: 0.35 });
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const z = (0.3 + t * 0.5) * hs * snout;
    const x = lerp(0.15, 0.065, t) * hs;
    const y = lerp(-0.06, -0.07, t) * hs;
    for (const s of [1, -1]) {
      const tu = addMesh(head, new THREE.ConeGeometry(0.024 * hs, 0.1 * hs, 4), toothMat, s * x, y, z);
      tu.rotation.x = Math.PI;
      const tl = addMesh(jaw, new THREE.ConeGeometry(0.02 * hs, 0.08 * hs, 4), toothMat, s * x * 0.9, -0.02 * hs, z - 0.06 * hs);
      tl.rotation.x = 0.15;
    }
  }
  // 눈 (속성 발광)
  addEyes(head, 0.2 * hs, 0.11 * hs, 0.14 * hs, 0.058 * hs, glowHex, 1.5 + (stage - 1) * 0.35);

  // ── 뿔 ──
  const hornMat = plainMat(new THREE.Color(hornCol[0], hornCol[1], hornCol[2]).getHex(), { roughness: 0.42 });
  const hornGlowMat = glowMat(glowHex, 1.3);
  const hornMatU = stage >= 3 ? hornGlowMat : hornMat;
  const hornScale = 1 + (stage - 1) * 0.22;
  const addHorn = (x, y, z, len, r, rx, rz, side, mat = hornMatU) => {
    const h = addMesh(head, new THREE.ConeGeometry(r * hs, len * hs * hornScale, 6), mat, x * hs, y * hs, z * hs);
    h.rotation.x = rx; h.rotation.z = rz * side;
    return h;
  };
  const ht = cfg.horns;
  if (ht === 'small') {
    addHorn(0.13, 0.18, -0.05, 0.2, 0.05, -0.7, 0.3, 1);
    addHorn(0.13, 0.18, -0.05, 0.2, 0.05, -0.7, 0.3, -1);
  } else if (ht === 'spike') {
    for (const s of [1, -1]) {
      addHorn(0.15, 0.2, -0.04, 0.56, 0.07, -0.85, 0.32, s);
      addHorn(0.14, 0.12, -0.14, 0.3, 0.05, -1.05, 0.5, s);
    }
  } else if (ht === 'ram') {
    for (const s of [1, -1]) {
      const a = addMesh(head, capsuleGeo(0.42 * hs, 0.075 * hs), hornMatU, s * 0.2 * hs, 0.26 * hs, -0.08 * hs);
      a.rotation.x = -0.7; a.rotation.z = s * 0.5;
      const b = addMesh(head, capsuleGeo(0.3 * hs, 0.055 * hs), hornMatU, s * 0.34 * hs, 0.36 * hs, 0.08 * hs);
      b.rotation.x = 0.5; b.rotation.z = s * 0.9;
    }
  } else if (ht === 'crown') {
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.36;
      addHorn(Math.sin(a) * 0.2, 0.16, -0.08, 0.46 - Math.abs(i) * 0.07, 0.06, -0.5, a * 1.2, 1);
    }
  } else if (ht === 'antlers') {
    for (const s of [1, -1]) {
      addHorn(0.14, 0.2, -0.04, 0.6, 0.055, -0.55, 0.42, s);
      addHorn(0.25, 0.36, -0.02, 0.32, 0.04, -0.2, 1.05, s);
      addHorn(0.2, 0.45, -0.2, 0.28, 0.035, -0.9, 0.55, s);
    }
  } else if (ht === 'fin') {
    const fin = addMesh(head, wingShapeGeo([[0, -0.2], [0.1, 0.05, 0.0, 0.42], [0.0, 0.45, -0.02, 0.78], [-0.1, 0.45, -0.2, 0.1]], 6), new THREE.MeshStandardMaterial({ color: new THREE.Color(sp.color).getHex(), roughness: 0.55, side: THREE.DoubleSide, emissive: glowHex, emissiveIntensity: 0.25 }), 0, 0.2 * hs, -0.04 * hs);
    fin.scale.setScalar(hs * 1.2);
  } else if (ht === 'moon') {
    for (const s of [1, -1]) {
      const a = addMesh(head, capsuleGeo(0.36 * hs, 0.06 * hs), hornMatU, s * 0.24 * hs, 0.26 * hs, -0.04 * hs);
      a.rotation.x = -0.5; a.rotation.z = s * 0.85;
      const b = addMesh(head, capsuleGeo(0.24 * hs, 0.045 * hs), hornMatU, s * 0.42 * hs, 0.44 * hs, 0.06 * hs);
      b.rotation.x = 0.35; b.rotation.z = -s * 0.35;
    }
  }

  // ── 날개 ──
  const wingScaleCfg = { whelp: 0.72, wyvern: 1.08, drake: 1.0 }[arch] || 1.0;
  const W = (isWhelp ? 2.0 : (isWyvern ? 3.25 : 2.9)) * wingScaleCfg * (1 + (stage - 1) * 0.12);
  const wingTex = skinTexture('wing');
  const wingColorHex = parseInt(sp.color.replace('#', ''), 16);
  const wingEmissive = { bat: 0.16, crystal: 0.42, storm: 0.36, feather: 0.22 }[cfg.wingStyle] || 0.16;
  const membraneMat = new THREE.MeshStandardMaterial({
    map: wingTex, bumpMap: wingTex, bumpScale: 0.3, color: wingColorHex, roughness: 0.72, metalness: 0.05,
    emissive: glowHex, emissiveIntensity: wingEmissive + (stage - 1) * 0.16, side: THREE.DoubleSide,
    transparent: cfg.wingStyle === 'crystal', opacity: cfg.wingStyle === 'crystal' ? 0.94 : 1,
  });
  const boneMat = colMat(kind, darken(top, 0.08));
  const wingRootY = bodyY + 0.5 * bulk;
  const wingRootZ = isWyvern ? 0.3 * bl : 0.32 * bl;
  const wingRootX = (isWyvern ? 0.34 : 0.32) * bulk;
  const clawHex = new THREE.Color(clawCol[0], clawCol[1], clawCol[2]).getHex();
  const clawMatW = plainMat(clawHex, { roughness: 0.4 });
  const featherMat = cfg.wingStyle === 'feather' ? colMat(kind, mixRgb(top, rgb(120, 200, 90), 0.35)) : null;
  const orientAlong = (m, dx, dy, dz) => {
    _dir.set(dx, dy, dz).normalize();
    m.quaternion.setFromUnitVectors(_up, _dir);
  };

  function buildWing(side) {
    const root = new THREE.Group();
    root.position.set(side * wingRootX, wingRootY, wingRootZ);
    root.scale.x = side; // 좌우 미러. 애니메이션 회전각은 side 부호로 대칭 반전한다
    body.add(root);

    // 날개 막 실루엣 (박쥐날개 — 앞 가장자리 활 + 뒤 가장자리 물결)
    // shape 좌표: x=바깥쪽, y=앞(-)/뒤(+) → rotateX(-90°) 후 3D z = -y (앞 +z, 뒤 -z)
    const pts = [
      [0, -0.26],
      [W * 0.22, -0.46, W * 0.42, -0.4],
      [W * 0.54, -0.44, W * 0.64, -0.36],
      [W * 0.82, -0.22, W * 1.0, 0.06],
      [W * 0.84, 0.34, W * 0.76, 0.74],
      [W * 0.66, 0.5, W * 0.52, 0.9],
      [W * 0.42, 0.62, W * 0.3, 0.84],
      [W * 0.2, 0.58, W * 0.06, 0.78],
      [W * 0.02, 0.62, 0, 0.5],
    ];
    const geo = wingShapeGeo(pts, 10);
    addMesh(root, geo, membraneMat);

    // 3D 좌표 (z: + 앞 / - 뒤). 막의 실제 곡선 꼭짓점과 정확히 맞춘다
    const sh = [0, 0.24];            // 어깨 (앞 가장자리 뿌리)
    const el = [W * 0.42, 0.4];      // 팔꿈치 = 앞 가장자리 첫 곡선 끝점
    const wr = [W * 0.64, 0.36];     // 손목 = 앞 가장자리 두 번째 곡선 끝점
    const tips = [                    // 손가락 끝 = 막 뒷가장자리 꼭짓점 (shape y → -z)
      [W * 1.0, -0.06],              // 날개 끝 (앞 가장자리 끝)
      [W * 0.76, -0.74],
      [W * 0.52, -0.9],
      [W * 0.3, -0.84],
    ];
    // 팔 뼈대: 어깨 → 팔꿈치 → 손목 (앞 가장자리 곡선을 따라)
    boneBetween(root, boneMat, sh[0], sh[1], el[0], el[1], 0.055, 0.035);
    boneBetween(root, boneMat, el[0], el[1], wr[0], wr[1], 0.045, 0.035);
    // 손가락 뼈 4개: 손목 → 실제 막의 손가락 끝 4곳
    for (const [tx, tz] of tips) boneBetween(root, boneMat, wr[0], wr[1], tx, tz, 0.026, 0.04);
    // 손목 발톱 (앞 바깥쪽 위를 향해 살짝 뻗침)
    const thumb = addMesh(root, new THREE.ConeGeometry(0.045, 0.28, 5), clawMatW, wr[0] + 0.06, 0.07, wr[1] + 0.11);
    orientAlong(thumb, 0.45, 0.22, 0.86);
    // 날개 끝 발톱 (실제 날개 끝에서 손목→끝 방향으로 이어짐)
    {
      const dx = tips[0][0] - wr[0], dz = tips[0][1] - wr[1];
      const dl = Math.hypot(dx, dz) || 1, ux = dx / dl, uz = dz / dl;
      const tc = addMesh(root, new THREE.ConeGeometry(0.05, 0.32, 5), stage >= 3 ? hornGlowMat : hornMatU, tips[0][0] + ux * 0.1, 0.06, tips[0][1] + uz * 0.1);
      orientAlong(tc, ux, 0.12, uz);
    }
    // 속성별 장식 — 실제 손가락 끝(tips[1..3])에 손목→끝 방향으로 붙인다
    const tipDir = (i) => {
      const dx = tips[i][0] - wr[0], dz = tips[i][1] - wr[1];
      const dl = Math.hypot(dx, dz) || 1;
      return [dx / dl, dz / dl];
    };
    if (cfg.wingStyle === 'crystal') {
      const hs = [0.32, 0.27, 0.22];
      for (let i = 1; i < 4; i++) {
        const [ux, uz] = tipDir(i), h = hs[i - 1], [tx, tz] = tips[i];
        const c = addMesh(root, crystalGeo(), glowMat(glowHex, 1.2 + (stage - 1) * 0.3), tx + ux * h * 0.5, 0.045, tz + uz * h * 0.5);
        c.scale.set(0.085, h, 0.085);
        orientAlong(c, ux, 0.14, uz);
        const c2 = addMesh(root, crystalGeo(), glowMat(glowHex, 1.0 + (stage - 1) * 0.3), tx + ux * 0.05 - uz * 0.1, 0.03, tz + uz * 0.05 + ux * 0.1);
        c2.scale.set(0.045, h * 0.5, 0.045);
        orientAlong(c2, ux - uz * 0.35, 0.1, uz + ux * 0.35);
      }
    } else if (cfg.wingStyle === 'feather') {
      const hs = [0.42, 0.4, 0.34];
      for (let i = 1; i < 4; i++) {
        const [ux, uz] = tipDir(i), h = hs[i - 1], [tx, tz] = tips[i];
        for (const [ang, sc] of [[-0.22, 1.0], [0.2, 0.82]]) {
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const fx = ux * ca - uz * sa, fz = ux * sa + uz * ca;
          const fh = h * sc;
          const f = addMesh(root, new THREE.ConeGeometry(0.11, fh, 4), featherMat, tx + fx * fh * 0.3, 0.03 + (sc < 1 ? 0.015 : 0), tz + fz * fh * 0.3);
          orientAlong(f, fx, 0.06, fz);
          f.scale.set(1, 1, 0.36); // 납작한 깃털 (수직 두께만 얇게)
        }
      }
    } else if (cfg.wingStyle === 'storm') {
      const hs = [0.38, 0.34, 0.28];
      for (let i = 1; i < 4; i++) {
        const [ux, uz] = tipDir(i), h = hs[i - 1], [tx, tz] = tips[i];
        const s = addMesh(root, new THREE.ConeGeometry(0.05, h, 4), glowMat(glowHex, 1.6), tx + ux * h * 0.3, 0.05, tz + uz * h * 0.3);
        orientAlong(s, ux, 0.16, uz);
        s.scale.set(1, 1, 0.6);
      }
    }
    return { root, side };
  }
  const wL = buildWing(-1), wR = buildWing(1);

  // ── 진화 오라 & 궤도 수정 (2단계 이상) ──
  let aura = null, orbit = null;
  if (stage >= 2) {
    aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(el.rgb.join(',')), transparent: true, opacity: stage >= 3 ? 0.26 : 0.18, depthWrite: false, blending: THREE.AdditiveBlending }));
    aura.scale.setScalar(4.6 * S * (stage >= 3 ? 1.2 : 1));
    aura.position.set(0, bodyY * S + 0.2 * S, 0);
    outer.add(aura);
  }
  if (stage >= 3) {
    orbit = new THREE.Group();
    const om = new THREE.MeshBasicMaterial({ color: glowHex, toneMapped: false });
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(crystalGeo(), om);
      const a = (i / 3) * TAU;
      c.position.set(Math.cos(a) * 1.15 * S, bodyY * S + 0.55 * S, Math.sin(a) * 1.15 * S);
      c.scale.set(0.12 * S, 0.24 * S, 0.12 * S);
      orbit.add(c);
    }
    outer.add(orbit);
  }

  const bodyBaseY = body.position.y;
  const seatY = (bodyY + 0.52 * bulk) * S + 0.04;
  const seatZ = -0.05 * S;
  const rig = makeRig(outer, {
    speciesId: spId, radius: sp.radius, height: sp.height * stageMul.scale, stage,
    seat: { x: 0, y: seatY, z: seatZ },
    aura, orbit, kind: spId, S,
    tailLen: tailJ.length, wingCount: 2,
  });

  rig.update = (time, dt, gait, state = {}) => {
    stepAct(rig, dt);
    const flying = !!state.flying;
    const exhausted = !!state.exhausted;
    const ph = rig.phase;
    rig.phase += dt * (2.2 + gait * 8.5);
    const s = Math.sin(ph);
    const t = time;

    // 다리
    for (let i = 0; i < legs.length; i++) {
      const L = legs[i];
      const off = (i % 2 === 0 ? 0 : Math.PI) + (i >= 2 ? Math.PI * 0.5 : 0);
      if (flying) {
        L.hip.rotation.x = lerp(L.hip.rotation.x, i >= 2 || legs.length <= 2 ? 0.95 : 0.7, 1 - Math.exp(-8 * dt));
        L.knee.rotation.x = lerp(L.knee.rotation.x, -1.15, 1 - Math.exp(-8 * dt));
      } else {
        L.hip.rotation.x = Math.sin(ph + off) * 0.5 * gait;
        L.knee.rotation.x = 0.18 + Math.max(0, Math.cos(ph + off)) * 0.55 * gait;
      }
    }

    // 날개: 지상 반접힘 ↔ 비행 퍼덕임 ↔ 포효/브레스 활짝 (좌우는 side 부호로 대칭 회전)
    const acting = rig.act.name;
    let foldY = 0.92, foldZ = -0.12;
    if (flying) {
      const beat = t * 6.6;
      foldY = 0.14 + Math.sin(beat + 0.5) * 0.05;
      foldZ = Math.sin(beat) * 0.56 + 0.14;
    } else if (acting === 'roar' || acting === 'breath' || state.spread) {
      const e = acting ? bump(actP(rig)) : 1;
      foldY = lerp(0.92, 0.3, e); foldZ = lerp(-0.12, 0.42, e);
    } else if (gait > 0.05) {
      foldZ += Math.sin(ph * 2) * 0.035 * gait;
    }
    const k = 1 - Math.exp(-11 * dt);
    for (const w of [wL, wR]) {
      const sgn = w.side;
      w.root.rotation.y = lerp(w.root.rotation.y, sgn * foldY, k);
      w.root.rotation.z = lerp(w.root.rotation.z, sgn * foldZ, k);
    }

    // 몸통·꼬리·목·머리
    let neckRX = -neckTilt + Math.sin(t * 1.2) * 0.04;
    let headRX = neckTilt * 0.86 + Math.sin(t * 0.9) * 0.03;
    let jawOpen = 0.04 + Math.max(0, Math.sin(t * 0.8)) * 0.05;
    const roll = Math.sin(t * 0.7) * 0.035;
    if (flying) {
      neckRX = -neckTilt * 0.72; headRX = neckTilt * 0.62; jawOpen = 0.08;
      body.position.y = bodyBaseY + Math.sin(t * 3.0) * 0.07;
      body.rotation.x = (state.pitch ?? 0) + Math.sin(t * 7.0 + 1) * 0.025;
      body.rotation.z = roll;
      g.rotation.z = 0;
    } else {
      body.position.y = bodyBaseY + Math.abs(Math.sin(ph)) * 0.045 * gait + Math.sin(t * 1.8) * 0.014;
      body.rotation.x = (state.pitch ?? 0) + Math.sin(ph * 2) * 0.025 * gait;
      body.rotation.z = roll * 0.5;
    }
    tailJ.forEach((j, i) => {
      j.rotation.y = Math.sin(t * (flying ? 2.4 : 1.7) - i * 0.55) * (flying ? 0.12 : 0.08);
      j.rotation.x = Math.sin(t * 1.1 - i * 0.4) * 0.03;
    });
    if (acting === 'roar' || acting === 'attack') {
      const e = bump(actP(rig));
      neckRX = -neckTilt - 0.22 * e; headRX = neckTilt * 0.86 - 0.2 * e; jawOpen = 0.05 + 0.62 * e;
    } else if (acting === 'breath') {
      const e = Math.sin(Math.PI * clamp(actP(rig) * 1.05, 0, 1));
      neckRX = -neckTilt + 0.1 * e; headRX = neckTilt * 0.86 + 0.16 * e; jawOpen = 0.06 + 0.78 * e;
    } else if (acting === 'eat') {
      const e = clamp(rig.act.t * 3, 0, 1);
      neckRX = -neckTilt + 0.95 * e; headRX = neckTilt * 0.86 + 0.35 * e; jawOpen = 0.05 + Math.abs(Math.sin(t * 13)) * 0.32 * e;
    }
    neckBase.rotation.x = neckRX;
    head.rotation.x = headRX;
    jaw.rotation.x = jawOpen;

    if (exhausted) {
      body.position.y = bodyBaseY - 0.42;
      neckBase.rotation.x = 0.32; head.rotation.x = 0.3; jaw.rotation.x = 0.22;
      for (const w of [wL, wR]) { w.root.rotation.y = w.side * 1.25; w.root.rotation.z = w.side * -0.5; }
    }
    if (aura) aura.material.opacity = (stage >= 3 ? 0.24 : 0.16) + Math.sin(t * 2.6) * 0.045;
    if (orbit) orbit.rotation.y = t * 1.15;
  };
  return rig;
}

const BUILD_CACHE_HINT = {};
export function buildDragon(id, opts = {}) {
  if (!SPECIES[id]) throw new Error('unknown dragon: ' + id);
  const stage = clamp(Math.round(opts.stage || 1), 1, 3);
  const rig = buildDragonRig(id, stage);
  rig.group.rotation.order = 'YXZ';
  try { mergeRig(rig.group); } catch (err) { console.warn('merge skip', id, err); }
  return rig;
}

/* ── 같은 부모·같은 머티리얼의 정적 메시 병합 (드로우 콜 절감) ── */
function mergeChildren(group) {
  const buckets = new Map();
  for (const ch of group.children) {
    if (!ch.isMesh || ch.isSkinnedMesh || ch.isSprite) continue;
    const g = ch.geometry;
    if (!g || !g.attributes || !g.attributes.position) continue;
    if (ch.rotation && (Math.abs(ch.rotation.x) > 0 || Math.abs(ch.rotation.y) > 0 || Math.abs(ch.rotation.z) > 0) && ch.userData.noMerge) continue;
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

export const DRAGON_IDS = Object.keys(SPECIES);

// DRAGON TAMER — 드래곤 기수 플레이어 모델 (걷기·공격·탑승 자세)
import THREE from './three.js?v=20261218a';

// iOS Safari는 viewport user-scalable=no를 무시하므로 터치 이벤트 레벨에서 더블탭·핀치 확대를 완전 차단한다.
// (index.html 인라인 가드 + style.css touch-action + 본 가드의 3중 방어)
export function installZoomGuards() {
  const guard = window.__zoomGuard = window.__zoomGuard || { touchEnd: 0, doubleTapBlocked: 0, multiTouchBlocked: 0, gestureBlocked: 0 };
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    guard.touchEnd++;
    const now = Date.now();
    const t = e.target;
    // 버튼·입력 컨트롤은 click 합성 이벤트가 먹통되지 않도록 통과 (컨트롤은 CSS touch-action: manipulation/none으로 이미 줌 차단)
    const isControl = !!(t && t.closest && t.closest('button, a, input, textarea, select'));
    if (now - lastTouchEnd <= 350) {
      guard.lastGapMs = now - lastTouchEnd;
      if (!isControl) { e.preventDefault(); guard.doubleTapBlocked++; }
    }
    lastTouchEnd = now;
  }, { passive: false });
  const blockMulti = (e) => {
    if (e.touches && e.touches.length > 1) { e.preventDefault(); guard.multiTouchBlocked++; }
  };
  document.addEventListener('touchstart', blockMulti, { passive: false });
  document.addEventListener('touchmove', blockMulti, { passive: false });
  for (const n of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(n, (e) => { e.preventDefault(); guard.gestureBlocked++; }, { passive: false });
  }
}

function mesh(parent, geo, color, x = 0, y = 0, z = 0, opts = {}) {
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: opts.roughness ?? 0.8, metalness: 0, flatShading: !!opts.flat }));
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

// 핫바에서 고른 아이템이 오른손에 실제로 들려 보이는 3D 소품 (손바닥 기준 원점 = 손 위치)
function buildHeldItem(kind) {
  const g = new THREE.Group();
  g.name = 'held-' + kind;
  g.userData.heldKind = kind;
  const part = (geo, color, x = 0, y = 0, z = 0, o = {}) => {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color, roughness: o.roughness ?? 0.72, metalness: o.metalness ?? 0,
      flatShading: !!o.flat, emissive: o.emissive ?? 0x000000, emissiveIntensity: o.ei ?? 0,
    }));
    m.position.set(x, y, z);
    if (o.rot) m.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
    if (o.scale) m.scale.set(o.scale[0], o.scale[1], o.scale[2]);
    g.add(m);
    return m;
  };

  if (kind === 'stone') {
    part(new THREE.DodecahedronGeometry(0.16, 0), 0x8d9296, 0, 0.07, 0.08, { flat: true, roughness: 0.92, rot: [0.35, 0.25, 0.3] });
    part(new THREE.DodecahedronGeometry(0.08, 0), 0x6e7479, 0.1, 0.14, 0.11, { flat: true, roughness: 0.95, rot: [0.7, 0.2, 0.4] });
    part(new THREE.DodecahedronGeometry(0.055, 0), 0xb9bbb8, -0.1, 0.02, 0.12, { flat: true, roughness: 0.85, rot: [0.2, 0.5, 0.1] });
  } else if (kind === 'wood') {
    const log = part(new THREE.CylinderGeometry(0.078, 0.088, 0.36, 8), 0x8a5a32, 0, 0.1, 0.02, { roughness: 0.92, rot: [1.05, 0.2, 0.15] });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xd9b581, roughness: 0.82 });
    for (const s of [1, -1]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.067, 0.067, 0.012, 8), capMat);
      cap.position.y = s * 0.181;
      log.add(cap);
    }
    part(new THREE.BoxGeometry(0.034, 0.3, 0.034), 0x5d3a1f, 0.045, 0.1, 0.02, { roughness: 0.96, rot: [1.05, 0.2, 0.15] });
  } else if (kind === 'meat') {
    part(new THREE.SphereGeometry(0.15, 10, 8), 0xb8483d, 0, 0.08, 0.08, { roughness: 0.55, scale: [1.15, 0.9, 1.0] });
    part(new THREE.SphereGeometry(0.075, 8, 6), 0xd96b5e, 0.06, 0.14, 0.11, { roughness: 0.5 });
    part(new THREE.CylinderGeometry(0.038, 0.032, 0.36, 7), 0xf1e7d3, -0.05, 0.16, 0.11, { roughness: 0.5, rot: [0.45, 0, 1.05] });
    part(new THREE.SphereGeometry(0.06, 7, 5), 0xf6eddc, -0.2, 0.28, 0.14, { roughness: 0.5 });
    part(new THREE.SphereGeometry(0.06, 7, 5), 0xf6eddc, -0.14, 0.19, 0.12, { roughness: 0.5 });
  } else if (kind === 'fish') {
    part(new THREE.SphereGeometry(0.135, 10, 8), 0x5ca7d4, 0.06, 0.08, 0.09, { roughness: 0.35, metalness: 0.15, scale: [1.55, 0.72, 0.55] });
    part(new THREE.SphereGeometry(0.1, 8, 6), 0xcfe3e8, 0.04, 0.055, 0.105, { roughness: 0.4, scale: [1.45, 0.46, 0.47] });
    part(new THREE.ConeGeometry(0.095, 0.16, 4), 0x3a86b5, -0.18, 0.08, 0.09, { roughness: 0.45, rot: [0, 0, Math.PI / 2], scale: [1, 1, 0.45] });
    part(new THREE.ConeGeometry(0.06, 0.13, 4), 0x3a7ea8, 0.03, 0.18, 0.09, { roughness: 0.45, rot: [0, 0, 0.25], scale: [1, 1, 0.45] });
    part(new THREE.ConeGeometry(0.045, 0.11, 4), 0x3a86b5, 0.07, 0.02, 0.15, { roughness: 0.45, rot: [1.1, 0, 0.4], scale: [1, 1, 0.4] });
    for (const z of [0.155, 0.03]) part(new THREE.SphereGeometry(0.018, 6, 5), 0x10202a, 0.17, 0.095, z);
  } else if (kind === 'plant') {
    part(new THREE.CylinderGeometry(0.028, 0.036, 0.16, 6), 0x5d7a36, 0, 0.02, 0.06, { roughness: 0.85, rot: [0.2, 0, 0.05] });
    const leafCols = [0x4e9f3d, 0x71c34f, 0x95dd63, 0x3f8836];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const leaf = part(new THREE.SphereGeometry(0.095, 7, 5), leafCols[i % leafCols.length], Math.cos(a) * 0.08, 0.14 + (i % 2) * 0.035, 0.07 + Math.sin(a) * 0.07, { roughness: 0.7, scale: [0.8, 1.35, 0.42] });
      leaf.rotation.set(Math.sin(a) * 0.55, a, -Math.cos(a) * 0.65);
    }
    part(new THREE.SphereGeometry(0.105, 8, 6), 0x86cf5b, 0, 0.12, 0.08, { roughness: 0.72, scale: [0.95, 1.05, 0.8] });
    part(new THREE.SphereGeometry(0.06, 7, 5), 0xc5e98a, 0, 0.17, 0.11, { roughness: 0.6, scale: [0.9, 1.0, 0.8] });
  } else if (kind === 'ember') {
    // 불꽃열매 — 주홍빛 열매에 작은 불꽃이 피어오름
    part(new THREE.SphereGeometry(0.15, 10, 8), 0xe8412a, 0, 0.11, 0.08, { roughness: 0.5, emissive: 0xff5a1a, ei: 0.55, scale: [1.0, 1.1, 1.0] });
    part(new THREE.SphereGeometry(0.085, 8, 6), 0xffa23a, 0.02, 0.2, 0.1, { roughness: 0.45, emissive: 0xff8a1a, ei: 0.9, scale: [0.9, 1.25, 0.9] });
    part(new THREE.CylinderGeometry(0.02, 0.028, 0.1, 5), 0x6a3a1e, 0, 0.27, 0.06, { roughness: 0.85, rot: [0.2, 0, 0.1] });
    const lf = part(new THREE.SphereGeometry(0.075, 7, 5), 0x4e9f3d, 0.09, 0.27, 0.07, { roughness: 0.7, scale: [0.9, 0.3, 0.55] });
    lf.rotation.z = -0.4;
    part(new THREE.ConeGeometry(0.05, 0.16, 5), 0xffd05a, -0.03, 0.33, 0.07, { roughness: 0.4, emissive: 0xffb03a, ei: 1.3 });
  } else if (kind === 'gold') {
    // 황금사과 — 반짝이는 금빛 사과
    part(new THREE.SphereGeometry(0.155, 12, 10), 0xffcf3a, 0, 0.12, 0.08, { roughness: 0.22, metalness: 0.55, emissive: 0xffb020, ei: 0.35, scale: [1.05, 0.98, 1.05] });
    part(new THREE.SphereGeometry(0.05, 7, 5), 0xfff2b0, 0.06, 0.19, 0.15, { roughness: 0.15, metalness: 0.4, emissive: 0xffe27a, ei: 0.7 });
    part(new THREE.CylinderGeometry(0.016, 0.022, 0.12, 5), 0x6a4a20, 0, 0.28, 0.08, { roughness: 0.8, rot: [0.15, 0, 0.15] });
    const lf = part(new THREE.SphereGeometry(0.08, 7, 5), 0x5ab244, 0.075, 0.3, 0.08, { roughness: 0.65, scale: [1.0, 0.3, 0.55] });
    lf.rotation.z = -0.5;
  } else if (kind === 'capsule') {
    // 드래곤 캡슐(볼) — 위쪽 붉은 반구 + 아래쪽 흰 반구 + 가운데 띠와 발광 버튼
    const r = 0.115;
    const topH = part(new THREE.SphereGeometry(r, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0xd8322a, 0, 0.13, 0.09, { roughness: 0.32, metalness: 0.15, emissive: 0x8a140e, ei: 0.25 });
    const botH = part(new THREE.SphereGeometry(r, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0xf4f1ea, 0, 0.13, 0.09, { roughness: 0.35 });
    const band = part(new THREE.CylinderGeometry(r * 1.02, r * 1.02, 0.032, 14), 0x1c1c22, 0, 0.13, 0.09, { roughness: 0.4 });
    const btn = part(new THREE.SphereGeometry(0.045, 10, 8), 0xffe27a, 0, 0.13, 0.195, { roughness: 0.25, emissive: 0xffc03a, ei: 1.4 });
    const rim = part(new THREE.TorusGeometry(0.046, 0.012, 5, 12), 0x2a2a30, 0, 0.13, 0.2, { roughness: 0.4 });
    for (const [m, k] of [[topH, 0], [botH, 1], [band, 2], [btn, 3], [rim, 4]]) { m.userData.part = k; }
  } else if (kind === 'saddle') {
    const leather = 0x8b5128, dark = 0x5b3319, light = 0xb57a40;
    part(new THREE.SphereGeometry(0.16, 10, 8), leather, 0, 0.09, 0.08, { roughness: 0.78, scale: [1.5, 0.42, 0.9] });
    part(new THREE.SphereGeometry(0.075, 8, 6), leather, -0.18, 0.16, 0.08, { roughness: 0.75, scale: [1, 1.2, 0.85] });
    part(new THREE.SphereGeometry(0.085, 8, 6), dark, 0.18, 0.17, 0.08, { roughness: 0.8, scale: [0.9, 1.15, 0.85] });
    part(new THREE.BoxGeometry(0.22, 0.17, 0.045), dark, 0, -0.01, 0.17, { roughness: 0.84, rot: [0.1, 0, 0] });
    part(new THREE.BoxGeometry(0.22, 0.17, 0.045), dark, 0, -0.01, -0.01, { roughness: 0.84, rot: [-0.1, 0, 0] });
    part(new THREE.BoxGeometry(0.3, 0.035, 0.09), light, 0, 0.17, 0.08, { roughness: 0.7 });
    for (const z of [0.2, -0.04]) {
      const st = part(new THREE.TorusGeometry(0.046, 0.013, 5, 10), 0xc9a15c, 0.08, -0.1, z, { roughness: 0.45, metalness: 0.35, rot: [Math.PI / 2, 0, 0] });
      st.scale.set(1, 0.8, 1);
    }
  } else if (kind === 'axe') {
    part(new THREE.CylinderGeometry(0.032, 0.038, 0.54, 8), 0x8a5a32, 0, 0.13, 0.03, { roughness: 0.86, rot: [0.18, 0, 0.1] });
    part(new THREE.BoxGeometry(0.11, 0.13, 0.07), 0x7d8388, 0.055, 0.4, 0.06, { flat: true, roughness: 0.82, rot: [0, 0, -0.12] });
    part(new THREE.ConeGeometry(0.105, 0.17, 4), 0x9ca2a5, 0.17, 0.4, 0.06, { flat: true, roughness: 0.72, rot: [0.2, 0, -Math.PI / 2], scale: [1, 1, 0.4] });
    part(new THREE.CylinderGeometry(0.045, 0.045, 0.065, 7), 0xc9a66b, 0, 0.34, 0.04, { roughness: 0.85, rot: [0.18, 0, 0.1] });
    // 손에서 바깥쪽 위로 비스듬히 들려 자루와 돌날이 실루엣으로 또렷하게 보이게
    g.rotation.set(0.06, 0.12, -0.88);
  }
  return g;
}

export function buildExplorer() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const SKIN = 0xe0b088, SHIRT = 0x5a4a86, SHORTS = 0x6a5a3e, BOOT = 0x4a3424, HAT = 0xcdb47c, PACK = 0x8a5a32;

  // 다리
  function leg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.11, 0.88, 0);
    body.add(hip);
    mesh(hip, new THREE.CapsuleGeometry(0.085, 0.26, 3, 8), SHORTS, 0, -0.19, 0);
    const knee = new THREE.Group();
    knee.position.y = -0.42;
    hip.add(knee);
    mesh(knee, new THREE.CapsuleGeometry(0.062, 0.26, 3, 8), SKIN, 0, -0.2, 0);
    const foot = mesh(knee, new THREE.CapsuleGeometry(0.07, 0.16, 3, 8), BOOT, 0, -0.43, 0.05);
    foot.rotation.x = Math.PI / 2;
    foot.scale.set(1.05, 1, 0.9);
    return { hip, knee };
  }
  const legL = leg(-1), legR = leg(1);

  // 몸통 & 배낭
  const torso = new THREE.Group();
  body.add(torso);
  const chest = mesh(torso, new THREE.CapsuleGeometry(0.19, 0.32, 4, 10), SHIRT, 0, 1.2, 0);
  chest.scale.set(1.18, 1, 0.78);
  mesh(torso, new THREE.CylinderGeometry(0.2, 0.2, 0.08, 10), BOOT, 0, 0.95, 0).scale.set(1.1, 1, 0.8);
  const pack = mesh(torso, new THREE.BoxGeometry(0.34, 0.4, 0.2), PACK, 0, 1.24, -0.2);
  mesh(torso, new THREE.CylinderGeometry(0.07, 0.07, 0.42, 8), 0x6a4626, 0, 1.05, -0.31);
  mesh(torso, new THREE.BoxGeometry(0.05, 0.42, 0.04), 0x5a3a1e, -0.13, 1.3, 0.14).rotation.z = 0.08;
  mesh(torso, new THREE.BoxGeometry(0.05, 0.42, 0.04), 0x5a3a1e, 0.13, 1.3, 0.14).rotation.z = -0.08;

  // 팔
  function arm(side) {
    const sh = new THREE.Group();
    sh.position.set(side * 0.26, 1.4, 0);
    torso.add(sh);
    mesh(sh, new THREE.CapsuleGeometry(0.062, 0.24, 3, 8), SHIRT, 0, -0.15, 0);
    const el = new THREE.Group();
    el.position.y = -0.32;
    sh.add(el);
    mesh(el, new THREE.CapsuleGeometry(0.05, 0.22, 3, 8), SKIN, 0, -0.15, 0);
    const hand = mesh(el, new THREE.SphereGeometry(0.062, 8, 6), SKIN, 0, -0.31, 0);
    return { sh, el, hand };
  }
  const armL = arm(-1), armR = arm(1);

  // 머리 & 사파리 모자
  const headG = new THREE.Group();
  headG.position.set(0, 1.66, 0);
  torso.add(headG);
  mesh(headG, new THREE.SphereGeometry(0.155, 12, 10), SKIN, 0, 0, 0);
  mesh(headG, new THREE.SphereGeometry(0.155, 12, 10), 0x3a2a1e, 0, 0.03, -0.03).scale.set(1.02, 1.0, 0.98); // 머리카락 뒤
  for (const s of [1, -1]) mesh(headG, new THREE.SphereGeometry(0.02, 6, 5), 0x1a1410, s * 0.06, 0.01, 0.145);
  const brim = mesh(headG, new THREE.CylinderGeometry(0.27, 0.29, 0.028, 14), HAT, 0, 0.105, 0.02);
  mesh(headG, new THREE.CylinderGeometry(0.13, 0.16, 0.15, 12), HAT, 0, 0.19, 0);
  mesh(headG, new THREE.CylinderGeometry(0.162, 0.162, 0.035, 12), 0x6a4f30, 0, 0.13, 0);

  // (20261218c) 기본 창 제거 — 핫바에서 아무것도 고르지 않으면 오른손에 어떤 소품도 들지 않는 완전 빈손.
  // 손에 드는 것은 핫바에서 고른 아이템(heldGroup)뿐이다.

  // 핫바에서 고른 아이템을 드는 오른손 그룹 (오른팔 팔뚝 그룹의 자식 → 걷기·달리기·휘두르기와 함께 흔들림)
  const heldGroup = new THREE.Group();
  heldGroup.name = 'heldGroup';
  heldGroup.position.set(0.03, -0.32, 0.1);
  heldGroup.rotation.set(0.08, 0.12, -0.06);
  heldGroup.scale.setScalar(1.4);
  heldGroup.visible = false;
  armR.el.add(heldGroup);
  const heldMeshes = {};
  for (const k of ['meat', 'fish', 'ember', 'gold', 'capsule', 'wood', 'stone', 'saddle', 'axe']) {
    const item = buildHeldItem(k);
    item.visible = false;
    heldGroup.add(item);
    heldMeshes[k] = item;
  }

  const rig = {
    group, body, torso, headG, legL, legR, armL, armR, heldGroup, heldMeshes,
    riding: false, swingT: 0, phase: 0, heldKind: null,
    swing() { this.swingT = 0.34; },
    // 손에 보이는 소품 목록(핫바에서 고른 아이템만). 기본 창 같은 상시 소품은 없다.
    visibleHeldItems() {
      const list = [];
      for (const name in heldMeshes) if (heldGroup.visible && heldMeshes[name].visible) list.push(name);
      return list;
    },
    // 완전 빈손 여부: 어떤 소품도 보이지 않아야 true
    handEmpty() {
      if (heldGroup.visible) return false;
      for (const name in heldMeshes) if (heldMeshes[name].visible) return false;
      return true;
    },
    setHeldItem(kind) {
      const k = kind && heldMeshes[kind] ? kind : null;
      this.heldKind = k;
      for (const name in heldMeshes) heldMeshes[name].visible = (name === k);
      heldGroup.visible = !!k;
    },
    setRiding(on) {
      this.riding = !!on;
      if (!on) {
        legL.hip.rotation.set(0, 0, 0); legR.hip.rotation.set(0, 0, 0);
        legL.knee.rotation.x = 0; legR.knee.rotation.x = 0;
        armL.sh.rotation.set(0, 0, 0); armR.sh.rotation.set(0, 0, 0);
        armL.el.rotation.x = 0; armR.el.rotation.x = 0;
        body.position.y = 0; torso.rotation.x = 0; body.rotation.y = 0;
      } else {
        legL.hip.rotation.x = -1.15; legR.hip.rotation.x = -1.15;
        legL.hip.rotation.z = -0.32; legR.hip.rotation.z = 0.32;
        legL.knee.rotation.x = 1.3; legR.knee.rotation.x = 1.3;
        armL.sh.rotation.x = -0.95; armR.sh.rotation.x = -0.95;
        armL.sh.rotation.z = -0.15; armR.sh.rotation.z = 0.15;
        armL.el.rotation.x = -0.5; armR.el.rotation.x = -0.5;
        torso.rotation.x = 0.06;
      }
    },
    update(dt, gait, time) {
      if (this.swingT > 0) this.swingT = Math.max(0, this.swingT - dt);
      if (this.riding) {
        body.position.y = Math.sin(time * 2.4) * 0.012;
        if (this.swingT > 0) {
          const p = 1 - this.swingT / 0.34;
          armR.sh.rotation.x = -0.95 - 1.5 * Math.sin(Math.PI * Math.min(1, p * 1.15));
          armR.el.rotation.x = -0.5 - 0.5 * Math.sin(Math.PI * p);
        } else {
          armR.sh.rotation.x = -0.95; armR.el.rotation.x = -0.5;
        }
        return;
      }
      this.phase += dt * (2 + gait * 11);
      const s = Math.sin(this.phase);
      const amp = gait;
      legL.hip.rotation.x = s * 0.72 * amp;
      legR.hip.rotation.x = -s * 0.72 * amp;
      legL.knee.rotation.x = Math.max(0, -Math.cos(this.phase)) * 0.85 * amp;
      legR.knee.rotation.x = Math.max(0, Math.cos(this.phase)) * 0.85 * amp;
      armL.sh.rotation.x = -s * 0.55 * amp;
      armL.sh.rotation.z = -0.08;
      armL.el.rotation.x = -0.35 - Math.max(0, s) * 0.4 * amp;
      body.position.y = Math.abs(Math.sin(this.phase)) * 0.045 * amp + Math.sin(time * 2) * 0.01 * (1 - amp);
      torso.rotation.x = 0.06 * amp;
      torso.rotation.z = s * 0.03 * amp;
      if (this.swingT > 0) {
        const p = 1 - this.swingT / 0.34;
        const e = Math.sin(Math.PI * Math.min(1, p * 1.1));
        armR.sh.rotation.x = -0.35 - 2.05 * e;
        armR.sh.rotation.z = 0.1;
        armR.el.rotation.x = -0.3 - 0.35 * e;
        torso.rotation.y = -0.3 * e;
      } else if (this.heldKind) {
        // 아이템을 들었을 때는 오른팔을 앞·바깥으로 들어 손에 든 물건이 잘 보이게 (걸음마다 살짝 흔들림)
        armR.sh.rotation.x = -0.34 + s * 0.12 * amp;
        armR.sh.rotation.z = 0.24;
        armR.el.rotation.x = -1.08;
        torso.rotation.y = 0;
      } else {
        // 빈손: 왼팔과 대칭으로 자연스럽게 내려 흔들리게 (들고 있지 않을 때는 손에 아무것도 없음)
        armR.sh.rotation.x = s * 0.55 * amp;
        armR.sh.rotation.z = 0.08;
        armR.el.rotation.x = -0.35 - Math.max(0, -s) * 0.4 * amp;
        torso.rotation.y = 0;
      }
    },
  };
  return rig;
}

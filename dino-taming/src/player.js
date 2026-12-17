// DINO TAMER — 탐험가 플레이어 모델 (걷기·공격·탑승 자세)
import THREE from './three.js?v=20261217a';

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

export function buildExplorer() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const SKIN = 0xe0b088, SHIRT = 0x5f7d4a, SHORTS = 0x8a7a4e, BOOT = 0x4a3424, HAT = 0xcdb47c, PACK = 0x8a5a32;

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

  // 창 (오른손)
  const spear = new THREE.Group();
  const shaft = mesh(spear, new THREE.CylinderGeometry(0.022, 0.026, 1.5, 6), 0x8a6a42, 0, 0, 0.25);
  shaft.rotation.x = Math.PI / 2;
  const tip = mesh(spear, new THREE.ConeGeometry(0.055, 0.24, 6), 0xe6d8b8, 0, 0, 1.12);
  tip.rotation.x = Math.PI / 2;
  const bind = mesh(spear, new THREE.CylinderGeometry(0.032, 0.032, 0.1, 6), 0x4a3424, 0, 0, 0.94);
  bind.rotation.x = Math.PI / 2;
  armR.el.add(spear);
  spear.position.set(0, -0.34, 0.04);
  spear.rotation.x = 0.5;

  const rig = {
    group, body, torso, headG, legL, legR, armL, armR, spear,
    riding: false, swingT: 0, phase: 0,
    swing() { this.swingT = 0.34; },
    setRiding(on) {
      this.riding = !!on;
      spear.visible = !on;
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
        if (p > 0.4 && p < 0.7) spear.rotation.x = 0.5 - 0.45 * e;
        else spear.rotation.x = 0.5;
      } else {
        armR.sh.rotation.x = 0.28 + s * 0.28 * amp;
        armR.sh.rotation.z = 0.08;
        armR.el.rotation.x = -0.85;
        torso.rotation.y = 0;
        spear.rotation.x = 0.5;
      }
    },
  };
  return rig;
}

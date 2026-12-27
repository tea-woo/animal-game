// DINO TAMER — 탐험가 플레이어 모델 (걷기·공격·탑승 자세)
import THREE from './three.js?v=20261227b';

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
// 20261226c: 혈청 주사기 색 — 종마다 구분되게 (티렉스 빨강·랩터 초록·카르노 주황, 나머지는 id 해시 팔레트)
function serumColorFor(kind) {
  if (kind === 'serum_rex') return 0xe24a3c;
  if (kind === 'serum_raptor') return 0x4fc95a;
  if (kind === 'serum_carno') return 0xff9a3c;
  let h = 0;
  for (let i = 0; i < kind.length; i++) h = (h * 33 + kind.charCodeAt(i)) >>> 0;
  const cols = [0x3fc8e0, 0xb58cff, 0xffd166, 0xff7ac8, 0x8bd450, 0x6fa8ff, 0xff8b5e, 0x5fe0c0];
  return cols[h % cols.length];
}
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

  if (kind === 'starter_rock') {
    // 20261226f: 🪨 바위(시작 기본 도구) — 묵직한 각진 큰 바위/주먹돌(블록풍). 작은 전리품 돌 조각(stone)과 크기·모양으로 확실히 구분
    part(new THREE.BoxGeometry(0.3, 0.25, 0.27), 0x7f878d, 0, 0.13, 0.07, { flat: true, roughness: 0.95, rot: [0.12, 0.28, 0.08] });
    part(new THREE.BoxGeometry(0.19, 0.15, 0.18), 0x646c72, 0.03, 0.3, 0.05, { flat: true, roughness: 0.97, rot: [0.3, 0.55, 0.12] });
    part(new THREE.BoxGeometry(0.15, 0.14, 0.14), 0x9aa2a6, -0.14, 0.08, 0.12, { flat: true, roughness: 0.88, rot: [0.2, 0.6, 0.1] });
    part(new THREE.BoxGeometry(0.12, 0.1, 0.13), 0xb4bab9, 0.13, 0.07, 0.15, { flat: true, roughness: 0.85, rot: [0.1, 0.3, 0.15] });
    part(new THREE.BoxGeometry(0.11, 0.08, 0.1), 0x565d63, 0.02, 0.02, -0.09, { flat: true, roughness: 0.98, rot: [0.2, 0.2, 0.1] });
  } else if (kind === 'stone') {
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
  } else if (kind === 'syringe' || (typeof kind === 'string' && kind.startsWith('serum_'))) {
    // 20261226b: 💉 주사기 — 빈 주사기(하늘빛 유리통)·혈청 주사기(채취한 혈청 색 액체가 든 주사기)
    // 20261226c: 혈청은 일반 공룡 51종 각자의 serum_<종>. 티렉스=빨강·랩터=초록·카르노=주황, 나머지는 종마다 고유 색
    const serumCol = kind === 'syringe' ? 0 : serumColorFor(kind);
    part(new THREE.BoxGeometry(0.09, 0.3, 0.09), 0xcfe9f5, 0, 0.1, 0.05, { roughness: 0.3, metalness: 0.1, flat: true, rot: [0.12, 0, 0] });
    part(new THREE.BoxGeometry(0.13, 0.035, 0.13), 0x8fa6b2, 0, -0.06, 0.02, { roughness: 0.5, flat: true });
    part(new THREE.BoxGeometry(0.045, 0.16, 0.045), 0x6c7a85, 0, -0.15, 0.0, { roughness: 0.5, flat: true });
    part(new THREE.BoxGeometry(0.14, 0.035, 0.14), 0x5f6b75, 0, -0.235, 0.0, { roughness: 0.5, flat: true });
    part(new THREE.BoxGeometry(0.1, 0.05, 0.1), 0x7fa6b8, 0, 0.27, 0.075, { roughness: 0.4, flat: true });
    part(new THREE.BoxGeometry(0.024, 0.17, 0.024), 0xd7dde2, 0, 0.38, 0.09, { roughness: 0.25, metalness: 0.7, flat: true });
    if (serumCol) {
      part(new THREE.BoxGeometry(0.062, 0.2, 0.062), serumCol, 0, 0.1, 0.05, { roughness: 0.3, emissive: serumCol, ei: 0.5, flat: true });
      part(new THREE.BoxGeometry(0.032, 0.1, 0.032), serumCol, 0, -0.02, 0.0, { roughness: 0.3, emissive: serumCol, ei: 0.35, flat: true });
    }
    g.rotation.set(0.1, 0.15, -0.35);
  } else if (kind === 'egg_dino' || kind === 'egg_indominus' || kind === 'egg_indoraptor' || kind === 'egg_scorpios') {
    // 20261226b: 🥚 알 — 하이브리드 알은 종별 색·발광 균열이 있는 큰 네모 알
    const shell = kind === 'egg_dino' ? 0xf5eedc : kind === 'egg_indominus' ? 0xe9e6dc : kind === 'egg_indoraptor' ? 0x2d2b30 : 0x6b4a2c;
    const spotCol = kind === 'egg_dino' ? 0x9a7b4e : kind === 'egg_indominus' ? 0x7fe8ff : kind === 'egg_indoraptor' ? 0xffc94a : 0x8dff5a;
    const sc = kind === 'egg_dino' ? 0.52 : 0.72;
    part(new THREE.BoxGeometry(0.3 * sc, 0.4 * sc, 0.3 * sc), shell, 0, 0.14 * sc + 0.03, 0.05, { roughness: 0.65, flat: true });
    part(new THREE.BoxGeometry(0.19 * sc, 0.12 * sc, 0.19 * sc), shell, 0, 0.36 * sc + 0.03, 0.05, { roughness: 0.65, flat: true });
    const spot = kind === 'egg_dino' ? { roughness: 0.8, flat: true } : { roughness: 0.3, emissive: spotCol, ei: 0.85, flat: true };
    for (const [sx, sy, sz] of [[0.075, 0.08, 0.155], [-0.07, -0.03, 0.155], [0.02, 0.19, 0.155], [-0.08, -0.12, 0.05], [0.15, -0.04, 0.05]]) {
      part(new THREE.BoxGeometry(0.07 * sc, 0.07 * sc, 0.03), spotCol, sx * sc * 1.5, (0.14 + sy) * sc + 0.03, sz * sc * 1.5 + (sz > 0.1 ? 0.05 : 0.05), spot);
    }
    g.rotation.set(0.08, 0.2, -0.12);
  } else if (kind === 'workbench') {
    // 20261226f: 🔨 제작대(휴대용 미니어처) — 작은 나무 작업대: 상판·다리 4개·하부 선반·작은 망치
    const w = 0xb58552, wd = 0x6a4523, wl = 0xd0a36a, mt = 0x9aa3ab, md = 0x5f6a72;
    part(new THREE.BoxGeometry(0.44, 0.06, 0.28), w, 0, 0.16, 0.03, { roughness: 0.86, flat: true });
    part(new THREE.BoxGeometry(0.47, 0.03, 0.05), wl, 0, 0.195, 0.16, { roughness: 0.8, flat: true });
    part(new THREE.BoxGeometry(0.47, 0.03, 0.05), wl, 0, 0.195, -0.1, { roughness: 0.8, flat: true });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) part(new THREE.BoxGeometry(0.05, 0.22, 0.05), wd, sx * 0.18, 0.04, 0.03 + sz * 0.1, { roughness: 0.9, flat: true });
    part(new THREE.BoxGeometry(0.34, 0.03, 0.2), w, 0, 0.03, 0.03, { roughness: 0.86, flat: true });
    // 작은 망치 (자루 + 머리)
    part(new THREE.BoxGeometry(0.025, 0.025, 0.17), wl, -0.1, 0.215, 0.04, { roughness: 0.8, flat: true, rot: [0, 0.5, 0] });
    part(new THREE.BoxGeometry(0.07, 0.045, 0.04), mt, -0.138, 0.22, -0.018, { roughness: 0.45, metalness: 0.5, flat: true, rot: [0, 0.5, 0] });
    // 작은 톱
    part(new THREE.BoxGeometry(0.22, 0.018, 0.055), mt, 0.06, 0.21, 0.07, { roughness: 0.45, metalness: 0.5, flat: true, rot: [0, -0.4, 0] });
    part(new THREE.BoxGeometry(0.07, 0.03, 0.06), md, -0.08, 0.21, 0.025, { roughness: 0.6, flat: true, rot: [0, -0.4, 0] });
    g.rotation.set(0.1, 0.25, -0.18);
  }
  return g;
}

// opts: 멀티플레이 원격 아바타용 포인트 컬러 변조 (없으면 기본 탐험가 색)
export function buildExplorer(opts = {}) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const SKIN = opts.skin ?? 0xe0b088, SHIRT = opts.shirt ?? 0x5f7d4a, SHORTS = opts.shorts ?? 0x8a7a4e, BOOT = opts.boot ?? 0x4a3424, HAT = opts.hat ?? 0xcdb47c, PACK = opts.pack ?? 0x8a5a32;

  // 20261225a: 로블록스풍 네모네모 블록 캐릭터 — 둥근 캡슐·구 대신 각진 박스(BoxGeometry)로만 구성
  function leg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.12, 0.88, 0);
    body.add(hip);
    mesh(hip, new THREE.BoxGeometry(0.19, 0.42, 0.21), SHORTS, 0, -0.2, 0, { flat: true });
    const knee = new THREE.Group();
    knee.position.y = -0.42;
    hip.add(knee);
    mesh(knee, new THREE.BoxGeometry(0.16, 0.36, 0.18), SKIN, 0, -0.19, 0, { flat: true });
    mesh(knee, new THREE.BoxGeometry(0.185, 0.15, 0.3), BOOT, 0, -0.4, 0.05, { flat: true });
    // 방어구(부츠) 표시용 박스 — 장착 시 색상 변경
    const bootArmor = mesh(knee, new THREE.BoxGeometry(0.21, 0.22, 0.24), 0x8a5a32, 0, -0.26, 0.01, { flat: true });
    bootArmor.visible = false;
    return { hip, knee, bootArmor };
  }
  const legL = leg(-1), legR = leg(1);

  // 몸통 & 배낭
  const torso = new THREE.Group();
  body.add(torso);
  mesh(torso, new THREE.BoxGeometry(0.46, 0.6, 0.28), SHIRT, 0, 1.2, 0, { flat: true });
  mesh(torso, new THREE.BoxGeometry(0.49, 0.09, 0.31), BOOT, 0, 0.93, 0, { flat: true });
  mesh(torso, new THREE.BoxGeometry(0.34, 0.4, 0.2), PACK, 0, 1.24, -0.23, { flat: true });
  mesh(torso, new THREE.BoxGeometry(0.13, 0.42, 0.12), 0x6a4626, 0, 1.07, -0.33, { flat: true });
  mesh(torso, new THREE.BoxGeometry(0.05, 0.42, 0.04), 0x5a3a1e, -0.14, 1.3, 0.15, { flat: true }).rotation.z = 0.08;
  mesh(torso, new THREE.BoxGeometry(0.05, 0.42, 0.04), 0x5a3a1e, 0.14, 1.3, 0.15, { flat: true }).rotation.z = -0.08;
  // 방어구(가슴) 표시용 박스 — 장착 시 색상 변경
  const chestArmor = mesh(torso, new THREE.BoxGeometry(0.52, 0.42, 0.34), 0x8a5a32, 0, 1.26, 0, { flat: true });
  chestArmor.visible = false;
  const padL = mesh(torso, new THREE.BoxGeometry(0.18, 0.16, 0.3), 0x8a5a32, -0.3, 1.47, 0, { flat: true }); padL.visible = false;
  const padR = mesh(torso, new THREE.BoxGeometry(0.18, 0.16, 0.3), 0x8a5a32, 0.3, 1.47, 0, { flat: true }); padR.visible = false;
  // 20261225a: 배낭 등급별 블록 배낭 (작은 가죽 / 탐험가 / 쥬라기 대형) — 등급별 색상
  const packSmall = mesh(torso, new THREE.BoxGeometry(0.44, 0.48, 0.26), 0x9a6a3a, 0, 1.2, -0.3, { flat: true });
  packSmall.visible = false;
  const packSmallRoll = mesh(torso, new THREE.BoxGeometry(0.36, 0.2, 0.2), 0x7a4f2a, 0, 1.49, -0.3, { flat: true });
  packSmallRoll.visible = false;
  const packExp = mesh(torso, new THREE.BoxGeometry(0.5, 0.56, 0.34), 0x3f6f9a, 0, 1.2, -0.34, { flat: true });
  packExp.visible = false;
  const packExpTop = mesh(torso, new THREE.BoxGeometry(0.4, 0.2, 0.26), 0x2f567a, 0, 1.53, -0.34, { flat: true });
  packExpTop.visible = false;
  const packMega = mesh(torso, new THREE.BoxGeometry(0.62, 0.68, 0.44), 0xb04a2e, 0, 1.22, -0.38, { flat: true });
  packMega.visible = false;
  const packMegaTop = mesh(torso, new THREE.BoxGeometry(0.5, 0.22, 0.34), 0x8a3420, 0, 1.62, -0.38, { flat: true });
  packMegaTop.visible = false;

  // 팔
  function arm(side) {
    const sh = new THREE.Group();
    sh.position.set(side * 0.31, 1.43, 0);
    torso.add(sh);
    mesh(sh, new THREE.BoxGeometry(0.15, 0.34, 0.17), SHIRT, 0, -0.16, 0, { flat: true });
    const el = new THREE.Group();
    el.position.y = -0.32;
    sh.add(el);
    mesh(el, new THREE.BoxGeometry(0.13, 0.3, 0.15), SKIN, 0, -0.15, 0, { flat: true });
    const hand = mesh(el, new THREE.BoxGeometry(0.15, 0.15, 0.16), SKIN, 0, -0.32, 0, { flat: true });
    return { sh, el, hand };
  }
  const armL = arm(-1), armR = arm(1);

  // 머리 & 사파리 모자 (모두 박스 블록)
  const headG = new THREE.Group();
  headG.position.set(0, 1.66, 0);
  torso.add(headG);
  mesh(headG, new THREE.BoxGeometry(0.32, 0.32, 0.32), SKIN, 0, 0.02, 0, { flat: true });
  mesh(headG, new THREE.BoxGeometry(0.335, 0.16, 0.335), 0x3a2a1e, 0, 0.15, -0.015, { flat: true }); // 머리카락 뒤
  for (const s of [1, -1]) mesh(headG, new THREE.BoxGeometry(0.05, 0.05, 0.03), 0x1a1410, s * 0.075, 0.03, 0.165, { flat: true });
  mesh(headG, new THREE.BoxGeometry(0.56, 0.045, 0.54), HAT, 0, 0.235, 0.03, { flat: true }); // 챙
  mesh(headG, new THREE.BoxGeometry(0.34, 0.17, 0.34), HAT, 0, 0.33, 0, { flat: true }); // 모자 몸통
  mesh(headG, new THREE.BoxGeometry(0.35, 0.05, 0.35), 0x6a4f30, 0, 0.265, 0, { flat: true }); // 띠
  // 방어구(투구) 표시용 박스 — 장착 시 색상 변경
  const helmArmor = mesh(headG, new THREE.BoxGeometry(0.37, 0.22, 0.37), 0x8a5a32, 0, 0.2, 0, { flat: true });
  helmArmor.visible = false;
  const helmCrest = mesh(headG, new THREE.BoxGeometry(0.08, 0.14, 0.26), 0x8a5a32, 0, 0.35, -0.02, { flat: true });
  helmCrest.visible = false;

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
  for (const k of ['meat', 'fish', 'plant', 'wood', 'stone', 'starter_rock', 'saddle', 'axe', 'syringe', 'serum_rex', 'serum_raptor', 'serum_carno', 'egg_dino', 'egg_indominus', 'egg_indoraptor', 'egg_scorpios', 'workbench']) {
    const item = buildHeldItem(k);
    item.visible = false;
    heldGroup.add(item);
    heldMeshes[k] = item;
  }
  // 20261226c: 일반 공룡 51종의 고유 혈청(serum_<종>)은 손에 들 때 처음 한 번만 만들어 캐시한다
  function ensureHeldMesh(kind) {
    if (!kind) return null;
    if (heldMeshes[kind]) return heldMeshes[kind];
    if (!kind.startsWith('serum_')) return null;
    const item = buildHeldItem(kind);
    item.visible = false;
    heldGroup.add(item);
    heldMeshes[kind] = item;
    return item;
  }

  const rig = {
    group, body, torso, headG, legL, legR, armL, armR, heldGroup, heldMeshes,
    riding: false, swingT: 0, phase: 0, heldKind: null,
    armor: { helm: false, chest: false, boots: false }, packKind: null,
    // 20261225a: 장갑(방어구) 외형 — 투구·가슴·부츠 색상 박스 표시
    setEquipment(eq = {}) {
      const col = (id) => id && /^iron_/.test(id) ? 0x9aa4ae : id && /^bone_/.test(id) ? 0xddd6c2 : id && /^obsidian_/.test(id) ? 0x3b2f4a : 0x8a5a32;
      helmArmor.visible = !!eq.helm; helmCrest.visible = !!eq.helm;
      if (eq.helm) { const c = col(eq.helm); helmArmor.material.color.setHex(c); helmCrest.material.color.setHex(c); }
      chestArmor.visible = !!eq.chest; padL.visible = !!eq.chest; padR.visible = !!eq.chest;
      if (eq.chest) { const c = col(eq.chest); chestArmor.material.color.setHex(c); padL.material.color.setHex(c); padR.material.color.setHex(c); }
      legL.bootArmor.visible = !!eq.boots; legR.bootArmor.visible = !!eq.boots;
      if (eq.boots) { const c = col(eq.boots); legL.bootArmor.material.color.setHex(c); legR.bootArmor.material.color.setHex(c); }
      this.armor = { helm: !!eq.helm, chest: !!eq.chest, boots: !!eq.boots };
    },
    setBackpack(kind) {
      packSmall.visible = packSmallRoll.visible = kind === 'small_pack';
      packExp.visible = packExpTop.visible = kind === 'explorer_pack';
      packMega.visible = packMegaTop.visible = kind === 'mega_pack';
      this.packKind = kind || null;
    },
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
      const k = kind && ensureHeldMesh(kind) ? kind : null;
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

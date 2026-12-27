// DINO TAMER — 메인 게임 루프 (탐험·채집·길들이기·탑승·스킬·성격 AI·바이옴·해양)
import THREE from './three.js?v=20261227b';
import { clamp, lerp, damp, dampAngle, angleDiff, rand, randInt, pick, TAU, smoothstep, mulberry32 } from './util.js?v=20261227b';
import {
  buildWorld, heightAt, biomeAt, WORLD, BIOMES, isDeepWater, riverDist, RIVER,
  makeCarrot, makeCabbage, makePumpkin, makeBerryBush, makeFernShoot, makeAvocado,
  makePine, makeBroadleaf, makePalm, makeDeadTree, makeRock, makeDinoEggNest, makeHybridEgg, makeWorkbench,
} from './world.js?v=20261227b';
import { SPECIES, SPECIES_LIST, TEMPERS, FOODS } from './species.js?v=20261227b';
import { buildDino } from './dinomodels.js?v=20261227b';
import { buildExplorer, installZoomGuards } from './player.js?v=20261227b';
import { Sfx } from './audio.js?v=20261227b';
import { heartTexture, glowTexture } from './textures.js?v=20261227b';
import { Net, BROKERS, TOPIC_ROOT, makeRoomCode, sanitizeRoom, isValidRoom, sanitizeName, roomFromUrl, inviteLink, colorForId, PEER_COLORS, APP_VERSION, NAME_MAX } from './net.js?v=20261227b';

/* ── 전역 상태 ───────────────────────────────────────── */
let renderer, scene, camera, world, sfx, explorer;
const app = {
  ready: false, screen: 'loading', time: 0, manual: false, uid: 1,
  biome: BIOMES.plains, biomeId: 'plains', biomeT: 0,
  camYaw: Math.PI, camPitch: 0.27, camFollowPause: 0, shake: 0,
  skillCd: {}, lastSkill: null, best: {}, partyPanelOpen: false, toastT: 0, debugInput: null,
  craftOpen: false, craftTab: 'craft', craft: { saddle: 0, axe: 0, incubator: 0 }, hintT: 0, craftBenchId: null,
  // 20261226f: 🎒 가방 그리드에서 선택한 아이템 (선택 강조 + 선택 아이템 바) · 0 = 선택 없음
  bagSel: null,
  // 20261218a: 매 게임 랜덤 스폰 지점 · 월드 자동 저장
  spawn: { x: 0, z: 0, zone: 'camp', biome: 'plains' }, saveT: 0, lastSaveAt: 0,
};
// 20261226f: 시작 인벤토리 — 🪨 바위(starter_rock) 1개만. 돌(stone)은 전리품 제작 재료라 0개로 시작한다 (먹이·목재·기타 자원 전부 0개)
const START_INV = { meat: 0, fish: 0, plant: 0, wood: 0, stone: 0, starter_rock: 1 };
// 20261226f: 🪨 바위(starter_rock) — 시작 전용 기본 도구. 영구 1개 고정(더 못 얻음·소비/버리기 불가), 돌(stone)과 완전히 다른 아이템
// 20261227b: 나무·바위 캐기 + 야생 공룡 약화 타격(14)까지 가능한 기본 도구
const STARTER_ROCK = 'starter_rock';
// 20261226a: 시작 핫바에는 🪨 바위 1칸만 — 0개 아이템이 회색으로 깔리지 않는다. 새로 얻는 아이템은 빈 자리(최대 7칸)에 자동으로 올라간다
const HOTBAR_MAX = 7;
const INITIAL_HOTBAR = [STARTER_ROCK];
const player = {
  pos: new THREE.Vector3(0, heightAt(0, 6), 6), yaw: Math.PI, hp: 100, maxHp: 100,
  riding: null, boat: null, flying: false, alt: 0, swim: false, gait: 0, stepT: 0, dustT: 0, sprinting: false,
  inv: { ...START_INV }, selFood: 'meat', heldItem: null, incubating: null,
  equip: { helm: null, chest: null, boots: null, pack: null },
  hotbar: [...INITIAL_HOTBAR],
  dashT: 0, dashSpeed: 0, dashHit: null, dashDmg: 0, dashCd: 0, dashKnock: 0, dashStun: 0,
  areaHitAt: 0, areaHit: null,
};
const wilds = [], party = [], foods = [], pickups = [], nodes = [], fx = [], floaters = [];
const cooldowns = { attack: 0, bond: 0, food: 0, mount: 0, feed: 0, serum: 0 };
let focus = null;
// 20261226c: 실시간 멀티플레이 — 방 세션(net)과 원격 플레이어 아바타(remotes)
let net = null;
const remotes = new Map();
let multiOpen = false;
const input = { joyActive: false, joyId: null, jx: 0, jy: 0, up: false, down: false, sprintBtn: false, sprintKey: false, keys: {} };
// 확장 대륙(1,600m)에 맞춘 이동 밸런스 상수
const MAP_SPEED = 1.45;        // 탑승·비행·동료 이동 배율 (기존 대비)
const WILD_SPEED = 1.3;        // 야생 공룡 추격·배회 배율
// 20261216b: 사나운 공룡 밸런스 완화 — 감지 거리 28%↓, 공격 쿨다운 25%↑, 피해 15%↓, 추격 속도 10%↓
const AGGRO_DIST_MUL = 0.72;
const AGGRO_CD_MUL = 1.25;
const AGGRO_DMG_MUL = 0.85;
const AGGRO_CHASE_MUL = 0.9;
const WALK_SPEED = 8.2;        // 도보 (기존 5.8)
const SWIM_SPEED = 5.4;        // 수영 (기존 3.9)
const SPRINT_MUL = 1.58;       // 달리기 배율 (13.0 m/s)
const isSprinting = () => !!(input.sprintKey || input.sprintBtn);

const shadowGeo = new THREE.CircleGeometry(1, 20);
shadowGeo.rotateX(-Math.PI / 2);
const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
ringGeo.rotateX(-Math.PI / 2);

/* ── DOM 참조 ────────────────────────────────────────── */
const $ = (id) => document.getElementById(id);
const dom = {};

/* ── 작은 유틸 ───────────────────────────────────────── */
const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
const distE = (e) => Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
const distOfOcean = (x, z) => Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
const groundYOf = (x, z) => Math.max(heightAt(x, z), WORLD.waterY - 0.25);
// 반수생(수영 가능) 종 — 스피노사우루스·바리오닉스 등: 물에 들어가면 수면에 떠서 헤엄친다
const inWaterAt = (x, z) => heightAt(x, z) < WORLD.waterY - 0.6;
const isSwimmer = (sp, x, z) => !!sp.amphibious && inWaterAt(x, z);
const swimY = () => WORLD.waterY - 0.55;
function yawTo(ax, az, bx, bz) { return Math.atan2(bx - ax, bz - az); }
function findLandNear(x, z, maxR = 60) {
  const R = WORLD.playRadius - 2;
  if (heightAt(x, z) > WORLD.waterY + 0.35 && Math.hypot(x, z) < R) return { x, z };
  for (let r = 2; r <= maxR; r += 2) {
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU + r;
      const nx = x + Math.cos(a) * r, nz = z + Math.sin(a) * r;
      if (Math.hypot(nx, nz) < R && heightAt(nx, nz) > WORLD.waterY + 0.35) return { x: nx, z: nz };
    }
  }
  return { x: 0, z: 6 };
}

/* ── 20261225b: 장애물 충돌 (나무·바위·채집 노드) ────────────────────────
   - 정적 소품(약 900개)은 16m 공간 해시 그리드로 후보만 추려 검사한다.
   - 20261226d: 시작 캠프 제거 — 야영지 소품 충돌체(5개)는 없고 campColliders는 빈 배열(호환용).
   - 채집 노드(46개)는 소량이라 거리 제곱 선형 검사만 한다.
   - 원-원 밀어내기라 장애물 가장자리를 따라 자연스럽게 미끄러진다. */
const COLL_CELL = 16;
const collGrid = new Map();
const collKey = (cx, cz) => (cx + 256) * 512 + (cz + 256);
let collStaticCount = 0;
function initCollision() {
  collGrid.clear(); collStaticCount = 0;
  if (!world || !world.colliders) return 0;
  for (const c of world.colliders) {
    if (c.camp) continue;
    if (!(c.r > 0)) continue;
    c.active = true;
    const cx = Math.floor(c.x / COLL_CELL), cz = Math.floor(c.z / COLL_CELL);
    const k = collKey(cx, cz);
    let arr = collGrid.get(k);
    if (!arr) { arr = []; collGrid.set(k, arr); }
    arr.push(c);
    collStaticCount++;
  }
  return collStaticCount;
}
// 20261226f: 런타임에 추가된 충돌체(바닥 설치형 제작대)도 공간 해시 그리드에 바로 등록해 통과를 막는다
function addColliderToGrid(c) {
  if (!c || !(c.r > 0) || !isFinite(c.x) || !isFinite(c.z)) return false;
  c.active = true;
  const cx = Math.floor(c.x / COLL_CELL), cz = Math.floor(c.z / COLL_CELL);
  const k = collKey(cx, cz);
  let arr = collGrid.get(k);
  if (!arr) { arr = []; collGrid.set(k, arr); }
  if (!arr.includes(c)) arr.push(c);
  return true;
}
function pushOutCircle(p, c, radius, cr) {
  const rr = (cr !== undefined ? cr : c.r) + radius;
  const dx = p.x - c.x, dz = p.z - c.z;
  const d2 = dx * dx + dz * dz;
  if (d2 >= rr * rr) return false;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2), push = rr - d;
    p.x += (dx / d) * push; p.z += (dz / d) * push;
  } else {
    p.x += rr; // 장애물 중심과 정확히 겹치면 오른쪽으로 밀어냄
  }
  return true;
}
/** ent(또는 {x,z})를 장애물 밖으로 밀어낸다. opts.airAlt > 2.2(비행 고도)면 지상 장애물을 넘어간다. */
function resolveObstacles(ent, radius = 0.45, opts = {}) {
  const p = ent && ent.pos ? ent.pos : ent;
  if (!p || !isFinite(p.x) || !isFinite(p.z)) return false;
  if (opts.airAlt > 2.2) return false;
  const R = radius > 0 ? radius : 0.45;
  const cx = Math.floor(p.x / COLL_CELL), cz = Math.floor(p.z / COLL_CELL);
  let near = null;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const arr = collGrid.get(collKey(cx + i, cz + j));
    if (!arr) continue;
    if (!near) near = [];
    for (let k = 0; k < arr.length; k++) near.push(arr[k]);
  }
  const camp = (world && world.campColliders) || null;
  let any = false;
  for (let iter = 0; iter < 2; iter++) {
    let moved = false;
    if (near) for (let k = 0; k < near.length; k++) {
      const c = near[k];
      if (c.active === false) continue;
      if (pushOutCircle(p, c, R)) moved = true;
    }
    if (camp) for (let k = 0; k < camp.length; k++) if (pushOutCircle(p, camp[k], R)) moved = true;
    // 채집 노드 — 부서져서 재생 대기 중(!alive)에는 충돌 없음, 재생되면 다시 막힌다
    for (let k = 0; k < nodes.length; k++) {
      const n = nodes[k];
      if (!n.alive || !(n.colR > 0)) continue;
      if (pushOutCircle(p, n, R, n.colR)) moved = true;
    }
    if (moved) any = true; else break;
  }
  return any;
}
function isFreeSpot(x, z, radius = 0.45) {
  if (!isFinite(x) || !isFinite(z)) return false;
  if (Math.hypot(x, z) > WORLD.playRadius - 1) return false;
  const cx = Math.floor(x / COLL_CELL), cz = Math.floor(z / COLL_CELL);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const arr = collGrid.get(collKey(cx + i, cz + j));
    if (!arr) continue;
    for (let k = 0; k < arr.length; k++) {
      const c = arr[k]; if (c.active === false) continue;
      const rr = c.r + radius, dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz < rr * rr) return false;
    }
  }
  const camp = (world && world.campColliders) || null;
  if (camp) for (let k = 0; k < camp.length; k++) {
    const c = camp[k], rr = c.r + radius, dx = x - c.x, dz = z - c.z;
    if (dx * dx + dz * dz < rr * rr) return false;
  }
  for (let k = 0; k < nodes.length; k++) {
    const n = nodes[k]; if (!n.alive || !(n.colR > 0)) continue;
    const rr = n.colR + radius, dx = x - n.x, dz = z - n.z;
    if (dx * dx + dz * dz < rr * rr) return false;
  }
  return true;
}
/** 스폰·이어하기·하선처럼 위치가 튀는 곳에서 장애물 안이면 밀어내고, 그래도 겹치면 주변 빈 자리를 찾는다 */
function settleOutOfObstacles(pos, radius = 0.45) {
  if (!pos) return false;
  let moved = resolveObstacles(pos, radius);
  if (isFreeSpot(pos.x, pos.z, radius)) return moved;
  for (let r = 0.6; r <= 9; r += 0.6) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * TAU + r * 0.7;
      const tx = pos.x + Math.cos(a) * r, tz = pos.z + Math.sin(a) * r;
      if (isFreeSpot(tx, tz, radius)) { pos.x = tx; pos.z = tz; return true; }
    }
  }
  return moved;
}
const walkCollR = 0.45;
const wildCollR = (e) => clamp(e.radius * 0.55, 0.5, 2.2);
const rideCollR = (e) => clamp(e.radius * 0.6, 0.7, 2.4);

/* ── 레벨·성장 스탯 ──────────────────────────────────── */
function xpNeed(lv) { return 30 + (lv - 1) * 20; }
// 길들이기 가능 조건: 야생 공룡을 HP 80% 이하로 약화시켜야 함 (기절·기력 소진 상태 포함)
const TAME_HP_RATIO = 0.8;
function canTameNow(e) { return !!e && e.stage !== 'baby' && (e.tamed || e.exhausted || e.hp <= e.maxHp * TAME_HP_RATIO + 1e-6); }
function babyMsg(e) { return `🍼 유아기! 다 자라기까지 ${fmtRemain((e.adultAt || 0) - Date.now())} 남았어`; }
function tameBlockedMsg(e) { if (e.stage === 'baby') return babyMsg(e); return `먼저 공룡을 조금 때려서 약화시켜야 길들일 수 있어요! (현재 HP ${Math.round(e.hp / e.maxHp * 100)}%)`; }
function eMaxHp(e) { return Math.round(e.sp.hp * (1 + 0.15 * (e.level - 1))); }
function eDmg(e) { return e.sp.dmg * Math.pow(1.12, e.level - 1); }
function eSpd(e, base) { return base * (1 + 0.07 * (e.level - 1)); }
function dinoTopY(e) { return e.water ? e.pos.y + 1.5 : e.pos.y + e.rig.height * 0.78; }
function addXp(e, amt) {
  if (!e.tamed) return;
  e.xp += amt;
  while (e.xp >= xpNeed(e.level)) {
    e.xp -= xpNeed(e.level);
    e.level++;
    e.maxHp = eMaxHp(e);
    e.hp = e.maxHp;
    spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xffe27a, e.radius * 2 + 6, 0.85);
    spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0x9fd8ff, e.radius * 2 + 3.5, 0.55);
    burstHearts(e, 6);
    spawnFloat(e.pos.x, dinoTopY(e) + 0.7, e.pos.z, `레벨업! Lv.${e.level}`, 'love');
    toast(`✨ ${e.sp.name} 레벨업! Lv.${e.level} — 최대 체력·공격력·속도가 올랐다!`, 2.8);
    sfx.tame();
    saveWorld('levelup');
  }
}

/* ── 사운드·토스트·플로터 ─────────────────────────────── */
function toast(msg, dur = 2.4) {
  if (!dom.toast) return;
  dom.toast.textContent = msg;
  dom.toast.classList.remove('hidden');
  dom.toast.classList.add('show');
  app.toastT = dur;
}
function spawnFloat(x, y, z, text, cls = 'info') {
  const el = document.createElement('div');
  el.className = 'floater ' + cls;
  el.textContent = text;
  dom.floaters.appendChild(el);
  floaters.push({ el, pos: new THREE.Vector3(x, y, z), t: 0, dur: 0.95 });
}
function flashDamage() {
  dom.flash.classList.add('on');
  setTimeout(() => dom.flash.classList.remove('on'), 150);
}

/* ── 이펙트 ──────────────────────────────────────────── */
function spawnRing(x, y, z, color, radius, dur) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  m.position.set(x, y, z);
  scene.add(m);
  fx.push({ kind: 'ring', mesh: m, t: 0, dur: Math.max(0.2, dur), radius: Math.max(1, radius) });
}
let _heartTex = null;
function burstHearts(e, n = 5) {
  if (!_heartTex) _heartTex = heartTexture();
  const hy = e.water ? e.pos.y + 1.2 : e.pos.y + e.rig.height * 0.72;
  for (let i = 0; i < n; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: _heartTex, transparent: true, opacity: 1, depthWrite: false }));
    const sc = 0.45 + rand(0.3);
    s.scale.set(sc, sc, 1);
    s.position.set(e.pos.x + rand(-0.8, 0.8) * e.radius * 0.5, hy + rand(0.2, 0.9), e.pos.z + rand(-0.8, 0.8) * e.radius * 0.5);
    scene.add(s);
    fx.push({ kind: 'heart', mesh: s, t: 0, dur: 0.9 + rand(0.3), vy: 1.4 + rand(0.8), ox: rand(-0.4, 0.4) });
  }
}
let _dustTex = null;
function rootDustColor() {
  switch (app.biomeId) {
    case 'snow': return 0xf0f4f8;
    case 'volcano': return 0x8a766a;
    case 'desert': return 0xe8c98a;
    case 'jungle': return 0xa89a6a;
    case 'beach': return 0xe8dcb8;
    default: return 0xd8c8a4;
  }
}
function spawnDustPuff(x, y, z, color = 0xe2d2ae, scale = 1) {
  if (!_dustTex) _dustTex = glowTexture('240,232,210');
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: _dustTex, color, transparent: true, opacity: 0.5, depthWrite: false }));
  s.position.set(x + rand(-0.35, 0.35), y + 0.12, z + rand(-0.35, 0.35));
  s.scale.setScalar(0.7 * scale);
  scene.add(s);
  fx.push({ kind: 'dust', mesh: s, t: 0, dur: 0.5 + rand(0.2), vy: 0.4 + rand(0.5), grow: scale, ox: rand(-0.5, 0.5), oz: rand(-0.5, 0.5) });
}
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i];
    f.t += dt;
    const p = f.t / f.dur;
    if (p >= 1) { scene.remove(f.mesh); if (f.mesh.material) f.mesh.material.dispose?.(); fx.splice(i, 1); continue; }
    if (f.kind === 'ring') {
      const e = 1 - Math.pow(1 - p, 2.2);
      const sc = lerp(0.4, f.radius, e);
      f.mesh.scale.set(sc, 1, sc);
      f.mesh.material.opacity = (1 - p) * 0.85;
    } else if (f.kind === 'heart') {
      f.mesh.position.y += f.vy * dt;
      f.mesh.position.x += f.ox * dt;
      f.mesh.material.opacity = Math.min(1, (1 - p) * 1.6);
    } else if (f.kind === 'dust') {
      f.mesh.position.y += f.vy * dt;
      f.mesh.position.x += f.ox * dt;
      f.mesh.position.z += f.oz * dt;
      const sc = (0.7 + p * 2.3) * (f.grow || 1);
      f.mesh.scale.set(sc, sc, 1);
      f.mesh.material.opacity = 0.5 * (1 - p);
    }
  }
}

/* ── 엔티티 생성 ─────────────────────────────────────── */
function makeEntity(sp, x, z, opts = {}) {
  const rig = buildDino(sp.id);
  scene.add(rig.group);
  const e = {
    uid: app.uid++, sp, rig, group: rig.group,
    pos: new THREE.Vector3(x, 0, z), home: { x, z }, homeR: opts.homeR || 15,
    yaw: rand(TAU), hp: sp.hp, maxHp: sp.hp, tame: 0,
    state: 'idle', stateT: rand(0.5, 3), targetFood: null, exhausted: false, exhaustT: 0,
    stun: 0, fleeT: 0, retaliateT: 0, attackCd: 0, lastTameT: -99, lastHitT: -99,
    alt: opts.alt || 0, flyAlt: opts.alt || 0, flying: !!opts.flying, water: !!sp.water, radius: sp.radius,
    submerge: sp.radius > 2.2 ? 0.62 : 0.5,
    gait: 0, moving: false, wanderTarget: { x, z }, shadow: null, tagEl: null, tagText: '',
    slot: 0, mode: 'follow', tamed: false, knock: new THREE.Vector3(), idleActT: rand(4, 10), level: 1, xp: 0,
  };
  const sh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }));
  sh.scale.setScalar(sp.radius * 1.45);
  scene.add(sh);
  e.shadow = sh;
  if (e.water) e.pos.y = WORLD.waterY - e.submerge;
  else e.pos.y = groundYOf(x, z) + (e.flying ? e.alt : 0);
  e.group.position.copy(e.pos);
  e.group.rotation.y = e.yaw;
  return e;
}
function syncEntity(e) {
  e.group.position.copy(e.pos);
  e.group.rotation.y = e.yaw;
  const far = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) > 105;
  e.group.visible = !far;
  e.shadow.visible = !far;
  if (far) return;
  const gy = e.water ? WORLD.waterY + 0.06 : Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY + 0.06);
  e.shadow.position.set(e.pos.x, gy, e.pos.z);
  const hAlt = e.water ? 0 : Math.max(0, e.pos.y - heightAt(e.pos.x, e.pos.z));
  const k = clamp(1 - hAlt / 42, 0.25, 1);
  const stSc = e.stage === 'baby' ? BABY_SCALE : 1; // 20261226b: 유아기 하이브리드는 그림자도 작게
  e.shadow.scale.setScalar(e.sp.radius * 1.45 * k * stSc);
  e.shadow.material.opacity = 0.26 * k;
}

/* ── 야생 스폰 (1,600m 대륙 · 바이옴별 무리 배치) ─────── */
// 20261226b: 하이브리드 공룡 — 야생에는 절대 스폰되지 않고, 🧬 인큐베이터 부화로만 얻는다
const HYBRID_IDS = ['indominus', 'indoraptor', 'scorpios'];
const HYBRID_SET = new Set(HYBRID_IDS);
  // 20261218a: 사용자 요청 "공룡들 조금만 스폰되게" — 151마리 → 54마리(약 36%)로 축소, 36종 모두 최소 1마리 유지
  // 20261225a: 쥬라기 공원·월드 신규 18종 추가 — 54종 전체 최소 1마리 보장, 기존 중복 4마리 정리 + 신규 18마리 = 총 68마리
const SPAWN_PLAN = [
  // 20261226b: 하이브리드 3종(indominus·indoraptor·scorpios)은 야생 스폰에서 제외 — 오직 인큐베이터 부화로만 얻는다 (도감·모델·탑승·셀프테스트 정의는 그대로 유지)
  // 초원 (20)
  ['raptor', 2, 'plains'], ['trike', 2, 'plains'], ['para', 2, 'plains'], ['pachy', 1, 'plains'],
  ['brachio', 1, 'plains'], ['allosaurus', 1, 'plains'], ['deinonychus', 1, 'plains'], ['compy', 2, 'plains'],
  ['styraco', 1, 'plains'], ['iguanodon', 1, 'plains'], ['diplo', 1, 'plains'],
  ['moros', 1, 'plains'], ['nasuto', 1, 'plains'], ['corytho', 1, 'plains'], ['mamenchi', 1, 'plains'], ['lystro', 1, 'plains'],
  // 정글 (12)
  ['stego', 2, 'jungle'], ['anky', 1, 'jungle'], ['dilo', 1, 'jungle'], ['baryonyx', 1, 'jungle'],
  ['giganotosaurus', 1, 'jungle'], ['apato', 1, 'jungle'],
  ['cerato', 1, 'jungle'], ['dimetrodon', 1, 'jungle'], ['sinoceratops', 1, 'jungle'], ['microceratus', 1, 'jungle'], ['herrera', 1, 'jungle'],
  // 화산 (4)
  ['rex', 2, 'volcano'], ['spino', 1, 'volcano'], ['stygimoloch', 1, 'volcano'],
  // 사막 (10)
  ['carnotaurus', 2, 'desert'], ['pachy', 1, 'desert'], ['kentro', 1, 'desert'],
  ['euoplo', 1, 'desert'], ['galli', 1, 'desert'], ['oviraptor', 1, 'desert'], ['argentino', 1, 'desert'],
  ['atrociraptor', 1, 'desert'], ['dreadnoughtus', 1, 'desert'],
  // 설원 (6)
  ['utahraptor', 2, 'snow'], ['therizino', 1, 'snow'], ['edmonto', 1, 'snow'], ['pachyrhino', 1, 'snow'], ['pyroraptor', 1, 'snow'],
  // 하늘 (5)
  ['ptera', 2, 'sky'], ['quetzal', 1, 'sky'], ['dimorpho', 2, 'sky'],
  // 바다 (6)
  ['mosa', 2, 'ocean'], ['plesio', 1, 'ocean'], ['megalodon', 2, 'ocean'], ['archelon', 1, 'ocean'],
  // 해변 (1)
  ['metria', 1, 'beach'],
  // 강변 (1)
  ['spino', 1, 'river'],
];
function spawnWilds() {
  const rng = mulberry32(20261216);
  const landOk = (x, z, key) => {
    if (Math.hypot(x, z) > WORLD.playRadius - 24) return false;
    if (heightAt(x, z) < WORLD.waterY + 0.6) return false;
    if (distOfOcean(x, z) < WORLD.ocean.r + 18) return false;
    if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 36) return false;
    if (Math.hypot(x, z) < 26) return false;
    if (key === 'plains') {
      if (Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z) < WORLD.jungle.r * 0.92) return false;
      if (Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z) < WORLD.snow.r * 0.92) return false;
      if (Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z) < WORLD.desert.r * 0.92) return false;
      if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < WORLD.volcano.r * 0.92) return false;
    }
    return true;
  };
  for (const [id, count, zoneKey] of SPAWN_PLAN) {
    const sp = SPECIES[id];
    if (!sp) continue;
    for (let n = 0; n < count; n++) {
      let x = 0, z = 0, alt = 0, fly = false;
      if (sp.water) {
        for (let t = 0; t < 80; t++) {
          const a = rng() * TAU, r = 18 + Math.sqrt(rng()) * (WORLD.ocean.deep - 34);
          x = WORLD.ocean.x + Math.cos(a) * r; z = WORLD.ocean.z + Math.sin(a) * r;
          if (isDeepWater(x, z)) break;
        }
      } else if (zoneKey === 'sky') {
        fly = true;
        const a = rng() * TAU;
        const d = WORLD.ocean.deep * 0.4 + rng() * (WORLD.ocean.r - WORLD.ocean.deep * 0.4 + 25);
        x = WORLD.ocean.x + Math.cos(a) * d; z = WORLD.ocean.z + Math.sin(a) * d;
        alt = sp.id === 'quetzal' ? 20 + rng() * 8 : 10 + rng() * 8;
      } else if (zoneKey === 'river') {
        for (let t = 0; t < 90; t++) {
          const p = RIVER[Math.floor(rng() * RIVER.length)];
          const a = rng() * TAU, r = WORLD.river.ribbon + 5 + rng() * 22;
          x = p.x + Math.cos(a) * r; z = p.z + Math.sin(a) * r;
          if (landOk(x, z, 'river')) break;
        }
        if (!landOk(x, z, 'river')) { const p = RIVER[Math.floor(RIVER.length / 2)]; x = p.x + 36; z = p.z + 12; }
      } else if (zoneKey === 'beach') {
        // 20261225a: 해변 지대 — 바다 가장자리 모래사장(수면 바로 위, 바다 반경 부근)
        let okBeach = false;
        for (let t = 0; t < 140; t++) {
          const a = rng() * TAU, d = WORLD.ocean.r - 24 + rng() * 68;
          x = WORLD.ocean.x + Math.cos(a) * d; z = WORLD.ocean.z + Math.sin(a) * d;
          const h = heightAt(x, z);
          if (h > WORLD.waterY + 0.4 && h < WORLD.waterY + 2.2 && Math.hypot(x, z) < WORLD.playRadius - 24) { okBeach = true; break; }
        }
        if (!okBeach) { const p = findLandNear(WORLD.camp.x, WORLD.camp.z + 40, 140); x = p.x; z = p.z; }
      } else {
        const b = zoneKey === 'plains' ? { x: 0, z: 0, r: 640 } : (WORLD[zoneKey] || WORLD.camp);
        const R = zoneKey === 'plains' ? 640 : (b.r || 200) * 0.84;
        for (let t = 0; t < 90; t++) {
          const a = rng() * TAU, r = zoneKey === 'plains' ? 30 + Math.sqrt(rng()) * R : Math.sqrt(rng()) * R;
          x = b.x + Math.cos(a) * r; z = b.z + Math.sin(a) * r;
          if (landOk(x, z, zoneKey)) break;
        }
        if (!landOk(x, z, zoneKey)) { const p = findLandNear(b.x, b.z, 120); x = p.x; z = p.z; }
      }
      const e = makeEntity(sp, x, z, { homeR: sp.water ? 56 : zoneKey === 'sky' ? 46 : zoneKey === 'plains' ? 24 : 17, alt, flying: fly });
      wilds.push(e);
    }
  }
  // 안전망: 야생 스폰 대상 51종(54종 중 하이브리드 3종 제외)이 최소 1개체씩 존재하도록 보정
  const have = new Set(wilds.map((w) => w.sp.id));
  for (const sp of SPECIES_LIST) {
    if (have.has(sp.id)) continue;
    if (HYBRID_SET.has(sp.id)) continue; // 20261226b: 하이브리드 3종은 야생 스폰 제외 — 인큐베이터 부화 전용
    let x = 0, z = 0, alt = 0, fly = false;
    if (sp.water) {
      for (let t = 0; t < 60; t++) { const a = rand(TAU), r = rand(10, WORLD.ocean.deep - 30); x = WORLD.ocean.x + Math.cos(a) * r; z = WORLD.ocean.z + Math.sin(a) * r; if (isDeepWater(x, z)) break; }
    } else if (sp.flySpeed) {
      const a = rand(TAU), r = rand(WORLD.ocean.deep, WORLD.ocean.r + 20); x = WORLD.ocean.x + Math.cos(a) * r; z = WORLD.ocean.z + Math.sin(a) * r; alt = 12; fly = true;
    } else {
      const b = BIOMES[sp.biome] && WORLD[sp.biome] ? WORLD[sp.biome] : WORLD.camp;
      for (let t = 0; t < 60; t++) { const a = rand(TAU), r = rand(6, (b.r || 200) * 0.7); x = b.x + Math.cos(a) * r; z = b.z + Math.sin(a) * r; if (heightAt(x, z) > WORLD.waterY + 0.6 && Math.hypot(x, z) > 16) break; }
      if (heightAt(x, z) < WORLD.waterY + 0.6) { const p = findLandNear(0, 20, 80); x = p.x; z = p.z; }
    }
    const e = makeEntity(sp, x, z, { homeR: sp.water ? 50 : 18, alt, flying: fly });
    wilds.push(e);
  }
  for (const e of wilds) syncEntity(e);
}

/* ── 필드 채집물 ─────────────────────────────────────── */
function makeFishPickup() {
  // 20261225a: 네모네모 블록 생선
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x8fb6cc, roughness: 0.35, metalness: 0.35, flatShading: true });
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.62), m); b.position.y = 0.16; g.add(b);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.28, 0.18), m); tail.position.set(0, 0.16, -0.4); g.add(tail);
  const eyeM = new THREE.MeshStandardMaterial({ color: 0x111111, flatShading: true });
  for (const s of [1, -1]) { const e2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), eyeM); e2.position.set(s * 0.13, 0.2, 0.2); g.add(e2); }
  return g;
}
const PICKUP_KINDS = {
  carrot: { icon: '🥕', name: '당근', add: 2, food: 'plant', make: makeCarrot },
  cabbage: { icon: '🥬', name: '양배추', add: 2, food: 'plant', make: makeCabbage },
  pumpkin: { icon: '🎃', name: '호박', add: 3, food: 'plant', make: makePumpkin },
  berries: { icon: '🍓', name: '야생 열매', add: 2, food: 'plant', make: () => makeBerryBush(0xd9344a) },
  blueberry: { icon: '🫐', name: '블루베리', add: 2, food: 'plant', make: () => makeBerryBush(0x5b4db8) },
  fern: { icon: '🌿', name: '고사리순', add: 2, food: 'plant', make: makeFernShoot },
  avocado: { icon: '🥑', name: '아보카도', add: 3, food: 'plant', make: makeAvocado },
  fish: { icon: '🐟', name: '생선', add: 2, food: 'fish', make: makeFishPickup },
  stone: { icon: '🪨', name: '돌', add: 1, res: 'stone', make: makeStonePickup },
  // 20261226b: 자연 공룡알 둥지 — 자동 줍기 없음. 빈손으로 탭해야 egg_dino 를 준다 (한 번 주우면 2분 뒤 다시 생김)
  egg_dino: { icon: '🥚', name: '공룡알', add: 1, res: 'egg_dino', make: makeDinoEggNest, noAuto: true, respawn: 120 },
};
// 주을 수 있는 작은 돌 (제작 재료)
function makeStonePickup() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x9c988e, roughness: 0.95, flatShading: true });
  const a = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.38), m);
  a.position.y = 0.15; a.rotation.y = 0.4; g.add(a);
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.24), m);
  b.position.set(0.22, 0.1, 0.12); b.rotation.y = 0.9; g.add(b);
  const c = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.17, 0.2), m);
  c.position.set(-0.18, 0.08, -0.14); c.rotation.y = 0.3; g.add(c);
  return g;
}
const BIOME_PICKUPS = {
  plains: [['carrot', 10], ['cabbage', 9], ['pumpkin', 7], ['berries', 7], ['fern', 5], ['avocado', 4], ['egg_dino', 1]],
  jungle: [['fern', 8], ['berries', 9], ['cabbage', 7], ['blueberry', 7], ['avocado', 7], ['pumpkin', 4], ['egg_dino', 1]],
  desert: [['pumpkin', 8], ['carrot', 7], ['avocado', 4], ['egg_dino', 1]],
  snow: [['cabbage', 8], ['carrot', 7], ['blueberry', 7], ['berries', 5], ['egg_dino', 1]],
  beach: [['avocado', 8], ['blueberry', 5], ['fern', 4], ['fish', 10], ['egg_dino', 1]],
  volcano: [['fern', 4], ['carrot', 4], ['egg_dino', 1]],
};
function initPickups() {
  const rng = () => Math.random();
  for (const [bId, list] of Object.entries(BIOME_PICKUPS)) {
    const counts = {};
    for (const [k, n] of list) counts[k] = n;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const cell = WORLD[bId] || WORLD.camp;
    for (let i = 0; i < total; i++) {
      let x = 0, z = 0, ok = false;
      for (let t = 0; t < 40 && !ok; t++) {
        if (bId === 'beach') {
          const a = rand(TAU), d = rand(WORLD.ocean.r - 30, WORLD.ocean.r + 30);
          x = WORLD.ocean.x + Math.cos(a) * d; z = WORLD.ocean.z + Math.sin(a) * d;
          const h = heightAt(x, z);
          ok = h > WORLD.waterY + 0.35 && h < WORLD.waterY + 2.4 && Math.hypot(x, z) < WORLD.playRadius;
        } else {
          const a = rand(TAU), d = Math.sqrt(rng()) * (cell.r || 200) * 0.8;
          x = cell.x + Math.cos(a) * d; z = cell.z + Math.sin(a) * d;
          ok = heightAt(x, z) > WORLD.waterY + 0.5 && Math.hypot(x - 0, z - 4) > 8 && Math.hypot(x, z) < WORLD.playRadius && distOfOcean(x, z) > WORLD.ocean.r - 6;
        }
      }
      if (!ok) { x = rand(-20, 20); z = rand(10, 30); }
      // 종 배정
      let r = Math.floor(rng() * total), kind = list[0][0];
      for (const [k, n] of list) { if (r < n) { kind = k; break; } r -= n; }
      const kd = PICKUP_KINDS[kind];
      const mesh = kd.make();
      mesh.position.set(x, heightAt(x, z) + 0.02, z);
      mesh.rotation.y = rand(TAU);
      scene.add(mesh);
      pickups.push({ kind, mesh, x, z, y: heightAt(x, z), active: true, respawnT: 0, phase: rand(TAU) });
    }
  }
  // 4개는 야영지 근처에 확실히 배치(시작하자마자 채집 가능) — 20261218a: 랜덤 스폰 지점 기준으로 옮길 수 있게 starter 표시
  // 20261226b: 야영지 바로 옆에 공룡알 둥지 1개를 확실히 배치 — 빈손으로 탭해 바로 주울 수 있게
  const near = [['carrot', 5, 11], ['cabbage', -6, 10], ['pumpkin', 9, 3], ['avocado', -9, 16],
    ['egg_dino', -7, 6], ['stone', 3, 9], ['stone', -4, 13], ['stone', 7, 16], ['stone', -7, 7], ['stone', 11, 12]];
  for (const [kind, dx, dz] of near) {
    const p = findLandNear(dx, dz + 4, 10);
    const kd = PICKUP_KINDS[kind];
    const mesh = kd.make();
    mesh.position.set(p.x, heightAt(p.x, p.z) + 0.02, p.z);
    mesh.rotation.y = rand(TAU);
    scene.add(mesh);
    pickups.push({ kind, mesh, x: p.x, z: p.z, y: heightAt(p.x, p.z), active: true, respawnT: 0, phase: rand(TAU), starter: true, ox: dx, oz: dz + 4 });
  }
}
function updatePickups(dt) {
  let collected = null;
  const px = player.pos.x, pz = player.pos.z;
  const CULL2 = 135 * 135;
  for (const p of pickups) {
    if (!p.active) {
      p.respawnT -= dt;
      if (p.respawnT <= 0) {
        // 다시 자라남
        p.active = true; p.mesh.visible = true; p.mesh.scale.setScalar(1);
      }
      continue;
    }
    const d = Math.hypot(p.x - px, p.z - pz);
    const near = d < 135;
    if (p.mesh.visible !== near) p.mesh.visible = near;
    if (!near) continue;
    // 살랑임
    p.mesh.rotation.z = Math.sin(app.time * 1.6 + p.phase) * 0.05;
    p.mesh.position.y = p.y + 0.02 + Math.sin(app.time * 2 + p.phase) * 0.03;
    if (player.riding || app.screen !== 'play') continue;
    if (PICKUP_KINDS[p.kind] && PICKUP_KINDS[p.kind].noAuto) continue; // 20261226b: 공룡알 둥지는 빈손으로 탭해야 획득
    if (d < 2.3 && Math.abs(p.y - player.pos.y) < 4) collected = collected || p;
  }
  if (collected) collectPickup(collected);
}
function collectPickup(p) {
  if (!p || !p.active) return false;
  const kd = PICKUP_KINDS[p.kind];
  const key = kd.res || kd.food || 'plant';
  if (!addInv(key, kd.add)) return false;
  p.active = false; p.mesh.visible = false; p.respawnT = kd.respawn || 42;
  spawnFloat(player.pos.x, player.pos.y + 2.0, player.pos.z, `+${kd.add} ${kd.icon} ${kd.name}`, 'tame');
  if (p.kind === 'egg_dino') toast('🥚 공룡알을 주웠어! 🧬 인큐베이터에서 🧪 혈청과 함께 배양해 보세요', 2.6);
  sfx.bond();
  updateInvHUD();
  if (app.craftOpen) renderCraft();
  if (p.kind === 'egg_dino') saveWorld('egg-pickup');
  return true;
}

/* ── 자원 노드 (나무·바위 부수기) ──────────────────── */
const NODE_KINDS = {
  tree: { name: '나무', icon: '🌳', hp: 60, radius: 1.8, hOff: 2.4, drops: [['wood', 3], ['plant', 1]] },
  rock: { name: '바위', icon: '🪨', hp: 80, radius: 1.5, hOff: 1.1, drops: [['stone', 3]] },
};
const RES_ICON = { wood: '🪵 목재', stone: '🪨 돌', plant: '🥬 채소', meat: '🥩 고기', fish: '🐟 생선', hide: '🟫 가죽', bone: '🦴 뼈', fiber: '🧵 섬유', flint: '🔺 부싯돌', iron: '⚙️ 철광석', crystal: '💎 크리스탈', amber: '🟠 호박석', obsidian: '⬛ 흑요석', feather: '🪶 깃털', claw: '🦷 이빨·발톱' };
function makeNodeMesh(kind) {
  const r = Math.random;
  if (kind === 'rock') {
    const m = makeRock(r, r() < 0.5 ? 'boulder' : r() < 0.6 ? 'slab' : 'spire', r() < 0.5 ? 'gray' : 'warm');
    m.scale.multiplyScalar(1.1 + r() * 0.45);
    return m;
  }
  const k = r();
  return k < 0.4 ? makePine(r, 1.2 + r() * 0.5) : k < 0.78 ? makeBroadleaf(r, 1.15 + r() * 0.45) : makePalm(r, 1.15 + r() * 0.4);
}
function initNodes() {
  const add = (x, z, kind, opts = {}) => {
    const def = NODE_KINDS[kind];
    const g = makeNodeMesh(kind);
    const y = heightAt(x, z);
    g.position.set(x, y - 0.08, z);
    g.rotation.y = rand(TAU);
    scene.add(g);
    // 20261225b: 채집 노드 충돌 반경 — 나무는 줄기, 바위는 클러스터 실제 크기(스케일 반영, 최대 2.8m)
    const colR = kind === 'rock'
      ? Math.min(2.8, ((g.userData && g.userData.colliderR) || 1.2) * (g.scale.x || 1))
      : 0.66;
    const nodeObj = {
      kind, def, group: g, x, z, pos: new THREE.Vector3(x, y, z), hp: def.hp, maxHp: def.hp,
      radius: def.radius, hOff: def.hOff, alive: true, respawnT: 0, shakeT: 0, colR,
      starter: !!opts.starter, ox: opts.ox || 0, oz: opts.oz || 0,
    };
    // 20261226b: 줄기·잎·바위 블록 클러스터 어느 메쉬를 탭해도 해당 노드로 잡히도록 태그
    g.traverse((o) => { if (o.isMesh) o.userData.harvestNode = nodeObj; });
    nodes.push(nodeObj);
  };
  // 시작 지점 주변에 확실히 배치 — 바로 채집해서 제작할 수 있게 (20261218a: 랜덤 스폰 지점 기준으로 재배치 가능)
  const near = [[7, 15, 'tree'], [-9, 17, 'tree'], [11, 8, 'rock'], [-11, 12, 'rock'], [2, 23, 'tree'], [-4, 26, 'rock'], [16, 18, 'tree'], [-16, 20, 'tree']];
  for (const [dx, dz, kind] of near) { const p = findLandNear(dx, dz, 18); add(p.x, p.z, kind, { starter: true, ox: dx, oz: dz }); }
  let tries = 0;
  while (nodes.length < 46 && tries < 500) {
    tries++;
    const a = rand(TAU), d = rand(26, 175);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (heightAt(x, z) < WORLD.waterY + 0.9) continue;
    if (Math.hypot(x, z) > WORLD.playRadius - 20) continue;
    if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 95) continue;
    if (nodes.some((n) => Math.hypot(n.x - x, n.z - z) < 10)) continue;
    add(x, z, Math.random() < 0.55 ? 'tree' : 'rock');
  }
}
function updateNodes(dt) {
  const px = player.pos.x, pz = player.pos.z;
  for (const n of nodes) {
    if (!n.alive) {
      n.respawnT -= dt;
      if (n.respawnT <= 0) { n.alive = true; n.hp = n.maxHp; n.group.visible = true; n.group.rotation.z = 0; }
      continue;
    }
    const far = Math.hypot(n.x - px, n.z - pz) > 150;
    if (n.group.visible === far) n.group.visible = !far;
    if (far) continue;
    if (n.shakeT > 0) {
      n.shakeT = Math.max(0, n.shakeT - dt);
      n.group.rotation.z = Math.sin(app.time * 44) * 0.075 * (n.shakeT / 0.35);
      if (n.shakeT === 0) n.group.rotation.z = 0;
    }
  }
}
// 20261226f: 들고 있는 아이템에 따라 채집 위력이 달라진다 — 맨손 0 / 🪨 바위(기본 도구) 빠름 / 돌도끼 최강 / 철도끼 최상. 전리품 돌(stone)은 제작 재료라 채집 도구가 아니다(0)
function nodeDamage() {
  const h = player.heldItem;
  if (!h) return 0; // 20261226a: 맨손으로는 나무·바위를 캐지 못한다 (0 대미지)
  let mul = 0.55;
  if (h === STARTER_ROCK) mul = 1.6;
  else if (h === 'axe') mul = 2.8;
  else if (h === 'iron_axe') mul = 3.6;
  else if (h === 'stone') return 0; // 20261226f: 돌은 바위·나무 채집으로 얻는 전리품 제작 재료 — 채집 도구로 쓸 수 없다
  else if (h === 'wood_spear' || h === 'iron_sword') mul = 1.1;
  else if (h === 'wood') mul = 0.8;
  return Math.max(4, Math.round(16 * mul));
}
function hitNode(n) {
  if (!n || !n.alive) return false;
  const dmg = nodeDamage();
  // 20261226a: 맨손 차단 — 0 대미지, 안내 토스트(연속 탭 도배 방지 쿨다운)
  if (dmg <= 0) {
    if (app.time > (app.nodeDenyT || 0)) {
      app.nodeDenyT = app.time + 0.9;
      // 20261226f: 돌(전리품 재료)을 들고 캐면 재료 전용 안내 / 맨손이면 맨손 안내
      if (player.heldItem === 'stone') toast('돌은 제작 재료야! 🪨 바위나 🪓 도끼를 들고 캐 줘', 1.8);
      else toast('맨손으로는 못 캐! 🪨 바위나 🪓 돌도끼를 들고 탭해 줘', 1.8);
      sfx.deny();
    }
    return false;
  }
  n.hp = Math.max(0, n.hp - dmg);
  n.shakeT = 0.35;
  sfx.hit();
  spawnFloat(n.pos.x, n.pos.y + n.hOff + 0.5, n.pos.z, '-' + dmg, 'dmg');
  if (n.hp > 0) return true;
  n.alive = false; n.respawnT = 80; n.group.visible = false;
  const held = player.heldItem;
  const bonus = held === 'iron_axe' ? 2 : held === 'axe' ? 1 : 0;
  const got = [];
  for (const [res, base] of n.def.drops) {
    const add = base + (Math.random() < 0.5 ? 1 : 0) + bonus;
    if (addInv(res, add)) got.push(`+${add} ${RES_ICON[res]}`);
    else { got.push('🎒 가득 찼음'); break; }
  }
  // 20261225a: 채집 소재 확률 드랍 — 나무: 섬유·깃털 / 바위: 부싯돌·철광석·크리스탈·호박석·흑요석
  const extras = n.kind === 'tree'
    ? [['fiber', 0.75], ['feather', 0.3], ['hide', 0.12], ['plant', 0.45]]
    : [['flint', 0.6], ['iron', 0.3], ['crystal', 0.14], ['amber', 0.08], ['obsidian', 0.14], ['claw', 0.06], ['bone', 0.08]];
  for (const [res, ch] of extras) {
    if (Math.random() < ch && addInv(res, 1)) got.push(`+1 ${RES_ICON[res]}`);
  }
  spawnRing(n.pos.x, n.pos.y + 0.6, n.pos.z, 0xe0d0a8, 3.6, 0.45);
  toast(`${n.def.icon} ${n.def.name} 파괴! ${got.join(' · ')}`, 2.4);
  sfx.skill('tail');
  updateInvHUD();
  if (app.craftOpen) renderCraft();
  return true;
}
function nodeReach(n) { return 4.6 + n.radius; }

/* ── 20261225a: 아이템 카탈로그 (50종) · 제작 · 장비 · 배낭 ───────────── */
const ITEMS = {
  // 자원·소재 (15)
  meat: { name: '고기', icon: '🥩', cat: 'res', use: '고기를 좋아하는 공룡에게 주기' },
  fish: { name: '생선', icon: '🐟', cat: 'res', use: '생선을 좋아하는 공룡에게 주기' },
  plant: { name: '채소·열매', icon: '🥬', cat: 'res', use: '채소·열매를 좋아하는 공룡에게 주기' },
  wood: { name: '목재', icon: '🪵', cat: 'res', use: '제작 재료 · 공룡을 살짝 밀쳐내기' },
  stone: { name: '돌', icon: '🪨', cat: 'res', use: '바위·나무를 캐서 얻는 전리품 재료 (돌도끼·제작대·안장 등 제작에 사용)' },
  hide: { name: '가죽', icon: '🟫', cat: 'res', use: '가죽 방어구·배낭 재료' },
  bone: { name: '뼈', icon: '🦴', cat: 'res', use: '뼈 도구·방어구 재료' },
  fiber: { name: '섬유', icon: '🧵', cat: 'res', use: '로프·붕대·배낭 재료' },
  flint: { name: '부싯돌', icon: '🔺', cat: 'res', use: '불·돌도구 재료' },
  iron: { name: '철광석', icon: '⚙️', cat: 'res', use: '철 도구·방어구 재료' },
  crystal: { name: '크리스탈', icon: '💎', cat: 'res', use: '고급 장비 재료' },
  amber: { name: '호박석', icon: '🟠', cat: 'res', use: '희귀 제작 재료' },
  obsidian: { name: '흑요석', icon: '⬛', cat: 'res', use: '흑요석 방어구 재료' },
  feather: { name: '깃털', icon: '🪶', cat: 'res', use: '횃불·스캐너·다트 재료' },
  claw: { name: '이빨·발톱', icon: '🦷', cat: 'res', use: '무기·장식 재료' },
  // 먹이·회복·길들이기 (10)
  tonic: { name: '회복약', icon: '🧪', cat: 'food', use: '체력을 가득 회복', recipe: { cost: { plant: 3, stone: 1 } }, consume: 'heal' },
  hi_potion: { name: '고급 회복약', icon: '⚗️', cat: 'food', use: '체력을 가득 회복', recipe: { cost: { tonic: 1, crystal: 1 } }, consume: 'heal' },
  bandage: { name: '붕대', icon: '🩹', cat: 'food', use: '체력 35 회복', recipe: { cost: { fiber: 2, plant: 1 } }, consume: 'heal' },
  narco: { name: '마취 열매', icon: '🌸', cat: 'food', use: '들고 야생 공룡을 탭하면 잠재워 약화 (1회 소모)', recipe: { cost: { plant: 2, feather: 1 } } },
  antidote: { name: '해독제', icon: '💊', cat: 'food', use: '체력 25 회복', recipe: { cost: { plant: 2, flint: 1 } }, consume: 'heal' },
  energy: { name: '에너지 주스', icon: '🥤', cat: 'food', use: '체력 20 회복', recipe: { cost: { plant: 2, amber: 1 } }, consume: 'heal' },
  feed: { name: '특제 사료', icon: '🍖', cat: 'food', use: '모든 공룡이 좋아하는 만능 먹이 (들고 공룡 탭)', recipe: { cost: { plant: 4, wood: 1 } } },
  meat_kibble: { name: '육식 특제 사료', icon: '🍗', cat: 'food', use: '육식 공룡 길들이기·레벨업 (들고 공룡 탭)', recipe: { cost: { meat: 2, bone: 1 } } },
  plant_kibble: { name: '초식 특제 사료', icon: '🥗', cat: 'food', use: '초식 공룡 길들이기·레벨업 (들고 공룡 탭)', recipe: { cost: { plant: 3, fiber: 1 } } },
  fish_kibble: { name: '생선 특제 사료', icon: '🍣', cat: 'food', use: '어식 공룡 길들이기·레벨업 (들고 공룡 탭)', recipe: { cost: { fish: 2, fiber: 1 } } },
  // 도구·무기 (10)
  // 20261226f: 🪨 바위 — 시작 전용 기본 도구. 영구 1개 고정(더 못 얻음·버리기 불가), 제작 재료가 아니다. 전리품 '돌(stone)'과 완전히 별개
  // 20261227b: 나무·바위를 캐고 야생 공룡을 때려 약화시키는 기본 도구(공격력 14 · 초반 약화·길들이기용)
  starter_rock: { name: '바위', icon: '🪨', cat: 'tool', use: '시작 기본 바위 — 영구 1개 고정, 나무·바위를 캐고 공룡을 때려 약화시키는 기본 도구(제작 재료 아님)' },
  axe: { name: '돌도끼', icon: '🪓', cat: 'tool', use: '채집·공격 최강 (나무·바위 +1 보너스, 공룡 약화)', recipe: { cost: { wood: 2, stone: 3 } }, once: true, tool: 2.8 },
  wood_spear: { name: '나무 창', icon: '🔱', cat: 'tool', use: '공룡 약화용 전투 무기', recipe: { cost: { wood: 3, fiber: 1 } }, tool: 1.6 },
  stone_spear: { name: '돌 창', icon: '🗡️', cat: 'tool', use: '공룡 약화·사냥 강화 창', recipe: { cost: { wood: 2, stone: 2, fiber: 1 } }, tool: 2.1 },
  iron_axe: { name: '철 도끼', icon: '⛏️', cat: 'tool', bench: true, use: '채집·공격 최상급 (나무·바위 +2 보너스)', recipe: { cost: { iron: 2, wood: 2 } }, once: true, tool: 3.6 },
  iron_sword: { name: '철 검', icon: '⚔️', cat: 'tool', bench: true, use: '공룡 약화 최강의 근접 무기', recipe: { cost: { iron: 3, bone: 1 } }, tool: 2.8 },
  dart: { name: '마취 다트', icon: '🎯', cat: 'tool', use: '들고 공룡을 탭하면 오래 기절시켜 약화 (1회 소모)', recipe: { cost: { feather: 1, flint: 1, fiber: 1 } }, consumable: true },
  torch: { name: '횃불', icon: '🔥', cat: 'tool', use: '공룡을 불로 약하게 타격', recipe: { cost: { wood: 1, fiber: 1, flint: 1 } }, tool: 0.9 },
  rope: { name: '로프', icon: '🪢', cat: 'tool', use: '길들인 공룡을 탭하면 곁으로 부르기', recipe: { cost: { fiber: 3 } } },
  rod: { name: '낚싯대', icon: '🎣', cat: 'tool', use: '물가에서 생선을 낚아 채집 (제작 재료)', recipe: { cost: { wood: 2, fiber: 2 } } },
  // 20261226b: 유전자 공학 — 빈 주사기로 공룡을 탭하면 그 공룡의 혈청 주사기로 변한다 (빈 주사기 1개 소모)
  syringe: { name: '빈 주사기', icon: '💉', cat: 'tool', bench: true, use: '들고 일반 공룡을 탭해 혈청 주사기로 채취 — 🦖 티렉스 · 랩터 (야생·길들인 동료 모두, 하이브리드 공룡은 불가)', recipe: { cost: { wood: 2, iron: 1, flint: 1 } } },
  // 안장·특수 (4)
  // 20261226f: 🔨 제작대 — 휴대 메뉴에서 누구나 만들 수 있고, 땅에 설치해 탭하거나 7m 안에서 🔨를 열면 고급 레시피가 열린다
  workbench: { name: '제작대', icon: '🔨', cat: 'special', use: '들고 땅을 탭해 설치 — 탭하거나 7m 안에서 🔨 제작을 열면 모든 고급 레시피가 열려!', recipe: { cost: { wood: 3, stone: 2 } } },
  saddle: { name: '안장', icon: '🐴', cat: 'special', bench: true, use: '길들인 공룡에게 장착 → 탑승', recipe: { cost: { wood: 3, stone: 2 } } },
  pro_saddle: { name: '고급 강철 안장', icon: '🏇', cat: 'special', bench: true, use: '튼튼한 강철 안장 — 소지 중 탑승 데미지 20% 감소', recipe: { cost: { iron: 3, hide: 2 } } },
  scanner: { name: '쥬라기 스캐너', icon: '📡', cat: 'special', bench: true, use: '들고 공룡을 탭해 상태·약화·길들이기를 스캔', recipe: { cost: { crystal: 1, iron: 1, feather: 1 } } },
  campfire: { name: '모닥불', icon: '🏕️', cat: 'special', use: '사용하면 체력 30 회복', recipe: { cost: { wood: 2, flint: 1 } }, consume: 'heal' },
  // 20261226c: 혈청 주사기 — 제작 불가! 💉 빈 주사기를 들고 일반 공룡을 탭하면 그 공룡 이름의 고유 혈청(serum_<종>)을 얻는다
  //   아래 ITEMS 정의 직후에 비-하이브리드 51종 전체의 혈청이 자동 등록된다 (하이브리드 3종·serum_indo·serum_dino 없음)
  // 20261226b: 자연 공룡알(둥지에서 빈손 탭으로 획득)과 인큐베이터 배양 결과물인 하이브리드 알 3종
  egg_dino: { name: '공룡알', icon: '🥚', cat: 'res', use: '🧬 인큐베이터 배양 재료 (자연 둥지에서 빈손으로 탭해 획득)' },
  egg_indominus: { name: '인도미누스 알', icon: '🥚', cat: 'special', use: '들고 땅을 탭해 설치 — 30분 뒤 인도미누스 렉스로 부화!' },
  egg_indoraptor: { name: '인도랩터 알', icon: '🥚', cat: 'special', use: '들고 땅을 탭해 설치 — 30분 뒤 인도랩터로 부화!' },
  egg_scorpios: { name: '스콜피오스 알', icon: '🥚', cat: 'special', use: '들고 땅을 탭해 설치 — 30분 뒤 스콜피오스 렉스로 부화!' },
  incubator: { name: '인큐베이터', icon: '🥚', cat: 'special', once: true, bench: true, use: '🧬 인큐베이터 탭에서 🥚 공룡알 + 🧪 혈청으로 하이브리드 알을 배양 (60초)', recipe: { cost: { iron: 3, crystal: 1, amber: 1, wood: 3, stone: 2 } } },
  // 방어구 (9)
  leather_helm: { name: '가죽 투구', icon: '🪖', cat: 'armor', slot: 'helm', defense: 2, bench: true, use: '방어력 +2', recipe: { cost: { hide: 2, fiber: 1 } } },
  bone_helm: { name: '뼈 투구', icon: '💀', cat: 'armor', slot: 'helm', defense: 4, bench: true, use: '방어력 +4', recipe: { cost: { bone: 2, hide: 1 } } },
  iron_helm: { name: '철 투구', icon: '⛑️', cat: 'armor', slot: 'helm', defense: 6, bench: true, use: '방어력 +6', recipe: { cost: { iron: 2, hide: 1 } } },
  leather_armor: { name: '가죽 갑옷', icon: '🦺', cat: 'armor', slot: 'chest', defense: 4, bench: true, use: '방어력 +4', recipe: { cost: { hide: 3, fiber: 2 } } },
  bone_armor: { name: '뼈 갑옷', icon: '🦴', cat: 'armor', slot: 'chest', defense: 7, bench: true, use: '방어력 +7', recipe: { cost: { bone: 3, hide: 2 } } },
  iron_armor: { name: '철 갑옷', icon: '🛡️', cat: 'armor', slot: 'chest', defense: 12, bench: true, use: '방어력 +12', recipe: { cost: { iron: 4, hide: 2 } } },
  obsidian_armor: { name: '흑요석 갑옷', icon: '⬛', cat: 'armor', slot: 'chest', defense: 18, bench: true, use: '방어력 +18', recipe: { cost: { obsidian: 3, iron: 2 } } },
  leather_boots: { name: '가죽 부츠', icon: '🥾', cat: 'armor', slot: 'boots', defense: 2, bench: true, use: '방어력 +2', recipe: { cost: { hide: 2, fiber: 1 } } },
  iron_boots: { name: '철 부츠', icon: '⛸️', cat: 'armor', slot: 'boots', defense: 5, bench: true, use: '방어력 +5', recipe: { cost: { iron: 2, hide: 1 } } },
  // 배낭 (3)
  // 20261227b: 기본 가방 60에 맞춰 배낭 보너스 상향 — +30/+60/+100 ⇒ 90/120/160
  small_pack: { name: '작은 가죽 배낭', icon: '🎒', cat: 'pack', pack: 30, bench: true, use: '가방 한도 +30', recipe: { cost: { hide: 2, fiber: 2 } } },
  explorer_pack: { name: '탐험가 배낭', icon: '🧳', cat: 'pack', pack: 60, bench: true, use: '가방 한도 +60', recipe: { cost: { hide: 3, fiber: 3, iron: 1 } } },
  mega_pack: { name: '쥬라기 대형 배낭', icon: '🎒', cat: 'pack', pack: 100, bench: true, use: '가방 한도 +100', recipe: { cost: { hide: 4, iron: 2, crystal: 1 } } },
};
/* ── 20261226c: 고유 혈청 51종 자동 등록 — 모든 비-하이브리드 공룡은 자기 이름의 혈청을 가진다 ──
   serum_<종> / "${sp.name} 혈청" · 예외: rex→serum_rex '티렉스 혈청', raptor→serum_raptor '랩터 혈청', carnotaurus→serum_carno '카르노타우루스 혈청'
   하이브리드 3종(indominus·indoraptor·scorpios)은 혈청이 없다 */
const HYBRID_SPECIES = ['indominus', 'indoraptor', 'scorpios'];
function serumIdOf(speciesId) {
  if (!speciesId || HYBRID_SPECIES.includes(speciesId) || !SPECIES[speciesId]) return null;
  return speciesId === 'carnotaurus' ? 'serum_carno' : `serum_${speciesId}`;
}
function serumNameOf(sp, sid) {
  if (sid === 'serum_rex') return '티렉스 혈청';
  if (sid === 'serum_raptor') return '랩터 혈청';
  return `${sp.name} 혈청`;
}
const SERUM_IDS = [];
for (const sp of SPECIES_LIST) {
  const sid = serumIdOf(sp.id);
  if (!sid) continue;
  if (!SERUM_IDS.includes(sid)) SERUM_IDS.push(sid);
  if (!ITEMS[sid]) {
    ITEMS[sid] = {
      name: serumNameOf(sp, sid), icon: '🧪', cat: 'special',
      use: `🥚 인큐베이터 배양 재료 — 티렉스 혈청 필수 + 다른 공룡 혈청 1 (${sp.name}에게서 채취 — 야생·길들인 동료 모두)`,
    };
  }
}
// 인도미누스/인도랩터/스콜피오스의 알은 서로 섞어서는 안 된다 — 하이브리드 종 이름의 혈청은 목록에 없다
const OTHER_SERUMS = SERUM_IDS.filter((id) => id !== 'serum_rex');
const CAT_LABEL = { res: '🪨 자원·소재', food: '🍖 먹이·약', tool: '🛠️ 도구·무기', armor: '🛡️ 방어구', pack: '🎒 배낭', special: '✨ 안장·특수·유전' };
const CAT_ORDER = ['res', 'food', 'tool', 'armor', 'pack', 'special'];
// 20261227b: 🎒 기본 인벤토리 용량 30 → 60 (2배 확대). 배낭 착용 시 90 / 120 / 160
const BASE_BAG = 60;
const RES_NAME = { wood: '🪵 목재', stone: '🪨 돌', plant: '🥬 채소', meat: '🥩 고기', fish: '🐟 생선', hide: '🟫 가죽', bone: '🦴 뼈', fiber: '🧵 섬유', flint: '🔺 부싯돌', iron: '⚙️ 철광석', crystal: '💎 크리스탈', amber: '🟠 호박석', obsidian: '⬛ 흑요석', feather: '🪶 깃털', claw: '🦷 이빨·발톱' };
const RECIPES = Object.entries(ITEMS).filter(([, it]) => it.recipe).map(([id, it]) => ({ id, icon: it.icon, name: it.name, desc: it.use, cost: it.recipe.cost, once: !!it.once, cat: it.cat, bench: !!it.bench }));
function invCount(id) { if (id === 'saddle') return app.craft.saddle || 0; if (id === 'axe') return app.craft.axe || 0; if (id === 'incubator') return app.craft.incubator || 0; return player.inv[id] || 0; }
function bagCap() { const p = player.equip && player.equip.pack; return BASE_BAG + (p && ITEMS[p] && ITEMS[p].pack ? ITEMS[p].pack : 0); }
function bagUsed() { let n = 0; for (const k of Object.keys(player.inv)) n += Math.max(0, player.inv[k] || 0); return n; }
function toastBagFull() { toast('🎒 가방이 가득 찼어! 배낭을 만들어 착용해 봐', 2.2); sfx.deny(); }
function addInv(id, n = 1, silent = false) {
  if (!ITEMS[id]) return false;
  // 20261226f: 시작 기본 바위는 시작 지급 1개 고정 — 채집·드랍·줍기·제작·상자 등 어떤 경로로도 더 줄 수 없다
  if (id === STARTER_ROCK) return false;
  if (bagUsed() + n > bagCap()) { if (!silent) toastBagFull(); return false; }
  const had = player.inv[id] || 0;
  player.inv[id] = had + n;
  if (had <= 0) hotbarAutoAdd(id); // 20261226a: 처음 얻은 들 수 있는 아이템은 핫바 빈 자리로 자동으로
  return true;
}
/* ── 20261226f: 🔨 설치형 제작대(bench) — 고급 레시피 해금 규칙 ─────────────────
   · 휴대 제작(상단 🔨 버튼): 제작대·돌도끼·기본 먹이·기본 회복약 등 생존 기초템은 언제든 가능
   · 고급 장비류(bench: true): 설치된 제작대를 탭(제작대 모드)하거나 제작대 7m 이내에서 🔨를 열어야 해금 */
const WORKBENCH_RANGE = 7;      // 제작대 7m 이내에서 🔨를 열면 모든 고급 레시피 해금
const WORKBENCH_TAP_REACH = 9;  // 설치된 제작대를 탭할 수 있는 거리
const WORKBENCH_COLL_R = 1.25;  // 설치된 3D 제작대의 원-원 충돌 반지름
const PLACE_BENCH_DIST = 2.8;   // 플레이어 앞 약 2.6~3.0m 지점에 설치 (설치한 사람도 끼이지 않게)
const BENCH_LOCK_MSG = '🔨 제작대를 설치하고 탭하거나 가까이 가야 만들 수 있어!';
const placedWorkbenches = [];
function workbenchNearest(maxDist = Infinity) {
  let best = null, bd = maxDist;
  for (const wb of placedWorkbenches) {
    const d = Math.hypot(wb.x - player.pos.x, wb.z - player.pos.z);
    if (d <= bd) { bd = d; best = wb; }
  }
  return best;
}
function benchState() {
  if (app.craftBenchId != null) {
    const wb = placedWorkbenches.find((w) => w.uid === app.craftBenchId);
    if (wb) return { unlocked: true, via: 'tap', wb };
    app.craftBenchId = null;
  }
  const near = workbenchNearest(WORKBENCH_RANGE);
  if (near) return { unlocked: true, via: 'near', wb: near };
  return { unlocked: false, via: null, wb: null };
}
function benchUnlocked() { return benchState().unlocked; }
function addPlacedWorkbench(x, z, opts = {}) {
  if (!isFinite(x) || !isFinite(z)) return null;
  const y = heightAt(x, z);
  const mesh = makeWorkbench();
  const uid = app.uid++;
  mesh.position.set(x, y, z);
  mesh.rotation.y = isFinite(opts.rot) ? opts.rot : 0;
  mesh.traverse((o) => { o.userData.workbenchId = uid; });
  mesh.userData.workbenchId = uid;
  scene.add(mesh);
  const collider = { x, z, r: WORKBENCH_COLL_R, kind: 'workbench', active: true, workbench: true, wbUid: uid };
  if (world && world.colliders) world.colliders.push(collider);
  addColliderToGrid(collider);
  const wb = {
    uid, x, z, y, mesh, group: mesh, collider, pos: new THREE.Vector3(x, y, z),
    by: opts.by || '', remote: !!opts.remote, at: isFinite(opts.at) ? opts.at : Date.now(),
  };
  placedWorkbenches.push(wb);
  return wb;
}
function clearPlacedWorkbenches() {
  for (const wb of placedWorkbenches) {
    if (wb.mesh) scene.remove(wb.mesh);
    if (wb.collider) {
      wb.collider.active = false;
      if (world && world.colliders) { const i = world.colliders.indexOf(wb.collider); if (i >= 0) world.colliders.splice(i, 1); }
    }
  }
  placedWorkbenches.length = 0;
  app.craftBenchId = null;
}
function workbenchSpotFree(x, z) {
  if (!isFinite(x) || !isFinite(z)) return false;
  if (heightAt(x, z) < WORLD.waterY + 0.25) return false;
  if (Math.hypot(x, z) > WORLD.playRadius - 2) return false;
  if (!isFreeSpot(x, z, WORKBENCH_COLL_R + 0.15)) return false; // 나무·바위·다른 제작대·채집 노드와 겹치지 않게
  if (placedEggs.some((pg) => Math.hypot(pg.x - x, pg.z - z) < 2.4)) return false;
  if (Math.hypot(player.pos.x - x, player.pos.z - z) < WORKBENCH_COLL_R + walkCollR + 0.25) return false; // 설치한 사람이 끼지 않게
  return true;
}
function placeHeldWorkbenchAt(x, z, opts = {}) {
  if ((player.inv.workbench || 0) <= 0) return null;
  if (!isFinite(opts.rot)) opts = { ...opts, rot: Math.atan2(player.pos.x - x, player.pos.z - z) };
  const wb = addPlacedWorkbench(x, z, { ...opts, by: opts.by || (net ? net.name : '') });
  if (!wb) return null;
  player.inv.workbench--;
  spawnRing(wb.x, wb.y + 0.3, wb.z, 0xffd27a, 4.2, 0.6);
  spawnFloat(wb.x, wb.y + 2.2, wb.z, '🔨 제작대 설치!', 'info');
  toast('🔨 제작대 설치! 탭하거나 7m 안에서 🔨 제작을 열면 모든 고급 레시피가 열려요', 3.0);
  sfx.bond();
  updateInvHUD(); if (app.craftOpen) renderCraft();
  saveWorld('place-workbench');
  if (net && net.room && !opts.remote) net.sendWorkbenchPlaced(wb.x, wb.z);
  return wb;
}
// 제작대를 손에 들고 빈 땅을 탭하면 플레이어 앞 2.8m의 안전한 지면에 설치 (설치한 사람이 충돌체에 끼지 않는 거리)
function tryPlaceHeldWorkbenchAt(cx, cy) {
  if (player.heldItem !== 'workbench' || (player.inv.workbench || 0) <= 0) return false;
  const gp = groundPointFromScreen(cx, cy);
  if (!gp) { toast('🔨 제작대를 놓을 땅을 찾지 못했어요', 1.8); sfx.deny(); return false; }
  let dx = gp.x - player.pos.x, dz = gp.z - player.pos.z;
  let d = Math.hypot(dx, dz);
  if (d < 0.6) { dx = Math.sin(player.yaw); dz = Math.cos(player.yaw); d = 1; }
  const baseAng = Math.atan2(dx / d, dz / d);
  // 탭한 방향을 우선으로 ±15°·±30°·±45°·±60°로 살짝 틀어 보며 빈 지면을 찾는다
  const tries = [0, 0.26, -0.26, 0.52, -0.52, 0.78, -0.78, 1.05, -1.05];
  for (const off of tries) {
    const a = baseAng + off;
    const r = PLACE_BENCH_DIST * (Math.abs(off) > 0.6 ? 0.95 : 1);
    const tx = player.pos.x + Math.sin(a) * r, tz = player.pos.z + Math.cos(a) * r;
    if (!workbenchSpotFree(tx, tz)) continue;
    player.yaw = a;
    return !!placeHeldWorkbenchAt(tx, tz, { rot: a + Math.PI / 2 });
  }
  if (heightAt(gp.x, gp.z) < WORLD.waterY + 0.25) toast('🔨 물속에는 제작대를 설치할 수 없어요! 땅을 탭해 주세요', 2.2);
  else toast('🔨 여기엔 제작대를 설치할 공간이 없어요! 살짝 다른 곳을 탭해 보세요', 2.2);
  sfx.deny();
  return false;
}
function canCraft(r) { return Object.entries(r.cost).every(([k, v]) => invCount(k) >= v); }
function craftItem(id) {
  const r = RECIPES.find((x) => x.id === id);
  if (!r) return false;
  if (r.bench && !benchUnlocked()) { toast(BENCH_LOCK_MSG, 2.4); sfx.deny(); return false; }
  if (r.once && app.craft[id] > 0) { toast(`${r.icon} ${r.name}은(는) 이미 가지고 있어요`, 1.8); sfx.deny(); return false; }
  if (!canCraft(r)) { toast('재료가 부족해요! 🪨 바위를 들고 🌳 나무·🪨 바위를 캐 보세요', 2.4); sfx.deny(); return false; }
  for (const [k, v] of Object.entries(r.cost)) { if (k === 'saddle') app.craft.saddle -= v; else if (k === 'axe') app.craft.axe = 0; else player.inv[k] = (player.inv[k] || 0) - v; }
  if (id === 'saddle') { app.craft.saddle++; hotbarAutoAdd('saddle'); toast('🐴 공룡 안장 완성! 길들인 공룡에게 씌워 탑승하세요', 2.6); }
  else if (id === 'axe') { app.craft.axe = 1; player.inv.axe = 1; hotbarAutoAdd('axe'); toast('🪓 돌도끼 완성! 들고 나무·바위 캐기·공룡 약화에 쓰세요', 2.6); }
  else if (id === 'incubator') { app.craft.incubator = 1; toast('🥚 인큐베이터 완성! 🧬 인큐베이터 탭에서 🥚 공룡알 + 🧪 혈청으로 하이브리드 알을 배양해 보세요', 2.8); }
  else { player.inv[id] = (player.inv[id] || 0) + 1; hotbarAutoAdd(id); toast(`${r.icon} ${r.name} 완성! ${ITEMS[id].use || ''}`, 2.2); }
  sfx.tame();
  updateInvHUD();
  renderCraft();
  saveWorld('craft');
  return true;
}
function openCraft(tab, opts = {}) {
  app.craftOpen = true;
  // 20261226f: 설치된 제작대를 탭해 열면 제작대 모드(그 제작대 전용 해금). 상단 🔨로 열면 null → 7m 이내 제작대 자동 인식
  app.craftBenchId = opts.workbench ? opts.workbench.uid : null;
  if (tab) app.craftTab = tab;
  if (tab === 'bag') app.bagSel = null; // 20261226f: 가방을 새로 열면 선택 초기화
  renderCraft();
  dom.craftPanel.classList.remove('hidden');
  sfx.open();
}
function closeCraft() {
  app.craftOpen = false;
  app.craftBenchId = null;
  app.bagSel = null;
  dom.craftPanel.classList.add('hidden');
}
function costHtml(cost) {
  return Object.entries(cost).map(([k, v]) => `<i class="${invCount(k) >= v ? 'ok' : 'lack'}">${RES_NAME[k] || (ITEMS[k] ? ITEMS[k].name : k)} ${invCount(k)}/${v}</i>`).join('');
}
function renderCraft() {
  if (!dom.craftList) return;
  if (dom.craftTabs) for (const b of dom.craftTabs.querySelectorAll('.ctab')) b.classList.toggle('active', b.dataset.tab === app.craftTab);
  if (dom.craftRes) {
    dom.craftRes.innerHTML = `<span>🎒 <b>${bagUsed()}/${bagCap()}</b></span><span>🛡️ DEF <b>${playerDefense()}</b></span><span>🪵 <b>${player.inv.wood || 0}</b></span><span>🪨 <b>${player.inv.stone || 0}</b></span><span>🥬 <b>${player.inv.plant || 0}</b></span><span>🐴 <b>${app.craft.saddle || 0}</b></span>`;
  }
  if (app.craftTab === 'bag') { dom.craftList.classList.add('hidden'); if (dom.incubatorList) dom.incubatorList.classList.add('hidden'); renderBag(); return; }
  if (app.craftTab === 'incubator') { dom.craftList.classList.add('hidden'); if (dom.bagList) dom.bagList.classList.add('hidden'); renderIncubator(); return; }
  dom.craftList.classList.remove('hidden');
  if (dom.bagList) dom.bagList.classList.add('hidden');
  if (dom.incubatorList) dom.incubatorList.classList.add('hidden');
  // 20261226f: 제작대 모드 / 근처 제작대 해금 상태를 맨 위 배너로 알린다
  const bs = benchState();
  const bsKey = `${bs.unlocked ? 1 : 0}|${bs.via || ''}|${player.inv.workbench || 0}|${player.inv.wood || 0}|${player.inv.stone || 0}|${app.craft.incubator || 0}`;
  app.craftBenchKey = bsKey;
  let html = '';
  if (bs.unlocked) {
    const nearTxt = bs.via === 'tap' ? '제작대를 탭해 열었어!' : '근처 제작대(7m 이내)를 쓰는 중이야!';
    html += `<div class="wb-banner unlocked" data-wb="unlocked"><div class="wb-head"><b>🔨 제작대 사용 중</b><span>${nearTxt} 모든 고급 레시피가 열렸어!</span></div></div>`;
  } else {
    // 막히지 않도록 제작대 만드는 버튼을 가장 위에 잘 보이게 둔다
    const wr = RECIPES.find((r) => r.id === 'workbench');
    const wOwned = wr.once && app.craft.workbench > 0;
    const wHas = invCount('workbench');
    const wBtn = `<button type="button" class="wb-go" data-craft="workbench" ${canCraft(wr) ? '' : 'disabled'}>🔨 만들기</button>`;
    html += `<div class="wb-banner locked" data-wb="locked"><div class="wb-head"><b>🔒 고급 레시피는 제작대가 필요해</b><span>${BENCH_LOCK_MSG}</span></div>`
      + `<div class="craft-item wb-make"><span class="ci-em">${wr.icon}</span><div class="ci-nm"><b>${wr.name} 만들기${wHas > 0 ? ` <b>×${wHas}</b>` : ''}</b><span>들고 땅을 탭해 설치 → 탭하거나 가까이 가면 모든 고급 레시피가 열려!</span><div class="ci-cost">${costHtml(wr.cost)}</div></div>${wBtn}</div></div>`;
  }
  for (const cat of CAT_ORDER) {
    const rows = RECIPES.filter((r) => r.cat === cat && (bs.unlocked || r.id !== 'workbench'));
    if (!rows.length) continue;
    html += `<div class="craft-cat">${CAT_LABEL[cat]}</div>`;
    for (const r of rows) {
      const owned = r.once && app.craft[r.id] > 0;
      const has = invCount(r.id);
      const locked = !!r.bench && !bs.unlocked;
      const btn = owned ? '<button type="button" disabled>보유 중</button>'
        : locked ? '<button type="button" disabled data-locked="bench">🔒 제작대 필요</button>'
          : `<button type="button" data-craft="${r.id}" ${canCraft(r) ? '' : 'disabled'}>만들기</button>`;
      const extra = has > 0 ? ` <b>×${has}</b>` : '';
      const lockRow = locked ? `<div class="ci-cost"><i class="lock">🔒 제작대를 설치하고 탭하거나 가까이 가야 만들 수 있어!</i></div>` : '';
      html += `<div class="craft-item${owned ? ' owned' : ''}${locked ? ' locked' : ''}${r.id === 'workbench' ? ' wb-item' : ''}"><span class="ci-em">${r.icon}</span><div class="ci-nm"><b>${r.name}${extra}</b><span>${r.desc}</span><div class="ci-cost">${costHtml(r.cost)}</div>${lockRow}</div>${btn}</div>`;
    }
  }
  dom.craftList.innerHTML = html;
  dom.craftList.querySelectorAll('button[data-craft]').forEach((btn) => {
    btn.addEventListener('click', (ev) => { ev.preventDefault(); craftItem(btn.dataset.craft); });
  });
}
/* ── 20261226f: 🎒 가방·장비 탭 — 마인크래프트풍 5열 칸 그리드 + 오른쪽 세로 장비 5칸 ──────────────
   왼쪽: 정사각형 슬롯 그리드(5열, 가방 용량에 맞춰 행 자동 증가 · 최소 30칸 ≥ 22칸 · 20261227b 기본 60칸=12행). 칸 탭 → 선택 강조 + 아래 선택 아이템 바
   오른쪽: 세로 1열 장비 슬롯 5칸 — 투구(helm) · 갑옷(chest) · 바지(legs = 준비 중 표시) · 부츠(boots) · 배낭/방패(pack) */
const BAG_EQ_SLOTS = [
  ['helm', '투구', '<path d="M4 12a8 8 0 0 1 16 0v4h-4v-3h-2v3H10v-3H8v3H4z"/>'],
  ['chest', '갑옷', '<path d="M8 4l4 2 4-2 4 3-2 5-2-1v9H8v-9l-2 1-2-5z"/>'],
  ['legs', '바지', '<path d="M7 4h10v16h-4v-8h-2v8H7z"/>'],
  ['boots', '부츠', '<path d="M5 5h4v11h2v3H5z M13 5h4v11h2v3h-6z"/>'],
  ['pack', '배낭', '<path d="M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6z"/>'],
];
// 20261227b: 5열 그리드 칸 수 = max(30, ceil(용량/5)×5) — 기본 60칸이면 12행 × 5열 = 60칸
function bagSlotCount() { return Math.max(30, Math.ceil(Math.max(bagCap(), 22) / 5) * 5); }
function renderBag() {
  if (dom.craftList) dom.craftList.classList.add('hidden');
  if (!dom.bagList) return;
  dom.bagList.classList.remove('hidden');
  const eq = player.equip;
  if (app.bagSel && (!ITEMS[app.bagSel] || invCount(app.bagSel) <= 0)) app.bagSel = null;
  const owned = [];
  for (const cat of CAT_ORDER) {
    for (const [id, it] of Object.entries(ITEMS)) {
      if (it.cat !== cat) continue;
      const n = invCount(id);
      if (n <= 0) continue;
      if (it.slot && eq[it.slot] === id) continue;
      if (it.pack && eq.pack === id) continue;
      owned.push([id, it, n]);
    }
  }
  const slotCount = bagSlotCount();
  let html = `<div class="bag-meta">🎒 소지량 <b>${bagUsed()} / ${bagCap()}</b> · 🛡️ 방어력 <b>${playerDefense()}</b> · 📦 칸 <b>${owned.length}/${slotCount}</b></div>`;
  html += '<div class="bag-main"><div class="bag-grid" role="listbox" aria-label="가방 칸">';
  for (let i = 0; i < slotCount; i++) {
    const row = owned[i];
    if (!row) { html += '<div class="bag-cell empty" aria-hidden="true"></div>'; continue; }
    const [id, it, n] = row;
    const sel = app.bagSel === id;
    const hotIdx = player.hotbar.indexOf(id);
    const cls = 'bag-cell' + (sel ? ' sel' : '') + (it.cat === 'tool' ? ' tool' : '') + (id === STARTER_ROCK ? ' starter' : '');
    const label = `${it.name} ${n}개` + (id === STARTER_ROCK ? ' (시작 도구 · 고정)' : '');
    html += `<button type="button" class="${cls}" data-bagsel="${id}" role="option" aria-selected="${sel ? 'true' : 'false'}" aria-label="${label}" title="${it.name}">`
      + `<span class="bc-ico">${it.icon}</span><b class="bc-num">${n}</b>`
      + (hotIdx >= 0 ? `<span class="bc-hot" aria-hidden="true">${hotIdx + 1}</span>` : '')
      + `</button>`;
  }
  html += '</div><div class="bag-equip" aria-label="장비 슬롯">';
  for (const [slot, label, svg] of BAG_EQ_SLOTS) {
    const id = slot === 'legs' ? null : eq[slot];
    const it = id && ITEMS[id] ? ITEMS[id] : null;
    const cls = 'bag-eq-slot' + (it ? ' on' : '') + (slot === 'legs' ? ' locked' : '');
    const aria = slot === 'legs' ? '바지 (준비 중)' : `${label}${it ? ' — ' + it.name + ' (탭해서 해제)' : ' — 비어 있음'}`;
    html += `<button type="button" class="${cls}" data-eqslot="${slot}" aria-label="${aria}" title="${aria}">`
      + (it ? `<span class="beq-ico">${it.icon}</span>` : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${svg}</svg>`)
      + `</button>`;
  }
  html += '</div></div>';
  // 선택 아이템 바 — 이름·설명 + 원터치 액션 버튼(핫바로 이동 / 핫바에서 빼기 / 장착 / 사용 / 손에 들기 / 🗑️ 버리기)
  const selId = app.bagSel;
  if (selId && ITEMS[selId] && invCount(selId) > 0) {
    const it = ITEMS[selId], n = invCount(selId);
    let acts = '';
    if (it.slot) acts += `<button type="button" class="bsb-btn equip" data-equip="${selId}">장착</button>`;
    if (it.pack) acts += `<button type="button" class="bsb-btn equip" data-equip="${selId}">착용</button>`;
    if (it.consume) acts += `<button type="button" class="bsb-btn" data-use="${selId}">사용</button>`;
    if (isHeldKind(selId) && selId !== STARTER_ROCK) {
      if (!player.hotbar.includes(selId)) acts += `<button type="button" class="bsb-btn hot" data-tohot="${selId}">핫바로 이동</button>`;
      else acts += `<button type="button" class="bsb-btn" data-putbag="${player.hotbar.indexOf(selId)}">핫바에서 빼기</button>`;
      acts += `<button type="button" class="bsb-btn ghost" data-hold="${selId}">${player.heldItem === selId ? '내려놓기' : '손에 들기'}</button>`;
    }
    // 20261227b: 🗑️ 버리기 — 🪨 바위(starter_rock)는 시작 기본 도구라 버튼 자체를 띄우지 않는다 (함수 dropInv도 차단)
    if (selId === STARTER_ROCK) {
      acts += `<span class="bsb-fix">🔒 시작 도구 · 영구 1개 고정<br>(버릴 수 없어)</span>`;
    } else if (n > 1) {
      acts += `<button type="button" class="bsb-btn drop" data-drop="${selId}" data-dropqty="1">🗑️ 1개 버리기</button>`;
      acts += `<button type="button" class="bsb-btn drop all" data-drop="${selId}" data-dropqty="${n}">전부 버리기</button>`;
    } else {
      acts += `<button type="button" class="bsb-btn drop" data-drop="${selId}" data-dropqty="1">🗑️ 버리기</button>`;
    }
    html += `<div class="bag-selbar on" data-selid="${selId}"><span class="bsb-ico">${it.icon}</span><div class="bsb-info"><b>${it.name} ×${n}</b><span>${it.use || ''}</span></div><div class="bsb-acts">${acts}</div></div>`;
  } else {
    html += `<div class="bag-selbar"><span class="bsb-hint">👆 가방 칸을 탭하면 이름·설명과 행동 버튼(핫바로 이동 · 핫바에서 빼기 · 장착 · 사용 · 버리기)이 여기 표시돼!</span></div>`;
  }
  const keepScroll = dom.bagList.scrollTop;
  dom.bagList.innerHTML = html;
  dom.bagList.scrollTop = keepScroll;
  // 칸 탭 → 선택 강조(다시 탭하면 해제)
  dom.bagList.querySelectorAll('.bag-cell[data-bagsel]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.preventDefault();
    const id = b.dataset.bagsel;
    app.bagSel = app.bagSel === id ? null : id;
    sfx.click();
    renderBag();
  }));
  // 장비 칸 탭 → 장착 중이면 해제 / 빈 칸이면 선택한 아이템 장착 / 바지는 준비 중 안내
  dom.bagList.querySelectorAll('.bag-eq-slot[data-eqslot]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.preventDefault();
    const slot = b.dataset.eqslot;
    if (slot === 'legs') { toast('👖 바지 칸은 아직 준비 중이야! 투구·갑옷·부츠·배낭을 써 봐', 2.0); sfx.deny(); return; }
    if (player.equip[slot]) { unequipSlot(slot); return; }
    const sel = app.bagSel ? ITEMS[app.bagSel] : null;
    if (sel && ((slot === 'pack' && sel.pack) || sel.slot === slot)) { equipSlotItem(app.bagSel); return; }
    toast('🎒 장비를 장착하려면 가방 칸에서 아이템을 먼저 탭해 선택해 줘', 1.8); sfx.deny();
  }));
  // 선택 아이템 바의 원터치 액션 버튼
  dom.bagList.querySelectorAll('.bag-selbar button[data-equip]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); equipSlotItem(b.dataset.equip); }));
  dom.bagList.querySelectorAll('.bag-selbar button[data-use]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); useItem(b.dataset.use); }));
  dom.bagList.querySelectorAll('.bag-selbar button[data-hold]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); equipItem(b.dataset.hold); renderCraft(); }));
  dom.bagList.querySelectorAll('.bag-selbar button[data-tohot]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); takeFromBagToHotbar(b.dataset.tohot); }));
  dom.bagList.querySelectorAll('.bag-selbar button[data-putbag]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); putHotbarInBag(+b.dataset.putbag); }));
  dom.bagList.querySelectorAll('.bag-selbar button[data-drop]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); dropInv(b.dataset.drop, +b.dataset.dropqty || 1); }));
}
/* ── 20261226b: 🧬 인큐베이터 — 혈청 채취 → 알+혈청 배양(60초) → 알 수령 → 바닥 설치(30분) → 부화 ─────────
   흐름: 🔨 빈 주사기 제작 → 💉 들고 자연(야생) 공룡 탭(빈 주사기 1개 → 혈청 주사기 1개)
        → 🥚 자연 둥지 공룡알을 빈손으로 탭해 획득 → 🧬 인큐베이터(알 + 혈청) 60초 배양 → 수령하기
        → 알을 들고 땅을 탭해 설치 → 30분(실시간 Date.now()) 뒤 그 자리에서 하이브리드 동료 부화 */
const SERUM_EXTRACT = {};
for (const sp of SPECIES_LIST) {
  const sid = serumIdOf(sp.id);
  if (sid) SERUM_EXTRACT[sp.id] = { id: sid, label: `${ITEMS[sid].name} 주사기` };
}
// 탭한 공룡 종 → 채취되는 혈청 (하이브리드 3종은 null = 채취 불가, 야생·길들인 동료 구분 없음)
function serumForSpecies(spId) {
  if (!spId || HYBRID_IDS.includes(spId)) return null;
  return SERUM_EXTRACT[spId] || null;
}
// 인큐베이터 배양 — 🥚 공룡알 1 + 🧪 티렉스 혈청 1(필수) + 다른 일반 공룡 혈청 1개(자기 종 이름의 serum_* 중 아무거나)
const HYBRID_INCUBATE = [
  { id: 'indominus', egg: 'egg_indominus', desc: '티렉스의 힘과 랩터의 민첩함을 합친 최상위 하이브리드.' },
  { id: 'indoraptor', egg: 'egg_indoraptor', desc: '티렉스 혈청에 다른 공룡 혈청을 더한 어둠의 사냥꾼.' },
  { id: 'scorpios', egg: 'egg_scorpios', desc: '독침 꼬리를 지닌 하이브리드 — 티렉스 혈청과 다른 공룡 혈청을 담았다.' },
];
const INCUBATE_MS = 60 * 1000;            // 인큐베이터 배양 60초 (실시간)
const HYBRID_HATCH_MS = 30 * 60 * 1000;   // 바닥 설치 후 부화까지 정확히 30분 (실시간)
const BABY_MS = 60 * 60 * 1000;           // 부화한 하이브리드 유아기 1시간 (실시간) → 성체(야생)로 성장
const BABY_SCALE = 0.47;                  // 유아기 시각 크기 (성체 대비 약 47%)
const PLACED_EGG_META = {
  egg_indominus: { hybrid: 'indominus', color: 0xe9e6dc, glow: 0x7fe8ff },
  egg_indoraptor: { hybrid: 'indoraptor', color: 0x2d2b30, glow: 0xffc94a },
  egg_scorpios: { hybrid: 'scorpios', color: 0x6b4a2c, glow: 0x8dff5a },
};
const placedEggs = [];
function hasIncubator() { return invCount('incubator') > 0; }
function fmtRemain(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
// 20261226c: 배양 비용 — 공룡알 1 + 티렉스 혈청 1(필수) + 가진 다른 일반 공룡 혈청 1개(자동 선택)
function incubateCostFor(h) {
  if (!h || (player.inv.egg_dino || 0) < 1 || (player.inv.serum_rex || 0) < 1) return null;
  for (const s of OTHER_SERUMS) if ((player.inv[s] || 0) >= 1) return { egg_dino: 1, serum_rex: 1, [s]: 1 };
  return null;
}
function incubatorCostHtml(h) {
  const eggN = invCount('egg_dino'), rexN = invCount('serum_rex');
  const cost = incubateCostFor(h);
  const extraId = cost ? Object.keys(cost).find((k) => k !== 'egg_dino' && k !== 'serum_rex') : null;
  const extraHave = OTHER_SERUMS.map((s) => [s, invCount(s)]).filter(([, n]) => n > 0);
  const extraTxt = extraId ? `${ITEMS[extraId].name} 1/1` : (extraHave.length ? extraHave.map(([s, n]) => `${ITEMS[s].name} ${n}/1`).join(' · ') : '다른 공룡 혈청 0/1');
  return `<div class="ci-cost"><i class="${eggN >= 1 ? 'ok' : 'lack'}">🥚 공룡알 ${eggN}/1</i><i class="${rexN >= 1 ? 'ok' : 'lack'}">🧪 티렉스 혈청 ${rexN}/1</i><i class="${extraId ? 'ok' : 'lack'}">🧪 ${extraTxt}</i></div>`
    + `<div class="ci-cost"><em class="inc-or">다른 공룡 혈청</em><span style="font-size:10.5px;opacity:.82">랩터·카르노·트리케 등 일반 공룡 혈청 중 아무거나 1개 (가진 것 자동 사용)</span></div>`;
}
function renderIncubator() {
  if (!dom.incubatorList) return;
  dom.incubatorList.classList.remove('hidden');
  if (!hasIncubator()) {
    app.incUiKey = '';
    dom.incubatorList.innerHTML = `<div class="inc-lock"><div class="inc-lock-em">🥚</div><b>인큐베이터가 아직 없어요</b><p>제작대에서 🥚 인큐베이터를 먼저 만들어 줘!</p><button type="button" id="inc-go-craft">🔨 제작 탭으로 이동</button></div>`;
    const go = dom.incubatorList.querySelector('#inc-go-craft');
    if (go) go.addEventListener('click', (ev) => { ev.preventDefault(); app.craftTab = 'craft'; renderCraft(); sfx.click(); });
    return;
  }
  const inc = player.incubating;
  let html = '';
  if (inc) {
    // 배양 중 / 배양 완료 — 남은 시간 게이지 + 수령하기
    const now = Date.now();
    const remain = Math.max(0, inc.readyAt - now);
    const ready = remain <= 0;
    const total = Math.max(1, inc.readyAt - inc.startedAt);
    const pct = clamp(100 * (1 - remain / total), 0, 100);
    const it = ITEMS[inc.egg];
    app.incUiKey = `${inc.egg}|${inc.readyAt}|${ready ? 1 : 0}`;
    html += `<div class="inc-head">🥚 인큐베이터 배양 중… 60초 뒤 알이 완성돼요.</div>
    <div class="craft-item inc-status${ready ? ' ready' : ''}">
      <span class="ci-em">🥚</span>
      <div class="ci-nm"><b>${it ? it.name : '하이브리드 알'} ${ready ? '배양 완료!' : '배양 중'}</b><span id="inc-remain">${ready ? '✅ 배양 완료! 수령하기를 눌러 알을 받으세요' : `남은 시간 ${fmtRemain(remain)}`}</span><div class="inc-prog"><i id="inc-prog-fill" style="width:${pct.toFixed(1)}%"></i></div></div>
      <button type="button" data-collect="1" ${ready ? '' : 'disabled'}>수령하기</button>
    </div>`;
  } else {
    app.incUiKey = '';
    html += `<div class="inc-head">🧬 인큐베이터 가동 준비 완료! <b>🥚 공룡알 1 + 🧪 티렉스 혈청 1(필수) + 다른 공룡 혈청 1</b>(랩터·카르노·일반 공룡 중 아무거나)을 넣고 60초 배양하면 하이브리드 알이 완성돼요.</div>`;
    for (const h of HYBRID_INCUBATE) {
      const ok = !!incubateCostFor(h);
      const rows = incubatorCostHtml(h);
      html += `<div class="craft-item inc-recipe${ok ? ' ready' : ''}">
      <span class="ci-em">🥚</span>
      <div class="ci-nm"><b>${ITEMS[h.egg].name}</b><span>${h.desc}</span>${rows}</div>
      <button type="button" data-incubate="${h.id}" ${ok ? '' : 'disabled'}>배양 시작</button>
    </div>`;
    }
  }
  html += `<p class="craft-tip">💉 빈 주사기를 들고 아무 일반 공룡(티렉스·랩터·카르노·트리케 등 51종)을 탭하면 그 공룡 이름의 🧪 혈청이 돼요 (야생이든 길들인 동료든 OK — 하이브리드 공룡에게서는 채취 불가!). 🥚 공룡알은 자연 둥지에서 빈손으로 탭해 주워요. 배양이 끝나 수령한 알은 손에 들고 땅을 탭해 설치 — 30분 뒤 부화!</p>`;
  dom.incubatorList.innerHTML = html;
  dom.incubatorList.querySelectorAll('button[data-incubate]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); startIncubation(b.dataset.incubate); }));
  dom.incubatorList.querySelectorAll('button[data-collect]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); collectIncubatedEgg(); }));
}
// 패널이 열려 있는 동안 남은 시간을 0.5초마다 갱신 (완료 순간이 되면 전체를 다시 그려 수령하기 버튼을 연다)
function updateIncubatorTick() {
  if (!app.craftOpen || app.craftTab !== 'incubator') return;
  const inc = player.incubating;
  if (!inc || !dom.incubatorList) return;
  const now = Date.now();
  const remain = Math.max(0, inc.readyAt - now);
  const key = `${inc.egg}|${inc.readyAt}|${remain <= 0 ? 1 : 0}`;
  if (app.incUiKey !== key) { renderIncubator(); return; }
  const remEl = dom.incubatorList.querySelector('#inc-remain');
  if (remEl) remEl.textContent = remain > 0 ? `남은 시간 ${fmtRemain(remain)}` : '✅ 배양 완료! 수령하기를 눌러 알을 받으세요';
  const fill = dom.incubatorList.querySelector('#inc-prog-fill');
  if (fill) fill.style.width = (clamp(100 * (1 - remain / Math.max(1, inc.readyAt - inc.startedAt)), 0, 100)).toFixed(1) + '%';
}
function startIncubation(id) {
  const h = HYBRID_INCUBATE.find((x) => x.id === id);
  if (!h) return false;
  if (!hasIncubator()) { toast('제작대에서 🥚 인큐베이터를 먼저 만들어 줘!', 2.4); sfx.deny(); return false; }
  if (player.incubating) { toast('🥚 인큐베이터가 이미 배양 중이에요! 완료되면 수령하기를 눌러 주세요', 2.4); sfx.deny(); return false; }
  const cost = incubateCostFor(h);
  if (!cost) { toast(`🥚 ${ITEMS[h.egg].name}에 필요한 🥚 공룡알·🧪 혈청이 부족해요! 💉 주사기로 야생 공룡을 탭해 혈청을 채취하고, 둥지에서 공룡알을 주워 보세요`, 2.8); sfx.deny(); return false; }
  for (const [k, v] of Object.entries(cost)) player.inv[k] = Math.max(0, (player.inv[k] || 0) - v);
  const now = Date.now();
  player.incubating = { id: h.id, egg: h.egg, startedAt: now, readyAt: now + INCUBATE_MS };
  toast(`🧬 ${ITEMS[h.egg].name} 배양 시작! 60초 뒤 완성 — 완료되면 수령하기를 눌러 주세요`, 2.8);
  sfx.bond(); updateInvHUD(); renderCraft(); saveWorld('incubate-start');
  return true;
}
function collectIncubatedEgg() {
  const inc = player.incubating;
  if (!inc) return false;
  if (Date.now() < inc.readyAt) { toast(`🥚 아직 배양 중이에요! 남은 시간 ${fmtRemain(inc.readyAt - Date.now())}`, 2.0); sfx.deny(); return false; }
  const it = ITEMS[inc.egg];
  if (!it) { player.incubating = null; return false; }
  if (!addInv(inc.egg, 1)) return false;
  player.incubating = null;
  toast(`🥚 ${it.name} 수령 완료! 손에 들고 땅을 탭해 설치하세요 — 30분 뒤 부화!`, 3.0);
  sfx.tame(); updateInvHUD(); renderCraft(); saveWorld('incubate-collect');
  return true;
}
// ── 바닥 설치형 하이브리드 알 (placedEggs) ──
function addPlacedEgg(eggId, x, z, opts = {}) {
  const meta = PLACED_EGG_META[eggId];
  if (!meta) return null;
  const y = heightAt(x, z);
  const mesh = makeHybridEgg(meta.color, meta.glow);
  mesh.position.set(x, y, z); mesh.rotation.y = rand(TAU);
  scene.add(mesh);
  const now = Date.now();
  const pg = {
    uid: app.uid++, egg: eggId, hybrid: meta.hybrid, x, z, y,
    placedAt: isFinite(opts.placedAt) ? opts.placedAt : now,
    hatchAt: isFinite(opts.hatchAt) ? opts.hatchAt : now + HYBRID_HATCH_MS,
    mesh, pos: new THREE.Vector3(x, y, z), group: mesh,
  };
  placedEggs.push(pg);
  return pg;
}
function clearPlacedEggs() {
  for (const pg of placedEggs) if (pg.mesh) scene.remove(pg.mesh);
  placedEggs.length = 0;
}
// 알을 손에 들고 땅을 탭하면 그 자리에 설치
function placeHeldEggAt(eggId, x, z) {
  if ((player.inv[eggId] || 0) <= 0) return null;
  player.inv[eggId]--;
  const pg = addPlacedEgg(eggId, x, z);
  if (!pg) { player.inv[eggId]++; return null; }
  const meta = PLACED_EGG_META[eggId];
  spawnRing(x, pg.y + 0.4, z, meta.glow, 3.6, 0.6);
  toast(`🥚 ${ITEMS[eggId].name} 설치! 부화까지 ${fmtRemain(pg.hatchAt - Date.now())} 남았어! 🥚`, 2.8);
  sfx.bond(); updateInvHUD(); if (app.craftOpen) renderCraft();
  saveWorld('place-egg');
  // 20261226c: 같은 방 친구들에게 알 설치 소식을 알린다 (가벼운 협동 이벤트)
  if (net && net.room) net.sendEggPlaced(eggId, pg.x, pg.z);
  return pg;
}
// 화면 탭 좌표 → 지면 교차점 (카메라 광선을 따라가며 지형 높이 아래로 내려가는 첫 지점)
function groundPointFromScreen(cx, cy) {
  if (!camera || !dom.scene) return null;
  camera.updateMatrixWorld(); // skipRender(수동 틱)에서도 카메라 행렬이 최신이도록
  const rect = dom.scene.getBoundingClientRect();
  const W = rect.width, H = rect.height;
  _ndc.x = ((cx - rect.left) / W) * 2 - 1;
  _ndc.y = -((cy - rect.top) / H) * 2 + 1;
  raycaster.setFromCamera(_ndc, camera);
  const ro = raycaster.ray.origin, rd = raycaster.ray.direction;
  let prevT = 0.4;
  for (let t = 0.8; t <= 120; t += 0.5) {
    const px = ro.x + rd.x * t, py = ro.y + rd.y * t, pz = ro.z + rd.z * t;
    const h = Math.max(heightAt(px, pz), WORLD.waterY);
    if (py <= h) {
      let lo = prevT, hi = t;
      for (let k = 0; k < 9; k++) {
        const m = (lo + hi) / 2;
        const mx = ro.x + rd.x * m, my = ro.y + rd.y * m, mz = ro.z + rd.z * m;
        if (my <= Math.max(heightAt(mx, mz), WORLD.waterY)) hi = m; else lo = m;
      }
      const fx = ro.x + rd.x * hi, fz = ro.z + rd.z * hi;
      return { x: fx, z: fz };
    }
    prevT = t;
  }
  return null;
}
function tryPlaceHeldEggAt(cx, cy) {
  const eggId = player.heldItem;
  if (!eggId || !PLACED_EGG_META[eggId] || (player.inv[eggId] || 0) <= 0) return false;
  const gp = groundPointFromScreen(cx, cy);
  if (!gp) { toast('🥚 알을 놓을 땅을 찾지 못했어요', 1.8); sfx.deny(); return false; }
  const d = Math.hypot(gp.x - player.pos.x, gp.z - player.pos.z);
  if (d > 10) { toast('🥚 조금 더 가까운 땅을 탭해 주세요', 2.0); sfx.deny(); return false; }
  if (heightAt(gp.x, gp.z) < WORLD.waterY + 0.25) { toast('🥚 물속에는 알을 놓을 수 없어요! 땅을 탭해 주세요', 2.2); sfx.deny(); return false; }
  if (Math.hypot(gp.x, gp.z) > WORLD.playRadius - 2) { toast('🥚 맵 바깥에는 알을 놓을 수 없어요', 1.8); sfx.deny(); return false; }
  if (placedEggs.some((pg) => Math.hypot(pg.x - gp.x, pg.z - gp.z) < 2.4)) { toast('🥚 여기엔 이미 알이 있어요! 다른 땅을 탭해 주세요', 1.8); sfx.deny(); return false; }
  return !!placeHeldEggAt(eggId, gp.x, gp.z);
}
// 알에서 깨어난 하이브리드 — 바로 동료가 아니라 유아기(baby) 상태로 생성된다.
// 1시간(실시간 adultAt) 뒤 성체(야생·미길들임)로 자라나서, 약화시키고 먹이를 줘야 동료가 된다
function spawnBabyHybrid(hybridId, x, z) {
  const sp = SPECIES[hybridId];
  if (!sp) return null;
  const q = findLandNear(x, z, 60);
  const e = makeEntity(sp, q.x, q.z, { homeR: 10 });
  e.hatched = true;
  e.stage = 'baby';
  e.adultAt = Date.now() + BABY_MS;
  e.tamed = false; e.tame = 0; e.exhausted = false; e.stun = 0; e.fleeT = 0; e.retaliateT = 0;
  e.level = 1; e.xp = 0; e.maxHp = eMaxHp(e); e.hp = e.maxHp;
  e.state = 'idle'; e.stateT = 1.5; e.saddled = false; e.mode = 'follow';
  e.yaw = yawTo(q.x, q.z, player.pos.x, player.pos.z);
  e.pos.set(q.x, 0, q.z);
  settleOutOfObstacles(e.pos, wildCollR(e)); e.pos.y = heightAt(e.pos.x, e.pos.z);
  applyHybridStageVisual(e);
  syncEntity(e);
  wilds.push(e);
  return e;
}
function applyHybridStageVisual(e) {
  const s = e.stage === 'baby' ? BABY_SCALE : 1;
  if (e.group) e.group.scale.setScalar(s);
  if (e.shadow) e.shadow.scale.setScalar(e.sp.radius * 1.45 * s);
}
function growHybridAdult(e) {
  if (!e || e.stage !== 'baby') return false;
  e.stage = 'adult';
  e.adultAt = Date.now();
  e.hp = e.maxHp;
  e.tame = 0; e.state = 'idle'; e.stateT = 1.5; e.retaliateT = 0; e.fleeT = 0; e.stun = 0;
  applyHybridStageVisual(e);
  syncEntity(e);
  e.rig.play('roar', 1.0);
  sfx.roar(clamp(e.sp.radius / 1.2, 0.6, 2));
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xffd27a, 5 + e.radius * 2, 0.7);
  burstHearts(e, 6);
  toast(`🦖 ${e.sp.name}가 다 자랐어! 약화시키고 먹이를 줘서 길들여 봐!`, 3.2);
  saveWorld('grow');
  return true;
}
function updateBabyHybrids(now = Date.now()) {
  let grown = 0;
  for (const w of wilds) {
    if (w.stage === 'baby' && now >= w.adultAt) { if (growHybridAdult(w)) grown++; }
  }
  return grown;
}
function clearHatchedWilds() {
  for (let i = wilds.length - 1; i >= 0; i--) {
    const w = wilds[i];
    if (!w.hatched) continue;
    scene.remove(w.group); scene.remove(w.shadow); removeTag(w);
    wilds.splice(i, 1);
  }
}
function hatchPlacedEgg(pg) {
  if (!pg) return null;
  const i = placedEggs.indexOf(pg);
  if (i >= 0) placedEggs.splice(i, 1);
  if (pg.mesh) scene.remove(pg.mesh);
  const sp = SPECIES[pg.hybrid];
  // 알이 깨지는 연출 — 버스트 링 + 껍질 파편 불꽃 + 유아기 하이브리드
  spawnRing(pg.x, pg.y + 0.8, pg.z, 0xfff2c0, 5.5, 0.5);
  spawnRing(pg.x, pg.y + 0.2, pg.z, 0xb58cff, 3.2, 0.4);
  spawnFloat(pg.x, pg.y + 2.2, pg.z, '💥 껍질이 갈라진다!', 'tame');
  const e = spawnBabyHybrid(pg.hybrid, pg.x, pg.z);
  sfx.tame();
  if (e) toast(`🥚💥 알이 부화했다! 🎉 유아기 ${sp ? sp.name : '하이브리드'}이(가) 태어났다! 1시간 뒤 다 자라!`, 3.2);
  saveWorld('egg-hatch');
  // 20261226c: 부화 소식을 같은 방에 방송
  if (net && net.room) net.sendEggHatched(pg.egg, pg.x, pg.z, pg.hybrid);
  return e;
}
function updatePlacedEggs(now = Date.now()) {
  if (!placedEggs.length) return 0;
  let hatched = 0;
  for (const pg of placedEggs.slice()) {
    if (pg.mesh && pg.mesh.visible) pg.mesh.scale.setScalar(1 + Math.sin(app.time * 2.4 + pg.uid) * 0.02);
    if (now >= pg.hatchAt) { hatchPlacedEgg(pg); hatched++; }
  }
  return hatched;
}
// 💉 빈 주사기를 들고 공룡을 탭하면 빈 주사기 1개가 그 공룡의 혈청 주사기 1개로 바뀐다
//   20261226c: 일반 공룡(티렉스·랩터)은 야생·길들인 동료 모두 채취 가능 / 하이브리드 공룡(indominus·indoraptor·scorpios)은 불가
function extractSerum(e) {
  if (!e || !e.sp) return false;
  const dist = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
  if (dist > 5.5) { toast('💉 조금 더 가까이 다가가 주사기를 대 주세요!', 1.8); sfx.deny(); return true; }
  // 하이브리드 공룡에게서는 혈청을 채취할 수 없다 (하이브리드 공룡 혈청은 사용 불가)
  if (HYBRID_IDS.includes(e.sp.id)) { toast('🚫 하이브리드 공룡 혈청은 채취할 수 없어! 티렉스·랩터·카르노 등 일반 공룡을 탭해 봐', 2.8); sfx.deny(); return true; }
  const info = serumForSpecies(e.sp.id);
  if (!info) { toast('이 공룡에게서는 혈청을 채취할 수 없어! 티렉스·랩터·카르노 등 일반 공룡을 탭해 봐', 2.6); sfx.deny(); return true; }
  if ((player.inv.syringe || 0) <= 0) { toast('💉 빈 주사기가 없어요! 🔨 제작에서 만들어 주세요', 2.0); sfx.deny(); return true; }
  if (cooldowns.serum > 0) { toast('💉 주사기 정비 중… 잠깐만!', 1.2); sfx.deny(); return true; }
  player.inv.syringe--; cooldowns.serum = 1.0;
  player.inv[info.id] = (player.inv[info.id] || 0) + 1;
  hotbarAutoAdd(info.id);
  player.yaw = yawTo(player.pos.x, player.pos.z, e.pos.x, e.pos.z);
  explorer.swing();
  spawnFloat(e.pos.x, (e.water ? e.pos.y + 1.4 : e.pos.y + e.rig.height * 0.78), e.pos.z, `+1 ${ITEMS[info.id].icon}`, 'tame');
  spawnRing(e.pos.x, e.pos.y + 0.4, e.pos.z, 0x9be8ff, 2 + e.radius * 1.6, 0.55);
  sfx.bond();
  toast(`💉 ${info.label}를 채취했어!`, 2.6);
  updateInvHUD();
  if (app.craftOpen) renderCraft();
  saveWorld('serum');
  return true;
}
// 핫바 ↔ 가방 (20261225a: 오른쪽 위 🎒 버튼 → 가방 창에서 핫바로 꺼내기 / 가방에 넣기)
// 20261226a: 새로 얻은(0→1) 들 수 있는 아이템을 핫바 빈 자리(최대 7칸)에 자동으로 올린다
function hotbarAutoAdd(id) {
  if (!id || id === STARTER_ROCK || !ITEMS[id] || !isHeldKind(id)) return false;
  if (player.hotbar.includes(id)) return false;
  if (player.hotbar.length >= HOTBAR_MAX) return false;
  player.hotbar.push(id);
  renderHotbar();
  return true;
}
// 저장된 핫바 정리 — 유효한 아이템만 최대 7칸, 중복·빈 칸 제거. 1번 칸은 🪨 바위(시작 기본 도구) 고정
function sanitizeHotbar(arr) {
  const out = [STARTER_ROCK];
  if (Array.isArray(arr)) {
    for (const id of arr) {
      if (!id || id === STARTER_ROCK || !ITEMS[id] || !isHeldKind(id) || out.includes(id)) continue;
      out.push(id);
      if (out.length >= HOTBAR_MAX) break;
    }
  }
  return out;
}
function takeFromBagToHotbar(id) {
  if (!ITEMS[id] || invCount(id) <= 0 || !isHeldKind(id)) return false;
  let slot = player.hotbar.indexOf(id);
  if (slot < 0) {
    if (player.hotbar.length < HOTBAR_MAX) { slot = player.hotbar.length; player.hotbar.push(id); }
    else {
      slot = HOTBAR_MAX - 1;
      const old = player.hotbar[slot];
      player.hotbar[slot] = id;
      if (player.heldItem === old && !player.hotbar.includes(old)) { player.heldItem = null; syncHeldItem(); }
    }
  }
  renderHotbar();
  equipItem(id);
  renderCraft();
  saveWorld('hotbar');
  toast(`🎒→핫바 ${slot + 1}번 칸에 ${ITEMS[id].icon} ${ITEMS[id].name} 꺼냈어요`, 1.8);
  return true;
}
function putHotbarInBag(slot) {
  const id = player.hotbar[slot];
  if (!id) return false;
  // 20261226f: 🪨 바위는 시작 기본 도구 — 가방에 넣거나 버릴 수 없다 (영구 1개 고정 · 항상 핫바 1번 칸)
  if (id === STARTER_ROCK) { toast('🪨 바위는 시작 기본 도구라 가방에 넣을 수 없어! 항상 핫바 1번 칸에 고정돼 있어', 2.0); sfx.deny(); return false; }
  player.hotbar.splice(slot, 1);
  if (player.heldItem === id && !player.hotbar.includes(id)) { player.heldItem = null; syncHeldItem(); }
  renderHotbar();
  renderCraft();
  toast(`🎒 ${ITEMS[id].icon} ${ITEMS[id].name} 가방에 넣었어요`, 1.8);
  saveWorld('hotbar');
  return true;
}
/* ── 20261227b: 🗑️ 가방에서 아이템 버리기 ─────────────────────────────
   · 일반 아이템: 수량 1개면 1개 삭제, 2개 이상은 '1개 버리기'(qty=1) / '전부 버리기'(qty=n)
   · 수량이 0이 되면 핫바에서도 제거 → 손에 들고 있었으면 빈손 해제 → 선택 해제 → 즉시 저장
   · 🪨 바위(starter_rock)는 시작 기본 도구 — 버튼도 없고 이 함수로도 절대 차단한다
   · 장착 중인 장비는 인벤토리(가방)에서 빠져 있어 버리기 대상이 아니다 — 장비 칸을 탭해 해제하면 가방에 돌아오고 그때 버릴 수 있다
   · 안장·돌도끼·인큐베이터는 전용 카운터(app.craft)로 수량을 세므로 함께 차감한다 */
function dropInv(id, qty = 1) {
  if (id === STARTER_ROCK) { toast('🪨 바위는 시작 기본 도구라 버릴 수 없어!', 2.0); sfx.deny(); return false; }
  const it = id ? ITEMS[id] : null;
  const have = it ? invCount(id) : 0;
  if (!it || have <= 0) return false;
  const q = Math.max(1, Math.min(have, Math.floor(isFinite(qty) ? qty : 1)));
  if (id === 'saddle') app.craft.saddle = Math.max(0, (app.craft.saddle || 0) - q);
  if (id === 'axe') app.craft.axe = Math.max(0, (app.craft.axe || 0) - q);
  if (id === 'incubator') app.craft.incubator = Math.max(0, (app.craft.incubator || 0) - q);
  if ((player.inv[id] || 0) > 0) player.inv[id] = Math.max(0, player.inv[id] - q);
  if (invCount(id) <= 0) {
    player.inv[id] = 0;
    if (player.hotbar.includes(id)) { player.hotbar = player.hotbar.filter((x) => x !== id); renderHotbar(); }
    if (player.heldItem === id) { player.heldItem = null; syncHeldItem(); }
    if (app.bagSel === id) app.bagSel = null;
  }
  toast(`🗑️ ${it.name} ${q}개를 버렸어`, 1.8);
  sfx.click();
  updateInvHUD();
  if (app.craftOpen) renderCraft();
  saveWorld('drop');
  return true;
}
function renderHotbar() {
  if (!dom.hotbar) return;
  // 20261226a: 실제로 핫바에 올라간 아이템만 그린다 — 새 게임 시작 직후에는 🪨 돌 1칸만
  dom.hotbar.innerHTML = player.hotbar.map((id, i) => {
    const it = id ? ITEMS[id] : null;
    if (!it) return '';
    const numId = ['meat', 'fish', 'plant', 'wood', 'stone', STARTER_ROCK, 'saddle', 'axe'].includes(id) ? ` id="res-${id}"` : '';
    const btnId = id === 'axe' ? ' id="hb-axe"' : '';
    const cls = 'hb-slot' + ((id === 'axe' || id === STARTER_ROCK) ? ' tool' : '');
    return `<button type="button" class="${cls}" data-item="${id}" data-slot="${i}"${btnId} title="${it.name}" aria-label="${it.name}" aria-pressed="false"><span class="hb-key" aria-hidden="true">${i + 1}</span><span class="hb-ico">${it.icon}</span><b class="hb-num"${numId}>0</b></button>`;
  }).join('');
  cacheHotbarDom();
  syncHeldItem();
  updateInvHUD();
}
function cacheHotbarDom() {
  dom.hotbar = $('hotbar');
  dom.resMeat = $('res-meat'); dom.resFish = $('res-fish'); dom.resPlant = $('res-plant');
  dom.resWood = $('res-wood'); dom.resStone = $('res-stone'); dom.resSaddle = $('res-saddle');
  dom.hbAxe = $('hb-axe'); dom.resAxe = $('res-axe');
}
/* ── 방어구·배낭 장비 (20261225a) ─────────────────────── */
function playerDefense() {
  let d = 0;
  for (const s of ['helm', 'chest', 'boots']) { const id = player.equip[s]; if (id && ITEMS[id]) d += ITEMS[id].defense || 0; }
  return d;
}
function refreshEquipVisual() {
  if (explorer && explorer.setEquipment) explorer.setEquipment(player.equip);
  if (explorer && explorer.setBackpack) explorer.setBackpack(player.equip.pack);
}
function equipSlotItem(id) {
  const it = ITEMS[id];
  if (!it || !(it.slot || it.pack) || invCount(id) <= 0) return false;
  const slot = it.slot || 'pack';
  const old = player.equip[slot];
  player.equip[slot] = id;
  player.inv[id] = invCount(id) - 1;
  if (old) player.inv[old] = (player.inv[old] || 0) + 1;
  refreshEquipVisual();
  toast(slot === 'pack' ? `🎒 ${it.name} 착용! 가방 한도 ${bagCap()}` : `🛡️ ${it.name} 장착! 방어력 ${playerDefense()}`, 2.2);
  sfx.bond();
  updateInvHUD();
  renderCraft();
  saveWorld('equip');
  return true;
}
function unequipSlot(slot) {
  const id = player.equip[slot];
  if (!id) return false;
  if (bagUsed() >= bagCap()) { toastBagFull(); return false; }
  player.equip[slot] = null;
  player.inv[id] = (player.inv[id] || 0) + 1;
  refreshEquipVisual();
  toast(`${ITEMS[id].icon} ${ITEMS[id].name} 해제 — 가방에 넣었어요`, 1.8);
  updateInvHUD();
  renderCraft();
  saveWorld('equip');
  return true;
}
function useItem(id) {
  const it = ITEMS[id];
  if (!it || invCount(id) <= 0) return false;
  if (it.consume === 'heal') {
    const heal = id === 'tonic' || id === 'hi_potion' ? 999 : id === 'bandage' ? 35 : id === 'antidote' ? 25 : id === 'energy' ? 20 : id === 'campfire' ? 30 : 0;
    player.hp = Math.min(player.maxHp, player.hp + heal);
    player.inv[id]--;
    toast(`${it.icon} ${it.name} 사용! ❤️ 체력 ${Math.round(player.hp)}/${player.maxHp}`, 2.0);
    sfx.bond();
    updateHUD(); updateInvHUD(); renderCraft(); saveWorld('use');
    return true;
  }
  return false;
}

/* ── 음식 투척 ───────────────────────────────────────── */
let _foodMats = null;
function foodMesh(type) {
  const g = new THREE.Group();
  if (type === 'meat') {
    const m = new THREE.MeshStandardMaterial({ color: 0xb4483e, roughness: 0.6 });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), m); b.scale.set(1.25, 0.82, 1); b.position.y = 0.04; g.add(b);
    const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 6), new THREE.MeshStandardMaterial({ color: 0xf0e6d0, roughness: 0.5 }));
    bone.rotation.z = Math.PI / 2; bone.position.set(0.05, 0.12, 0); g.add(bone);
  } else {
    const m = new THREE.MeshStandardMaterial({ color: 0x5ea844, roughness: 0.75 });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 9, 7), m); b.position.y = 0.16; g.add(b);
    const m2 = new THREE.MeshStandardMaterial({ color: 0x8fd05a, roughness: 0.75 });
    for (let i = 0; i < 3; i++) {
      const l = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.34, 5), m2);
      l.position.set(Math.cos(i * 2.1) * 0.1, 0.32, Math.sin(i * 2.1) * 0.1);
      l.rotation.z = Math.cos(i * 2.1) * 0.5; l.rotation.x = -Math.sin(i * 2.1) * 0.5;
      g.add(l);
    }
  }
  return g;
}
function throwFood(type) {
  if (app.screen !== 'play') return;
  if (player.riding) return;
  if (cooldowns.food > 0) return;
  let target = (focus && !focus.tamed && !focus.exhausted && focus.sp.diet === type && distE(focus) < 40) ? focus : null;
  if (!target) {
    let bd = 34;
    for (const w of wilds) {
      if (w.exhausted || w.tamed || w.sp.diet !== type) continue;
      const d = distE(w);
      if (d < bd) { bd = d; target = w; }
    }
  }
  // HP가 80% 초과인 야생 공룡에게는 먹이를 주지 않고 먹이도 소모하지 않는다
  if (target && !canTameNow(target)) { toast(tameBlockedMsg(target), 2.6); sfx.deny(); return; }
  if (player.inv[type] <= 0) { toast(`${FOODS[type].icon} ${FOODS[type].name} 재고가 없어요! 필드에서 채집해 보충하세요`); sfx.deny(); return; }
  cooldowns.food = 0.4;
  player.inv[type]--;
  updateInvHUD();
  let tx, tz;
  if (target) {
    const dx = player.pos.x - target.pos.x, dz = player.pos.z - target.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const off = target.water ? 2.2 : target.radius * 0.55 + 1.6;
    tx = target.pos.x + (dx / d) * off; tz = target.pos.z + (dz / d) * off;
    if (target.water) {
      if (!isDeepWater(tx, tz)) { tx = target.pos.x; tz = target.pos.z; }
    } else if (!target.flying && heightAt(tx, tz) < WORLD.waterY - 0.8) { tx = target.pos.x; tz = target.pos.z; }
  } else {
    const fxx = Math.sin(player.yaw), fzz = Math.cos(player.yaw);
    tx = player.pos.x + fxx * 6; tz = player.pos.z + fzz * 6;
  }
  const ty = groundYOf(tx, tz) + 0.24;
  const mesh = foodMesh(type);
  scene.add(mesh);
  const from = new THREE.Vector3(player.pos.x + Math.sin(player.yaw) * 0.5, player.pos.y + 1.5, player.pos.z + Math.cos(player.yaw) * 0.5);
  const to = new THREE.Vector3(tx, ty, tz);
  const dur = clamp(Math.hypot(tx - from.x, tz - from.z) / 17, 0.42, 1.05);
  foods.push({ type, mesh, pos: from.clone(), from, to, t: 0, dur, state: 'fly', dead: false, life: 28 });
  sfx.throw_();
  if (target) player.yaw = dampAngle(player.yaw, yawTo(player.pos.x, player.pos.z, tx, tz), 10, 1);
  if (cooldowns.food > 0) sfx.click();
}
function updateFoods(dt) {
  for (let i = foods.length - 1; i >= 0; i--) {
    const f = foods[i];
    if (f.dead) { scene.remove(f.mesh); foods.splice(i, 1); continue; }
    if (f.state === 'fly') {
      f.t += dt / f.dur;
      const t = Math.min(1, f.t);
      f.pos.lerpVectors(f.from, f.to, t);
      f.pos.y += Math.sin(Math.PI * t) * (2.0 + f.from.distanceTo(f.to) * 0.11);
      f.mesh.position.copy(f.pos);
      f.mesh.rotation.x += dt * 7; f.mesh.rotation.z += dt * 4;
      if (t >= 1) { f.state = 'ground'; f.pos.copy(f.to); f.mesh.position.copy(f.pos); f.mesh.rotation.set(0, rand(TAU), 0); }
    } else {
      f.life -= dt;
      if (f.life <= 0) { f.dead = true; continue; }
      const baseY = groundYOf(f.to.x, f.to.z);
      const onWater = baseY < WORLD.waterY;
      f.pos.y = (onWater ? WORLD.waterY + 0.1 : f.to.y) + Math.sin(app.time * 2.2 + f.from.x) * 0.04;
      f.mesh.position.copy(f.pos);
      f.mesh.rotation.y += dt * 0.4;
      if (f.life < 5) f.mesh.visible = Math.floor(f.life * 4) % 2 === 0;
    }
  }
}
function nearestFoodFor(e) {
  let best = null, bd = e.flying ? 34 : 26;
  for (const f of foods) {
    if (f.dead || f.state !== 'ground' || f.type !== e.sp.diet) continue;
    const d = Math.hypot(f.pos.x - e.pos.x, f.pos.z - e.pos.z);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

/* ── 길들이기 ────────────────────────────────────────── */
function hpFactor(e) { return 1 + (1 - e.hp / e.maxHp) * 0.9; }
function foodGainFor(e, type) {
  if (e.sp.diet !== type) return 0;
  return 16 * e.sp.tameMul * hpFactor(e);
}
function addTame(e, amt, showFloat = true) {
  if (e.tamed || amt <= 0) return;
  if (!canTameNow(e)) return; // 약화되지 않은 야생 공룡은 길들이기 게이지가 오르지 않는다
  e.tame = clamp(e.tame + amt, 0, 100);
  e.lastTameT = app.time;
  if (showFloat) spawnFloat(e.pos.x, (e.water ? e.pos.y + 1.4 : e.pos.y + e.rig.height * 0.78), e.pos.z, `+${Math.round(amt)} 💚`, 'tame');
  if (e.tame >= 100) tameSuccess(e);
}
function tameSuccess(e) {
  const idx = wilds.indexOf(e);
  if (idx >= 0) wilds.splice(idx, 1);
  removeTag(e);
  e.tamed = true; e.exhausted = false; e.stun = 0; e.fleeT = 0; e.retaliateT = 0;
  e.level = 1; e.xp = 0; e.maxHp = eMaxHp(e);
  e.hp = e.maxHp; e.tame = 100; e.state = 'follow'; e.mode = 'follow';
  e.flying = false; e.alt = 0;
  if (!e.water) {
    if (heightAt(e.pos.x, e.pos.z) < WORLD.waterY - 0.6) { const p = findLandNear(e.pos.x, e.pos.z, 150); e.pos.x = p.x; e.pos.z = p.z; }
    e.pos.y = heightAt(e.pos.x, e.pos.z);
  } else e.pos.y = WORLD.waterY - e.submerge;
  e.slot = party.length;
  party.push(e);
  app.best[e.sp.id] = (app.best[e.sp.id] || 0) + 1;
  sfx.tame();
  burstHearts(e, 8);
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xa4f5b0, 6 + e.radius * 2, 0.7);
  toast(`🎉 ${e.sp.name} 길들이기 성공! 이제 내 동료다`, 2.8);
  updatePartyCount();
  if (app.partyPanelOpen) renderParty();
  if (focus === e) focus = null;
  saveWorld('tame');
}
function exhaustWild(w) {
  w.exhausted = true; w.exhaustT = 30; w.hp = 0; w.stun = 0; w.fleeT = 0; w.retaliateT = 0; w.state = 'idle';
  sfx.hurt();
  // 20261225a: 쓰러뜨린 야생 공룡 전리품 — 가죽·뼈 + 식성별 먹이·재료
  const drops = [['hide', 1], ['bone', 1]];
  if (w.sp.diet === 'meat') drops.push(['meat', 2], ['claw', 1]);
  else if (w.sp.diet === 'fish') drops.push(['fish', 2], ['feather', 1]);
  else drops.push(['plant', 2], ['fiber', 1]);
  const got = [];
  for (const [res, n] of drops) if (addInv(res, n)) got.push(`+${n} ${ITEMS[res].icon} ${ITEMS[res].name}`);
  toast(`💫 ${w.sp.name}이(가) 지쳐 주저앉았다! 지금이 길들이기 기회 — 전리품 ${got.join(' · ')}`, 2.8);
}
function damageWild(w, dmg, fromPos, knock = 3, stun = 0) {
  if (w.tamed || w.exhausted) return;
  // 20261226b: 유아기 하이브리드는 다 자라기 전까지 약화·공격 불가 (온순)
  if (w.stage === 'baby') {
    if (app.time > (app.babyDenyT || 0)) { app.babyDenyT = app.time + 1.0; toast(`🍼 유아기 하이브리드는 다 자란 뒤에 약화시킬 수 있어! (${fmtRemain((w.adultAt || 0) - Date.now())} 남음)`, 2.2); sfx.deny(); }
    return;
  }
  const real = Math.max(1, Math.round(dmg * (w.stun > 0 ? 1.15 : 1)));
  w.hp = Math.max(0, w.hp - real);
  w.lastHitT = app.time;
  spawnFloat(w.pos.x, (w.water ? w.pos.y + 1.3 : w.pos.y + w.rig.height * 0.7), w.pos.z, '-' + real, 'dmg');
  if (stun > 0) w.stun = Math.max(w.stun, stun);
  if (fromPos && knock > 0) {
    const dx = w.pos.x - fromPos.x, dz = w.pos.z - fromPos.z; const d = Math.hypot(dx, dz) || 1;
    w.knock.x += (dx / d) * knock * 3.2; w.knock.z += (dz / d) * knock * 3.2;
  }
  if (w.hp <= 0) { exhaustWild(w); return; }
  if (w.sp.temper === 'gentle') { w.fleeT = 5.5; w.state = 'flee'; w.retaliateT = 0; }
  else if (w.sp.temper === 'neutral') { w.retaliateT = 9; w.state = 'chase'; w.rig.play('roar', 0.9); sfx.roar(clamp(w.sp.radius / 1.2, 0.6, 2)); }
  else { w.retaliateT = Math.max(w.retaliateT, 8); w.state = 'chase'; }
}
function pressBond() {
  if (app.screen !== 'play' || player.riding) return;
  if (cooldowns.bond > 0) return;
  let best = null, bd = 1e9;
  for (const w of wilds) {
    const d = Math.hypot(w.pos.x - player.pos.x, w.pos.z - player.pos.z) - w.radius * 0.72;
    if (d < 4.2 && d < bd) { bd = d; best = w; }
  }
  if (!best) { toast('공룡에게 가까이 다가가 🤝 교감해 보세요'); sfx.deny(); cooldowns.bond = 0.35; return; }
  if (!canTameNow(best)) { toast(tameBlockedMsg(best), 2.6); sfx.deny(); cooldowns.bond = 0.35; return; }
  if (best.state === 'chase' && best.stun <= 0 && best.retaliateT > 0) { toast(`${best.sp.name}이(가) 흥분했어요! 먼저 약화시키거나 멀리 도망가세요`); sfx.deny(); cooldowns.bond = 0.4; return; }
  cooldowns.bond = 0.62;
  const gain = 9 * best.sp.tameMul * hpFactor(best) * (best.exhausted ? 3 : 1);
  best.rig.play('eat', 0.85);
  sfx.bond(); sfx.heart();
  addTame(best, gain, true);
  if (!best.tamed) {
    burstHearts(best, 3);
    if (best.sp.temper === 'gentle' && !best.exhausted) { best.stun = Math.max(best.stun, 0); }
  }
  // 플레이어가 공룡을 바라보게
  player.yaw = dampAngle(player.yaw, yawTo(player.pos.x, player.pos.z, best.pos.x, best.pos.z), 10, 1);
}

/* ── 공격·스킬 ───────────────────────────────────────── */
// 패널의 ⚔️ 버튼·탭 → 가장 가까운 대상 공격 (사거리 밖이면 안내)
function attackTarget(e) {
  if (!e || e.tamed) return false;
  const reach = player.riding ? (player.riding.sp.attackRange || 4) + 1.4 + e.radius * 0.7 : 4.5 + e.radius * 0.9;
  const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
  if (d > reach) { toast('⚔️ 조금 더 가까이 다가가서 공격하세요!', 1.8); sfx.deny(); return false; }
  player.yaw = yawTo(player.pos.x, player.pos.z, e.pos.x, e.pos.z);
  cooldowns.attack = 0;
  pressAttack();
  _ipKey = '';
  renderInteract(true);
  return true;
}
function heldWeaponDmg() {
  const h = player.heldItem;
  if (h === 'axe') return 30;
  if (h === 'iron_axe') return 44;
  if (h === 'iron_sword') return 40;
  if (h === 'stone_spear') return 30;
  if (h === 'wood_spear') return 22;
  if (h === 'torch') return 12;
  if (h === 'wood') return 8;
  if (h === STARTER_ROCK) return 14; // 20261227b: 🪨 바위(기본 도구)도 공룡을 때려 약화 — 돌도끼(30)·철도끼(44)보다 약한 초반용 타격 14
  return 14;
}
function pressAttack() {
  if (app.screen !== 'play') return;
  if (player.riding) { ridingAttack(); return; }
  if (cooldowns.attack > 0) return;
  cooldowns.attack = 0.5;
  explorer.swing();
  const fxx = Math.sin(player.yaw), fzz = Math.cos(player.yaw);
  const dmg = heldWeaponDmg(), knock = player.heldItem === 'wood' ? 5.4 : 2.2; // 20261227b: 🪨 바위도 일반 무기와 같은 넉백 2.2 적용
  let hit = false;
  for (const w of wilds) {
    if (w.exhausted) continue;
    const dx = w.pos.x - player.pos.x, dz = w.pos.z - player.pos.z; const d = Math.hypot(dx, dz) || 1;
    if (d > 4.2 + w.radius * 0.9) continue;
    if ((dx / d) * fxx + (dz / d) * fzz < 0.2) continue;
    damageWild(w, dmg, player.pos, knock);
    hit = true;
  }
  if (hit) sfx.hit(); else sfx.throw_();
}
function ridingAttack() {
  const e = player.riding; if (!e) return;
  if (cooldowns.attack > 0) return;
  cooldowns.attack = e.water ? 1.0 : 0.85;
  e.rig.play('attack', 0.55);
  explorer.swing();
  const sp = e.sp;
  const range = (sp.attackRange || 4) + 1.4;
  const fxx = Math.sin(e.yaw), fzz = Math.cos(e.yaw);
  let hit = false;
  for (const w of wilds) {
    if (w.exhausted) continue;
    const dx = w.pos.x - e.pos.x, dz = w.pos.z - e.pos.z; const d = Math.hypot(dx, dz) || 1;
    if (d > range + w.radius * 0.7) continue;
    if ((dx / d) * fxx + (dz / d) * fzz < 0.05) continue;
    damageWild(w, eDmg(e) * 1.6, e.pos, 3.5);
    hit = true;
  }
  if (hit) sfx.hit(); else sfx.bite();
}
function roarEffect(e, radius, dmg, stun, tameBonus) {
  spawnRing(e.pos.x, e.pos.y + 1.2, e.pos.z, 0xffb060, radius, 0.55);
  spawnRing(e.pos.x, e.pos.y + 1.2, e.pos.z, 0xff7040, radius * 1.05, 0.9);
  for (const w of wilds) {
    if (w.exhausted) continue;
    const d = Math.hypot(w.pos.x - e.pos.x, w.pos.z - e.pos.z);
    if (d < radius + w.radius) {
      damageWild(w, dmg, e.pos, 4, 0);
      if (!w.exhausted && !w.tamed) {
        w.stun = Math.max(w.stun, stun);
        w.state = 'idle'; w.retaliateT = 0; w.fleeT = 0; w.stateT = 1.5;
        if (tameBonus) addTame(w, tameBonus * w.sp.tameMul, true);
      }
    }
  }
}
function useSkill() {
  if (app.screen !== 'play') return;
  if (!player.riding) { pressAttack(); return; }
  const e = player.riding, sp = e.sp, sk = sp.skill;
  if ((app.skillCd[sp.id] || 0) > 0) { sfx.cooldown(); return; }
  app.skillCd[sp.id] = sk.cd;
  app.lastSkill = { id: sp.id, skill: sk.id, t: app.time };
  const fxx = Math.sin(e.yaw), fzz = Math.cos(e.yaw);
  if (sk.id === 'dash' || sk.id === 'charge' || sk.id === 'lunge' || sk.id === 'ram') {
    player.dashT = sk.id === 'charge' ? 0.66 : sk.id === 'ram' ? 0.5 : sk.id === 'lunge' ? 0.42 : 0.38;
    player.dashSpeed = (sk.id === 'charge' ? 24 : sk.id === 'ram' ? 23 : sk.id === 'lunge' ? 25 : 28) * clamp(e.radius / 1.3, 0.62, 1.3) * MAP_SPEED;
    player.dashHit = new Set();
    player.dashDmg = sk.id === 'charge' ? 42 : sk.id === 'lunge' ? 40 : sk.id === 'ram' ? 36 : 34;
    player.dashKnock = sk.id === 'charge' ? 7 : sk.id === 'ram' ? 3 : 3;
    player.dashStun = sk.id === 'ram' ? 2.2 : sk.id === 'charge' ? 1.2 : 0;
    player.dashCd = 0.25;
    e.rig.play('attack', 0.6);
    sfx.skill('dash');
  } else if (sk.id === 'fly') {
    if (!e.flying) {
      e.flying = true; player.flying = true; player.alt = Math.max(player.alt, 3.4);
      sfx.skill('fly'); toast('🪽 하늘로 날아올랐다! ⬆️⬇️ 버튼으로 높이를 조절하세요', 2.2);
    } else {
      e.flying = false; player.flying = false; sfx.skill('fly'); toast('🪽 천천히 내려간다', 1.6);
    }
    updateActionButtons();
  } else if (sk.id === 'tail') {
    e.rig.play('attack', 0.72); sfx.skill('tail');
    player.areaHitAt = app.time + 0.24;
    player.areaHit = { x: e.pos.x, z: e.pos.z, r: Math.max(6.5, e.radius * 2.6 + 3), dmg: 38, knock: 6, stun: 0, color: 0xffe08a };
  } else if (sk.id === 'roar') {
    e.rig.play('roar', 1.3); sfx.skill('roar'); app.shake = 0.55;
    roarEffect(e, 20, 20, 3.2, 0);
  } else if (sk.id === 'stomp') {
    e.rig.play('attack', 1.1); sfx.skill('stomp');
    player.areaHitAt = app.time + 0.5;
    player.areaHit = { x: e.pos.x, z: e.pos.z, r: 11 + e.radius, dmg: 46, knock: 7, stun: 1.6, color: 0xffb060, shake: 0.7 };
  } else if (sk.id === 'club') {
    e.rig.play('attack', 0.75); sfx.skill('tail');
    player.areaHitAt = app.time + 0.3;
    player.areaHit = { x: e.pos.x, z: e.pos.z, r: Math.max(6, e.radius * 2.4 + 2.5), dmg: 36, knock: 6, stun: 2.2, color: 0xd8c8a8 };
  } else if (sk.id === 'spin' || sk.id === 'maelstrom' || sk.id === 'shell') {
    e.rig.play('attack', 0.8); sfx.skill(sk.id === 'spin' ? 'tail' : 'dash');
    player.areaHitAt = app.time + 0.28;
    player.areaHit = { x: e.pos.x, z: e.pos.z, r: Math.max(6, e.radius * 2.5 + 2.5), dmg: sk.id === 'maelstrom' ? 44 : sk.id === 'shell' ? 34 : 38, knock: 6, stun: sk.id === 'shell' ? 1.4 : 0, color: 0x9ad8ff };
  } else if (sk.id === 'sonic') {
    e.rig.play('roar', 1.1); sfx.skill('roar');
    for (const w of wilds) {
      const d = Math.hypot(w.pos.x - e.pos.x, w.pos.z - e.pos.z);
      if (d < 18 + w.radius) {
        w.stun = Math.max(w.stun, 2.2); w.fleeT = 0; w.retaliateT = 0;
        if (w.state === 'chase') w.state = 'idle';
        if (!w.exhausted) addTame(w, 9 * w.sp.tameMul, false);
      }
    }
    spawnRing(e.pos.x, e.pos.y + 1.2, e.pos.z, 0xfff0a0, 18, 0.8);
    spawnRing(e.pos.x, e.pos.y + 1.2, e.pos.z, 0xffe27a, 18, 1.2);
    toast('📣 초음파 울음! 주변 야생 공룡들이 진정되고 호감이 올랐다', 2.2);
  } else if (sk.id === 'spit') {
    e.rig.play('attack', 0.6); sfx.skill('dash');
    for (const w of wilds) {
      if (w.exhausted) continue;
      const dx = w.pos.x - e.pos.x, dz = w.pos.z - e.pos.z; const d = Math.hypot(dx, dz) || 1;
      if (d < 16 + w.radius && (dx / d) * fxx + (dz / d) * fzz > 0.4) damageWild(w, 34, e.pos, 2, 2.4);
    }
    spawnRing(e.pos.x + fxx * 4, e.pos.y + 1.3, e.pos.z + fzz * 4, 0xa6f05a, 6, 0.5);
  }
  updateActionButtons();
}
function applyAreaHit() {
  const a = player.areaHit; if (!a) return;
  player.areaHit = null;
  const source = player.riding || { pos: new THREE.Vector3(a.x, 0, a.z) };
  spawnRing(a.x, (player.riding ? player.riding.pos.y : player.pos.y) + 0.9, a.z, a.color || 0xffe08a, a.r, 0.55);
  if (a.shake) app.shake = Math.max(app.shake, a.shake);
  for (const w of wilds) {
    if (w.exhausted) continue;
    const d = Math.hypot(w.pos.x - a.x, w.pos.z - a.z);
    if (d < a.r + w.radius) damageWild(w, a.dmg, source.pos, a.knock, a.stun);
  }
}

/* ── 탑승 ────────────────────────────────────────────── */
function mountEntity(e) {
  if (player.riding || !e) return false;
  // 20261226b: 유아기 하이브리드는 다 자랄 때까지 탑승 불가
  if (e.stage === 'baby') { toast(`${babyMsg(e)} — 다 자란 뒤에 안장을 씌우고 탈 수 있어`, 2.2); sfx.deny(); return false; }
  // 안장이 없으면 탑승 불가 — 제작에서 안장을 만들어야 한다
  if (!e.saddled) {
    if ((app.craft.saddle || 0) <= 0) {
      toast('🐴 안장이 필요해요! 🔨 제작에서 안장을 먼저 만들어 주세요', 2.8);
      sfx.deny();
      return false;
    }
    app.craft.saddle--;
    e.saddled = true;
    if (e.rig && e.rig.saddle) e.rig.saddle.visible = true;
    toast(`🐴 ${e.sp.name}에게 안장을 씌웠다! 이제 탈 수 있어요`, 2.2);
    updateInvHUD();
    if (app.craftOpen) renderCraft();
    saveWorld('saddle');
  }
  player.riding = e;
  e.state = 'ridden';
  const rig = e.rig;
  rig.group.add(explorer.group);
  explorer.group.position.set(rig.seat.x, rig.seat.y, rig.seat.z);
  explorer.group.rotation.set(0, 0, 0);
  explorer.group.scale.setScalar(1);
  explorer.setRiding(true);
  player.flying = !!e.flying;
  player.alt = e.alt || 0;
  app.camPitch = e.flying ? 0.24 : 0.27;
  sfx.click();
  toast(`${e.sp.emoji} ${e.sp.name} 탑승! 화면을 탭해 공격하고 ✨ 버튼으로 [${e.sp.skill.icon} ${e.sp.skill.name}]`, 2.4);
  updateActionButtons();
  return true;
}
function dismount(force = false) {
  const e = player.riding;
  if (!e) return;
  e.flying = false; player.flying = false; player.alt = 0; e.alt = 0;
  e.rig.group.remove(explorer.group);
  scene.add(explorer.group);
  explorer.group.scale.setScalar(1);
  explorer.group.rotation.set(0, 0, 0);
  explorer.setRiding(false);
  const rx = Math.cos(e.yaw), rz = -Math.sin(e.yaw);
  let px = e.pos.x + rx * (e.radius + 0.9), pz = e.pos.z + rz * (e.radius + 0.9);
  if (e.water) {
    // 바다 생물에서 내리면 물에 뜬 채 헤엄
    if (!isDeepWater(px, pz)) { const a = rand(TAU); px = e.pos.x + Math.cos(a) * (e.radius + 0.8); pz = e.pos.z + Math.sin(a) * (e.radius + 0.8); if (!isDeepWater(px, pz)) { px = e.pos.x; pz = e.pos.z + 1.5; } }
    player.pos.set(px, WORLD.waterY - 0.85, pz);
    player.swim = true;
  } else {
    if (e.sp.amphibious && heightAt(px, pz) < WORLD.waterY - 0.5) {
      // 반수생 공룡에서 물위에서 내리면 플레이어는 헤엄친다
      player.pos.set(px, WORLD.waterY - 0.85, pz);
      player.swim = true;
    } else {
      if (heightAt(px, pz) < WORLD.waterY - 0.5) { px = e.pos.x - rx * (e.radius + 0.9); pz = e.pos.z - rz * (e.radius + 0.9); }
      if (heightAt(px, pz) < WORLD.waterY - 0.5) { const p = findLandNear(player.pos.x, player.pos.z, 50); px = p.x; pz = p.z; }
      player.pos.set(px, heightAt(px, pz), pz);
      settleOutOfObstacles(player.pos, walkCollR); player.pos.y = heightAt(player.pos.x, player.pos.z); // 20261225b: 나무·바위 안에 내리지 않게
    }
  }
  player.yaw = e.yaw;
  e.pos.y = e.water ? WORLD.waterY - e.submerge : heightAt(e.pos.x, e.pos.z);
  e.state = 'follow'; e.mode = 'follow';
  e.gait = 0;
  player.riding = null;
  app.camYaw = e.yaw;
  sfx.click();
  updateActionButtons();
}
function pressMount() {
  if (app.screen !== 'play') return;
  if (cooldowns.mount > 0) return;
  cooldowns.mount = 0.35;
  if (player.boat) { leaveBoat(); return; }
  if (player.riding) { dismount(); return; }
  let best = null, bd = 1e9;
  for (const e of party) {
    const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
    const reach = e.water ? 7 : 6;
    if (d < reach && d < bd) { bd = d; best = e; }
  }
  if (best) { mountEntity(best); return; }
  if (boat && Math.hypot(boat.pos.x - player.pos.x, boat.pos.z - player.pos.z) <= 16) { boardBoat(); return; }
  toast('가까이에 탑승할 길들인 공룡이나 배가 없어요! 🦕 파티에서 소환하거나 물가에서 ⛵를 눌러 보세요'); sfx.deny();
}

/* ── 플레이어 업데이트 ───────────────────────────────── */
function readInput() {
  let kx = 0, ky = 0;
  const k = input.keys;
  if (k.KeyW || k.ArrowUp) ky += 1;
  if (k.KeyS || k.ArrowDown) ky -= 1;
  if (k.KeyA || k.ArrowLeft) kx -= 1;
  if (k.KeyD || k.ArrowRight) kx += 1;
  let jx = input.jx + kx, jy = input.jy + ky;
  if (app.debugInput) { jx = app.debugInput.x || 0; jy = app.debugInput.y || 0; }
  const len = Math.hypot(jx, jy);
  if (len > 1) { jx /= len; jy /= len; }
  return { jx, jy, mag: Math.min(1, len) };
}
function camBasis() {
  const cy = app.camYaw;
  // 카메라 정면 F=(sin cy, cos cy) 기준, 오른손 좌표계의 화면 오른쪽 벡터는 F × Up = (-cos cy, sin cy)
  return { fx: Math.sin(cy), fz: Math.cos(cy), rx: -Math.cos(cy), rz: Math.sin(cy) };
}
function updatePlayer(dt) {
  const { jx, jy, mag } = readInput();
  if (player.boat) { updateBoat(dt, jx, jy, mag); return; }
  if (player.riding) { updateRiding(dt, jx, jy, mag); return; }
  // 도보 / 수영 (달리기: Shift 키 또는 🏃 HUD 토글)
  const swimming = heightAt(player.pos.x, player.pos.z) < WORLD.waterY - 0.85;
  player.swim = swimming;
  const sprintOn = isSprinting() && !swimming;
  player.sprinting = sprintOn && mag > 0.08;
  if (mag > 0.08) {
    const { fx, fz, rx, rz } = camBasis();
    let dx = fx * jy + rx * jx, dz = fz * jy + rz * jx;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const wantYaw = Math.atan2(dx, dz);
    const sharp = Math.abs(angleDiff(player.yaw, wantYaw)) > 1.2; // 뒤로 등 반대 방향으로 꺾을 때
    const speed = (swimming ? SWIM_SPEED : (sprintOn ? WALK_SPEED * SPRINT_MUL : WALK_SPEED)) * (sharp ? 0.9 : 1);
    let nx = player.pos.x + dx * speed * mag * dt, nz = player.pos.z + dz * speed * mag * dt;
    const d = Math.hypot(nx, nz);
    const LIM = WORLD.playRadius;
    if (d > LIM) { nx = nx / d * LIM; nz = nz / d * LIM; }
    // 외곽 산맥 급경사 제한
    if (heightAt(nx, nz) < 46) { player.pos.x = nx; player.pos.z = nz; }
    player.yaw = dampAngle(player.yaw, wantYaw, sharp ? 16 : 12, dt);
    player.gait = damp(player.gait, mag * (sprintOn ? 1.55 : 1), 10, dt);
    // 뒤로 향할 때는 카메라 자동 추적을 멈춰, 제자리에서 빙글빙글 도는 현상 없이 자연스럽게 돌아서게 한다
    if (app.camFollowPause <= 0 && jy > -0.2) app.camYaw = dampAngle(app.camYaw, player.yaw, 1.5, dt);
    player.stepT += dt * (sprintOn ? 2.7 : 0.8 + mag);
    if (player.stepT > 0.4) { player.stepT = 0; sfx.step(false); }
    // 달리기 발밑 흙먼지 + 속도감
    if (sprintOn) {
      player.dustT += dt * (11 + mag * 5);
      if (player.dustT > 1) {
        player.dustT = 0;
        spawnDustPuff(player.pos.x - dx * 0.6, player.pos.y + 0.05, player.pos.z - dz * 0.6, rootDustColor(), 1.05);
      }
      if (Math.random() < dt * 9) spawnDustPuff(player.pos.x - dx * 0.9 + rand(-0.5, 0.5), player.pos.y + 0.05, player.pos.z - dz * 0.9 + rand(-0.5, 0.5), rootDustColor(), 0.7);
    } else player.dustT = 0;
  } else {
    player.gait = damp(player.gait, 0, 10, dt);
    player.dustT = 0;
  }
  // 20261225b: 나무·바위·야영지 소품 충돌 — 가장자리를 따라 미끄러지며 빠져나온다
  resolveObstacles(player, walkCollR);
  const gh = heightAt(player.pos.x, player.pos.z);
  if (player.swim) player.pos.y = damp(player.pos.y, WORLD.waterY - 0.85, 8, dt);
  else player.pos.y = damp(player.pos.y, gh, 20, dt);
  explorer.group.position.copy(player.pos);
  explorer.group.rotation.y = player.yaw;
  explorer.update(dt, player.gait, app.time);
  // 수영 자세
  explorer.body.rotation.x = lerp(explorer.body.rotation.x, player.swim ? 1.05 : 0, 1 - Math.exp(-10 * dt));
  explorer.body.position.y = lerp(explorer.body.position.y, player.swim ? 0.55 : 0, 1 - Math.exp(-10 * dt));
  if (player.riding) return;
  // 플레이어와 공룡 소프트 충돌(가까이 붙는 것 방지)
  for (const w of wilds) {
    const dx = player.pos.x - w.pos.x, dz = player.pos.z - w.pos.z; const d = Math.hypot(dx, dz);
    const minD = w.radius * 0.62 + 0.45;
    if (d > 0.001 && d < minD && !w.exhausted) { const push = (minD - d); player.pos.x += dx / d * push; player.pos.z += dz / d * push; }
  }
}
function updateRiding(dt, jx, jy, mag) {
  const e = player.riding, sp = e.sp;
  const boostOn = isSprinting();
  player.sprinting = boostOn && mag > 0.08;
  const { fx, fz, rx, rz } = camBasis();
  let dx = 0, dz = 0;
  if (mag > 0.08) {
    dx = fx * jy + rx * jx; dz = fz * jy + rz * jx;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  }
  let speed = 0;
  const wantYaw = (dx || dz) ? Math.atan2(dx, dz) : e.yaw;
  const sharp = (dx || dz) && Math.abs(angleDiff(e.yaw, wantYaw)) > 1.25; // 뒤로 조작 시 제자리 선회 후 전진
  if (e.flying) {
    const fs = eSpd(e, (sp.flySpeed || 15) * MAP_SPEED);
    speed = mag > 0.08 ? fs * (0.72 + 0.28 * mag) * (boostOn ? 1.18 : 1) * (sharp ? 0.6 : 1) : 2.2;
    if (dx || dz) e.yaw = dampAngle(e.yaw, wantYaw, sharp ? 3.6 : 2.0, dt);
    e.pos.x += Math.sin(e.yaw) * speed * dt;
    e.pos.z += Math.cos(e.yaw) * speed * dt;
    const d = Math.hypot(e.pos.x, e.pos.z); const LIM = WORLD.playRadius - 8; if (d > LIM) { e.pos.x = e.pos.x / d * LIM; e.pos.z = e.pos.z / d * LIM; }
    let dAlt = ((input.up ? 6.5 : 0) - (input.down ? 7.5 : 0)) * dt;
    if (!input.up && !input.down && player.alt < 3.4) dAlt = 2.2 * dt; // 이륙 직후 최소 고도 확보
    player.alt = clamp(player.alt + dAlt, 0, 48);
    e.alt = player.alt;
    if (player.alt < 2.2) resolveObstacles(e, rideCollR(e)); // 20261225b: 고도 2.2m 이상이면 지상 장애물을 넘어간다
    const ground = Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY);
    e.pos.y = ground + player.alt;
    if (input.down && player.alt <= 0.06) { e.flying = false; player.flying = false; e.alt = 0; sfx.skill('fly'); toast('🪽 착륙!', 1.4); updateActionButtons(); }
  } else if (e.water) {
    speed = mag > 0.08 ? eSpd(e, sp.mountedSpeed * MAP_SPEED) * (0.5 + 0.5 * mag) * (boostOn ? 1.22 : 1) * (sharp ? 0.55 : 1) : 0;
    if (dx || dz) e.yaw = dampAngle(e.yaw, wantYaw, sharp ? 4.4 : 2.8, dt);
    const nx = e.pos.x + Math.sin(e.yaw) * speed * dt, nz = e.pos.z + Math.cos(e.yaw) * speed * dt;
    if (isDeepWater(nx, nz) && distOfOcean(nx, nz) < WORLD.ocean.r - 2) { e.pos.x = nx; e.pos.z = nz; } else speed = 0;
    e.pos.y = damp(e.pos.y, WORLD.waterY - e.submerge + Math.sin(app.time * 1.6) * 0.05, 6, dt);
  } else {
    speed = mag > 0.08 ? eSpd(e, sp.mountedSpeed * MAP_SPEED) * (0.55 + 0.45 * mag) * (boostOn ? 1.22 : 1) * (sharp ? 0.42 : 1) * (isSwimmer(sp, e.pos.x, e.pos.z) ? 0.6 : 1) : 0;
    if (dx || dz) e.yaw = dampAngle(e.yaw, wantYaw, sharp ? 4.8 : 2.8, dt);
    if (player.dashT > 0) {
      player.dashT -= dt;
      speed = player.dashSpeed;
      // 대시 중 충돌 판정
      if (player.dashT > 0.02 || true) {
        for (const w of wilds) {
          if (w.exhausted || player.dashHit.has(w.uid)) continue;
          const d = Math.hypot(w.pos.x - e.pos.x, w.pos.z - e.pos.z);
          if (d < e.radius + w.radius + 2.4) {
            player.dashHit.add(w.uid);
            damageWild(w, player.dashDmg, e.pos, player.dashKnock, player.dashStun);
            sfx.hit(); app.shake = Math.max(app.shake, 0.3);
            spawnRing(w.pos.x, w.pos.y + 1, w.pos.z, 0xffd27a, 4.5, 0.4);
          }
        }
      }
    }
    const nx = e.pos.x + Math.sin(e.yaw) * speed * dt, nz = e.pos.z + Math.cos(e.yaw) * speed * dt;
    if (heightAt(nx, nz) > WORLD.waterY - 0.7 || sp.amphibious) { e.pos.x = nx; e.pos.z = nz; } else if (speed > 0 && player.dashCd <= 0) {
      if (speed < 6) pushFloatMsg('여기는 물이 깊어 들어갈 수 없어요!');
      speed = 0;
    }
    const dR = Math.hypot(e.pos.x, e.pos.z); const LIM = WORLD.playRadius; if (dR > LIM) { e.pos.x = e.pos.x / dR * LIM; e.pos.z = e.pos.z / dR * LIM; }
    resolveObstacles(e, rideCollR(e)); // 20261225b: 탑승 공룡도 나무·바위를 통과하지 못한다
    if (isSwimmer(sp, e.pos.x, e.pos.z)) {
      // 반수생 공룡 탑승 중 물에 들어가면 수면에 떠서 헤엄
      e.swimming = true;
      e.pos.y = damp(e.pos.y, swimY() + Math.sin(app.time * 2.0) * 0.07, 5, dt);
    } else {
      e.swimming = false;
      e.pos.y = heightAt(e.pos.x, e.pos.z);
    }
    // 탑승 중 스킬(포효 등)용 궤적
    if (player.dashT > 0) spawnRing(e.pos.x, e.pos.y + 0.4, e.pos.z, 0xffe0a0, e.radius + 1.5, 0.25);
  }
  e.gait = damp(e.gait, speed > 0.3 ? clamp(speed / (sp.run || 6), 0.3, 1) : 0, 8, dt);
  e.moving = speed > 0.3;
  if (app.camFollowPause <= 0 && jy > -0.2) app.camYaw = dampAngle(app.camYaw, e.yaw, e.flying ? 1.15 : 1.6, dt);
  e.rig.update(app.time, dt, e.gait, { flying: e.flying, exhausted: false });
  e.group.position.copy(e.pos);
  e.group.rotation.y = e.yaw;
  // 탑승 중 발소리
  if (speed > 1) { player.stepT += dt * (0.6 + speed / 8); if (player.stepT > 0.34) { player.stepT = 0; sfx.step(e.radius > 1.4); } }
  // 그림자
  e.shadow.position.set(e.pos.x, Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY + 0.06), e.pos.z);
  const hAlt = e.water ? 0 : Math.max(0, e.pos.y - heightAt(e.pos.x, e.pos.z));
  const k = clamp(1 - hAlt / 42, 0.25, 1);
  e.shadow.scale.setScalar(e.sp.radius * 1.45 * k);
  e.shadow.material.opacity = 0.26 * k;
}
let _floatMsgT = 0;
function pushFloatMsg(msg) {
  if (app.time - _floatMsgT < 3) return;
  _floatMsgT = app.time;
  toast(msg, 1.6);
}

/* ── 야생 AI ─────────────────────────────────────────── */
function canReach(e) {
  if (e.water) return player.swim || (player.riding && player.riding.water);
  if (player.swim) return false;
  if (player.riding && player.riding.flying && player.alt > 2.5) return false;
  if (e.flying) return false;
  return true;
}
function updateWild(e, dt) {
  const sp = e.sp;
  if (e.attackCd > 0) e.attackCd -= dt;
  // 넉백 이동
  if (e.knock.lengthSq() > 0.04) {
    const nx = e.pos.x + e.knock.x * dt, nz = e.pos.z + e.knock.z * dt;
    const ok = e.water ? isDeepWater(nx, nz) : (heightAt(nx, nz) > WORLD.waterY - 0.7);
    if (ok) { e.pos.x = nx; e.pos.z = nz; if (!e.water) resolveObstacles(e, wildCollR(e), { airAlt: e.flying ? e.alt : 0 }); }
    e.knock.multiplyScalar(Math.exp(-5.5 * dt));
  }
  // 기절 상태
  if (e.exhausted) {
    e.exhaustT -= dt;
    if (e.exhaustT <= 0) {
      e.exhausted = false; e.hp = Math.round(e.maxHp * 0.4); e.state = 'idle'; e.stateT = 1.5;
      toast(`${sp.name}이(가) 다시 일어섰다`, 1.6);
    } else {
      e.gait = damp(e.gait, 0, 8, dt);
      e.rig.update(app.time, dt, 0, { flying: false, exhausted: true });
      if (e.water) e.pos.y = damp(e.pos.y, WORLD.waterY - 0.15, 3, dt);
      syncEntity(e);
      return;
    }
  }
  if (e.stun > 0) {
    e.stun -= dt;
    e.gait = damp(e.gait, 0, 8, dt);
    e.flying = e.flying && !e.tamed;
    e.rig.update(app.time, dt, 0, { flying: sp.temper !== 'gentle' ? e.flying && false : false });
    if (e.water) e.pos.y = damp(e.pos.y, WORLD.waterY - e.submerge, 4, dt);
    else e.pos.y = e.flying ? groundYOf(e.pos.x, e.pos.z) + e.alt : groundYOf(e.pos.x, e.pos.z);
    syncEntity(e);
    if (e.vx) e.vx = 0;
    return;
  }
  if (e.fleeT > 0) e.fleeT -= dt;
  if (e.retaliateT > 0) e.retaliateT -= dt;
  if (e.tame > 0 && app.time - e.lastTameT > 9) e.tame = Math.max(0, e.tame - 1.0 * dt);

  const dP = distE(e);
  const isFlyer = sp.id === 'ptera' || sp.id === 'quetzal' || sp.id === 'dimorpho';
  let aggro = false;
  const aggroR = sp.aggro * (sp.temper === 'aggressive' ? AGGRO_DIST_MUL : 1);
  if (sp.temper === 'aggressive' && dP < aggroR && canReach(e) && e.stage !== 'baby') aggro = true; // 20261226b: 유아기 하이브리드는 선공하지 않는다 (온순)

  // 좋아하는 먹이가 근처에 있으면 약화된 배고픈 공룡은 경계·반격보다 먹이를 먼저 찾는다
  const hungryFood = canTameNow(e) ? nearestFoodFor(e) : null;

  // 상태 전이 (먹이 유인이 최우선 — 약화된 공룡은 반격 중에도·겁에 질린 상태에서도 먹이를 보면 멈춰 먹는다)
  if (hungryFood && e.state !== 'eat') {
    e.state = 'toFood'; e.targetFood = hungryFood;
  } else if (e.fleeT > 0) {
    e.state = 'flee';
  } else if (aggro || e.retaliateT > 0) {
    if (e.state !== 'chase') {
      if (e.state !== 'flee' && app.time - (e.lastRoarT || -9) > 3) {
        e.lastRoarT = app.time;
        e.rig.play('roar', 1.0);
        sfx.roar(clamp(sp.radius / 1.2, 0.55, 2));
      }
      e.state = 'chase';
    }
  } else if (e.state === 'chase' || e.state === 'flee') {
    e.state = 'idle'; e.stateT = rand(0.8, 2);
  }

  let tx = e.pos.x, tz = e.pos.z, speed = 0, gaitT = 0.4;
  if (e.state === 'toFood') {
    const f = e.targetFood;
    if (!f || f.dead) { e.state = 'idle'; e.stateT = 1; e.targetFood = null; }
    else {
      tx = f.pos.x; tz = f.pos.z;
      const d = Math.hypot(tx - e.pos.x, tz - e.pos.z);
      if (d < Math.max(1.4, e.radius * 0.72 + 0.9)) {
        const gain = foodGainFor(e, f.type);
        f.dead = true;
        e.targetFood = null;
        e.state = 'eat'; e.stateT = 1.5;
        e.rig.play('eat', 1.5);
        sfx.eat();
        if (gain > 0) addTame(e, gain, true);
      } else { speed = sp.run * 0.66; gaitT = 0.8; }
    }
  } else if (e.state === 'eat') {
    e.stateT -= dt;
    if (e.stateT <= 0) { e.state = 'idle'; e.stateT = rand(1, 2.5); }
  } else if (e.state === 'chase') {
    tx = player.pos.x; tz = player.pos.z;
    const range = e.radius + 1.5 + (e.water ? 1.2 : 0) + (player.riding ? player.riding.radius * 0.6 : 0);
    if (dP < range) {
      if (e.attackCd <= 0) {
        e.attackCd = sp.attackCd * (sp.temper === 'aggressive' ? AGGRO_CD_MUL : 1);
        e.rig.play('attack', 0.55);
        sfx.bite();
        wildAttack(e, Math.round(sp.dmg * (sp.temper === 'aggressive' ? AGGRO_DMG_MUL : 1)));
      }
    } else { speed = sp.run * 0.84 * (sp.temper === 'aggressive' ? AGGRO_CHASE_MUL : 1); gaitT = 1; }
    if (dP > aggroR * 2.4 + 18) { e.state = 'idle'; e.stateT = 1; e.retaliateT = 0; }
  } else if (e.state === 'flee') {
    const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z; const d = Math.hypot(dx, dz) || 1;
    tx = e.pos.x + (dx / d) * 14; tz = e.pos.z + (dz / d) * 14;
    speed = sp.run * 0.95; gaitT = 1;
    if (d > 30) e.fleeT = Math.min(e.fleeT, 0.1);
  } else {
    e.stateT -= dt;
    if (e.state === 'wander') {
      const d = Math.hypot(e.wanderTarget.x - e.pos.x, e.wanderTarget.z - e.pos.z);
      if (d < 1.4 || e.stateT <= 0) { e.state = 'idle'; e.stateT = rand(1.5, 4.5); }
      else { tx = e.wanderTarget.x; tz = e.wanderTarget.z; speed = sp.walk; gaitT = 0.45; }
    } else {
      if (e.stateT <= 0) {
        e.state = 'wander'; e.stateT = rand(6, 12);
        if (e.water) { const a = rand(TAU), r = Math.sqrt(Math.random()) * (WORLD.ocean.deep - 20); e.wanderTarget.x = WORLD.ocean.x + Math.cos(a) * r; e.wanderTarget.z = WORLD.ocean.z + Math.sin(a) * r; }
        else { const a = rand(TAU), r = Math.sqrt(Math.random()) * e.homeR; e.wanderTarget.x = e.home.x + Math.cos(a) * r; e.wanderTarget.z = e.home.z + Math.sin(a) * r; }
        // 가끔 배회 중 고개 숙여 먹이 흉내
        e.idleActT -= 5;
      }
    }
  }

  // 이동
  e.moving = speed > 0.2;
  if (e.moving) {
    const dx = tx - e.pos.x, dz = tz - e.pos.z;
    const wantYaw = Math.atan2(dx, dz);
    e.yaw = dampAngle(e.yaw, wantYaw, 5, dt);
    const step = speed * WILD_SPEED * dt * (e.stage === 'baby' ? 0.55 : 1); // 20261226b: 아기 공룡은 느릿느릿
    const nx = e.pos.x + Math.sin(e.yaw) * step, nz = e.pos.z + Math.cos(e.yaw) * step;
    if (e.water) {
      if (isDeepWater(nx, nz) && distOfOcean(nx, nz) < WORLD.ocean.r - 6) { e.pos.x = nx; e.pos.z = nz; }
      else if (e.state === 'wander') { e.state = 'idle'; e.stateT = rand(0.5, 1.5); }
      else if (e.state === 'chase') { /* 해안에 걸려 있음 */ }
    } else if (e.flying && !e.tamed && isFlyer) {
      e.pos.x = nx; e.pos.z = nz;
    } else if (heightAt(nx, nz) > WORLD.waterY - 0.72 || sp.amphibious) {
      e.pos.x = nx; e.pos.z = nz;
    } else if (e.state === 'wander') { e.state = 'idle'; e.stateT = rand(0.5, 1.5); }
    // 20261225b: 야생 공룡도 지상에서는 장애물을 통과하지 못한다 (비행 중 고도 2.2m 이상이면 넘어감)
    if (!e.water) resolveObstacles(e, wildCollR(e), { airAlt: (isFlyer && e.flying && !e.tamed) ? e.alt : 0 });
    if (e.state === 'wander' && Math.hypot(e.pos.x - e.home.x, e.pos.z - e.home.z) > e.homeR + 4) { e.state = 'idle'; e.stateT = 0.6; }
  }

  // 비행 고도 & 위치
  if (isFlyer && !e.tamed) {
    const wantFly = !(e.state === 'toFood' || e.state === 'eat');
    if (e.exhausted) e.flying = false;
    else if (e.flying !== wantFly) { e.flying = wantFly; if (!wantFly) e.alt = Math.min(e.alt, 0.01); }
    const targetAlt = e.flying ? e.flyAlt : 0;
    e.alt = damp(e.alt, targetAlt, e.flying ? 0.9 : 1.8, dt);
  }
  if (e.water) {
    e.pos.y = damp(e.pos.y, WORLD.waterY - e.submerge + Math.sin(app.time * 1.6 + e.uid) * 0.05, 5, dt);
  } else if (isSwimmer(sp, e.pos.x, e.pos.z)) {
    // 반수생 종이 물에 들어간 경우 — 수면에 떠서 헤엄
    e.swimming = true;
    e.pos.y = damp(e.pos.y, swimY() + Math.sin(app.time * 2.1 + e.uid) * 0.07, 5, dt);
  } else {
    e.swimming = false;
    const gy = isFlyer ? Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY - 0.2) : heightAt(e.pos.x, e.pos.z);
    e.pos.y = gy + e.alt;
  }

  e.gait = damp(e.gait, e.moving ? (e.swimming ? gaitT * 0.62 : gaitT) : 0, 8, dt);
  if (dP < 105) e.rig.update(app.time, dt, e.gait, { flying: e.flying, exhausted: false, spread: false });
  syncEntity(e);
}
function wildAttack(e, dmg) {
  const riding = player.riding;
  let real = riding ? Math.max(1, Math.round(dmg * 0.7)) : dmg;
  // 20261225a: 장착한 방어구 총 방어력만큼 피해 감소 (최대 65%) + 고급 강철 안장 소지 시 탑승 피해 20% 추가 감소
  const def = playerDefense();
  if (def > 0) real = Math.max(1, Math.round(real * (1 - Math.min(0.65, def / 100))));
  if (riding && (player.inv.pro_saddle || 0) > 0) real = Math.max(1, Math.round(real * 0.8));
  player.hp = Math.max(0, player.hp - real);
  app.shake = Math.max(app.shake, 0.28);
  flashDamage(); sfx.hurt();
  spawnFloat(player.pos.x, (riding ? player.pos.y + 2.2 + riding.rig.height * 0.3 : player.pos.y + 2.1), player.pos.z, '-' + real, 'dmg');
  if (player.hp <= 0) faint();
}
function faint() {
  if (player.riding) dismount(true);
  player.hp = player.maxHp;
  const p = findLandNear(app.spawn.x, app.spawn.z + 6, 30);
  player.pos.set(p.x, heightAt(p.x, p.z), p.z);
  settleOutOfObstacles(player.pos, walkCollR); player.pos.y = heightAt(player.pos.x, player.pos.z);
  player.yaw = Math.PI; app.camYaw = Math.PI; player.swim = false;
  for (const e of party) {
    if (e === player.riding) continue;
    if (e.water) { e.pos.set(WORLD.ocean.x + rand(-30, 30), WORLD.waterY - e.submerge, WORLD.ocean.z + rand(-30, 30)); continue; }
    const a = rand(TAU);
    const q = findLandNear(p.x + Math.cos(a) * (4 + e.radius), p.z + Math.sin(a) * (4 + e.radius), 30);
    e.pos.set(q.x, heightAt(q.x, q.z), q.z); e.alt = 0; e.yaw = player.yaw;
  }
  toast('💫 정신을 잃었다… 눈을 뜨니 캠프다', 2.8);
  updateHUD();
}

/* ── 동료(길들인 공룡) 업데이트 ──────────────────────── */
function companionAttack(e, w) {
  e.rig.play('attack', 0.55);
  const dmg = Math.round(eDmg(e) * 1.4);
  damageWild(w, dmg, e.pos, 2.5);
  sfx.bite();
}
function updateCompanion(e, dt) {
  if (e === player.riding) return; // updateRiding에서 처리
  const sp = e.sp;
  if (e.attackCd > 0) e.attackCd -= dt;
  if (e.stun > 0) e.stun -= dt;
  if (e.knock.lengthSq() > 0.04) {
    const nx = e.pos.x + e.knock.x * dt, nz = e.pos.z + e.knock.z * dt;
    const ok = e.water ? isDeepWater(nx, nz) : (heightAt(nx, nz) > WORLD.waterY - 0.7);
    if (ok) { e.pos.x = nx; e.pos.z = nz; if (!e.water) resolveObstacles(e, wildCollR(e)); }
    e.knock.multiplyScalar(Math.exp(-5.5 * dt));
  }
  let hostile = null, hd = 1e9;
  if (!e.water && e.mode !== 'stay' && sp.temper !== 'gentle' ? true : !e.water && e.mode !== 'stay') {
    for (const w of wilds) {
      if (w.exhausted) continue;
      const d = Math.hypot(w.pos.x - e.pos.x, w.pos.z - e.pos.z);
      const threatening = w.state === 'chase' || w.retaliateT > 0;
      if (threatening && d < 26 && d < hd) { hostile = w; hd = d; }
    }
  }
  let tx = e.pos.x, tz = e.pos.z, speed = 0, gaitT = 0.4;
  if (hostile) {
    tx = hostile.pos.x; tz = hostile.pos.z;
    const range = e.radius * 0.8 + hostile.radius * 0.8 + 2.4;
    if (hd < range) {
      if (e.attackCd <= 0) { e.attackCd = 1.45; companionAttack(e, hostile); }
    } else { speed = sp.run * 0.92; gaitT = 1; }
  } else if (e.mode === 'stay') {
    speed = 0;
  } else {
    // 따라오기
    const idx = e.slot;
    const side = (idx % 2 ? 1 : -1) * (0.6 + 0.4 * (Math.floor(idx / 2) % 2));
    const back = (2.0 + e.radius * 1.5) * (1 + Math.floor(idx / 4) * 0.5);
    const fxx = Math.sin(player.yaw), fzz = Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    if (e.water) {
      // 바다 생물은 플레이어가 바다 근처일 때만 따라온다
      const nearOcean = distOfOcean(player.pos.x, player.pos.z) < WORLD.ocean.r - 40;
      if (nearOcean) {
        let gx = player.pos.x - fxx * back, gz = player.pos.z - fzz * back;
        // 목표가 육지면 바다 안쪽으로 보정
        for (let t = 0; t < 12 && !isDeepWater(gx, gz); t++) { gx = lerp(gx, WORLD.ocean.x, 0.25); gz = lerp(gz, WORLD.ocean.z, 0.25); }
        tx = gx; tz = gz;
        const d = Math.hypot(tx - e.pos.x, tz - e.pos.z);
        const dp = distE(e);
        if (dp > 140) { e.pos.set(WORLD.ocean.x + rand(-30, 30), WORLD.waterY - e.submerge, WORLD.ocean.z + rand(-30, 30)); }
        else if (d > 2.5) { speed = eSpd(e, sp.mountedSpeed * 0.78 * MAP_SPEED); gaitT = 0.8; }
      }
    } else {
      tx = player.pos.x - fxx * back + rx * side * back * 0.7;
      tz = player.pos.z - fzz * back + rz * side * back * 0.7;
      const dp = distE(e);
      const d = Math.hypot(tx - e.pos.x, tz - e.pos.z);
      if (dp > 80) {
        const a = rand(TAU);
        const q = findLandNear(player.pos.x + Math.cos(a) * (3 + e.radius), player.pos.z + Math.sin(a) * (3 + e.radius), 40);
        if (heightAt(q.x, q.z) > WORLD.waterY + 0.3) { e.pos.x = q.x; e.pos.z = q.z; settleOutOfObstacles(e.pos, wildCollR(e)); e.pos.y = heightAt(e.pos.x, e.pos.z); e.alt = 0; e.yaw = player.yaw; }
      } else if (d > 1.8) {
        speed = (dp > 18 ? eSpd(e, sp.run * 0.98) : dp > 7 ? eSpd(e, sp.run * 0.72) : eSpd(e, sp.walk * 1.55)) * MAP_SPEED;
        gaitT = dp > 18 ? 1 : dp > 7 ? 0.72 : 0.42;
      }
    }
  }
  e.moving = speed > 0.2;
  if (e.moving) {
    const dx = tx - e.pos.x, dz = tz - e.pos.z;
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 5, dt);
    const step = speed * dt;
    const nx = e.pos.x + Math.sin(e.yaw) * step, nz = e.pos.z + Math.cos(e.yaw) * step;
    if (e.water) { if (isDeepWater(nx, nz)) { e.pos.x = nx; e.pos.z = nz; } }
    else if (heightAt(nx, nz) > WORLD.waterY - 0.72 || e.sp.amphibious) { e.pos.x = nx; e.pos.z = nz; }
    else { e.state = 'idle'; }
    if (!e.water) resolveObstacles(e, wildCollR(e)); // 20261225b: 동료 공룡도 장애물을 피해 따라온다
  }
  if (e.water) e.pos.y = damp(e.pos.y, WORLD.waterY - e.submerge + Math.sin(app.time * 1.8 + e.uid) * 0.05, 5, dt);
  else if (isSwimmer(e.sp, e.pos.x, e.pos.z)) { e.swimming = true; e.pos.y = damp(e.pos.y, swimY() + Math.sin(app.time * 1.9 + e.uid) * 0.07, 5, dt); }
  else { e.swimming = false; e.pos.y = heightAt(e.pos.x, e.pos.z); }
  e.flying = false; e.alt = 0;
  e.gait = damp(e.gait, e.moving ? gaitT : 0, 8, dt);
  if (distE(e) < 95) e.rig.update(app.time, dt, e.gait, { flying: false });
  syncEntity(e);
}

/* ── 카메라 ──────────────────────────────────────────── */
function updateCamera(dt, snap = false) {
  if (app.screen === 'start' || app.screen === 'loading') {
    const a = app.time * 0.12 + 0.6;
    const cx = Math.sin(a) * 17, cz = Math.cos(a) * 17 + 2;
    camera.position.set(cx, heightAt(cx, cz) + 5.8, cz);
    camera.lookAt(0, 2.2, -0.5);
    return;
  }
  const ridden = player.riding;
  let dist, lookY, basePitch;
  if (player.boat) {
    dist = 12.8; lookY = 1.9; basePitch = 0.27;
  } else if (ridden) {
    const fly = ridden.flying;
    dist = 7.5 + ridden.radius * 3.3 + (fly ? 4 + player.alt * 0.1 : 0);
    lookY = (ridden.water ? 1.0 : ridden.rig.height * 0.55) + (fly ? -0.6 : 0);
    basePitch = fly ? 0.3 : 0.3;
  } else { dist = 9.4; lookY = 1.5; basePitch = 0.27; }
  const targetPos = player.boat ? boat.pos : ridden ? ridden.pos : player.pos;
  const tgt = new THREE.Vector3(targetPos.x, targetPos.y + lookY * 0.82, targetPos.z);
  const cp = clamp(app.camPitch, 0.05, 1.15);
  const horiz = Math.cos(cp) * dist, vert = Math.sin(cp) * dist + 1.0;
  let cx = tgt.x - Math.sin(app.camYaw) * horiz;
  let cz = tgt.z - Math.cos(app.camYaw) * horiz;
  let cy = tgt.y + vert;
  const minY = Math.max(heightAt(cx, cz), WORLD.waterY) + 1.2;
  if (cy < minY) cy = minY;
  if (snap) camera.position.set(cx, cy, cz);
  else {
    const k = 1 - Math.exp(-7 * dt);
    camera.position.x = lerp(camera.position.x, cx, k);
    camera.position.y = lerp(camera.position.y, cy, k);
    camera.position.z = lerp(camera.position.z, cz, k);
  }
  if (app.shake > 0) {
    app.shake = Math.max(0, app.shake - dt * 2.4);
    camera.position.x += (Math.random() - 0.5) * app.shake;
    camera.position.y += (Math.random() - 0.5) * app.shake;
  }
  camera.lookAt(tgt.x, tgt.y + 0.25, tgt.z);
}

/* ── 대기 상태 변화(바이옴 분위기) ───────────────────── */
const atm = {
  fog: new THREE.Color(BIOMES.plains.fog), bg: new THREE.Color(BIOMES.plains.bg),
  sunColor: new THREE.Color(BIOMES.plains.sunColor), hemiSky: new THREE.Color(BIOMES.plains.hemiSky), hemiGround: new THREE.Color(BIOMES.plains.hemiGround),
};
function updateAtmosphere(dt) {
  const b = app.biome;
  const k = 1 - Math.exp(-1.4 * dt);
  atm.fog.lerp(new THREE.Color(b.fog), k);
  atm.bg.lerp(new THREE.Color(b.bg), k);
  atm.sunColor.lerp(new THREE.Color(b.sunColor), k);
  atm.hemiSky.lerp(new THREE.Color(b.hemiSky), k);
  atm.hemiGround.lerp(new THREE.Color(b.hemiGround), k);
  scene.fog.color.copy(atm.fog);
  scene.fog.near = lerp(scene.fog.near, b.near, k);
  scene.fog.far = lerp(scene.fog.far, b.far, k);
  scene.background.copy(atm.bg);
  world.sun.intensity = lerp(world.sun.intensity, b.sun, k);
  world.sun.color.copy(atm.sunColor);
  world.hemi.intensity = lerp(world.hemi.intensity, b.hemi, k);
  world.hemi.color.copy(atm.hemiSky);
  world.hemi.groundColor.copy(atm.hemiGround);
}

/* ── 포커스·HUD·태그 ─────────────────────────────────── */
function updateFocus() {
  let best = null, bd = 1e9;
  for (const w of wilds) {
    if (w.tamed) continue;
    const d = distE(w);
    const lim = w.exhausted ? 42 : 34;
    if (d < lim && d < bd) { bd = d; best = w; }
  }
  focus = best;
}
const elTemperName = (t) => TEMPERS[t].name;
function updateTags() {
  const W = innerWidth, H = innerHeight;
  const v = new THREE.Vector3();
  for (const w of wilds) {
    const d = distE(w);
    if (d > 44) { if (w.tagEl) w.tagEl.style.display = 'none'; continue; }
    const y = w.pos.y + (w.water ? 1.6 : w.rig.height * 0.96 + 0.4) + (w.flying ? 0 : 0);
    v.set(w.pos.x, y, w.pos.z).project(camera);
    if (v.z > 1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.1) { if (w.tagEl) w.tagEl.style.display = 'none'; continue; }
    if (!w.tagEl) {
      const el = document.createElement('div');
      el.className = 'tag';
      dom.tags.appendChild(el);
      w.tagEl = el;
    }
    const sx = (v.x * 0.5 + 0.5) * W, sy = (-v.y * 0.5 + 0.5) * H;
    const tp = TEMPERS[w.sp.temper];
    const txt = `<i class="dot" style="color:${tp.color}"></i>${w.stage === 'baby' ? '🍼 ' : ''}${w.sp.name}${w.exhausted ? ' 💫' : ''}<span class="pct">${w.stage === 'baby' ? '유아기' : Math.round(w.tame) + '%'}</span>`;
    if (w.tagText !== txt) { w.tagEl.innerHTML = txt; w.tagText = txt; }
    w.tagEl.style.display = 'flex';
    w.tagEl.style.left = sx.toFixed(1) + 'px';
    w.tagEl.style.top = sy.toFixed(1) + 'px';
    w.tagEl.classList.toggle('focus', focus === w);
    w.tagEl.classList.toggle('exh', w.exhausted);
  }
}
function removeTag(e) { if (e.tagEl) { e.tagEl.remove(); e.tagEl = null; } }
function updateFloaters(dt) {
  const v = new THREE.Vector3();
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    f.t += dt;
    if (f.t >= f.dur) { f.el.remove(); floaters.splice(i, 1); continue; }
    v.copy(f.pos).project(camera);
    if (v.z > 1) { f.el.style.display = 'none'; continue; }
    f.el.style.display = 'block';
    f.el.style.left = ((v.x * 0.5 + 0.5) * innerWidth).toFixed(1) + 'px';
    f.el.style.top = ((-v.y * 0.5 + 0.5) * innerHeight - f.t * 46).toFixed(1) + 'px';
  }
}
function updateAtBiome() {
  const b = biomeAt(player.pos.x, player.pos.z);
  if (b.id !== app.biomeId) {
    app.biomeId = b.id; app.biome = b;
    dom.biomeIco.textContent = b.icon; dom.biomeName.textContent = b.name;
  }
}

let _lastFocusText = '', _lastLeft = '';
function updateHUD(dt) {
  // HP
  dom.hpFill.style.width = clamp(player.hp / player.maxHp * 100, 0, 100) + '%';
  dom.hpText.textContent = Math.ceil(player.hp);
  // 포커스 카드
  const f = focus;
  if (f) {
    dom.focusCard.classList.remove('hidden');
    const tp = TEMPERS[f.sp.temper];
    const fcCanTame = !f.tamed && canTameNow(f);
    const fcHpPct = Math.round(f.hp / f.maxHp * 100);
    const hint = f.stage === 'baby' ? babyMsg(f)
      : fcCanTame
      ? (f.exhausted ? '💫 기절 상태! 지금 🤝 교감하면 길들이기 3배!' : '💚 길들이기 가능! 좋아하는 먹이를 주거나 곁에서 🤝 교감하세요')
      : `💪 아직 기운이 넘쳐요 — 먼저 공격으로 약화시키세요! (HP ${fcHpPct}%)`;
    const key = f.uid + '|' + Math.round(f.hp) + '|' + Math.round(f.tame) + '|' + f.exhausted + '|' + hint;
    dom.fcHint.classList.toggle('tameable', fcCanTame);
    if (key !== _lastFocusText) {
      _lastFocusText = key;
      dom.fcName.textContent = f.sp.name;
      dom.fcTemper.textContent = `${tp.icon} ${tp.name}`;
      dom.fcTemper.className = 'temper-chip ' + f.sp.temper;
      dom.fcDiet.textContent = f.sp.diet === 'meat' ? '🥩' : '🌿';
      dom.fcHp.style.width = clamp(f.hp / f.maxHp * 100, 0, 100) + '%';
      dom.fcTame.style.width = clamp(f.tame, 0, 100) + '%';
      dom.fcTameT.textContent = Math.round(f.tame) + '%';
      dom.fcHint.textContent = hint;
    }
  } else dom.focusCard.classList.add('hidden');
  // 조이스틱 시야
  // 탑승 칩
  const r = player.riding;
  const chipTxt = r ? `${r.sp.emoji} ${r.sp.name} 탑승 중 · ${r.sp.skill.icon} ${r.sp.skill.name}${r.flying ? ` · 고도 ${Math.round(player.alt)}m` : ''}` : '';
  if (chipTxt !== _lastLeft) {
    _lastLeft = chipTxt;
    if (r) { dom.rideChip.textContent = chipTxt; dom.rideChip.classList.remove('hidden'); }
    else dom.rideChip.classList.add('hidden');
  }
  // 쿨다운 표시
  updateButtonCooldowns();
  // 상호작용 패널 실시간 갱신
  if (ipTarget) {
    if (ipTarget.kind === 'boat') renderInteract(false);
    else {
      const e = ipTarget.e;
      const key = `${e.tamed}|${e.mode}|${e.exhausted}|${e.stun > 0}|${app.selFood}|${player.riding === e}|${player.boat ? 1 : 0}|${player.inv.meat},${player.inv.fish},${player.inv.plant}`;
      if (key !== _ipKey) { _ipKey = key; renderInteract(true); } else renderInteract(false);
    }
  }
  // 토스트 페이드
  if (app.toastT > 0) { app.toastT -= dt; if (app.toastT <= 0) dom.toast.classList.remove('show'); }
}
function updateButtonCooldowns() {
  const r = player.riding;
  if (!dom.rbSkill) return;
  if (r) {
    const cd = app.skillCd[r.sp.id] || 0;
    dom.rbSkill.classList.toggle('on-cd', cd > 0.05);
    const t = dom.rbSkill.querySelector('.cdt');
    if (t) t.textContent = cd > 0.05 ? (cd >= 1 ? Math.ceil(cd) : cd.toFixed(1)) : '';
  } else {
    dom.rbSkill.classList.remove('on-cd');
  }
}
/* ── 핫바 아이템 들기 (20261218b) ─────────────────────── */
const HELD_LABELS = {
  meat: '🥩 고기', fish: '🐟 생선', plant: '🥬 채소', wood: '🪵 목재',
  stone: '🪨 돌', saddle: '🐴 안장', axe: '🪓 돌도끼',
};
// 20261225a: 방어구·배낭을 뺀 모든 아이템은 손에 들 수 있다 (20261226b: 🥚 인큐베이터는 설치형이라 제외)
function isHeldKind(kind) { return typeof kind === 'string' && !!ITEMS[kind] && ITEMS[kind].cat !== 'armor' && ITEMS[kind].cat !== 'pack' && kind !== 'incubator'; }
function heldItemCount(kind) {
  if (kind === 'saddle') return app.craft.saddle || 0;
  if (kind === 'axe') return app.craft.axe || 0;
  if (isHeldKind(kind)) return player.inv[kind] || 0;
  return 0;
}
// 선택 상태·수량 0 자동 해제·오른손 3D 소품·용도 배지를 한곳에서 동기화
function syncHeldItem() {
  if (player.heldItem && (!isHeldKind(player.heldItem) || heldItemCount(player.heldItem) <= 0)) player.heldItem = null;
  if (explorer && explorer.setHeldItem) explorer.setHeldItem(player.heldItem || null);
  if (dom.hotbar) {
    for (const slot of dom.hotbar.querySelectorAll('.hb-slot')) {
      const on = !!player.heldItem && slot.dataset.item === player.heldItem;
      slot.classList.toggle('active', on);
      slot.classList.toggle('selected', on);
      slot.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  if (dom.heldBadge) {
    const it = player.heldItem ? ITEMS[player.heldItem] : null;
    dom.heldBadge.classList.toggle('hidden', !it);
    if (it) dom.heldBadge.textContent = `${it.icon} ${it.name} — ${it.use || ''}`;
  }
}
// 슬롯 터치: 빈손 → 들기, 같은 슬롯 재터치 → 내려놓기, 수량 0이면 토스트만
function equipItem(kind) {
  if (app.screen !== 'play' || !isHeldKind(kind)) return false;
  if (player.heldItem === kind) {
    player.heldItem = null;
    syncHeldItem();
    sfx?.click();
    saveWorld('held');
    return 'unequipped';
  }
  if (heldItemCount(kind) <= 0) {
    toast('보유한 아이템이 없어요');
    sfx?.deny();
    return 'empty';
  }
  player.heldItem = kind;
  syncHeldItem();
  const it = ITEMS[kind];
  // 20261225a: 지금 든 아이템의 용도 한 줄을 배지·토스트로 바로 안내
  toast(`${it.icon} ${it.name} — ${it.use || ''}`, 1.8);
  sfx?.click();
  saveWorld('held');
  return 'equipped';
}
function updateInvHUD() {
  const set = (el, v) => { if (el) el.textContent = v; };
  set(dom.resMeat, player.inv.meat || 0);
  set(dom.resFish, player.inv.fish || 0);
  set(dom.resPlant, player.inv.plant || 0);
  set(dom.resWood, player.inv.wood || 0);
  set(dom.resStone, player.inv.stone || 0);
  set(dom.resSaddle, app.craft.saddle || 0);
  set(dom.resAxe, app.craft.axe || 0);
  // 하단 핫바: 각 칸의 아이템 수량·0개 흐리게
  if (dom.hotbar) {
    for (const slot of dom.hotbar.querySelectorAll('.hb-slot')) {
      const id = slot.dataset.item;
      const num = slot.querySelector('.hb-num');
      const n = id ? heldItemCount(id) : 0;
      if (num) num.textContent = n;
      slot.classList.toggle('zero', !id || n <= 0);
    }
  }
  // 방어력·가방 표시
  const def = playerDefense();
  if (dom.defVal) dom.defVal.textContent = def;
  if (dom.bagBtn) dom.bagBtn.setAttribute('aria-label', `가방 ${bagUsed()}/${bagCap()}`);
  // 수량이 0이 된 선택 아이템은 자동으로 빈손 복귀
  syncHeldItem();
}
function updatePartyCount() { dom.partyCount.textContent = party.length; }

function setBtn(btn, icon, label, opts = {}) {
  if (!btn) return;
  btn.querySelector('.ico').textContent = icon;
  btn.querySelector('.lb').textContent = label;
  btn.classList.toggle('flight', !!opts.flight);
  btn.classList.toggle('dim', !!opts.dim);
  btn.classList.toggle('hidden', !!opts.hidden);
  const cnt = btn.querySelector('.cnt');
  if (cnt) cnt.style.display = opts.showCnt ? '' : 'none';
  btn.setAttribute('aria-label', label);
}
function updateActionButtons() {
  const r = player.riding;
  if (dom.rideBar) dom.rideBar.classList.toggle('hidden', !r);
  if (r && dom.rbSkill) {
    const sk = r.sp.skill;
    const ico = dom.rbSkill.querySelector('.ico');
    if (ico) ico.textContent = sk.icon;
    dom.rbSkill.setAttribute('aria-label', sk.name);
    const isFlyer = sk.id === 'fly';
    for (const b of [dom.rbUp, dom.rbDown]) if (b) b.classList.toggle('hidden', !isFlyer);
    if (dom.rbUp) dom.rbUp.classList.toggle('dim', !r.flying);
    if (dom.rbDown) dom.rbDown.classList.toggle('dim', !r.flying);
  }
  updateInvHUD();
}

/* ── 3D 나무 보트 (탐험선 모험호) ────────────────────── */
let boat = null;
function buildBoatModel() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.82, flatShading: true });
  const woodD = new THREE.MeshStandardMaterial({ color: 0x63401f, roughness: 0.88, flatShading: true });
  const woodL = new THREE.MeshStandardMaterial({ color: 0xb58552, roughness: 0.78, flatShading: true });
  // 20261225a: 네모네모 블록 배 — 반구·원통 대신 각진 박스 선체
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.05, 5.7), wood); hull.position.y = 0.55; g.add(hull);
  const hullBow = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 1.3), wood); hullBow.position.set(0, 0.62, 3.2); g.add(hullBow);
  const hullStern = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.95, 1.0), wood); hullStern.position.set(0, 0.6, -3.05); g.add(hullStern);
  const band = new THREE.Mesh(new THREE.BoxGeometry(2.42, 0.16, 5.8), new THREE.MeshStandardMaterial({ color: 0xd8762e, roughness: 0.7, flatShading: true }));
  band.position.y = 0.62; g.add(band);
  for (const s of [1, -1]) {
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 5.9), woodD);
    rim.position.set(s * 1.16, 0.86, 0); g.add(rim);
  }
  const rimF = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.2, 0.16), woodD); rimF.position.set(0, 0.86, 2.85); g.add(rimF);
  const rimB = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.2, 0.16), woodD); rimB.position.set(0, 0.86, -2.85); g.add(rimB);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.1, 5.5), woodL);
  deck.position.y = 0.72; g.add(deck);
  const prow = new THREE.Mesh(new THREE.ConeGeometry(0.34, 1.15, 8), woodD);
  prow.rotation.x = Math.PI / 2 - 0.25; prow.position.set(0, 0.88, 3.1); g.add(prow);
  const prowTip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), new THREE.MeshStandardMaterial({ color: 0xffc65a, metalness: 0.5, roughness: 0.3, flatShading: true }));
  prowTip.position.set(0, 1.08, 3.62); g.add(prowTip);
  for (const z of [-1.15, 0.95]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.09, 0.36), woodD);
    bench.position.set(0, 0.78, z); g.add(bench);
  }
  const mast = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.6, 0.18), woodD);
  mast.position.set(0, 2.3, 0.1); g.add(mast);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.09, 0.09), woodD);
  boom.position.set(0, 3.55, 0.1); g.add(boom);
  const sailGeo = new THREE.PlaneGeometry(2.6, 2.05, 8, 6);
  const sp = sailGeo.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), y = sp.getY(i);
    sp.setZ(i, Math.cos((x / 2.6) * Math.PI) * 0.34 + Math.sin((y / 2.05) * Math.PI) * 0.05);
  }
  sailGeo.computeVertexNormals();
  const sail = new THREE.Mesh(sailGeo, new THREE.MeshStandardMaterial({ color: 0xf4e8cc, roughness: 0.92, side: THREE.DoubleSide }));
  sail.position.set(0, 2.52, 0.22); g.add(sail);
  const stripeGeo = new THREE.PlaneGeometry(2.6, 0.42, 8, 1);
  const ssp = stripeGeo.attributes.position;
  for (let i = 0; i < ssp.count; i++) ssp.setZ(i, Math.cos((ssp.getX(i) / 2.6) * Math.PI) * 0.356 + 0.02);
  const stripe = new THREE.Mesh(stripeGeo, new THREE.MeshStandardMaterial({ color: 0xe8762e, roughness: 0.85, side: THREE.DoubleSide }));
  stripe.position.set(0, 2.9, 0.22); g.add(stripe);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.36), new THREE.MeshStandardMaterial({ color: 0xff9a3c, roughness: 0.8, side: THREE.DoubleSide }));
  flag.position.set(0.38, 4.12, 0.1); g.add(flag);
  const lampGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('255,200,110'), transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
  lampGlow.scale.set(1.4, 1.4, 1); lampGlow.position.set(0, 1.65, 2.6); g.add(lampGlow);
  for (const s of [1, -1]) {
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.08), woodL);
    shaft.rotation.z = Math.PI / 2 - s * 0.28; shaft.position.set(s * 1.25, 0.85, -0.4); g.add(shaft);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.045, 0.22), woodD);
    blade.position.set(s * 2.45, 0.48, -0.4); blade.rotation.z = -s * 0.28; g.add(blade);
  }
  return g;
}
function boatDockSpot() {
  // 바다 중심에서 캠프 북쪽 방향으로 나오며 수심이 충분한 가장 가까운 물가에 정박 (강 하구와 떨어진 해변)
  const dir = { x: -WORLD.ocean.x, z: 100 - WORLD.ocean.z };
  const dl = Math.hypot(dir.x, dir.z) || 1; dir.x /= dl; dir.z /= dl;
  for (let r = WORLD.ocean.r + 30; r >= 8; r -= 1) {
    const x = WORLD.ocean.x + dir.x * r, z = WORLD.ocean.z + dir.z * r;
    if (heightAt(x, z) < WORLD.waterY - 1.25) return { x, z };
  }
  return { x: WORLD.ocean.x, z: WORLD.ocean.z };
}
function resetBoatToDock() {
  if (!boat) return;
  const best = boatDockSpot();
  boat.pos.set(best.x, WORLD.waterY, best.z);
  boat.yaw = Math.atan2(WORLD.ocean.x - best.x, WORLD.ocean.z - best.z);
  boat.speed = 0; boat.boostT = 0; boat.riding = false;
  boat.group.position.copy(boat.pos);
  boat.group.rotation.y = boat.yaw;
}
function initBoat() {
  const group = buildBoatModel();
  scene.add(group);
  const best = boatDockSpot();
  boat = { group, pos: new THREE.Vector3(best.x, WORLD.waterY, best.z), yaw: Math.atan2(WORLD.ocean.x - best.x, WORLD.ocean.z - best.z), riding: false, speed: 0, boostT: 0, wakeT: 0, bob: rand(TAU) };
  group.position.copy(boat.pos);
  group.rotation.order = 'YXZ';
  group.rotation.y = boat.yaw;
}
function updateBoatIdle(dt) {
  if (!boat) return;
  if (player.boat === boat) return;
  boat.pos.y = WORLD.waterY + Math.sin(app.time * 1.5 + boat.bob) * 0.06;
  boat.group.position.copy(boat.pos);
  boat.group.rotation.set(Math.sin(app.time * 1.2 + boat.bob) * 0.025, boat.yaw, Math.sin(app.time * 1.6 + 0.5) * 0.04);
}
function boardBoat() {
  if (!boat || player.boat || player.riding) return false;
  const d = Math.hypot(boat.pos.x - player.pos.x, boat.pos.z - player.pos.z);
  if (d > 16) { toast('⛵ 배에 더 가까이 다가가세요! 물가에서 ⛵ 버튼으로 부를 수도 있어요', 2.2); sfx.deny(); return false; }
  player.boat = boat; boat.riding = true; player.swim = false;
  boat.group.add(explorer.group);
  explorer.group.position.set(0, 0.78, -1.15);
  explorer.group.rotation.set(0, 0, 0);
  explorer.setRiding(true);
  app.camYaw = boat.yaw; app.camPitch = 0.28; app.camFollowPause = 0;
  sfx.open();
  toast('⛵ 탐험선 모험호에 올랐다! 조이스틱으로 항해하고 🐟 생선으로 바다 공룡을 길들여 보세요', 2.8);
  updateActionButtons();
  saveWorld('boat');
  return true;
}
function leaveBoat() {
  if (!boat || !player.boat) return false;
  let land = null;
  for (let r = 1; r <= 40 && !land; r += 1) {
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * TAU;
      const x = boat.pos.x + Math.cos(a) * r, z = boat.pos.z + Math.sin(a) * r;
      if (heightAt(x, z) > WORLD.waterY + 0.35 && Math.hypot(x, z) < WORLD.playRadius) { land = { x, z }; break; }
    }
  }
  if (!land) { toast('⚓ 아직 바다 한가운데예요! 육지 가까이로 배를 몰고 가세요', 2.0); sfx.deny(); return false; }
  boat.group.remove(explorer.group);
  scene.add(explorer.group);
  explorer.group.rotation.set(0, 0, 0);
  explorer.setRiding(false);
  player.boat = null; boat.riding = false; boat.speed = 0;
  player.pos.set(land.x, heightAt(land.x, land.z), land.z);
  settleOutOfObstacles(player.pos, walkCollR); player.pos.y = heightAt(player.pos.x, player.pos.z); // 20261225b: 장애물 안에 상륙하지 않게
  player.yaw = boat.yaw; app.camYaw = player.yaw; player.swim = false;
  sfx.click();
  toast('🏖️ 무사히 상륙했다!', 1.6);
  updateActionButtons();
  saveWorld('boat');
  return true;
}
function callBoat() {
  if (!boat) return;
  if (player.boat) { leaveBoat(); return; }
  if (player.riding) { toast('먼저 탑승 중인 공룡에서 내려 주세요', 1.8); sfx.deny(); return; }
  const dd = Math.hypot(boat.pos.x - player.pos.x, boat.pos.z - player.pos.z);
  if (dd < 9) { boardBoat(); return; }
  let best = null;
  for (let r = 2; r <= 90 && !best; r += 2) {
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * TAU + r;
      const x = player.pos.x + Math.cos(a) * r, z = player.pos.z + Math.sin(a) * r;
      if (heightAt(x, z) < WORLD.waterY - 1.1 && (distOfOcean(x, z) < WORLD.ocean.r - 4 || riverDist(x, z) < WORLD.river.width * 0.8) && Math.hypot(x, z) < WORLD.playRadius - 4) { best = { x, z }; break; }
    }
  }
  if (!best) { toast('⛵ 배는 바다 물가 근처에서만 부를 수 있어요!', 2.0); sfx.deny(); return; }
  spawnRing(boat.pos.x, WORLD.waterY + 0.1, boat.pos.z, 0x9ad8ff, 6, 0.6);
  boat.pos.set(best.x, WORLD.waterY, best.z);
  boat.yaw = Math.atan2(WORLD.ocean.x - best.x, WORLD.ocean.z - best.z);
  boat.group.position.copy(boat.pos); boat.group.rotation.y = boat.yaw;
  spawnRing(boat.pos.x, WORLD.waterY + 0.1, boat.pos.z, 0xd8f2ff, 7, 0.8);
  sfx.skill('fly');
  toast('⛵ 배를 가까운 물가로 불러왔다! 배를 터치하거나 🐴 탑승 버튼으로 타세요', 2.4);
}
function updateBoat(dt, jx, jy, mag) {
  const b = boat;
  const { fx, fz, rx, rz } = camBasis();
  let dx = 0, dz = 0;
  if (mag > 0.08) { dx = fx * jy + rx * jx; dz = fz * jy + rz * jx; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
  if (b.boostT > 0) b.boostT -= dt;
  const wantYaw = (dx || dz) ? Math.atan2(dx, dz) : b.yaw;
  const bSharp = (dx || dz) && Math.abs(angleDiff(b.yaw, wantYaw)) > 1.25; // 뒤로 몰면 뱃머리를 돌려 자연스럽게 선회
  if (mag > 0.08) {
    b.yaw = dampAngle(b.yaw, wantYaw, bSharp ? 3.8 : 1.9, dt);
    const spd = 14.4 * (0.5 + 0.5 * mag) * (b.boostT > 0 ? 1.65 : 1) * (isSprinting() ? 1.22 : 1) * (bSharp ? 0.55 : 1);
    const nx = b.pos.x + Math.sin(b.yaw) * spd * dt, nz = b.pos.z + Math.cos(b.yaw) * spd * dt;
    if (heightAt(nx, nz) < WORLD.waterY - 0.5 && (distOfOcean(nx, nz) < WORLD.ocean.r - 2 || riverDist(nx, nz) < WORLD.river.width * 0.8)) { b.pos.x = nx; b.pos.z = nz; b.speed = spd; }
    else { b.speed = damp(b.speed, 0, 5, dt); pushFloatMsg('🧭 육지가 가까워요! 물길로 조종하세요'); }
  } else b.speed = damp(b.speed, 0, 2.5, dt);
  b.pos.y = WORLD.waterY + Math.sin(app.time * 1.7 + b.bob) * 0.07;
  b.group.position.copy(b.pos);
  b.group.rotation.set(Math.sin(app.time * 1.3) * 0.022 - clamp(b.speed * 0.006, 0, 0.07), b.yaw, Math.sin(app.time * 1.7 + 0.6) * 0.04 + Math.sin(app.time * 0.9) * clamp(b.speed * 0.003, 0, 0.03));
  player.pos.set(b.pos.x, WORLD.waterY, b.pos.z);
  player.yaw = b.yaw; player.swim = false; player.gait = 0;
  if (app.camFollowPause <= 0 && jy > -0.2) app.camYaw = dampAngle(app.camYaw, b.yaw, 1.5, dt);
  if (b.speed > 2) {
    b.wakeT += dt * b.speed * 0.22;
    if (b.wakeT > 1) { b.wakeT = 0; spawnRing(b.pos.x - Math.sin(b.yaw) * 2.6, WORLD.waterY + 0.07, b.pos.z - Math.cos(b.yaw) * 2.6, 0xd8f2ff, 2.4, 0.9); }
  }
  explorer.update(dt, 0, app.time);
  explorer.body.rotation.x = lerp(explorer.body.rotation.x, 0, 1 - Math.exp(-8 * dt));
  explorer.body.position.y = 0;
}

/* ── 공룡·배 상호작용 패널 (우클릭 / 터치 / 조준) ─────── */
let ipTarget = null;
let _ipKey = '';
const DIET_LABEL = { meat: '🥩 고기', fish: '🐟 생선', plant: '🥬 채소·열매' };
function openInteract(target) {
  ipTarget = target; _ipKey = '';
  dom.interact.classList.remove('hidden');
  if (target.kind === 'dino') app.selFood = target.e.sp.diet;
  renderInteract(true);
  sfx.open();
}
function closeInteract() { ipTarget = null; dom.interact.classList.add('hidden'); }
function feedEntity(e, type, consumeKey = null) {
  if (!e) return false;
  const ck = consumeKey || type;
  const dist = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
  const maxDist = e.water ? (player.boat ? 16 : 10) : 13;
  if (dist > maxDist) { toast('조금 더 가까이 다가가 주세요!', 1.8); sfx.deny(); return false; }
  if (e.sp.diet !== type) {
    toast(`이 공룡은 ${DIET_LABEL[e.sp.diet]}만 좋아해요! ${(ITEMS[ck] || FOODS[type]).icon} ${(ITEMS[ck] || FOODS[type]).name}는 맞지 않아요`, 2.6);
    sfx.deny(); return false;
  }
  if (!canTameNow(e)) { toast(tameBlockedMsg(e), 2.6); sfx.deny(); return false; }
  if ((player.inv[ck] || 0) <= 0) { toast(`${ITEMS[ck] ? ITEMS[ck].icon + ' ' + ITEMS[ck].name : FOODS[type].icon + ' ' + FOODS[type].name} 재고가 없어요! 필드에서 채집하거나 다른 먹이를 확인해 보세요`, 2.2); sfx.deny(); return false; }
  if (cooldowns.feed > 0) return false;
  cooldowns.feed = 0.5;
  player.inv[ck]--; updateInvHUD();
  e.rig.play('eat', 1.0); sfx.eat(); sfx.heart();
  const fIcon = ITEMS[ck] ? ITEMS[ck].icon : FOODS[type].icon;
  if (e.tamed) {
    addXp(e, 15);
    // 20261225a: 길든 동료에게 먹이를 들고 탭하면 즉시 밥 주기 + 레벨업 + 체력 회복
    const heal = Math.round((e.maxHp || eMaxHp(e)) * 0.3);
    e.hp = Math.min(e.maxHp, e.hp + heal);
    spawnFloat(e.pos.x, dinoTopY(e), e.pos.z, `+15 XP ${fIcon} ❤️+${heal}`, 'tame');
    burstHearts(e, 2);
  } else {
    const gain = foodGainFor(e, type);
    addTame(e, gain, false);
    if (!e.tamed) {
      spawnFloat(e.pos.x, dinoTopY(e), e.pos.z, `+${Math.round(gain)} 💚 ${fIcon}`, 'tame');
      burstHearts(e, 2);
      if (!e.exhausted && e.stun <= 0) { e.state = 'eat'; e.stateT = 1.1; e.fleeT = 0; }
    }
  }
  _ipKey = '';
  renderInteract(true);
  return true;
}
function renderInteract(full) {
  if (!ipTarget) return;
  if (ipTarget.kind === 'boat') {
    if (!boat) { closeInteract(); return; }
    const d = Math.hypot(boat.pos.x - player.pos.x, boat.pos.z - player.pos.z);
    const key = `boat|${player.boat}|${d > 13 ? 1 : 0}`;
    if (full || key !== _ipKey) {
      _ipKey = key;
      dom.ipEmoji.textContent = '⛵';
      dom.ipName.textContent = '탐험선 모험호';
      dom.ipSub.textContent = 'Wooden Explorer Boat';
      dom.ipTemper.textContent = '⛵ 항해'; dom.ipTemper.className = 'temper-chip gentle';
      dom.ipDiet.textContent = '🌊 바다 탐험';
      dom.ipLevel.textContent = '속도 8.4';
      dom.ipState.textContent = player.boat ? '탑승 중' : '정박 중'; dom.ipState.className = 'ip-pill' + (player.boat ? ' tamed' : '');
      dom.ipTameRow.classList.add('hidden'); dom.ipXpRow.classList.add('hidden');
      dom.ipHint.textContent = '물 위를 빠르게 항해하며 바다 공룡에게 🐟 생선을 던져 먹이세요. 바다 생물은 보트 가까이서 터치해 길들일 수 있어요!';
      dom.ipFoods.innerHTML = '';
      dom.ipActions.innerHTML = player.boat
        ? '<button class="ip-btn primary" data-iact="leaveboat">⚓ 내리기 (물가에서)</button>'
        : `<button class="ip-btn primary" data-iact="boardboat" ${d > 13 ? 'disabled' : ''}>⛵ 타기${d > 13 ? ' (더 가까이)' : ''}</button><button class="ip-btn ghost" data-iact="callboat">📍 내 앞 물가로 부르기</button>`;
      bindInteractActions();
    }
    dom.ipHp.style.width = '100%'; dom.ipHpTxt.textContent = `거리 ${d.toFixed(0)}m`;
    return;
  }
  const e = ipTarget.e;
  const sp = e.sp, tp = TEMPERS[sp.temper];
  if (full) {
    dom.ipEmoji.textContent = sp.emoji;
    dom.ipName.textContent = sp.name;
    dom.ipSub.textContent = sp.en;
    dom.ipTemper.textContent = `${tp.icon} ${tp.name}`; dom.ipTemper.className = 'temper-chip ' + sp.temper;
    dom.ipDiet.textContent = `좋아하는 먹이 ${DIET_LABEL[sp.diet]}`;
    dom.ipState.textContent = e.tamed ? '내 동료' : e.exhausted ? '💫 기절' : (!e.tamed && canTameNow(e)) ? '💚 길들이기 가능!' : e.stun > 0 ? '😵 마비' : '야생';
    dom.ipState.className = 'ip-pill' + (e.tamed ? ' tamed' : '') + ((!e.tamed && canTameNow(e)) ? ' tameable' : '');
    dom.ipTameRow.classList.toggle('hidden', e.tamed);
    dom.ipXpRow.classList.toggle('hidden', !e.tamed);
    const ipHpPct = Math.round(e.hp / e.maxHp * 100);
    dom.ipHint.textContent = e.tamed
      ? `맞는 먹이 ${DIET_LABEL[sp.diet]}을(를) 주면 경험치를 얻고 레벨업해요! (최대 체력·공격력·속도 상승)`
      : e.exhausted ? `💫 지쳐 쓰러진 상태! 지금 ${DIET_LABEL[sp.diet]}을(를) 먹이면 길들이기 효율이 최고예요.`
      : !canTameNow(e) ? `💪 아직 기운이 넘쳐요! 먼저 공격으로 HP를 80% 이하로 낮춰야 길들일 수 있어요. (현재 HP ${ipHpPct}%)`
      : `💚 길들이기 가능! 좋아하는 ${DIET_LABEL[sp.diet]}을(를) 먹이거나 곁에서 🤝 교감하세요.`;
    dom.ipFoods.innerHTML = ['meat', 'fish', 'plant'].map((f) => {
      const fd = FOODS[f], n = player.inv[f];
      return `<button class="ip-food ${app.selFood === f ? 'sel' : ''} ${sp.diet === f ? 'fav' : ''} ${n <= 0 ? 'empty' : ''}" data-food="${f}"><span class="fi">${fd.icon}</span>${f === 'plant' ? '채소' : fd.name}<small>${n}</small></button>`;
    }).join('');
    if (e.tamed) {
      dom.ipActions.innerHTML = `
        <button class="ip-btn primary" data-iact="feed">${FOODS[sp.diet].icon} 먹이 주기 · 레벨업</button>
        <button class="ip-btn blue" data-iact="mount">🐴 ${player.riding === e ? '탑승 중' : '탑승하기'}</button>
        <button class="ip-btn ghost" data-iact="mode">${e.mode === 'stay' ? '🚶 따라오기' : '🛑 대기하기'}</button>`;
    } else {
      dom.ipActions.innerHTML = `
        <button class="ip-btn primary" data-iact="feed">${FOODS[sp.diet].icon} 길들이기 · 먹이 주기</button>
        <button class="ip-btn red" data-iact="attack">⚔️ 공격해서 약화시키기</button>
        <button class="ip-btn ghost" data-iact="bond">🤝 교감하기 (가까이서)</button>
        <button class="ip-btn ghost" data-iact="close">닫기</button>`;
    }
    bindInteractFoods();
    bindInteractActions();
  }
  dom.ipLevel.textContent = `Lv.${e.level}`;
  dom.ipHp.style.width = clamp(e.hp / e.maxHp * 100, 0, 100) + '%';
  dom.ipHpTxt.textContent = `${Math.ceil(e.hp)}/${e.maxHp}`;
  if (!e.tamed) {
    dom.ipTame.style.width = clamp(e.tame, 0, 100) + '%';
    dom.ipTameT.textContent = Math.round(e.tame) + '%';
  } else {
    dom.ipXp.style.width = clamp(e.xp / xpNeed(e.level) * 100, 0, 100) + '%';
    dom.ipXpTxt.textContent = `${Math.round(e.xp)}/${xpNeed(e.level)}`;
  }
}
function bindInteractFoods() {
  dom.ipFoods.querySelectorAll('button[data-food]').forEach((btn) => btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    app.selFood = btn.dataset.food;
    sfx.click();
    _ipKey = '';
    renderInteract(true);
  }));
}
function bindInteractActions() {
  dom.ipActions.querySelectorAll('button[data-iact]').forEach((btn) => btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    const act = btn.dataset.iact;
    if (act === 'close') { closeInteract(); return; }
    if (act === 'boardboat') { if (boardBoat()) closeInteract(); return; }
    if (act === 'leaveboat') { if (leaveBoat()) closeInteract(); return; }
    if (act === 'callboat') { callBoat(); _ipKey = ''; renderInteract(true); return; }
    if (!ipTarget || ipTarget.kind !== 'dino') return;
    const e = ipTarget.e;
    if (act === 'attack') { attackTarget(e); return; }
    if (act === 'feed') feedEntity(e, app.selFood);
    else if (act === 'bond') {
      const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius * 0.72;
      if (d > 4.2) { toast('🤝 교감은 공룡 바로 곁에서만 가능해요!', 2.0); sfx.deny(); }
      else { cooldowns.bond = 0; pressBond(); _ipKey = ''; renderInteract(true); }
    } else if (act === 'mount') {
      if (player.riding === e) { closeInteract(); return; }
      const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
      if (d > 30) summonCompanion(e);
      if (player.boat) leaveBoat();
      closeInteract();
      mountEntity(e);
    } else if (act === 'mode') {
      e.mode = e.mode === 'stay' ? 'follow' : 'stay';
      sfx.click(); _ipKey = ''; renderInteract(true);
    }
  }));
}
const raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _projV = new THREE.Vector3();
function pickAt(cx, cy) {
  const rect = dom.scene.getBoundingClientRect();
  const W = rect.width, H = rect.height;
  camera.updateMatrixWorld(); // skipRender(수동 틱)에서도 투영·레이캐스트가 최신 카메라 기준이 되게
  const focal = H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  const cands = [];
  const consider = (kind, ref, e, radius, hOff) => {
    const cy2 = hOff != null
      ? ref.pos.y + hOff
      : (e ? (e.water ? ref.pos.y + 0.6 : ref.pos.y + Math.min(e.rig.height * 0.5, 3)) : ref.pos.y + 1.5);
    _projV.set(ref.pos.x, cy2, ref.pos.z).project(camera);
    if (_projV.z > 1) return;
    const dist = camera.position.distanceTo(_projV);
    const sx = (_projV.x * 0.5 + 0.5) * W + rect.left, sy = (-_projV.y * 0.5 + 0.5) * H + rect.top;
    const pxR = (radius / Math.max(1, dist)) * focal;
    const d = Math.hypot(sx - cx, sy - cy);
    const score = d / (pxR + 26);
    if (score < 1.15) cands.push({ kind, e, n: ref, group: ref.group, score, d });
  };
  for (const w of wilds) if (distE(w) < 90) consider('dino', w, w, w.sp.radius * (w.flying ? 1.5 : 1.15));
  for (const c of party) if (c !== player.riding) consider('dino', c, c, c.sp.radius * 1.2);
  if (boat && !player.boat) consider('boat', { pos: boat.pos, group: boat.group }, null, 3.2);
  for (const n of nodes) if (n.alive && Math.hypot(n.x - player.pos.x, n.z - player.pos.z) < 90) consider('node', n, null, n.radius, n.hOff);
  for (const p of pickups) if (p.active && Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < 60) {
    const egg = p.kind === 'egg_dino';
    consider('pickup', { pos: new THREE.Vector3(p.x, p.y, p.z), group: p.mesh }, null, egg ? 1.3 : 0.5, egg ? 0.55 : 0.28);
  }
  // 20261226b: 바닥에 설치된 하이브리드 알
  for (const pg of placedEggs) if (Math.hypot(pg.x - player.pos.x, pg.z - player.pos.z) < 60) consider('placedEgg', pg, null, 1.25, 0.95);
  // 20261226f: 바닥에 설치된 3D 제작대 — 어느 부위를 탭해도 잡히도록 전체 메쉬 레이캐스트 + 후보 판정
  for (const wb of placedWorkbenches) if (Math.hypot(wb.x - player.pos.x, wb.z - player.pos.z) < 60) consider('workbench', wb, null, 1.55, 0.95);
  // 20261226b: 나무(줄기+잎 전체)·바위(모든 블록 클러스터)는 어느 부위를 탭해도 잡히도록
  //   전체 메쉬를 직접 레이캐스트한다 (메쉬마다 userData.harvestNode = node 태그).
  //   다른 대상(공룡·픽업 등)이 레이 위에서 더 앞에 있으면 그쪽이 우선한다.
  _ndc.x = ((cx - rect.left) / W) * 2 - 1;
  _ndc.y = -((cy - rect.top) / H) * 2 + 1;
  raycaster.setFromCamera(_ndc, camera);
  let nodeHit = null;
  {
    const nearNodeGroups = [];
    for (const n of nodes) if (n.alive && Math.hypot(n.x - player.pos.x, n.z - player.pos.z) < 90) nearNodeGroups.push(n.group);
    if (nearNodeGroups.length) {
      const nh = raycaster.intersectObjects(nearNodeGroups, true);
      if (nh.length) {
        let o = nh[0].object, hn = null;
        while (o) { if (o.userData && o.userData.harvestNode) { hn = o.userData.harvestNode; break; } o = o.parent; }
        if (hn) nodeHit = { n: hn, distance: nh[0].distance };
      }
    }
  }
  // 20261226f: 설치된 제작대 전체 메쉬 레이캐스트(아무 부위나 탭 판정)
  let wbHit = null;
  {
    const nearWbGroups = [];
    for (const wb of placedWorkbenches) if (Math.hypot(wb.x - player.pos.x, wb.z - player.pos.z) < 60) nearWbGroups.push(wb.group);
    if (nearWbGroups.length) {
      const wh = raycaster.intersectObjects(nearWbGroups, true);
      if (wh.length) {
        let o = wh[0].object, hw = null;
        while (o) {
          if (o.userData && o.userData.workbenchId != null) { hw = placedWorkbenches.find((w) => w.uid === o.userData.workbenchId) || null; if (hw) break; }
          o = o.parent;
        }
        if (hw) wbHit = { wb: hw, distance: wh[0].distance };
      }
    }
  }
  if (!cands.length) {
    if (nodeHit && wbHit) return nodeHit.distance <= wbHit.distance ? { kind: 'node', n: nodeHit.n } : { kind: 'workbench', wb: wbHit.wb };
    if (nodeHit) return { kind: 'node', n: nodeHit.n };
    return wbHit ? { kind: 'workbench', wb: wbHit.wb } : null;
  }
  cands.sort((a, b) => a.score - b.score);
  const groups = cands.filter((c) => c.score < 1.15).map((c) => c.group);
  const hits = groups.length ? raycaster.intersectObjects(groups, true) : [];
  if (hits.length) {
    let o = hits[0].object;
    while (o) {
      if (boat && o === boat.group) return { kind: 'boat' };
      for (const w of wilds) if (w.group === o) return { kind: 'dino', e: w };
      for (const c of party) if (c.group === o) return { kind: 'dino', e: c };
      for (const n of nodes) if (n.group === o) return { kind: 'node', n };
      for (const p of pickups) if (p.mesh === o) return { kind: 'pickup', p };
      for (const pg of placedEggs) if (pg.mesh === o) return { kind: 'placedEgg', egg: pg };
      if (o.userData && o.userData.workbenchId != null) {
        const hw = placedWorkbenches.find((w) => w.uid === o.userData.workbenchId);
        if (hw) return { kind: 'workbench', wb: hw };
      }
      if (o.userData && o.userData.harvestNode) return { kind: 'node', n: o.userData.harvestNode };
      o = o.parent;
    }
    // 1인칭 모델 등 미인식 메쉬면 그 뒤에 있는 채집 노드·제작대 히트를 살린다
    if (nodeHit && nodeHit.distance <= hits[0].distance + 0.05) return { kind: 'node', n: nodeHit.n };
    if (wbHit && wbHit.distance <= hits[0].distance + 0.05) return { kind: 'workbench', wb: wbHit.wb };
  } else if (nodeHit || wbHit) {
    if (nodeHit && wbHit) return nodeHit.distance <= wbHit.distance ? { kind: 'node', n: nodeHit.n } : { kind: 'workbench', wb: wbHit.wb };
    return nodeHit ? { kind: 'node', n: nodeHit.n } : { kind: 'workbench', wb: wbHit.wb };
  }
  const best = cands[0];
  if (best && best.score < 0.92) {
    if (best.kind === 'boat') return { kind: 'boat' };
    if (best.kind === 'node') return { kind: 'node', n: best.n };
    if (best.kind === 'pickup') return { kind: 'pickup', p: best.e || best.n };
    if (best.kind === 'placedEgg') return { kind: 'placedEgg', egg: best.n };
    if (best.kind === 'workbench') return { kind: 'workbench', wb: best.n };
    return { kind: 'dino', e: best.e };
  }
  return null;
}
/** 화면 탭 → 대상·들고 있는 아이템에 따른 상호작용 (20261225a) */
// 들고 있는 음식이 어떤 식성을 위한 것인지 — 'feed'(만능 특제 사료)는 null
function dietOfHeld(id) {
  if (id === 'feed') return null;
  if (id === 'meat_kibble') return 'meat';
  if (id === 'plant_kibble') return 'plant';
  if (id === 'fish_kibble') return 'fish';
  if (id === 'meat' || id === 'fish' || id === 'plant') return id;
  return undefined;
}
function isFoodItem(id) { return dietOfHeld(id) !== undefined; }
function heldMelee(e, held) {
  const dist = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
  if (dist > 5.5) { toast('조금 더 가까이 다가가 주세요!', 1.6); sfx.deny(); return true; }
  // 20261227b: 🪨 바위(starter_rock)로 야생 공룡 타격 허용 · 전리품 돌(stone)은 재료라 여전히 타격 불가
  if (held === 'stone') { toast('🪨 돌은 제작 재료야! 공룡 약화는 🪨 바위·🪓 돌도끼·🔱 나무 창으로 해 봐', 2.2); sfx.deny(); return true; }
  player.yaw = yawTo(player.pos.x, player.pos.z, e.pos.x, e.pos.z);
  if (held === 'wood') {
    if (e.tamed) { toast('🪵 목재는 야생 공룡을 밀쳐내는 도구야! 동료에게는 조심해', 1.8); return true; }
    explorer.swing(); cooldowns.attack = 0.4; sfx.hit();
    damageWild(e, 8, player.pos, 5.4, 0);
    toast('🪵 목재로 공룡을 밀쳐냈다!', 1.4);
    return true;
  }
  const atk = { starter_rock: [14, 2.2, 0], axe: [30, 2.5, 1.2], iron_axe: [46, 3.0, 1.6], wood_spear: [22, 3.2, 0.7], stone_spear: [32, 3.4, 1.1], iron_sword: [42, 3.2, 1.4], torch: [12, 1.5, 0.4], dart: [14, 0.5, 4.5], narco: [4, 0.5, 3.0] }[held];
  if (!atk) return false;
  if (e.tamed) {
    if (held === STARTER_ROCK) { toast('🪨 바위는 야생 공룡을 약화시킬 때 써! 동료에게는 조심해', 1.6); return true; }
    toast(`${ITEMS[held].name}은(는) 야생 공룡 약화에 써!`, 1.6); return true;
  }
  explorer.swing(); cooldowns.attack = 0.4; sfx.hit();
  damageWild(e, atk[0], player.pos, atk[1], atk[2]);
  if (held === 'dart' || held === 'narco') {
    if ((player.inv[held] || 0) > 0) player.inv[held]--;
    toast(held === 'dart' ? '🎯 마취 다트 명중! 공룡이 깊이 잠들었다' : '🌸 마취 열매를 먹였다! 공룡이 비틀거린다', 1.8);
    updateInvHUD();
  } else if (held === 'torch') { toast('🔥 횃불로 지졌다!', 1.2); }
  return true;
}
function handleHeldOnDino(e, held) {
  // 20261226b: 유아기 하이브리드는 다 자랄 때까지 길들이기·탑승·먹이 주기 불가 (💉 주사기만 허용 — 20261226c부터 하이브리드는 혈청 채취도 불가 안내)
  if (e.stage === 'baby' && held !== 'syringe') { toast(babyMsg(e), 2.2); sfx.deny(); return true; }
  if (isFoodItem(held)) {
    const dt = dietOfHeld(held);
    if (dt && e.sp.diet !== dt) { toast(`이 공룡은 ${DIET_LABEL[e.sp.diet]}만 좋아해요! ${ITEMS[held].icon} ${ITEMS[held].name}는 맞지 않아요`, 2.4); sfx.deny(); return true; }
    if (!e.tamed && !canTameNow(e)) { toast('먼저 🪨 바위·⚔️ 창·도끼로 약하게 만든 뒤 먹이를 줘!', 2.2); sfx.deny(); return true; }
    cooldowns.feed = 0;
    feedEntity(e, dt || e.sp.diet, held);
    return true;
  }
  if (held === 'syringe') return extractSerum(e); // 20261226b: 💉 빈 주사기 → 그 공룡의 혈청 주사기
  if (held === 'saddle') {
    if (!e.tamed) { toast('🐴 먼저 길들인 공룡에게 쓸 수 있어요!', 2.0); sfx.deny(); return true; }
    if (!e.saddled) {
      if ((app.craft.saddle || 0) <= 0) { toast('🐴 안장이 없어요! 🔨 제작에서 만들어 주세요', 1.8); sfx.deny(); return true; }
      app.craft.saddle--; e.saddled = true;
      if (e.rig.saddle) e.rig.saddle.visible = true;
      toast(`🐴 ${e.sp.name}에게 안장을 씌웠다! 한 번 더 탭하면 바로 탑승!`, 2.4);
      sfx.bond(); updateInvHUD(); saveWorld('saddle');
      return true;
    }
    mountEntity(e);
    return true;
  }
  if (held === 'scanner') {
    openInteract({ kind: 'dino', e });
    toast(`📡 ${e.sp.name} 스캔 — ${TEMPERS[e.sp.temper].name} · 먹이 ${DIET_LABEL[e.sp.diet]} · HP ${Math.round(e.hp / e.maxHp * 100)}% · 길들이기 ${e.tamed ? '완료(동료)' : canTameNow(e) ? '가능!' : '약화 필요'}`, 2.8);
    return true;
  }
  if (held === 'rope') {
    if (e.tamed) { summonCompanion(e); toast('🪢 로프로 공룡을 곁에 불러왔다!', 1.8); sfx.bond(); } else toast('🪢 로프는 길들인 공룡에게만 쓸 수 있어요', 1.8);
    return true;
  }
  if (held === 'rod') { toast('🎣 낚싯대는 물가 생선에 써 보세요', 1.6); return true; }
  return heldMelee(e, held);
}
function onTapTarget(hit) {
  if (!hit) return false;
  if (hit.kind === 'node') {
    const n = hit.n;
    const d = Math.hypot(n.x - player.pos.x, n.z - player.pos.z);
    if (d > nodeReach(n)) { toast(`${n.def.icon} ${n.def.name}에 더 가까이 다가가 다시 탭하세요`, 1.8); sfx.deny(); return true; }
    player.yaw = yawTo(player.pos.x, player.pos.z, n.x, n.z);
    hitNode(n); // 20261226a: 맨손이면 hitNode가 0 대미지로 막고 안내 토스트를 띄운다
    return true;
  }
  if (hit.kind === 'pickup') {
    const p = hit.p;
    if (!p) return true;
    const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
    if (p.kind === 'egg_dino') {
      // 20261226b: 공룡알 둥지는 빈손으로 탭해야 주을 수 있다 (자동 줍기 없음)
      if (player.heldItem) { toast('🥚 공룡알은 빈손으로 탭해야 주울 수 있어! 핫바에서 아이템을 내려놓고 다시 탭해 봐', 2.6); sfx.deny(); return true; }
      if (d > 3.4) { toast('🥚 공룡알 둥지에 조금 더 가까이 다가가 주세요', 1.8); sfx.deny(); return true; }
      player.yaw = yawTo(player.pos.x, player.pos.z, p.x, p.z);
      collectPickup(p);
      return true;
    }
    if (d < 2.6) collectPickup(p);
    else toast('👆 채집물은 다가가면 자동으로 주워져요', 1.6);
    return true;
  }
  if (hit.kind === 'placedEgg') {
    // 20261226b: 설치된 하이브리드 알 — 남은 부화 시간 안내, 시간이 다 되면 그 자리에서 부화
    const pg = hit.egg;
    if (!pg) return true;
    const remain = pg.hatchAt - Date.now();
    if (remain > 0) {
      toast(`🥚 ${ITEMS[pg.egg] ? ITEMS[pg.egg].name : '하이브리드 알'} — 부화까지 ${fmtRemain(remain)} 남았어! 🥚`, 2.6);
    } else hatchPlacedEgg(pg);
    return true;
  }
  if (hit.kind === 'workbench') {
    // 20261226f: 설치된 3D 제작대를 탭하면 제작대 모드로 🔨 제작 패널이 열림 (모든 고급 레시피 해금)
    const wb = hit.wb;
    if (!wb) return true;
    const d = Math.hypot(wb.x - player.pos.x, wb.z - player.pos.z);
    if (d > WORKBENCH_TAP_REACH) { toast('🔨 제작대에 더 가까이 다가가 다시 탭해 주세요', 1.8); sfx.deny(); return true; }
    player.yaw = yawTo(player.pos.x, player.pos.z, wb.x, wb.z);
    openCraft('craft', { workbench: wb });
    toast('🔨 제작대 사용 — 모든 고급 레시피가 열렸어!', 2.0);
    return true;
  }
  if (hit.kind === 'dino') {
    const e = hit.e;
    const held = player.heldItem;
    if (held && handleHeldOnDino(e, held)) return true;
    // 20261226b: 유아기 하이브리드는 탭하면 성장 남은 시간을 알려 준다 (탑승·길들이기 불가)
    if (e.stage === 'baby') { toast(babyMsg(e), 2.4); sfx.deny(); return true; }
    openInteract(hit);
    return true;
  }
  openInteract(hit);
  return true;
}

/* ── 파티·도감 패널 ──────────────────────────────────── */
function openParty() {
  app.partyPanelOpen = true;
  renderParty();
  dom.partyPanel.classList.remove('hidden');
  sfx.open();
}
function closeParty() {
  app.partyPanelOpen = false;
  dom.partyPanel.classList.add('hidden');
}
function renderParty() {
  const body = dom.partyBody;
  let html = `<div class="pb-sec">🦕 내 파티 (${party.length})</div>`;
  if (!party.length) {
    html += `<div class="pb-empty">아직 길들인 공룡이 없어요.<br>먹이를 던지거나 다가가 교감해 길들이기 게이지를 100%로 채워 보세요!</div>`;
  } else {
    party.forEach((e, i) => {
      const tp = TEMPERS[e.sp.temper];
      html += `<div class="pb-item">
        <span class="em">${e.sp.emoji}</span>
        <div class="nm"><b>${e.sp.name} <span class="temper-chip ${e.sp.temper}" style="font-size:9.5px">${tp.icon} ${tp.name}</span></b><span>${e.sp.skill.icon} ${e.sp.skill.name} · ${e.mode === 'stay' ? '대기 중' : '따라다니는 중'}</span></div>
        <div class="acts">
          <button type="button" data-act="mount" data-idx="${i}">탑승</button>
          <button type="button" class="ghost" data-act="mode" data-idx="${i}">${e.mode === 'stay' ? '따르기' : '대기'}</button>
        </div>
      </div>`;
    });
  }
  html += `<div class="pb-sec">📖 공룡 도감 (${Object.keys(app.best).length}/${SPECIES_LIST.length}종 길들임)</div><div class="pb-best">`;
  for (const sp of SPECIES_LIST) {
    const n = app.best[sp.id] || 0;
    const tp = TEMPERS[sp.temper];
    const bName = (BIOMES[sp.biome] || BIOMES.plains).name;
    html += `<div class="b ${n ? 'owned' : ''}">
      <b>${sp.emoji} ${sp.name}<span class="tg ${sp.temper}">${tp.name}</span></b>
      <span>${(BIOMES[sp.biome] || BIOMES.plains).icon} ${bName} · ${sp.diet === 'meat' ? '🥩 고기·생선' : '🌿 채소·열매'} · ${sp.skill.icon} ${sp.skill.name}${n ? ` · 길들임 ${n}마리` : ''}</span>
    </div>`;
  }
  html += '</div>';
  body.innerHTML = html;
  body.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      const idx = +btn.dataset.idx, e = party[idx];
      if (!e) return;
      if (btn.dataset.act === 'mount') {
        // 가까이 없으면 플레이어 옆으로 소환 후 탑승
        const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
        if (d > 30) summonCompanion(e);
        closeParty();
        mountEntity(e);
      } else {
        e.mode = e.mode === 'stay' ? 'follow' : 'stay';
        sfx.click();
        renderParty();
      }
    });
  });
}
function summonCompanion(e) {
  const a = rand(TAU);
  if (e.water) {
    let qx = player.pos.x + Math.cos(a) * (e.radius + 2), qz = player.pos.z + Math.sin(a) * (e.radius + 2);
    if (!isDeepWater(qx, qz)) { qx = WORLD.ocean.x + rand(-10, 10); qz = WORLD.ocean.z + rand(-10, 10); }
    e.pos.set(qx, WORLD.waterY - e.submerge, qz);
  } else {
    const q = findLandNear(player.pos.x + Math.cos(a) * (e.radius + 2.5), player.pos.z + Math.sin(a) * (e.radius + 2.5), 40);
    e.pos.set(q.x, heightAt(q.x, q.z), q.z);
    settleOutOfObstacles(e.pos, wildCollR(e)); e.pos.y = heightAt(e.pos.x, e.pos.z);
  }
  e.alt = 0; e.flying = false; e.yaw = player.yaw;
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xffd27a, e.radius * 2 + 2, 0.4);
}

/* ── 메인 틱 ─────────────────────────────────────────── */
function tick(dt, skipRender = false) {
  dt = Math.min(dt, 0.05);
  app.time += dt;
  for (const k in cooldowns) cooldowns[k] = Math.max(0, cooldowns[k] - dt);
  for (const k in app.skillCd) app.skillCd[k] = Math.max(0, app.skillCd[k] - dt);
  if (app.camFollowPause > 0) app.camFollowPause -= dt;
  if (player.dashCd > 0) player.dashCd -= dt;

  if (app.screen === 'play') {
    updateAtBiome();
    updateBoatIdle(dt);
    updatePlayer(dt);
    // 먼 곳(170m+)의 야생 공룡은 AI·애니메이션을 건너뛰어 모바일 프레임을 지킨다
    for (let i = 0; i < wilds.length; i++) { const w = wilds[i]; if (distE(w) > 170) continue; updateWild(w, dt); }
    for (const e of party) updateCompanion(e, dt);
    // 20261225a: 안장을 씌운 동료만 안장·하네스 메쉬 표시
    for (const e of party) if (e.rig.saddle) e.rig.saddle.visible = !!e.saddled;
    for (let i = 0; i < wilds.length; i++) if (wilds[i].rig.saddle) wilds[i].rig.saddle.visible = false;
    updateFoods(dt);
    updatePickups(dt);
    updateNodes(dt);
    // 20261226b: 0.5초마다 실시간 알 배양/설치 알 부화/유아기 성장 확인 + 인큐베이터 탭 남은 시간 갱신
    app.eggT = (app.eggT || 0) - dt;
    if (app.eggT <= 0) { app.eggT = 0.5; const nowEgg = Date.now(); updatePlacedEggs(nowEgg); updateBabyHybrids(nowEgg); updateIncubatorTick(); }
    if (player.areaHitAt && app.time >= player.areaHitAt) applyAreaHit();
    updateFx(dt);
    updateFloaters(dt);
    updateFocus();
    updateHUD(dt);
    updateTags();
    updateRemotes(dt); // 20261226c: 같은 방 원격 플레이어 아바타 보간·애니메이션
    // 자동 저장: 플레이 중 5초마다 (주요 이벤트 저장은 각 동작에서 호출)
    if (!app.manual && app.ready) {
      app.saveT += dt;
      if (app.saveT >= 5) { app.saveT = 0; saveWorld('auto'); }
    }
  } else {
    // 시작 화면: 월드는 살아 움직임
    for (let i = 0; i < wilds.length; i++) {
      const w = wilds[i];
      if (distE(w) < 110) updateWild(w, dt);
    }
    updateFx(dt);
  }
  world.update(dt, app.time, app.screen === 'play' ? player.pos : new THREE.Vector3(0, 0, 0), app.biomeId);
  if (app.screen === 'play') updateAtmosphere(dt);
  updateCamera(dt);
  if (!skipRender) renderer.render(scene, camera);
}

/* ── 리사이즈 ────────────────────────────────────────── */
function onResize() {
  if (!renderer) return;
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

/* ── 랜덤 스폰 지점 (20261218a) ───────────────────────── */
// 안전한 육지(평탄·물가/바다에서 떨어짐) + 야생 공룡과 거리 확보 + 직전 스폰과 다른 곳
function spawnSpotOk(x, z, prev = null) {
  if (!isFinite(x) || !isFinite(z)) return false;
  const d0 = Math.hypot(x, z);
  if (d0 > WORLD.playRadius - 90) return false;
  if (d0 < 42) return false; // 기존 고정 시작점(중앙 좌표 0,0 부근)과 겹치지 않게
  const h = heightAt(x, z);
  if (h < WORLD.waterY + 1.1) return false;
  if (distOfOcean(x, z) < WORLD.ocean.r + 46) return false;
  if (riverDist(x, z) < WORLD.river.ribbon * 1.7) return false;
  if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 112) return false;
  // 평탄도: 반경 4m·10m 지점이 물에 잠기거나 급경사면 제외
  for (const r of [4, 10]) {
    const limit = r === 4 ? 1.9 : 3.2;
    for (const [ox, oz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
      const hh = heightAt(x + ox, z + oz);
      if (hh < WORLD.waterY + 0.6 || Math.abs(hh - h) > limit) return false;
    }
  }
  for (const w of wilds) {
    if (w.water) continue;
    if (Math.hypot(w.pos.x - x, w.pos.z - z) < 46) return false;
  }
  if (prev && Math.hypot(prev.x - x, prev.z - z) < 110) return false;
  return true;
}
// 바이옴별 후보 지대 — 초원·정글·설원·사막·화산 고원지를 두루 뽑는다
const SPAWN_ZONES = [
  { id: 'plains', name: '초원', weight: 3, pick: () => { const a = Math.random() * TAU, d = 60 + Math.sqrt(Math.random()) * 600; return { x: Math.cos(a) * d, z: Math.sin(a) * d }; } },
  { id: 'jungle', name: '정글', weight: 2, pick: () => { const b = WORLD.jungle, a = Math.random() * TAU, d = Math.sqrt(Math.random()) * b.r * 0.82; return { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; } },
  { id: 'snow', name: '설원', weight: 2, pick: () => { const b = WORLD.snow, a = Math.random() * TAU, d = Math.sqrt(Math.random()) * b.r * 0.82; return { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; } },
  { id: 'desert', name: '사막', weight: 2, pick: () => { const b = WORLD.desert, a = Math.random() * TAU, d = Math.sqrt(Math.random()) * b.r * 0.82; return { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; } },
  { id: 'highland', name: '화산 고원', weight: 1, pick: () => { const b = WORLD.volcano, a = Math.random() * TAU, d = 118 + Math.random() * 76; return { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; } },
];
function pickSpawnPoint(prev = app.spawn) {
  const totalW = SPAWN_ZONES.reduce((s, z) => s + z.weight, 0);
  for (let attempt = 0; attempt < 30; attempt++) {
    let r = Math.random() * totalW, zone = SPAWN_ZONES[0];
    for (const z of SPAWN_ZONES) { if (r < z.weight) { zone = z; break; } r -= z.weight; }
    for (let k = 0; k < 100; k++) {
      const p = zone.pick();
      if (spawnSpotOk(p.x, p.z, prev)) {
        const biome = biomeAt(p.x, p.z);
        return { x: p.x, z: p.z, zone: zone.id, zoneName: zone.name, biome: biome.id, biomeName: biome.name };
      }
    }
  }
  // 안전망: 그래도 못 찾으면 중앙 평원
  return { x: 0, z: 0, zone: 'plains', zoneName: '초원', biome: 'plains', biomeName: '초원' };
}
/* ── 20261226c: 멀티 방 시작 지점 — 같은 방 친구들과 같은 자리에서 출발한다 ──
   · 이미 놀고 있는 친구(최근 state 수신)가 있으면 그 곁
   · 아니면 방 코드로 정해지는 같은 지점 (누가 먼저 들어와도 같은 자리 → 만나기 쉽다)
   · 지형·야생 배치는 결정론적이라 기기끼리 좌표가 그대로 통한다 */
function roomSeed(code) {
  let h = 2166136261;
  const s = String(code || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function pickRoomSpawn(code) {
  const rng = mulberry32(roomSeed(code));
  const totalW = SPAWN_ZONES.reduce((s, z) => s + z.weight, 0);
  for (let attempt = 0; attempt < 30; attempt++) {
    let r = rng() * totalW, zone = SPAWN_ZONES[0];
    for (const z of SPAWN_ZONES) { if (r < z.weight) { zone = z; break; } r -= z.weight; }
    for (let k = 0; k < 100; k++) {
      const a = rng() * TAU;
      let p;
      if (zone.id === 'plains') { const d = 60 + Math.sqrt(rng()) * 600; p = { x: Math.cos(a) * d, z: Math.sin(a) * d }; }
      else if (zone.id === 'highland') { const b = WORLD.volcano, d = 118 + rng() * 76; p = { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; }
      else { const b = WORLD[zone.id], d = Math.sqrt(rng()) * b.r * 0.82; p = { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; }
      if (spawnSpotOk(p.x, p.z, null)) {
        const biome = biomeAt(p.x, p.z) || BIOMES.plains;
        return { x: p.x, z: p.z, zone: zone.id, zoneName: zone.name, biome: biome.id, biomeName: biome.name, mpRoom: code };
      }
    }
  }
  return null;
}
function multiSpawnForRoom(baseSp) {
  const room = net && net.room;
  if (!room) return baseSp;
  // 1) 이미 놀고 있는 친구가 있으면 그 곁에서 시작
  let best = null, bestT = -1, bestName = '';
  for (const av of remotes.values()) {
    if (!av.seen || !av.snaps.length) continue;
    const a = av.snaps[av.snaps.length - 1];
    if (!isFinite(a.x) || !isFinite(a.z) || Math.hypot(a.x, a.z) > WORLD.playRadius - 12) continue;
    if ((av.lastSeenAt || 0) > bestT) { bestT = av.lastSeenAt || 0; best = a; bestName = av.name; }
  }
  if (best) {
    const q = findLandNear(best.x + 3.4, best.z + 2.4, 24);
    if (isFinite(q.x) && Math.hypot(q.x, q.z) < WORLD.playRadius - 4) {
      const b = biomeAt(q.x, q.z) || BIOMES.plains;
      return { x: q.x, z: q.z, zone: baseSp.zone, zoneName: baseSp.zoneName, biome: b.id, biomeName: b.name, mpRoom: room, nearBuddy: bestName || true };
    }
  }
  // 2) 방 코드로 정해지는 같은 지점
  const det = pickRoomSpawn(room);
  return det || baseSp;
}
// 주변 초반 자원(채집물·작은 돌·나무/바위)을 선택한 스폰 지점 기준으로 재배치 (20261226d: 캠프 없음)
function placeStarterPickups(sx, sz) {
  for (const p of pickups) {
    if (!p.starter) continue;
    const t = findLandNear(sx + p.ox, sz + p.oz, 14);
    p.x = t.x; p.z = t.z; p.y = heightAt(t.x, t.z);
    p.mesh.position.set(p.x, p.y + 0.02, p.z);
    p.active = true; p.respawnT = 0; p.mesh.visible = true; p.mesh.scale.setScalar(1);
  }
}
function placeStarterNodes(sx, sz) {
  for (const n of nodes) {
    if (!n.starter) continue;
    const t = findLandNear(sx + n.ox, sz + n.oz, 20);
    n.x = t.x; n.z = t.z; const y = heightAt(t.x, t.z);
    n.pos.set(t.x, y, t.z);
    n.group.position.set(t.x, y - 0.08, t.z);
    n.alive = true; n.hp = n.maxHp; n.respawnT = 0; n.shakeT = 0; n.group.visible = true; n.group.rotation.z = 0;
  }
}
function applySpawnToWorld(sp) {
  const biome = biomeAt(sp.x, sp.z) || BIOMES.plains;
  app.spawn = { x: sp.x, z: sp.z, zone: sp.zone || 'plains', biome: biome.id };
  if (world && world.moveCamp) world.moveCamp(sp.x, sp.z);
  if (world && world.hidePropsNear) world.hidePropsNear(sp.x, sp.z, 14);
  placeStarterPickups(sp.x, sp.z);
  placeStarterNodes(sp.x, sp.z);
}

/* ── 내 월드 저장·이어하기 (localStorage, 20261218a) ─────────────── */
const SAVE_KEY = 'dinoTamer.world.v1';
function formatSavedAgo(ts) {
  if (!ts) return '방금';
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 60 * 1000) return '방금 전';
  if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.round(diff / 60000))}분 전`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.round(diff / 3600000)}시간 전`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}
function serializeWorld() {
  // 탑승 중이면 플레이어 위치가 아니라 탑승한 공룡의 현재 위치를 저장한다 (updateRiding은 player.pos를 옮기지 않음)
  const anchor = player.riding ? player.riding.pos : player.pos;
  return {
    v: 1, savedAt: Date.now(),
    spawn: { x: app.spawn.x, z: app.spawn.z },
    player: {
      x: anchor.x, y: anchor.y, z: anchor.z, yaw: player.riding ? player.riding.yaw : player.yaw,
      hp: Math.max(1, Math.round(player.hp)), maxHp: player.maxHp, inv: { ...player.inv },
      equip: { ...player.equip }, hotbar: [...player.hotbar],
      heldItem: player.heldItem || null,
    },
    cam: { yaw: app.camYaw, pitch: app.camPitch },
    craft: { saddle: app.craft.saddle || 0, axe: app.craft.axe || 0, incubator: app.craft.incubator || 0 },
    best: { ...app.best },
    party: party.map((e) => ({
      id: e.sp.id, level: e.level, xp: e.xp, hp: Math.max(1, Math.round(e.hp)), maxHp: e.maxHp || eMaxHp(e),
      saddled: !!e.saddled, mode: e.mode === 'stay' ? 'stay' : 'follow',
      x: e.pos.x, z: e.pos.z, yaw: e.yaw,
    })),
    boat: boat ? { x: boat.pos.x, z: boat.pos.z, yaw: boat.yaw } : null,
    // 20261226b: 인큐베이터 배양 슬롯(실시간 readyAt) · 바닥 설치 알(30분 hatchAt) · 부화한 하이브리드(유아기 adultAt/성체)
    incubating: player.incubating ? { ...player.incubating } : null,
    placedEggs: placedEggs.map((pg) => ({ egg: pg.egg, hybrid: pg.hybrid, x: pg.x, z: pg.z, placedAt: pg.placedAt, hatchAt: pg.hatchAt })),
    // 20261226f: 바닥에 설치한 3D 제작대 (멀티로만 들어온 원격 제작대는 내 월드 저장에 넣지 않는다)
    placedWorkbenches: placedWorkbenches.filter((wb) => !wb.remote).map((wb) => ({ x: wb.x, z: wb.z, rot: wb.mesh ? wb.mesh.rotation.y : 0, at: wb.at })),
    hybridWilds: wilds.filter((w) => w.hatched && !w.tamed).map((w) => ({
      id: w.sp.id, x: w.pos.x, z: w.pos.z, yaw: w.yaw, hp: Math.max(1, Math.round(w.hp)), maxHp: w.maxHp || eMaxHp(w),
      level: w.level || 1, xp: w.xp || 0, stage: w.stage === 'adult' ? 'adult' : 'baby', adultAt: w.adultAt || 0,
    })),
  };
}
function saveWorld(reason = 'auto') {
  try {
    const data = serializeWorld();
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    app.lastSaveAt = data.savedAt;
    refreshWorldEntry(data);
    return true;
  } catch { return false; }
}
function readSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || d.v !== 1 || !d.spawn || !isFinite(d.spawn.x) || !isFinite(d.spawn.z)) return null;
    return d;
  } catch { return null; }
}
function refreshWorldEntry(data) {
  if (!dom.btnWorld || !dom.worldNote) return;
  const d = data === undefined ? readSave() : data;
  if (d && d.spawn) {
    const n = Array.isArray(d.party) ? d.party.length : 0;
    dom.btnWorld.disabled = false;
    dom.btnWorld.removeAttribute('aria-disabled');
    dom.worldNote.textContent = `🦕 공룡 ${n}마리 · ${formatSavedAgo(d.savedAt)} 저장`;
    dom.worldNote.classList.remove('empty');
  } else {
    dom.btnWorld.disabled = true;
    dom.btnWorld.setAttribute('aria-disabled', 'true');
    dom.worldNote.textContent = '아직 저장된 월드가 없어요!\n먼저 플레이로 시작해 주세요';
    dom.worldNote.classList.add('empty');
  }
}
function teardownPlayState() {
  if (player.riding) dismount(true);
  if (player.boat) {
    boat.group.remove(explorer.group);
    scene.add(explorer.group);
    explorer.group.rotation.set(0, 0, 0);
    explorer.group.scale.setScalar(1);
    explorer.setRiding(false);
    player.boat = null; boat.riding = false; boat.speed = 0;
  }
  for (const e of party) { scene.remove(e.group); scene.remove(e.shadow); removeTag(e); }
  party.length = 0;
  for (const f of foods) f.dead = true;
  closeInteract(); if (app.craftOpen) closeCraft(); if (app.partyPanelOpen) closeParty();
  app.skillCd = {}; app.lastSkill = null; focus = null;
  player.heldItem = null;
  if (explorer && explorer.setHeldItem) explorer.setHeldItem(null);
  syncHeldItem();
  input.sprintBtn = false; input.sprintKey = false; input.jx = 0; input.jy = 0; input.joyActive = false;
  refreshSprintBtn();
}
function loadWorld(saved = null) {
  const d = saved || readSave();
  if (!d || !d.spawn) return false;
  try {
    if (app.screen === 'play') teardownPlayState();
    applySpawnToWorld({ x: d.spawn.x, z: d.spawn.z, zone: d.spawn.zone });
    const p = d.player || {};
    const px = isFinite(p.x) ? p.x : d.spawn.x, pz = isFinite(p.z) ? p.z : d.spawn.z + 6;
    player.pos.set(px, heightAt(px, pz), pz);
    // 20261225b: 이어하기 위치가 나무·바위·텐트 안이면 안전한 옆자리로 살짝 보정
    settleOutOfObstacles(player.pos, walkCollR); player.pos.y = heightAt(player.pos.x, player.pos.z);
    player.yaw = isFinite(p.yaw) ? p.yaw : Math.PI;
    player.hp = clamp(isFinite(p.hp) ? p.hp : player.maxHp, 1, player.maxHp);
    player.inv = { ...START_INV };
    // 20261226c: ITEMS에 없는 옛 아이템(예: 제거된 serum_indo)은 불러오지 않는다
    // 20261226f: 시작 기본 바위는 옛 세이브에 없어도 1개로 보정하고, 2개 이상으로 저장돼 있으면 1로 클램프한다
    if (p.inv) for (const k of Object.keys(p.inv)) { if (k === STARTER_ROCK || !ITEMS[k] || !isFinite(p.inv[k])) continue; player.inv[k] = Math.max(0, Math.round(p.inv[k])); }
    player.inv[STARTER_ROCK] = 1;
    player.equip = { helm: null, chest: null, boots: null, pack: null };
    // 20261226b: serializeWorld()는 player.equip에 저장한다 — d.equip을 읽던 버그 수정 (옛 저장 호환을 위해 d.equip도 보조로 읽음)
    const eqSaved = p.equip || d.equip;
    if (eqSaved) for (const s of ['helm', 'chest', 'boots', 'pack']) { const id = eqSaved[s]; if (id && ITEMS[id]) player.equip[s] = id; }
    player.hotbar = sanitizeHotbar(Array.isArray(p.hotbar) ? p.hotbar : d.hotbar); // 20261226a: serializeWorld는 player.hotbar에 저장한다 — 실제로 복원되도록 수정
    renderHotbar();
    refreshEquipVisual();
    player.swim = heightAt(px, pz) < WORLD.waterY - 0.85;
    player.flying = false; player.alt = 0; player.riding = null; player.boat = null;
    app.craft = { saddle: Math.max(0, Math.round((d.craft && d.craft.saddle) || 0)), axe: d.craft && d.craft.axe ? 1 : 0, incubator: d.craft && d.craft.incubator ? 1 : 0 };
    player.heldItem = isHeldKind(p.heldItem) && heldItemCount(p.heldItem) > 0 ? p.heldItem : null;
    app.best = d.best && typeof d.best === 'object' ? { ...d.best } : {};
    app.camYaw = isFinite(d.cam && d.cam.yaw) ? d.cam.yaw : player.yaw;
    app.camPitch = isFinite(d.cam && d.cam.pitch) ? clamp(d.cam.pitch, 0.05, 1.15) : 0.27;
    app.camFollowPause = 0; app.shake = 0;
    if (Array.isArray(d.party)) {
      for (const sv of d.party) {
        const sp = SPECIES[sv.id];
        if (!sp) continue;
        const sx = isFinite(sv.x) ? sv.x : px + rand(-6, 6), sz = isFinite(sv.z) ? sv.z : pz + rand(-6, 6);
        const e = makeEntity(sp, sx, sz, { homeR: 12 });
        e.tamed = true; e.tame = 100; e.exhausted = false; e.stun = 0; e.fleeT = 0; e.retaliateT = 0;
        e.level = Math.max(1, Math.round(sv.level || 1));
        e.xp = Math.max(0, sv.xp || 0);
        e.maxHp = eMaxHp(e);
        e.hp = clamp(isFinite(sv.hp) ? sv.hp : e.maxHp, 1, e.maxHp);
        e.saddled = !!sv.saddled;
        e.mode = sv.mode === 'stay' ? 'stay' : 'follow';
        e.state = e.mode === 'follow' ? 'follow' : 'idle';
        e.slot = party.length;
        e.yaw = isFinite(sv.yaw) ? sv.yaw : 0;
        if (e.water) {
          const q = isDeepWater(sx, sz) ? { x: sx, z: sz } : { x: WORLD.ocean.x + rand(-20, 20), z: WORLD.ocean.z + rand(-20, 20) };
          e.pos.set(q.x, WORLD.waterY - e.submerge, q.z);
        } else {
          const q = heightAt(sx, sz) > WORLD.waterY - 0.4 ? { x: sx, z: sz } : findLandNear(sx, sz, 60);
          e.pos.set(q.x, 0, q.z);
          settleOutOfObstacles(e.pos, wildCollR(e)); e.pos.y = heightAt(e.pos.x, e.pos.z);
        }
        syncEntity(e);
        party.push(e);
      }
    }
    // 저장 당시 탑승 중이었다면 같은 자리의 동료와 겹치지 않게 옆으로 살짝 비켜 세운다
    for (const e of party) {
      const dd = Math.hypot(e.pos.x - px, e.pos.z - pz);
      if (dd < e.radius + 1.2) {
        const a = Math.atan2(px - e.pos.x || 0.7, pz - e.pos.z || 1);
        const q = findLandNear(px + Math.cos(a) * (e.radius + 2.4), pz + Math.sin(a) * (e.radius + 2.4), 30);
        player.pos.set(q.x, heightAt(q.x, q.z), q.z);
        break;
      }
    }
    if (boat) {
      if (d.boat && isFinite(d.boat.x) && isFinite(d.boat.z) && heightAt(d.boat.x, d.boat.z) < WORLD.waterY - 0.4) {
        boat.pos.set(d.boat.x, WORLD.waterY, d.boat.z);
        boat.yaw = isFinite(d.boat.yaw) ? d.boat.yaw : boat.yaw;
        boat.speed = 0; boat.boostT = 0; boat.riding = false;
        boat.group.position.copy(boat.pos); boat.group.rotation.y = boat.yaw;
      } else resetBoatToDock();
    }
    app.lastSaveAt = d.savedAt || Date.now();
    // 20261226b: 인큐베이터 배양 슬롯 복원 (실시간 readyAt 그대로 — 앱을 닫았다가 돌아와도 시간이 이어진다)
    player.incubating = null;
    if (d.incubating && ITEMS[d.incubating.egg] && isFinite(d.incubating.readyAt)) {
      const incEgg = HYBRID_INCUBATE.find((h) => h.egg === d.incubating.egg);
      player.incubating = {
        id: d.incubating.id || (incEgg ? incEgg.id : ''), egg: d.incubating.egg,
        startedAt: isFinite(d.incubating.startedAt) ? d.incubating.startedAt : d.incubating.readyAt - INCUBATE_MS,
        readyAt: d.incubating.readyAt,
      };
    }
    // 바닥 설치 알 복원 (이미 hatchAt이 지났으면 다음 틱에 바로 부화)
    clearPlacedEggs();
    if (Array.isArray(d.placedEggs)) {
      for (const sv of d.placedEggs) {
        if (!sv || !PLACED_EGG_META[sv.egg] || !isFinite(sv.x) || !isFinite(sv.z) || !isFinite(sv.hatchAt)) continue;
        addPlacedEgg(sv.egg, sv.x, sv.z, { placedAt: sv.placedAt, hatchAt: sv.hatchAt });
      }
    }
    // 20261226f: 바닥 설치 제작대 복원 — 옛 세이브에 placedWorkbenches가 없어도 에러 없이 []로 처리
    clearPlacedWorkbenches();
    if (Array.isArray(d.placedWorkbenches)) {
      for (const sv of d.placedWorkbenches) {
        if (!sv || !isFinite(sv.x) || !isFinite(sv.z)) continue;
        addPlacedWorkbench(sv.x, sv.z, { rot: isFinite(sv.rot) ? sv.rot : 0, at: sv.at, by: '' });
      }
    }
    // 부화한 하이브리드(유아기/성체) 복원 — adultAt이 지났으면 다음 틱에 바로 성체로 자란다
    clearHatchedWilds();
    if (Array.isArray(d.hybridWilds)) {
      for (const sv of d.hybridWilds) {
        const sp = SPECIES[sv.id];
        if (!sp) continue;
        const hx = isFinite(sv.x) ? sv.x : px, hz = isFinite(sv.z) ? sv.z : pz;
        const q = heightAt(hx, hz) > WORLD.waterY - 0.4 ? { x: hx, z: hz } : findLandNear(hx, hz, 60);
        const e = makeEntity(sp, q.x, q.z, { homeR: 10 });
        e.hatched = true;
        e.stage = sv.stage === 'adult' ? 'adult' : 'baby';
        e.adultAt = isFinite(sv.adultAt) && sv.adultAt > 0 ? sv.adultAt : Date.now() + BABY_MS;
        e.level = Math.max(1, Math.round(sv.level || 1)); e.xp = Math.max(0, sv.xp || 0);
        e.maxHp = eMaxHp(e); e.hp = clamp(isFinite(sv.hp) ? sv.hp : e.maxHp, 1, e.maxHp);
        e.tamed = false; e.tame = 0; e.exhausted = false; e.stun = 0; e.fleeT = 0; e.retaliateT = 0;
        e.yaw = isFinite(sv.yaw) ? sv.yaw : 0;
        e.pos.set(q.x, heightAt(q.x, q.z), q.z);
        applyHybridStageVisual(e);
        syncEntity(e);
        wilds.push(e);
      }
    }
    app.eggT = 0; // 로드 직후 첫 틱에서 바로 부화·성장·배양 완료를 확인
    explorer.group.position.copy(player.pos);
    explorer.group.rotation.set(0, player.yaw, 0);
    explorer.group.scale.setScalar(1);
    updateAtBiome();
    enterPlay();
    toast(`🌍 내 월드 이어하기 — ${app.biome.icon} ${app.biome.name} · 🦕 공룡 ${party.length}마리 · ${formatSavedAgo(app.lastSaveAt)} 저장`, 2.8);
    return true;
  } catch (err) {
    console.warn('loadWorld failed', err);
    return false;
  }
}

/* ── 게임 시작 ───────────────────────────────────────── */
function enterPlay() {
  sfx.unlock();
  sfx.click();
  dom.start.classList.add('hidden');
  dom.hud.classList.remove('hidden');
  app.screen = 'play';
  app.saveT = 0;
  explorer.group.position.copy(player.pos);
  explorer.group.rotation.set(0, player.yaw, 0);
  updateInvHUD(); updatePartyCount(); updateActionButtons();
  updateCamera(0.016, true);
  updateHUD(0);
}
// ▶ 플레이: 매번 다른 스폰 지점에서 새 월드 시작 (기존 저장은 새 월드로 덮어쓴다)
function newWorld() {
  let sp = pickSpawnPoint(app.spawn);
  // 20261226c: 멀티 방에서는 같은 방 친구들과 같은 자리(친구 곁 또는 방의 같은 지점)에서 시작
  if (net && net.room) sp = multiSpawnForRoom(sp);
  if (app.screen === 'play') teardownPlayState();
  applySpawnToWorld(sp);
  player.inv = { ...START_INV };
  player.equip = { helm: null, chest: null, boots: null, pack: null };
  player.hotbar = [...INITIAL_HOTBAR];
  renderHotbar(); refreshEquipVisual();
  player.hp = player.maxHp; player.heldItem = null;
  if (explorer && explorer.setHeldItem) explorer.setHeldItem(null);
  player.flying = false; player.alt = 0; player.swim = false; player.riding = null; player.boat = null;
  player.dashT = 0; player.areaHit = null;
  // 20261226b: 새 월드에서는 배양 슬롯·설치 알·부화한 하이브리드를 모두 비운다
  player.incubating = null;
  if (scene) { clearPlacedEggs(); clearHatchedWilds(); clearPlacedWorkbenches(); }
  app.eggT = 0; app.incUiKey = '';
  app.craft = { saddle: 0, axe: 0, incubator: 0 };
  app.best = {}; app.skillCd = {}; app.lastSkill = null;
  app.shake = 0; app.camFollowPause = 0;
  const p = findLandNear(sp.x, sp.z + 6, 12);
  player.pos.set(p.x, heightAt(p.x, p.z), p.z);
  settleOutOfObstacles(player.pos, walkCollR); player.pos.y = heightAt(player.pos.x, player.pos.z); // 20261225b: 시작 위치가 소품 안이면 비켜 세움
  player.yaw = Math.PI; app.camYaw = Math.PI; app.camPitch = 0.27;
  resetBoatToDock();
  explorer.group.position.copy(player.pos);
  explorer.group.rotation.set(0, player.yaw, 0);
  updateAtBiome();
  enterPlay();
  if (sp.nearBuddy) toast(`👥 같은 방 친구 곁에서 함께 시작! ${app.biome.icon} ${app.biome.name} — 가까이서 함께 탐험해 보자`, 3.4);
  else if (sp.mpRoom) toast(`👥 방 ${sp.mpRoom}의 같은 자리에서 함께 시작! ${app.biome.icon} ${app.biome.name} — 친구가 들어오면 여기 나타나`, 3.4);
  else toast(`${app.biome.icon} ${app.biome.name}의 야생에서 모험이 시작된다! 주변 채소를 줍고 공룡에게 먹이를 줘 보자`, 3.4);
  saveWorld('new');
  return sp;
}
function start() {
  if (app.screen === 'play') return;
  newWorld();
}
// 🌍 내 월드: 저장된 월드 이어하기
function continueWorld() {
  if (app.screen === 'play') return false;
  const d = readSave();
  if (!d) { refreshWorldEntry(null); return false; }
  return loadWorld(d);
}

/* ── 부트 ─────────────────────────────────────────────── */
function setLoad(p, text) {
  if (dom.loadFill) dom.loadFill.style.width = p + '%';
  if (dom.loadText && text) dom.loadText.textContent = text;
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

async function boot() {
  dom.scene = $('scene'); dom.tags = $('tags'); dom.floaters = $('floaters');
  dom.hud = $('hud'); dom.start = $('start'); dom.loading = $('loading'); dom.loadFill = $('load-fill'); dom.loadText = $('load-text');
  dom.fatal = $('fatal'); dom.fatalMsg = $('fatal-msg'); dom.flash = $('flash');
  dom.hpFill = $('hp-fill'); dom.hpText = $('hp-text'); dom.biomeIco = $('biome-ico'); dom.biomeName = $('biome-name');
  dom.focusCard = $('focus-card'); dom.fcName = $('fc-name'); dom.fcTemper = $('fc-temper'); dom.fcDiet = $('fc-diet');
  dom.fcHp = $('fc-hp'); dom.fcTame = $('fc-tame'); dom.fcTameT = $('fc-tame-t'); dom.fcHint = $('fc-hint');
  dom.toast = $('toast'); dom.rideChip = $('ride-chip');
  dom.btnParty = $('btn-party'); dom.partyCount = $('party-count'); dom.btnMute = $('btn-mute');
  dom.btnCraft = $('btn-craft'); dom.craftPanel = $('craft-panel'); dom.craftList = $('craft-list'); dom.craftRes = $('craft-res'); dom.craftClose = $('craft-close');
  dom.craftTabs = $('craft-tabs'); dom.bagList = $('bag-list'); dom.incubatorList = $('incubator-list'); dom.bagBtn = $('btn-bag'); dom.heldBadge = $('held-badge'); dom.defVal = $('def-val');
  dom.rideBar = $('ride-bar'); dom.rbSkill = $('rb-skill'); dom.rbOff = $('rb-off'); dom.rbUp = $('rb-up'); dom.rbDown = $('rb-down');
  dom.resMeat = $('res-meat'); dom.resFish = $('res-fish'); dom.resPlant = $('res-plant');
  dom.resWood = $('res-wood'); dom.resStone = $('res-stone'); dom.resSaddle = $('res-saddle');
  dom.btnCraft = $('btn-craft'); dom.craftPanel = $('craft-panel'); dom.craftList = $('craft-list'); dom.craftRes = $('craft-res'); dom.craftClose = $('craft-close');
  dom.rideBar = $('ride-bar'); dom.rbSkill = $('rb-skill'); dom.rbOff = $('rb-off'); dom.rbUp = $('rb-up'); dom.rbDown = $('rb-down');
  dom.resMeat = $('res-meat'); dom.resFish = $('res-fish'); dom.resPlant = $('res-plant');
  dom.resWood = $('res-wood'); dom.resStone = $('res-stone'); dom.resSaddle = $('res-saddle');
  dom.hotbar = $('hotbar'); dom.hbAxe = $('hb-axe'); dom.resAxe = $('res-axe');
  dom.btnBoat = $('btn-boat');
  dom.interact = $('interact'); dom.ipEmoji = $('ip-emoji'); dom.ipName = $('ip-name'); dom.ipSub = $('ip-sub');
  dom.ipTemper = $('ip-temper'); dom.ipDiet = $('ip-diet'); dom.ipLevel = $('ip-level'); dom.ipState = $('ip-state');
  dom.ipHp = $('ip-hp'); dom.ipHpTxt = $('ip-hp-t'); dom.ipTameRow = $('ip-tame-row'); dom.ipTame = $('ip-tame'); dom.ipTameT = $('ip-tame-t');
  dom.ipXpRow = $('ip-xp-row'); dom.ipXp = $('ip-xp'); dom.ipXpTxt = $('ip-xp-t'); dom.ipHint = $('ip-hint');
  dom.ipFoods = $('ip-foods'); dom.ipActions = $('ip-actions'); dom.ipClose = $('ip-close');
  dom.partyPanel = $('party-panel'); dom.partyBody = $('party-body'); dom.partyClose = $('party-close');
  dom.btnStart = $('btn-start'); dom.startSpecies = $('start-species');
  dom.btnWorld = $('btn-world'); dom.worldNote = $('world-note'); dom.playNote = $('play-note');
  // 20261226c: 👥 멀티플레이 UI
  dom.btnMultiStart = $('btn-multi'); dom.startMultiNote = $('start-multi-note');
  dom.btnMultiHud = $('btn-multi-hud'); dom.netCount = $('net-count'); dom.emojiBar = $('emoji-bar');
  dom.multiPanel = $('multi-panel'); dom.multiClose = $('multi-close'); dom.multiStatus = $('multi-status'); dom.multiDot = $('multi-dot');
  dom.multiName = $('multi-name'); dom.multiRoomCard = $('multi-room-card'); dom.multiCode = $('multi-code'); dom.multiCopy = $('multi-copy');
  dom.multiLink = $('multi-link'); dom.multiPeers = $('multi-peers'); dom.multiPlay = $('multi-play'); dom.multiLeave = $('multi-leave');
  dom.multiSoloBox = $('multi-solo-box'); dom.multiCreate = $('multi-create'); dom.multiRoomInput = $('multi-room-input'); dom.multiJoin = $('multi-join');
  dom.multiHint = $('multi-hint');
  dom.btnSprint = $('btn-sprint');

  // 시작 화면 종 목록(마퀴)
  try {
    const names = SPECIES_LIST.map((s) => `${s.emoji} ${s.name}`);
    dom.startSpecies.innerHTML = `<span class="track">${names.join('<i>·</i>')}<i>·</i>${names.join('<i>·</i>')}<i>·</i></span>`;
  } catch { /* ignore */ }

  sfx = new Sfx();
  dom.btnMute.textContent = sfx.muted ? '🔇' : '🔊';
  if (sfx.muted) dom.btnMute.classList.add('off');

  // 렌더러 초기화
  renderer = new THREE.WebGLRenderer({ canvas: dom.scene, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1700);
  camera.position.set(0, 8, 22);

  setLoad(18, '선사시대 지형을 만드는 중…');
  await nextFrame();
  world = buildWorld(scene);

  setLoad(52, '공룡과 해양생물을 깨우는 중…');
  await nextFrame();
  spawnWilds();
  initPickups();
  initNodes();
  initCollision();
  initBoat();

  setLoad(74, '탐험가를 준비하는 중…');
  await nextFrame();
  explorer = buildExplorer();
  scene.add(explorer.group);
  explorer.group.position.copy(player.pos);
  explorer.group.rotation.y = player.yaw;
  renderHotbar();
  refreshEquipVisual();

  bindUI();
  bindEvents();
  initNet();
  bindMultiUI();
  onResize();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 200));

  setLoad(92, '마지막 손질 중…');
  await nextFrame();
  app.screen = 'start';
  app.biomeId = biomeAt(0, 6).id; app.biome = biomeAt(0, 6);
  dom.biomeIco.textContent = app.biome.icon; dom.biomeName.textContent = app.biome.name;
  updateCamera(0.016, true);
  tick(0.016, true);
  renderer.render(scene, camera);
  setLoad(100, '준비 완료!');
  refreshWorldEntry();
  renderMultiUI();
  autoJoinFromUrl(); // ?room=XXXX 초대 링크로 들어왔으면 시작 시 그 방에 바로 연결
  app.ready = true; window.__dinoReady = true;
  setTimeout(() => { dom.loading.classList.add('fade'); setTimeout(() => dom.loading.classList.add('hidden'), 500); }, 220);
  requestAnimationFrame(loop);
}

let _lastT = 0;
function loop(t) {
  requestAnimationFrame(loop);
  if (!app.ready) return;
  const now = t / 1000;
  let dt = _lastT ? now - _lastT : 0.016;
  _lastT = now;
  if (dt > 0.1) dt = 0.05;
  if (app.manual) return;
  tick(dt);
}

/* ── UI 바인딩 ───────────────────────────────────────── */
function bindTap(btn, onDown, onUp) {
  if (!btn) return;
  btn.addEventListener('pointerdown', (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    sfx.unlock();
    btn.classList.add('down');
    onDown?.(ev);
  });
  const up = (ev) => { btn.classList.remove('down'); onUp?.(ev); };
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
  btn.addEventListener('pointerleave', up);
  btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
}
function refreshSprintBtn() {
  const on = isSprinting();
  if (dom.btnSprint) {
    dom.btnSprint.classList.toggle('on', on);
    dom.btnSprint.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
function toggleSprint() {
  input.sprintBtn = !input.sprintBtn;
  sfx.click();
  refreshSprintBtn();
}
function bindUI() {
  bindTap(dom.btnStart, () => start());
  bindTap(dom.btnWorld, () => continueWorld());
  bindTap(dom.btnSprint, () => toggleSprint());
  refreshSprintBtn();
  // 하단 핫바: 슬롯 터치로 손에 들기/내려놓기. 탭이 조이스틱·3D 화면으로 새지 않게 전파를 막는다.
  if (dom.hotbar) {
    dom.hotbar.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); sfx.unlock(); });
    dom.hotbar.addEventListener('pointerup', (ev) => { ev.stopPropagation(); });
    dom.hotbar.addEventListener('pointercancel', (ev) => { ev.stopPropagation(); });
    dom.hotbar.addEventListener('contextmenu', (ev) => ev.preventDefault());
    dom.hotbar.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const slot = ev.target && ev.target.closest ? ev.target.closest('.hb-slot') : null;
      if (slot) equipItem(slot.dataset.item);
    });
  }
  bindTap(dom.btnMute, () => {
    sfx.unlock();
    sfx.setMuted(!sfx.muted);
    dom.btnMute.textContent = sfx.muted ? '🔇' : '🔊';
    dom.btnMute.classList.toggle('off', sfx.muted);
  });
  bindTap(dom.btnParty, () => { if (app.partyPanelOpen) closeParty(); else openParty(); });
  bindTap(dom.partyClose, () => closeParty());
  dom.partyPanel.addEventListener('pointerdown', (ev) => { if (ev.target === dom.partyPanel) closeParty(); });

  bindTap(dom.btnBoat, () => { if (app.screen !== 'play') return; callBoat(); });
  bindTap(dom.btnCraft, () => { if (app.craftOpen && app.craftTab === 'craft') closeCraft(); else openCraft('craft'); });
  bindTap(dom.bagBtn, () => { if (app.craftOpen && app.craftTab === 'bag') closeCraft(); else openCraft('bag'); });
  if (dom.craftTabs) dom.craftTabs.querySelectorAll('.ctab').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); app.craftTab = b.dataset.tab; renderCraft(); sfx.click(); }));
  bindTap(dom.craftClose, () => closeCraft());
  dom.craftPanel.addEventListener('pointerdown', (ev) => { if (ev.target === dom.craftPanel) closeCraft(); });
  // 탑승 중 최소 조작
  bindTap(dom.rbSkill, () => { if (player.riding) useSkill(); else if (player.boat) leaveBoat(); });
  bindTap(dom.rbOff, () => { if (player.riding) dismount(); else if (player.boat) leaveBoat(); });
  bindTap(dom.rbUp, () => { input.up = true; }, () => { input.up = false; });
  bindTap(dom.rbDown, () => { input.down = true; }, () => { input.down = false; });
  bindTap(dom.focusCard, () => { if (focus) openInteract({ kind: 'dino', e: focus }); });
  bindTap(dom.ipClose, () => closeInteract());
  dom.interact.addEventListener('pointerdown', (ev) => { if (ev.target === dom.interact) closeInteract(); });

  // 조이스틱
  const zone = $('joy-zone'), base = $('joy-base'), knob = $('joy-knob');
  const joySet = (ev) => {
    const r = base.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = ev.clientX - cx, dy = ev.clientY - cy;
    const maxR = r.width * 0.36, len = Math.hypot(dx, dy);
    if (len > maxR) { dx = dx / len * maxR; dy = dy / len * maxR; }
    knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    input.jx = dx / maxR; input.jy = -dy / maxR;
  };
  zone.addEventListener('pointerdown', (ev) => {
    ev.preventDefault(); sfx.unlock();
    input.joyActive = true; input.joyId = ev.pointerId;
    try { zone.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    joySet(ev);
  });
  zone.addEventListener('pointermove', (ev) => { if (!input.joyActive || ev.pointerId !== input.joyId) return; ev.preventDefault(); joySet(ev); });
  const joyEnd = (ev) => {
    if (ev.pointerId !== input.joyId) return;
    input.joyActive = false; input.joyId = null; input.jx = 0; input.jy = 0;
    knob.style.transform = 'translate(0px, 0px)';
  };
  zone.addEventListener('pointerup', joyEnd);
  zone.addEventListener('pointercancel', joyEnd);
  window.addEventListener('blur', () => { input.jx = 0; input.jy = 0; input.up = false; input.down = false; input.sprintKey = false; input.keys = {}; refreshSprintBtn(); knob.style.transform = 'translate(0px,0px)'; });

  // 카메라 드래그 + 탭(터치)으로 공룡·배 상호작용 / 우클릭(contextmenu)
  let dragId = null, lastX = 0, lastY = 0, downX = 0, downY = 0, downT = 0, moved = 0;
  dom.scene.addEventListener('pointerdown', (ev) => {
    if (app.screen !== 'play') return;
    if (ev.pointerType === 'mouse' && ev.button === 2) return; // 우클릭은 contextmenu에서 처리
    dragId = ev.pointerId; lastX = ev.clientX; lastY = ev.clientY;
    downX = ev.clientX; downY = ev.clientY; downT = performance.now(); moved = 0;
    try { dom.scene.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
  });
  dom.scene.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== dragId) return;
    const dx = ev.clientX - lastX, dy = ev.clientY - lastY;
    lastX = ev.clientX; lastY = ev.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (moved > 8) {
      app.camYaw -= dx * 0.0065;
      app.camPitch = clamp(app.camPitch + dy * 0.004, 0.05, 1.15);
      app.camFollowPause = 2.4;
    }
  });
  const dragEnd = (ev) => {
    if (ev.pointerId !== dragId) return;
    dragId = null;
    if (ev.type === 'pointerup' && moved < 12 && performance.now() - downT < 500 && app.screen === 'play' && !ipTarget) {
      const hit = pickAt(ev.clientX, ev.clientY);
      if (hit) { app.camFollowPause = Math.max(app.camFollowPause, 1.2); onTapTarget(hit); }
      // 20261226b: 하이브리드 알을 손에 들고 빈 땅을 탭하면 그 자리에 설치
      else if (player.heldItem && PLACED_EGG_META[player.heldItem]) tryPlaceHeldEggAt(ev.clientX, ev.clientY);
      // 20261226f: 🔨 제작대를 손에 들고 빈 땅을 탭하면 플레이어 앞에 설치
      else if (player.heldItem === 'workbench') tryPlaceHeldWorkbenchAt(ev.clientX, ev.clientY);
    }
  };
  dom.scene.addEventListener('pointerup', dragEnd);
  dom.scene.addEventListener('pointercancel', dragEnd);
  dom.scene.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (app.screen !== 'play') return;
    const hit = pickAt(ev.clientX, ev.clientY);
    if (hit) onTapTarget(hit);
    else if (player.heldItem && PLACED_EGG_META[player.heldItem]) tryPlaceHeldEggAt(ev.clientX, ev.clientY);
    else if (player.heldItem === 'workbench') tryPlaceHeldWorkbenchAt(ev.clientX, ev.clientY);
  });
}
function bindEvents() {
  // 확대(핀치·더블탭) 완전 차단 — touchend 더블탭 방지 + 제스처 가드는 player.js의 installZoomGuards()로 설치
  installZoomGuards();
  const prevent = (e) => { e.preventDefault(); };
  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('gesturechange', prevent, { passive: false });
  document.addEventListener('gestureend', prevent, { passive: false });
  document.addEventListener('dblclick', prevent, { passive: false });
  document.addEventListener('contextmenu', prevent, { passive: false });
  // 20261227a: 📜 모달 안의 스크롤 영역에서 시작한 손가락 드래그는 preventDefault 하지 않는다.
  //   (기존에는 #party-body·#start·#multi-panel만 통과시켜서 #craft-list·#bag-list·#incubator-list·.ip-box 안 터치 스크롤이 통째로 막혔다)
  //   여러 손가락(핀치)과 게임 화면(#scene·HUD) 드래그는 그대로 차단한다.
  const TOUCH_SCROLL_SEL = '#party-body, #start, #multi-panel, #craft-list, #bag-list, #incubator-list, .ip-box, .multi-body';
  document.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1) { e.preventDefault(); return; }
    const t = e.target;
    if (t && t.closest && t.closest(TOUCH_SCROLL_SEL)) return;
    e.preventDefault();
  }, { passive: false });
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  // Safari 제스처 — 멀티터치(핀치) 차단
  document.addEventListener('touchstart', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  // 앱을 백그라운드로 보내거나 페이지를 떠날 때도 월드를 저장
  const saveOnExit = () => { if (app.ready && app.screen === 'play' && !app.manual) saveWorld('exit'); };
  window.addEventListener('pagehide', saveOnExit);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveOnExit(); });

  // 키보드 (PC 테스트)
  window.addEventListener('keydown', (e) => {
    // 20261226c: 멀티 모달 입력창(닉네임·방 코드)에 타자 중일 때는 게임 키로 새지 않게
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') { if (e.code === 'Escape') e.target.blur(); return; }
    if (multiOpen) { if (e.code === 'Escape') closeMulti(); return; }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { input.sprintKey = true; refreshSprintBtn(); }
    if (app.screen === 'play' && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) { input.keys[e.code] = true; return; }
    input.keys[e.code] = true;
    if (app.screen !== 'play') { if (e.code === 'Enter' || e.code === 'Space') start(); return; }
    if (e.code === 'Space') { if (player.riding) ridingAttack(); else pressAttack(); }
    else if (e.code === 'KeyE') pressBond();
    else if (e.code === 'KeyF') useSkill();
    else if (e.code === 'KeyQ') pressMount();
    else if (e.code === 'Digit1') throwFood('meat');
    else if (e.code === 'Digit2') throwFood('fish');
    else if (e.code === 'Digit3') throwFood('plant');
    else if (e.code === 'KeyR') { if (focus) openInteract({ kind: 'dino', e: focus }); }
    else if (e.code === 'KeyC') { if (app.craftOpen) closeCraft(); else openCraft(); }
    else if (e.code === 'Escape') { if (app.partyPanelOpen) closeParty(); else if (app.craftOpen) closeCraft(); }
  });
  window.addEventListener('keyup', (e) => {
    input.keys[e.code] = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { input.sprintKey = false; refreshSprintBtn(); }
  });
}

/* ── 👥 실시간 멀티플레이 (20261226c) ────────────────────────────────
   - 방 세션(net.js): 공개 MQTT(WSS) 브로커로 방 코드 하나에 모인다. 브로커가 죽어도 게임은 솔로로 계속.
   - 원격 플레이어: buildExplorer() 네모 블록 아바타 + 포인트 컬러 변조 + 닉네임 캔버스 스프라이트
     + 손에 든 아이템/방어구·배낭/탑승 공룡 반영 + 130ms 지연 스냅샷 보간. */
const MULTI_NAME_KEY = 'dinoTamer.multi.name';
const EMOJI_PINGS = ['👋', '🦖', '🥚', '⚔️', '🍖'];
const NICK_HEAD = ['날쌘', '용감한', '행복한', '멋진', '씩씩한', '호기심많은'];
const NICK_TAIL = ['랩터', '트리케', '렉스', '프테라', '스테고', '랩터'];

function randomNickname() {
  return NICK_HEAD[randInt(0, NICK_HEAD.length - 1)] + NICK_TAIL[randInt(0, NICK_TAIL.length - 1)] + randInt(10, 99);
}
function loadMultiName() {
  let saved = '';
  try { saved = localStorage.getItem(MULTI_NAME_KEY) || ''; } catch { /* ignore */ }
  return sanitizeName(saved, '') || randomNickname();
}
function saveMultiName(n) { try { localStorage.setItem(MULTI_NAME_KEY, n); } catch { /* ignore */ } }

/* 지금 내 상태(상대 화면에 그릴 내용) — 탑승 중에는 공룡 위치·방향·종을 보낸다 */
function localNetState() {
  if (!net) return null;
  let x = player.pos.x, y = player.pos.y, z = player.pos.z, yaw = player.yaw;
  let ridingSpecies = null;
  let anim = 'idle';
  if (player.riding) {
    const e = player.riding;
    x = e.pos.x; y = e.pos.y; z = e.pos.z; yaw = e.yaw;
    ridingSpecies = e.sp ? e.sp.id : null;
    anim = 'ride';
  } else if (player.boat) {
    anim = 'ride';
  } else if (player.swim) anim = 'swim';
  else if (player.sprinting) anim = 'run';
  else if (player.gait > 0.12) anim = 'walk';
  return {
    name: net.name,
    x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, z: Math.round(z * 100) / 100,
    yaw: Math.round(yaw * 1000) / 1000,
    anim, heldItem: player.heldItem || null,
    equip: {
      helm: player.equip.helm || null, chest: player.equip.chest || null,
      boots: player.equip.boots || null, pack: player.equip.pack || null,
    },
    ridingSpecies, hp: Math.max(0, Math.round(player.hp)),
  };
}

function initNet() {
  net = new Net({
    onStatus: () => { renderMultiUI(); },
    onPeers: (list) => onNetPeers(list),
    onJoin: (p) => onNetJoin(p),
    onLeave: (id, why, p) => onNetLeave(id, why, p),
    onState: (id, m) => onRemoteState(id, m),
    onEvent: (from, m, p) => onNetEvent(from, m, p),
  });
  net.name = loadMultiName();
  net.wantState = () => (app.screen === 'play' ? localNetState() : null);
  return net;
}

/* ── 멀티 UI ─────────────────────────────────────────── */
function multiStatusClass() {
  if (!net || !net.room) return 'solo';
  if (net.status === 'online') return 'online';
  if (net.status === 'offline') return 'offline';
  return 'connecting';
}
function renderMultiUI() {
  const inRoom = !!(net && net.room);
  const st = multiStatusClass();
  if (dom.multiStatus) dom.multiStatus.textContent = net ? net.statusText : '솔로 플레이 중';
  if (dom.multiDot) dom.multiDot.className = `net-dot ${st}`;
  if (dom.multiRoomCard) dom.multiRoomCard.classList.toggle('hidden', !inRoom);
  if (dom.multiSoloBox) dom.multiSoloBox.classList.toggle('hidden', inRoom);
  if (inRoom) {
    if (dom.multiCode) dom.multiCode.textContent = net.room;
    if (dom.multiLink) dom.multiLink.value = inviteLink(net.room);
    if (dom.multiPlay) dom.multiPlay.classList.toggle('hidden', app.screen === 'play');
    if (dom.multiPeers) {
      const list = net.peersList();
      const key = list.map((p) => `${p.id}:${p.name}:${p.me ? 1 : 0}`).join('|');
      if (dom.multiPeers.dataset.key !== key) {
        dom.multiPeers.dataset.key = key;
        dom.multiPeers.innerHTML = '';
        for (const p of list) {
          const el = document.createElement('span');
          el.className = 'multi-peer' + (p.me ? ' me' : '');
          const dot = document.createElement('i');
          dot.style.background = p.color || colorForId(p.id);
          el.appendChild(dot);
          el.appendChild(document.createTextNode(p.name || '탐험가'));
          if (p.me) { const em = document.createElement('em'); em.textContent = '나'; el.appendChild(em); }
          dom.multiPeers.appendChild(el);
        }
      }
    }
  }
  // HUD 상단 👥 버튼 + 접속 인원 배지
  if (dom.netCount) {
    dom.netCount.classList.toggle('hidden', !inRoom);
    dom.netCount.textContent = inRoom ? String(net.peerCount) : '1';
  }
  if (dom.btnMultiHud) {
    dom.btnMultiHud.classList.toggle('live', inRoom && net.status === 'online');
    dom.btnMultiHud.classList.toggle('wait', inRoom && net.status !== 'online');
    dom.btnMultiHud.setAttribute('aria-label', inRoom ? `멀티플레이 방 ${net.room} · ${net.peerCount}명 접속` : '멀티플레이');
  }
  // 시작 화면 👥 멀티 버튼 상태
  if (dom.btnMultiStart) dom.btnMultiStart.classList.toggle('live', inRoom);
  if (dom.startMultiNote) {
    dom.startMultiNote.textContent = inRoom
      ? (net.status === 'online' ? `방 ${net.room} · ${net.peerCount}명 접속 — ▶ 플레이를 누르면 함께!` : `방 ${net.room} · 연결 중… — ▶ 플레이를 누르면 함께!`)
      : '방 코드로 친구·가족과 실시간 탐험';
  }
  // 퀵 이모지 바: 방에 있고 플레이 중일 때만
  if (dom.emojiBar) dom.emojiBar.classList.toggle('hidden', !(inRoom && app.screen === 'play'));
  if (dom.multiName && document.activeElement !== dom.multiName && (!inRoom || dom.multiName.value !== net.name)) dom.multiName.value = net ? net.name : '';
}

function openMulti() {
  if (!dom.multiPanel) return;
  multiOpen = true;
  if (app.craftOpen) closeCraft();
  if (app.partyPanelOpen) closeParty();
  if (dom.multiName) dom.multiName.value = net ? net.name : '';
  dom.multiPanel.classList.remove('hidden');
  renderMultiUI();
  sfx?.click?.();
}
function closeMulti() {
  multiOpen = false;
  if (dom.multiPanel) dom.multiPanel.classList.add('hidden');
  try { if (document.activeElement && document.activeElement.blur && dom.multiPanel && dom.multiPanel.contains(document.activeElement)) document.activeElement.blur(); } catch { /* ignore */ }
}
function multiApplyName() {
  if (!net) return '';
  const n = sanitizeName(dom.multiName ? dom.multiName.value : '', '') || randomNickname();
  net.setName(n);
  saveMultiName(n);
  if (dom.multiName) dom.multiName.value = n;
  renderMultiUI();
  return n;
}
function multiCreateRoom() {
  if (!net) return null;
  const name = multiApplyName();
  const code = net.createRoom({ name });
  renderMultiUI();
  return code;
}
function multiJoinRoom(codeRaw) {
  if (!net) return null;
  multiApplyName();
  const code = sanitizeRoom(codeRaw);
  if (dom.multiRoomInput) dom.multiRoomInput.value = code;
  if (!isValidRoom(code)) {
    toast('👥 방 코드 4자리(영문/숫자)를 입력해 줘!', 2.0);
    sfx?.deny?.();
    return null;
  }
  const r = net.joinRoom({ room: code, name: net.name });
  renderMultiUI();
  return r;
}
function multiLeaveRoom(silent = false) {
  if (net && net.room) {
    net.leave();
    if (!silent) toast('👥 멀티 방에서 나왔어 — 이제 솔로로 놀아!', 2.0);
  }
  renderMultiUI();
}
async function multiCopyLink() {
  const link = dom.multiLink ? dom.multiLink.value : (net && net.room ? inviteLink(net.room) : '');
  if (!link) return false;
  let ok = false;
  try { await navigator.clipboard.writeText(link); ok = true; } catch { ok = false; }
  if (!ok && dom.multiLink) {
    try { dom.multiLink.focus(); dom.multiLink.select(); dom.multiLink.setSelectionRange(0, link.length); ok = document.execCommand('copy'); } catch { ok = false; }
  }
  if (dom.multiCopy) {
    dom.multiCopy.textContent = ok ? '✅ 복사됨!' : '🔗 길게 눌러 복사';
    setTimeout(() => { if (dom.multiCopy) dom.multiCopy.textContent = '🔗 링크 복사'; }, 1800);
  }
  if (ok) toast('🔗 초대 링크를 복사했어! 친구·가족에게 보내 봐', 2.2);
  return ok;
}
function autoJoinFromUrl() {
  const code = roomFromUrl();
  if (!code || !net) return null;
  if (dom.multiRoomInput) dom.multiRoomInput.value = code;
  if (dom.multiName) dom.multiName.value = net.name;
  const r = net.joinRoom({ room: code, name: net.name });
  renderMultiUI();
  return r;
}
function bindMultiUI() {
  const click = (el, fn) => { if (el) el.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); sfx?.unlock?.(); fn(ev); }); };
  click(dom.btnMultiStart, () => openMulti());
  click(dom.btnMultiHud, () => { if (multiOpen) closeMulti(); else openMulti(); });
  click(dom.multiClose, () => closeMulti());
  if (dom.multiPanel) dom.multiPanel.addEventListener('pointerdown', (ev) => { if (ev.target === dom.multiPanel) closeMulti(); });
  click(dom.multiCreate, () => multiCreateRoom());
  click(dom.multiJoin, () => multiJoinRoom(dom.multiRoomInput ? dom.multiRoomInput.value : ''));
  click(dom.multiLeave, () => multiLeaveRoom());
  click(dom.multiCopy, () => { multiCopyLink(); });
  click(dom.multiPlay, () => { closeMulti(); if (app.screen !== 'play') start(); });
  if (dom.multiRoomInput) {
    dom.multiRoomInput.addEventListener('input', () => {
      const v = sanitizeRoom(dom.multiRoomInput.value);
      if (dom.multiRoomInput.value !== v) dom.multiRoomInput.value = v;
    });
    dom.multiRoomInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); multiJoinRoom(dom.multiRoomInput.value); } });
  }
  if (dom.multiName) {
    dom.multiName.addEventListener('change', () => multiApplyName());
    dom.multiName.addEventListener('blur', () => { if (net && dom.multiName.value !== net.name) multiApplyName(); });
    dom.multiName.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); dom.multiName.blur(); } });
  }
  if (dom.emojiBar) {
    dom.emojiBar.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    dom.emojiBar.addEventListener('click', (ev) => {
      const b = ev.target && ev.target.closest ? ev.target.closest('button[data-emoji]') : null;
      if (!b) return;
      ev.preventDefault(); ev.stopPropagation();
      sendEmojiPing(b.dataset.emoji);
    });
  }
}

/* ── 네트워크 이벤트 훅 ─────────────────────────────── */
function onNetPeers(list) {
  // 방 목록에 없는 원격 아바타는 정리 (나가기·방 교체 포함)
  for (const id of [...remotes.keys()]) {
    if (!list.some((p) => !p.me && p.id === id)) removeRemote(id);
  }
  renderMultiUI();
}
function onNetJoin(p) {
  if (app.screen === 'play' && !app.manual) toast(`👥 ${p.name || '친구'} 님이 방에 들어왔어!`, 2.2);
  renderMultiUI();
}
function onNetLeave(id, why, p) {
  const av = remotes.get(id);
  const nm = (p && p.name) || (av && av.name) || '친구';
  removeRemote(id);
  if (app.screen === 'play' && !app.manual) toast(`👋 ${nm} 님이 ${why === 'timeout' ? '잠시 사라졌어' : '떠났어'}`, 2.0);
  renderMultiUI();
}
function onRemoteState(id, m) {
  if (!scene) return;
  const av = ensureRemote(id, m);
  if (av) av.applyState(m, performance.now() / 1000);
}
function onNetEvent(from, m, peer) {
  if (!m || typeof m !== 'object') return;
  const av = remotes.get(from);
  const nm = (m.name) || (peer && peer.name) || (av && av.name) || '친구';
  const fxOk = isFinite(m.x) && isFinite(m.z);
  if (m.t === 'emoji') {
    const e = String(m.e || '👋').slice(0, 4);
    const pos = av && av.seen ? av.currentPos() : null;
    if (pos) spawnFloat(pos.x, pos.y + 3.0, pos.z, e, 'love');
    if (!pos || Math.hypot(pos.x - player.pos.x, pos.z - player.pos.z) > 55) toast(`${e} ${nm}`, 1.5);
    sfx?.heart?.();
  } else if (m.t === 'egg_placed' && fxOk) {
    const y = heightAt(m.x, m.z);
    const meta = PLACED_EGG_META[m.egg];
    spawnRing(m.x, y + 0.4, m.z, (meta && meta.glow) || 0xffe27a, 4.2, 0.7);
    spawnFloat(m.x, y + 2.0, m.z, '🥚', 'info');
    if (app.screen === 'play') toast(`🥚 ${nm} 님이 ${ITEMS[m.egg] ? ITEMS[m.egg].name : '공룡알'}을 설치했어!`, 2.2);
  } else if (m.t === 'egg_hatched' && fxOk) {
    const y = heightAt(m.x, m.z);
    spawnRing(m.x, y + 0.4, m.z, 0xfff2c0, 5.5, 0.6);
    spawnFloat(m.x, y + 2.2, m.z, '💥', 'tame');
    if (app.screen === 'play') toast(`🎉 ${nm} 님의 알이 부화했어!`, 2.2);
  } else if (m.t === 'workbench_placed' && fxOk) {
    // 20261226f: 같은 방 친구가 설치한 3D 제작대를 내 화면에도 표시 + 토스트
    if (!placedWorkbenches.some((w) => Math.hypot(w.x - m.x, w.z - m.z) < 0.5)) addPlacedWorkbench(m.x, m.z, { by: nm, remote: true });
    const y = heightAt(m.x, m.z);
    spawnRing(m.x, y + 0.3, m.z, 0xffd27a, 4.2, 0.7);
    spawnFloat(m.x, y + 2.2, m.z, '🔨', 'info');
    if (app.screen === 'play') toast(`🔨 ${nm} 님이 제작대를 설치했어!`, 2.4);
  }
}
function sendEmojiPing(emoji) {
  const e = String(emoji || '').slice(0, 4);
  if (!e) return false;
  if (player.riding) {
    const r = player.riding;
    spawnFloat(r.pos.x, r.pos.y + 2.4 + (r.rig ? r.rig.height * 0.35 : 0), r.pos.z, e, 'love');
  } else {
    spawnFloat(player.pos.x, player.pos.y + 2.8, player.pos.z, e, 'love');
  }
  if (net && net.room) net.sendEmoji(e);
  sfx?.click?.();
  return true;
}

/* ── 원격 플레이어 3D 아바타 ───────────────────────────── */
function tintFromHex(hex) {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const mk = (h, s, l) => new THREE.Color().setHSL((h + 1) % 1, clamp(s, 0, 1), clamp(l, 0, 1)).getHex();
  return {
    hat: mk(hsl.h, Math.max(0.55, hsl.s), clamp(hsl.l, 0.45, 0.62)),
    shirt: mk(hsl.h, Math.max(0.5, hsl.s), 0.36),
    shorts: mk(hsl.h + 0.08, 0.28, 0.3),
    boot: mk(hsl.h, 0.3, 0.2),
    pack: mk(hsl.h, Math.max(0.45, hsl.s), 0.27),
  };
}
function makeNamePlate(name, colorCss) {
  const c = document.createElement('canvas');
  c.width = 384; c.height = 96;
  const g = c.getContext('2d');
  const label = sanitizeName(name, '탐험가');
  g.font = '900 40px "Apple SD Gothic Neo", "Noto Sans KR", system-ui, sans-serif';
  const tw = g.measureText(label).width;
  const w = Math.min(368, tw + 74), x0 = (384 - w) / 2, y0 = 16, h = 62, r = 26;
  g.fillStyle = 'rgba(10, 16, 12, 0.78)';
  g.beginPath();
  g.moveTo(x0 + r, y0); g.lineTo(x0 + w - r, y0); g.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  g.lineTo(x0 + w, y0 + h - r); g.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
  g.lineTo(x0 + r, y0 + h); g.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
  g.lineTo(x0, y0 + r); g.quadraticCurveTo(x0, y0, x0 + r, y0);
  g.closePath(); g.fill();
  g.lineWidth = 4; g.strokeStyle = colorCss || '#ffe08a'; g.stroke();
  g.fillStyle = colorCss || '#ffe08a';
  g.beginPath(); g.arc(x0 + 30, y0 + h / 2, 11, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff8e8';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(label, 192 + 14, y0 + h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(3.2, 0.8, 1);
  spr.position.set(0, 2.32, 0);
  spr.userData.label = label;
  return spr;
}
function disposeRigInstance(obj) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    try { o.geometry && o.geometry.dispose(); } catch { /* ignore */ }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const mm of mats) { try { mm && mm.dispose && mm.dispose(); } catch { /* ignore */ } }
  });
}

class RemoteAvatar {
  constructor(id, info = {}) {
    this.id = id;
    this.name = sanitizeName(info.name, '탐험가');
    this.color = /^#[0-9a-fA-F]{6}$/.test(info.color || '') ? info.color : colorForId(id);
    this.rig = buildExplorer(tintFromHex(this.color));
    this.group = new THREE.Group();
    this.group.name = 'remote-' + id;
    this.group.add(this.rig.group);
    this.plate = makeNamePlate(this.name, this.color);
    this.group.add(this.plate);
    this.group.visible = false;
    scene.add(this.group);
    this.pos = new THREE.Vector3();
    this.yaw = 0;
    this.snaps = [];
    this.anim = 'idle';
    this.heldItem = null;
    this.equipKey = '';
    this.ridingSpecies = null;
    this.mount = null;
    this.hp = 100;
    this.speed = 0;
    this.seen = false;
    this._swimK = 0;
  }
  setName(n) {
    const nn = sanitizeName(n, this.name);
    if (nn === this.name) return;
    this.name = nn;
    const old = this.plate;
    const np = makeNamePlate(this.name, this.color);
    this.group.add(np);
    this.group.remove(old);
    try { old.material.map.dispose(); old.material.dispose(); } catch { /* ignore */ }
    this.plate = np;
  }
  applyState(m, t) {
    const x = Number(m.x), y = Number(m.y), z = Number(m.z);
    if (!isFinite(x) || !isFinite(z)) return;
    this.seen = true;
    this.lastSeenAt = t;
    if (m.name) this.setName(m.name);
    const yaw = Number(m.yaw) || 0;
    const ny = isFinite(y) ? y : 0;
    this.snaps.push({ t, x, y: ny, z, yaw });
    if (this.snaps.length > 10) this.snaps.shift();
    // 순간이동(25m 이상 점프)은 옛 스냅샷을 버리고 바로 새 위치로
    if (this.snaps.length >= 2) {
      const a = this.snaps[this.snaps.length - 2], b = this.snaps[this.snaps.length - 1];
      if (Math.hypot(b.x - a.x, b.z - a.z) > 25) this.snaps.splice(0, this.snaps.length - 1);
    }
    this.anim = m.anim || 'idle';
    this.hp = isFinite(m.hp) ? Number(m.hp) : this.hp;
    // 외형 1) 손에 든 아이템
    const held = m.heldItem || null;
    if (held !== this.heldItem) { this.heldItem = held; this.rig.setHeldItem(held); }
    // 외형 2) 방어구 · 배낭
    const eq = m.equip || {};
    const eqKey = `${eq.helm || ''}|${eq.chest || ''}|${eq.boots || ''}|${eq.pack || ''}`;
    if (eqKey !== this.equipKey) {
      this.equipKey = eqKey;
      try {
        this.rig.setEquipment({ helm: eq.helm || null, chest: eq.chest || null, boots: eq.boots || null });
        this.rig.setBackpack(eq.pack || null);
      } catch { /* ignore */ }
    }
    // 외형 3) 탑승 공룡 (종이 바뀌면 모델 교체)
    const mountId = m.ridingSpecies && SPECIES[m.ridingSpecies] ? m.ridingSpecies : null;
    this.ridingSpecies = mountId;
    if (mountId !== (this.mount ? this.mount.id : null)) this.setMount(mountId);
  }
  setMount(speciesId) {
    if (this.mount) {
      // 공룡 모델의 재질·지오메트리는 dinomodels 공용 캐시라 dispose 하지 않고 씬에서만 뺀다
      try { scene.remove(this.mount.rig.group); } catch { /* ignore */ }
      this.mount = null;
    }
    if (speciesId && SPECIES[speciesId]) {
      try {
        const rig = buildDino(speciesId);
        if (rig.saddle) rig.saddle.visible = true;
        rig.group.visible = true;
        scene.add(rig.group);
        this.mount = { id: speciesId, rig, sp: SPECIES[speciesId] };
      } catch (err) { console.warn('remote mount', speciesId, err); this.mount = null; }
    }
    this.rig.setRiding(!!this.mount);
  }
  currentPos() {
    if (!this.seen) return null;
    return { x: this.group.position.x, y: this.group.position.y, z: this.group.position.z };
  }
  update(dt, now) {
    const snaps = this.snaps;
    if (!snaps.length) return;
    const DELAY = 0.13; // 130ms 지연 재생으로 부드럽게 보간
    const target = now - DELAY;
    let a = snaps[0], b = null;
    for (let i = 0; i < snaps.length; i++) {
      if (snaps[i].t <= target) a = snaps[i];
      else { b = snaps[i]; break; }
    }
    let x, y, z, yaw;
    if (b && b.t > a.t) {
      const k = clamp((target - a.t) / (b.t - a.t), 0, 1);
      x = a.x + (b.x - a.x) * k;
      y = a.y + (b.y - a.y) * k;
      z = a.z + (b.z - a.z) * k;
      yaw = a.yaw + angleDiff(a.yaw, b.yaw) * k;
    } else {
      x = a.x; y = a.y; z = a.z; yaw = a.yaw;
    }
    if (dt > 0.0001) {
      const sp = Math.hypot(x - this.pos.x, z - this.pos.z) / dt;
      this.speed = damp(this.speed, sp, 8, dt);
    }
    this.pos.set(x, y, z);
    this.yaw = yaw;
    const vis = Math.hypot(x - player.pos.x, z - player.pos.z) < 170;
    this.group.visible = vis;
    if (this.mount) this.mount.rig.group.visible = vis;
    if (!vis) return;

    const anim = this.anim;
    if (this.mount) {
      // 탑승: 탑승 공룡 모델 위 좌석에 앉는다
      const mr = this.mount.rig;
      const gy = Math.max(heightAt(x, z), WORLD.waterY - 0.25);
      const isFly = y - heightAt(x, z) > 2.2;
      const my = this.mount.sp.water ? Math.max(y, WORLD.waterY - 0.4) : (isFly ? y : gy);
      mr.group.position.set(x, my, z);
      mr.group.rotation.y = yaw;
      const mgait = clamp(this.speed / 7, 0, 1);
      try { mr.update(app.time, dt, mgait, { flying: isFly, exhausted: false }); } catch { /* ignore */ }
      const seat = mr.seat || { x: 0, y: 1.4, z: 0 };
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      this.group.position.set(x + seat.x * cs + seat.z * sn, my + seat.y, z - seat.x * sn + seat.z * cs);
      this.group.rotation.set(0, yaw, 0);
      this.rig.setRiding(true);
      this.rig.update(dt, 0, app.time);
    } else {
      this.group.position.set(x, y, z);
      this.group.rotation.set(0, yaw, 0);
      let gait = 0;
      if (anim === 'run') gait = 1.5;
      else if (anim === 'walk') gait = 0.8;
      else if (anim === 'swim') gait = 0.7;
      this.rig.update(dt, gait, app.time);
      this._swimK = damp(this._swimK || 0, anim === 'swim' ? 1 : 0, 10, dt);
      this.rig.body.rotation.x = this._swimK * 1.05;
      this.rig.body.position.y = this._swimK * 0.55;
    }
  }
  dispose() {
    try { scene.remove(this.group); } catch { /* ignore */ }
    if (this.mount) { try { scene.remove(this.mount.rig.group); } catch { /* ignore */ } this.mount = null; }
    try { disposeRigInstance(this.rig.group); } catch { /* ignore */ }
    try { this.plate.material.map.dispose(); this.plate.material.dispose(); } catch { /* ignore */ }
  }
}

function ensureRemote(id, info) {
  let av = remotes.get(id);
  if (!av) {
    try { av = new RemoteAvatar(id, info || {}); remotes.set(id, av); }
    catch (err) { console.warn('remote avatar create', err); return null; }
  } else if (info && info.name) av.setName(info.name);
  return av;
}
function removeRemote(id) {
  const av = remotes.get(id);
  if (!av) return false;
  remotes.delete(id);
  try { av.dispose(); } catch (err) { console.warn('remote dispose', err); }
  return true;
}
function clearRemotes() { for (const id of [...remotes.keys()]) removeRemote(id); }
function updateRemotes(dt) {
  if (!remotes.size) return;
  const now = performance.now() / 1000;
  for (const av of remotes.values()) av.update(dt, now);
}
function multiState() {
  return {
    room: net ? net.room : null, status: net ? net.status : 'solo', statusText: net ? net.statusText : '솔로 플레이 중',
    peers: net ? net.peerCount : 1, remotes: remotes.size, broker: net ? net.currentUrl : '', urlRoom: roomFromUrl(),
    name: net ? net.name : '', modalOpen: multiOpen, emojiBar: !!(dom.emojiBar && !dom.emojiBar.classList.contains('hidden')),
    net: net ? net.debugInfo() : null,
  };
}

/* ── 셀프테스트 & 디버그 API ─────────────────────────── */
const debug = {
  start, newWorld, continueWorld, saveWorld, loadWorld, readSave, refreshWorldEntry, pickSpawnPoint, spawnSpotOk,
  get spawn() { return app.spawn; },
  tick(dt, skipRender = false) { tick(dt, skipRender); },
  setManual(v) { app.manual = !!v; },
  teleport(x, z, yaw) { const p = findLandNear(x, z, 30); player.pos.set(p.x, heightAt(p.x, p.z), p.z); if (yaw !== undefined) player.yaw = yaw; app.camYaw = player.yaw; player.swim = false; },
  throwFood, pressAttack, pressBond, useSkill, mountEntity, dismount,
  feedEntity, openInteract, closeInteract, pickAt, boardBoat, leaveBoat, callBoat, get boat() { return boat; },
  nodes, hitNode, craftItem, openCraft, closeCraft, collectPickup, onTapTarget, attackTarget,
  startIncubation, collectIncubatedEgg, placeHeldEggAt, tryPlaceHeldEggAt, groundPointFromScreen, updatePlacedEggs, updateBabyHybrids, hatchPlacedEgg, clearPlacedEggs, spawnBabyHybrid, growHybridAdult, hasIncubator, renderIncubator, renderCraft, updateIncubatorTick, invCount, HYBRID_IDS, HYBRID_INCUBATE, PLACED_EGG_META, SERUM_EXTRACT, ITEMS, RECIPES,
  // 20261226f: 🔨 설치형 제작대 디버그·셀프테스트 API
  addPlacedWorkbench, clearPlacedWorkbenches, placeHeldWorkbenchAt, tryPlaceHeldWorkbenchAt, workbenchNearest, workbenchSpotFree, benchState, benchUnlocked,
  BENCH_LOCK_MSG, WORKBENCH_RANGE, WORKBENCH_TAP_REACH, WORKBENCH_COLL_R, PLACE_BENCH_DIST,
  get placedWorkbenches() { return placedWorkbenches; }, get craftBenchId() { return app.craftBenchId; },
  get craftBenchKey() { return app.craftBenchKey; },
  SERUM_IDS, OTHER_SERUMS, serumIdOf, serumForSpecies, incubateCostFor, HYBRID_SPECIES,
  get placedEggs() { return placedEggs; }, get incubating() { return player.incubating; }, get hybridWilds() { return wilds.filter((w) => w.hatched); },
  resolveObstacles, isFreeSpot, settleOutOfObstacles, get colliders() { return world ? world.colliders : []; }, get campColliders() { return world ? world.campColliders : []; }, get campChildren() { return world && world.camp ? world.camp.children.length : -1; },
  get collStaticCount() { return collStaticCount; },
  equipItem, syncHeldItem, updateInvHUD, get heldItem() { return player.heldItem; },
  // 20261227b: 🎒 가방 용량·버리기 디버그 API
  dropInv, bagCap, bagUsed, bagSlotCount, get holdDmg() { return heldWeaponDmg(); },
  get craft() { return app.craft; },
  addCompanion(spId, x, z) {
    const sp = SPECIES[spId];
    const px = x ?? (player.pos.x + Math.sin(player.yaw) * (sp.radius + 2.5));
    const pz = z ?? (player.pos.z + Math.cos(player.yaw) * (sp.radius + 2.5));
    const e = makeEntity(sp, px, pz, { homeR: 12 });
    e.tamed = true; e.hp = e.maxHp; e.tame = 100; e.state = 'follow'; e.mode = 'stay'; e.slot = party.length;
    if (!e.water) { e.pos.y = heightAt(px, pz); }
    wilds.push(e); // 참조 유지 후 제거
    wilds.pop();
    party.push(e);
    updatePartyCount();
    return e;
  },
  removeCompanion(e) {
    const i = party.indexOf(e); if (i >= 0) party.splice(i, 1);
    scene.remove(e.group); scene.remove(e.shadow);
    removeTag(e);
    party.forEach((c, k) => { c.slot = k; });
    updatePartyCount();
  },
  get player() { return player; }, get party() { return party; }, get wilds() { return wilds; }, get focus() { return focus; },
  setFocus(w) { focus = w; },
  get app() { return app; }, get pickups() { return pickups; }, get foods() { return foods; }, get explorer() { return explorer; }, get scene() { return scene; }, get camera() { return camera; },
  get input() { return input; }, setSprint(v) { input.sprintBtn = !!v; input.sprintKey = false; refreshSprintBtn(); }, toggleSprint, refreshSprintBtn, canTameNow,
  render() { renderer.render(scene, camera); },
  get THREE() { return THREE; }, heightAt,
  // 20261226c: 👥 멀티플레이 디버그 API
  get net() { return net; }, get remotes() { return remotes; }, get multiOpen() { return multiOpen; },
  multiState, openMulti, closeMulti, multiCreateRoom, multiJoinRoom, multiLeaveRoom, multiApplyName, multiCopyLink, autoJoinFromUrl, renderMultiUI,
  ensureRemote, removeRemote, clearRemotes, updateRemotes, sendEmojiPing, localNetState, onRemoteState,
  RemoteAvatar, Net, BROKERS, TOPIC_ROOT, makeRoomCode, sanitizeRoom, isValidRoom, inviteLink, roomFromUrl, PEER_COLORS,
};
window.__dino = {
  get ready() { return app.ready; },
  state() {
    return {
      ready: app.ready, screen: app.screen, time: +app.time.toFixed(2), biome: app.biomeId,
      player: { x: +player.pos.x.toFixed(2), y: +player.pos.y.toFixed(2), z: +player.pos.z.toFixed(2), hp: player.hp, riding: player.riding ? player.riding.sp.id : null, flying: player.flying, alt: +player.alt.toFixed(2), swim: player.swim, inv: { ...player.inv }, yaw: +player.yaw.toFixed(2), heldItem: player.heldItem || null },
      party: party.map((e) => ({ id: e.sp.id, name: e.sp.name, mode: e.mode })),
      wildCount: wilds.length, wildSpecies: [...new Set(wilds.map((w) => w.sp.id))].sort(),
      focus: focus ? { id: focus.sp.id, name: focus.sp.name, tame: Math.round(focus.tame), hp: focus.hp, temper: focus.sp.temper, exhausted: focus.exhausted, state: focus.state } : null,
      picks: pickups.filter((p) => p.active).length, foods: foods.length,
      lastSkill: app.lastSkill, skillCd: { ...app.skillCd },
      render: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
      sprint: { on: isSprinting(), active: player.sprinting, walk: WALK_SPEED, run: +(WALK_SPEED * SPRINT_MUL).toFixed(1) },
      world: { radius: WORLD.radius, size: WORLD.radius * 2, ocean: { ...WORLD.ocean }, river: { width: WORLD.river.width, bank: WORLD.river.bank, points: RIVER.length } },
      cam: { yaw: +app.camYaw.toFixed(2), pitch: +app.camPitch.toFixed(2) },
      spawn: { x: +app.spawn.x.toFixed(2), z: +app.spawn.z.toFixed(2), zone: app.spawn.zone, biome: app.spawn.biome },
      multi: multiState(),
    };
  },
  saveWorld, loadWorld, readSave, hasSave: () => !!readSave(), newWorld, continueWorld,
  get spawn() { return { ...app.spawn }; },
  get multi() { return multiState(); },
  get remotes() { return [...remotes.values()].map((a) => ({ id: a.id, name: a.name, color: a.color, x: +a.group.position.x.toFixed(2), y: +a.group.position.y.toFixed(2), z: +a.group.position.z.toFixed(2), anim: a.anim, ridingSpecies: a.ridingSpecies, mount: a.mount ? a.mount.id : null, held: a.heldItem, armor: a.rig.armor, pack: a.rig.packKind, visible: a.group.visible })); },
  debug,
  async selftest() {
    const checks = [];
    const chk = (name, ok, info = '') => { checks.push({ name, ok: !!ok, info: String(info) }); return !!ok; };
    const prevManual = app.manual;
    app.manual = true;
    const prevSaveRaw = (() => { try { return localStorage.getItem(SAVE_KEY); } catch { return null; } })();
    try {
      if (!app.ready) { await new Promise((r) => { const iv = setInterval(() => { if (app.ready) { clearInterval(iv); r(); } }, 50); }); }
      if (app.screen !== 'play') debug.start();
      debug.setManual(true);
      // 20261226f: 고급 레시피(제작대 필요) 검증용 — 플레이어 앞 빈 지면에 제작대 하나를 설치한다 (테스트 내부 전용)
      const benchNearForTest = () => {
        for (const dist of [PLACE_BENCH_DIST, 3.0]) {
          for (let k = 0; k < 20; k++) {
            // 카메라·탭 레이를 가리지 않도록 플레이어 뒤쪽·옆쪽부터 빈 지면을 찾는다
            const ang = player.yaw + Math.PI + (k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.32);
            const tx = player.pos.x + Math.sin(ang) * dist, tz = player.pos.z + Math.cos(ang) * dist;
            if (workbenchSpotFree(tx, tz)) return addPlacedWorkbench(tx, tz, { rot: ang + Math.PI / 2, by: 'selftest' });
          }
        }
        return null;
      };

      // 0) 확장 대륙(1,600m)·깊은 바다·강·줌 차단 가드 확인
      chk('world-expanded', WORLD.radius >= 700 && WORLD.radius * 2 >= 1400 && WORLD.ocean.r >= 340 && WORLD.ocean.maxDepth >= 30 && RIVER.length > 20,
        `size=${WORLD.radius * 2}m oceanR=${WORLD.ocean.r} deepR=${WORLD.ocean.deep} maxDepth=${WORLD.ocean.maxDepth} riverPts=${RIVER.length} riverDist(0,-58)=${riverDist(0, -58).toFixed(1)}`);
      {
        const zScene = getComputedStyle(dom.scene).touchAction, zBody = getComputedStyle(document.body).touchAction;
        const zCraft = getComputedStyle(dom.btnCraft).touchAction, zJoy = getComputedStyle(document.getElementById('joy-zone')).touchAction, zSpr = getComputedStyle(dom.btnSprint).touchAction;
        chk('zoom-guard-css', !!window.__zoomGuard && zScene === 'none' && (zCraft === 'none' || zCraft === 'manipulation') && zJoy === 'none' && zSpr === 'none' && (zBody === 'manipulation' || zBody === 'none'),
          `scene=${zScene} body=${zBody} craft=${zCraft} joy=${zJoy} sprint=${zSpr} guard=${!!window.__zoomGuard}`);
      }
      {
        // 버튼 뭉치 제거 + 탭 상호작용 UI 구조 확인
        const actions = document.getElementById('actions');
        const rowBtns = actions ? actions.querySelectorAll('button').length : -1;
        chk('tap-ui-only', !document.getElementById('btn-main') && !document.getElementById('btn-a') && !document.getElementById('btn-mount') && !document.getElementById('btn-item1')
          && rowBtns <= 1 && !!document.getElementById('ride-bar') && !!document.getElementById('btn-craft') && !!dom.craftPanel,
          `actionsBtns=${rowBtns} rideBar=${!!dom.rideBar} craftBtn=${!!dom.btnCraft} craftPanel=${!!dom.craftPanel}`);
      }
      // 0a-2) 20261226a: 새 게임 시작 직후 핫바에는 🪨 바위 1개 슬롯만 깔끔하게 (0개 아이템 아이콘 없음) + 새 아이템 자동 추가
      //       20261226f: 시작 기본 도구는 🪨 바위(starter_rock) 1개 — 돌(stone)은 전리품 제작 재료라 0개로 시작한다
      {
        debug.newWorld();
        tick(1 / 60, true);
        const hb = document.getElementById('hotbar');
        const slots = hb ? [...hb.querySelectorAll('.hb-slot')] : [];
        const items = slots.map((s) => s.dataset.item);
        const s0 = slots[0];
        const num0 = s0 ? s0.querySelector('.hb-num').textContent : '-';
        const ico0 = s0 ? s0.querySelector('.hb-ico').textContent : '-';
        const hotbarArrOk = Array.isArray(player.hotbar) && player.hotbar.length === 1 && player.hotbar[0] === 'starter_rock';
        const domOk = slots.length === 1 && items[0] === 'starter_rock' && ico0 === '🪨' && num0 === '1' && !s0.classList.contains('zero')
          && s0.getAttribute('aria-label') === '바위' && s0.getAttribute('title') === '바위' && s0.classList.contains('tool');
        const invOk = player.inv.starter_rock === 1 && (player.inv.stone || 0) === 0 && !player.inv.meat && !player.inv.fish && !player.inv.plant && !player.inv.wood
          && START_INV.starter_rock === 1 && !START_INV.stone && START_INV.meat === 0 && START_INV.fish === 0 && START_INV.plant === 0 && START_INV.wood === 0;
        chk('start-hotbar-only-rock', hotbarArrOk && domOk && invOk,
          `hotbar=${JSON.stringify(player.hotbar)} slots=[${items.join(',')}] ico=${ico0} num=${num0} inv=${JSON.stringify(player.inv)}`);
        // 처음 얻는 아이템은 빈 자리(최대 7칸)에 자동으로 올라가고, 이미 올라간 아이템은 중복 추가하지 않는다. 7칸이 다 차면 자동 추가는 멈춘다
        const invKeepA = { ...player.inv }, hbKeepA = [...player.hotbar];
        const autoPlant = addInv('plant', 1);
        const plantSlot = dom.hotbar && dom.hotbar.querySelector('.hb-slot[data-item="plant"]');
        const autoOk = autoPlant && player.hotbar.join() === 'starter_rock,plant' && !!plantSlot && plantSlot.querySelector('.hb-num').textContent === '1';
        addInv('plant', 1);
        const noDupOk = player.hotbar.filter((x) => x === 'plant').length === 1 && player.hotbar.length === 2;
        addInv('stone', 1); // 전리품 돌(stone)은 처음 얻으면 핫바 빈 자리에 자동으로 올라간다
        const lootSlot = dom.hotbar && dom.hotbar.querySelector('.hb-slot[data-item="stone"]');
        const lootAutoOk = !!lootSlot && lootSlot.querySelector('.hb-num').textContent === '1' && player.hotbar.join() === 'starter_rock,plant,stone';
        player.hotbar = ['starter_rock', 'wood', 'hide', 'fiber', 'flint', 'iron', 'crystal'];
        addInv('bone', 1);
        const fullStop = player.hotbar.length === 7 && !player.hotbar.includes('bone') && player.inv.bone === 1;
        player.inv = invKeepA; player.hotbar = hbKeepA; renderHotbar();
        chk('hotbar-auto-add', autoOk && noDupOk && lootAutoOk && fullStop, `autoPlant=${autoOk} noDup=${noDupOk} lootAuto=${lootAutoOk} fullStop=${fullStop} hotbar=${player.hotbar.join(',')}`);
      }
      {
        // 소지 자원·도구는 상단 칩이 아니라 화면 맨 아래 가운데 핫바에 있어야 한다 (20261226f: 🎒 가방 버튼은 #hotbar-wrap의 첫 자식으로 핫바 바로 왼쪽)
        const hb = document.getElementById('hotbar');
        const wrap = document.getElementById('hotbar-wrap');
        const tl = document.getElementById('top-left');
        const slots = hb ? [...hb.querySelectorAll('.hb-slot:not(.hidden)')] : [];
        const r = hb ? hb.getBoundingClientRect() : { left: 0, right: 0, top: 0, bottom: 0 };
        const wr = wrap ? wrap.getBoundingClientRect() : r;
        const rj = document.getElementById('joy-base').getBoundingClientRect();
        const rs = document.getElementById('btn-sprint').getBoundingClientRect();
        const ov = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        const inTopLeft = !!(tl && hb && tl.contains(hb));
        const centered = Math.abs((wr.left + wr.right) / 2 - innerWidth / 2) < 8;
        const atBottom = r.bottom <= innerHeight + 0.5 && r.bottom > innerHeight - 70 && r.top > innerHeight * 0.72;
        chk('hotbar-bottom', !!hb && !!wrap && slots.length >= 1 && !inTopLeft && centered && atBottom && !ov(wr, rj) && !ov(wr, rs) && !document.getElementById('res-chip'),
          `slots=${slots.length} center=${centered} bottom=${atBottom} joyOv=${ov(wr, rj)} sprOv=${ov(wr, rs)} wrap=${wr.left | 0},${wr.top | 0},${wr.right | 0},${wr.bottom | 0} rect=${r.left | 0},${r.top | 0},${r.right | 0},${r.bottom | 0} vp=${innerWidth}x${innerHeight}`);
      }
      // 0b-2) 20261226f: 🎒 인벤토리(가방) 버튼을 상단 #top-right에서 하단 핫바 바로 왼쪽(앞)으로 이동 —
      //        같은 flex 컨테이너의 첫 자식 · #hotbar 바로 앞 · 탭하면 가방 열림/재탭 닫힘 · 조이스틱·달리기와 겹침 없음
      {
        const hb = document.getElementById('hotbar');
        const wrap = document.getElementById('hotbar-wrap');
        const btn = document.getElementById('btn-bag');
        const tr = document.getElementById('top-right');
        const firstSlot = hb ? hb.querySelector('.hb-slot') : null;
        const rb = btn ? btn.getBoundingClientRect() : null;
        const rh = hb ? hb.getBoundingClientRect() : null;
        const rw = wrap ? wrap.getBoundingClientRect() : null;
        const rs0 = firstSlot ? firstSlot.getBoundingClientRect() : null;
        const rj = document.getElementById('joy-base').getBoundingClientRect();
        const rspr = document.getElementById('btn-sprint').getBoundingClientRect();
        const ov = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        const inWrap = !!btn && !!wrap && btn.parentElement === wrap && wrap.firstElementChild === btn && getComputedStyle(wrap).display === 'flex';
        const outOfTop = !!tr && !tr.contains(btn) && !document.querySelector('#top-right #btn-bag');
        const leftOf = !!rb && !!rh && rb.right <= rh.left + 2 && Math.abs((rb.top + rb.bottom) / 2 - (rh.top + rh.bottom) / 2) <= 4;
        const sameSize = !!rb && !!rs0 && Math.abs(rb.width - rs0.width) <= 2 && Math.abs(rb.height - rs0.height) <= 2;
        const noOverlap = !!rb && !!rh && !!rw && !ov(rb, rh) && !ov(rw, rj) && !ov(rw, rspr) && rb.left >= -0.5 && rw.right <= innerWidth + 0.5 && rw.left >= -0.5;
        const keepHeldB = player.heldItem, keepCraftB = { ...app.craft };
        closeCraft();
        if (btn) btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })); // bindTap은 pointerdown에서 열린다
        const openedOk = app.craftOpen === true && app.craftTab === 'bag' && !dom.craftPanel.classList.contains('hidden') && !dom.bagList.classList.contains('hidden')
          && !!dom.bagList.querySelector('.bag-grid') && !!dom.bagList.querySelector('.bag-equip');
        if (btn) btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
        if (btn) btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        const closed = app.craftOpen === false && dom.craftPanel.classList.contains('hidden');
        closeCraft();
        player.heldItem = keepHeldB; app.craft = keepCraftB; updateInvHUD(); syncHeldItem();
        chk('bag-btn-left-of-hotbar', inWrap && outOfTop && leftOf && sameSize && noOverlap && openedOk && closed,
          `inWrap=${inWrap} outTopRight=${outOfTop} leftOf=${leftOf} sameSize=${sameSize}(${rb ? rb.width | 0 : '-'}x${rb ? rb.height | 0 : '-'} vs ${rs0 ? rs0.width | 0 : '-'}x${rs0 ? rs0.height | 0 : '-'}) noOverlap=${noOverlap} opened=${openedOk} closed=${closed} bag=${rb ? `${rb.left | 0},${rb.top | 0},${rb.right | 0},${rb.bottom | 0}` : 'none'} hotbar=${rh ? `${rh.left | 0},${rh.top | 0},${rh.right | 0},${rh.bottom | 0}` : 'none'} wrap=${rw ? `${rw.left | 0},${rw.top | 0},${rw.width | 0}x${rw.height | 0}` : 'none'} vp=${innerWidth}x${innerHeight}`);
      }
      // 0c) 20261218b: 핫바 슬롯 탭 → 선택 강조 + 오른손에 3D 아이템 들기, 재탭 → 해제, 0개 슬롯 → 가벼운 토스트
      {
        const hb = document.getElementById('hotbar');
        const keepInv = { ...player.inv }, keepCraft = { ...app.craft }, keepHeld = player.heldItem, keepHotbar = [...player.hotbar];
        // 20261226f: 시작 핫바는 🪨 바위 1개뿐 → 여러 슬롯 들기/내려놓기 검증 동안만 3칸으로 구성
        player.inv.starter_rock = 1;
        player.inv.meat = Math.max(1, player.inv.meat || 0);
        player.inv.wood = 0;
        player.hotbar = ['starter_rock', 'meat', 'wood'];
        app.craft = { ...app.craft };
        player.heldItem = null;
        renderHotbar();
        updateInvHUD();
        const rockSlot = hb.querySelector('.hb-slot[data-item="starter_rock"]');
        const meatSlot = hb.querySelector('.hb-slot[data-item="meat"]');
        const woodSlot = hb.querySelector('.hb-slot[data-item="wood"]');
        const heldMesh = (k) => {
          const m = explorer && explorer.heldMeshes && explorer.heldMeshes[k];
          return !!(m && m.visible && m.children.length > 0);
        };
        const handAttached = !!(explorer && explorer.heldGroup && explorer.armR && explorer.armR.el && explorer.heldGroup.parent === explorer.armR.el);
        if (rockSlot) rockSlot.click();
        const eqRock = !!rockSlot && player.heldItem === 'starter_rock' && rockSlot.classList.contains('active')
          && rockSlot.getAttribute('aria-pressed') === 'true' && explorer.heldGroup.visible && explorer.heldKind === 'starter_rock'
          && heldMesh('starter_rock') && handAttached && explorer.visibleHeldItems().join() === 'starter_rock';
        if (meatSlot) meatSlot.click();
        const swapMeat = !!meatSlot && player.heldItem === 'meat' && meatSlot.classList.contains('active')
          && !rockSlot.classList.contains('active') && rockSlot.getAttribute('aria-pressed') === 'false'
          && explorer.heldKind === 'meat' && explorer.heldGroup.visible && heldMesh('meat') && !heldMesh('starter_rock')
          && explorer.visibleHeldItems().join() === 'meat';
        if (meatSlot) meatSlot.click();
        const release = !!meatSlot && player.heldItem === null && !meatSlot.classList.contains('active')
          && meatSlot.getAttribute('aria-pressed') === 'false' && !explorer.heldGroup.visible && !explorer.heldKind
          && explorer.handEmpty() && explorer.visibleHeldItems().length === 0;
        if (woodSlot) woodSlot.click();
        const emptyToast = !!woodSlot && /보유한 아이템이 없어요/.test(dom.toast.textContent)
          && player.heldItem === null && !woodSlot.classList.contains('active');
        player.inv = { ...keepInv }; app.craft = { ...keepCraft }; player.heldItem = keepHeld;
        player.hotbar = keepHotbar; renderHotbar();
        updateInvHUD();
        chk('hotbar-equip-3d', eqRock && swapMeat && release && emptyToast && handAttached,
          `rock=${eqRock} swapMeat=${swapMeat} release=${release} emptyToast=${emptyToast} attached=${handAttached} toast=${dom.toast.textContent}`);
      }
      // 0d) 20261218c: 아무것도 안 들면 완전 빈손 — 기본 창 없음, 손에 아무 소품도 보이지 않고 팔은 자연스럽게 내려옴
      {
        const ex = explorer, armR = ex.armR;
        const heldBefore = player.heldItem;
        const invBefore = { ...player.inv }, craftBefore = { ...app.craft };
        // 오른팔 팔뚝(armR.el)에는 팔·손 메시와 heldGroup 말고 다른 보이는 그룹(기본 창 등)이 없어야 한다
        const strayGroups = () => armR.el.children.filter((c) => c.isGroup && c !== ex.heldGroup && c.visible).length;
        const noLegacySpear = !('spear' in ex);
        player.heldItem = null; syncHeldItem();
        tick(1 / 60, true);
        const empty1 = player.heldItem === null && ex.heldKind === null && ex.handEmpty() && !ex.heldGroup.visible
          && ex.visibleHeldItems().length === 0 && strayGroups() === 0 && noLegacySpear;
        const lowered = Math.abs(armR.sh.rotation.x) < 0.25 && armR.el.rotation.x > -0.55 && armR.el.rotation.x < -0.15;
        // 탑승 중에도 빈손이면 손에 아무것도 없어야 함
        ex.setRiding(true);
        const emptyRiding = ex.handEmpty() && strayGroups() === 0 && ex.visibleHeldItems().length === 0;
        ex.setRiding(false);
        // 아이템을 고르면 그때만 해당 소품 하나가 보이고, 다시 내려놓으면 빈손
        player.inv.starter_rock = 1; updateInvHUD();
        const slot = dom.hotbar && dom.hotbar.querySelector('.hb-slot[data-item="starter_rock"]');
        if (slot) slot.click();
        tick(1 / 60, true);
        const oneHeld = player.heldItem === 'starter_rock' && ex.visibleHeldItems().join() === 'starter_rock' && strayGroups() === 0;
        if (slot) slot.click();
        tick(1 / 60, true);
        const emptyAgain = player.heldItem === null && ex.handEmpty() && ex.visibleHeldItems().length === 0 && strayGroups() === 0;
        const armXInfo = armR.sh.rotation.x.toFixed(2), elbowXInfo = armR.el.rotation.x.toFixed(2);
        player.inv = invBefore; app.craft = craftBefore; player.heldItem = heldBefore;
        updateInvHUD();
        chk('empty-hands-no-prop', empty1 && lowered && emptyRiding && oneHeld && emptyAgain,
          `empty=${empty1} lowered=${lowered} armX=${armXInfo} elbowX=${elbowXInfo} ridingEmpty=${emptyRiding} oneHeld=${oneHeld} emptyAgain=${emptyAgain} stray=${strayGroups()} spearProp=${!noLegacySpear} held=${ex.visibleHeldItems().join('+') || 'none'}`);
      }

      // 1) 51종 야생 스폰 확인 (20261226b: 54종 중 하이브리드 3종은 야생 스폰 제외 — 인큐베이터 부화 전용)
      const have = new Set(wilds.map((w) => w.sp.id));
      const missing = SPECIES_LIST.map((s) => s.id).filter((id) => !HYBRID_SET.has(id) && !have.has(id));
      chk('species-54-spawned', SPECIES_LIST.length >= 54 && missing.length === 0, `total=${SPECIES_LIST.length} wildSpecies=${SPECIES_LIST.length - HYBRID_IDS.length} wilds=${wilds.length} missing=${missing.join(',') || 'none'} (hybrid ${HYBRID_IDS.join('/')} = hatch only)`);
      chk('wild-count', wilds.length >= 54 && wilds.length <= 72, `wilds=${wilds.length} (54종 최소 1마리 유지 · 20261225a 신규 18종 추가 후 ${wilds.length}마리)`);
      tick(0.016, true); renderer.render(scene, camera);
      // 랜덤 스폰(20261218a)이라 희박한 고지대 스폰에서는 호출이 48 수준까지 내려감 → 40 이상이면 렌더 성공으로 본다
      chk('render-initial', renderer.info.render.calls >= 40 && renderer.info.render.triangles > 20000, `calls=${renderer.info.render.calls} tris=${renderer.info.render.triangles}`);

      // 2) 54종 각각 모델 빌드·렌더·애니메이션 확인 (플레이어 앞에서 실물 생성)
      const origYaw = player.yaw;
      let built = 0, badUpdate = [];
      for (const sp of SPECIES_LIST) {
        let rig;
        try { rig = buildDino(sp.id); } catch (err) { badUpdate.push(sp.id + ':build'); continue; }
        scene.add(rig.group);
        rig.group.position.set(player.pos.x, player.pos.y + 0.2, player.pos.z + 3);
        let ok = true;
        try { rig.update(app.time, 0.016, 0.8, { flying: !!sp.flySpeed && false, exhausted: false }); rig.update(app.time + 0.016, 0.016, 0.8, {}); rig.play('attack', 0.5); rig.update(app.time + 0.03, 0.016, 0.8, {}); } catch (err) { ok = false; badUpdate.push(sp.id + ':update'); }
        if (rig.group.children.length === 0) { ok = false; badUpdate.push(sp.id + ':empty'); }
        scene.remove(rig.group);
        if (ok) built++;
      }
      chk('species-54-models', built === SPECIES_LIST.length, `built=${built}/${SPECIES_LIST.length} bad=${badUpdate.join(',') || 'none'}`);
      tick(0.016, false);
      chk('render-after-build', renderer.info.render.calls >= 40 && renderer.info.render.triangles > 20000, `calls=${renderer.info.render.calls} tris=${renderer.info.render.triangles}`);

      // 3) 이동 (도보)
      debug.teleport(0, 26, Math.PI);
      const p0 = player.pos.clone();
      app.debugInput = { x: 0, y: 1 };
      for (let i = 0; i < 40; i++) tick(1 / 60, true);
      app.debugInput = null;
      const moved = player.pos.distanceTo(p0);
      chk('player-movement', moved > 1.5, `moved=${moved.toFixed(2)}`);

      // 3b) 달리기(Sprint) — 같은 시간에 더 멀리 이동 + 흙먼지 이펙트
      {
        debug.teleport(0, 26, Math.PI);
        app.debugInput = { x: 0, y: 1 };
        const s0 = player.pos.clone();
        for (let i = 0; i < 40; i++) tick(1 / 60, true);
        const walkDist = player.pos.distanceTo(s0);
        debug.teleport(0, 26, Math.PI);
        debug.setSprint(true);
        const s1 = player.pos.clone();
        for (let i = 0; i < 40; i++) tick(1 / 60, true);
        const sprintDist = player.pos.distanceTo(s1);
        const gaitSprint = player.gait, dustMade = fx.some((f) => f.kind === 'dust');
        debug.setSprint(false);
        app.debugInput = null;
        chk('sprint-boost', sprintDist > walkDist * 1.3 && gaitSprint > 1.1 && dustMade, `walk=${walkDist.toFixed(2)}m sprint=${sprintDist.toFixed(2)}m ratio=${(sprintDist / walkDist).toFixed(2)} gait=${gaitSprint.toFixed(2)} dust=${dustMade}`);
      }

      // 3c) 뒤로 조작 시 제자리 스핀 없이 뒤돌아 이동
      {
        debug.teleport(0, 26, Math.PI);
        app.camYaw = Math.PI; app.camFollowPause = 0;
        const b0 = player.pos.clone();
        app.debugInput = { x: 0, y: -1 };
        for (let i = 0; i < 45; i++) tick(1 / 60, true);
        app.debugInput = null;
        const backDist = player.pos.distanceTo(b0), backYawErr = Math.abs(angleDiff(player.yaw, 0));
        chk('back-turnaround', backDist > 2 && backYawErr < 0.5, `moved=${backDist.toFixed(2)}m yaw=${player.yaw.toFixed(2)} (expect ~0) camYaw=${app.camYaw.toFixed(2)}`);
      }

      // 4) 필드 채집 (다가가면 채집)
      const pk = pickups.find((p) => p.active);
      const inv0 = player.inv.plant;
      if (pk) {
        debug.teleport(pk.x, pk.z, 0);
        for (let i = 0; i < 8; i++) tick(1 / 60, true);
      }
      chk('harvest-pickup', !!pk && player.inv.plant > inv0, `plant ${inv0}→${player.inv.plant}, pickups=${pickups.filter((p) => p.active).length}`);
      const kinds = new Set(pickups.map((p) => p.kind));
      chk('harvest-kinds', kinds.has('carrot') && kinds.has('cabbage') && kinds.has('pumpkin') && kinds.has('berries') && kinds.has('avocado') && kinds.has('fern'), [...kinds].join(','));

      // 4b) 자원: 작은 돌 줍기 · 나무/바위 부수기 · 제작 · 안장
      {
        const campNear = nodes.filter((n) => n.alive && Math.hypot(n.x - app.spawn.x, n.z - app.spawn.z) < 40).length;
        chk('resource-nodes', nodes.length >= 20 && campNear >= 3 && nodes.some((n) => n.kind === 'tree') && nodes.some((n) => n.kind === 'rock'),
          `nodes=${nodes.length} campNear=${campNear} spawn=(${app.spawn.x.toFixed(0)},${app.spawn.z.toFixed(0)})`);
        const st = pickups.find((p) => p.kind === 'stone' && p.active);
        const st0 = player.inv.stone;
        if (st) { debug.teleport(st.x, st.z, 0); tick(1 / 60, true); }
        chk('stone-pickup', !!st && player.inv.stone > st0, `stone ${st0}→${player.inv.stone} (${st ? 'found' : 'none'})`);
        // 나무 부수기 — 사거리 안에서 hitNode 반복 (20261226a: 맨손으로는 캘 수 없어 도구를 들고 캔다 · 20261226f: 🪨 바위(starter_rock)가 기본 채집 도구)
        player.heldItem = 'starter_rock'; syncHeldItem();
        const tree = nodes.find((n) => n.kind === 'tree' && n.alive);
        let brokeTree = false, wood0 = player.inv.wood, hits = 0;
        if (tree) {
          debug.teleport(tree.x + 1.5, tree.z + 1.5, 0);
          for (let i = 0; i < 12 && tree.alive; i++) { tick(1 / 30, true); hitNode(tree); hits++; }
          brokeTree = !tree.alive;
        }
        chk('tree-breakable', !!tree && brokeTree && player.inv.wood > wood0, `hits=${hits} wood ${wood0}→${player.inv.wood}`);
        // 바위 부수기
        const rock = nodes.find((n) => n.kind === 'rock' && n.alive);
        let brokeRock = false, stone0 = player.inv.stone;
        if (rock) {
          debug.teleport(rock.x + 1.5, rock.z + 1.5, 0);
          for (let i = 0; i < 14 && rock.alive; i++) { tick(1 / 30, true); hitNode(rock); }
          brokeRock = !rock.alive;
        }
        chk('rock-breakable', !!rock && brokeRock && player.inv.stone > stone0, `stone ${stone0}→${player.inv.stone}`);
        // 20261226a: 맨손으로는 나무·바위를 캐지 못한다 (0 대미지 · 안내 토스트 · 연속 탭 쿨다운) — 🪨 바위를 들면 정상 채집
        {
          const hn = nodes.find((n) => n.alive && n.kind === 'tree' && n.starter) || nodes.find((n) => n.alive && n.kind === 'tree');
          const keepHeldH = player.heldItem;
          let emptyBlocked = false, toastOk = false, coolOk = false, rockWorks = false, info = 'no-node';
          if (hn) {
            debug.teleport(hn.x + 1.5, hn.z + 1.5, 0);
            tick(1 / 30, true);
            player.heldItem = null; syncHeldItem();
            app.nodeDenyT = 0;
            const hp0 = hn.hp;
            const retEmpty = hitNode(hn);
            const msg = dom.toast.textContent;
            const denyAt = app.nodeDenyT;
            emptyBlocked = retEmpty === false && hn.hp === hp0 && hn.alive === true && nodeDamage() === 0;
            toastOk = /맨손으로는 못 캐!/.test(msg) && /바위나 .*돌도끼를 들고 탭해 줘/.test(msg);
            // 연속 탭: 쿨다운 동안 토스트·쿨다운 시각이 갱신되지 않고 대미지도 0 유지
            hitNode(hn); hitNode(hn);
            coolOk = app.nodeDenyT === denyAt && hn.hp === hp0;
            // 🪨 바위(starter_rock)를 들면 같은 노드가 정상적으로 깎인다
            player.heldItem = 'starter_rock'; syncHeldItem();
            const dmgRock = nodeDamage();
            const retRock = hitNode(hn);
            rockWorks = retRock === true && dmgRock > 0 && hn.hp === Math.max(0, hp0 - dmgRock);
            info = `emptyRet=${retEmpty} hp ${hp0}→${hn.hp} denyAt=${denyAt.toFixed(2)} toast=${msg} cool=${coolOk} rockDmg=${dmgRock} retRock=${retRock}`;
            if (!hn.alive) { hn.alive = true; hn.hp = hn.maxHp; hn.respawnT = 0; hn.shakeT = 0; hn.group.visible = true; hn.group.rotation.z = 0; }
          }
          player.heldItem = keepHeldH; syncHeldItem();
          chk('empty-hand-no-harvest', !!hn && emptyBlocked && toastOk && coolOk && rockWorks, info);
        }
        // 제작 재료를 채우고 안장 제작 (20261226f: 안장은 제작대 필요 레시피 — 설치된 제작대 근처에서만)
        player.inv.wood = Math.max(player.inv.wood, 6);
        player.inv.stone = Math.max(player.inv.stone, 6);
        player.inv.plant = Math.max(player.inv.plant, 6);
        if (!benchUnlocked()) benchNearForTest();
        const w0 = player.inv.wood, s0 = player.inv.stone, saddle0 = app.craft.saddle;
        const made = craftItem('saddle');
        chk('craft-saddle', made && app.craft.saddle === saddle0 + 1 && player.inv.wood === w0 - 3 && player.inv.stone === s0 - 2 && player.inv.starter_rock === 1,
          `saddle=${app.craft.saddle} wood ${w0}→${player.inv.wood} stone ${s0}→${player.inv.stone} rock=${player.inv.starter_rock} bench=${benchState().via}`);
        const axeOk = craftItem('axe');
        const keepHeldAxe = player.heldItem; player.heldItem = null; equipItem('axe');
        const axeNodeDmg = nodeDamage();
        player.heldItem = keepHeldAxe; syncHeldItem();
        chk('craft-axe', axeOk && app.craft.axe === 1 && axeNodeDmg > 16, `axe=${app.craft.axe} nodeDmg=${axeNodeDmg}`);
        clearPlacedWorkbenches(); // 다음 충돌·이동 검사에 영향 없도록 테스트용 제작대 제거
      }

      // 4b-2) 20261225b: 장애물(나무·바위) 충돌 차단 — 중심으로 계속 이동해도 반경 안으로 못 들어가고, 채집으로 부순 뒤에는 통과
      {
        // 20261226a: 랜덤 스폰(밀집 정글 등)에서는 고른 노드 주변에 빈 접근로가 없을 수 있어, 접근 가능한 노드를 몇 개까지 시도한다
        const cands = [...nodes.filter((x) => x.alive && x.kind === 'tree' && x.starter && x.colR > 0), ...nodes.filter((x) => x.alive && x.colR > 0 && !(x.kind === 'tree' && x.starter))].slice(0, 8);
        let blockOk = false, breakOk = false, passOk = false, info = 'no-node';
        for (const n of cands) {
          const PR = walkCollR; // 플레이어 충돌 반경 0.45
          const rr = n.colR + PR;
          const D = rr + 2.4;
          // 접근 각도 선택: 시작점이 육지이고 다른 장애물이 없으며, 장애물까지의 경로가 평탄한 방향
          let ang = null;
          for (let k = 0; k < 24 && ang === null; k++) {
            const a = (k / 24) * TAU + 0.4;
            const sx = n.x + Math.cos(a) * D, sz = n.z + Math.sin(a) * D;
            if (heightAt(sx, sz) < WORLD.waterY + 0.6 || heightAt(sx, sz) > 40) continue;
            if (!isFreeSpot(sx, sz, PR)) continue;
            let clear = true;
            for (let t = 0.8; t <= 1.9 && clear; t += 0.55) {
              const tx = n.x + Math.cos(a) * (rr + t), tz = n.z + Math.sin(a) * (rr + t);
              if (heightAt(tx, tz) < WORLD.waterY + 0.6 || heightAt(tx, tz) > 40) clear = false;
              else if (Math.hypot(tx, tz) > WORLD.playRadius - 2) clear = false;
            }
            if (clear) ang = a;
          }
          if (ang !== null) {
            const sx = n.x + Math.cos(ang) * D, sz = n.z + Math.sin(ang) * D;
            const yaw = yawTo(sx, sz, n.x, n.z);
            debug.teleport(sx, sz, yaw);
            app.camYaw = yaw; app.camFollowPause = 0;
            app.debugInput = { x: 0, y: 1 };
            let minD = 1e9;
            for (let i = 0; i < 100; i++) {
              tick(1 / 60, true);
              minD = Math.min(minD, Math.hypot(player.pos.x - n.x, player.pos.z - n.z));
            }
            app.debugInput = null;
            const endD = Math.hypot(player.pos.x - n.x, player.pos.z - n.z);
            const pressed = D - endD > 1.0; // 실제로 장애물 앞까지 다가가 막혔는지
            blockOk = pressed && endD >= rr - 0.06 && minD >= rr - 0.06;
            // 채집으로 부수기 → 충돌 해제 확인
            let hits = 0;
            while (n.alive && hits < 40) { hitNode(n); hits++; }
            const freed = !n.alive && isFreeSpot(n.x, n.z, PR);
            breakOk = freed && hits < 40;
            // 부순 자리를 곧장 가로질러 반대편으로 통과
            debug.teleport(sx, sz, yaw);
            app.camYaw = yaw; app.camFollowPause = 0;
            app.debugInput = { x: 0, y: 1 };
            let crossed = false;
            for (let i = 0; i < 120; i++) {
              tick(1 / 60, true);
              const along = (player.pos.x - n.x) * Math.cos(ang) + (player.pos.z - n.z) * Math.sin(ang);
              if (along < -(rr * 0.5 + 0.4)) { crossed = true; break; } // 시작점(+ang)에서 중심을 지나 반대편(−)까지
            }
            app.debugInput = null;
            const throughD = Math.hypot(player.pos.x - n.x, player.pos.z - n.z);
            passOk = freed && crossed;
            // 노드를 재생 상태로 되돌리고 충돌이 다시 켜지는지 확인
            n.alive = true; n.hp = n.maxHp; n.respawnT = 0; n.shakeT = 0; n.group.visible = true; n.group.rotation.z = 0;
            const reBlocked = !isFreeSpot(n.x, n.z, PR);
            blockOk = blockOk && breakOk && reBlocked;
            info = `node=${n.kind} colR=${n.colR.toFixed(2)} rr=${rr.toFixed(2)} endD=${endD.toFixed(2)} minD=${minD.toFixed(2)} pressed=${pressed} hits=${hits} freed=${freed} crossed=${crossed} throughD=${throughD.toFixed(2)} reBlocked=${reBlocked} colliders=${world.colliders.length} static=${collStaticCount}`;
            break;
          } else info = 'no-clear-approach';
        }
        chk('obstacle-collision-block', blockOk && passOk, info);
      }

      // 4d) 20261225a: 아이템 50종 카탈로그 · 도구별 채집 위력 · 방어구/배낭 장비 · 아이템별 사용
      {
        const ids = Object.keys(ITEMS);
        const cats = new Set(ids.map((id) => ITEMS[id].cat));
        const armorN = ids.filter((id) => ITEMS[id].cat === 'armor').length;
        const packN = ids.filter((id) => ITEMS[id].cat === 'pack').length;
        chk('items-36-plus', ids.length >= 36 && cats.size === 6 && armorN >= 6 && packN >= 3, `items=${ids.length} cats=${[...cats].join(',')} armor=${armorN} pack=${packN}`);
        // 도구별 채집 위력: 맨손 0(못 캠) < 🪨 바위(starter_rock) < 돌도끼 < 철도끼 · 전리품 돌(stone)은 재료라 0
        player.heldItem = null; const dEmpty = nodeDamage();
        player.heldItem = 'starter_rock'; const dRock = nodeDamage();
        player.heldItem = 'stone'; const dStone = nodeDamage();
        player.heldItem = 'axe'; const dAxe = nodeDamage();
        player.heldItem = 'iron_axe'; const dIron = nodeDamage();
        player.heldItem = null; syncHeldItem();
        chk('tool-node-tier', dEmpty === 0 && dStone === 0 && dEmpty < dRock && dRock < dAxe && dAxe < dIron, `empty=${dEmpty} rock=${dRock} stone=${dStone} axe=${dAxe} iron=${dIron}`);
        // 방어구 장착 → 방어력 합산 + 실제 받는 피해 감소 + 배낭 한도 증가
        const saveEquip = { ...player.equip }, saveInv = { ...player.inv };
        player.equip = { helm: null, chest: null, boots: null, pack: null };
        const def0 = playerDefense();
        player.inv.leather_armor = 1; player.inv.iron_helm = 1; player.inv.iron_boots = 1;
        equipSlotItem('leather_armor'); equipSlotItem('iron_helm'); equipSlotItem('iron_boots');
        const def1 = playerDefense();
        player.hp = 100; wildAttack(wilds[0], 20); const dmgWithArmor = 100 - player.hp;
        player.equip = { helm: null, chest: null, boots: null, pack: null }; refreshEquipVisual();
        player.hp = 100; wildAttack(wilds[0], 20); const dmgNoArmor = 100 - player.hp;
        const cap0 = bagCap();
        player.inv.small_pack = 1; equipSlotItem('small_pack'); const cap1 = bagCap();
        player.inv.explorer_pack = 1; equipSlotItem('explorer_pack'); const cap2 = bagCap();
        player.inv.mega_pack = 1; equipSlotItem('mega_pack'); const cap3 = bagCap();
        const packVis = !!(explorer && explorer.setBackpack);
        chk('armor-pack-defense', def0 === 0 && def1 === 15 && dmgWithArmor < dmgNoArmor && packVis && cap0 === 60 && cap1 === 90 && cap2 === 120 && cap3 === 160,
          `def ${def0}→${def1} dmg ${dmgNoArmor}→${dmgWithArmor} caps ${cap0}/${cap1}/${cap2}/${cap3} packVis=${packVis}`);
        // 아이템별 사용: 음식→동료 회복 / 돌→공룡 타격 안 함 / 바위→타격 가능(20261227b) / 빈손→패널 / 안장→즉시 장착
        player.inv = saveInv; player.equip = saveEquip; refreshEquipVisual();
        player.inv = { ...START_INV }; player.inv.meat = 2; player.inv.stone = 2;
        const comp = debug.addCompanion('raptor');
        comp.mode = 'stay'; comp.hp = Math.max(1, comp.maxHp - 30);
        const hpC0 = comp.hp; cooldowns.feed = 0;
        const feedRes = feedEntity(comp, 'meat', 'meat');
        const tamedFed = feedRes === true && comp.hp > hpC0 && player.inv.meat === 1;
        const w0 = wilds.find((w) => !w.exhausted && w.stage !== 'baby');
        let stoneDmg = 0, rockDmg = 0;
        if (w0) {
          // 사거리 안으로 붙여 실제 탭 경로(handleHeldOnDino→heldMelee)로 검사한다
          const pwx = w0.pos.x + 2.4, pwz = w0.pos.z + 2.4;
          debug.teleport(pwx, pwz, yawTo(pwx, pwz, w0.pos.x, w0.pos.z)); tick(1 / 60, true);
          w0.pos.x = player.pos.x + Math.sin(player.yaw) * 2.5; w0.pos.z = player.pos.z + Math.cos(player.yaw) * 2.5; w0.pos.y = heightAt(w0.pos.x, w0.pos.z); w0.hp = w0.maxHp; w0.exhausted = false; w0.stun = 0; syncEntity(w0);
          const h0 = w0.hp; handleHeldOnDino(w0, 'stone'); stoneDmg = h0 - w0.hp; // 돌(재료)은 공룡 타격 불가
          const h1 = w0.hp; handleHeldOnDino(w0, 'starter_rock'); rockDmg = h1 - w0.hp; // 20261227b: 🪨 바위도 야생 공룡 타격·약화 가능
        }
        player.heldItem = null; syncHeldItem();
        closeInteract(); onTapTarget({ kind: 'dino', e: comp }); const emptyPanel = !dom.interact.classList.contains('hidden');
        app.craft.saddle = 1; comp.saddled = false;
        handleHeldOnDino(comp, 'saddle');
        const saddleTap = comp.saddled === true && app.craft.saddle === 0 && !!comp.rig.saddle && comp.rig.saddle.visible === true;
        closeInteract(); debug.removeCompanion(comp);
        player.heldItem = null; syncHeldItem();
        chk('item-use-specific', tamedFed && stoneDmg === 0 && rockDmg > 0 && emptyPanel && saddleTap, `feedTamed=${tamedFed} stoneDmg=${stoneDmg} rockDmg=${rockDmg} emptyPanel=${emptyPanel} saddleTap=${saddleTap}`);
        // 가방 ↔ 핫바 (20261226f: 가 넓은 그리드에서 칸 선택 → 선택 아이템 바의 '핫바로 이동' / '핫바에서 빼기')
        {
          const hbKeep = [...player.hotbar], invKeep2 = { ...player.inv };
          player.hotbar = ['starter_rock', 'meat', 'fish', 'plant', 'wood', 'stone', 'saddle'];
          player.inv.meat = 3; player.inv.hide = 2; player.heldItem = null;
          renderHotbar();
          openCraft('bag');
          const hideCell = dom.bagList.querySelector('.bag-cell[data-bagsel="hide"]');
          if (hideCell) hideCell.click();
          const hideRow = dom.bagList.querySelector('.bag-selbar button[data-tohot="hide"]');
          if (hideRow) hideRow.click();
          const tookOut = player.hotbar.includes('hide') && player.heldItem === 'hide';
          const slotOfHide = player.hotbar.indexOf('hide');
          const hidePut = dom.bagList.querySelector(`.bag-selbar button[data-putbag="${slotOfHide}"]`);
          if (hidePut) hidePut.click();
          const putBack = !player.hotbar.includes('hide') && player.heldItem !== 'hide' && player.inv.hide === 2;
          closeCraft();
          player.hotbar = hbKeep; player.inv = invKeep2; renderHotbar(); player.heldItem = null; syncHeldItem();
          chk('bag-hotbar-move', tookOut && putBack, `tookOut=${tookOut} putBack=${putBack}`);
        }
      }

      // 4f) 20261226f: 🪨 바위(starter_rock) ↔ 돌(stone) 완전 분리 —
      //   · 새 게임: starter_rock 1 / stone 0, 핫바 ['starter_rock'] 단독
      //   · 🪨 바위 하나만 들고 나무·바위 캐기 → wood / stone(전리품 돌) 획득, starter_rock은 1개 고정
      //   · 맨손 → 채집 차단(0) / 돌(stone) 들고 캐기 → 차단(재료 전용 토스트)
      //   · 🔨 제작대·🪓 돌도끼 제작 시 stone 소비 + starter_rock 보존 · addInv/가방 넣기로도 starter_rock 불가
      //   · 구 세이브(starter_rock 없음/2개) 로드 → 1개로 정규화, 나머지 인벤토리·핫바 보존
      {
        debug.newWorld(); tick(1 / 60, true);
        closeCraft(); clearPlacedWorkbenches();
        const freshRock = player.inv.starter_rock, freshStone = (player.inv.stone || 0);
        const freshHotbar = JSON.stringify(player.hotbar) === JSON.stringify(['starter_rock']);
        const freshDom = dom.hotbar.querySelectorAll('.hb-slot').length === 1 && !!dom.hotbar.querySelector('.hb-slot[data-item="starter_rock"]')
          && dom.hotbar.querySelector('.hb-slot[data-item="starter_rock"] .hb-num').textContent === '1';
        player.heldItem = 'starter_rock'; syncHeldItem();
        const rockDmg = nodeDamage();
        const rock3d = !!(explorer.heldMeshes.starter_rock && explorer.heldMeshes.starter_rock.children.length >= 4 && explorer.heldMeshes.starter_rock !== explorer.heldMeshes.stone)
          && explorer.heldKind === 'starter_rock' && explorer.visibleHeldItems().join() === 'starter_rock';
        // 🪨 바위 1개만 들고 나무·바위 부수기 → wood / stone(돌) 획득, starter_rock은 여전히 1개
        const sTree = nodes.find((n) => n.alive && n.kind === 'tree') || nodes.find((n) => n.kind === 'tree');
        const sRock = nodes.find((n) => n.alive && n.kind === 'rock') || nodes.find((n) => n.kind === 'rock');
        let treeStone = 0, rockStone = 0, treeWood = 0, treeHits = 0, rockHits = 0;
        if (sTree) {
          sTree.alive = true; sTree.hp = sTree.maxHp; sTree.group.visible = true; sTree.respawnT = 0;
          debug.teleport(sTree.x + 1.5, sTree.z + 1.5, 0); tick(1 / 30, true);
          player.heldItem = 'starter_rock'; syncHeldItem();
          const wood0 = player.inv.wood || 0, st0 = player.inv.stone || 0;
          for (let i = 0; i < 40 && sTree.alive; i++) { hitNode(sTree); treeHits++; }
          treeWood = (player.inv.wood || 0) - wood0; treeStone = (player.inv.stone || 0) - st0;
        }
        if (sRock) {
          sRock.alive = true; sRock.hp = sRock.maxHp; sRock.group.visible = true; sRock.respawnT = 0;
          debug.teleport(sRock.x + 1.5, sRock.z + 1.5, 0); tick(1 / 30, true);
          player.heldItem = 'starter_rock'; syncHeldItem();
          const st1 = player.inv.stone || 0;
          for (let i = 0; i < 40 && sRock.alive; i++) { hitNode(sRock); rockHits++; }
          rockStone = (player.inv.stone || 0) - st1;
        }
        const rockFixedAfterChop = player.inv.starter_rock === 1;
        // 맨손 → 차단(0 대미지) / 돌(stone) 들고 캐기 → 차단 + 재료 전용 토스트
        const hpTreeNode = nodes.find((n) => n.alive && n.kind === 'tree');
        let bareBlocked = false, stoneBlocked = false, stoneToast = '', bareToast = '';
        if (hpTreeNode) {
          debug.teleport(hpTreeNode.x + 1.5, hpTreeNode.z + 1.5, 0); tick(1 / 30, true);
          player.heldItem = null; syncHeldItem(); app.nodeDenyT = 0;
          const h0 = hpTreeNode.hp;
          bareBlocked = hitNode(hpTreeNode) === false && hpTreeNode.hp === h0 && nodeDamage() === 0;
          bareToast = dom.toast.textContent;
          player.heldItem = 'stone'; syncHeldItem(); app.nodeDenyT = 0;
          const h1 = hpTreeNode.hp;
          stoneBlocked = hitNode(hpTreeNode) === false && hpTreeNode.hp === h1 && nodeDamage() === 0;
          stoneToast = dom.toast.textContent;
        }
        const stoneToastOk = /돌은 제작 재료야!/.test(stoneToast) && /바위나 .*도끼를 들고 캐 줘/.test(stoneToast);
        // 제작 재료로 돌(stone) 소비 — 🔨 제작대(목재3+돌2) · 🪓 돌도끼(목재2+돌3) 제작 후에도 starter_rock은 1개 그대로
        player.inv.wood = 6; player.inv.stone = 6;
        const rockBeforeCraft = player.inv.starter_rock;
        closeCraft(); clearPlacedWorkbenches();
        const wbMade = craftItem('workbench');
        const woodAfterWb = player.inv.wood, stoneAfterWb = player.inv.stone;
        const axeMade = craftItem('axe');
        const craftOk = wbMade === true && woodAfterWb === 3 && stoneAfterWb === 4 && axeMade === true && player.inv.wood === 1 && player.inv.stone === 1
          && player.inv.starter_rock === rockBeforeCraft && rockBeforeCraft === 1;
        // 어떤 경로로도 starter_rock은 더 얻을 수 없다 (addInv 차단 · 수량 불변 · 핫바에서 빼기 차단)
        const addBlocked = addInv('starter_rock', 1) === false && addInv('starter_rock', 5) === false && player.inv.starter_rock === 1;
        const hbKeepF = [...player.hotbar], invKeepF = { ...player.inv };
        player.hotbar = ['starter_rock', 'wood', 'stone']; renderHotbar();
        const putBagBlocked = putHotbarInBag(0) === false && player.hotbar.includes('starter_rock') && player.inv.starter_rock === 1 && /가방에 넣을 수 없/.test(dom.toast.textContent);
        player.hotbar = hbKeepF; player.inv = invKeepF; renderHotbar();
        // 구 세이브 호환: starter_rock 없음 / 2개로 저장 → 로드 시 1개로 정규화, 다른 인벤토리·핫바는 보존
        const savedF = saveWorld('selftest-rock');
        const rawLegacy = readSave() || serializeWorld();
        const legacyA = JSON.parse(JSON.stringify(rawLegacy));
        delete legacyA.player.inv.starter_rock;
        legacyA.player.inv.wood = 7; legacyA.player.inv.stone = 5; legacyA.player.hotbar = ['stone', 'wood'];
        player.inv = { ...START_INV }; player.hotbar = ['starter_rock']; renderHotbar();
        const loadA = loadWorld(legacyA); tick(1 / 60, true);
        const legacyAOk = loadA === true && player.inv.starter_rock === 1 && player.inv.wood === 7 && player.inv.stone === 5
          && Array.isArray(player.hotbar) && player.hotbar[0] === 'starter_rock' && player.hotbar.includes('stone') && player.hotbar.includes('wood');
        const legacyB = JSON.parse(JSON.stringify(rawLegacy));
        legacyB.player.inv.starter_rock = 2; legacyB.player.inv.stone = 4; legacyB.player.hotbar = ['starter_rock', 'stone'];
        const loadB = loadWorld(legacyB); tick(1 / 60, true);
        const legacyBOk = loadB === true && player.inv.starter_rock === 1 && player.inv.stone === 4
          && JSON.stringify(player.hotbar) === JSON.stringify(['starter_rock', 'stone']);
        player.heldItem = 'starter_rock'; syncHeldItem();
        const holdNow = explorer.heldKind === 'starter_rock' && explorer.visibleHeldItems().join() === 'starter_rock';
        chk('starter-rock-vs-stone', freshRock === 1 && freshStone === 0 && freshHotbar && freshDom && rockDmg > 0 && rock3d
          && treeHits > 0 && treeWood > 0 && rockHits > 0 && rockStone > 0 && rockFixedAfterChop
          && bareBlocked && /맨손으로는 못 캐!/.test(bareToast) && stoneBlocked && stoneToastOk && craftOk && addBlocked && putBagBlocked
          && savedF && legacyAOk && legacyBOk && holdNow,
          `fresh(rock=${freshRock}, stone=${freshStone}, hotbar=${freshHotbar}, dom=${freshDom}) rockDmg=${rockDmg} held3d=${rock3d} tree(wood+${treeWood}, stone+${treeStone}, hits=${treeHits}) rock(stone+${rockStone}, hits=${rockHits}) fixed=${rockFixedAfterChop} bare=${bareBlocked}(${bareToast}) stone=${stoneBlocked}(${stoneToast}) craft=${craftOk}(wood ${woodAfterWb}, stone ${stoneAfterWb}→${player.inv.stone}) addBlock=${addBlocked} putBag=${putBagBlocked} legacyA=${legacyAOk} legacyB=${legacyBOk} hold=${holdNow}`);
      }

      // 4g) 20261226f: 🎒 가방·장비 탭 — 마인크래프트풍 5열 칸 그리드 + 오른쪽 세로 장비 5칸(투구·갑옷·바지·부츠·배낭)
      //   그리드 슬롯 수(5열 × 용량 행수, 최소 22칸) · 빈 칸 표시 · 칸 탭 선택 강조 + 선택 아이템 바 · 핫바로 이동/빼기 · 사용 ·
      //   장비 칸 탭 장착/해제 · 바지 칸 준비 중 안내 · 배낭 확장 시 행 자동 증가 · 좌우 영역이 겹치지 않고 패널 안에 들어옴
      {
        debug.newWorld(); tick(1 / 60, true);
        closeCraft(); clearPlacedWorkbenches();
        const invKeepG = { ...player.inv }, equipKeepG = { ...player.equip }, hbKeepG = [...player.hotbar], heldKeepG = player.heldItem, hpKeepG = player.hp;
        player.inv.leather_armor = 2; player.inv.iron_helm = 1; player.inv.small_pack = 1; player.inv.tonic = 1; player.hp = 50;
        renderHotbar();
        openCraft('bag');
        tick(1 / 60, true);
        const grid = dom.bagList.querySelector('.bag-grid');
        const cells = grid ? [...grid.querySelectorAll('.bag-cell')] : [];
        const ownedN = Object.keys(player.inv).filter((id) => ITEMS[id] && invCount(id) > 0 && !(ITEMS[id].slot && player.equip[ITEMS[id].slot] === id) && !(ITEMS[id].pack && player.equip.pack === id)).length;
        const baseCap = bagCap();
        const expectSlots = Math.max(30, Math.ceil(baseCap / 5) * 5);
        const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0;
        const emptyCells = cells.filter((c) => c.classList.contains('empty')).length;
        const gridOk = !!grid && cells.length === expectSlots && cells.length >= 22 && cols === 5 && cells.length % 5 === 0
          && cells.length - emptyCells === ownedN && ownedN >= 4 && emptyCells >= 1;
        const eqCol = dom.bagList.querySelector('.bag-equip');
        const eqBtns = eqCol ? [...eqCol.querySelectorAll('.bag-eq-slot')] : [];
        const eqSlots = eqBtns.map((b) => b.dataset.eqslot);
        const silhouettes = eqBtns.filter((b) => b.querySelector('svg')).length;
        const eqOk = !!eqCol && JSON.stringify(eqSlots) === JSON.stringify(['helm', 'chest', 'legs', 'boots', 'pack']) && silhouettes === 5;
        const gr = grid ? grid.getBoundingClientRect() : null, er = eqCol ? eqCol.getBoundingClientRect() : null, br = dom.bagList.getBoundingClientRect();
        const cell0 = cells[0] ? cells[0].getBoundingClientRect() : null;
        const layoutOk = !!gr && !!er && gr.right <= er.left + 1 && er.right <= br.right + 1 && gr.left >= br.left - 1 && gr.width > 0
          && !!cell0 && Math.abs(cell0.width - cell0.height) <= 2 && cell0.width >= 24;
        const rockCell = grid ? grid.querySelector('.bag-cell[data-bagsel="starter_rock"]') : null;
        const rockCellOk = !!rockCell && rockCell.querySelector('.bc-ico').textContent === '🪨' && rockCell.querySelector('.bc-num').textContent === '1'
          && rockCell.classList.contains('tool') && !!rockCell.querySelector('.bc-hot') && rockCell.querySelector('.bc-hot').textContent === '1';
        // 칸 탭 → 선택 강조 + 선택 아이템 바(이름·설명·원터치 버튼)
        const armorCell = grid ? grid.querySelector('.bag-cell[data-bagsel="leather_armor"]') : null;
        if (armorCell) armorCell.click();
        const selBar = dom.bagList.querySelector('.bag-selbar');
        const selOk = !!armorCell && !!selBar && selBar.classList.contains('on') && selBar.dataset.selid === 'leather_armor'
          && /가죽 갑옷/.test(selBar.textContent) && /방어력 \+4/.test(selBar.textContent) && !!selBar.querySelector('button[data-equip="leather_armor"]')
          && !!dom.bagList.querySelector('.bag-cell.sel[data-bagsel="leather_armor"]');
        // 장착 버튼 → 오른쪽 장비 열 갑옷 칸에 아이콘 + 그리드에서 빠짐 + 방어력 반영
        const equipBtn = selBar ? selBar.querySelector('button[data-equip="leather_armor"]') : null;
        if (equipBtn) equipBtn.click();
        const chestBtn = dom.bagList.querySelector('.bag-eq-slot[data-eqslot="chest"]');
        const equipOk = player.equip.chest === 'leather_armor' && playerDefense() === 4 && !!chestBtn && chestBtn.classList.contains('on')
          && chestBtn.textContent.includes('🦺') && !dom.bagList.querySelector('.bag-cell[data-bagsel="leather_armor"]');
        // 장비 칸으로 장착/해제: 가방에서 iron_helm 선택 → 투구 칸 탭 → 장착, 투구 칸 재탭 → 해제(가방 복귀)
        const helmCell = dom.bagList.querySelector('.bag-cell[data-bagsel="iron_helm"]');
        if (helmCell) helmCell.click();
        const helmSlotBtn = dom.bagList.querySelector('.bag-eq-slot[data-eqslot="helm"]');
        if (helmSlotBtn) helmSlotBtn.click();
        const helmOn = player.equip.helm === 'iron_helm' && dom.bagList.querySelector('.bag-eq-slot[data-eqslot="helm"]').classList.contains('on');
        const helmSlotBtn2 = dom.bagList.querySelector('.bag-eq-slot[data-eqslot="helm"]');
        if (helmSlotBtn2) helmSlotBtn2.click();
        const helmOff = player.equip.helm === null && !!dom.bagList.querySelector('.bag-cell[data-bagsel="iron_helm"]') && player.inv.iron_helm === 1;
        // 바지 칸 탭 → 미지원 안내 토스트만, 오류 없음
        const legsBtn = dom.bagList.querySelector('.bag-eq-slot[data-eqslot="legs"]');
        if (legsBtn) legsBtn.click();
        const legsOk = /바지/.test(dom.toast.textContent) && player.equip.legs === undefined;
        // '핫바로 이동' / '핫바에서 빼기' 원터치 버튼
        const tonicCell = dom.bagList.querySelector('.bag-cell[data-bagsel="tonic"]');
        if (tonicCell) tonicCell.click();
        const toHotBtn = dom.bagList.querySelector('.bag-selbar button[data-tohot="tonic"]');
        if (toHotBtn) toHotBtn.click();
        const tonicOnHot = player.hotbar.includes('tonic') && !!dom.bagList.querySelector('.bag-cell[data-bagsel="tonic"] .bc-hot');
        const putBtn = dom.bagList.querySelector('.bag-selbar button[data-putbag]');
        if (putBtn) putBtn.click();
        const tonicOffHot = !player.hotbar.includes('tonic') && !!dom.bagList.querySelector('.bag-selbar button[data-tohot="tonic"]');
        // '사용' 원터치 버튼 → 회복약 사용으로 체력 회복 + 수량 0 (tonic은 방금 '핫바에서 빼기' 후에도 선택 상태가 유지된다)
        const hpBeforeUse = player.hp;
        const useBtn = dom.bagList.querySelector('.bag-selbar button[data-use="tonic"]');
        if (useBtn) useBtn.click();
        const useOk = player.hp > hpBeforeUse && player.inv.tonic === 0;
        // 배낭 확장(+60 → 한도 120) 시 그리드 행 자동 증가(120칸) — 20261227b: 기본 60 / 탐험가 배낭 +60
        player.equip.pack = 'explorer_pack'; app.bagSel = null; renderBag();
        const bigCells = dom.bagList.querySelectorAll('.bag-cell').length;
        const capExpOk = bagCap() === 120 && bigCells === 120 && bigCells % 5 === 0 && bigCells > cells.length;
        closeCraft();
        player.inv = invKeepG; player.equip = equipKeepG; player.hotbar = hbKeepG; player.heldItem = heldKeepG; player.hp = hpKeepG;
        refreshEquipVisual(); renderHotbar(); updateInvHUD(); app.bagSel = null;
        chk('bag-grid-equip-ui', gridOk && eqOk && layoutOk && rockCellOk && selOk && equipOk && helmOn && helmOff && legsOk && tonicOnHot && tonicOffHot && useOk && capExpOk,
          `cells=${cells.length}/${expectSlots} cols=${cols} owned=${ownedN} empty=${emptyCells} eq=${eqSlots.join(',')} svg=${silhouettes} layout=${layoutOk} rock=${rockCellOk} sel=${selOk} equip=${equipOk} helm=${helmOn}/${helmOff} legs=${legsOk} hot=${tonicOnHot}/${tonicOffHot} use=${useOk} capExp=${capExpOk}(${bigCells}칸@cap${bagCap()}) vp=${innerWidth}x${innerHeight}`);
      }

      // 4c) 반수생 공룡(스피노·바리오닉스) 수영 — 물에 들어가면 수면에 떠서 이동
      {
        const spino = wilds.find((w) => w.sp.id === 'spino');
        let swimOk = false, swimInfo = '';
        if (spino) {
          spino.pos.set(WORLD.ocean.x + 30, WORLD.waterY - 0.5, WORLD.ocean.z + 30);
          // 야생 AI는 170m 안에서만 갱신된다 — 플레이어를 바다 옆으로 옮겨 관찰
          player.pos.set(spino.pos.x + 42, WORLD.waterY - 0.4, spino.pos.z + 42);
          spino.home.x = spino.pos.x; spino.home.z = spino.pos.z;
          spino.state = 'wander'; spino.stateT = 3; spino.stun = 0; spino.exhausted = false; spino.retaliateT = 0; spino.fleeT = 0;
          spino.wanderTarget.x = spino.pos.x + 10; spino.wanderTarget.z = spino.pos.z + 10;
          const p0 = spino.pos.clone();
          for (let i = 0; i < 120; i++) tick(1 / 30, true);
          const moved = Math.hypot(spino.pos.x - p0.x, spino.pos.z - p0.z);
          swimOk = spino.swimming === true && Math.abs(spino.pos.y - swimY()) < 0.8 && moved > 0.3;
          swimInfo = `swim=${spino.swimming} y=${spino.pos.y.toFixed(2)} waterY=${WORLD.waterY} moved=${moved.toFixed(2)}`;
        }
        chk('amphibious-swim-wild', swimOk, swimInfo);
        let rideSwim = false, rideInfo = '';
        const se = debug.addCompanion('spino');
        app.craft.saddle = Math.max(app.craft.saddle, 1);
        se.mode = 'stay';
        if (mountEntity(se)) {
          se.pos.set(WORLD.ocean.x + 20, WORLD.waterY - 0.5, WORLD.ocean.z + 20);
          tick(1 / 60, true);
          app.debugInput = { x: 0, y: 1 };
          const r0 = se.pos.clone();
          for (let i = 0; i < 90; i++) tick(1 / 30, true);
          app.debugInput = null;
          const moved2 = Math.hypot(se.pos.x - r0.x, se.pos.z - r0.z);
          rideSwim = se.swimming === true && Math.abs(se.pos.y - swimY()) < 0.8 && moved2 > 0.3;
          rideInfo = `swim=${se.swimming} y=${se.pos.y.toFixed(2)} moved=${moved2.toFixed(2)}`;
          dismount(true);
          debug.removeCompanion(se);
        }
        chk('amphibious-swim-ride', rideSwim, rideInfo);
      }

      // 5) 약화 필수 규칙: 먼저 공격으로 HP 80% 이하로 낮춘 뒤 먹이 투척으로 길들이기
      // 20261225a: 시작 인벤토리 먹이는 0개 — 길들이기 검증용 먹이를 채워 둔다
      player.inv.meat = Math.max(player.inv.meat || 0, 12); player.inv.fish = Math.max(player.inv.fish || 0, 8); player.inv.plant = Math.max(player.inv.plant || 0, 12);
      const raptor = wilds.find((w) => w.sp.id === 'raptor' && !w.exhausted);
      let tameAfterFood = 0, blockHealthy = false, healthyToast = '', hpRatioAfterHit = 1;
      if (raptor) {
        const rtx = raptor.pos.x + 3, rtz = raptor.pos.z + 3;
        debug.teleport(rtx, rtz, yawTo(rtx, rtz, raptor.pos.x, raptor.pos.z));
        tick(1 / 60, true);
        app.debugInput = null;
        focus = raptor;
        const invMeatBlock = player.inv.meat;
        cooldowns.food = 0;
        throwFood('meat'); // 약화 전: 먹이 미소모 + 안내 토스트
        blockHealthy = player.inv.meat === invMeatBlock && /약화/.test(dom.toast.textContent) && raptor.tame === 0;
        healthyToast = dom.toast.textContent;
        // 먼저 공격으로 HP를 80% 이하로 약화
        for (let i = 0; i < 8 && raptor.hp > raptor.maxHp * TAME_HP_RATIO; i++) {
          const tx = raptor.pos.x + 3, tz = raptor.pos.z + 3;
          debug.teleport(tx, tz, yawTo(tx, tz, raptor.pos.x, raptor.pos.z));
          tick(1 / 60, true);
          cooldowns.attack = 0;
          pressAttack();
          tick(1 / 30, true);
        }
        hpRatioAfterHit = raptor.hp / raptor.maxHp;
        // 약화 후 먹이 투척 → 먹고 길들이기 상승
        focus = raptor;
        const invMeat0 = player.inv.meat;
        cooldowns.food = 0;
        throwFood('meat');
        if (player.inv.meat === invMeat0) { cooldowns.food = 0; throwFood('meat'); }
        for (let i = 0; i < 300 && tameAfterFood === 0; i++) { tick(1 / 30, true); tameAfterFood = raptor.tame; }
        tameAfterFood = raptor.tame;
      }
      chk('weaken-required-block', blockHealthy, `blocked=${blockHealthy} toast=${healthyToast}`);
      chk('weaken-hp-ratio', hpRatioAfterHit <= TAME_HP_RATIO + 1e-6, `hpRatio=${(hpRatioAfterHit * 100).toFixed(0)}% after attack`);
      chk('throw-food-tame', tameAfterFood > 0, `raptor.tame=${tameAfterFood.toFixed(1)} inv=${JSON.stringify(player.inv)}`);

      // 5b) 기본 지급 먹이·맞는 먹이/틀린 먹이 안내·상호작용 패널
      // 20261225a: 새 게임 시작 시 먹이류 0개 · 20261226f: 시작 기본 도구는 🪨 바위 1개, 돌(stone)은 0개
      chk('start-inventory', START_INV.meat === 0 && START_INV.fish === 0 && START_INV.plant === 0 && START_INV.wood === 0 && (START_INV.stone || 0) === 0 && START_INV.starter_rock === 1, `START_INV=${JSON.stringify(START_INV)}`);
      const diets = new Set(SPECIES_LIST.map((s) => s.diet));
      chk('diet-3-types', diets.has('meat') && diets.has('fish') && diets.has('plant'), [...diets].join(','));
      const trike = wilds.find((w) => w.sp.id === 'trike' && !w.exhausted);
      let wrongBlocked = false, rightFed = false, panelOpen = false, healthyBlocked = false, panelTameable = false;
      if (trike) {
        const tx0 = trike.pos.x + 3, tz0 = trike.pos.z + 3;
        debug.teleport(tx0, tz0, yawTo(tx0, tz0, trike.pos.x, trike.pos.z));
        tick(1 / 60, true);
        const tame0 = trike.tame, invPBefore = player.inv.plant;
        cooldowns.feed = 0;
        const r0 = feedEntity(trike, trike.sp.diet); // 약화 전 맞는 먹이도 차단·미소모
        healthyBlocked = r0 === false && trike.tame === tame0 && player.inv.plant === invPBefore && /약화/.test(dom.toast.textContent);
        // 공격으로 HP 80% 이하로 약화
        for (let i = 0; i < 12 && trike.hp > trike.maxHp * TAME_HP_RATIO; i++) {
          const tx = trike.pos.x + 3, tz = trike.pos.z + 3;
          debug.teleport(tx, tz, yawTo(tx, tz, trike.pos.x, trike.pos.z));
          tick(1 / 60, true);
          cooldowns.attack = 0;
          pressAttack();
          tick(1 / 30, true);
        }
        openInteract({ kind: 'dino', e: trike });
        panelTameable = /길들이기 가능/.test(dom.ipState.textContent) && /길들이기 가능/.test(dom.ipHint.textContent);
        const invMeat0 = player.inv.meat;
        cooldowns.feed = 0;
        const r1 = feedEntity(trike, 'meat');
        wrongBlocked = r1 === false && trike.tame === tame0 && player.inv.meat === invMeat0;
        cooldowns.feed = 0;
        const tameBefore = trike.tame, invP0 = player.inv.plant;
        const r2 = feedEntity(trike, trike.sp.diet);
        rightFed = r2 === true && trike.tame > tameBefore && player.inv.plant === invP0 - 1;
        panelOpen = !dom.interact.classList.contains('hidden') && dom.ipName.textContent === trike.sp.name && dom.ipFoods.querySelectorAll('button[data-food]').length === 3;
        closeInteract();
      }
      chk('weaken-healthy-blocked', healthyBlocked, 'healthy dino: right food blocked & not consumed');
      chk('weaken-panel-tameable', panelTameable, 'interact panel shows 길들이기 가능!');
      chk('diet-food-mismatch-blocked', wrongBlocked, 'wrong food must not tame or consume');
      chk('diet-food-match-tames', rightFed, 'right food tames & consumes 1');
      chk('interact-panel', panelOpen, 'panel with name/food chips');

      // 6) 교감 & 길들이기 성공
      let tamed1 = null, selftestBondInfo = '';
      if (raptor && !raptor.tamed) {
        debug.teleport(raptor.pos.x + 2, raptor.pos.z + 2, 0);
        raptor.tame = 92; raptor.stun = 0; raptor.state = 'idle'; raptor.retaliateT = 0; raptor.fleeT = 0;
        cooldowns.bond = 0;
        const dPre = Math.hypot(raptor.pos.x - player.pos.x, raptor.pos.z - player.pos.z);
        pressBond();
        const tamePost = raptor.tame;
        for (let i = 0; i < 5; i++) tick(1 / 30, true);
        tamed1 = party.find((c) => c.sp.id === 'raptor');
        selftestBondInfo = `d=${dPre.toFixed(1)} tameAfterPress=${tamePost.toFixed(1)} tamed=${raptor.tamed} toast=${dom.toast.textContent}`;
      }
      chk('bond-and-tame', !!tamed1 && party.length >= 1, `party=${party.length} ${selftestBondInfo}`);

      // 7) 탑승 & 이동 — 안장이 있어야 탑승된다
      let rideMoved = 0;
      if (tamed1) {
        const keepSaddle = app.craft.saddle;
        tamed1.saddled = false; app.craft.saddle = 0;
        const denied = mountEntity(tamed1) === false && !player.riding;
        const deniedMsg = dom.toast.textContent;
        app.craft.saddle = Math.max(1, keepSaddle);
        chk('mount-needs-saddle', denied && /안장/.test(deniedMsg), `denied=${denied} toast=${deniedMsg}`);
        mountEntity(tamed1);
        const r0 = tamed1.pos.clone();
        app.debugInput = { x: 0, y: 1 };
        for (let i = 0; i < 60; i++) tick(1 / 60, true);
        app.debugInput = null;
        rideMoved = tamed1.pos.distanceTo(r0);
        chk('mount-and-ride', player.riding === tamed1 && rideMoved > 1.0 && tamed1.saddled, `moved=${rideMoved.toFixed(2)} saddled=${tamed1.saddled}`);
        dismount();
      } else chk('mount-and-ride', false, 'no tamed raptor');

      // 7b) 길들인 공룡 먹이 주기 → 레벨업 성장
      let lvOk = false, lvInfo = '';
      if (tamed1) {
        debug.teleport(tamed1.pos.x + 3, tamed1.pos.z + 3, 0);
        tick(1 / 60, true);
        const lv0 = tamed1.level, hp0 = tamed1.maxHp;
        for (let i = 0; i < 6 && tamed1.level === lv0; i++) {
          cooldowns.feed = 0;
          feedEntity(tamed1, tamed1.sp.diet);
          tick(1 / 30, true);
        }
        lvOk = tamed1.level > lv0 && tamed1.maxHp > hp0 && eDmg(tamed1) > tamed1.sp.dmg && eSpd(tamed1, 10) > 10;
        lvInfo = `lv ${lv0}→${tamed1.level} maxHp ${hp0}→${tamed1.maxHp} dmg ${tamed1.sp.dmg}→${eDmg(tamed1).toFixed(1)} spd×${(eSpd(tamed1, 10) / 10).toFixed(2)}`;
        openInteract({ kind: 'dino', e: tamed1 });
        lvOk = lvOk && dom.ipLevel.textContent === 'Lv.' + tamed1.level && dom.ipXpRow && !dom.ipXpRow.classList.contains('hidden');
        closeInteract();
      }
      chk('tamed-feed-levelup', lvOk, lvInfo);

      // 7c) 보트: 정박·탑승·항해·바다 생물 먹이·하선
      let boatOk = false, boatInfo = '';
      try {
        const onWater = !!boat && isDeepWater(boat.pos.x, boat.pos.z);
        let shore = null;
        for (let r = 1; r <= 70 && !shore; r += 1) for (let k = 0; k < 20; k++) { const a = (k / 20) * TAU; const x = boat.pos.x + Math.cos(a) * r, z = boat.pos.z + Math.sin(a) * r; if (heightAt(x, z) > WORLD.waterY + 0.4 && Math.hypot(x, z) < WORLD.playRadius) { shore = { x, z }; break; } }
        debug.teleport(shore.x, shore.z, 0);
        tick(1 / 60, true);
        const bDock = boat.pos.clone();
        const boarded = boardBoat();
        const b0 = boat.pos.clone();
        app.debugInput = { x: 0, y: 1 };
        for (let i = 0; i < 60; i++) tick(1 / 60, true);
        app.debugInput = null;
        const sailed = boat.pos.distanceTo(b0);
        const leftNear = leaveBoat();
        if (leftNear) callBoat(); // 물가에서 ⛵로 배를 다시 불러 가까이 정박
        const reBoarded = leftNear ? (player.boat ? true : boardBoat()) : false;
        const fishW = wilds.find((w) => w.sp.id === 'mosa' && !w.exhausted) || wilds.find((w) => w.water && !w.exhausted);
        let fishOk = false, wrongFish = false, fishInfo = '';
        if (fishW) {
          // 해양 생물도 먼저 약화(HP 80% 이하)된 상태에서만 먹이로 길들이기가 오른다
          damageWild(fishW, Math.ceil(fishW.maxHp * 0.25), null, 0, 0);
          boat.pos.set(fishW.pos.x + 3, WORLD.waterY, fishW.pos.z + 3);
          player.pos.set(boat.pos.x, WORLD.waterY, boat.pos.z);
          tick(1 / 60, true);
          const invF0 = player.inv.fish, invM0 = player.inv.meat, tame0 = fishW.tame, hp0 = fishW.hp;
          cooldowns.feed = 0;
          const r1 = feedEntity(fishW, 'meat');
          wrongFish = r1 === false && fishW.tame === tame0 && fishW.hp === hp0 && player.inv.meat === invM0;
          cooldowns.feed = 0;
          const r2 = feedEntity(fishW, 'fish');
          fishOk = r2 === true && fishW.tame > tame0 && player.inv.fish === invF0 - 1;
          fishInfo = `fish ${invF0}→${player.inv.fish}, tame ${tame0.toFixed(1)}→${fishW.tame.toFixed(1)}`;
        }
        // 정박지로 되돌려 하선 테스트
        boat.pos.copy(bDock); player.pos.copy(bDock); tick(1 / 60, true);
        const left = leaveBoat();
        boatOk = onWater && boarded && sailed > 1 && leftNear && reBoarded && fishOk && wrongFish && left === true && !player.boat;
        boatInfo = `onWater=${onWater} boarded=${boarded} sailed=${sailed.toFixed(2)} leftNear=${leftNear} reBoarded=${reBoarded} fish=${fishOk} wrong=${wrongFish} left=${left} ${fishInfo}`;
      } catch (err) { boatInfo = 'err ' + (err && err.message); }
      chk('boat-sail-and-feed-marine', boatOk, boatInfo);

      // 8) 54종 탑승·스킬·쿨다운 확인
      const skillFails = [];
      let skillOk = 0;
      app.craft.saddle = Math.max(app.craft.saddle, SPECIES_LIST.length + 10); // 종별 탑승 검사용 안장 공급 (20261225a: 54종 전체분)
      if (player.boat) leaveBoat();
      debug.teleport(0, 26, Math.PI);
      for (const sp of SPECIES_LIST) {
        if (player.riding) dismount();
        let e;
        if (sp.water) {
          // 바다에서 수영 중 탑승 테스트
          player.pos.set(WORLD.ocean.x, WORLD.waterY - 0.85, WORLD.ocean.z); player.swim = true; player.riding = null;
          e = debug.addCompanion(sp.id, WORLD.ocean.x + 2, WORLD.ocean.z + 2);
          e.mode = 'stay';
        } else {
          e = debug.addCompanion(sp.id);
          e.mode = 'stay';
        }
        let ok = true;
        try {
          mountEntity(e);
          app.skillCd[sp.id] = 0;
          cooldowns.attack = 0;
          useSkill();
          for (let i = 0; i < 12; i++) tick(1 / 60, true);
          const cdSet = (app.skillCd[sp.id] || 0) > 0;
          if (!cdSet) { ok = false; skillFails.push(sp.id + ':cd'); }
          if (sp.skill.id === 'fly' && !player.flying) { ok = false; skillFails.push(sp.id + ':fly'); }
          if (player.riding !== e) { ok = false; skillFails.push(sp.id + ':ride'); }
        } catch (err) { ok = false; skillFails.push(sp.id + ':err ' + (err && err.message)); }
        try { if (player.riding) { e.flying = false; player.flying = false; dismount(true); } } catch { /* ignore */ }
        e.flying = false; e.alt = 0; player.alt = 0;
        debug.removeCompanion(e);
        if (ok) skillOk++;
      }
      chk('species-54-skills', skillOk === SPECIES_LIST.length, `ok=${skillOk}/${SPECIES_LIST.length} fails=${skillFails.join(',') || 'none'}`);

      // 9) 54종 모두 스폰 상태(야생) 렌더 확인 - 카메라 앞에 각 종 1종씩 잠깐 렌더
      const visFails = [];
      debug.teleport(0, 26, Math.PI);
      for (const sp of SPECIES_LIST) {
        let e = null;
        try {
          e = makeEntity(sp, player.pos.x, player.pos.z + 10, {});
          if (sp.water) e.pos.set(WORLD.ocean.x, WORLD.waterY - 0.5, WORLD.ocean.z);
          if (!sp.water) e.pos.y = heightAt(e.pos.x, e.pos.z) + (sp.id === 'ptera' ? 3 : 0);
          e.state = 'idle';
          e.rig.update(app.time, 0.016, 0.5, {});
          e.group.position.copy(e.pos);
          syncEntity(e);
          if (!isFinite(e.pos.x) || !e.group.children.length) visFails.push(sp.id);
        } catch (err) { visFails.push(sp.id + ':' + (err && err.message)); }
        if (e) { scene.remove(e.group); scene.remove(e.shadow); }
      }
      chk('species-54-wild-render', visFails.length === 0, `fails=${visFails.join(',') || 'none'}`);

      // 10) 해양 생물 서식 확인
      const marine = ['mosa', 'plesio', 'megalodon', 'archelon'];
      const marineOk = marine.every((id) => wilds.some((w) => w.sp.id === id && isDeepWater(w.pos.x, w.pos.z)));
      chk('ocean-marine-4', marineOk, marine.map((id) => `${id}:${wilds.filter((w) => w.sp.id === id).length}`).join(' '));
      // 11) 성격 3단계 분포
      const tempers = { gentle: 0, neutral: 0, aggressive: 0 };
      for (const w of wilds) tempers[w.sp.temper]++;
      chk('temper-3-tiers', tempers.gentle > 0 && tempers.neutral > 0 && tempers.aggressive > 0, JSON.stringify(tempers));

      // 12) 20261218a: 시작 화면 메뉴(▶ 플레이 | 🌍 내 월드) + 내 월드 저장/불러오기
      {
        // 저장 데이터가 없을 때: 내 월드 버튼 비활성 + 안내 문구, 플레이는 활성
        try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
        refreshWorldEntry();
        const noSaveOk = !!dom.btnWorld && dom.btnWorld.disabled === true && /아직 저장된 월드가 없어요/.test(dom.worldNote.textContent) && !!dom.btnStart && !dom.btnStart.disabled;
        // 셀프테스트 중에는 시작 화면이 숨겨져 있으므로 잠시 보여 레이아웃을 잰다 (같은 작업 안에서 즉시 되돌림)
        const startWasHidden = dom.start.classList.contains('hidden');
        if (startWasHidden) dom.start.classList.remove('hidden');
        const rPlay = dom.btnStart.getBoundingClientRect(), rWorld = dom.btnWorld.getBoundingClientRect();
        const sideBySide = rPlay.width > 40 && rWorld.width > 40 && rPlay.right <= rWorld.left + 1 && Math.abs(rPlay.top - rWorld.top) < 4
          && rPlay.left >= 0 && rWorld.right <= innerWidth + 0.5 && rPlay.bottom <= innerHeight + 0.5 && rPlay.height <= 110;
        const menuInfo = `play=${rPlay.left | 0},${rPlay.top | 0} ${rPlay.width | 0}x${rPlay.height | 0} world=${rWorld.left | 0},${rWorld.top | 0} ${rWorld.width | 0}x${rWorld.height | 0} vp=${innerWidth}x${innerHeight}`;
        if (startWasHidden) dom.start.classList.add('hidden');
        chk('start-menu-two-buttons', noSaveOk && sideBySide, `${menuInfo} disabled=${dom.btnWorld.disabled} note=${dom.worldNote.textContent.replace(/\n/g, ' ')}`);
      }
      {
        // 새 월드에서 상태를 만들고 saveWorld → 저장 확인 → 상태를 망가뜨린 뒤 loadWorld → 그대로 복원되는지
        debug.newWorld();
        tick(1 / 60, true);
        const sp0 = { x: app.spawn.x, z: app.spawn.z };
        player.inv.meat = 37; player.inv.fish = 21; player.inv.plant = 33; player.inv.wood = 14; player.inv.stone = 9;
        app.craft.saddle = 2; app.craft.axe = 1;
        player.hotbar = ['starter_rock', 'stone', 'wood', 'meat']; renderHotbar(); // 20261226a: 핫바 저장·복원 확인용 · 20261226f: 1번 칸은 바위 고정
        player.heldItem = 'meat'; syncHeldItem();
        const comp = debug.addCompanion('raptor', sp0.x + 4, sp0.z + 8);
        comp.level = 3; comp.xp = 12; comp.saddled = true; comp.mode = 'stay';
        comp.maxHp = eMaxHp(comp); comp.hp = Math.round(comp.maxHp * 0.8);
        const keepHp = comp.hp;
        debug.teleport(sp0.x - 12, sp0.z + 14, 1.25);
        // 20261225b: 저장 위치가 나무·바위·텐트 안이면 이어하기 때 보정되므로, 저장 전 빈 자리로 살짝 비켜 세운다
        settleOutOfObstacles(player.pos, walkCollR); player.pos.y = heightAt(player.pos.x, player.pos.z);
        player.hp = 77;
        const savedPos = { x: player.pos.x, z: player.pos.z };
        const didSave = saveWorld('selftest');
        const entryOk = !!dom.btnWorld && !dom.btnWorld.disabled && /공룡 1마리/.test(dom.worldNote.textContent) && /저장/.test(dom.worldNote.textContent);
        const raw = readSave();
        const rawOk = !!raw && raw.party.length === 1 && raw.player.inv.meat === 37 && raw.player.inv.starter_rock === 1 && raw.player.heldItem === 'meat' && raw.spawn.x === sp0.x && raw.boat && isFinite(raw.boat.x)
          && JSON.stringify(raw.player.hotbar) === JSON.stringify(['starter_rock', 'stone', 'wood', 'meat']);
        // 상태 망가뜨리기
        player.inv.meat = 0; player.inv.wood = 0; app.craft.saddle = 0; app.craft.axe = 0; player.hp = 10;
        player.heldItem = null; syncHeldItem();
        debug.removeCompanion(comp);
        app.spawn.x = 12345; app.spawn.z = -12345;
        player.pos.set(sp0.x + 300, 0, sp0.z + 300);
        const didLoad = loadWorld();
        tick(1 / 60, true);
        const ep = party[0];
        const posOk = didLoad && Math.hypot(player.pos.x - savedPos.x, player.pos.z - savedPos.z) < 0.6;
        const invOk = player.inv.meat === 37 && player.inv.fish === 21 && player.inv.plant === 33 && player.inv.wood === 14 && player.inv.stone === 9 && player.inv.starter_rock === 1;
        const craftOk = app.craft.saddle === 2 && app.craft.axe === 1;
        const heldOk = player.heldItem === 'meat' && explorer.heldKind === 'meat' && explorer.heldGroup.visible;
        const hotbarOk = JSON.stringify(player.hotbar) === JSON.stringify(['starter_rock', 'stone', 'wood', 'meat'])
          && dom.hotbar.querySelectorAll('.hb-slot').length === 4
          && (dom.hotbar.querySelector('.hb-slot[data-item="starter_rock"] .hb-num') || {}).textContent === '1'
          && (dom.hotbar.querySelector('.hb-slot[data-item="wood"] .hb-num') || {}).textContent === '14'
          && (dom.hotbar.querySelector('.hb-slot[data-item="meat"] .hb-num') || {}).textContent === '37';
        const spawnOk2 = Math.hypot(app.spawn.x - sp0.x, app.spawn.z - sp0.z) < 0.01;
        const compOk = party.length === 1 && !!ep && ep.sp.id === 'raptor' && ep.level === 3 && ep.xp === 12 && ep.saddled === true && ep.mode === 'stay' && Math.abs(ep.hp - keepHp) <= 1;
        chk('world-save-load', didSave && entryOk && rawOk && posOk && invOk && craftOk && heldOk && hotbarOk && player.hp === 77 && spawnOk2 && compOk,
          `save=${didSave} entry=${entryOk} raw=${rawOk} load=${didLoad} pos=${posOk} inv=${invOk} craft=${craftOk} held=${heldOk} hotbar=${hotbarOk} hp=${player.hp} spawn=${spawnOk2} party=${party.length} comp=${compOk}${ep ? ` (${ep.sp.id} lv${ep.level} xp${ep.xp} hp${ep.hp}/${ep.maxHp} sad=${ep.saddled} mode=${ep.mode})` : ''}`);
        // 탑승 중 저장 → 이어하기: 플레이어가 탑승한 공룡이 있던 자리 옆으로 복원되는지
        if (ep) {
          ep.saddled = true; ep.mode = 'stay';
          const mounted = mountEntity(ep);
          const rx = sp0.x + 22, rz = sp0.z + 4;
          ep.pos.set(rx, heightAt(rx, rz), rz);
          tick(1 / 60, true);
          const rideSaved = saveWorld('selftest-riding');
          const rideLoaded = loadWorld();
          tick(1 / 60, true);
          const okRide = mounted && rideSaved && rideLoaded && party.length === 1 && Math.hypot(player.pos.x - rx, player.pos.z - rz) < 12 && !player.riding;
          chk('world-save-load-riding', okRide, `mounted=${mounted} ridePos=${rx.toFixed(1)},${rz.toFixed(1)} loaded=${player.pos.x.toFixed(1)},${player.pos.z.toFixed(1)} party=${party.length}`);
        }
      }
      {
        // 랜덤 스폰 다양성: 새 월드를 반복 시작하면 매번 다른 안전한 육지·다른 바이옴 지대, 초반 자원도 함께 이동 (20261226d: 캠프는 없음)
        const pts = [];
        const zones = new Set();
        let allOk = true, campOk = true, badInfo = '';
        for (let i = 0; i < 10; i++) {
          const sp = debug.newWorld();
          tick(1 / 60, true);
          const ok = spawnSpotOk(app.spawn.x, app.spawn.z, null) && Math.hypot(app.spawn.x - sp.x, app.spawn.z - sp.z) < 0.01;
          if (!ok) { allOk = false; badInfo = `x=${app.spawn.x.toFixed(1)} z=${app.spawn.z.toFixed(1)} h=${heightAt(app.spawn.x, app.spawn.z).toFixed(1)}`; }
          pts.push({ x: app.spawn.x, z: app.spawn.z, zone: app.spawn.zone });
          zones.add(app.spawn.zone);
          // 20261226d: 시작 캠프 제거 — 스폰 지점 주변에 야영지(텐트·모닥불·상자·깃발·충돌체)가 없어야 한다
          const campGoneOk = !!world.camp && world.camp.children.length === 0 && world.campColliders.length === 0 && world.colliders.every((c) => !c.camp);
          const nodeNear = nodes.some((n) => n.starter && n.alive && Math.hypot(n.x - app.spawn.x, n.z - app.spawn.z) < 40);
          const pickNear = pickups.some((p) => p.starter && Math.hypot(p.x - app.spawn.x, p.z - app.spawn.z) < 30);
          if (!(campGoneOk && nodeNear && pickNear)) campOk = false;
        }
        let distinct = 0, consecGap = 1e9;
        for (let i = 0; i < pts.length; i++) {
          if (!pts.slice(0, i).some((q) => Math.hypot(q.x - pts[i].x, q.z - pts[i].z) < 40)) distinct++;
          if (i > 0) consecGap = Math.min(consecGap, Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
        }
        chk('random-spawn-diversity', allOk && campOk && distinct >= 7 && zones.size >= 2 && consecGap >= 100,
          `distinct=${distinct}/10 zones=${[...zones].join(',')} consecGap=${consecGap.toFixed(0)}m safe=${allOk} campFree=${campOk} pts=${pts.slice(0, 4).map((q) => `${q.zone}(${q.x.toFixed(0)},${q.z.toFixed(0)})`).join(' ')} ${badInfo}`);
      }
      {
        // 12b) 20261226d: 시작 캠프 제거 — 싱글(▶ 플레이)·멀티 방 코드 고정 지점·친구 곁 스폰 모두 캠프 없이 순수 야생에서 시작
        let singleOk = false, roomOk = false, buddyOk = false, info = '';
        const campFree = () => !!world.camp && world.camp.children.length === 0 && world.campColliders.length === 0
          && world.colliders.every((c) => !c.camp && !['tent', 'crate', 'barrel', 'flag'].includes(c.kind));
        const prevRoom = net ? net.room : null;
        try {
          clearRemotes();
          if (net && net.room) net.leave();
          // 1) 싱글 ▶ 플레이
          const spS = debug.newWorld(); tick(1 / 60, true);
          singleOk = campFree() && !!spS && !spS.mpRoom && Math.hypot(app.spawn.x - spS.x, app.spawn.z - spS.z) < 0.01 && Math.hypot(player.pos.x - spS.x, player.pos.z - spS.z) < 14;
          // 2) 멀티 방 코드 고정 시작 지점 (친구 없음)
          net.room = 'D26D';
          const spR = debug.newWorld(); tick(1 / 60, true);
          roomOk = campFree() && !!spR && spR.mpRoom === 'D26D' && Math.hypot(app.spawn.x - spR.x, app.spawn.z - spR.z) < 0.01;
          // 3) 같은 방 친구 곁 스폰
          const px = player.pos.x, pz = player.pos.z;
          net._onMessage(`${TOPIC_ROOT}D26D/campb1`, JSON.stringify({ t: 'state', id: 'campb1', name: '친구', x: px + 3.4, y: heightAt(px + 3.4, pz + 2.4), z: pz + 2.4, yaw: 0, anim: 'idle', heldItem: null, equip: {}, ridingSpecies: null, hp: 100 }));
          const spB = debug.newWorld(); tick(1 / 60, true);
          buddyOk = campFree() && !!spB && !!spB.nearBuddy && Math.hypot(app.spawn.x - spB.x, app.spawn.z - spB.z) < 0.01 && Math.hypot(player.pos.x - px, player.pos.z - pz) < 14;
          info = `single=${singleOk} room=${roomOk} buddy=${buddyOk} campChildren=${world.camp.children.length} campColliders=${world.campColliders.length} colliders=${world.colliders.length} spawn=(${app.spawn.x.toFixed(0)},${app.spawn.z.toFixed(0)})`;
        } catch (err) {
          info = 'exception ' + ((err && err.message) || err) + ' ' + info;
        } finally {
          clearRemotes();
          if (net) {
            net.peers.clear();
            if (prevRoom) net.room = prevRoom; else { net.room = null; net.running = false; net.status = 'solo'; }
            try { net._emitPeers(); } catch { /* ignore */ }
          }
          renderMultiUI();
        }
        chk('start-no-camp', singleOk && roomOk && buddyOk, info);
      }

      // 13) 20261226b: 하이브리드 야생 스폰 제외 · 💉 빈 주사기 → 🧪 혈청 · 🧬 인큐베이터(알+혈청) 배양 → 알 설치(30분) → 유아기 부화(1시간) → 성체(야생)
      {
        const planIds = new Set(SPAWN_PLAN.map((p) => p[0]));
        const wildHybrids = wilds.filter((w) => HYBRID_SET.has(w.sp.id)).map((w) => w.sp.id);
        const hybridsDefined = HYBRID_IDS.every((id) => !!SPECIES[id] && SPECIES_LIST.some((s) => s.id === id));
        chk('hybrid-no-wild-spawn', HYBRID_IDS.every((id) => !planIds.has(id)) && wildHybrids.length === 0 && hybridsDefined,
          `planHas=${HYBRID_IDS.filter((id) => planIds.has(id)).join(',') || 'none'} wildsHas=${wildHybrids.join(',') || 'none'} wilds=${wilds.length} species=${SPECIES_LIST.length} hybridsDefined=${hybridsDefined}`);
      }
      {
        // 13a) 20261226c: 💉 빈 주사기로 일반 공룡을 탭하면 그 공룡 이름의 고유 혈청(serum_<종>)을 얻는다
        //      — rex→serum_rex(티렉스 혈청) · raptor→serum_raptor(랩터 혈청) · carnotaurus→serum_carno(카르노타우루스 혈청) · trike→serum_trike(트리케라톱스 혈청) …
        //      — 야생·길들인 동료 모두 가능 / 하이브리드 3종(indominus·indoraptor·scorpios)은 채취 불가 / serum_indo·serum_dino 없음
        debug.newWorld(); tick(1 / 60, true);
        const invKeep = { ...player.inv }, craftKeep = { ...app.craft }, heldKeep = player.heldItem, hbKeep = [...player.hotbar];
        const putNear = (e) => {
          const a = rand(TAU), q = findLandNear(player.pos.x + Math.cos(a) * (e.radius + 2.2), player.pos.z + Math.sin(a) * (e.radius + 2.2), 30);
          e.pos.set(q.x, heightAt(q.x, q.z), q.z);
          e.state = 'idle'; e.stateT = 6; e.retaliateT = 0; e.fleeT = 0; e.stun = 3;
          e.yaw = yawTo(q.x, q.z, player.pos.x, player.pos.z);
          syncEntity(e);
        };
        const rex = wilds.find((w) => w.sp.id === 'rex');
        const rap = wilds.find((w) => w.sp.id === 'raptor');
        const carno = wilds.find((w) => w.sp.id === 'carnotaurus');
        for (const k of SERUM_IDS) player.inv[k] = 0;
        player.inv.syringe = 1; player.inv.serum_rex = 0; player.inv.serum_raptor = 0; player.inv.serum_carno = 0; player.inv.serum_trike = 0;
        player.heldItem = null; player.hotbar = ['starter_rock', 'syringe']; renderHotbar();
        const syrSlot = dom.hotbar.querySelector('.hb-slot[data-item="syringe"]');
        if (syrSlot) syrSlot.click();
        const heldSyringe = player.heldItem === 'syringe' && explorer.heldKind === 'syringe' && explorer.visibleHeldItems().join() === 'syringe';
        let rexOk = false, rapOk = false, carnoOk = false, trikeOk = false, coolOk = false, emptyOk = false, tamedRexOk = false, tamedRapOk = false, hybridBlockOk = false, registryOk = false, heldSerumOk = false, info = 'missing-dino';
        if (rex && rap && carno) {
          // 야생 티렉스 → 티렉스 혈청
          cooldowns.serum = 0; putNear(rex);
          onTapTarget({ kind: 'dino', e: rex });
          rexOk = player.inv.syringe === 0 && player.inv.serum_rex === 1 && /💉 티렉스 혈청 주사기를 채취했어!/.test(dom.toast.textContent) && player.heldItem === null;
          // 빈 주사기가 0개인 채로 다시 탭하면 안내만
          player.heldItem = 'syringe'; cooldowns.serum = 0; putNear(rap);
          onTapTarget({ kind: 'dino', e: rap });
          emptyOk = (player.inv.serum_raptor || 0) === 0 && /빈 주사기가 없어요/.test(dom.toast.textContent);
          // 빈 주사기 1개를 다시 쥐여 주고 야생 랩터에게 → 랩터 혈청 주사기
          player.inv.syringe = 1; updateInvHUD();
          cooldowns.serum = 0; putNear(rap);
          onTapTarget({ kind: 'dino', e: rap });
          rapOk = player.inv.syringe === 0 && player.inv.serum_raptor === 1 && /랩터 혈청 주사기를 채취했어!/.test(dom.toast.textContent);
          // 쿨다운 중 연타: 빈 주사기를 쥐여 줘도 바로 또 채취되지 않는다
          player.inv.syringe = 1; player.heldItem = 'syringe'; cooldowns.serum = 0.8; putNear(rap);
          onTapTarget({ kind: 'dino', e: rap });
          coolOk = player.inv.syringe === 1 && player.inv.serum_raptor === 1 && /정비 중/.test(dom.toast.textContent);
          // 야생 카르노타우루스 → 카르노타우루스 혈청 (serum_carno)
          cooldowns.serum = 0; putNear(carno);
          onTapTarget({ kind: 'dino', e: carno });
          carnoOk = player.inv.syringe === 0 && player.inv.serum_carno === 1 && ITEMS.serum_carno.name === '카르노타우루스 혈청' && /카르노타우루스 혈청 주사기를 채취했어!/.test(dom.toast.textContent);
          // 20261226c: 길들인 동료 일반 공룡(트리케라톱스)에게서도 채취 성공 → 트리케라톱스 혈청 (serum_trike)
          const compTrike = debug.addCompanion('trike'); compTrike.mode = 'stay';
          player.inv.syringe = 1; cooldowns.serum = 0; player.heldItem = 'syringe'; syncHeldItem(); putNear(compTrike);
          onTapTarget({ kind: 'dino', e: compTrike });
          trikeOk = player.inv.syringe === 0 && player.inv.serum_trike === 1 && ITEMS.serum_trike.name === '트리케라톱스 혈청' && /트리케라톱스 혈청 주사기를 채취했어!/.test(dom.toast.textContent);
          debug.removeCompanion(compTrike);
          // 손에 든 고유 혈청 3D 소품 — 동적으로 만든 serum_trike 메쉬가 보인다
          const trikeSlot = dom.hotbar.querySelector('.hb-slot[data-item="serum_trike"]');
          if (trikeSlot) trikeSlot.click();
          heldSerumOk = !!trikeSlot && player.heldItem === 'serum_trike' && explorer.heldKind === 'serum_trike' && !!explorer.heldMeshes.serum_trike
            && explorer.visibleHeldItems().join() === 'serum_trike';
          if (trikeSlot) trikeSlot.click();
          // 길들인 동료 티렉스·랩터에게서도 채취 성공
          const compRex = debug.addCompanion('rex'); compRex.mode = 'stay';
          player.inv.syringe = 1; cooldowns.serum = 0; player.heldItem = 'syringe'; syncHeldItem(); putNear(compRex);
          onTapTarget({ kind: 'dino', e: compRex });
          tamedRexOk = player.inv.syringe === 0 && player.inv.serum_rex === 2 && /티렉스 혈청 주사기를 채취했어!/.test(dom.toast.textContent);
          debug.removeCompanion(compRex);
          const compRap = debug.addCompanion('raptor'); compRap.mode = 'stay';
          player.inv.syringe = 1; cooldowns.serum = 0; player.heldItem = 'syringe'; syncHeldItem(); putNear(compRap);
          onTapTarget({ kind: 'dino', e: compRap });
          tamedRapOk = player.inv.syringe === 0 && player.inv.serum_raptor === 2 && /랩터 혈청 주사기를 채취했어!/.test(dom.toast.textContent);
          debug.removeCompanion(compRap);
          // 하이브리드 3종(인도미누스·인도랩터·스코르피오스)에게서는 채취 불가 — 빈 주사기도 소모되지 않는다
          const blockMsg = '하이브리드 공룡 혈청은 채취할 수 없어! 티렉스·랩터·카르노 등 일반 공룡을 탭해 봐';
          let blockAll = true;
          for (const hid of HYBRID_SPECIES) {
            const compH = debug.addCompanion(hid); compH.mode = 'stay';
            player.inv.syringe = 1; cooldowns.serum = 0; player.heldItem = 'syringe'; syncHeldItem(); putNear(compH);
            onTapTarget({ kind: 'dino', e: compH });
            const okH = dom.toast.textContent.includes(blockMsg) && player.inv.syringe === 1;
            if (!okH) blockAll = false;
            closeInteract();
            debug.removeCompanion(compH);
          }
          // 고유 혈청 등록부: 비-하이브리드 51종 전부 자기 이름의 혈청 · 하이브리드·serum_indo·serum_dino 없음
          const nonHybrid = SPECIES_LIST.filter((s) => !HYBRID_IDS.includes(s.id));
          registryOk = SERUM_IDS.length === nonHybrid.length
            && nonHybrid.every((s) => { const sid = serumIdOf(s.id); return !!sid && !!ITEMS[sid] && ITEMS[sid].name === (sid === 'serum_rex' ? '티렉스 혈청' : sid === 'serum_raptor' ? '랩터 혈청' : `${s.name} 혈청`); })
            && ITEMS.serum_rex.name === '티렉스 혈청' && ITEMS.serum_raptor.name === '랩터 혈청' && ITEMS.serum_carno.name === '카르노타우루스 혈청' && ITEMS.serum_trike.name === '트리케라톱스 혈청'
            && !('serum_indo' in ITEMS) && !('serum_dino' in ITEMS) && !('serum_indominus' in ITEMS) && !('serum_indoraptor' in ITEMS) && !('serum_scorpios' in ITEMS)
            && serumForSpecies('rex').id === 'serum_rex' && serumForSpecies('raptor').id === 'serum_raptor' && serumForSpecies('carnotaurus').id === 'serum_carno'
            && serumForSpecies('trike').id === 'serum_trike' && serumForSpecies('brachio').id === 'serum_brachio'
            && serumForSpecies('indominus') === null && serumForSpecies('indoraptor') === null && serumForSpecies('scorpios') === null;
          hybridBlockOk = blockAll;
          info = `heldSyringe=${heldSyringe} rex=${rexOk} raptor=${rapOk} carno=${carnoOk} trike(tamed)=${trikeOk} cool=${coolOk} emptyBlock=${emptyOk} tamedRex=${tamedRexOk} tamedRaptor=${tamedRapOk} hybridBlock=${blockAll} registry=${registryOk} serums=${SERUM_IDS.length}/${nonHybrid.length} heldSerum=${heldSerumOk} inv=${JSON.stringify({ syringe: player.inv.syringe, rex: player.inv.serum_rex, rap: player.inv.serum_raptor, carno: player.inv.serum_carno, trike: player.inv.serum_trike })} toast=${dom.toast.textContent}`;
        }
        chk('serum-syringe-extract', heldSyringe && rexOk && rapOk && carnoOk && trikeOk && coolOk && emptyOk && tamedRexOk && tamedRapOk && hybridBlockOk && registryOk && heldSerumOk, info);
        cooldowns.serum = 0;
        player.inv = invKeep; app.craft = craftKeep; player.heldItem = heldKeep; player.hotbar = hbKeep; renderHotbar(); syncHeldItem();
      }
      {
        // 13b) 🥚 하이브리드 부화 전체 루프 —
        //   🥚 자연 공룡알 줍기(빈손 탭) → 💉 빈 주사기 → 🧪 혈청 변환 → 🧬 인큐베이터(공룡알 + 혈청) 60초 배양
        //   → 수령하기 → 🥚 알을 땅에 탭해 설치(30분 타이머) → 부화(유아기 baby, 1시간) → 성체 성장(야생 — 약화·먹이로 길들여야 동료)
        debug.newWorld(); tick(1 / 60, true);
        const invKeep = { ...player.inv }, craftKeep = { ...app.craft }, heldKeep = player.heldItem, hbKeep = [...player.hotbar];
        const putNear = (e) => {
          const a = rand(TAU), q = findLandNear(player.pos.x + Math.cos(a) * (e.radius + 2.2), player.pos.z + Math.sin(a) * (e.radius + 2.2), 30);
          e.pos.set(q.x, heightAt(q.x, q.z), q.z);
          e.state = 'idle'; e.stateT = 6; e.retaliateT = 0; e.fleeT = 0; e.stun = 3;
          e.yaw = yawTo(q.x, q.z, player.pos.x, player.pos.z);
          syncEntity(e);
        };
        // 1) 🥚 자연 공룡알 둥지 — 빈손으로 탭해서 획득 (자동 줍기 없음, 다른 걸 들고 탭하면 막힘)
        const nest = pickups.find((p) => p.active && p.kind === 'egg_dino');
        let eggPickOk = false, eggBlockOk = false, nestInfo = 'no-nest';
        if (nest) {
          const tx = nest.x + 1.6, tz = nest.z + 1.6;
          debug.teleport(tx, tz, yawTo(tx, tz, nest.x, nest.z));
          tick(1 / 60, true);
          for (let i = 0; i < 8; i++) tick(1 / 60, true);
          const notAuto = nest.active === true && (player.inv.egg_dino || 0) === 0; // 가까이 서 있어도 자동으로 주워지지 않는다
          player.heldItem = 'starter_rock'; syncHeldItem();
          onTapTarget({ kind: 'pickup', p: nest });
          eggBlockOk = notAuto && nest.active === true && /빈손으로 탭해야/.test(dom.toast.textContent) && (player.inv.egg_dino || 0) === 0;
          player.heldItem = null; syncHeldItem();
          const hadHb = player.hotbar.includes('egg_dino');
          onTapTarget({ kind: 'pickup', p: nest });
          eggPickOk = (player.inv.egg_dino || 0) === 1 && nest.active === false && nest.respawnT > 0 && !hadHb && player.hotbar.includes('egg_dino');
          nestInfo = `notAuto=${notAuto} block=${eggBlockOk} picked=${eggPickOk} respawnT=${nest.respawnT.toFixed(0)} hotbar=${player.hotbar.join(',')}`;
        }
        chk('wild-egg-pickup-tap', eggPickOk && eggBlockOk, nestInfo);
        // 2) 💉 빈 주사기 2개 제작 → 자연의 티렉스·랩터에게서 🧪 혈청 채취
        // 20261226f: 빈 주사기·인큐베이터는 제작대 필요 레시피 → 플레이어 뒤 가까이에 테스트용 제작대 설치
        if (!benchUnlocked()) benchNearForTest();
        player.inv.wood = 4; player.inv.iron = 2; player.inv.flint = 2;
        const syr1 = craftItem('syringe'), syr2 = craftItem('syringe');
        const syringeCrafted = syr1 && syr2 && player.inv.syringe === 2 && player.inv.wood === 0 && player.inv.iron === 0 && player.inv.flint === 0 && ITEMS.syringe.name === '빈 주사기';
        const rex = wilds.find((w) => w.sp.id === 'rex'), rap = wilds.find((w) => w.sp.id === 'raptor');
        player.heldItem = 'syringe'; syncHeldItem();
        let rexSerum = false, rapSerum = false;
        if (rex) { cooldowns.serum = 0; putNear(rex); onTapTarget({ kind: 'dino', e: rex }); rexSerum = player.inv.serum_rex === 1 && player.inv.syringe === 1 && /티렉스 혈청 주사기를 채취했어/.test(dom.toast.textContent); }
        if (rap) { if (!player.heldItem) { player.heldItem = 'syringe'; syncHeldItem(); } cooldowns.serum = 0; putNear(rap); onTapTarget({ kind: 'dino', e: rap }); rapSerum = player.inv.serum_raptor === 1 && player.inv.syringe === 0; }
        // 3) 인큐베이터 없이: 🧬 탭 잠금 안내 + 제작 탭 이동 버튼, 배양 차단
        app.craft.incubator = 0;
        openCraft('incubator');
        const lockText = dom.incubatorList.textContent;
        const goBtn = dom.incubatorList.querySelector('#inc-go-craft');
        const lockOk = /제작대에서 🥚 인큐베이터를 먼저 만들어 줘!/.test(lockText) && !!goBtn && dom.incubatorList.querySelectorAll('button[data-incubate]').length === 0;
        if (goBtn) goBtn.click();
        const tabJump = app.craftTab === 'craft' && !dom.craftList.classList.contains('hidden');
        const blockedNoInc = startIncubation('indominus') === false && !player.incubating;
        closeCraft();
        // 4) 🥚 인큐베이터 제작 (⚙️ 철광석·💎 크리스탈·🟠 호박석·🪵 목재·🪨 돌)
        player.inv.iron = 3; player.inv.crystal = 1; player.inv.amber = 1; player.inv.wood = 3; player.inv.stone = 2;
        const incubCraft = craftItem('incubator');
        const incubOk = incubCraft && hasIncubator() && app.craft.incubator === 1 && player.inv.iron === 0 && player.inv.amber === 0 && player.inv.crystal === 0 && player.inv.wood === 0 && player.inv.stone === 0;
        // 5) 🧬 인큐베이터 탭: 🥚 인도미누스 알 = 공룡알 1 + 티렉스 혈청 1 + 랩터 혈청 1 (오직 알+혈청) → 60초 배양 시작
        openCraft('incubator');
        const incBtns = [...dom.incubatorList.querySelectorAll('button[data-incubate]')];
        const indBtn = incBtns.find((b) => b.dataset.incubate === 'indominus');
        const uiOk = incBtns.length === 3 && !!indBtn && incBtns.every((b) => !b.disabled) && dom.craftTabs.querySelectorAll('.ctab').length === 3; // 20261226c: 공룡알+티렉스 혈청+다른 일반 혈청 1개 → 세 알 모두 배양 가능
        const incUiText = dom.incubatorList.textContent.replace(/\s+/g, ' ');
        const noHybridSerumUi = !/인도미누스 혈청|serum_indo|serum_dino/.test(incUiText)
          && /티렉스 혈청 1\/1/.test(incUiText) && /랩터 혈청 1\/1/.test(incUiText) && /다른 공룡 혈청/.test(incUiText)
          && /랩터·카르노·트리케 등 일반 공룡 혈청 중 아무거나 1개/.test(incUiText) && /공룡알 1\/1/.test(incUiText);
        const recOk = noHybridSerumUi && HYBRID_INCUBATE.length === 3 && !JSON.stringify(HYBRID_INCUBATE).includes('serum_indo')
          && !Object.keys(ITEMS).some((id) => /crystal_|결정/.test(id) || /결정/.test(ITEMS[id].name)); // 결정 아이템 없음
        if (indBtn) indBtn.click();
        const inc0 = player.incubating;
        const remain0 = inc0 ? inc0.readyAt - Date.now() : -1;
        const incubStartOk = !!inc0 && inc0.egg === 'egg_indominus' && remain0 > 58000 && remain0 <= 60000 && player.inv.egg_dino === 0 && player.inv.serum_rex === 0 && player.inv.serum_raptor === 0;
        const statusText = dom.incubatorList.textContent.replace(/\s+/g, ' ');
        const collectBtn0 = dom.incubatorList.querySelector('button[data-collect]');
        const earlyCollect = collectIncubatedEgg();
        const remainShown = /남은 시간 (00:5\d|01:00)/.test(statusText) && !!collectBtn0 && collectBtn0.disabled === true && earlyCollect === false && !!player.incubating;
        // 6) 60초 경과 시뮬레이션 → 배양 완료 UI + 수령하기 → 🥚 인도미누스 알
        player.incubating.readyAt = Date.now() - 10;
        updateIncubatorTick();
        const collectBtn1 = dom.incubatorList.querySelector('button[data-collect]');
        const readyUi = !!collectBtn1 && collectBtn1.disabled === false && /배양 완료/.test(dom.incubatorList.textContent);
        if (collectBtn1) collectBtn1.click();
        const eggGotOk = (player.inv.egg_indominus || 0) === 1 && player.incubating === null && /수령 완료/.test(dom.toast.textContent);
        closeCraft();
        // 7) 🥚 알을 손에 들고 땅을 탭 → 그 자리에 3D 알 설치 (hatchAt = 지금 + 30분)
        let placed = null, placedOk = false, placeToast = '';
        player.heldItem = 'egg_indominus'; syncHeldItem();
        // 카메라를 플레이어 뒤로 바로 스냅(수동 셀프테스트에서도 실제 3인칭 시점과 같게)
        app.camYaw = player.yaw; app.camPitch = 0.27; app.camFollowPause = 0;
        updateCamera(0.016, true); tick(1 / 60, true);
        camera.updateMatrixWorld(); // skipRender 직후에도 투영이 최신 카메라 기준이 되도록
        {
          const fx = Math.sin(app.camYaw), fz = Math.cos(app.camYaw);
          const gp = findLandNear(player.pos.x + fx * 4.5, player.pos.z + fz * 4.5, 12);
          const v = new THREE.Vector3(gp.x, heightAt(gp.x, gp.z) + 0.2, gp.z).project(camera);
          const rect = dom.scene.getBoundingClientRect();
          const cx = (v.x * 0.5 + 0.5) * rect.width + rect.left, cy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
          const okTap = tryPlaceHeldEggAt(cx, cy);
          placed = placedEggs[0];
          const nowPl = Date.now();
          placedOk = okTap && !!placed && placed.egg === 'egg_indominus' && placed.hybrid === 'indominus' && player.inv.egg_indominus === 0
            && placed.mesh.parent === scene && Math.abs(placed.hatchAt - nowPl - 30 * 60 * 1000) < 1500
            && Math.hypot(placed.x - gp.x, placed.z - gp.z) < 3.5;
          placeToast = dom.toast.textContent;
        }
        // 8) 설치된 알을 탭하면 남은 시간 안내 (실제 화면 탭 판정 pickAt으로도 잡히는지 확인)
        let eggTapOk = false, eggPickHitOk = false;
        if (placed) {
          camera.updateMatrixWorld();
          const ev = new THREE.Vector3(placed.x, placed.y + 0.8, placed.z).project(camera);
          const rect = dom.scene.getBoundingClientRect();
          const ph = pickAt((ev.x * 0.5 + 0.5) * rect.width + rect.left, (-ev.y * 0.5 + 0.5) * rect.height + rect.top);
          eggPickHitOk = !!ph && ph.kind === 'placedEgg' && ph.egg === placed;
          onTapTarget({ kind: 'placedEgg', egg: placed });
          eggTapOk = /부화까지 (29:5\d|30:00) 남았어! 🥚/.test(dom.toast.textContent) && placedEggs.length === 1;
        }
        // 9) 30분 경과 시뮬레이션 → 그 자리에서 부화: 동료가 아니라 🍼 유아기(baby) 하이브리드 (1시간)
        const placedPos = placed ? { x: placed.x, z: placed.z } : null;
        if (placed) placed.hatchAt = Date.now() - 10;
        const hatchedN = updatePlacedEggs(Date.now());
        const baby = wilds.find((w) => w.hatched && w.sp.id === 'indominus');
        const hatchOk = hatchedN === 1 && placedEggs.length === 0 && !!baby && baby.tamed === false && party.every((c) => c.sp.id !== 'indominus');
        const aliveMs = baby ? baby.adultAt - Date.now() : -1;
        const babyStageOk = !!baby && baby.stage === 'baby' && aliveMs > 3500000 && aliveMs <= 3600000
          && Math.abs(baby.group.scale.x - 0.47) < 0.02 && Math.hypot(baby.pos.x - placedPos.x, baby.pos.z - placedPos.z) < 30;
        const hatchToastOk = /알이 부화했다/.test(dom.toast.textContent) && /유아기/.test(dom.toast.textContent);
        // 유아기 보호: 탑승 불가·길들이기/먹이 불가·약화(공격) 불가·선공 안 함 + 탭하면 남은 성장 시간 토스트
        let babyProtectOk = false, babyTapOk = false, babyInfo = '';
        if (baby) {
          app.craft.saddle = Math.max(app.craft.saddle || 0, 2);
          debug.teleport(baby.pos.x + 2, baby.pos.z + 2, yawTo(baby.pos.x + 2, baby.pos.z + 2, baby.pos.x, baby.pos.z));
          tick(1 / 60, true);
          const hp0 = baby.hp, pHp = player.hp;
          const mountNo = mountEntity(baby) === false && player.riding !== baby;
          const tameNo = canTameNow(baby) === false && feedEntity(baby, 'meat') === false;
          damageWild(baby, 50, player.pos); damageWild(baby, 50, player.pos);
          const noDmg = baby.hp === hp0;
          for (let i = 0; i < 60; i++) tick(1 / 30, true); // 2초 지켜봐도 선공 없음
          const peaceful = baby.state !== 'chase' && baby.retaliateT <= 0 && baby.hp === hp0;
          player.hp = pHp;
          babyProtectOk = mountNo && tameNo && noDmg && peaceful;
          player.heldItem = null; syncHeldItem();
          onTapTarget({ kind: 'dino', e: baby });
          babyTapOk = /🍼 유아기! 다 자라기까지 \d\d:\d\d 남았어/.test(dom.toast.textContent);
          babyInfo = `mountNo=${mountNo} tameNo=${tameNo} noDmg=${noDmg} peaceful=${peaceful} tap=${dom.toast.textContent}`;
        }
        // 10) 1시간 경과 시뮬레이션 → 성체(1.0배, 야생·미길들임)로 성장 → 약화 후 먹이로 길들이기 가능
        let adultOk = false, adultInfo = '';
        if (baby) {
          baby.adultAt = Date.now() - 10;
          const grownN = updateBabyHybrids(Date.now());
          const growToast = dom.toast.textContent;
          const adultNow = baby.stage === 'adult' && Math.abs(baby.group.scale.x - 1) < 0.01 && !baby.tamed && baby.tame === 0;
          damageWild(baby, Math.ceil(baby.maxHp * 0.3), null, 0, 0);
          const weakened = baby.hp <= baby.maxHp * TAME_HP_RATIO + 1e-6 && canTameNow(baby) === true;
          player.inv.meat = Math.max(player.inv.meat || 0, 5);
          cooldowns.feed = 0;
          const fed = feedEntity(baby, 'meat');
          adultOk = grownN === 1 && /다 자랐어! 약화시키고 먹이를 줘서 길들여 봐!/.test(growToast) && adultNow && weakened && fed === true && baby.tame > 0;
          adultInfo = `grown=${grownN} scale=${baby.group.scale.x.toFixed(2)} stage=${baby.stage} tamed=${baby.tamed} weakened=${weakened} fed=${fed} tame=${baby.tame.toFixed(1)} toast=${growToast}`;
        }
        // 11) save/loadWorld 복원 — incubating(배양 슬롯) · placedEggs(30분 타이머) · baby/adultAt
        let saveRestoreOk = false, saveInfo = '';
        {
          // 배양 슬롯: 인도랩터 알 = 공룡알 + 티렉스 혈청(필수) + 다른 일반 공룡 혈청 1 (20261226c: 카르노타우루스 혈청 serum_carno 로 배양)
          player.inv.egg_dino = 2; player.inv.serum_rex = 3; player.inv.serum_raptor = 0; player.inv.serum_carno = 2;
          const start2 = startIncubation('indoraptor');
          const incubSaved = player.incubating ? { ...player.incubating } : null;
          const cost2Ok = start2 && !!incubSaved && incubSaved.egg === 'egg_indoraptor' && player.inv.egg_dino === 1 && player.inv.serum_rex === 2 && player.inv.serum_carno === 1 && (player.inv.serum_raptor || 0) === 0;
          // 새 설치 알(스콜피오스 알) + 새 유아기(인도랩터) 하나 더 만들어 저장 대상으로
          player.inv.egg_scorpios = 1;
          const q2 = findLandNear(player.pos.x - 3.2, player.pos.z + 2.4, 14);
          const placed2 = placeHeldEggAt('egg_scorpios', q2.x, q2.z);
          const baby2 = spawnBabyHybrid('indoraptor', player.pos.x + 4.5, player.pos.z - 3.5);
          const adultAt2 = baby2 ? baby2.adultAt : 0;
          player.incubating = incubSaved;
          const saved2 = saveWorld('selftest-incubator');
          const raw2 = readSave();
          const rawOk2 = !!raw2 && raw2.incubating && raw2.incubating.egg === 'egg_indoraptor' && raw2.incubating.readyAt === incubSaved.readyAt
            && Array.isArray(raw2.placedEggs) && raw2.placedEggs.some((p) => p.egg === 'egg_scorpios')
            && Array.isArray(raw2.hybridWilds) && raw2.hybridWilds.some((h) => h.id === 'indoraptor' && h.stage === 'baby' && h.adultAt === adultAt2)
            && raw2.hybridWilds.some((h) => h.id === 'indominus' && h.stage === 'adult');
          // 상태 망가뜨리기 → 이어하기
          clearPlacedEggs(); clearHatchedWilds(); player.incubating = null;
          const loaded2 = loadWorld(); tick(1 / 60, true);
          const incRestored = player.incubating && player.incubating.egg === 'egg_indoraptor' && player.incubating.readyAt === incubSaved.readyAt;
          const eggRestored = placedEggs.length === 1 && placedEggs[0].egg === 'egg_scorpios' && placedEggs[0].mesh.parent === scene
            && Math.abs(placedEggs[0].hatchAt - placed2.hatchAt) < 1 && (placedEggs[0].hatchAt - Date.now()) > 1700000;
          const b2 = wilds.find((w) => w.hatched && w.sp.id === 'indoraptor');
          const babyRestored = !!b2 && b2.stage === 'baby' && b2.adultAt === adultAt2 && Math.abs(b2.group.scale.x - 0.47) < 0.02;
          const ad2 = wilds.find((w) => w.hatched && w.sp.id === 'indominus');
          const adultRestored = !!ad2 && ad2.stage === 'adult' && Math.abs(ad2.group.scale.x - 1) < 0.01;
          // 30분이 지난 상태로 저장됐다면 이어하기 직후 다음 틱에 바로 부화한다
          if (placedEggs[0]) placedEggs[0].hatchAt = Date.now() - 1000;
          saveWorld('selftest-due');
          loadWorld(); tick(1 / 60, true);
          const dueBaby = wilds.find((w) => w.hatched && w.sp.id === 'scorpios' && w.stage === 'baby');
          const dueOk = placedEggs.length === 0 && !!dueBaby && dueBaby.adultAt - Date.now() > 3500000;
          // 1시간이 지난 유아기로 저장됐다면 이어하기 직후 성체로 성장한다
          const b3 = wilds.find((w) => w.hatched && w.sp.id === 'indoraptor');
          if (b3) b3.adultAt = Date.now() - 1000;
          saveWorld('selftest-grow');
          loadWorld(); tick(1 / 60, true);
          const grew = wilds.find((w) => w.hatched && w.sp.id === 'indoraptor');
          const growOk = !!grew && grew.stage === 'adult' && Math.abs(grew.group.scale.x - 1) < 0.01 && !grew.tamed;
          saveRestoreOk = cost2Ok && !!placed2 && !!baby2 && saved2 && rawOk2 && loaded2 && incRestored && eggRestored && babyRestored && adultRestored && dueOk && growOk;
          saveInfo = `cost2=${cost2Ok} placed2=${!!placed2} baby2=${!!baby2} raw=${rawOk2} load=${loaded2} inc=${incRestored} egg=${eggRestored} baby=${babyRestored} adult=${adultRestored} due=${dueOk} grow=${growOk}`;
        }
        chk('incubator-hatch-hybrid', syringeCrafted && rexSerum && rapSerum && lockOk && tabJump && blockedNoInc && incubOk && uiOk && recOk && incubStartOk && remainShown && readyUi && eggGotOk && placedOk && eggPickHitOk && eggTapOk && hatchOk && babyStageOk && hatchToastOk && babyProtectOk && babyTapOk && adultOk && saveRestoreOk,
          `syringe=${syringeCrafted} rexSerum=${rexSerum} rapSerum=${rapSerum} lock=${lockOk} jump=${tabJump} blocked=${blockedNoInc} incub=${incubOk} ui=${uiOk} recipes=${recOk} start=${incubStartOk} remain=${remainShown} readyUi=${readyUi} eggGot=${eggGotOk} placed=${placedOk} eggPick=${eggPickHitOk} eggTap=${eggTapOk} hatch=${hatchOk} babyStage=${babyStageOk} toast=${hatchToastOk} protect=${babyProtectOk} babyTap=${babyTapOk} adult=${adultOk} save=${saveRestoreOk} | ${babyInfo} | ${adultInfo} | ${saveInfo} | placeToast=${placeToast}`);
        // 정리
        closeCraft();
        clearPlacedWorkbenches();
        if (player.riding) dismount(true);
        cooldowns.serum = 0; cooldowns.feed = 0;
        player.inv = invKeep; app.craft = craftKeep; player.heldItem = heldKeep; player.hotbar = hbKeep; renderHotbar(); refreshEquipVisual(); updateInvHUD();
      }
      {
        // 13b-2) 20261226c: 인큐베이터 유연 레시피 — 공룡알 1 + 티렉스 혈청 1(필수) + 다른 일반 공룡 혈청 1개(자기 종 이름 serum_* 중 아무거나)
        debug.newWorld(); tick(1 / 60, true);
        const invKeep = { ...player.inv }, craftKeep = { ...app.craft }, heldKeep = player.heldItem, hbKeep = [...player.hotbar];
        app.craft.incubator = 1;
        const tryCombo = (eggId, extra) => {
          player.incubating = null;
          for (const s of OTHER_SERUMS) player.inv[s] = 0;
          player.inv.egg_dino = 1; player.inv.serum_rex = 1; player.inv[extra] = 1;
          const r = startIncubation(eggId);
          const wantEgg = HYBRID_INCUBATE.find((h) => h.id === eggId).egg;
          return r === true && !!player.incubating && player.incubating.egg === wantEgg
            && player.inv.egg_dino === 0 && player.inv.serum_rex === 0 && player.inv[extra] === 0;
        };
        const combos = [
          tryCombo('indominus', 'serum_raptor'), tryCombo('indoraptor', 'serum_carno'), tryCombo('scorpios', 'serum_trike'),
          tryCombo('indominus', 'serum_carno'), tryCombo('indoraptor', 'serum_trike'), tryCombo('scorpios', 'serum_raptor'),
        ];
        // 티렉스 혈청 없으면 어떤 알도 배양 불가 (필수) · 티렉스 혈청만 있고 다른 일반 혈청이 없어도 불가
        player.incubating = null;
        for (const s of OTHER_SERUMS) player.inv[s] = 0;
        player.inv.egg_dino = 1; player.inv.serum_rex = 0; player.inv.serum_carno = 1; player.inv.serum_trike = 1;
        const noRexBlocked = startIncubation('indominus') === false && startIncubation('indoraptor') === false && startIncubation('scorpios') === false && !player.incubating;
        player.inv.serum_rex = 1;
        for (const s of OTHER_SERUMS) player.inv[s] = 0;
        const rexOnlyBlocked = startIncubation('indominus') === false && startIncubation('indoraptor') === false && startIncubation('scorpios') === false && !player.incubating;
        // 하이브리드 혈청·serum_indo·serum_dino 는 세상에 없다 — 배양에 절대 못 들어간다
        const noHybridSerum = !('serum_indo' in ITEMS) && !('serum_dino' in ITEMS) && !('serum_indominus' in ITEMS) && !('serum_indoraptor' in ITEMS) && !('serum_scorpios' in ITEMS)
          && SERUM_IDS.every((sid) => !HYBRID_SPECIES.some((h) => sid.includes(h))) && !OTHER_SERUMS.includes('serum_rex');
        // UI: 티렉스 혈청(필수) 옆에 '다른 공룡 혈청' 1개를 함께 보여 준다
        player.incubating = null;
        for (const s of OTHER_SERUMS) player.inv[s] = 0;
        player.inv.egg_dino = 1; player.inv.serum_rex = 1; player.inv.serum_trike = 1;
        openCraft('incubator');
        const ut = dom.incubatorList.textContent.replace(/\s+/g, ' ');
        const btnStates = [...dom.incubatorList.querySelectorAll('button[data-incubate]')].map((b) => !b.disabled);
        const uiFlexOk = /트리케라톱스 혈청 1\/1/.test(ut) && /티렉스 혈청 1\/1/.test(ut) && /공룡알 1\/1/.test(ut) && /다른 공룡 혈청/.test(ut)
          && /랩터·카르노·트리케 등 일반 공룡 혈청 중 아무거나 1개/.test(ut) && btnStates.length === 3 && btnStates.every(Boolean);
        closeCraft();
        chk('hybrid-recipe-flexible-serum', combos.every(Boolean) && noRexBlocked && rexOnlyBlocked && noHybridSerum && uiFlexOk,
          `combos=${combos.join(',')} noRexBlocked=${noRexBlocked} rexOnlyBlocked=${rexOnlyBlocked} noHybridSerum=${noHybridSerum} uiFlex=${uiFlexOk} extras=${OTHER_SERUMS.length}`);
        player.incubating = null; player.inv = invKeep; app.craft = craftKeep; player.heldItem = heldKeep; player.hotbar = hbKeep; renderHotbar(); syncHeldItem();
      }
      {
        // 13c) 🛡️ 장착한 방어구·배낭이 저장 → 재로드 후에도 그대로 복원된다 (loadWorld가 d.equip을 읽던 버그 수정 검증)
        debug.newWorld(); tick(1 / 60, true);
        const invKeep = { ...player.inv }, equipKeep = { ...player.equip }, craftKeep = { ...app.craft };
        player.inv.leather_armor = 1; player.inv.iron_helm = 1; player.inv.explorer_pack = 1;
        const e1 = equipSlotItem('leather_armor'), e2 = equipSlotItem('iron_helm'), e3 = equipSlotItem('explorer_pack');
        const defS = playerDefense(), capS = bagCap();
        const savedE = saveWorld('selftest-equip');
        const rawE = readSave();
        const rawEquipOk = !!rawE && rawE.player && rawE.player.equip && rawE.player.equip.chest === 'leather_armor' && rawE.player.equip.helm === 'iron_helm' && rawE.player.equip.pack === 'explorer_pack';
        player.equip = { helm: null, chest: null, boots: null, pack: null }; refreshEquipVisual();
        const loadedE = loadWorld(); tick(1 / 60, true);
        const equipOk = loadedE && player.equip.chest === 'leather_armor' && player.equip.helm === 'iron_helm' && player.equip.pack === 'explorer_pack' && player.equip.boots === null;
        const statOk = playerDefense() === defS && bagCap() === capS && defS === 10 && capS === 120;
        chk('equip-save-load', e1 && e2 && e3 && savedE && rawEquipOk && equipOk && statOk,
          `def=${defS}→${playerDefense()} cap=${capS}→${bagCap()} rawEquip=${rawEquipOk} load=${loadedE} equip=${JSON.stringify(player.equip)}`);
        player.inv = invKeep; player.equip = equipKeep; app.craft = craftKeep; refreshEquipVisual(); updateInvHUD();
        if (app.craftOpen) renderCraft();
      }
      {
        // 13c-2) 20261226f: 🔨 3D 설치형 제작대(workbench) —
        //   휴대 제작(제작대 없이 wood3+stone2) → 손에 미니 제작대 3D 소품 → 빈 땅 탭으로 플레이어 앞 2.8m 설치 →
        //   원-원 충돌체 등록(통과 방지) → 원거리에서 고급 레시피 잠금(안내 토스트·배너·비활성 버튼) →
        //   근처(7m)에서 해금 → 제작대 탭(전체 메쉬 레이캐스트)으로 제작대 모드 해금 → 저장/복원(옛 세이브 호환) → 멀티 방송·수신
        debug.newWorld(); tick(1 / 60, true);
        closeCraft(); clearPlacedWorkbenches();
        const invKeep = { ...player.inv }, craftKeep = { ...app.craft }, heldKeep = player.heldItem, hbKeep = [...player.hotbar];
        let lockedOk = false, bannerLockedOk = false, craftBenchOk = false, held3dOk = false, placeOk = false, colliderOk = false;
        let farLockOk = false, farBannerOk = false, nearUnlockOk = false, nearCraftOk = false, tapHitOk = false, tapUnlockOk = false, tapCraftOk = false;
        let saveOk = false, restoreOk = false, legacyOk = false, netSendOk = false, netRecvOk = false, infoW = '';
        let wb = null;
        try {
          // 1) 제작대 없음 — 재료가 있어도 고급 레시피(인큐베이터)는 잠금 + 안내 토스트 + 패널 배너·비활성 버튼, 제작대 버튼은 맨 위에 활성
          player.inv.wood = 10; player.inv.stone = 10; player.inv.iron = 3; player.inv.crystal = 1; player.inv.amber = 1;
          player.hotbar = ['starter_rock']; player.heldItem = null; renderHotbar(); syncHeldItem();
          const incLockedRet = craftItem('incubator');
          lockedOk = incLockedRet === false && app.craft.incubator === 0 && dom.toast.textContent.includes(BENCH_LOCK_MSG) && player.inv.iron === 3;
          openCraft('craft');
          const bannerL = dom.craftList.querySelector('.wb-banner.locked');
          const wbBtnTop = dom.craftList.querySelector('.wb-banner button[data-craft="workbench"]');
          const lkBtn = dom.craftList.querySelector('button[data-locked="bench"]');
          const lockedRows = dom.craftList.querySelectorAll('.craft-item.locked').length;
          const bannerText = bannerL ? bannerL.textContent : '';
          bannerLockedOk = !!bannerL && bannerText.includes(BENCH_LOCK_MSG) && /제작대 만들기/.test(bannerText) && !!wbBtnTop && !wbBtnTop.disabled
            && !!lkBtn && lkBtn.disabled && lockedRows >= 10 && dom.craftList.firstElementChild === bannerL;
          closeCraft();
          // 2) 휴대 제작: 🪵 목재 3 + 🪨 돌 2 → 🔨 제작대 (핫바 빈 칸 자동 추가)
          const w0 = player.inv.wood, s0 = player.inv.stone;
          craftBenchOk = craftItem('workbench') === true && player.inv.workbench === 1 && player.inv.wood === w0 - 3 && player.inv.stone === s0 - 2
            && player.inv.starter_rock === 1 && player.hotbar.includes('workbench') && ITEMS.workbench.name === '제작대'; // 제작대 없이 휴대 메뉴에서도 제작 가능
          // 3) 오른손에 미니 제작대 3D 소품 — 핫바 슬롯 탭으로 들기
          const wbSlot = dom.hotbar.querySelector('.hb-slot[data-item="workbench"]');
          if (wbSlot) wbSlot.click();
          const wbMesh = explorer.heldMeshes.workbench;
          held3dOk = !!wbSlot && player.heldItem === 'workbench' && explorer.heldKind === 'workbench' && !!wbMesh && wbMesh.visible
            && wbMesh.children.length >= 8 && explorer.visibleHeldItems().join() === 'workbench' && wbMesh === explorer.heldGroup.children.find((c) => c.userData.heldKind === 'workbench');
          // 4) 땅 탭 → 플레이어 앞 2.6~3.0m 지면에 3D 블록 제작대 설치 (설치한 사람이 끼지 않는 거리)
          app.camPitch = 0.27; app.camFollowPause = 0;
          const rectW = dom.scene.getBoundingClientRect();
          for (let k = 0; k < 6 && !wb; k++) {
            const ang = player.yaw + k * 0.9;
            const gp = findLandNear(player.pos.x + Math.sin(ang) * 4.5, player.pos.z + Math.cos(ang) * 4.5, 12);
            player.yaw = Math.atan2(gp.x - player.pos.x, gp.z - player.pos.z);
            app.camYaw = player.yaw;
            updateCamera(0.016, true); tick(1 / 60, true); camera.updateMatrixWorld();
            const v = new THREE.Vector3(gp.x, heightAt(gp.x, gp.z) + 0.2, gp.z).project(camera);
            const cx = (v.x * 0.5 + 0.5) * rectW.width + rectW.left, cy = (-v.y * 0.5 + 0.5) * rectW.height + rectW.top;
            if (tryPlaceHeldWorkbenchAt(cx, cy)) wb = placedWorkbenches[0] || null;
          }
          const dP = wb ? Math.hypot(wb.x - player.pos.x, wb.z - player.pos.z) : -1;
          placeOk = !!wb && placedWorkbenches.length === 1 && player.inv.workbench === 0 && wb.mesh.parent === scene && wb.group.children.length >= 20
            && dP >= 2.5 && dP <= 3.1 && Math.abs(wb.y - heightAt(wb.x, wb.z)) < 0.01 && player.heldItem === null && /제작대 설치/.test(dom.toast.textContent);
          // 5) 원-원 충돌체 등록(world.colliders + 공간 해시 그리드) — 안으로 못 들어가고 걸어가도 막힌다
          if (wb) {
            const rr = WORKBENCH_COLL_R + walkCollR;
            const probe = { x: wb.x + 0.5, z: wb.z };
            resolveObstacles(probe, walkCollR);
            const pushedOut = Math.hypot(probe.x - wb.x, probe.z - wb.z) >= rr - 0.06;
            // 플레이어를 제작대 쪽으로 걷게 해서 최소 거리가 rr 밑으로 내려가지 않는지 확인
            const posBefore = player.pos.clone();
            app.camYaw = yawTo(player.pos.x, player.pos.z, wb.x, wb.z); app.camFollowPause = 0; app.camYaw = player.yaw;
            app.debugInput = { x: 0, y: 1 };
            let minD = 1e9;
            for (let i = 0; i < 55; i++) { tick(1 / 60, true); minD = Math.min(minD, Math.hypot(player.pos.x - wb.x, player.pos.z - wb.z)); }
            app.debugInput = null;
            const endD = Math.hypot(player.pos.x - wb.x, player.pos.z - wb.z);
            player.pos.copy(posBefore); tick(1 / 60, true);
            colliderOk = world.colliders.includes(wb.collider) && wb.collider.kind === 'workbench' && wb.collider.active === true && wb.collider.r === WORKBENCH_COLL_R
              && isFreeSpot(wb.x, wb.z, walkCollR) === false && dP >= rr - 0.01 && pushedOut && minD >= rr - 0.08 && endD >= rr - 0.08 && endD < dP - 0.4;
            infoW += ` walkEnd=${endD.toFixed(2)} minD=${minD.toFixed(2)} rr=${rr.toFixed(2)}`;
          }
          // 6) 원거리(40m 밖): 제작대 해금 꺼짐 — 고급 레시피(안장)는 다시 잠기고, 생존 기초템(돌도끼)은 휴대 제작 가능
          if (wb) {
            const far = findLandNear(wb.x + 40, wb.z + 8, 40);
            debug.teleport(far.x, far.z, 0); tick(1 / 60, true);
            player.inv.wood = 8; player.inv.stone = 8;
            app.craft.saddle = 0; app.craft.axe = 0;
            const bsFar = benchState();
            const saddleLocked = craftItem('saddle');
            const saddleToast = dom.toast.textContent;
            farLockOk = bsFar.unlocked === false && saddleLocked === false && app.craft.saddle === 0 && saddleToast.includes(BENCH_LOCK_MSG) && Math.hypot(player.pos.x - wb.x, player.pos.z - wb.z) > 30;
            const axeFree = craftItem('axe'); // 돌도끼는 제작대 없이도 휴대 제작 가능
            openCraft('craft');
            const farBanner = dom.craftList.querySelector('.wb-banner.locked');
            const farLockBtn = dom.craftList.querySelector('button[data-locked="bench"]');
            farBannerOk = axeFree === true && app.craft.axe === 1 && !!farBanner && !!farLockBtn && farLockBtn.disabled && !dom.craftList.querySelector('.wb-banner.unlocked');
            closeCraft();
            // 7) 제작대 7m 이내에서 상단 🔨로 열기 → 근처 제작대 자동 해금 → 고급 레시피(인큐베이터) 버튼 활성·제작 성공
            const nearQ = findLandNear(wb.x + 4.2, wb.z + 1.2, 14);
            debug.teleport(nearQ.x, nearQ.z, yawTo(nearQ.x, nearQ.z, wb.x, wb.z)); tick(1 / 60, true);
            const dNear = Math.hypot(player.pos.x - wb.x, player.pos.z - wb.z);
            player.inv.iron = 3; player.inv.crystal = 1; player.inv.amber = 1; player.inv.wood = 8; player.inv.stone = 8; app.craft.incubator = 0;
            const bsNear = benchState();
            openCraft('craft');
            const nearBanner = dom.craftList.querySelector('.wb-banner.unlocked');
            const incBtn = dom.craftList.querySelector('button[data-craft="incubator"]');
            nearUnlockOk = dNear <= WORKBENCH_RANGE && bsNear.unlocked === true && bsNear.via === 'near' && app.craftBenchId === null
              && !!nearBanner && !dom.craftList.querySelector('.wb-banner.locked') && !!incBtn && !incBtn.disabled;
            if (incBtn) incBtn.click();
            nearCraftOk = app.craft.incubator === 1 && hasIncubator();
            closeCraft();
            // 8) 설치된 3D 제작대를 탭(전체 메쉬 레이캐스트) → 제작대 모드로 🔨 패널 열림 → 안장을 버튼으로 제작
            const tapQ = findLandNear(wb.x + 4.6, wb.z - 1.6, 14);
            debug.teleport(tapQ.x, tapQ.z, yawTo(tapQ.x, tapQ.z, wb.x, wb.z));
            app.camYaw = player.yaw; app.camPitch = 0.27; app.camFollowPause = 0;
            updateCamera(0.016, true); tick(1 / 60, true); camera.updateMatrixWorld();
            const wv = new THREE.Vector3(wb.x, wb.y + 1.0, wb.z).project(camera);
            const wSx = (wv.x * 0.5 + 0.5) * rectW.width + rectW.left, wSy = (-wv.y * 0.5 + 0.5) * rectW.height + rectW.top;
            const wHit = pickAt(wSx, wSy);
            tapHitOk = !!wHit && wHit.kind === 'workbench' && wHit.wb === wb;
            if (wHit && wHit.kind === 'workbench') onTapTarget(wHit);
            const tapBanner = dom.craftList.querySelector('.wb-banner.unlocked');
            tapUnlockOk = app.craftOpen && !dom.craftPanel.classList.contains('hidden') && app.craftBenchId === wb.uid
              && benchState().via === 'tap' && !!tapBanner && !dom.craftList.querySelector('.wb-banner.locked');
            player.inv.wood = 8; player.inv.stone = 8; app.craft.saddle = 0;
            renderCraft();
            const sdlBtn = dom.craftList.querySelector('button[data-craft="saddle"]');
            if (sdlBtn) sdlBtn.click();
            tapCraftOk = app.craft.saddle === 1 && dom.toast.textContent.includes('안장');
            closeCraft();
            // 9) 저장/복원 — placedWorkbenches가 localStorage에 들어가고 loadWorld에서 3D·충돌체까지 돌아온다
            player.inv.workbench = 0;
            const savedW = saveWorld('selftest-workbench');
            const rawW = readSave();
            const rawWbOk = !!rawW && Array.isArray(rawW.placedWorkbenches) && rawW.placedWorkbenches.length === 1
              && Math.abs(rawW.placedWorkbenches[0].x - wb.x) < 0.01 && Math.abs(rawW.placedWorkbenches[0].z - wb.z) < 0.01;
            clearPlacedWorkbenches();
            const clearedOk = placedWorkbenches.length === 0 && !world.colliders.includes(wb.collider) && isFreeSpot(wb.x, wb.z, walkCollR) === true;
            const loadedW = loadWorld(); tick(1 / 60, true);
            const wb2 = placedWorkbenches[0] || null;
            const restoredOk = !!wb2 && Math.abs(wb2.x - wb.x) < 0.01 && Math.abs(wb2.z - wb.z) < 0.01 && wb2.mesh.parent === scene
              && world.colliders.includes(wb2.collider) && wb2.collider.active === true && isFreeSpot(wb2.x, wb2.z, walkCollR) === false
              && wb2.mesh.getObjectByProperty('type', 'Mesh') !== undefined;
            saveOk = savedW && rawWbOk && clearedOk;
            restoreOk = loadedW && restoredOk;
            // 옛 세이브(placedWorkbenches 필드 없음)도 에러 없이 []로 처리
            const oldRaw = readSave();
            if (oldRaw) { delete oldRaw.placedWorkbenches; try { localStorage.setItem(SAVE_KEY, JSON.stringify(oldRaw)); } catch { /* ignore */ } }
            const legacyLoaded = loadWorld(); tick(1 / 60, true);
            legacyOk = legacyLoaded === true && placedWorkbenches.length === 0 && oldRaw && !('placedWorkbenches' in oldRaw);
            // 10) 멀티 방송·수신 — 방에 있을 때 설치하면 workbench_placed 이벤트 방송, 받으면 3D 제작대 표시 + 토스트
            if (wb2) {
              const prevRoom = net.room, prevPublish = net._publish;
              const sent = [];
              try {
                net.room = 'WBT1';
                net._publish = (obj) => { sent.push(obj); return true; };
                const spotQ = findLandNear(player.pos.x - Math.sin(player.yaw) * 2.8, player.pos.z - Math.cos(player.yaw) * 2.8, 14);
                let spot = workbenchSpotFree(spotQ.x, spotQ.z) ? spotQ : null;
                if (!spot) {
                  for (let k = 0; k < 24 && !spot; k++) {
                    const a = (k / 24) * TAU;
                    const tx = player.pos.x + Math.cos(a) * 2.8, tz = player.pos.z + Math.sin(a) * 2.8;
                    if (workbenchSpotFree(tx, tz)) spot = { x: tx, z: tz };
                  }
                }
                player.inv.workbench = 1;
                player.heldItem = 'workbench'; syncHeldItem();
                const wb3 = spot ? placeHeldWorkbenchAt(spot.x, spot.z, { rot: 0.4 }) : null;
                netSendOk = !!wb3 && sent.some((o) => o.t === 'workbench_placed' && o.name === net.name
                  && Math.abs(o.x - Math.round(wb3.x * 10) / 10) < 0.11 && Math.abs(o.z - Math.round(wb3.z * 10) / 10) < 0.11);
                const before = placedWorkbenches.length;
                const rx = (wb3 ? wb3.x : player.pos.x) + 3.4, rz = (wb3 ? wb3.z : player.pos.z) - 2.2;
                const evJson = JSON.stringify({ t: 'workbench_placed', x: rx, z: rz, name: '지우' });
                net._onMessage(`${TOPIC_ROOT}WBT1/peerw1`, evJson);
                const recvWb = placedWorkbenches[placedWorkbenches.length - 1];
                const recvOk = placedWorkbenches.length === before + 1 && !!recvWb && recvWb.remote === true && recvWb.mesh.parent === scene
                  && Math.abs(recvWb.x - rx) < 0.11 && Math.abs(recvWb.z - rz) < 0.11 && !!recvWb.collider && world.colliders.includes(recvWb.collider)
                  && recvWb.collider.kind === 'workbench' && /🔨 지우 님이 제작대를 설치했어!/.test(dom.toast.textContent);
                net._onMessage(`${TOPIC_ROOT}WBT1/peerw1`, evJson); // 같은 자리 중복 이벤트는 무시
                const dupIgnored = placedWorkbenches.length === before + 1;
                saveWorld('selftest-wb-net');
                const rawN = readSave();
                const remoteExcluded = !!rawN && Array.isArray(rawN.placedWorkbenches) && rawN.placedWorkbenches.every((e) => Math.hypot(e.x - rx, e.z - rz) > 0.4);
                netRecvOk = recvOk && dupIgnored && remoteExcluded;
                infoW += ` netSent=${sent.map((o) => o.t).join(',')} dup=${dupIgnored} remoteExcl=${remoteExcluded}`;
              } finally {
                net._publish = prevPublish; net.room = prevRoom;
                if (prevRoom == null) { net.running = false; net.status = 'solo'; }
              }
            }
          }
          infoW = `locked=${lockedOk} banner=${bannerLockedOk} craft=${craftBenchOk} held=${held3dOk} place=${placeOk}(${wb ? `${wb.x.toFixed(1)},${wb.z.toFixed(1)} d=${Math.hypot(wb.x - player.pos.x, wb.z - player.pos.z).toFixed(1)}` : 'none'}) coll=${colliderOk} far=${farLockOk}/${farBannerOk} near=${nearUnlockOk}/${nearCraftOk} tap=${tapHitOk}/${tapUnlockOk}/${tapCraftOk} save=${saveOk}/${restoreOk} legacy=${legacyOk} net=${netSendOk}/${netRecvOk} |` + infoW;
        } catch (err) {
          infoW = 'exception ' + ((err && err.message) || err) + ' ' + infoW;
        } finally {
          closeCraft(); clearPlacedWorkbenches();
          player.inv = invKeep; app.craft = { ...craftKeep }; player.heldItem = heldKeep; player.hotbar = hbKeep;
          renderHotbar(); refreshEquipVisual(); updateInvHUD(); syncHeldItem();
        }
        chk('workbench-craft-place-use', lockedOk && bannerLockedOk && craftBenchOk && held3dOk && placeOk && colliderOk && farLockOk && farBannerOk
          && nearUnlockOk && nearCraftOk && tapHitOk && tapUnlockOk && tapCraftOk && saveOk && restoreOk && legacyOk && netSendOk && netRecvOk, infoW);
      }
      {
        // 13c-3) 20261227a: 📜 제작·가방·인큐베이터 패널 안 목록 스크롤
        //   — 전역 touchmove 차단 리스너가 모달 내부 스크롤을 defaultPrevented 하지 않고, 스크롤 컨테이너의 touch-action이 none이 아니며,
        //     잠금/해금 제작 탭에서 목록이 실제로 맨 아래 레시피 카드까지 내려간다 (sticky 배너 제거로 배너가 목록을 가리지 않음)
        debug.newWorld(); tick(1 / 60, true);
        closeCraft(); clearPlacedWorkbenches();
        const invKeepS = { ...player.inv }, craftKeepS = { ...app.craft }, tabKeepS = app.craftTab;
        const fireTouchMove = (el) => {
          let ev = null;
          try {
            if (typeof TouchEvent === 'function' && typeof Touch === 'function') {
              const touch = new Touch({ identifier: 7, target: el, clientX: 40, clientY: 300 });
              ev = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch] });
            }
          } catch { ev = null; }
          if (!ev) { ev = new Event('touchmove', { bubbles: true, cancelable: true }); ev.touches = [{ identifier: 7, clientX: 40, clientY: 300 }]; }
          el.dispatchEvent(ev);
          return ev.defaultPrevented;
        };
        const canScrollToBottom = (list) => {
          const scrollable = list.scrollHeight > list.clientHeight + 1;
          list.scrollTop = 0;
          const topMax = list.scrollHeight - list.clientHeight;
          list.scrollTop = list.scrollHeight;
          const after = list.scrollTop;
          const lr = list.getBoundingClientRect();
          const items = list.querySelectorAll('.craft-item');
          const last = items[items.length - 1] || null;
          const ir = last ? last.getBoundingClientRect() : null;
          const lastVisible = !!ir && ir.bottom <= lr.bottom + 2 && ir.bottom > lr.top && ir.top >= lr.top - 6;
          list.scrollTop = Math.floor(topMax / 2);
          const mid = list.scrollTop;
          list.scrollTop = after;
          return { scrollable, topMax, after, mid, lastVisible };
        };
        let lockedOk = false, unlockedOk = false, bagOk = false, incOk = false, blockOk = false, infoS = '';
        try {
          // 1) 잠금 상태(제작대 없음) 제작 탭 — 배너가 첫 요소이고 목록이 맨 아래까지 스크롤된다
          player.inv.wood = 0; player.inv.stone = 0;
          app.craftBenchId = null;
          openCraft('craft');
          const CL = dom.craftList;
          const taL = getComputedStyle(CL).touchAction;
          const bannerL = CL.querySelector('.wb-banner.locked');
          const firstIsBanner = !!bannerL && CL.firstElementChild === bannerL;
          const stickyNow = bannerL ? getComputedStyle(bannerL).position : '';
          const s1 = canScrollToBottom(CL);
          const moveLocked = fireTouchMove(CL.querySelector('.craft-item') || CL);
          const wheelLocked = (() => { const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 }); (CL.querySelector('.craft-item') || CL).dispatchEvent(ev); return ev.defaultPrevented; })();
          lockedOk = !!bannerL && stickyNow !== 'sticky' && s1.scrollable && s1.after > 0 && s1.after >= s1.topMax - 2 && s1.mid > 0 && s1.lastVisible
            && taL !== 'none' && /pan-y|manipulation|auto/.test(taL) && moveLocked === false && wheelLocked === false;
          infoS += `locked{banner=${!!bannerL}/${stickyNow} scrollable=${s1.scrollable} max=${s1.topMax} after=${Math.round(s1.after)} mid=${Math.round(s1.mid)} lastInView=${s1.lastVisible} ta=${taL} movePrevented=${moveLocked} wheelPrevented=${wheelLocked}} `;
          closeCraft();
          // 2) 해금 상태(가까이 제작대 설치) 제작 탭
          const wbS = benchNearForTest();
          openCraft('craft');
          const bannerU = CL.querySelector('.wb-banner.unlocked');
          const taU = getComputedStyle(CL).touchAction;
          const s2 = canScrollToBottom(CL);
          const moveUnlocked = fireTouchMove(CL.querySelector('.craft-item') || CL);
          unlockedOk = !!wbS && !!bannerU && s2.scrollable && s2.after > 0 && s2.after >= s2.topMax - 2 && s2.mid > 0 && s2.lastVisible && taU !== 'none' && moveUnlocked === false;
          infoS += `unlocked{banner=${!!bannerU} scrollable=${s2.scrollable} max=${s2.topMax} after=${Math.round(s2.after)} lastInView=${s2.lastVisible} ta=${taU} movePrevented=${moveUnlocked}} `;
          closeCraft();
          // 3) 가방 탭 — touch-action pan-y + 터치 드래그 통과 + 넘치면 맨 아래까지 이동
          openCraft('bag');
          const BL = dom.bagList;
          const taB = getComputedStyle(BL).touchAction, ovB = getComputedStyle(BL).overflowY;
          const bScrollable = BL.scrollHeight > BL.clientHeight + 1;
          BL.scrollTop = 0; BL.scrollTop = BL.scrollHeight;
          const bAfter = BL.scrollTop;
          const moveBag = fireTouchMove(BL.querySelector('.bag-cell') || BL);
          bagOk = taB !== 'none' && /auto|scroll/.test(ovB) && /pan-y|manipulation|auto/.test(taB) && moveBag === false && (!bScrollable || bAfter > 0);
          infoS += `bag{scrollable=${bScrollable} sch=${BL.scrollHeight}/${BL.clientHeight} after=${Math.round(bAfter)} ta=${taB} movePrevented=${moveBag}} `;
          closeCraft();
          // 4) 인큐베이터 탭 — touch-action pan-y + 터치 드래그 통과
          openCraft('incubator');
          const IL = dom.incubatorList;
          const taI = getComputedStyle(IL).touchAction, ovI = getComputedStyle(IL).overflowY;
          const iScrollable = IL.scrollHeight > IL.clientHeight + 1;
          IL.scrollTop = 0; IL.scrollTop = IL.scrollHeight;
          const iAfter = IL.scrollTop;
          const moveInc = fireTouchMove(IL.firstElementChild || IL);
          incOk = taI !== 'none' && /auto|scroll/.test(ovI) && /pan-y|manipulation|auto/.test(taI) && moveInc === false && (!iScrollable || iAfter > 0);
          infoS += `inc{scrollable=${iScrollable} sch=${IL.scrollHeight}/${IL.clientHeight} after=${Math.round(iAfter)} ta=${taI} movePrevented=${moveInc}} `;
          closeCraft();
          // 5) 게임 화면(#scene) 터치 드래그는 여전히 차단된다
          blockOk = fireTouchMove(dom.scene) === true;
          infoS += `sceneBlocked=${blockOk}`;
        } catch (err) {
          infoS += ' exception ' + ((err && err.message) || err);
        } finally {
          closeCraft(); clearPlacedWorkbenches();
          player.inv = invKeepS; app.craft = craftKeepS; app.craftTab = tabKeepS;
          renderHotbar(); updateInvHUD();
        }
        chk('craft-panel-scroll', lockedOk && unlockedOk && bagOk && incOk && blockOk, infoS);
      }
      {
        // 13d) 20261226b: 안장 티어(1~4) — 강한 공룡일수록 더 멋있는 안장 (하이브리드는 항상 4)
        const tierOf = (id) => { try { const r = buildDino(id); return (r.saddle && r.saddle.userData && r.saddle.userData.saddleTier) || r.saddleTier || 0; } catch { return -1; } };
        const tComp = tierOf('compy'), tRaptor = tierOf('raptor'), tTrike = tierOf('trike'), tAnky = tierOf('anky'), tRex = tierOf('rex'), tIndo = tierOf('indominus');
        chk('saddle-tiers', tComp === 1 && tRaptor === 1 && tTrike === 2 && tAnky === 3 && tRex === 4 && tIndo === 4 && tComp < tTrike && tTrike < tAnky && tAnky < tRex,
          `compy=${tComp} raptor=${tRaptor} trike=${tTrike} anky=${tAnky} rex=${tRex} indominus=${tIndo}`);
      }
      {
        // 13e) 20261226b: 나무(잎·줄기)·바위(옆면 등) 전체 메쉬 어느 부위를 탭해도 그 채집 노드로 잡힌다
        debug.newWorld(); tick(1 / 60, true);
        const treeN = nodes.find((n) => n.alive && n.kind === 'tree' && n.starter) || nodes.find((n) => n.alive && n.kind === 'tree');
        const rockN = nodes.find((n) => n.alive && n.kind === 'rock' && n.starter) || nodes.find((n) => n.alive && n.kind === 'rock');
        const taggedAll = (n) => { let total = 0, tagged = 0; n.group.traverse((o) => { if (o.isMesh) { total++; if (o.userData && o.userData.harvestNode === n) tagged++; } }); return total > 0 && tagged === total; };
        const partPoint = (n, mode) => {
          n.group.updateWorldMatrix(true, true);
          const p = new THREE.Vector3(); let best = null, bestVal = -1e9;
          n.group.traverse((o) => {
            if (!o.isMesh) return;
            o.getWorldPosition(p);
            const val = mode === 'top' ? p.y : Math.hypot(p.x - n.x, p.z - n.z);
            if (val > bestVal) { bestVal = val; best = p.clone(); }
          });
          return best;
        };
        const tapAtWorld = (n, wp) => {
          // 실제 탭 판정과 같은 pickAt을 쓰되, 화면 밖 문제를 피하도록 카메라를 그 지점 정면으로 잠깐 고정
          const prevPos = camera.position.clone(), prevQ = camera.quaternion.clone();
          const rect = dom.scene.getBoundingClientRect();
          let hit = null;
          for (let k = 0; k < 4 && !(hit && hit.kind === 'node' && hit.n === n); k++) {
            const a = k * (Math.PI / 2) + 0.6;
            const cx = wp.x + Math.cos(a) * 6.5, cz = wp.z + Math.sin(a) * 6.5;
            const cy = Math.max(heightAt(cx, cz), WORLD.waterY + 0.5) + 2.4;
            camera.position.set(cx, cy, cz); camera.lookAt(wp); camera.updateMatrixWorld(true);
            const v = wp.clone().project(camera);
            const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left, sy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
            hit = pickAt(sx, sy);
          }
          camera.position.copy(prevPos); camera.quaternion.copy(prevQ); camera.updateMatrixWorld(true);
          return hit;
        };
        let treeHit = null, rockHit = null, treePart = null, rockPart = null, treeChop = false, rockChop = false;
        if (treeN) {
          treePart = partPoint(treeN, 'top');
          debug.teleport(treeN.x + 2.2, treeN.z + 2.2, 0); tick(1 / 60, true);
          treeHit = tapAtWorld(treeN, treePart);
          if (treeHit && treeHit.kind === 'node' && treeHit.n === treeN) {
            player.inv.starter_rock = 1;
            player.heldItem = 'starter_rock'; syncHeldItem();
            debug.teleport(treeN.x + 2.2, treeN.z + 2.2, 0);
            const hp0 = treeN.hp; onTapTarget(treeHit); treeChop = treeN.hp < hp0;
          }
        }
        if (rockN) {
          rockPart = partPoint(rockN, 'side');
          debug.teleport(rockN.x + 2.2, rockN.z + 2.2, 0); tick(1 / 60, true);
          rockHit = tapAtWorld(rockN, rockPart);
          if (rockHit && rockHit.kind === 'node' && rockHit.n === rockN) {
            player.heldItem = 'starter_rock'; syncHeldItem();
            debug.teleport(rockN.x + 2.2, rockN.z + 2.2, 0);
            const hp0 = rockN.hp; onTapTarget(rockHit); rockChop = rockN.hp < hp0;
          }
        }
        player.heldItem = null; syncHeldItem();
        chk('node-any-part-tap', !!treeN && !!rockN && taggedAll(treeN) && taggedAll(rockN)
          && !!treeHit && treeHit.kind === 'node' && treeHit.n === treeN
          && !!rockHit && rockHit.kind === 'node' && rockHit.n === rockN && treeChop && rockChop,
          `treeTagged=${treeN ? taggedAll(treeN) : false} rockTagged=${rockN ? taggedAll(rockN) : false} treeHit=${treeHit ? treeHit.kind + (treeHit.n === treeN ? '✓' : '✗') : 'none'} topY=${treePart ? treePart.y.toFixed(1) : '-'} rockHit=${rockHit ? rockHit.kind + (rockHit.n === rockN ? '✓' : '✗') : 'none'} chop=${treeChop}/${rockChop}`);
      }

      {
        // 14a) 20261226c: 👥 멀티 — 멀티 버튼/모달 열기 · 방 코드 생성 · 상태 전환(솔로→연결 중→방 XXXX·N명 접속→솔로)
        //      실제 네트워크 없이 가짜 WebSocket을 주입해 MQTT CONNECT/CONNACK/PUBLISH 패킷 경로를 그대로 검증
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const realWS = net.WebSocketImpl;
        const prevName = net.name, prevTimeout = net.connectTimeoutMs, prevBrokers = net.brokers;
        const prevNameSaved = (() => { try { return localStorage.getItem(MULTI_NAME_KEY); } catch { return null; } })();
        class FakeWS {
          constructor(url, proto) {
            this.url = url; this.protocols = proto; this.binaryType = ''; this.readyState = 0; this.closed = false; this.sent = [];
            FakeWS.created.push(this);
            this._t = setTimeout(() => { if (this.closed) return; this.readyState = 1; this.onopen && this.onopen({}); }, 4);
          }
          send(data) {
            const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
            this.sent.push(u8);
            if ((u8[0] >> 4) === 1) setTimeout(() => { if (this.closed || this.readyState !== 1) return; this.onmessage && this.onmessage({ data: new Uint8Array([0x20, 0x02, 0x00, 0x00]).buffer }); }, 4);
          }
          deliver(topic, text) {
            const tb = new TextEncoder().encode(topic), pb = new TextEncoder().encode(text);
            const body = [tb.length >> 8, tb.length & 0xff, ...tb, ...pb];
            const len = []; let n = body.length;
            do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 0x80; len.push(b); } while (n > 0);
            this.onmessage && this.onmessage({ data: new Uint8Array([0x30, ...len, ...body]).buffer });
          }
          close() { if (this.closed) return; this.closed = true; this.readyState = 3; clearTimeout(this._t); setTimeout(() => { this.onclose && this.onclose({}); }, 1); }
        }
        FakeWS.created = [];
        let roomCode = '', link = '';
        try {
          if (app.screen !== 'play') debug.start();
          debug.setManual(true);
          if (net.room) net.leave();
          closeMulti(); closeCraft(); closeParty();
          net.WebSocketImpl = FakeWS; net.brokers = null; net.connectTimeoutMs = 6000;
          debug.newWorld(); tick(1 / 60, true);
          // 버튼 구성: 시작 화면 ▶ 플레이 / 🌍 내 월드 그대로 + 👥 멀티 추가 · HUD 상단 👥 버튼
          const bs = document.getElementById('btn-start'), bw = document.getElementById('btn-world'), bm = document.getElementById('btn-multi');
          const bh = document.getElementById('btn-multi-hud');
          const startBtnOk = !!bs && !!bw && !!bm && /멀티/.test(bm.textContent) && /👥/.test(bm.textContent) && /플레이/.test(bs.textContent) && /내 월드/.test(bw.textContent);
          const hudOk = !!bh && bh.closest('#top-right') !== null && !!document.getElementById('net-count') && /👥/.test(bh.textContent);
          const brandOk = parseInt(getComputedStyle(dom.multiPanel).zIndex || '0', 10) > parseInt(getComputedStyle(dom.start).zIndex || '0', 10);
          // 1) 시작 화면 👥 멀티 버튼으로 모달 열기 (닉네임 기본값 채워짐 · 솔로 상태 표시)
          if (dom.btnMultiStart) dom.btnMultiStart.click();
          const openByStart = multiOpen && !dom.multiPanel.classList.contains('hidden') && !!dom.multiName && dom.multiName.value.length > 0 && dom.multiStatus.textContent === '솔로 플레이 중' && dom.multiDot.classList.contains('solo');
          closeMulti();
          const closedOk = !multiOpen && dom.multiPanel.classList.contains('hidden');
          // 2) HUD 👥 버튼으로 모달 열기
          if (dom.btnMultiHud) dom.btnMultiHud.click();
          const openByHud = multiOpen && !dom.multiPanel.classList.contains('hidden');
          const modalOk = openByStart && closedOk && openByHud;
          // 3) 닉네임 입력 → 방 만들기 → 4자리 영문/숫자 코드 · 연결 중 → 연결됨 · 초대 링크
          dom.multiName.value = '테스터';
          dom.multiCreate.click();
          roomCode = net.room || '';
          const codeShape = /^[A-Z0-9]{4}$/.test(roomCode) && roomCode === dom.multiCode.textContent;
          const connectingUi = net.status === 'connecting' && dom.multiStatus.textContent === `방 ${roomCode} · 연결 중…` && !dom.multiRoomCard.classList.contains('hidden')
            && dom.multiSoloBox.classList.contains('hidden') && !dom.netCount.classList.contains('hidden') && dom.netCount.textContent === '1' && !dom.emojiBar.classList.contains('hidden');
          await sleep(80);
          const onlineUi = net.status === 'online' && net.connected === true && dom.multiStatus.textContent === `방 ${roomCode} · 1명 접속`
            && dom.multiDot.classList.contains('online') && dom.btnMultiHud.classList.contains('live');
          link = dom.multiLink.value || '';
          const linkOk = link.includes(`v=${APP_VERSION}`) && link.includes(`room=${roomCode}`) && link === inviteLink(roomCode) && /^https?:\/\//.test(link); // 20261227a: 버전 문자열 하드코딩 제거 — APP_VERSION을 따라간다
          const copyBtnOk = !!dom.multiCopy && /링크 복사/.test(dom.multiCopy.textContent);
          const roomOk = codeShape && connectingUi && onlineUi && linkOk && copyBtnOk && net.name === '테스터';
          // 4) 같은 방에 친구가 들어온 상황(실제 MQTT PUBLISH 패킷을 소켓에 전달) → 2명 접속 · 배지 2 · 참가자 칩
          const ws1 = FakeWS.created[FakeWS.created.length - 1];
          ws1.deliver(`${TOPIC_ROOT}${roomCode}/peerx1`, JSON.stringify({ t: 'hi', id: 'peerx1', name: '지우', color: '#5fc8ff', at: Date.now() }));
          const chips = [...dom.multiPeers.querySelectorAll('.multi-peer')].map((e) => e.textContent);
          const peerOk = net.peers.size === 1 && dom.multiStatus.textContent === `방 ${roomCode} · 2명 접속` && dom.netCount.textContent === '2'
            && chips.some((c) => c.includes('지우')) && chips.some((c) => c.includes('나'));
          // 5) 나가기 → 솔로 복귀 UI
          dom.multiLeave.click();
          const leaveOk = net.room === null && net.status === 'solo' && dom.multiStatus.textContent === '솔로 플레이 중'
            && !dom.multiSoloBox.classList.contains('hidden') && dom.multiRoomCard.classList.contains('hidden')
            && dom.netCount.classList.contains('hidden') && dom.emojiBar.classList.contains('hidden') && net.peers.size === 0;
          // 6) 코드 입력 입장(소문자 → 대문자 정규화) + 잘못된 코드 거절
          dom.multiRoomInput.value = 'zz';
          dom.multiJoin.click();
          const badCodeOk = net.room === null && /4자리/.test(dom.toast.textContent) && net.status === 'solo';
          dom.multiRoomInput.value = 'ab12';
          dom.multiJoin.click();
          await sleep(80);
          const joinOk = net.room === 'AB12' && net.status === 'online' && dom.multiStatus.textContent === '방 AB12 · 1명 접속' && dom.multiCode.textContent === 'AB12';
          dom.multiLeave.click();
          dom.multiClose.click();
          const endClosed = !multiOpen && dom.multiPanel.classList.contains('hidden');
          chk('multiplayer-room-ui', startBtnOk && hudOk && brandOk && modalOk && roomOk && peerOk && leaveOk && badCodeOk && joinOk && endClosed,
            `startBtn=${startBtnOk} hud=${hudOk} z=${brandOk} modal=${modalOk} room=${roomOk} (code=${roomCode} name=${net.name}) peer=${peerOk} leave=${leaveOk} badCode=${badCodeOk} join=${joinOk} closed=${endClosed} link=${link}`);
        } catch (err) {
          chk('multiplayer-room-ui', false, 'exception ' + ((err && err.message) || err));
        } finally {
          try { net.leave(); } catch { /* ignore */ }
          net.WebSocketImpl = realWS; net.connectTimeoutMs = prevTimeout; net.brokers = prevBrokers;
          if (prevName) net.name = prevName;
          try { if (prevNameSaved === null) localStorage.removeItem(MULTI_NAME_KEY); else localStorage.setItem(MULTI_NAME_KEY, prevNameSaved); } catch { /* ignore */ }
          closeMulti(); renderMultiUI();
        }
      }
      {
        // 14b) 20261226c: 브로커 폴백 — 첫 브로커가 응답 없이 멈춰도 정해진 시간 뒤 다음 브로커로 넘어가고,
        //      재연결로 소켓이 교체(새 시도)돼도 새 시도의 폴백 타이머가 살아서 다음 브로커로 넘어간다
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const realWS = net.WebSocketImpl, realTimeout = net.connectTimeoutMs, realBrokers = net.brokers;
        const prevName = net.name;
        const created = [];
        let phase = 'hang';
        class HybridWS {
          constructor(url) {
            this.url = url; this.readyState = 0; this.closed = false; created.push(this);
            if (phase === 'ok') this._t = setTimeout(() => { if (this.closed) return; this.readyState = 1; this.onopen && this.onopen({}); }, 4);
          }
          send(data) {
            const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
            if (phase !== 'ok') return;
            if ((u8[0] >> 4) === 1) setTimeout(() => { if (this.closed || this.readyState !== 1) return; this.onmessage && this.onmessage({ data: new Uint8Array([0x20, 0x02, 0x00, 0x00]).buffer }); }, 4);
          }
          close() { if (this.closed) return; this.closed = true; this.readyState = 3; clearTimeout(this._t); }
        }
        let infoB = '';
        try {
          if (net.room) net.leave();
          net.WebSocketImpl = HybridWS; net.connectTimeoutMs = 70;
          net.brokers = ['wss://a.test/mqtt', 'wss://b.test/mqtt', 'wss://c.test/mqtt'];
          phase = 'hang';
          net.joinRoom({ room: 'FALL', name: prevName || '폴백' });
          await sleep(20);
          const a1 = net.currentUrl === 'wss://a.test/mqtt' && net.status === 'connecting' && net.connected === false && net.debugInfo().fallbackActive === true;
          const att0 = net.attempt;
          net._openBroker(net.brokerIdx); // 재연결이 새 소켓으로 교체하는 상황
          await sleep(15);
          const a2 = net.attempt === att0 + 1 && net.debugInfo().fallbackActive === true && net.currentUrl === 'wss://a.test/mqtt';
          phase = 'ok';
          await sleep(140);
          const replacedFallbackOk = a1 && a2 && net.currentUrl === 'wss://b.test/mqtt' && net.status === 'online' && net.debugInfo().stats.fallbacks >= 1;
          const finalOk = created.some((w) => w.url === 'wss://b.test/mqtt');
          infoB = `a1=${a1} a2=${a2} url=${net.currentUrl} status=${net.status} fallbacks=${net.debugInfo().stats.fallbacks} created=${created.map((w) => w.url.split('//')[1]).join(',')}`;
          chk('multiplayer-broker-fallback', replacedFallbackOk && finalOk, infoB);
        } catch (err) {
          chk('multiplayer-broker-fallback', false, 'exception ' + ((err && err.message) || err) + ' ' + infoB);
        } finally {
          try { net.leave(); } catch { /* ignore */ }
          net.WebSocketImpl = realWS; net.connectTimeoutMs = realTimeout; net.brokers = realBrokers;
          if (prevName) net.name = prevName;
          renderMultiUI();
        }
      }
      {
        // 14c) 20261226c: 가상 원격 피어 state 수신 → 3D 블록 아바타·닉네임 스프라이트·손 아이템/방어구·배낭/탑승 반영 · 보간 · 타임아웃 제거
        //      (소켓 없이 로컬 메시지 핸들러 경로 그대로 시뮬레이션 — 네트워크 불필요)
        let infoC = '';
        try {
          clearRemotes();
          if (net.room) net.leave();
          net.room = 'TST1'; // 소켓 없이 방 토픽만 설정 → _onMessage 로컬 시뮬레이션
          const send = (id, obj) => net._onMessage(`${TOPIC_ROOT}TST1/${id}`, JSON.stringify(obj));
          debug.newWorld(); tick(1 / 60, true);
          const px = player.pos.x, pz = player.pos.z;
          const ax = px + 8, az = pz + 2, gy = heightAt(ax, az);
          const equip = { helm: 'iron_helm', chest: 'leather_armor', boots: null, pack: 'explorer_pack' };
          send('peera1', { t: 'state', id: 'peera1', name: '지우', x: ax, y: gy, z: az, yaw: 0.6, anim: 'walk', heldItem: 'meat', equip, ridingSpecies: null, hp: 88 });
          const av = remotes.get('peera1');
          const created = !!av && av.group.parent === scene && av.rig && av.rig.group.children.length > 0 && av.plate && av.plate.isSprite === true
            && av.plate.userData.label === '지우' && !!av.plate.material.map && !!av.plate.material.map.image && av.plate.material.map.image.width > 0;
          // 외형: 손에 든 고기 · 투구/가슴 방어구 · 탐험가 배낭 · 모자/셔츠 포인트 컬러(기본 탐험가와 다른 색)
          const lookOk = av.rig.heldKind === 'meat' && av.rig.heldGroup.visible && av.rig.armor.helm === true && av.rig.armor.chest === true && av.rig.armor.boots === false && av.rig.packKind === 'explorer_pack';
          const tintOk = av.rig.torso.children[0] && explorer.torso.children[0] && av.rig.torso.children[0].material.color.getHex() !== explorer.torso.children[0].material.color.getHex()
            && av.rig.headG.children.some((c) => c.isMesh) && /^#[0-9a-f]{6}$/i.test(colorForId('peera1'));
          // 이동 보간: 스냅샷 2개 사이(130ms 지연 재생) 중간 위치 → 마지막 스냅샷 위치
          const t0 = 1000.0;
          av.snaps.length = 0;
          av.applyState({ name: '지우', x: ax, y: gy, z: az, yaw: 0.6, anim: 'walk', heldItem: 'meat', equip, ridingSpecies: null, hp: 88 }, t0);
          av.applyState({ name: '지우', x: ax + 10, y: gy, z: az, yaw: 0.6, anim: 'walk', heldItem: 'meat', equip, ridingSpecies: null, hp: 88 }, t0 + 0.2);
          av.update(0.016, t0 + 0.2); // target=t0+0.07 → k=0.35 → ax+3.5
          const midX = av.pos.x, midOk = Math.abs(midX - (ax + 3.5)) < 0.6 && Math.abs(av.group.position.x - (ax + 3.5)) < 0.6;
          av.update(0.016, t0 + 0.6); // 마지막 스냅샷
          const endOk = Math.abs(av.pos.x - (ax + 10)) < 0.05 && Math.abs(av.group.position.x - (ax + 10)) < 0.05;
          // 탑승 반영: 탑승 공룡 모델(랩터) 위 좌석에 앉는다
          av.applyState({ name: '지우', x: ax + 12, y: gy, z: az, yaw: 0.6, anim: 'ride', heldItem: 'meat', equip, ridingSpecies: 'raptor', hp: 88 }, t0 + 0.6);
          av.update(0.016, t0 + 0.9);
          const mountOk = !!av.mount && av.mount.id === 'raptor' && av.mount.rig.group.parent === scene && av.rig.riding === true
            && av.group.position.y > av.mount.rig.group.position.y + 0.5 && Math.abs(av.mount.rig.group.position.x - (ax + 12)) < 2;
          // 닉네임 변경 반영 (캔버스 스프라이트 다시 그림)
          send('peera1', { t: 'state', id: 'peera1', name: '지우형', x: ax + 12, y: gy, z: az, yaw: 0.6, anim: 'ride', heldItem: 'meat', equip, ridingSpecies: 'raptor', hp: 88 });
          const nameOk = av.name === '지우형' && av.plate.userData.label === '지우형';
          // 협동 이벤트(이모지·알 설치·부화) 수신 — 예외 없이 토스트/이펙트 처리
          let evOk = false;
          try {
            send('peera1', { t: 'emoji', e: '👋', name: '지우형' });
            send('peera1', { t: 'egg_placed', egg: 'egg_dino', x: ax + 1, z: az + 1, name: '지우형' });
            send('peera1', { t: 'egg_hatched', egg: 'egg_dino', hybrid: 'indominus', x: ax + 1, z: az + 1, name: '지우형' });
            evOk = /지우형 님의 알이 부화했어/.test(dom.toast.textContent);
          } catch { evOk = false; }
          // 10초 타임아웃 → 아바타·탑승 모델 씬에서 깔끔히 제거
          net.peers.get('peera1').lastSeen = Date.now() - (net.peerTimeoutMs + 500);
          const prunedN = net.pruneNow();
          const timeoutOk = prunedN === 1 && !remotes.has('peera1') && av.group.parent === null && scene.children.indexOf(av.group) < 0
            && (!av.mount || av.mount.rig.group.parent === null) && net.peers.size === 0;
          // bye → 즉시 제거
          send('peerb2', { t: 'state', id: 'peerb2', name: '아빠', x: px - 6, y: heightAt(px - 6, pz - 2), z: pz - 2, yaw: 0, anim: 'idle', heldItem: null, equip: {}, ridingSpecies: null, hp: 100 });
          const av2 = remotes.get('peerb2');
          send('peerb2', { t: 'bye', id: 'peerb2' });
          const byeOk = !!av2 && !remotes.has('peerb2') && av2.group.parent === null && net.peers.size === 0;
          // 같은 방 시작 지점: 친구 아바타가 있으면 그 곁에서 시작 · 없으면 방 코드로 정해지는 같은 야영지
          send('peerc3', { t: 'state', id: 'peerc3', name: '친구', x: px, y: heightAt(px, pz), z: pz, yaw: 0, anim: 'idle', heldItem: null, equip: {}, ridingSpecies: null, hp: 100 });
          const campGone14 = () => !!world.camp && world.camp.children.length === 0 && world.campColliders.length === 0;
          const spBuddy = debug.newWorld(); tick(1 / 60, true);
          const buddySpawnOk = !!spBuddy && !!spBuddy.nearBuddy && Math.hypot(player.pos.x - px, player.pos.z - pz) < 14 && campGone14();
          clearRemotes();
          const spR1 = debug.newWorld(), spR2 = debug.newWorld();
          const roomSpawnOk = !!spR1 && !!spR2 && spR1.mpRoom === 'TST1' && spR2.mpRoom === 'TST1'
            && Math.abs(spR1.x - spR2.x) < 0.01 && Math.abs(spR1.z - spR2.z) < 0.01 && !spR1.nearBuddy && campGone14();
          // 보낼 로컬 state 필드
          const ls = localNetState();
          const stateOk = !!ls && ['name', 'x', 'y', 'z', 'yaw', 'anim', 'heldItem', 'equip', 'ridingSpecies', 'hp'].every((k) => k in ls)
            && isFinite(ls.x) && isFinite(ls.y) && isFinite(ls.z) && isFinite(ls.yaw) && ['idle', 'walk', 'run', 'swim', 'ride'].includes(ls.anim)
            && typeof ls.equip === 'object' && 'helm' in ls.equip && 'pack' in ls.equip;
          infoC = `created=${created} look=${lookOk} tint=${tintOk} mid=${midOk}(${midX.toFixed(2)} vs ${(ax + 3.5).toFixed(2)}) end=${endOk} mount=${mountOk} name=${nameOk} events=${evOk} timeout=${timeoutOk} bye=${byeOk} buddySpawn=${buddySpawnOk} roomSpawn=${roomSpawnOk} state=${stateOk}`;
          chk('multiplayer-remote-avatar', created && lookOk && tintOk && midOk && endOk && mountOk && nameOk && evOk && timeoutOk && byeOk && buddySpawnOk && roomSpawnOk && stateOk, infoC);
        } catch (err) {
          chk('multiplayer-remote-avatar', false, 'exception ' + ((err && err.message) || err) + ' ' + infoC);
        } finally {
          clearRemotes();
          if (net) { net.peers.clear(); net.room = null; net.running = false; net.status = 'solo'; net._emitPeers(); }
          renderMultiUI();
        }
      }

      // 15) 20261227b: 🎒 기본 인벤토리 용량 30 → 60(2배) · 배낭 +30/+60/+100 ⇒ 90/120/160 · 5열 그리드 max(30, ceil(용량/5)×5) = 기본 12행×5열 60칸
      {
        debug.newWorld(); tick(1 / 60, true); closeCraft(); clearPlacedWorkbenches();
        const invKeepA = { ...player.inv }, eqKeepA = { ...player.equip }, hbKeepA = [...player.hotbar], heldKeepA = player.heldItem, craftKeepA = { ...app.craft };
        let infoA = '';
        let baseOk = false, packTextOk = false, capOk = false, fillOk = false, overBlocked = false, gridOk = false, badgeOk = false, craftBadgeOk = false, btnBadgeOk = false;
        try {
          baseOk = BASE_BAG === 60 && bagCap() === 60 && bagSlotCount() === 60;
          packTextOk = ITEMS.small_pack.pack === 30 && ITEMS.explorer_pack.pack === 60 && ITEMS.mega_pack.pack === 100
            && ITEMS.small_pack.use === '가방 한도 +30' && ITEMS.explorer_pack.use === '가방 한도 +60' && ITEMS.mega_pack.use === '가방 한도 +100';
          const caps = [];
          for (const id of ['small_pack', 'explorer_pack', 'mega_pack']) { player.inv[id] = 1; equipSlotItem(id); caps.push(bagCap()); }
          capOk = caps.join('/') === '90/120/160';
          player.equip = { helm: null, chest: null, boots: null, pack: null }; refreshEquipVisual();
          player.inv = { ...START_INV }; player.hotbar = ['starter_rock']; player.heldItem = null; renderHotbar(); syncHeldItem();
          fillOk = addInv('wood', 59, true) === true && bagUsed() === 60 && bagCap() === 60;
          overBlocked = addInv('stone', 1, true) === false && (player.inv.stone || 0) === 0 && bagUsed() === 60;
          updateInvHUD();
          openCraft('bag'); tick(1 / 60, true);
          const cells60 = dom.bagList.querySelectorAll('.bag-grid .bag-cell').length;
          const meta60 = (dom.bagList.querySelector('.bag-meta') || {}).textContent || '';
          gridOk = cells60 === 60 && cells60 % 5 === 0 && bagSlotCount() === 60;
          badgeOk = /소지량\s*60\s*\/\s*60/.test(meta60) && /칸\s*\d+\/60/.test(meta60);
          openCraft('craft');
          const crTxt = dom.craftRes ? dom.craftRes.textContent.replace(/\s+/g, ' ') : '';
          craftBadgeOk = /🎒\s*60\/60/.test(crTxt);
          btnBadgeOk = /가방 60\/60/.test(dom.bagBtn.getAttribute('aria-label') || '');
          infoA = `BASE=${BASE_BAG} cap=${bagCap()} slots=${bagSlotCount()} packText=${packTextOk} caps=${caps.join('/')} fill=${fillOk} used=${bagUsed()} over=${overBlocked} cells=${cells60} meta="${meta60.trim()}" craft="${crTxt.slice(0, 60)}" btn="${dom.bagBtn.getAttribute('aria-label')}"`;
        } catch (err) { infoA += ' EXC ' + ((err && err.stack) || err); }
        closeCraft();
        player.inv = invKeepA; player.equip = eqKeepA; player.hotbar = hbKeepA; player.heldItem = heldKeepA; app.craft = craftKeepA;
        refreshEquipVisual(); renderHotbar(); updateInvHUD(); syncHeldItem(); app.bagSel = null;
        chk('bag-capacity-60', baseOk && packTextOk && capOk && fillOk && overBlocked && gridOk && badgeOk && craftBadgeOk && btnBadgeOk, infoA);
      }

      // 16) 20261227b: 🗑️ 가방에서 아이템 버리기 — 1개/전부 버리기 · 수량 0 시 핫바·손·선택 해제 · 🪨 바위(starter_rock) 완전 차단(버튼 미노출+함수 차단) · 장비·카운터 아이템 · 저장/복원
      {
        debug.newWorld(); tick(1 / 60, true); closeCraft(); clearPlacedWorkbenches();
        const invKeepB = { ...player.inv }, eqKeepB = { ...player.equip }, hbKeepB = [...player.hotbar], heldKeepB = player.heldItem, craftKeepB = { ...app.craft };
        let infoB = '';
        let twoBtnsOk = false, dropFit = false, oneDropOk = false, allGoneOk = false, oneBtnOk = false, hideGoneOk = false, rockNoBtn = false, rockFn = false, equipKeptOk = false, counterOk = false, reloadOk = false;
        try {
          player.inv.wood = 5; player.inv.hide = 1; player.inv.tonic = 2;
          player.hotbar = ['starter_rock', 'wood', 'tonic', 'saddle']; player.heldItem = null;
          app.craft.saddle = 1; app.craft.axe = 1; player.inv.axe = 1; app.craft.incubator = 1;
          renderHotbar(); syncHeldItem();
          openCraft('bag'); tick(1 / 60, true);
          // (1) 수량 5개(목재) 선택 → '🗑️ 1개 버리기' + '전부 버리기' 두 버튼
          const woodCell = dom.bagList.querySelector('.bag-cell[data-bagsel="wood"]'); if (woodCell) woodCell.click();
          const selBar = dom.bagList.querySelector('.bag-selbar');
          const drops = [...(selBar ? selBar.querySelectorAll('button[data-drop]') : [])];
          twoBtnsOk = drops.length === 2 && drops[0].dataset.drop === 'wood' && drops[0].dataset.dropqty === '1' && /1개 버리기/.test(drops[0].textContent)
            && drops[1].dataset.drop === 'wood' && drops[1].dataset.dropqty === '5' && /전부 버리기/.test(drops[1].textContent);
          // 390px 폭에서도 버튼이 선택 바 밖으로 넘치거나 겹치지 않는다
          const barR = selBar ? selBar.getBoundingClientRect() : null;
          const rects = drops.map((b) => b.getBoundingClientRect());
          let overlap = false;
          for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
            const a = rects[i], b = rects[j];
            if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) overlap = true;
          }
          dropFit = drops.length === 2 && !!barR && !overlap && rects.every((r) => r.width > 0 && r.height >= 16 && r.left >= barR.left - 0.5 && r.right <= barR.right + 0.5 && r.top >= barR.top - 0.5 && r.bottom <= barR.bottom + 0.5);
          // (2) '1개 버리기' → 목재 5→4, 핫바·선택 유지, 토스트, 즉시 저장
          drops[0].click();
          const sv1 = readSave();
          oneDropOk = player.inv.wood === 4 && player.hotbar.includes('wood') && app.bagSel === 'wood'
            && /🗑️ 목재 1개를 버렸어/.test(dom.toast.textContent) && !!sv1 && sv1.player.inv.wood === 4;
          // (3) 손에 목재를 든 상태에서 '전부 버리기'(4개) → 목재 0, 핫바 제거, 빈손, 선택 해제, 저장
          player.heldItem = 'wood'; syncHeldItem();
          const allBtn = dom.bagList.querySelector('.bag-selbar button[data-drop="wood"][data-dropqty="4"]'); if (allBtn) allBtn.click();
          const sv2 = readSave();
          allGoneOk = player.inv.wood === 0 && !player.hotbar.includes('wood') && !dom.hotbar.querySelector('.hb-slot[data-item="wood"]')
            && player.heldItem === null && explorer.heldKind === null && app.bagSel === null && !dom.bagList.querySelector('.bag-selbar.on')
            && /목재 4개를 버렸어/.test(dom.toast.textContent) && !!sv2 && sv2.player.inv.wood === 0;
          // (4) 수량 1개(가죽) → '🗑️ 버리기' 버튼 1개만
          const hideCell = dom.bagList.querySelector('.bag-cell[data-bagsel="hide"]'); if (hideCell) hideCell.click();
          const hideDrops = [...dom.bagList.querySelectorAll('.bag-selbar button[data-drop]')];
          oneBtnOk = hideDrops.length === 1 && /🗑️ 버리기/.test(hideDrops[0].textContent) && !/전부|1개 버리기/.test(hideDrops[0].textContent) && hideDrops[0].dataset.dropqty === '1';
          if (hideDrops[0]) hideDrops[0].click();
          hideGoneOk = (player.inv.hide || 0) === 0 && !dom.bagList.querySelector('.bag-cell[data-bagsel="hide"]');
          // (5) 🪨 바위(starter_rock): 선택해도 버리기 버튼 자체가 없고, 함수로도 차단 + 안내 토스트
          const rockCell = dom.bagList.querySelector('.bag-cell[data-bagsel="starter_rock"]'); if (rockCell) rockCell.click();
          const rockBar = dom.bagList.querySelector('.bag-selbar');
          rockNoBtn = !!rockCell && !!rockBar && rockBar.dataset.selid === 'starter_rock' && !rockBar.querySelector('button[data-drop]') && /버릴 수 없/.test(rockBar.textContent);
          const rockRet = dropInv('starter_rock', 1);
          rockFn = rockRet === false && player.inv.starter_rock === 1 && player.hotbar.includes('starter_rock')
            && dom.toast.textContent === '🪨 바위는 시작 기본 도구라 버릴 수 없어!';
          // (6) 장착 중 장비: 1개를 착용하면 가방 칸에서 사라지고(용량 90) 버리기 불가 — 장비 칸 탭으로 해제하면 가방에 돌아오고, 그때 버리면 인벤토리에서 정상 차감(용량 60)
          player.inv.small_pack = 1;
          const eqRet = equipSlotItem('small_pack');
          const capEq = bagCap();
          const packHiddenEq = !dom.bagList.querySelector('.bag-cell[data-bagsel="small_pack"]');
          const packDropWhileEq = dropInv('small_pack', 1);
          const keptWhileEq = packDropWhileEq === false && player.equip.pack === 'small_pack' && bagCap() === 90 && capEq === 90;
          const packEqSlot = dom.bagList.querySelector('.bag-eq-slot[data-eqslot="pack"]'); if (packEqSlot) packEqSlot.click(); // 해제 → 가방에 돌아온다
          const uneqOk = player.equip.pack === null && player.inv.small_pack === 1 && bagCap() === 60
            && !!dom.bagList.querySelector('.bag-cell[data-bagsel="small_pack"]');
          const packCell = dom.bagList.querySelector('.bag-cell[data-bagsel="small_pack"]'); if (packCell) packCell.click();
          const packDrop = dom.bagList.querySelector('.bag-selbar button[data-drop="small_pack"]'); if (packDrop) packDrop.click();
          equipKeptOk = eqRet === true && packHiddenEq && keptWhileEq && uneqOk && (player.inv.small_pack || 0) === 0 && player.equip.pack === null && bagCap() === 60
            && !dom.bagList.querySelector('.bag-cell[data-bagsel="small_pack"]');
          // (7) 전용 카운터 아이템(안장·돌도끼·인큐베이터)도 가방에서 버릴 수 있다 → 카운터 0 + 핫바·손 해제
          player.heldItem = 'saddle'; syncHeldItem();
          const clickDrop = (id) => { const c = dom.bagList.querySelector(`.bag-cell[data-bagsel="${id}"]`); if (c) c.click(); const b = dom.bagList.querySelector(`.bag-selbar button[data-drop="${id}"]`); if (b) b.click(); return !!b; };
          const ds = clickDrop('saddle'), da = clickDrop('axe'), di = clickDrop('incubator');
          counterOk = ds && da && di && app.craft.saddle === 0 && !player.hotbar.includes('saddle') && player.heldItem === null
            && app.craft.axe === 0 && (player.inv.axe || 0) === 0 && app.craft.incubator === 0;
          // (8) 저장 → 다시 불러오기: 버린 아이템은 없고 🪨 바위는 1개 그대로, 배낭 해제 상태·한도 60 유지
          saveWorld('selftest-drop');
          const loadedB = loadWorld(); tick(1 / 60, true);
          reloadOk = loadedB === true && player.inv.starter_rock === 1 && player.hotbar[0] === 'starter_rock'
            && !(player.inv.wood > 0) && !(player.inv.hide > 0) && (player.inv.small_pack || 0) === 0 && player.equip.pack === null && bagCap() === 60
            && app.craft.saddle === 0 && app.craft.axe === 0 && app.craft.incubator === 0 && !player.hotbar.includes('wood') && !player.hotbar.includes('saddle');
          infoB += ` [reload=${loadedB} rock=${player.inv.starter_rock} hb0=${player.hotbar[0]} pack=${player.equip.pack} cap=${bagCap()} s=${app.craft.saddle} a=${app.craft.axe} i=${app.craft.incubator}] `;
          infoB = `twoBtns=${twoBtnsOk} fit=${dropFit} oneDrop=${oneDropOk} allGone=${allGoneOk} oneBtn=${oneBtnOk} hideGone=${hideGoneOk} rockNoBtn=${rockNoBtn} rockFn=${rockFn} equipKept=${equipKeptOk} counter=${counterOk}(s${app.craft.saddle},a${app.craft.axe},i${app.craft.incubator}) reload=${reloadOk} vp=${innerWidth}x${innerHeight} ` + infoB;
        } catch (err) { infoB += ' EXC ' + ((err && err.stack) || err); }
        closeCraft();
        player.inv = invKeepB; player.equip = eqKeepB; player.hotbar = hbKeepB; player.heldItem = heldKeepB; app.craft = craftKeepB;
        refreshEquipVisual(); renderHotbar(); updateInvHUD(); syncHeldItem(); app.bagSel = null;
        chk('bag-drop-item', twoBtnsOk && dropFit && oneDropOk && allGoneOk && oneBtnOk && hideGoneOk && rockNoBtn && rockFn && equipKeptOk && counterOk && reloadOk, infoB);
      }

      // 17) 20261227b: 🪨 바위(starter_rock)로 야생 공룡 때리기 — 탭·공격 경로 모두 14 대미지 · HP 감소·약화(길들이기 가능) · 전리품 돌(stone)은 여전히 타격 불가 · 동료 보호
      {
        debug.newWorld(); tick(1 / 60, true); closeCraft(); clearPlacedWorkbenches();
        const invKeepS = { ...player.inv }, hbKeepS = [...player.hotbar], heldKeepS = player.heldItem;
        let infoS = '';
        let dmgTapOk = false, dmgPressOk = false, weakenOk = false, feedOk = false, stoneBlockedOk = false, tamedSafeOk = false, useTextOk = false;
        try {
          const w = wilds.find((x) => !x.exhausted && x.stage !== 'baby' && x.sp.id === 'raptor' && x.maxHp >= 100) || wilds.find((x) => !x.exhausted && x.stage !== 'baby' && x.maxHp >= 100);
          if (w) {
            w.stun = 0; w.exhausted = false; w.hp = w.maxHp; w.tame = 0; w.state = 'idle'; w.stateT = 8; w.retaliateT = 0; w.fleeT = 0;
            const p = findLandNear(w.pos.x + 2.4, w.pos.z + 2.4, 30);
            debug.teleport(p.x, p.z, yawTo(p.x, p.z, w.pos.x, w.pos.z)); tick(1 / 60, true);
            const putFront = () => { w.pos.x = player.pos.x + Math.sin(player.yaw) * 2.6; w.pos.z = player.pos.z + Math.cos(player.yaw) * 2.6; w.pos.y = heightAt(w.pos.x, w.pos.z); syncEntity(w); };
            putFront();
            player.heldItem = 'starter_rock'; syncHeldItem();
            const notYetTame = !canTameNow(w) && w.hp / w.maxHp > 0.8;
            const hp0 = w.hp, fl0 = floaters.length;
            cooldowns.attack = 0;
            const tapRet = handleHeldOnDino(w, 'starter_rock'); // 탭 경로(heldMelee) 그대로
            const dmg1 = hp0 - w.hp;
            const floatOk = floaters.slice(fl0).some((f) => f.el.textContent === '-14' && f.el.classList.contains('dmg'));
            dmgTapOk = tapRet === true && dmg1 === 14 && notYetTame && cooldowns.attack > 0 && w.lastHitT === app.time && floatOk
              && explorer.heldKind === 'starter_rock' && heldWeaponDmg() === 14 && ITEMS.starter_rock.cat === 'tool';
            // 공격 버튼·Space 경로(pressAttack)에서도 같은 14 대미지 + 넉백
            putFront(); w.stun = 0; w.state = 'idle'; w.retaliateT = 0; w.fleeT = 0;
            const hp1 = w.hp, kx0 = w.knock.x, kz0 = w.knock.z;
            cooldowns.attack = 0; pressAttack();
            const dmg2 = hp1 - w.hp;
            const kd = Math.hypot(w.knock.x - kx0, w.knock.z - kz0);
            dmgPressOk = dmg2 === 14 && kd > 1; // 넉백 2.2 × 3.2 = 7.04
            // 반복 타격 → HP 80% 이하 약화 → 길들이기 가능 → 먹이 주면 게이지 상승
            let hits = 0;
            for (let i = 0; i < 40 && !canTameNow(w) && !w.exhausted; i++) { w.stun = 0; handleHeldOnDino(w, 'starter_rock'); hits++; }
            const ratio = w.hp / w.maxHp;
            weakenOk = canTameNow(w) && ratio <= TAME_HP_RATIO + 1e-6 && !w.exhausted && w.hp > 0;
            const diet = w.sp.diet === 'fish' ? 'fish' : w.sp.diet;
            player.inv[diet] = Math.max(player.inv[diet] || 0, 1);
            cooldowns.feed = 0; const tame0 = w.tame || 0;
            const fed = feedEntity(w, w.sp.diet, diet);
            feedOk = fed === true && (w.tame || 0) > tame0;
            infoS += `wt=${w.sp.id} hp=${hp0}→${w.hp}/${w.maxHp}(${(ratio * 100).toFixed(0)}%) dmg=${dmg1}/${dmg2} hits=${hits} tame=${tame0}→${(w.tame || 0).toFixed(1)} `;
          }
          // 전리품 돌(stone)은 제작 재료 — 여전히 공룡 타격 불가
          const w2 = wilds.find((x) => !x.exhausted && x.stage !== 'baby' && x.maxHp >= 40);
          if (w2) {
            w2.stun = 0; w2.hp = w2.maxHp; w2.state = 'idle'; w2.stateT = 8; w2.retaliateT = 0; w2.fleeT = 0;
            const p2 = findLandNear(w2.pos.x + 2.4, w2.pos.z + 2.4, 30);
            debug.teleport(p2.x, p2.z, yawTo(p2.x, p2.z, w2.pos.x, w2.pos.z)); tick(1 / 60, true);
            w2.pos.x = player.pos.x + Math.sin(player.yaw) * 2.6; w2.pos.z = player.pos.z + Math.cos(player.yaw) * 2.6; w2.pos.y = heightAt(w2.pos.x, w2.pos.z); syncEntity(w2);
            const hS = w2.hp; const rS = handleHeldOnDino(w2, 'stone');
            stoneBlockedOk = rS === true && w2.hp === hS && /돌은 제작 재료야/.test(dom.toast.textContent);
          }
          // 길들인 동료에게는 바위로 피해를 주지 않는다
          const comp = debug.addCompanion('raptor'); comp.mode = 'stay';
          player.heldItem = 'starter_rock'; syncHeldItem();
          const ch0 = comp.hp;
          handleHeldOnDino(comp, 'starter_rock');
          tamedSafeOk = comp.hp === ch0 && /야생 공룡/.test(dom.toast.textContent);
          debug.removeCompanion(comp);
          useTextOk = /공룡/.test(ITEMS.starter_rock.use) && /약화/.test(ITEMS.starter_rock.use) && /나무·바위/.test(ITEMS.starter_rock.use);
          infoS += `stoneBlocked=${stoneBlockedOk} tamedSafe=${tamedSafeOk} useText=${useTextOk}`;
        } catch (err) { infoS += ' EXC ' + ((err && err.stack) || err); }
        closeInteract(); closeCraft(); player.heldItem = null; syncHeldItem();
        player.inv = invKeepS; player.hotbar = hbKeepS; player.heldItem = heldKeepS;
        renderHotbar(); updateInvHUD(); syncHeldItem();
        chk('starter-rock-hit-dino', dmgTapOk && dmgPressOk && weakenOk && feedOk && stoneBlockedOk && tamedSafeOk && useTextOk, infoS);
      }

      // 최종 렌더·정리
      debug.teleport(0, 26, Math.PI);
      tick(0.016, false);
      const r = renderer.info.render;
      chk('render-final', r.calls > 50 && r.triangles > 20000, `calls=${r.calls} tris=${r.triangles}`);
      const st = window.__dino.state();
      chk('state-finite', isFinite(st.player.x) && isFinite(st.player.y) && isFinite(st.player.z) && isFinite(st.player.hp), JSON.stringify(st.player));
      // 원래 플레이 상태로 복귀
      player.yaw = origYaw;
      const passed = checks.filter((c) => c.ok).length;
      return { ok: passed === checks.length, passed, total: checks.length, species: SPECIES_LIST.length, checks };
    } catch (err) {
      checks.push({ name: 'exception', ok: false, info: (err && err.stack) || String(err) });
      return { ok: false, passed: checks.filter((c) => c.ok).length, total: checks.length, checks };
    } finally {
      app.debugInput = null;
      app.manual = prevManual;
      // 셀프테스트가 건드린 저장 데이터는 원래대로 복원
      try {
        if (prevSaveRaw === null) localStorage.removeItem(SAVE_KEY);
        else localStorage.setItem(SAVE_KEY, prevSaveRaw);
      } catch { /* ignore */ }
      refreshWorldEntry();
    }
  },
};

/* ── 실행 ─────────────────────────────────────────────── */
boot().catch((err) => {
  console.error(err);
  try {
    dom.fatal.classList.remove('hidden');
    dom.fatalMsg.textContent = (err && err.message) || String(err);
    $('fatal-retry')?.addEventListener('click', () => location.reload());
  } catch { /* ignore */ }
});

// DRAGON TAMER — 메인 게임 루프 (탐험·채집·밥 주기·캡슐 포획·진화·속성 상성·탑승·하늘 비행·브레스·도감·저장)
import THREE from './three.js?v=20261220a';
import { clamp, lerp, damp, dampAngle, angleDiff, rand, randInt, pick, TAU, smoothstep, mulberry32 } from './util.js?v=20261220a';
import {
  buildWorld, heightAt, biomeAt, WORLD, BIOMES, isDeepWater, riverDist, RIVER,
  makeEmberFruit, makeGoldAppleTree, makeFishPickup, makeMeatChunk, makeStonePickup,
  makePine, makeBroadleaf, makePalm, makeRock,
} from './world.js?v=20261220a';
import { SPECIES, SPECIES_LIST, TEMPERS, FOODS, ELEMENTS, DIET_ORDER, EVOLVE_LEVELS, STAGE_MUL, typeMultiplier, typeNote } from './species.js?v=20261220a';
import { buildDragon } from './dragonmodels.js?v=20261220a';
import { buildExplorer, installZoomGuards } from './player.js?v=20261220a';
import { Sfx } from './audio.js?v=20261220a';
import { heartTexture, glowTexture } from './textures.js?v=20261220a';

/* ── 전역 상태 ───────────────────────────────────────── */
let renderer, scene, camera, world, sfx, explorer;
const app = {
  ready: false, screen: 'loading', time: 0, manual: false, uid: 1,
  biome: BIOMES.plains, biomeId: 'plains',
  camYaw: Math.PI, camPitch: 0.27, camFollowPause: 0, shake: 0,
  breathCd: 0, lastBreath: null, breathCount: 0, lastTypeToast: -99,
  partyPanelOpen: false, toastT: 0, debugInput: null,
  craftOpen: false, craft: { saddle: 0, axe: 0 },
  spawn: { x: 0, z: 0, zone: 'camp', biome: 'plains' }, saveT: 0, lastSaveAt: 0,
  selFood: 'meat',
};
const START_INV = { meat: 6, fish: 6, ember: 4, gold: 4, capsule: 5, wood: 0, stone: 1 };
const player = {
  pos: new THREE.Vector3(0, heightAt(0, 6), 6), yaw: Math.PI, hp: 100, maxHp: 100,
  riding: null, flying: false, alt: 0, swim: false, gait: 0, stepT: 0, dustT: 0, sprinting: false,
  inv: { ...START_INV }, heldItem: null,
};
const wilds = [], party = [], foods = [], pickups = [], nodes = [], fx = [], floaters = [], captures = [];
const cooldowns = { attack: 0, bond: 0, food: 0, mount: 0, feed: 0 };
let focus = null;
const input = { joyActive: false, joyId: null, jx: 0, jy: 0, up: false, down: false, sprintBtn: false, sprintKey: false, keys: {} };
// 대륙 이동 밸런스 상수
const MAP_SPEED = 1.45;
const WILD_SPEED = 1.3;
const AGGRO_DIST_MUL = 0.72;
const AGGRO_CD_MUL = 1.25;
const AGGRO_DMG_MUL = 0.85;
const AGGRO_CHASE_MUL = 0.9;
const WALK_SPEED = 8.2;
const SWIM_SPEED = 5.4;
const SPRINT_MUL = 1.58;
const BREATH_CD = 3.3;
const isSprinting = () => !!(input.sprintKey || input.sprintBtn);

const shadowGeo = new THREE.CircleGeometry(1, 20);
shadowGeo.rotateX(-Math.PI / 2);
const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
ringGeo.rotateX(-Math.PI / 2);

/* ── 도감(포켓몬식 수집) — 새 월드와 무관하게 영구 저장 ────── */
const DEX_KEY = 'dragonTamer.dex.v1';
const dex = { seen: {}, caught: {} };
function loadDex() {
  try {
    const d = JSON.parse(localStorage.getItem(DEX_KEY) || 'null');
    if (d) { dex.seen = d.seen || {}; dex.caught = d.caught || {}; }
  } catch { /* ignore */ }
}
function saveDex() { try { localStorage.setItem(DEX_KEY, JSON.stringify(dex)); } catch { /* ignore */ } }
function dexMarkSeen(id) { if (id && SPECIES[id] && !dex.seen[id]) { dex.seen[id] = 1; saveDex(); } }
function dexCaughtCount() { return SPECIES_LIST.filter((s) => (dex.caught[s.id] || 0) > 0).length; }
function dexSeenCount() { return SPECIES_LIST.filter((s) => dex.seen[s.id] || (dex.caught[s.id] || 0) > 0).length; }

/* ── DOM 참조 ────────────────────────────────────────── */
const $ = (id) => document.getElementById(id);
const dom = {};

/* ── 작은 유틸 ───────────────────────────────────────── */
const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
const distE = (e) => Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
const distOfOcean = (x, z) => Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z);
const groundYOf = (x, z) => Math.max(heightAt(x, z), WORLD.waterY - 0.25);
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

/* ── 레벨·성장·진화 스탯 ─────────────────────────────── */
function xpNeed(lv) { return 30 + (lv - 1) * 20; }
const TAME_HP_RATIO = 0.8;
function canTameNow(e) { return !!e && (e.tamed || e.exhausted || e.hp <= e.maxHp * TAME_HP_RATIO + 1e-6); }
function tameBlockedMsg(e) { return `먼저 드래곤을 조금 때려서 약화시켜야 포획·길들이기가 가능해요! (현재 HP ${Math.round(e.hp / e.maxHp * 100)}%)`; }
function eMaxHp(e) { return Math.round(e.sp.hp * (1 + 0.15 * (e.level - 1)) * (STAGE_MUL[e.stage] || STAGE_MUL[1]).hp); }
function eDmg(e) { return e.sp.dmg * Math.pow(1.12, e.level - 1) * (STAGE_MUL[e.stage] || STAGE_MUL[1]).dmg; }
function eSpd(e, base) { return base * (1 + 0.07 * (e.level - 1)) * (1 + (e.stage - 1) * 0.06); }
function dinoTopY(e) { return e.pos.y + e.rig.height * 0.86 + 0.4; }
function stageName(e) { return (STAGE_MUL[e.stage] || STAGE_MUL[1]).label; }

function addXp(e, amt) {
  if (!e.tamed || amt <= 0) return;
  if (e.full <= 0) { e.hungryNote = true; return; } // 배가 너무 고프면 경험치를 못 얻는다 (밥부터!)
  e.xp += amt;
  let leveled = false;
  while (e.xp >= xpNeed(e.level)) {
    e.xp -= xpNeed(e.level);
    e.level++;
    leveled = true;
    e.maxHp = eMaxHp(e);
    e.hp = e.maxHp;
    spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xffe27a, e.radius * 2 + 6, 0.85);
    spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0x9fd8ff, e.radius * 2 + 3.5, 0.55);
    burstHearts(e, 6);
    spawnFloat(e.pos.x, dinoTopY(e) + 0.7, e.pos.z, `레벨업! Lv.${e.level}`, 'love');
    toast(`✨ ${e.name} 레벨업! Lv.${e.level} — 최대 체력·공격력·속도가 올랐다!`, 2.4);
    sfx.tame();
  }
  if (leveled) {
    while (e.stage < 3 && e.level >= EVOLVE_LEVELS[e.stage - 1]) evolveEntity(e);
    saveWorld('levelup');
  }
}

// 진화: Lv.3 → 2단계, Lv.5 → 3단계. 덩치·뿔·날개·오라가 더 화려해진다
function evolveEntity(e) {
  if (!e || e.stage >= 3) return false;
  const fromStage = e.stage;
  e.stage++;
  rebuildRig(e);
  e.maxHp = eMaxHp(e);
  e.hp = e.maxHp;
  const el = ELEMENTS[e.sp.el];
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, el.hex, e.radius * 2 + 7, 0.9);
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xffffff, e.radius * 2 + 4, 0.6);
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xffe27a, e.radius * 2 + 10, 1.2);
  burstHearts(e, 8);
  spawnFloat(e.pos.x, dinoTopY(e) + 1.0, e.pos.z, e.stage >= 3 ? '초진화!' : '진화!', 'love');
  toast(`🌟 진화! ${e.name}이(가) ${e.stage >= 3 ? '초진화' : '진화'}했다! 덩치·뿔·날개·오라가 강해졌다! (HP ${e.maxHp})`, 3.0);
  sfx.evolve();
  app.shake = Math.max(app.shake, 0.35);
  if (app.partyPanelOpen) renderParty();
  saveWorld('evolve');
  return true;
}
function rebuildRig(e) {
  const old = e.rig;
  const wasRiding = player.riding === e;
  const newRig = buildDragon(e.sp.id, { stage: e.stage });
  scene.add(newRig.group);
  if (wasRiding) {
    old.group.remove(explorer.group);
    newRig.group.add(explorer.group);
    explorer.group.position.set(newRig.seat.x, newRig.seat.y, newRig.seat.z);
    explorer.group.rotation.set(0, 0, 0);
  }
  scene.remove(old.group);
  e.rig = newRig; e.group = newRig.group;
  e.radius = e.sp.radius * (STAGE_MUL[e.stage] || STAGE_MUL[1]).scale;
  e.group.position.copy(e.pos);
  e.group.rotation.y = e.yaw;
  e.group.visible = e.out !== false && !e.captured;
  return newRig;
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
function announceType(mult, x, y, z) {
  const note = typeNote(mult);
  if (!note) return;
  spawnFloat(x, y, z, note, mult >= 1.5 ? 'super' : 'weak');
  if (app.time - app.lastTypeToast > 1.4) {
    app.lastTypeToast = app.time;
    toast((mult >= 1.5 ? '💥 ' : '💧 ') + note, 1.6);
  }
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
  const hy = e.pos.y + e.rig.height * 0.72;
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
const _breathTex = {};
function breathTex(el) {
  if (!_breathTex[el]) _breathTex[el] = glowTexture(ELEMENTS[el].rgb.join(','));
  return _breathTex[el];
}
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i];
    if (f.kind === 'breath' && f.delay > 0) { f.delay -= dt; continue; }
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
    } else if (f.kind === 'breath') {
      f.mesh.visible = true;
      f.mesh.position.x += f.vx * dt; f.mesh.position.y += f.vy * dt; f.mesh.position.z += f.vz * dt;
      f.vy += (f.grav || 0) * dt;
      f.vx *= Math.exp(-1.1 * dt); f.vz *= Math.exp(-1.1 * dt);
      const sc = f.base + p * f.grow;
      f.mesh.scale.set(sc, sc, 1);
      f.mesh.material.opacity = Math.min(1, (1 - p) * 1.35);
      f.mesh.material.rotation += dt * (f.spin || 0);
    } else if (f.kind === 'capsulepop') {
      f.mesh.position.y += f.vy * dt;
      f.mesh.material.opacity = Math.max(0, 1 - p);
    }
  }
}

/* ── 엔티티 생성 ─────────────────────────────────────── */
function makeEntity(sp, x, z, opts = {}) {
  const stage = clamp(Math.round(opts.stage || 1), 1, 3);
  const rig = buildDragon(sp.id, { stage });
  scene.add(rig.group);
  const e = {
    uid: app.uid++, sp, stage, rig, group: rig.group,
    pos: new THREE.Vector3(x, 0, z), home: { x, z }, homeR: opts.homeR || 15,
    yaw: rand(TAU), hp: sp.hp, maxHp: sp.hp, tame: 0, full: 60,
    state: 'idle', stateT: rand(0.5, 3), targetFood: null, exhausted: false, exhaustT: 0,
    stun: 0, fleeT: 0, retaliateT: 0, attackCd: 0, lastTameT: -99, lastHitT: -99,
    alt: opts.alt || 0, flyAlt: opts.alt || 0, flying: !!opts.flying,
    radius: sp.radius * (STAGE_MUL[stage] || STAGE_MUL[1]).scale,
    gait: 0, moving: false, wanderTarget: { x, z }, shadow: null, tagEl: null, tagText: '',
    slot: 0, mode: 'follow', tamed: false, knock: new THREE.Vector3(), idleActT: rand(4, 10), level: 1, xp: 0,
    name: sp.name, out: opts.out !== false, saddled: false, captured: false,
  };
  const sh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }));
  sh.scale.setScalar(e.radius * 1.45);
  scene.add(sh);
  e.shadow = sh;
  e.maxHp = eMaxHp(e); e.hp = e.maxHp;
  e.pos.y = groundYOf(x, z) + (e.flying ? e.alt : 0);
  e.group.position.copy(e.pos);
  e.group.rotation.y = e.yaw;
  return e;
}
function syncEntity(e) {
  e.group.position.copy(e.pos);
  e.group.rotation.y = e.yaw;
  const farLim = e.tamed || e === player.riding ? 110 : 82;
  const far = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) > farLim;
  const show = e.out !== false && !e.captured && !far;
  e.group.visible = show;
  e.shadow.visible = show;
  if (!show) return;
  const gy = Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY + 0.06);
  e.shadow.position.set(e.pos.x, gy, e.pos.z);
  const hAlt = Math.max(0, e.pos.y - Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY));
  const k = clamp(1 - hAlt / 55, 0.18, 1);
  e.shadow.scale.setScalar(e.radius * 1.45 * k);
  e.shadow.material.opacity = 0.26 * k;
}

/* ── 야생 스폰 (1,600m 판타지 대륙 · 48마리 · 바이옴별 배치) ── */
const SPAWN_PLAN = [
  // 초원 (12)
  ['flamedragon', 2, 'plains'], ['emberling', 2, 'plains'], ['mossdrake', 2, 'plains'], ['emerald', 2, 'plains'],
  ['frostwhelp', 1, 'plains'], ['blossomdrake', 2, 'plains'], ['goldendragon', 1, 'plains'], ['squallwhelp', 1, 'plains'],
  // 숲 (6)
  ['emerald', 1, 'jungle'], ['forestwyvern', 2, 'jungle'], ['mossdrake', 1, 'jungle'], ['blossomdrake', 1, 'jungle'], ['shadowdragon', 1, 'jungle'],
  // 화산 협곡 (7)
  ['magmawyvern', 2, 'volcano'], ['infernodrake', 2, 'volcano'], ['flamedragon', 1, 'volcano'], ['solardragon', 1, 'volcano'], ['shadowdragon', 1, 'volcano'],
  // 설산 (7)
  ['frostdragon', 2, 'snow'], ['glacierwyvern', 2, 'snow'], ['blizzarddrake', 1, 'snow'], ['frostwhelp', 2, 'snow'],
  // 사막 (5)
  ['solardragon', 2, 'desert'], ['magmawyvern', 1, 'desert'], ['squallwhelp', 1, 'desert'], ['moondragon', 1, 'desert'],
  // 해변 (5)
  ['tidedragon', 2, 'beach'], ['aquawyvern', 2, 'beach'], ['abyssdrake', 1, 'beach'],
  // 하늘 (6)
  ['stormdragon', 2, 'sky'], ['cosmicdragon', 2, 'sky'], ['lightningwyvern', 1, 'sky'], ['thunderdrake', 1, 'sky'],
];
function skySpot(rng) {
  for (let t = 0; t < 60; t++) {
    const a = rng() * TAU, d = 70 + Math.sqrt(rng()) * 560;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (heightAt(x, z) < 56 && Math.hypot(x, z) < WORLD.playRadius - 30) return { x, z };
  }
  return { x: 120, z: 120 };
}
function spawnWilds() {
  const rng = mulberry32(20261218);
  const landOk = (x, z, key) => {
    if (Math.hypot(x, z) > WORLD.playRadius - 24) return false;
    if (heightAt(x, z) < WORLD.waterY + 0.6) return false;
    if (heightAt(x, z) > 46) return false;
    if (distOfOcean(x, z) < WORLD.ocean.r + 18) return false;
    if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 36) return false;
    if (Math.hypot(x, z) < 26) return false;
    if (key === 'plains') {
      if (Math.hypot(x - WORLD.jungle.x, z - WORLD.jungle.z) < WORLD.jungle.r * 0.92) return false;
      if (Math.hypot(x - WORLD.snow.x, z - WORLD.snow.z) < WORLD.snow.r * 0.92) return false;
      if (Math.hypot(x - WORLD.desert.x, z - WORLD.desert.z) < WORLD.desert.r * 0.92) return false;
      if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < WORLD.volcano.r * 0.92) return false;
      if (Math.hypot(x - WORLD.ocean.x, z - WORLD.ocean.z) < WORLD.ocean.r + 30) return false;
    }
    return true;
  };
  for (const [id, count, zoneKey] of SPAWN_PLAN) {
    const sp = SPECIES[id];
    if (!sp) continue;
    for (let n = 0; n < count; n++) {
      let x = 0, z = 0, alt = 0, fly = false;
      if (zoneKey === 'sky') {
        fly = true;
        const p = skySpot(rng); x = p.x; z = p.z; alt = 15 + rng() * 11;
      } else if (zoneKey === 'beach') {
        for (let t = 0; t < 140; t++) {
          const a = rng() * TAU, r = WORLD.ocean.r - 55 + rng() * 92;
          x = WORLD.ocean.x + Math.cos(a) * r; z = WORLD.ocean.z + Math.sin(a) * r;
          if (heightAt(x, z) > WORLD.waterY + 0.8 && heightAt(x, z) < 16 && Math.hypot(x, z) < WORLD.playRadius - 30) break;
        }
        if (heightAt(x, z) <= WORLD.waterY + 0.8) { const p = findLandNear(x, z, 120); x = p.x; z = p.z; }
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
      const e = makeEntity(sp, x, z, { homeR: sp.biome === 'sky' ? 46 : zoneKey === 'plains' ? 24 : 17, alt, flying: fly });
      wilds.push(e);
    }
  }
  // 안전망: 24종 모두 최소 1개체
  const have = new Set(wilds.map((w) => w.sp.id));
  for (const sp of SPECIES_LIST) {
    if (have.has(sp.id)) continue;
    let x = 0, z = 0, alt = 0, fly = false;
    if (sp.biome === 'sky') { const p = skySpot(rng); x = p.x; z = p.z; alt = 15; fly = true; }
    else if (sp.biome === 'beach') {
      for (let t = 0; t < 80; t++) { const a = rand(TAU), r = WORLD.ocean.r - 40 + rand(70); x = WORLD.ocean.x + Math.cos(a) * r; z = WORLD.ocean.z + Math.sin(a) * r; if (heightAt(x, z) > WORLD.waterY + 0.8 && Math.hypot(x, z) < WORLD.playRadius - 30) break; }
      if (heightAt(x, z) <= WORLD.waterY + 0.8) { const p = findLandNear(x, z, 120); x = p.x; z = p.z; }
    } else {
      const b = (BIOMES[sp.biome] && WORLD[sp.biome]) ? WORLD[sp.biome] : WORLD.camp;
      for (let t = 0; t < 60; t++) { const a = rand(TAU), r = rand(6, (b.r || 200) * 0.7); x = b.x + Math.cos(a) * r; z = b.z + Math.sin(a) * r; if (heightAt(x, z) > WORLD.waterY + 0.6 && Math.hypot(x, z) > 16) break; }
      if (heightAt(x, z) < WORLD.waterY + 0.6) { const p = findLandNear(0, 20, 80); x = p.x; z = p.z; }
    }
    const e = makeEntity(sp, x, z, { homeR: 18, alt, flying: fly });
    wilds.push(e);
  }
  for (const e of wilds) syncEntity(e);
}

/* ── 필드 채집물 (불꽃열매·황금사과·물고기·고기·돌) ───── */
const PICKUP_KINDS = {
  ember: { icon: '🔥', name: '불꽃열매', add: 2, food: 'ember', make: makeEmberFruit },
  gold: { icon: '🍎', name: '황금사과', add: 2, food: 'gold', make: makeGoldAppleTree },
  fish: { icon: '🐟', name: '물고기', add: 2, food: 'fish', make: makeFishPickup },
  meat: { icon: '🍖', name: '고기', add: 2, food: 'meat', make: makeMeatChunk },
  stone: { icon: '🪨', name: '돌', add: 1, res: 'stone', make: makeStonePickup },
};
const BIOME_PICKUPS = {
  plains: [['ember', 8], ['gold', 9], ['meat', 8], ['fish', 4]],
  jungle: [['gold', 10], ['ember', 5], ['meat', 6], ['fish', 4]],
  desert: [['ember', 8], ['gold', 5], ['meat', 5]],
  snow: [['fish', 9], ['gold', 5], ['meat', 6]],
  beach: [['fish', 12], ['gold', 4], ['ember', 3]],
  volcano: [['ember', 12], ['meat', 3]],
};
function initPickups() {
  const rng = () => Math.random();
  for (const [bId, list] of Object.entries(BIOME_PICKUPS)) {
    const total = list.reduce((s, [, n]) => s + n, 0);
    const cell = WORLD[bId] || WORLD.camp;
    for (let i = 0; i < total; i++) {
      let x = 0, z = 0, ok = false;
      for (let t = 0; t < 40 && !ok; t++) {
        if (bId === 'beach') {
          const a = rand(TAU), d = rand(WORLD.ocean.r - 35, WORLD.ocean.r + 25);
          x = WORLD.ocean.x + Math.cos(a) * d; z = WORLD.ocean.z + Math.sin(a) * d;
          const h = heightAt(x, z);
          ok = h > WORLD.waterY + 0.35 && h < WORLD.waterY + 2.4 && Math.hypot(x, z) < WORLD.playRadius;
        } else {
          const a = rand(TAU), d = Math.sqrt(rng()) * (cell.r || 200) * 0.8;
          x = cell.x + Math.cos(a) * d; z = cell.z + Math.sin(a) * d;
          ok = heightAt(x, z) > WORLD.waterY + 0.5 && heightAt(x, z) < 40 && Math.hypot(x - 0, z - 4) > 8 && Math.hypot(x, z) < WORLD.playRadius && distOfOcean(x, z) > WORLD.ocean.r - 6;
        }
      }
      if (!ok) { x = rand(-20, 20); z = rand(10, 30); }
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
  // 시작 지점 근처 확실 배치 (랜덤 스폰 지점 기준으로 재배치 가능)
  const near = [['ember', 5, 11], ['gold', -6, 10], ['meat', 9, 3], ['fish', -9, 16],
    ['ember', -3, 18], ['gold', 12, 14], ['stone', 3, 9], ['stone', -4, 13], ['stone', 7, 16], ['stone', -7, 7], ['stone', 11, 12]];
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
  for (const p of pickups) {
    if (!p.active) {
      p.respawnT -= dt;
      if (p.respawnT <= 0) { p.active = true; p.mesh.visible = true; p.mesh.scale.setScalar(1); }
      continue;
    }
    const d = Math.hypot(p.x - px, p.z - pz);
    const near = d < 135;
    if (p.mesh.visible !== near) p.mesh.visible = near;
    if (!near) continue;
    p.mesh.rotation.z = Math.sin(app.time * 1.6 + p.phase) * 0.05;
    p.mesh.position.y = p.y + 0.02 + Math.sin(app.time * 2 + p.phase) * 0.03;
    if (player.riding || app.screen !== 'play') continue;
    if (d < 2.3 && Math.abs(p.y - player.pos.y) < 4) collected = collected || p;
  }
  if (collected) collectPickup(collected);
}
function collectPickup(p) {
  if (!p || !p.active) return false;
  const kd = PICKUP_KINDS[p.kind];
  player.inv[kd.res || kd.food || 'ember'] += kd.add;
  p.active = false; p.mesh.visible = false; p.respawnT = 42;
  spawnFloat(player.pos.x, player.pos.y + 2.0, player.pos.z, `+${kd.add} ${kd.icon} ${kd.name}`, 'tame');
  sfx.bond();
  updateInvHUD();
  if (app.craftOpen) renderCraft();
  return true;
}

/* ── 자원 노드 (나무·바위 부수기) ──────────────────── */
const NODE_KINDS = {
  tree: { name: '나무', icon: '🌳', hp: 60, radius: 1.8, hOff: 2.4, drops: [['wood', 3], ['gold', 1]] },
  rock: { name: '바위', icon: '🪨', hp: 80, radius: 1.5, hOff: 1.1, drops: [['stone', 3]] },
};
const RES_ICON = { wood: '🪵 목재', stone: '🪨 돌', ember: '🔥 불꽃열매', gold: '🍎 황금사과', meat: '🍖 고기', fish: '🐟 물고기', capsule: '🔮 캡슐' };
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
    nodes.push({
      kind, def, group: g, x, z, pos: new THREE.Vector3(x, y, z), hp: def.hp, maxHp: def.hp,
      radius: def.radius, hOff: def.hOff, alive: true, respawnT: 0, shakeT: 0,
      starter: !!opts.starter, ox: opts.ox || 0, oz: opts.oz || 0,
    });
  };
  const near = [[7, 15, 'tree'], [-9, 17, 'tree'], [11, 8, 'rock'], [-11, 12, 'rock'], [2, 23, 'tree'], [-4, 26, 'rock'], [16, 18, 'tree'], [-16, 20, 'tree']];
  for (const [dx, dz, kind] of near) { const p = findLandNear(dx, dz, 18); add(p.x, p.z, kind, { starter: true, ox: dx, oz: dz }); }
  let tries = 0;
  while (nodes.length < 46 && tries < 500) {
    tries++;
    const a = rand(TAU), d = rand(26, 175);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (heightAt(x, z) < WORLD.waterY + 0.9) continue;
    if (heightAt(x, z) > 42) continue;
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
function nodeDamage() { return Math.round(16 * (app.craft.axe > 0 ? 1.7 : 1)); }
function hitNode(n) {
  if (!n || !n.alive) return false;
  const dmg = nodeDamage();
  n.hp = Math.max(0, n.hp - dmg);
  n.shakeT = 0.35;
  sfx.hit();
  spawnFloat(n.pos.x, n.pos.y + n.hOff + 0.5, n.pos.z, '-' + dmg, 'dmg');
  if (n.hp > 0) return true;
  n.alive = false; n.respawnT = 80; n.group.visible = false;
  const got = [];
  for (const [res, base] of n.def.drops) {
    const add = base + (Math.random() < 0.5 ? 1 : 0);
    player.inv[res] = (player.inv[res] || 0) + add;
    got.push(`+${add} ${RES_ICON[res]}`);
  }
  spawnRing(n.pos.x, n.pos.y + 0.6, n.pos.z, 0xe0d0a8, 3.6, 0.45);
  toast(`${n.def.icon} ${n.def.name} 파괴! ${got.join(' · ')}`, 2.4);
  sfx.skill('tail');
  updateInvHUD();
  if (app.craftOpen) renderCraft();
  return true;
}
function nodeReach(n) { return 4.6 + n.radius; }

/* ── 제작 ─────────────────────────────────────────────── */
const RECIPES = [
  { id: 'saddle', icon: '🐴', name: '드래곤 안장', desc: '길들인 드래곤에 씌워야 탈 수 있어요', cost: { wood: 3, stone: 2 } },
  { id: 'capsule', icon: '🔮', name: '드래곤 캡슐', desc: '약화된 야생 드래곤에게 던지는 포획 볼 (+1개)', cost: { wood: 2, stone: 2 } },
  { id: 'axe', icon: '🪓', name: '돌도끼', desc: '공격·채집 피해가 올라 나무·바위를 빨리 부숩니다', cost: { wood: 2, stone: 3 }, once: true },
  { id: 'feed', icon: '🍖', name: '특제 용사료', desc: '🍖 고기 +4 · 🐟 물고기 +4 · 🔥 불꽃열매 +3 · 🍎 황금사과 +3', cost: { ember: 2, gold: 2 } },
  { id: 'tonic', icon: '🧪', name: '회복약', desc: '체력을 가득 회복해요', cost: { gold: 2, stone: 1 } },
];
const RES_NAME = { wood: '🪵 목재', stone: '🪨 돌', ember: '🔥 불꽃열매', gold: '🍎 황금사과', meat: '🍖 고기', fish: '🐟 물고기', capsule: '🔮 캡슐' };
function canCraft(r) { return Object.entries(r.cost).every(([k, v]) => (player.inv[k] || 0) >= v); }
function craftItem(id) {
  const r = RECIPES.find((x) => x.id === id);
  if (!r) return false;
  if (r.once && app.craft[id] > 0) { toast(`${r.icon} ${r.name}은(는) 이미 가지고 있어요`, 1.8); sfx.deny(); return false; }
  if (!canCraft(r)) { toast('재료가 부족해요! 🌳 나무·🪨 바위를 탭해 부수고 🪨 작은 돌을 주워 오세요', 2.4); sfx.deny(); return false; }
  for (const [k, v] of Object.entries(r.cost)) player.inv[k] -= v;
  if (id === 'saddle') { app.craft.saddle++; toast(`🐴 드래곤 안장 제작 완료! 길들인 드래곤에게 씌워 탑승하세요`, 2.6); }
  else if (id === 'capsule') { player.inv.capsule = (player.inv.capsule || 0) + 1; toast(`🔮 드래곤 캡슐 제작 완료! 약화된 야생 드래곤에게 던져 포획하세요`, 2.6); }
  else if (id === 'axe') { app.craft.axe = 1; toast('🪓 돌도끼 제작 완료! 나무·바위를 훨씬 빨리 부술 수 있어요', 2.4); }
  else if (id === 'feed') { player.inv.meat += 4; player.inv.fish += 4; player.inv.ember += 3; player.inv.gold += 3; toast('🍖 특제 용사료 완성! 고기 +4 · 물고기 +4 · 불꽃열매 +3 · 황금사과 +3', 2.4); }
  else if (id === 'tonic') { player.hp = player.maxHp; toast('🧪 회복약을 마셔 체력을 가득 회복했다!', 2.2); }
  sfx.tame();
  updateInvHUD();
  renderCraft();
  saveWorld('craft');
  return true;
}
function openCraft() { app.craftOpen = true; renderCraft(); dom.craftPanel.classList.remove('hidden'); sfx.open(); }
function closeCraft() { app.craftOpen = false; dom.craftPanel.classList.add('hidden'); }
function renderCraft() {
  if (!dom.craftList) return;
  dom.craftList.innerHTML = RECIPES.map((r) => {
    const owned = r.once && app.craft[r.id] > 0;
    const cost = Object.entries(r.cost).map(([k, v]) => `<i class="${(player.inv[k] || 0) >= v ? 'ok' : 'lack'}">${RES_NAME[k] || k} ${player.inv[k] || 0}/${v}</i>`).join('');
    const btn = owned ? '<button type="button" disabled>보유 중</button>'
      : `<button type="button" data-craft="${r.id}" ${canCraft(r) ? '' : 'disabled'}>만들기</button>`;
    const extra = r.id === 'saddle' ? ` <b>×${app.craft.saddle}</b>` : '';
    return `<div class="craft-item${owned ? ' owned' : ''}">
      <span class="ci-em">${r.icon}</span>
      <div class="ci-nm"><b>${r.name}${extra}</b><span>${r.desc}</span><div class="ci-cost">${cost}</div></div>
      ${btn}</div>`;
  }).join('');
  dom.craftList.querySelectorAll('button[data-craft]').forEach((btn) => {
    btn.addEventListener('click', (ev) => { ev.preventDefault(); craftItem(btn.dataset.craft); });
  });
  if (dom.craftRes) {
    dom.craftRes.innerHTML = `<span>🪵 목재 <b>${player.inv.wood}</b></span><span>🪨 돌 <b>${player.inv.stone}</b></span><span>🔮 캡슐 <b>${player.inv.capsule || 0}</b></span><span>🐴 안장 <b>${app.craft.saddle}</b></span>`;
  }
}

/* ── 음식 투척 ───────────────────────────────────────── */
function foodMesh(type) {
  const g = new THREE.Group();
  if (type === 'meat') {
    const m = new THREE.MeshStandardMaterial({ color: 0xb4483e, roughness: 0.6 });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), m); b.scale.set(1.25, 0.82, 1); b.position.y = 0.04; g.add(b);
    const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 6), new THREE.MeshStandardMaterial({ color: 0xf0e6d0, roughness: 0.5 }));
    bone.rotation.z = Math.PI / 2; bone.position.set(0.05, 0.12, 0); g.add(bone);
  } else if (type === 'fish') {
    const m = new THREE.MeshStandardMaterial({ color: 0x5aa8d8, roughness: 0.35, metalness: 0.2 });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), m); b.scale.set(0.55, 0.9, 1.7); b.position.y = 0.16; g.add(b);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.26, 4), m); tail.rotation.x = -Math.PI / 2; tail.position.set(0, 0.16, -0.42); tail.scale.x = 0.25; g.add(tail);
  } else if (type === 'ember') {
    const m = new THREE.MeshStandardMaterial({ color: 0xff5a22, roughness: 0.45, emissive: 0xff4a12, emissiveIntensity: 0.8 });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), m); b.scale.set(1, 1.12, 1); b.position.y = 0.18; g.add(b);
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 6), new THREE.MeshBasicMaterial({ color: 0xffd05a, toneMapped: false })); fl.position.y = 0.42; g.add(fl);
  } else {
    const m = new THREE.MeshStandardMaterial({ color: 0xffcf3a, roughness: 0.25, metalness: 0.5, emissive: 0xffb020, emissiveIntensity: 0.35 });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), m); b.position.y = 0.18; g.add(b);
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.12, 5), new THREE.MeshStandardMaterial({ color: 0x6a4a20 })); st.position.y = 0.4; g.add(st);
  }
  return g;
}
function throwFood(type) {
  if (app.screen !== 'play') return false;
  if (player.riding) return false;
  if (cooldowns.food > 0) return false;
  let target = (focus && !focus.tamed && !focus.captured && !focus.exhausted && focus.sp.diet === type && distE(focus) < 40) ? focus : null;
  if (!target) {
    let bd = 34;
    for (const w of wilds) {
      if (w.exhausted || w.tamed || w.captured || w.sp.diet !== type) continue;
      const d = distE(w);
      if (d < bd) { bd = d; target = w; }
    }
  }
  if (target && !canTameNow(target)) { toast(tameBlockedMsg(target), 2.6); sfx.deny(); return false; }
  if ((player.inv[type] || 0) <= 0) { toast(`${FOODS[type].icon} ${FOODS[type].name} 재고가 없어요! 필드에서 채집하거나 제작해 보충하세요`, 2.2); sfx.deny(); return false; }
  cooldowns.food = 0.4;
  player.inv[type]--;
  updateInvHUD();
  let tx, tz;
  if (target) {
    const dx = player.pos.x - target.pos.x, dz = player.pos.z - target.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const off = target.radius * 0.55 + 1.6;
    tx = target.pos.x + (dx / d) * off; tz = target.pos.z + (dz / d) * off;
    if (heightAt(tx, tz) < WORLD.waterY - 0.8) { tx = target.pos.x; tz = target.pos.z; }
  } else {
    tx = player.pos.x + Math.sin(player.yaw) * 6; tz = player.pos.z + Math.cos(player.yaw) * 6;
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
  return true;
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

/* ── 길들이기·포만감·포획 성공 처리 ─────────────────── */
function hpFactor(e) { return 1 + (1 - e.hp / e.maxHp) * 0.9; }
function foodGainFor(e, type) {
  if (e.sp.diet !== type) return 0;
  return 16 * e.sp.tameMul * hpFactor(e);
}
function addTame(e, amt, showFloat = true) {
  if (e.tamed || e.captured || amt <= 0) return;
  if (!canTameNow(e)) return;
  e.tame = clamp(e.tame + amt, 0, 100);
  e.lastTameT = app.time;
  if (showFloat) spawnFloat(e.pos.x, dinoTopY(e), e.pos.z, `+${Math.round(amt)} 💚`, 'tame');
  if (e.tame >= 100) tameSuccess(e, { out: true, method: 'tame' });
}
function tameSuccess(e, opts = {}) {
  const idx = wilds.indexOf(e);
  if (idx >= 0) wilds.splice(idx, 1);
  removeTag(e);
  e.tamed = true; e.captured = false; e.exhausted = false; e.stun = 0; e.fleeT = 0; e.retaliateT = 0;
  e.level = 1; e.xp = 0; e.stage = e.stage || 1;
  e.maxHp = eMaxHp(e);
  e.hp = e.maxHp; e.tame = 100; e.full = 65; e.state = 'follow'; e.mode = 'follow';
  e.flying = false; e.alt = 0; e.targetFood = null;
  if (!e.name) e.name = e.sp.name;
  if (heightAt(e.pos.x, e.pos.z) < WORLD.waterY - 0.6) { const p = findLandNear(e.pos.x, e.pos.z, 150); e.pos.x = p.x; e.pos.z = p.z; }
  e.pos.y = heightAt(e.pos.x, e.pos.z);
  e.out = opts.out !== false;
  e.slot = party.length;
  party.push(e);
  dex.seen[e.sp.id] = 1;
  dex.caught[e.sp.id] = (dex.caught[e.sp.id] || 0) + 1;
  saveDex();
  const el = ELEMENTS[e.sp.el];
  sfx.tame();
  burstHearts(e, 8);
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, el.hex, 6 + e.radius * 2, 0.7);
  if (e.out) {
    syncEntity(e);
    toast(`🎉 ${e.sp.name} 길들이기 성공! 이제 내 동료다 — 파티에서 꺼내거나 탑승할 수 있어요`, 2.8);
  } else {
    e.group.visible = false; e.shadow.visible = false;
    toast(`🎉 포획 성공! ${e.sp.name}이(가) 드래곤 캡슐에 들어갔다! 🐉 파티에서 꺼내 보세요`, 2.8);
  }
  updatePartyCount();
  if (app.partyPanelOpen) renderParty();
  if (focus === e) focus = null;
  saveWorld(e.out ? 'tame' : 'capture');
  return e;
}
function exhaustWild(w) {
  w.exhausted = true; w.exhaustT = 30; w.hp = 0; w.stun = 0; w.fleeT = 0; w.retaliateT = 0; w.state = 'idle';
  w.flying = false; w.alt = 0;
  toast(`💫 ${w.sp.name}이(가) 지쳐 주저앉았다! 지금 🔮 캡슐을 던지면 포획 확률이 최고!`, 2.4);
  sfx.hurt();
}
function damageWild(w, dmg, fromPos, knock = 3, stun = 0, opts = {}) {
  if (!w || w.tamed || w.exhausted || w.captured) return 0;
  const real = Math.max(1, Math.round(dmg * (w.stun > 0 ? 1.15 : 1)));
  w.hp = Math.max(0, w.hp - real);
  w.lastHitT = app.time;
  spawnFloat(w.pos.x, w.pos.y + w.rig.height * 0.72, w.pos.z, '-' + real, 'dmg');
  if (opts.mult != null) announceType(opts.mult, w.pos.x, w.pos.y + w.rig.height + 0.7, w.pos.z);
  if (stun > 0) w.stun = Math.max(w.stun, stun);
  if (fromPos && knock > 0) {
    const dx = w.pos.x - fromPos.x, dz = w.pos.z - fromPos.z; const d = Math.hypot(dx, dz) || 1;
    w.knock.x += (dx / d) * knock * 3.2; w.knock.z += (dz / d) * knock * 3.2;
  }
  if (w.sp.temper === 'gentle') dexMarkSeen(w.sp.id);
  if (w.hp <= 0) { exhaustWild(w); return real; }
  if (w.sp.temper === 'gentle') { w.fleeT = 5.5; w.state = 'flee'; w.retaliateT = 0; }
  else if (w.sp.temper === 'neutral') { w.retaliateT = 9; w.state = 'chase'; w.rig.play('roar', 0.9); sfx.roar(clamp(w.sp.radius / 1.2, 0.6, 2)); }
  else { w.retaliateT = Math.max(w.retaliateT, 8); w.state = 'chase'; }
  return real;
}
function pressBond() {
  if (app.screen !== 'play' || player.riding) return;
  if (cooldowns.bond > 0) return;
  let best = null, bd = 1e9;
  for (const w of wilds) {
    if (w.captured) continue;
    const d = Math.hypot(w.pos.x - player.pos.x, w.pos.z - player.pos.z) - w.radius * 0.72;
    if (d < 4.2 && d < bd) { bd = d; best = w; }
  }
  if (!best) { toast('드래곤에게 가까이 다가가 🤝 교감해 보세요', 1.8); sfx.deny(); cooldowns.bond = 0.35; return; }
  if (!canTameNow(best)) { toast(tameBlockedMsg(best), 2.6); sfx.deny(); cooldowns.bond = 0.35; return; }
  if (best.state === 'chase' && best.stun <= 0 && best.retaliateT > 0) { toast(`${best.sp.name}이(가) 흥분했어요! 먼저 약화시키거나 멀리 도망가세요`, 2.2); sfx.deny(); cooldowns.bond = 0.4; return; }
  cooldowns.bond = 0.62;
  const gain = 9 * best.sp.tameMul * hpFactor(best) * (best.exhausted ? 3 : 1);
  best.rig.play('eat', 0.85);
  sfx.bond(); sfx.heart();
  addTame(best, gain, true);
  if (!best.tamed) burstHearts(best, 3);
  player.yaw = dampAngle(player.yaw, yawTo(player.pos.x, player.pos.z, best.pos.x, best.pos.z), 10, 1);
}

/* ── 공격·브레스·속성 상성 ───────────────────────────── */
function attackTarget(e) {
  if (!e || e.tamed) return false;
  const reach = player.riding ? (player.riding.sp.attackRange || 4) + 1.4 + e.radius * 0.7 : 4.5 + e.radius * 0.9;
  const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
  if (d > reach) { toast('⚔️ 조금 더 가까이 다가가서 공격하세요!', 1.8); sfx.deny(); return false; }
  player.yaw = yawTo(player.pos.x, player.pos.z, e.pos.x, e.pos.z);
  cooldowns.attack = 0;
  const hadItem = !!player.heldItem;
  pressAttack();
  _ipKey = '';
  renderInteract(true);
  if (!hadItem && !player.riding && dom.ipHint) {
    dom.ipHint.textContent = '⚠️ 핫바 아이템 없이 때리면 대미지가 들어가지 않아요! 패널을 닫고(✕) 하단 핫바에서 🪨 돌 · 🪵 목재를 든 뒤 다시 약화시키세요.';
    dom.ipHint.classList.add('warn');
  }
  return true;
}
// 도보 공격은 핫바에서 아이템을 들고 있어야만 약화 대미지가 들어간다
function attackDamageForHeld() {
  const h = player.heldItem;
  if (!h) return 0;
  if (h === 'stone' || h === 'wood') return app.craft.axe > 0 ? 30 : 20;
  if (h === 'axe') return 30;
  return 6; // 먹이류·캡슐 등은 소량 약화
}
function pressAttack() {
  if (app.screen !== 'play') return;
  if (player.riding) { ridingAttack(); return; }
  if (cooldowns.attack > 0) return;
  cooldowns.attack = 0.5;
  explorer.swing();
  const dmg = attackDamageForHeld();
  if (!player.heldItem || dmg <= 0) {
    toast('먼저 하단 핫바에서 아이템을 들어야 때릴 수 있어요! (🪨 돌·🪵 목재 등)', 2.2);
    sfx.deny();
    return;
  }
  const fxx = Math.sin(player.yaw), fzz = Math.cos(player.yaw);
  let hit = false;
  for (const w of wilds) {
    if (w.exhausted || w.captured) continue;
    const dx = w.pos.x - player.pos.x, dz = w.pos.z - player.pos.z; const d = Math.hypot(dx, dz) || 1;
    if (d > 4.2 + w.radius * 0.9) continue;
    if ((dx / d) * fxx + (dz / d) * fzz < 0.2) continue;
    damageWild(w, dmg, player.pos, 2.2);
    hit = true;
  }
  if (hit) {
    sfx.hit();
    if (dom.toast && /핫바에서 아이템을 들어야/.test(dom.toast.textContent)) { app.toastT = 0; dom.toast.classList.remove('show'); }
  } else sfx.throw_();
}
function ridingAttack() {
  const e = player.riding; if (!e) return;
  if (cooldowns.attack > 0) return;
  cooldowns.attack = 0.85;
  e.rig.play('attack', 0.55);
  explorer.swing();
  const sp = e.sp;
  const range = (sp.attackRange || 4) + 1.4 + e.radius * 0.3;
  const fxx = Math.sin(e.yaw), fzz = Math.cos(e.yaw);
  let hit = false;
  for (const w of wilds) {
    if (w.exhausted || w.captured) continue;
    const dx = w.pos.x - e.pos.x, dz = w.pos.z - e.pos.z; const d = Math.hypot(dx, dz) || 1;
    if (d > range + w.radius * 0.7) continue;
    if ((dx / d) * fxx + (dz / d) * fzz < 0.05) continue;
    const mult = typeMultiplier(sp.el, w.sp.el);
    damageWild(w, eDmg(e) * 1.6 * mult, e.pos, 3.5, 0, { mult });
    addXp(e, 6);
    hit = true;
  }
  if (hit) sfx.hit(); else sfx.bite();
}

function breathOrigin(e) {
  const f = e.radius * 0.5 + 0.9;
  return new THREE.Vector3(e.pos.x + Math.sin(e.yaw) * f, e.pos.y + e.rig.height * 0.8, e.pos.z + Math.cos(e.yaw) * f);
}
function useBreath() {
  if (app.screen !== 'play') return false;
  const e = player.riding;
  if (!e) { toast('드래곤에 탑승하면 속성 브레스를 쏠 수 있어요!', 1.8); return false; }
  if (app.breathCd > 0) { sfx.cooldown(); return false; }
  const el = e.sp.el, E = ELEMENTS[el];
  app.breathCd = BREATH_CD;
  app.breathCount++;
  e.rig.play('breath', 0.95);
  sfx.breath(el);
  app.shake = Math.max(app.shake, 0.22);
  const origin = breathOrigin(e);
  const yaw = e.yaw;
  // 1) 속성 브레스 파티클 (3D 스프라이트가 부채꼴로 뿜어져 나간다)
  const sp = 27 + e.radius * 1.2;
  const dy0 = e.flying ? -0.05 : -0.03;
  const dx = Math.sin(yaw), dz = Math.cos(yaw);
  const N = 34;
  for (let i = 0; i < N; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: breathTex(el), color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    const base = (0.45 + e.radius * 0.28) * (1 + (i % 3) * 0.2);
    s.scale.set(base, base, 1);
    s.position.copy(origin);
    s.visible = false;
    scene.add(s);
    const spd = sp * (0.7 + rand(0.5));
    const spread = 0.15;
    const off = rand(-spread, spread);
    const vx = (dx + Math.cos(yaw) * off) * spd;
    const vz = (dz - Math.sin(yaw) * off) * spd;
    const vy = dy0 * spd + rand(-0.05, 0.075) * spd;
    fx.push({
      kind: 'breath', mesh: s, t: 0, dur: 0.42 + rand(0.32), delay: (i / N) * 0.36,
      vx, vy, vz, base, grow: base * 2.4, grav: el === 'water' ? -5 : el === 'fire' ? 1.2 : 0,
      spin: rand(-2.5, 2.5),
    });
  }
  // 2) 부채꼴 판정 (사거리 20m·전방 78%)
  const range = 20 + e.radius * 1.2;
  const fxx = Math.sin(yaw), fzz = Math.cos(yaw);
  const hits = [];
  let topMult = 0;
  for (const w of wilds) {
    if (!w || w.exhausted || w.captured) continue;
    const wx = w.pos.x - e.pos.x, wz = w.pos.z - e.pos.z; const d = Math.hypot(wx, wz) || 1;
    if (d > range + w.radius) continue;
    if ((wx / d) * fxx + (wz / d) * fzz < 0.78) continue;
    const dy = Math.abs((w.pos.y + w.rig.height * 0.5) - (e.pos.y + e.rig.height * 0.5));
    if (dy > 8 + w.rig.height) continue;
    const mult = typeMultiplier(el, w.sp.el);
    const dmg = Math.round((eDmg(e) * 1.3 + 18) * mult);
    const stun = (el === 'storm' || el === 'ice') ? 1.8 : 0;
    const knock = el === 'water' ? 6 : 3.2;
    damageWild(w, dmg, e.pos, knock, stun, { mult });
    addXp(e, 10);
    hits.push(w.uid);
    if (mult > topMult) topMult = mult;
  }
  app.lastBreath = { el, t: app.time, hits: hits.length, mult: topMult || 1, note: typeNote(topMult || 1) };
  if (hits.length) { app.shake = Math.max(app.shake, 0.32); }
  return true;
}

/* ── 드래곤 캡슐 포획 (포켓몬식) ─────────────────────── */
let _capsuleProto = null;
function capsuleMesh() {
  if (!_capsuleProto) {
    const g = new THREE.Group();
    const r = 0.34;
    const top = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd8322a, roughness: 0.3, metalness: 0.15, emissive: 0xc21f14, emissiveIntensity: 0.55 }));
    g.add(top);
    const bot = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf6f3ec, roughness: 0.32, emissive: 0x777777, emissiveIntensity: 0.2 }));
    g.add(bot);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.03, r * 1.03, 0.1, 16), new THREE.MeshStandardMaterial({ color: 0x1c1c22, roughness: 0.4 }));
    g.add(band);
    const btn = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffe27a, emissive: 0xffc03a, emissiveIntensity: 1.8, roughness: 0.25 }));
    btn.position.z = r * 0.96; g.add(btn);
    const btn2 = btn.clone(); btn2.position.z = -r * 0.96; g.add(btn2);
    _capsuleProto = g;
  }
  const c = _capsuleProto.clone(true);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('255,225,150'), transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.scale.set(2.4, 2.4, 1); c.add(glow);
  c.rotation.order = 'YXZ';
  return c;
}
function captureChance(target) {
  let c = 0.25 + (target.tame / 100) * 0.55 + (1 - target.hp / target.maxHp) * 0.35 + (target.exhausted ? 0.15 : 0);
  if (c >= 0.9) return 1;
  return clamp(c, 0.08, 0.9);
}
function throwCapsule(target, forceResult) {
  if (app.screen !== 'play') return false;
  if (player.riding) { toast('탑승 중에는 캡슐을 던질 수 없어요! 내려서 던져 주세요', 2.0); sfx.deny(); return false; }
  if (!target) {
    let bd = 30;
    if (focus && !focus.tamed && !focus.captured && distE(focus) < bd) target = focus;
    else for (const w of wilds) { if (w.tamed || w.captured) continue; const d = distE(w); if (d < bd) { bd = d; target = w; } }
  }
  if (!target) { toast('던질 야생 드래곤이 가까이에 없어요!', 1.8); sfx.deny(); return false; }
  if (target.tamed || target.captured) return false;
  if (!canTameNow(target)) { toast(tameBlockedMsg(target), 2.6); sfx.deny(); return false; }
  if ((player.inv.capsule || 0) <= 0) { toast('🔮 드래곤 캡슐이 없어요! 🔨 제작에서 목재·돌로 만들 수 있어요', 2.3); sfx.deny(); return false; }
  player.inv.capsule--;
  updateInvHUD();
  target.captured = true; target.state = 'captured'; target.flying = false; target.alt = 0;
  target.pos.y = groundYOf(target.pos.x, target.pos.z);
  target.group.visible = false; target.shadow.visible = false;
  removeTag(target);
  if (focus === target) focus = null;
  const from = new THREE.Vector3(player.pos.x + Math.sin(player.yaw) * 0.7, player.pos.y + 1.5, player.pos.z + Math.cos(player.yaw) * 0.7);
  const to = new THREE.Vector3(target.pos.x, target.pos.y + target.rig.height * 0.45, target.pos.z);
  const mesh = capsuleMesh();
  mesh.position.copy(from);
  scene.add(mesh);
  const dist = from.distanceTo(to);
  const chance = forceResult === 'fail' ? 0.0001 : forceResult === 'catch' ? 1 : captureChance(target);
  captures.push({
    target, mesh, from: from.clone(), to: to.clone(), t: 0, dur: clamp(dist / 22, 0.32, 0.85),
    phase: 'fly', chance, success: forceResult === 'fail' ? false : (forceResult === 'catch' ? true : Math.random() < chance),
    shakes: 0, shakeT: 0, landAt: 0, done: false, name: target.sp.name,
  });
  player.yaw = dampAngle(player.yaw, yawTo(player.pos.x, player.pos.z, target.pos.x, target.pos.z), 10, 1);
  sfx.capsuleThrow();
  toast(`🔮 드래곤 캡슐을 던졌다! (포획 확률 ${Math.round(chance * 100)}%)`, 1.6);
  return true;
}
const CAP_SHAKE_DUR = 0.62, CAP_SHAKES = 3;
function updateCaptures(dt) {
  for (let i = captures.length - 1; i >= 0; i--) {
    const c = captures[i];
    if (c.phase === 'fly') {
      c.t += dt / c.dur;
      const t = Math.min(1, c.t);
      c.mesh.position.lerpVectors(c.from, c.to, t);
      c.mesh.position.y += Math.sin(Math.PI * t) * (1.4 + c.from.distanceTo(c.to) * 0.1);
      c.mesh.rotation.x += dt * 12; c.mesh.rotation.y += dt * 6;
      if (t >= 1) {
        c.phase = 'shake'; c.shakeT = 0; c.shakes = 0; c.landAt = app.time;
        c.mesh.position.copy(c.to); c.mesh.rotation.set(0, rand(TAU), 0);
        spawnRing(c.to.x, groundYOf(c.to.x, c.to.z) + 0.1, c.to.z, 0xfff0a0, 2.4, 0.45);
        sfx.capsuleClick();
      }
    } else if (c.phase === 'shake') {
      c.shakeT += dt;
      const cycle = Math.floor(c.shakeT / CAP_SHAKE_DUR);
      const within = (c.shakeT % CAP_SHAKE_DUR) / CAP_SHAKE_DUR;
      const amp = Math.sin(Math.PI * Math.min(1, within * 1.15));
      c.mesh.rotation.z = Math.sin(within * Math.PI * 6) * 0.5 * amp;
      c.mesh.position.x = c.to.x + Math.sin(within * Math.PI * 6) * 0.12 * amp;
      if (cycle > c.shakes) { c.shakes = cycle; sfx.capsuleShake(); spawnRing(c.to.x, c.to.y, c.to.z, c.success ? 0xa4f5b0 : 0xffb060, 1.6, 0.3); }
      const total = CAP_SHAKE_DUR * CAP_SHAKES + 0.32;
      if (c.shakeT >= total) {
        c.mesh.rotation.z = 0;
        if (c.success) {
          c.phase = 'done';
          sfx.capsuleCatch();
          const tg = c.target;
          spawnRing(c.to.x, c.to.y, c.to.z, ELEMENTS[tg.sp.el].hex, 8, 0.8);
          spawnRing(c.to.x, c.to.y, c.to.z, 0xffe27a, 11, 1.1);
          spawnRing(c.to.x, c.to.y, c.to.z, 0xffffff, 5, 0.5);
          burstHearts(tg, 8);
          // 별가루 파티클
          for (let k = 0; k < 14; k++) {
            const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('255,230,140'), transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
            const sc = 0.35 + rand(0.4); s.scale.set(sc, sc, 1); s.position.copy(c.to);
            scene.add(s);
            fx.push({ kind: 'capsulepop', mesh: s, t: 0, dur: 0.7 + rand(0.4), vy: rand(2.5, 6), ox: 0 });
            s.userData.vx = rand(-4, 4); s.userData.vz = rand(-4, 4);
          }
          tameSuccess(tg, { out: false, method: 'capture' });
          scene.remove(c.mesh);
          captures.splice(i, 1);
          continue;
        } else {
          // 앗! 빠져나왔다 — 드래곤이 다시 나타난다
          const tg = c.target;
          tg.captured = false; tg.state = 'idle'; tg.stateT = 1.2;
          tg.group.visible = tg.out !== false; tg.shadow.visible = true;
          tg.tame = clamp(tg.tame + 15, 0, 95);
          if (!tg.exhausted) {
            if (tg.sp.temper === 'gentle') tg.fleeT = 4;
            else { tg.retaliateT = 6; tg.state = 'chase'; }
            tg.pos.y = heightAt(tg.pos.x, tg.pos.z);
          }
          spawnRing(c.to.x, c.to.y, c.to.z, 0xffffff, 5, 0.5);
          spawnRing(c.to.x, c.to.y, c.to.z, ELEMENTS[tg.sp.el].hex, 7, 0.7);
          sfx.capsuleFail();
          toast(`💨 앗! ${tg.sp.name}이(가) 캡슐에서 빠져나왔다! (친밀도 +15 · 조금 더 약화시켜 다시 던져 보자)`, 2.8);
          syncEntity(tg);
          scene.remove(c.mesh);
          captures.splice(i, 1);
          continue;
        }
      }
    }
  }
}

/* ── 탑승·비행 ───────────────────────────────────────── */
function mountEntity(e) {
  if (player.riding || !e || !e.tamed) return false;
  if (!e.out) summonDragon(e, true);
  if (!e.saddled) {
    if ((app.craft.saddle || 0) <= 0) {
      toast('🐴 안장이 필요해요! 🔨 제작에서 드래곤 안장을 먼저 만들어 주세요', 2.8);
      sfx.deny();
      return false;
    }
    app.craft.saddle--;
    e.saddled = true;
    toast(`🐴 ${e.name}에게 안장을 씌웠다! 이제 탈 수 있어요`, 2.2);
    updateInvHUD();
    if (app.craftOpen) renderCraft();
    saveWorld('saddle');
  }
  player.riding = e;
  e.out = true;
  e.state = 'ridden';
  const rig = e.rig;
  rig.group.add(explorer.group);
  explorer.group.position.set(rig.seat.x, rig.seat.y, rig.seat.z);
  explorer.group.rotation.set(0, 0, 0);
  explorer.group.scale.setScalar(1);
  explorer.setRiding(true);
  player.flying = !!e.flying;
  player.alt = e.alt || 0;
  player.pos.set(e.pos.x, e.pos.y, e.pos.z);
  app.camPitch = e.flying ? 0.24 : 0.27;
  sfx.click();
  const el = ELEMENTS[e.sp.el];
  toast(`${e.sp.emoji} ${e.name} 탑승! 🪽 버튼으로 하늘을 날고 🔥 버튼으로 ${el.icon} ${el.name} 브레스를 쏘세요!`, 2.6);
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
  if (heightAt(px, pz) < WORLD.waterY - 0.5) { px = e.pos.x - rx * (e.radius + 0.9); pz = e.pos.z - rz * (e.radius + 0.9); }
  if (heightAt(px, pz) < WORLD.waterY - 0.5) { const p = findLandNear(e.pos.x, e.pos.z, 50); px = p.x; pz = p.z; }
  player.pos.set(px, heightAt(px, pz), pz);
  player.yaw = e.yaw;
  e.pos.y = heightAt(e.pos.x, e.pos.z);
  e.state = 'follow'; e.mode = e.mode === 'stay' ? 'stay' : 'follow';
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
  if (player.riding) { dismount(); return; }
  let best = null, bd = 1e9;
  for (const e of party) {
    if (!e.out) continue;
    const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
    if (d < 7 && d < bd) { bd = d; best = e; }
  }
  if (best) { mountEntity(best); return; }
  toast('가까이에 탑승할 드래곤이 없어요! 🐉 파티에서 꺼내거나 탑승하기를 눌러 보세요'); sfx.deny();
}
function toggleFly() {
  if (app.screen !== 'play') return false;
  const e = player.riding;
  if (!e) return false;
  if (!e.flying) {
    e.flying = true; player.flying = true;
    player.alt = Math.max(player.alt, 3.4); e.alt = player.alt;
    const el = ELEMENTS[e.sp.el];
    spawnRing(e.pos.x, e.pos.y + 0.4, e.pos.z, el.hex, e.radius * 2 + 5, 0.55);
    sfx.skill('fly');
    toast('🪽 하늘로 날아올랐다! ⬆️⬇️ 버튼으로 높이를 조절하고 🔥 브레스로 공격!', 2.4);
  } else {
    e.flying = false; player.flying = false; e.alt = 0; player.alt = 0;
    e.pos.y = heightAt(e.pos.x, e.pos.z);
    sfx.skill('fly');
    toast('🪽 천천히 내려왔다', 1.4);
  }
  updateActionButtons();
  return true;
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
  return { fx: Math.sin(cy), fz: Math.cos(cy), rx: -Math.cos(cy), rz: Math.sin(cy) };
}
function updatePlayer(dt) {
  const { jx, jy, mag } = readInput();
  if (player.riding) { updateRiding(dt, jx, jy, mag); return; }
  const swimming = heightAt(player.pos.x, player.pos.z) < WORLD.waterY - 0.85;
  player.swim = swimming;
  const sprintOn = isSprinting() && !swimming;
  player.sprinting = sprintOn && mag > 0.08;
  if (mag > 0.08) {
    const { fx, fz, rx, rz } = camBasis();
    let dx = fx * jy + rx * jx, dz = fz * jy + rz * jx;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const wantYaw = Math.atan2(dx, dz);
    const sharp = Math.abs(angleDiff(player.yaw, wantYaw)) > 1.2;
    const speed = (swimming ? SWIM_SPEED : (sprintOn ? WALK_SPEED * SPRINT_MUL : WALK_SPEED)) * (sharp ? 0.9 : 1);
    let nx = player.pos.x + dx * speed * mag * dt, nz = player.pos.z + dz * speed * mag * dt;
    const d = Math.hypot(nx, nz);
    const LIM = WORLD.playRadius;
    if (d > LIM) { nx = nx / d * LIM; nz = nz / d * LIM; }
    if (heightAt(nx, nz) < 46) { player.pos.x = nx; player.pos.z = nz; }
    player.yaw = dampAngle(player.yaw, wantYaw, sharp ? 16 : 12, dt);
    player.gait = damp(player.gait, mag * (sprintOn ? 1.55 : 1), 10, dt);
    if (app.camFollowPause <= 0 && jy > -0.2) app.camYaw = dampAngle(app.camYaw, player.yaw, 1.5, dt);
    player.stepT += dt * (sprintOn ? 2.7 : 0.8 + mag);
    if (player.stepT > 0.4) { player.stepT = 0; sfx.step(false); }
    if (sprintOn) {
      player.dustT += dt * (11 + mag * 5);
      if (player.dustT > 1) { player.dustT = 0; spawnDustPuff(player.pos.x - dx * 0.6, player.pos.y + 0.05, player.pos.z - dz * 0.6, rootDustColor(), 1.05); }
      if (Math.random() < dt * 9) spawnDustPuff(player.pos.x - dx * 0.9 + rand(-0.5, 0.5), player.pos.y + 0.05, player.pos.z - dz * 0.9 + rand(-0.5, 0.5), rootDustColor(), 0.7);
    } else player.dustT = 0;
  } else {
    player.gait = damp(player.gait, 0, 10, dt);
    player.dustT = 0;
  }
  const gh = heightAt(player.pos.x, player.pos.z);
  if (player.swim) player.pos.y = damp(player.pos.y, WORLD.waterY - 0.85, 8, dt);
  else player.pos.y = damp(player.pos.y, gh, 20, dt);
  explorer.group.position.copy(player.pos);
  explorer.group.rotation.y = player.yaw;
  explorer.update(dt, player.gait, app.time);
  explorer.body.rotation.x = lerp(explorer.body.rotation.x, player.swim ? 1.05 : 0, 1 - Math.exp(-10 * dt));
  explorer.body.position.y = lerp(explorer.body.position.y, player.swim ? 0.55 : 0, 1 - Math.exp(-10 * dt));
  for (const w of wilds) {
    if (w.captured) continue;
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
  if (mag > 0.08) { dx = fx * jy + rx * jx; dz = fz * jy + rz * jx; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
  let speed = 0;
  const wantYaw = (dx || dz) ? Math.atan2(dx, dz) : e.yaw;
  const sharp = (dx || dz) && Math.abs(angleDiff(e.yaw, wantYaw)) > 1.25;
  let pitch = 0;
  if (e.flying) {
    const fs = eSpd(e, (sp.flySpeed || 17) * MAP_SPEED);
    speed = mag > 0.08 ? fs * (0.72 + 0.28 * mag) * (boostOn ? 1.18 : 1) * (sharp ? 0.6 : 1) : 2.2;
    if (dx || dz) e.yaw = dampAngle(e.yaw, wantYaw, sharp ? 3.6 : 2.0, dt);
    e.pos.x += Math.sin(e.yaw) * speed * dt;
    e.pos.z += Math.cos(e.yaw) * speed * dt;
    const d = Math.hypot(e.pos.x, e.pos.z); const LIM = WORLD.playRadius - 8; if (d > LIM) { e.pos.x = e.pos.x / d * LIM; e.pos.z = e.pos.z / d * LIM; }
    let dAlt = ((input.up ? 7.5 : 0) - (input.down ? 8.5 : 0)) * dt;
    if (!input.up && !input.down && player.alt < 3.4) dAlt = 2.4 * dt;
    player.alt = clamp(player.alt + dAlt, 0, 52);
    e.alt = player.alt;
    pitch = input.up ? -0.18 : input.down ? 0.16 : 0.06;
    const ground = Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY);
    e.pos.y = ground + player.alt;
    if (input.down && player.alt <= 0.06) { e.flying = false; player.flying = false; e.alt = 0; player.alt = 0; sfx.skill('fly'); toast('🪽 착륙!', 1.4); updateActionButtons(); }
  } else {
    speed = mag > 0.08 ? eSpd(e, sp.mountedSpeed * MAP_SPEED) * (0.55 + 0.45 * mag) * (boostOn ? 1.22 : 1) * (sharp ? 0.42 : 1) : 0;
    if (dx || dz) e.yaw = dampAngle(e.yaw, wantYaw, sharp ? 4.8 : 2.8, dt);
    const nx = e.pos.x + Math.sin(e.yaw) * speed * dt, nz = e.pos.z + Math.cos(e.yaw) * speed * dt;
    if (heightAt(nx, nz) > WORLD.waterY - 0.7) { e.pos.x = nx; e.pos.z = nz; }
    else if (speed > 0) { if (speed < 6) pushFloatMsg('여기는 물이 깊어 들어갈 수 없어요!'); speed = 0; }
    const dR = Math.hypot(e.pos.x, e.pos.z); const LIM = WORLD.playRadius; if (dR > LIM) { e.pos.x = e.pos.x / dR * LIM; e.pos.z = e.pos.z / dR * LIM; }
    e.pos.y = heightAt(e.pos.x, e.pos.z);
  }
  e.full = Math.max(0, e.full - dt * 0.09);
  e.gait = damp(e.gait, speed > 0.3 ? clamp(speed / (sp.run || 6), 0.3, 1) : 0, 8, dt);
  e.moving = speed > 0.3;
  player.pos.set(e.pos.x, e.pos.y, e.pos.z);
  if (app.camFollowPause <= 0 && jy > -0.2) app.camYaw = dampAngle(app.camYaw, e.yaw, e.flying ? 1.15 : 1.6, dt);
  e.rig.update(app.time, dt, e.gait, { flying: e.flying, exhausted: false, pitch });
  e.group.position.copy(e.pos);
  e.group.rotation.y = e.yaw;
  if (speed > 1) { player.stepT += dt * (0.6 + speed / 8); if (player.stepT > 0.34) { player.stepT = 0; sfx.step(e.radius > 1.4); } }
  e.shadow.position.set(e.pos.x, Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY + 0.06), e.pos.z);
  const hAlt = Math.max(0, e.pos.y - Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY));
  const k = clamp(1 - hAlt / 55, 0.18, 1);
  e.shadow.scale.setScalar(e.radius * 1.45 * k);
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
  if (e.flying) return false;
  if (player.swim) return false;
  if (player.riding && player.riding.flying && player.alt > 2.5) return false;
  return true;
}
function updateWild(e, dt) {
  const sp = e.sp;
  if (e.captured) return;
  if (e.attackCd > 0) e.attackCd -= dt;
  if (e.knock.lengthSq() > 0.04) {
    const nx = e.pos.x + e.knock.x * dt, nz = e.pos.z + e.knock.z * dt;
    if (heightAt(nx, nz) > WORLD.waterY - 0.7) { e.pos.x = nx; e.pos.z = nz; }
    e.knock.multiplyScalar(Math.exp(-5.5 * dt));
  }
  const isFlyer = sp.biome === 'sky';
  if (e.exhausted) {
    e.exhaustT -= dt;
    if (e.exhaustT <= 0) {
      e.exhausted = false; e.hp = Math.round(e.maxHp * 0.4); e.state = 'idle'; e.stateT = 1.5;
      toast(`${sp.name}이(가) 다시 일어섰다`, 1.6);
    } else {
      e.gait = damp(e.gait, 0, 8, dt);
      e.flying = false; e.alt = damp(e.alt, 0, 3, dt);
      e.pos.y = groundYOf(e.pos.x, e.pos.z) + e.alt;
      e.rig.update(app.time, dt, 0, { flying: false, exhausted: true });
      syncEntity(e);
      return;
    }
  }
  if (e.stun > 0) {
    e.stun -= dt;
    e.gait = damp(e.gait, 0, 8, dt);
    e.rig.update(app.time, dt, 0, { flying: e.flying });
    e.pos.y = e.flying ? groundYOf(e.pos.x, e.pos.z) + e.alt : groundYOf(e.pos.x, e.pos.z);
    syncEntity(e);
    return;
  }
  if (e.fleeT > 0) e.fleeT -= dt;
  if (e.retaliateT > 0) e.retaliateT -= dt;
  if (e.tame > 0 && app.time - e.lastTameT > 9) e.tame = Math.max(0, e.tame - 1.0 * dt);

  const dP = distE(e);
  const playerAir = player.riding && player.riding.flying && player.alt > 2.5;
  let aggro = false;
  const aggroR = sp.aggro * (sp.temper === 'aggressive' ? AGGRO_DIST_MUL : 1);
  const canAggro = canReach(e) || (isFlyer && !playerAir && !player.swim);
  if (sp.temper === 'aggressive' && dP < aggroR && canAggro) aggro = true;

  const hungryFood = canTameNow(e) ? nearestFoodFor(e) : null;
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
    const range = e.radius + 1.5 + (player.riding ? player.riding.radius * 0.6 : 0);
    const altGap = Math.abs(e.pos.y - player.pos.y);
    if (dP < range && altGap < 7) {
      if (e.attackCd <= 0) {
        e.attackCd = sp.attackCd * (sp.temper === 'aggressive' ? AGGRO_CD_MUL : 1);
        e.rig.play('attack', 0.55);
        sfx.bite();
        wildAttack(e, Math.round(sp.dmg * (sp.temper === 'aggressive' ? AGGRO_DMG_MUL : 1)));
      }
    } else { speed = sp.run * 0.84 * (sp.temper === 'aggressive' ? AGGRO_CHASE_MUL : 1); gaitT = 1; }
    if (dP > aggroR * 2.4 + 18 && !(isFlyer && e.flying)) { e.state = 'idle'; e.stateT = 1; e.retaliateT = 0; }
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
        const a = rand(TAU), r = Math.sqrt(Math.random()) * e.homeR;
        e.wanderTarget.x = e.home.x + Math.cos(a) * r; e.wanderTarget.z = e.home.z + Math.sin(a) * r;
        e.idleActT -= 5;
      }
    }
  }

  e.moving = speed > 0.2;
  if (e.moving) {
    const dx = tx - e.pos.x, dz = tz - e.pos.z;
    const wantYaw = Math.atan2(dx, dz);
    e.yaw = dampAngle(e.yaw, wantYaw, 5, dt);
    const step = speed * WILD_SPEED * dt * (e.flying ? 1.25 : 1);
    const nx = e.pos.x + Math.sin(e.yaw) * step, nz = e.pos.z + Math.cos(e.yaw) * step;
    if (e.flying && isFlyer) { e.pos.x = nx; e.pos.z = nz; }
    else if (heightAt(nx, nz) > WORLD.waterY - 0.72) { e.pos.x = nx; e.pos.z = nz; }
    else if (e.state === 'wander') { e.state = 'idle'; e.stateT = rand(0.5, 1.5); }
    if (e.state === 'wander' && Math.hypot(e.pos.x - e.home.x, e.pos.z - e.home.z) > e.homeR + 4) { e.state = 'idle'; e.stateT = 0.6; }
  }

  if (isFlyer && !e.tamed) {
    // 약화되거나 추격·먹이 먹기·기절 상태면 내려앉는다
    const wantFly = !(e.state === 'toFood' || e.state === 'eat' || e.state === 'chase' || e.stun > 0 || e.hp <= e.maxHp * TAME_HP_RATIO + 1e-6);
    e.flying = wantFly;
    const targetAlt = e.flying ? e.flyAlt : 0;
    e.alt = damp(e.alt, targetAlt, e.flying ? 0.9 : 1.6, dt);
    if (!e.flying && e.alt < 0.05) e.alt = 0;
  } else if (!isFlyer && !e.tamed) {
    e.alt = 0; e.flying = false;
  }
  const gy = Math.max(heightAt(e.pos.x, e.pos.z), WORLD.waterY - 0.2);
  e.pos.y = gy + e.alt;
  e.gait = damp(e.gait, e.moving ? gaitT : 0, 8, dt);
  if (dP < 115) e.rig.update(app.time, dt, e.gait, { flying: e.flying, exhausted: false });
  syncEntity(e);
}
function wildAttack(e, dmg) {
  const riding = player.riding;
  const mult = riding ? typeMultiplier(e.sp.el, riding.sp.el) : 1;
  const real = riding ? Math.max(1, Math.round(dmg * 0.7 * mult)) : dmg;
  player.hp = Math.max(0, player.hp - real);
  app.shake = Math.max(app.shake, 0.28);
  flashDamage(); sfx.hurt();
  spawnFloat(player.pos.x, (riding ? player.pos.y + 2.2 + riding.rig.height * 0.3 : player.pos.y + 2.1), player.pos.z, '-' + real, 'dmg');
  if (riding && mult >= 1.5) announceType(mult, player.pos.x, player.pos.y + 2.6, player.pos.z);
  if (player.hp <= 0) faint();
}
function faint() {
  if (player.riding) dismount(true);
  player.hp = player.maxHp;
  const p = findLandNear(app.spawn.x, app.spawn.z + 6, 30);
  player.pos.set(p.x, heightAt(p.x, p.z), p.z); player.yaw = Math.PI; app.camYaw = Math.PI; player.swim = false;
  for (const e of party) {
    if (!e.out) continue;
    const a = rand(TAU);
    const q = findLandNear(p.x + Math.cos(a) * (4 + e.radius), p.z + Math.sin(a) * (4 + e.radius), 30);
    e.pos.set(q.x, heightAt(q.x, q.z), q.z); e.alt = 0; e.flying = false; e.yaw = player.yaw;
  }
  toast('💫 정신을 잃었다… 눈을 뜨니 캠프다', 2.8);
  updateHUD();
}

/* ── 동료(꺼낸 드래곤) 업데이트 ──────────────────────── */
function companionAttack(e, w) {
  e.rig.play('attack', 0.55);
  const mult = typeMultiplier(e.sp.el, w.sp.el);
  const dmg = Math.round(eDmg(e) * 1.4 * mult);
  damageWild(w, dmg, e.pos, 2.5, 0, { mult });
  addXp(e, 10);
  sfx.bite();
}
function updateCompanion(e, dt) {
  if (e === player.riding) return;
  if (!e.out) return;
  const sp = e.sp;
  if (e.attackCd > 0) e.attackCd -= dt;
  if (e.stun > 0) e.stun -= dt;
  e.full = Math.max(0, e.full - dt * 0.09);
  if (e.knock.lengthSq() > 0.04) {
    const nx = e.pos.x + e.knock.x * dt, nz = e.pos.z + e.knock.z * dt;
    if (heightAt(nx, nz) > WORLD.waterY - 0.7) { e.pos.x = nx; e.pos.z = nz; }
    e.knock.multiplyScalar(Math.exp(-5.5 * dt));
  }
  let hostile = null, hd = 1e9;
  if (e.mode !== 'stay') {
    for (const w of wilds) {
      if (w.exhausted || w.captured) continue;
      const d = Math.hypot(w.pos.x - e.pos.x, w.pos.z - e.pos.z);
      const threatening = w.state === 'chase' || w.retaliateT > 0 || w.lastHitT > app.time - 4;
      if (threatening && d < 26 && d < hd) { hostile = w; hd = d; }
    }
  }
  let tx = e.pos.x, tz = e.pos.z, speed = 0, gaitT = 0.4;
  if (hostile) {
    tx = hostile.pos.x; tz = hostile.pos.z;
    const range = e.radius * 0.8 + hostile.radius * 0.8 + 2.4;
    const altGap = Math.abs(hostile.pos.y - e.pos.y);
    if (hd < range && altGap < 8) {
      if (e.attackCd <= 0) { e.attackCd = 1.45; companionAttack(e, hostile); }
    } else { speed = eSpd(e, sp.run * 0.92); gaitT = 1; }
  } else if (e.mode === 'stay') {
    speed = 0;
  } else {
    const idx = e.slot;
    const side = (idx % 2 ? 1 : -1) * (0.6 + 0.4 * (Math.floor(idx / 2) % 2));
    const back = (2.0 + e.radius * 1.5) * (1 + Math.floor(idx / 4) * 0.5);
    const fxx = Math.sin(player.yaw), fzz = Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    tx = player.pos.x - fxx * back + rx * side * back * 0.7;
    tz = player.pos.z - fzz * back + rz * side * back * 0.7;
    const dp = distE(e);
    const d = Math.hypot(tx - e.pos.x, tz - e.pos.z);
    if (dp > 90) {
      const a = rand(TAU);
      const q = findLandNear(player.pos.x + Math.cos(a) * (3 + e.radius), player.pos.z + Math.sin(a) * (3 + e.radius), 40);
      if (heightAt(q.x, q.z) > WORLD.waterY + 0.3) { e.pos.x = q.x; e.pos.z = q.z; e.pos.y = heightAt(q.x, q.z); e.alt = 0; e.yaw = player.yaw; }
    } else if (d > 1.8) {
      speed = (dp > 18 ? eSpd(e, sp.run * 0.98) : dp > 7 ? eSpd(e, sp.run * 0.72) : eSpd(e, sp.walk * 1.55)) * MAP_SPEED;
      gaitT = dp > 18 ? 1 : dp > 7 ? 0.72 : 0.42;
    }
  }
  e.moving = speed > 0.2;
  if (e.moving) {
    const dx = tx - e.pos.x, dz = tz - e.pos.z;
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 5, dt);
    const step = speed * dt;
    const nx = e.pos.x + Math.sin(e.yaw) * step, nz = e.pos.z + Math.cos(e.yaw) * step;
    if (heightAt(nx, nz) > WORLD.waterY - 0.72) { e.pos.x = nx; e.pos.z = nz; }
    else { e.state = 'idle'; }
  }
  e.flying = false; e.alt = 0;
  e.pos.y = heightAt(e.pos.x, e.pos.z);
  e.gait = damp(e.gait, e.moving ? gaitT : 0, 8, dt);
  if (distE(e) < 105) e.rig.update(app.time, dt, e.gait, { flying: false });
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
  if (ridden) {
    const fly = ridden.flying;
    dist = 8.0 + ridden.radius * 3.4 + (fly ? 4.2 + player.alt * 0.1 : 0);
    lookY = ridden.rig.height * 0.6 + (fly ? -0.3 : 0);
    basePitch = 0.3;
  } else { dist = 9.4; lookY = 1.5; basePitch = 0.27; }
  const targetPos = ridden ? ridden.pos : player.pos;
  const tgt = new THREE.Vector3(targetPos.x, targetPos.y + lookY * 0.82, targetPos.z);
  const cp = clamp(app.camPitch, 0.05, 1.15);
  const horiz = Math.cos(cp) * dist, vert = Math.sin(cp) * dist + 1.0 + (ridden && ridden.flying ? player.alt * 0.05 : 0);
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
    if (w.tamed || w.captured) continue;
    const d = distE(w);
    if (d < 24 && !dex.seen[w.sp.id]) dexMarkSeen(w.sp.id);
    const lim = w.exhausted ? 42 : 34;
    if (d < lim && d < bd) { bd = d; best = w; }
  }
  focus = best;
}
function updateTags() {
  const W = innerWidth, H = innerHeight;
  const v = new THREE.Vector3();
  const place = (e, txt, cls) => {
    const y = e.pos.y + e.rig.height * 0.98 + 0.4;
    v.set(e.pos.x, y, e.pos.z).project(camera);
    if (v.z > 1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.1) { if (e.tagEl) e.tagEl.style.display = 'none'; return; }
    if (!e.tagEl) { const el = document.createElement('div'); el.className = 'tag'; dom.tags.appendChild(el); e.tagEl = el; }
    if (e.tagText !== txt + cls) {
      if (!e.tagEl.firstChild) e.tagEl.innerHTML = `<i class="dot"></i><span class="nm"></span><span class="pct"></span>`;
      e.tagEl.firstChild.style.color = cls.color;
      e.tagEl.querySelector('.nm').textContent = txt;
      e.tagEl.querySelector('.pct').textContent = cls.pct || '';
      e.tagEl.classList.toggle('exh', !!cls.exh);
      e.tagEl.classList.toggle('focus', !!cls.focus);
      e.tagEl.classList.toggle('tamed', !!cls.tamed);
      e.tagText = txt + cls;
    }
    e.tagEl.style.display = 'flex';
    e.tagEl.style.left = ((v.x * 0.5 + 0.5) * W).toFixed(1) + 'px';
    e.tagEl.style.top = ((-v.y * 0.5 + 0.5) * H).toFixed(1) + 'px';
    e.tagEl.classList.toggle('focus', !!cls.focus);
    e.tagEl.classList.toggle('exh', !!cls.exh);
    e.tagEl.classList.toggle('tamed', !!cls.tamed);
  };
  for (const w of wilds) {
    if (w.captured) { if (w.tagEl) w.tagEl.style.display = 'none'; continue; }
    const d = distE(w);
    if (d > 46) { if (w.tagEl) w.tagEl.style.display = 'none'; continue; }
    const tp = TEMPERS[w.sp.temper];
    place(w, `${w.sp.name}`, { color: tp.color, pct: (w.exhausted ? '💫' : '') + `${Math.round(w.tame)}%`, focus: focus === w, exh: w.exhausted });
  }
  for (const e of party) {
    if (!e.out || e === player.riding) { if (e.tagEl) e.tagEl.style.display = 'none'; continue; }
    const d = distE(e);
    if (d > 34) { if (e.tagEl) e.tagEl.style.display = 'none'; continue; }
    place(e, `⭐${e.name} Lv.${e.level}${e.stage > 1 ? '✦' : ''}`, { color: '#ffd27a', pct: '', tamed: true });
  }
}
function removeTag(e) { if (e.tagEl) { e.tagEl.remove(); e.tagEl = null; e.tagText = ''; } }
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
  dom.hpFill.style.width = clamp(player.hp / player.maxHp * 100, 0, 100) + '%';
  dom.hpText.textContent = Math.ceil(player.hp);
  const f = focus;
  if (f) {
    dom.focusCard.classList.remove('hidden');
    const tp = TEMPERS[f.sp.temper];
    const el = ELEMENTS[f.sp.el];
    const fcCanTame = !f.tamed && canTameNow(f);
    const fcHpPct = Math.round(f.hp / f.maxHp * 100);
    const hint = fcCanTame
      ? (f.exhausted ? '💫 기절 상태! 지금 🔮 캡슐을 던지면 포획 확률 최고!' : '💚 길들이기 가능! 🔮 캡슐을 던지거나 먹이·🤝 교감하세요')
      : `💪 아직 기운이 넘쳐요 — ${player.heldItem ? '' : '하단 핫바에서 아이템을 들고 '}공격으로 약화시키세요! (HP ${fcHpPct}%)`;
    const key = f.uid + '|' + Math.round(f.hp) + '|' + Math.round(f.tame) + '|' + f.exhausted + '|' + hint;
    dom.fcHint.classList.toggle('tameable', fcCanTame);
    if (key !== _lastFocusText) {
      _lastFocusText = key;
      dom.fcName.textContent = f.sp.name;
      dom.fcTemper.textContent = `${tp.icon} ${tp.name}`;
      dom.fcTemper.className = 'temper-chip ' + f.sp.temper;
      dom.fcDiet.textContent = `${el.icon}`;
      dom.fcHp.style.width = clamp(f.hp / f.maxHp * 100, 0, 100) + '%';
      dom.fcTame.style.width = clamp(f.tame, 0, 100) + '%';
      dom.fcTameT.textContent = Math.round(f.tame) + '%';
      dom.fcHint.textContent = hint;
    }
  } else dom.focusCard.classList.add('hidden');
  const r = player.riding;
  const el = r ? ELEMENTS[r.sp.el] : null;
  const chipTxt = r ? `${r.sp.emoji} ${r.name} 탑승 · Lv.${r.level}${r.stage > 1 ? '✦' : ''} · ${el.icon} ${el.name}${r.flying ? ` · 고도 ${Math.round(player.alt)}m` : ' · 🪽 날기'}` : '';
  if (chipTxt !== _lastLeft) {
    _lastLeft = chipTxt;
    if (r) { dom.rideChip.textContent = chipTxt; dom.rideChip.classList.remove('hidden'); }
    else dom.rideChip.classList.add('hidden');
  }
  updateButtonCooldowns();
  if (ipTarget) {
    const e = ipTarget.e;
    const key = `${e.tamed}|${e.mode}|${e.out}|${e.exhausted}|${e.stun > 0}|${app.selFood}|${player.riding === e}|${Math.round(e.full)}|${player.heldItem || ''}|${player.inv.meat},${player.inv.fish},${player.inv.ember},${player.inv.gold},${player.inv.capsule}`;
    if (key !== _ipKey) { _ipKey = key; renderInteract(true); } else renderInteract(false);
  }
  if (app.toastT > 0) { app.toastT -= dt; if (app.toastT <= 0) dom.toast.classList.remove('show'); }
}
function updateButtonCooldowns() {
  const r = player.riding;
  if (!dom.rbBreath) return;
  if (r) {
    const cd = app.breathCd || 0;
    dom.rbBreath.classList.toggle('on-cd', cd > 0.05);
    const t = dom.rbBreath.querySelector('.cdt');
    if (t) t.textContent = cd > 0.05 ? (cd >= 1 ? Math.ceil(cd) : cd.toFixed(1)) : '';
  } else dom.rbBreath.classList.remove('on-cd');
}

/* ── 핫바 아이템 들기 ─────────────────────────────────── */
const HELD_LABELS = {
  meat: '🍖 고기', fish: '🐟 물고기', ember: '🔥 불꽃열매', gold: '🍎 황금사과',
  capsule: '🔮 드래곤 캡슐', wood: '🪵 목재', stone: '🪨 돌',
};
const HOTBAR_ORDER = ['meat', 'fish', 'ember', 'gold', 'capsule', 'wood', 'stone'];
function isHeldKind(kind) { return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(HELD_LABELS, kind); }
function heldItemCount(kind) {
  if (isHeldKind(kind)) return player.inv[kind] || 0;
  return 0;
}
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
}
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
  sfx?.click();
  saveWorld('held');
  return 'equipped';
}
function updateInvHUD() {
  const set = (el, v) => { if (el) el.textContent = v; };
  set(dom.resMeat, player.inv.meat);
  set(dom.resFish, player.inv.fish);
  set(dom.resEmber, player.inv.ember);
  set(dom.resGold, player.inv.gold);
  set(dom.resCapsule, player.inv.capsule || 0);
  set(dom.resWood, player.inv.wood || 0);
  set(dom.resStone, player.inv.stone || 0);
  if (dom.hotbar) {
    for (const slot of dom.hotbar.children) {
      if (slot.classList.contains('hidden')) continue;
      const num = slot.querySelector('.hb-num');
      const v = num ? Number(num.textContent) || 0 : 0;
      slot.classList.toggle('zero', v <= 0);
    }
  }
  syncHeldItem();
  if (dom.craftOpen && app.craftOpen) renderCraft();
}
function updatePartyCount() { if (dom.partyCount) dom.partyCount.textContent = party.length; }

function updateActionButtons() {
  const r = player.riding;
  if (dom.rideBar) dom.rideBar.classList.toggle('hidden', !r);
  if (r && dom.rbBreath) {
    const el = ELEMENTS[r.sp.el];
    const ico = dom.rbBreath.querySelector('.ico');
    if (ico) ico.textContent = el.icon;
    dom.rbBreath.setAttribute('aria-label', `${el.name} 브레스`);
    dom.rbBreath.style.background = `radial-gradient(circle at 35% 28%, ${el.color}, #7a2a12 78%)`;
    if (dom.rbFly) { dom.rbFly.classList.toggle('on', !!r.flying); const lb = dom.rbFly.querySelector('.lb'); if (lb) lb.textContent = r.flying ? '착륙' : '날기'; }
    for (const b of [dom.rbUp, dom.rbDown]) if (b) b.classList.toggle('dim', !r.flying);
  }
  updateInvHUD();
}

/* ── 드래곤 상호작용 패널 ─────────────────────────────── */
let ipTarget = null;
let _ipKey = '';
const DIET_LABEL = { meat: '🍖 고기', fish: '🐟 물고기', ember: '🔥 불꽃열매', gold: '🍎 황금사과' };
function openInteract(target) {
  ipTarget = target; _ipKey = '';
  dom.interact.classList.remove('hidden');
  if (target.kind === 'dino') app.selFood = target.e.sp.diet;
  renderInteract(true);
  sfx.open();
}
function closeInteract() { ipTarget = null; dom.interact.classList.add('hidden'); }
function feedEntity(e, type) {
  if (!e) return false;
  const dist = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
  if (dist > 13) { toast('조금 더 가까이 다가가 주세요!', 1.8); sfx.deny(); return false; }
  if (e.sp.diet !== type) {
    toast(`이 드래곤은 ${DIET_LABEL[e.sp.diet]}만 좋아해요! ${FOODS[type].icon} ${FOODS[type].name}는 맞지 않아요`, 2.6);
    sfx.deny(); return false;
  }
  if (!e.tamed && !canTameNow(e)) { toast(tameBlockedMsg(e), 2.6); sfx.deny(); return false; }
  if ((player.inv[type] || 0) <= 0) { toast(`${FOODS[type].icon} ${FOODS[type].name} 재고가 없어요! 필드에서 채집하거나 제작해 보충하세요`, 2.2); sfx.deny(); return false; }
  if (cooldowns.feed > 0) return false;
  cooldowns.feed = 0.5;
  player.inv[type]--; updateInvHUD();
  e.rig.play('eat', 1.0); sfx.eat(); sfx.heart();
  if (e.tamed) {
    // 밥 주기: 포만감 충전 + HP 회복 + 경험치 → 레벨업·진화
    const full0 = e.full, hp0 = e.hp;
    e.full = clamp(e.full + 30, 0, 100);
    e.hp = Math.min(e.maxHp, e.hp + Math.round(e.maxHp * 0.2));
    spawnFloat(e.pos.x, dinoTopY(e), e.pos.z, `+${Math.round(e.full - full0)} 🍗 포만감`, 'full');
    spawnFloat(e.pos.x, dinoTopY(e) + 0.55, e.pos.z, `+${e.hp - hp0} ❤️`, 'tame');
    if (e.full > 0) {
      const before = e.level;
      addXp(e, 15);
      spawnFloat(e.pos.x, dinoTopY(e) + 1.05, e.pos.z, `+15 XP ${FOODS[type].icon}`, 'tame');
      if (e.level > before) spawnFloat(e.pos.x, dinoTopY(e) + 1.5, e.pos.z, `⬆ Lv.${e.level}`, 'love');
    }
    burstHearts(e, 2);
  } else {
    const gain = foodGainFor(e, type);
    addTame(e, gain, false);
    if (!e.tamed) {
      spawnFloat(e.pos.x, dinoTopY(e), e.pos.z, `+${Math.round(gain)} 💚 ${FOODS[type].icon}`, 'tame');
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
  const e = ipTarget.e;
  const sp = e.sp, tp = TEMPERS[sp.temper], el = ELEMENTS[sp.el];
  if (full) {
    dom.ipEmoji.textContent = sp.emoji;
    dom.ipName.textContent = e.tamed ? e.name : sp.name;
    dom.ipSub.textContent = `${sp.en} · ${el.icon} ${el.name} 속성`;
    dom.ipTemper.textContent = `${tp.icon} ${tp.name}`; dom.ipTemper.className = 'temper-chip ' + sp.temper;
    dom.ipDiet.textContent = `좋아하는 먹이 ${DIET_LABEL[sp.diet]}`;
    dom.ipState.textContent = e.tamed ? (e.out ? '내 동료' : '🔮 볼 속') : e.exhausted ? '💫 기절' : (!e.tamed && canTameNow(e)) ? '💚 포획·길들이기 가능!' : e.stun > 0 ? '😵 마비' : '야생';
    dom.ipState.className = 'ip-pill' + (e.tamed ? ' tamed' : '') + ((!e.tamed && canTameNow(e)) ? ' tameable' : '');
    dom.ipTameRow.classList.toggle('hidden', e.tamed);
    dom.ipXpRow.classList.toggle('hidden', !e.tamed);
    dom.ipFullRow.classList.toggle('hidden', !e.tamed);
    const ipHpPct = Math.round(e.hp / e.maxHp * 100);
    const nextEv = e.stage < 3 ? EVOLVE_LEVELS[e.stage - 1] : null;
    dom.ipHint.textContent = e.tamed
      ? `${DIET_LABEL[sp.diet]}을(를) 주면 포만감·HP 회복 + 경험치! ${nextEv ? `Lv.${nextEv}에서 ${e.stage === 1 ? '진화' : '초진화'}!` : '최종 초진화 완료 ✦'} (포만감이 0이면 경험치를 못 얻어요)`
      : e.exhausted ? `💫 지쳐 쓰러진 상태! 지금 🔮 캡슐을 던지면 포획 확률이 최고예요. ${DIET_LABEL[sp.diet]}을(를) 먹이거나 🤝 교감해도 좋아요.`
      : !canTameNow(e) ? `💪 아직 기운이 넘쳐요! ${player.heldItem ? '' : '하단 핫바에서 아이템을 들고 '}공격으로 HP를 80% 이하로 낮춰야 포획·길들이기가 가능해요. (현재 HP ${ipHpPct}%)`
      : `💚 길들이기 가능! 약화됨 — 🔮 캡슐을 던지거나 ${DIET_LABEL[sp.diet]}을(를) 먹이거나 곁에서 🤝 교감하세요.`;
    dom.ipHint.classList.remove('warn');
    dom.ipFoods.innerHTML = DIET_ORDER.map((f) => {
      const fd = FOODS[f], n = player.inv[f] || 0;
      return `<button class="ip-food ${app.selFood === f ? 'sel' : ''} ${sp.diet === f ? 'fav' : ''} ${n <= 0 ? 'empty' : ''}" data-food="${f}"><span class="fi">${fd.icon}</span>${f === 'gold' ? '사과' : f === 'ember' ? '열매' : fd.name}<small>${n}</small></button>`;
    }).join('');
    if (e.tamed) {
      dom.ipActions.innerHTML = `
        <button class="ip-btn primary" data-iact="feed">${FOODS[sp.diet].icon} 밥 주기 · 성장</button>
        <button class="ip-btn blue" data-iact="mount">${player.riding === e ? '🐴 탑승 중' : '🐴 탑승하기'}</button>
        <button class="ip-btn ghost" data-iact="${e.out ? 'recall' : 'summon'}">${e.out ? '🔮 볼에 넣기' : '✨ 꺼내기'}</button>
        <button class="ip-btn ghost" data-iact="mode">${e.mode === 'stay' ? '🚶 따라오기' : '🛑 대기하기'}</button>
        <button class="ip-btn ghost" data-iact="rename">✏️ 이름 짓기</button>
        <button class="ip-btn ghost" data-iact="close">닫기</button>`;
    } else {
      dom.ipActions.innerHTML = `
        <button class="ip-btn primary" data-iact="feed">${FOODS[sp.diet].icon} 길들이기 · 먹이 주기</button>
        <button class="ip-btn blue" data-iact="capsule">🔮 캡슐로 포획 (${player.inv.capsule || 0}개)</button>
        <button class="ip-btn red" data-iact="attack">⚔️ 약화시키기${player.heldItem ? ` · ${HELD_LABELS[player.heldItem] || player.heldItem}` : ' · 핫바 아이템 필요'}</button>
        <button class="ip-btn ghost" data-iact="bond">🤝 교감하기</button>
        <button class="ip-btn ghost" data-iact="close">닫기</button>`;
    }
    bindInteractFoods();
    bindInteractActions();
  }
  dom.ipLevel.textContent = `Lv.${e.level}${e.stage > 1 ? ` · ${stageName(e)}${e.stage >= 3 ? '✦' : '✦'}(${e.stage}단계)` : ''}`;
  dom.ipHp.style.width = clamp(e.hp / e.maxHp * 100, 0, 100) + '%';
  dom.ipHpTxt.textContent = `${Math.ceil(e.hp)}/${e.maxHp}`;
  if (!e.tamed) {
    dom.ipTame.style.width = clamp(e.tame, 0, 100) + '%';
    dom.ipTameT.textContent = Math.round(e.tame) + '%';
  } else {
    dom.ipFull.style.width = clamp(e.full, 0, 100) + '%';
    dom.ipFullTxt.textContent = Math.round(e.full) + '%';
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
function renameDragon(e) {
  if (!e || !e.tamed) return;
  let v = null;
  try { v = window.prompt('드래곤 이름을 지어 주세요 (최대 12자)', e.name || e.sp.name); } catch { v = null; }
  if (v === null || v === undefined) return;
  v = String(v).trim().slice(0, 12);
  if (!v) v = e.sp.name;
  e.name = v;
  toast(`✏️ 이름을 「${e.name}」로 지었어요!`, 1.8);
  saveWorld('rename');
  if (app.partyPanelOpen) renderParty();
  _ipKey = ''; renderInteract(true);
}
function bindInteractActions() {
  dom.ipActions.querySelectorAll('button[data-iact]').forEach((btn) => btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    const act = btn.dataset.iact;
    if (act === 'close') { closeInteract(); return; }
    if (!ipTarget) return;
    const e = ipTarget.e;
    if (act === 'attack') { attackTarget(e); return; }
    if (act === 'capsule') { throwCapsule(e); _ipKey = ''; renderInteract(true); return; }
    if (act === 'feed') feedEntity(e, app.selFood);
    else if (act === 'bond') {
      const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius * 0.72;
      if (d > 4.2) { toast('🤝 교감은 드래곤 바로 곁에서만 가능해요!', 2.0); sfx.deny(); }
      else { cooldowns.bond = 0; pressBond(); _ipKey = ''; renderInteract(true); }
    } else if (act === 'mount') {
      if (player.riding === e) { closeInteract(); return; }
      const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
      if (d > 30 || !e.out) summonDragon(e, true);
      closeInteract();
      mountEntity(e);
    } else if (act === 'recall') { closeInteract(); recallDragon(e); }
    else if (act === 'summon') { summonDragon(e); _ipKey = ''; renderInteract(true); }
    else if (act === 'rename') renameDragon(e);
    else if (act === 'mode') {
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
  const focal = H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  const cands = [];
  const consider = (kind, ref, e, radius, hOff) => {
    const cy2 = hOff != null
      ? ref.pos.y + hOff
      : (e ? ref.pos.y + Math.min(e.rig.height * 0.55, 3.2) : ref.pos.y + 1.5);
    _projV.set(ref.pos.x, cy2, ref.pos.z).project(camera);
    if (_projV.z > 1) return;
    const dist = camera.position.distanceTo(_projV);
    const sx = (_projV.x * 0.5 + 0.5) * W + rect.left, sy = (-_projV.y * 0.5 + 0.5) * H + rect.top;
    const pxR = (radius / Math.max(1, dist)) * focal;
    const d = Math.hypot(sx - cx, sy - cy);
    const score = d / (pxR + 26);
    if (score < 1.15) cands.push({ kind, e, n: ref, group: ref.group, score, d });
  };
  for (const w of wilds) if (!w.captured && distE(w) < 100) consider('dino', w, w, w.sp.radius * (w.flying ? 1.5 : 1.15));
  for (const c of party) if (c.out && c !== player.riding && distE(c) < 80) consider('dino', c, c, c.radius * 1.15);
  for (const n of nodes) if (n.alive && Math.hypot(n.x - player.pos.x, n.z - player.pos.z) < 90) consider('node', n, null, n.radius, n.hOff);
  for (const p of pickups) if (p.active && Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < 60) consider('pickup', { pos: new THREE.Vector3(p.x, p.y, p.z), group: p.mesh }, null, 0.5, 0.28);
  if (!cands.length) return null;
  cands.sort((a, b) => a.score - b.score);
  _ndc.x = ((cx - rect.left) / W) * 2 - 1;
  _ndc.y = -((cy - rect.top) / H) * 2 + 1;
  raycaster.setFromCamera(_ndc, camera);
  const groups = cands.filter((c) => c.score < 1.15).map((c) => c.group);
  const hits = raycaster.intersectObjects(groups, true);
  if (hits.length) {
    let o = hits[0].object;
    while (o) {
      for (const w of wilds) if (w.group === o) return { kind: 'dino', e: w };
      for (const c of party) if (c.group === o) return { kind: 'dino', e: c };
      for (const n of nodes) if (n.group === o) return { kind: 'node', n };
      for (const p of pickups) if (p.mesh === o) return { kind: 'pickup', p };
      o = o.parent;
    }
  }
  const best = cands[0];
  if (best && best.score < 0.92) {
    if (best.kind === 'node') return { kind: 'node', n: best.n };
    if (best.kind === 'pickup') return { kind: 'pickup', p: best.e || best.n };
    return { kind: 'dino', e: best.e };
  }
  return null;
}
function onTapTarget(hit) {
  if (!hit) return false;
  if (hit.kind === 'node') {
    const n = hit.n;
    const d = Math.hypot(n.x - player.pos.x, n.z - player.pos.z);
    if (d > nodeReach(n)) { toast(`${n.def.icon} ${n.def.name}에 더 가까이 다가가 다시 탭하세요`, 1.8); sfx.deny(); return true; }
    player.yaw = yawTo(player.pos.x, player.pos.z, n.x, n.z);
    hitNode(n);
    return true;
  }
  if (hit.kind === 'pickup') {
    const p = hit.p;
    if (!p) return true;
    const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
    if (d < 2.6) collectPickup(p);
    else toast('👆 채집물은 다가가면 자동으로 주워져요', 1.6);
    return true;
  }
  openInteract(hit);
  return true;
}

/* ── 파티(꺼내기/볼에 넣기) · 도감 패널 ───────────────── */
function openParty() { app.partyPanelOpen = true; renderParty(); dom.partyPanel.classList.remove('hidden'); sfx.open(); }
function closeParty() { app.partyPanelOpen = false; dom.partyPanel.classList.add('hidden'); }
function summonDragon(e, silent = false) {
  if (!e) return false;
  e.out = true;
  e.group.visible = true; e.shadow.visible = true;
  const a = rand(TAU);
  const q = findLandNear(player.pos.x + Math.cos(a) * (e.radius + 2.5), player.pos.z + Math.sin(a) * (e.radius + 2.5), 40);
  e.pos.set(q.x, heightAt(q.x, q.z), q.z);
  e.alt = 0; e.flying = false; e.yaw = player.yaw;
  e.state = e.mode === 'stay' ? 'idle' : 'follow';
  syncEntity(e);
  const el = ELEMENTS[e.sp.el];
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, el.hex, e.radius * 2 + 2.5, 0.6);
  spawnRing(e.pos.x, e.pos.y + 0.6, e.pos.z, 0xffe27a, e.radius * 2 + 1.2, 0.4);
  sfx.capsuleClick();
  if (!silent) toast(`✨ ${e.name}을(를) 꺼냈다! (${el.icon} ${el.name} · Lv.${e.level}${e.stage > 1 ? ' ' + stageName(e) : ''})`, 2.2);
  if (app.partyPanelOpen) renderParty();
  saveWorld('summon');
  return true;
}
function recallDragon(e) {
  if (!e) return false;
  if (player.riding === e) dismount(true);
  const el = ELEMENTS[e.sp.el];
  spawnRing(e.pos.x, e.pos.y + 0.5, e.pos.z, el.hex, e.radius * 2 + 2, 0.45);
  e.out = false; e.group.visible = false; e.shadow.visible = false; removeTag(e);
  e.flying = false; e.alt = 0;
  sfx.capsuleClick();
  toast(`🔮 ${e.name}을(를) 드래곤 캡슐에 넣었다!`, 1.8);
  if (app.partyPanelOpen) renderParty();
  saveWorld('recall');
  return true;
}
function renderParty() {
  const body = dom.partyBody;
  let html = `<div class="pb-sec">🐉 내 드래곤 (${party.length})</div>`;
  if (!party.length) {
    html += `<div class="pb-empty">아직 내 드래곤이 없어요.<br>야생 드래곤을 약화시킨 뒤 🔮 캡슐을 던져 포획하거나, 먹이·교감으로 길들여 보세요!</div>`;
  } else {
    party.forEach((e, i) => {
      const tp = TEMPERS[e.sp.temper], el = ELEMENTS[e.sp.el];
      html += `<div class="pb-item${e.out ? '' : ' inball'}">
        <span class="em">${e.out ? e.sp.emoji : '🔮'}</span>
        <div class="nm"><b>${e.name} <span class="temper-chip ${e.sp.temper}" style="font-size:9.5px">${el.icon} ${el.name}</span></b>
          <span>Lv.${e.level}${e.stage > 1 ? ` ✦${stageName(e)}` : ''} · ${e.sp.name} · ${e.out ? (e.mode === 'stay' ? '대기 중' : '따라다니는 중') : '볼 속'}</span>
          <span class="sub">❤️ ${Math.ceil(e.hp)}/${e.maxHp} · 🍗 포만감 ${Math.round(e.full)}% · ${e.saddled ? '🐴 안장' : '안장 없음'}</span></div>
        <div class="acts">
          <button type="button" data-act="mount" data-idx="${i}">탑승</button>
          <button type="button" class="${e.out ? '' : 'primary'}" data-act="${e.out ? 'recall' : 'summon'}" data-idx="${i}">${e.out ? '볼에 넣기' : '꺼내기'}</button>
          ${e.out ? `<button type="button" class="ghost" data-act="mode" data-idx="${i}">${e.mode === 'stay' ? '따르기' : '대기'}</button>` : ''}
        </div>
      </div>`;
    });
  }
  const caughtN = dexCaughtCount(), seenN = dexSeenCount(), total = SPECIES_LIST.length;
  html += `<div class="pb-sec pb-dex-head"><span>📖 드래곤 도감</span><span class="pb-dex-count">${caughtN}/${total}종 포획 · ${seenN}/${total}종 발견</span></div><div class="pb-best">`;
  for (const sp of SPECIES_LIST) {
    const n = dex.caught[sp.id] || 0;
    const seen = n > 0 || !!dex.seen[sp.id];
    const el = ELEMENTS[sp.el];
    if (!seen) {
      html += `<div class="b unseen"><b>❓ ???</b><span>아직 만나지 못한 드래곤</span></div>`;
    } else if (n > 0) {
      html += `<div class="b owned"><b>${sp.emoji} ${sp.name}<span class="tg ${sp.temper}">${TEMPERS[sp.temper].name}</span></b>
        <span>${el.icon} ${el.name} · ${DIET_LABEL[sp.diet]} · <span class="caught">✓ ${n}마리 포획</span></span></div>`;
    } else {
      html += `<div class="b seen"><b>${sp.emoji} ${sp.name}<span class="tg ${sp.temper}">${TEMPERS[sp.temper].name}</span></b>
        <span>${el.icon} ${el.name} · ${DIET_LABEL[sp.diet]} · 👀 발견 (미포획)</span></div>`;
    }
  }
  html += '</div>';
  body.innerHTML = html;
  body.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      const idx = +btn.dataset.idx, e = party[idx];
      if (!e) return;
      const act = btn.dataset.act;
      if (act === 'mount') {
        const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
        if (!e.out || d > 30) summonDragon(e, true);
        closeParty();
        mountEntity(e);
      } else if (act === 'recall') { recallDragon(e); }
      else if (act === 'summon') { summonDragon(e); }
      else { e.mode = e.mode === 'stay' ? 'follow' : 'stay'; sfx.click(); renderParty(); }
    });
  });
}

/* ── 메인 틱 ─────────────────────────────────────────── */
function tick(dt, skipRender = false) {
  dt = Math.min(dt, 0.05);
  app.time += dt;
  for (const k in cooldowns) cooldowns[k] = Math.max(0, cooldowns[k] - dt);
  app.breathCd = Math.max(0, app.breathCd - dt);
  if (app.camFollowPause > 0) app.camFollowPause -= dt;

  if (app.screen === 'play') {
    updateAtBiome();
    updatePlayer(dt);
    for (let i = 0; i < wilds.length; i++) { const w = wilds[i]; if (distE(w) > 170 || w.captured) continue; updateWild(w, dt); }
    for (const e of party) updateCompanion(e, dt);
    updateCaptures(dt);
    updateFoods(dt);
    updatePickups(dt);
    updateNodes(dt);
    updateFx(dt);
    updateFloaters(dt);
    updateFocus();
    updateHUD(dt);
    updateTags();
    if (!app.manual && app.ready) {
      app.saveT += dt;
      if (app.saveT >= 5) { app.saveT = 0; saveWorld('auto'); }
    }
  } else {
    for (let i = 0; i < wilds.length; i++) { const w = wilds[i]; if (distE(w) < 110) updateWild(w, dt); }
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

/* ── 랜덤 스폰 지점 ──────────────────────────────────── */
function spawnSpotOk(x, z, prev = null) {
  if (!isFinite(x) || !isFinite(z)) return false;
  const d0 = Math.hypot(x, z);
  if (d0 > WORLD.playRadius - 90) return false;
  if (d0 < 42) return false;
  const h = heightAt(x, z);
  if (h < WORLD.waterY + 1.1) return false;
  if (distOfOcean(x, z) < WORLD.ocean.r + 46) return false;
  if (riverDist(x, z) < WORLD.river.ribbon * 1.7) return false;
  if (Math.hypot(x - WORLD.volcano.x, z - WORLD.volcano.z) < 112) return false;
  for (const r of [4, 10]) {
    const limit = r === 4 ? 1.9 : 3.2;
    for (const [ox, oz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
      const hh = heightAt(x + ox, z + oz);
      if (hh < WORLD.waterY + 0.6 || Math.abs(hh - h) > limit) return false;
    }
  }
  for (const w of wilds) {
    if (w.tamed) continue;
    if (Math.hypot(w.pos.x - x, w.pos.z - z) < 46) return false;
  }
  if (prev && Math.hypot(prev.x - x, prev.z - z) < 110) return false;
  return true;
}
const SPAWN_ZONES = [
  { id: 'plains', name: '초원', weight: 3, pick: () => { const a = Math.random() * TAU, d = 60 + Math.sqrt(Math.random()) * 600; return { x: Math.cos(a) * d, z: Math.sin(a) * d }; } },
  { id: 'jungle', name: '숲', weight: 2, pick: () => { const b = WORLD.jungle, a = Math.random() * TAU, d = Math.sqrt(Math.random()) * b.r * 0.82; return { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; } },
  { id: 'snow', name: '설산', weight: 2, pick: () => { const b = WORLD.snow, a = Math.random() * TAU, d = Math.sqrt(Math.random()) * b.r * 0.82; return { x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d }; } },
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
  return { x: 0, z: 0, zone: 'plains', zoneName: '초원', biome: 'plains', biomeName: '초원' };
}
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

/* ── 내 월드 저장·이어하기 (localStorage) ─────────────── */
const SAVE_KEY = 'dragonTamer.world.v1';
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
  const anchor = player.riding ? player.riding.pos : player.pos;
  return {
    v: 1, savedAt: Date.now(),
    spawn: { x: app.spawn.x, z: app.spawn.z },
    player: {
      x: anchor.x, y: anchor.y, z: anchor.z, yaw: player.riding ? player.riding.yaw : player.yaw,
      hp: Math.max(1, Math.round(player.hp)), maxHp: player.maxHp, inv: { ...START_INV, ...player.inv },
      heldItem: player.heldItem || null,
    },
    cam: { yaw: app.camYaw, pitch: app.camPitch },
    craft: { saddle: app.craft.saddle || 0, axe: app.craft.axe || 0 },
    party: party.map((e) => ({
      id: e.sp.id, name: e.name, stage: e.stage, level: e.level, xp: e.xp, hp: Math.max(1, Math.round(e.hp)), maxHp: e.maxHp || eMaxHp(e),
      full: Math.round(e.full || 0), saddled: !!e.saddled, mode: e.mode === 'stay' ? 'stay' : 'follow', out: e.out !== false,
      x: e.pos.x, z: e.pos.z, yaw: e.yaw,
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
    dom.worldNote.textContent = `🐉 드래곤 ${n}마리 · ${formatSavedAgo(d.savedAt)} 저장`;
    dom.worldNote.classList.remove('empty');
  } else {
    dom.btnWorld.disabled = true;
    dom.btnWorld.setAttribute('aria-disabled', 'true');
    dom.worldNote.textContent = '아직 저장된 월드가 없어요!\n먼저 플레이로 시작해 주세요';
    dom.worldNote.classList.add('empty');
  }
}
function clearCaptures() {
  for (const c of captures) { scene.remove(c.mesh); const tg = c.target; if (tg && tg.captured) { tg.captured = false; tg.group.visible = tg.out !== false; tg.shadow.visible = true; } }
  captures.length = 0;
}
function teardownPlayState() {
  if (player.riding) dismount(true);
  clearCaptures();
  for (const e of party) { scene.remove(e.group); scene.remove(e.shadow); removeTag(e); }
  party.length = 0;
  for (const f of foods) f.dead = true;
  closeInteract(); if (app.craftOpen) closeCraft(); if (app.partyPanelOpen) closeParty();
  app.breathCd = 0; app.lastBreath = null; focus = null;
  player.heldItem = null;
  if (explorer && explorer.setHeldItem) explorer.setHeldItem(null);
  syncHeldItem();
  input.sprintBtn = false; input.sprintKey = false; input.jx = 0; input.jy = 0; input.joyActive = false; input.up = false; input.down = false;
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
    player.yaw = isFinite(p.yaw) ? p.yaw : Math.PI;
    player.hp = clamp(isFinite(p.hp) ? p.hp : player.maxHp, 1, player.maxHp);
    player.inv = { ...START_INV };
    if (p.inv) for (const k of Object.keys(START_INV)) if (isFinite(p.inv[k])) player.inv[k] = Math.max(0, Math.round(p.inv[k]));
    player.swim = heightAt(px, pz) < WORLD.waterY - 0.85;
    player.flying = false; player.alt = 0; player.riding = null;
    app.craft = { saddle: Math.max(0, Math.round((d.craft && d.craft.saddle) || 0)), axe: d.craft && d.craft.axe ? 1 : 0 };
    player.heldItem = isHeldKind(p.heldItem) && heldItemCount(p.heldItem) > 0 ? p.heldItem : null;
    app.camYaw = isFinite(d.cam && d.cam.yaw) ? d.cam.yaw : player.yaw;
    app.camPitch = isFinite(d.cam && d.cam.pitch) ? clamp(d.cam.pitch, 0.05, 1.15) : 0.27;
    app.camFollowPause = 0; app.shake = 0;
    if (Array.isArray(d.party)) {
      for (const sv of d.party) {
        const sp = SPECIES[sv.id];
        if (!sp) continue;
        const sx = isFinite(sv.x) ? sv.x : px + rand(-6, 6), sz = isFinite(sv.z) ? sv.z : pz + rand(-6, 6);
        const e = makeEntity(sp, sx, sz, { homeR: 12, stage: sv.stage || 1, out: sv.out !== false });
        e.tamed = true; e.tame = 100; e.exhausted = false; e.stun = 0; e.fleeT = 0; e.retaliateT = 0;
        e.level = Math.max(1, Math.round(sv.level || 1));
        e.xp = Math.max(0, sv.xp || 0);
        e.name = (typeof sv.name === 'string' && sv.name.trim()) ? sv.name.trim().slice(0, 12) : sp.name;
        e.full = clamp(isFinite(sv.full) ? sv.full : 65, 0, 100);
        e.maxHp = eMaxHp(e);
        e.hp = clamp(isFinite(sv.hp) ? sv.hp : e.maxHp, 1, e.maxHp);
        e.saddled = !!sv.saddled;
        e.mode = sv.mode === 'stay' ? 'stay' : 'follow';
        e.out = sv.out !== false;
        e.state = e.mode === 'follow' ? 'follow' : 'idle';
        e.slot = party.length;
        e.yaw = isFinite(sv.yaw) ? sv.yaw : 0;
        const q = heightAt(sx, sz) > WORLD.waterY - 0.4 ? { x: sx, z: sz } : findLandNear(sx, sz, 60);
        e.pos.set(q.x, heightAt(q.x, q.z), q.z);
        syncEntity(e);
        if (!e.out) { e.group.visible = false; e.shadow.visible = false; }
        party.push(e);
      }
    }
    for (const e of party) {
      if (!e.out) continue;
      const dd = Math.hypot(e.pos.x - px, e.pos.z - pz);
      if (dd < e.radius + 1.2) {
        const a = Math.atan2(px - e.pos.x || 0.7, pz - e.pos.z || 1);
        const q = findLandNear(px + Math.cos(a) * (e.radius + 2.4), pz + Math.sin(a) * (e.radius + 2.4), 30);
        player.pos.set(q.x, heightAt(q.x, q.z), q.z);
        break;
      }
    }
    app.lastSaveAt = d.savedAt || Date.now();
    explorer.group.position.copy(player.pos);
    explorer.group.rotation.set(0, player.yaw, 0);
    explorer.group.scale.setScalar(1);
    updateAtBiome();
    enterPlay();
    toast(`🌍 내 월드 이어하기 — ${app.biome.icon} ${app.biome.name} · 🐉 드래곤 ${party.length}마리 · ${formatSavedAgo(app.lastSaveAt)} 저장`, 2.8);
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
function newWorld() {
  const sp = pickSpawnPoint(app.spawn);
  if (app.screen === 'play') teardownPlayState();
  applySpawnToWorld(sp);
  player.inv = { ...START_INV };
  player.hp = player.maxHp; player.heldItem = null;
  if (explorer && explorer.setHeldItem) explorer.setHeldItem(null);
  player.flying = false; player.alt = 0; player.swim = false; player.riding = null;
  app.breathCd = 0; app.lastBreath = null;
  app.craft = { saddle: 0, axe: 0 };
  app.shake = 0; app.camFollowPause = 0;
  const p = findLandNear(sp.x, sp.z + 6, 12);
  player.pos.set(p.x, heightAt(p.x, p.z), p.z);
  player.yaw = Math.PI; app.camYaw = Math.PI; app.camPitch = 0.27;
  explorer.group.position.copy(player.pos);
  explorer.group.rotation.set(0, player.yaw, 0);
  updateAtBiome();
  enterPlay();
  toast(`${app.biome.icon} ${app.biome.name}의 새 야영지에서 모험이 시작된다! 불꽃열매·황금사과를 줍고 드래곤을 약화시켜 🔮 캡슐로 잡아 보자`, 3.6);
  saveWorld('new');
  return sp;
}
function start() { if (app.screen === 'play') return; newWorld(); }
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
  dom.rideBar = $('ride-bar'); dom.rbFly = $('rb-fly'); dom.rbUp = $('rb-up'); dom.rbDown = $('rb-down'); dom.rbBreath = $('rb-breath'); dom.rbOff = $('rb-off');
  dom.resMeat = $('res-meat'); dom.resFish = $('res-fish'); dom.resEmber = $('res-ember'); dom.resGold = $('res-gold'); dom.resCapsule = $('res-capsule');
  dom.resWood = $('res-wood'); dom.resStone = $('res-stone');
  dom.hotbar = $('hotbar');
  dom.interact = $('interact'); dom.ipEmoji = $('ip-emoji'); dom.ipName = $('ip-name'); dom.ipSub = $('ip-sub');
  dom.ipTemper = $('ip-temper'); dom.ipDiet = $('ip-diet'); dom.ipLevel = $('ip-level'); dom.ipState = $('ip-state');
  dom.ipHp = $('ip-hp'); dom.ipHpTxt = $('ip-hp-t'); dom.ipTameRow = $('ip-tame-row'); dom.ipTame = $('ip-tame'); dom.ipTameT = $('ip-tame-t');
  dom.ipFullRow = $('ip-full-row'); dom.ipFull = $('ip-full'); dom.ipFullTxt = $('ip-full-t');
  dom.ipXpRow = $('ip-xp-row'); dom.ipXp = $('ip-xp'); dom.ipXpTxt = $('ip-xp-t'); dom.ipHint = $('ip-hint');
  dom.ipFoods = $('ip-foods'); dom.ipActions = $('ip-actions'); dom.ipClose = $('ip-close');
  dom.partyPanel = $('party-panel'); dom.partyBody = $('party-body'); dom.partyClose = $('party-close');
  dom.btnStart = $('btn-start'); dom.startSpecies = $('start-species');
  dom.btnWorld = $('btn-world'); dom.worldNote = $('world-note'); dom.playNote = $('play-note');
  dom.btnSprint = $('btn-sprint');

  try {
    const names = SPECIES_LIST.map((s) => `${s.emoji} ${ELEMENTS[s.el].icon} ${s.name}`);
    dom.startSpecies.innerHTML = `<span class="track">${names.join('<i>·</i>')}<i>·</i>${names.join('<i>·</i>')}<i>·</i></span>`;
  } catch { /* ignore */ }

  loadDex();
  sfx = new Sfx();
  dom.btnMute.textContent = sfx.muted ? '🔇' : '🔊';
  if (sfx.muted) dom.btnMute.classList.add('off');

  renderer = new THREE.WebGLRenderer({ canvas: dom.scene, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1700);
  camera.position.set(0, 8, 22);

  setLoad(18, '판타지 대륙을 만드는 중…');
  await nextFrame();
  world = buildWorld(scene);

  setLoad(52, '24종 드래곤을 깨우는 중…');
  await nextFrame();
  spawnWilds();
  initPickups();
  initNodes();

  setLoad(74, '드래곤 기수를 준비하는 중…');
  await nextFrame();
  explorer = buildExplorer();
  scene.add(explorer.group);
  explorer.group.position.copy(player.pos);
  explorer.group.rotation.y = player.yaw;

  bindUI();
  bindEvents();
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
  app.ready = true; window.__dragonReady = true;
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
  if (dom.btnSprint) { dom.btnSprint.classList.toggle('on', on); dom.btnSprint.setAttribute('aria-pressed', on ? 'true' : 'false'); }
}
function toggleSprint() { input.sprintBtn = !input.sprintBtn; sfx.click(); refreshSprintBtn(); }
function bindUI() {
  bindTap(dom.btnStart, () => start());
  bindTap(dom.btnWorld, () => continueWorld());
  bindTap(dom.btnSprint, () => toggleSprint());
  refreshSprintBtn();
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
    sfx.unlock(); sfx.setMuted(!sfx.muted);
    dom.btnMute.textContent = sfx.muted ? '🔇' : '🔊';
    dom.btnMute.classList.toggle('off', sfx.muted);
  });
  bindTap(dom.btnParty, () => { if (app.partyPanelOpen) closeParty(); else openParty(); });
  bindTap(dom.partyClose, () => closeParty());
  dom.partyPanel.addEventListener('pointerdown', (ev) => { if (ev.target === dom.partyPanel) closeParty(); });
  bindTap(dom.btnCraft, () => { if (app.craftOpen) closeCraft(); else openCraft(); });
  bindTap(dom.craftClose, () => closeCraft());
  dom.craftPanel.addEventListener('pointerdown', (ev) => { if (ev.target === dom.craftPanel) closeCraft(); });
  // 탑승 중 조작
  bindTap(dom.rbBreath, () => { if (player.riding) useBreath(); });
  bindTap(dom.rbFly, () => { if (player.riding) toggleFly(); });
  bindTap(dom.rbOff, () => { if (player.riding) dismount(); });
  bindTap(dom.rbUp, () => { input.up = true; }, () => { input.up = false; });
  bindTap(dom.rbDown, () => { input.down = true; }, () => { input.down = false; });
  bindTap(dom.focusCard, () => { if (focus) openInteract({ kind: 'dino', e: focus }); });
  bindTap(dom.ipClose, () => closeInteract());
  dom.interact.addEventListener('pointerdown', (ev) => { if (ev.target === dom.interact) closeInteract(); });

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

  let dragId = null, lastX = 0, lastY = 0, downX = 0, downY = 0, downT = 0, moved = 0;
  dom.scene.addEventListener('pointerdown', (ev) => {
    if (app.screen !== 'play') return;
    if (ev.pointerType === 'mouse' && ev.button === 2) return;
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
    }
  };
  dom.scene.addEventListener('pointerup', dragEnd);
  dom.scene.addEventListener('pointercancel', dragEnd);
  dom.scene.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (app.screen !== 'play') return;
    const hit = pickAt(ev.clientX, ev.clientY);
    if (hit) onTapTarget(hit);
  });
}
function bindEvents() {
  installZoomGuards();
  const prevent = (e) => { e.preventDefault(); };
  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('gesturechange', prevent, { passive: false });
  document.addEventListener('gestureend', prevent, { passive: false });
  document.addEventListener('dblclick', prevent, { passive: false });
  document.addEventListener('contextmenu', prevent, { passive: false });
  document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); else if (!e.target.closest || !e.target.closest('#party-body, #start, #interact, #craft-panel')) e.preventDefault(); }, { passive: false });
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  document.addEventListener('touchstart', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  const saveOnExit = () => { if (app.ready && app.screen === 'play' && !app.manual) saveWorld('exit'); };
  window.addEventListener('pagehide', saveOnExit);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveOnExit(); });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { input.sprintKey = true; refreshSprintBtn(); }
    if (app.screen === 'play' && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) { input.keys[e.code] = true; return; }
    input.keys[e.code] = true;
    if (app.screen !== 'play') { if (e.code === 'Enter' || e.code === 'Space') start(); return; }
    if (e.code === 'Space') { if (player.riding) ridingAttack(); else pressAttack(); }
    else if (e.code === 'KeyE') pressBond();
    else if (e.code === 'KeyF') useBreath();
    else if (e.code === 'KeyG') toggleFly();
    else if (e.code === 'KeyB') throwCapsule(focus && !focus.tamed && distE(focus) < 30 ? focus : null);
    else if (e.code === 'KeyQ') pressMount();
    else if (e.code === 'Digit1') equipItem(HOTBAR_ORDER[0]);
    else if (e.code === 'Digit2') equipItem(HOTBAR_ORDER[1]);
    else if (e.code === 'Digit3') equipItem(HOTBAR_ORDER[2]);
    else if (e.code === 'Digit4') equipItem(HOTBAR_ORDER[3]);
    else if (e.code === 'Digit5') equipItem(HOTBAR_ORDER[4]);
    else if (e.code === 'Digit6') equipItem(HOTBAR_ORDER[5]);
    else if (e.code === 'Digit7') equipItem(HOTBAR_ORDER[6]);
    else if (e.code === 'KeyR') { if (focus) openInteract({ kind: 'dino', e: focus }); }
    else if (e.code === 'KeyC') { if (app.craftOpen) closeCraft(); else openCraft(); }
    else if (e.code === 'Escape') { if (ipTarget) closeInteract(); else if (app.partyPanelOpen) closeParty(); else if (app.craftOpen) closeCraft(); }
  });
  window.addEventListener('keyup', (e) => {
    input.keys[e.code] = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { input.sprintKey = false; refreshSprintBtn(); }
  });
}

/* ── 셀프테스트 & 디버그 API ─────────────────────────── */
const debug = {
  start, newWorld, continueWorld, saveWorld, loadWorld, readSave, refreshWorldEntry, pickSpawnPoint, spawnSpotOk,
  get spawn() { return app.spawn; }, get world() { return world; }, get dex() { return dex; },
  tick(dt, skipRender = false) { tick(dt, skipRender); },
  setManual(v) { app.manual = !!v; },
  teleport(x, z, yaw) { const p = findLandNear(x, z, 30); player.pos.set(p.x, heightAt(p.x, p.z), p.z); if (yaw !== undefined) player.yaw = yaw; app.camYaw = player.yaw; player.swim = false; },
  throwFood, pressAttack, pressBond, useBreath, toggleFly, mountEntity, dismount,
  feedEntity, openInteract, closeInteract, pickAt, throwCapsule, summonDragon, recallDragon, renderParty, evolveEntity,
  nodes, hitNode, craftItem, openCraft, closeCraft, collectPickup, onTapTarget, attackTarget,
  equipItem, syncHeldItem, updateInvHUD, get heldItem() { return player.heldItem; },
  get craft() { return app.craft; }, get captures() { return captures; }, get breathInfo() { return app.lastBreath; },
  eMaxHp, eDmg, xpNeed,
  addCompanion(spId, x, z, opts = {}) {
    const sp = SPECIES[spId];
    const px = x ?? (player.pos.x + Math.sin(player.yaw) * (sp.radius + 2.5));
    const pz = z ?? (player.pos.z + Math.cos(player.yaw) * (sp.radius + 2.5));
    const e = makeEntity(sp, px, pz, { homeR: 12, stage: opts.stage || 1, out: opts.out !== false });
    e.tamed = true; e.tame = 100; e.full = 70; e.state = 'follow'; e.mode = 'stay'; e.slot = party.length;
    e.maxHp = eMaxHp(e); e.hp = e.maxHp;
    e.pos.y = heightAt(px, pz);
    if (!e.out) { e.group.visible = false; e.shadow.visible = false; }
    party.push(e);
    updatePartyCount();
    return e;
  },
  removeCompanion(e) {
    if (player.riding === e) dismount(true);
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
  get fx() { return fx; },
  render() { renderer.render(scene, camera); },
  get THREE() { return THREE; },
};
window.__dragon = {
  get ready() { return app.ready; },
  state() {
    return {
      ready: app.ready, screen: app.screen, time: +app.time.toFixed(2), biome: app.biomeId,
      player: { x: +player.pos.x.toFixed(2), y: +player.pos.y.toFixed(2), z: +player.pos.z.toFixed(2), hp: player.hp, riding: player.riding ? player.riding.sp.id : null, ridingName: player.riding ? player.riding.name : null, flying: player.flying, alt: +player.alt.toFixed(2), swim: player.swim, inv: { ...player.inv }, yaw: +player.yaw.toFixed(2), heldItem: player.heldItem || null },
      party: party.map((e) => ({ id: e.sp.id, name: e.name, level: e.level, stage: e.stage, mode: e.mode, out: e.out, full: Math.round(e.full), hp: Math.round(e.hp), maxHp: e.maxHp })),
      wildCount: wilds.length, wildSpecies: [...new Set(wilds.map((w) => w.sp.id))].sort(),
      focus: focus ? { id: focus.sp.id, name: focus.sp.name, tame: Math.round(focus.tame), hp: focus.hp, temper: focus.sp.temper, exhausted: focus.exhausted, state: focus.state } : null,
      picks: pickups.filter((p) => p.active).length, foods: foods.length, captures: captures.length,
      lastBreath: app.lastBreath, breathCd: +app.breathCd.toFixed(2),
      dex: { caught: dexCaughtCount(), seen: dexSeenCount(), total: SPECIES_LIST.length },
      render: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
      sprint: { on: isSprinting(), active: player.sprinting, walk: WALK_SPEED, run: +(WALK_SPEED * SPRINT_MUL).toFixed(1) },
      world: { radius: WORLD.radius, size: WORLD.radius * 2, ocean: { ...WORLD.ocean }, river: { width: WORLD.river.width, bank: WORLD.river.bank, points: RIVER.length }, islands: world ? world.islandCount : 0 },
      cam: { yaw: +app.camYaw.toFixed(2), pitch: +app.camPitch.toFixed(2) },
      spawn: { x: +app.spawn.x.toFixed(2), z: +app.spawn.z.toFixed(2), zone: app.spawn.zone, biome: app.spawn.biome },
    };
  },
  saveWorld, loadWorld, readSave, hasSave: () => !!readSave(), newWorld, continueWorld,
  get spawn() { return { ...app.spawn }; },
  debug,
  async selftest() {
    const checks = [];
    const chk = (name, ok, info = '') => { checks.push({ name, ok: !!ok, info: String(info) }); return !!ok; };
    const prevManual = app.manual;
    app.manual = true;
    const prevSaveRaw = (() => { try { return localStorage.getItem(SAVE_KEY); } catch { return null; } })();
    const prevDexRaw = (() => { try { return localStorage.getItem(DEX_KEY); } catch { return null; } })();
    const dexSnap = { seen: { ...dex.seen }, caught: { ...dex.caught } };
    try {
      if (!app.ready) { await new Promise((r) => { const iv = setInterval(() => { if (app.ready) { clearInterval(iv); r(); } }, 50); }); }
      if (app.screen !== 'play') debug.start();
      debug.setManual(true);
      if (player.riding) dismount(true);
      if (ipTarget) closeInteract();
      if (app.craftOpen) closeCraft();
      if (app.partyPanelOpen) closeParty();

      // 0) 판타지 대륙·하늘 부유섬·강·바다·줌 차단 가드
      chk('world-expanded', WORLD.radius >= 700 && WORLD.radius * 2 >= 1400 && WORLD.ocean.r >= 340 && RIVER.length > 20 && world && world.islandCount >= 5,
        `size=${WORLD.radius * 2}m oceanR=${WORLD.ocean.r} riverPts=${RIVER.length} skyIslands=${world && world.islandCount}`);
      {
        const zScene = getComputedStyle(dom.scene).touchAction, zBody = getComputedStyle(document.body).touchAction;
        const zCraft = getComputedStyle(dom.btnCraft).touchAction, zJoy = getComputedStyle(document.getElementById('joy-zone')).touchAction, zSpr = getComputedStyle(dom.btnSprint).touchAction;
        chk('zoom-guard-css', !!window.__zoomGuard && zScene === 'none' && (zCraft === 'none' || zCraft === 'manipulation') && zJoy === 'none' && zSpr === 'none' && (zBody === 'manipulation' || zBody === 'none'),
          `scene=${zScene} body=${zBody} craft=${zCraft} joy=${zJoy} sprint=${zSpr} guard=${!!window.__zoomGuard}`);
      }
      {
        const actions = document.getElementById('actions');
        const rowBtns = actions ? actions.querySelectorAll('button').length : -1;
        const rb = document.getElementById('ride-bar');
        const rideBtns = ['rb-fly', 'rb-up', 'rb-down', 'rb-breath', 'rb-off'].every((id) => !!document.getElementById(id));
        chk('tap-ui-ridebar', !document.getElementById('btn-main') && !document.getElementById('btn-a') && rowBtns <= 1 && rb && rideBtns && !!document.getElementById('btn-craft') && !!dom.craftPanel,
          `actionsBtns=${rowBtns} rideBtns=${rideBtns} rideBar=${!!rb} craftBtn=${!!dom.btnCraft}`);
      }
      {
        const hb = document.getElementById('hotbar');
        const tl = document.getElementById('top-left');
        const slots = hb ? [...hb.querySelectorAll('.hb-slot')] : [];
        const visibleSlots = slots.filter((s) => !s.classList.contains('hidden') && getComputedStyle(s).display !== 'none');
        const ids = slots.map((s) => s.dataset.item).join(',');
        const r = hb ? hb.getBoundingClientRect() : { left: 0, right: 0, top: 0, bottom: 0 };
        const rj = document.getElementById('joy-base').getBoundingClientRect();
        const rs = document.getElementById('btn-sprint').getBoundingClientRect();
        const ov = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        const inTopLeft = !!(tl && hb && tl.contains(hb));
        const centered = Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 8;
        const atBottom = r.bottom <= innerHeight + 0.5 && r.bottom > innerHeight - 70 && r.top > innerHeight * 0.72;
        chk('hotbar-bottom-7', !!hb && slots.length === 7 && visibleSlots.length === 7 && ids === 'meat,fish,ember,gold,capsule,wood,stone' && !inTopLeft && centered && atBottom && !ov(r, rj) && !ov(r, rs) && !document.getElementById('res-chip'),
          `slots=${visibleSlots.length} ids=${ids} center=${centered} bottom=${atBottom} joyOv=${ov(r, rj)} sprOv=${ov(r, rs)} rect=${r.left | 0},${r.top | 0},${r.right | 0},${r.bottom | 0} vp=${innerWidth}x${innerHeight}`);
      }
      {
        const hb = document.getElementById('hotbar');
        const stoneSlot = hb && hb.querySelector('.hb-slot[data-item="stone"]');
        const meatSlot = hb && hb.querySelector('.hb-slot[data-item="meat"]');
        const woodSlot = hb && hb.querySelector('.hb-slot[data-item="wood"]');
        const keepInv = { ...player.inv }, keepHeld = player.heldItem;
        player.inv.stone = Math.max(1, player.inv.stone || 0);
        player.inv.meat = Math.max(1, player.inv.meat || 0);
        player.inv.wood = 0;
        player.heldItem = null;
        updateInvHUD();
        const heldMesh = (k) => { const m = explorer && explorer.heldMeshes && explorer.heldMeshes[k]; return !!(m && m.visible && m.children.length > 0); };
        const handAttached = !!(explorer && explorer.heldGroup && explorer.armR && explorer.armR.el && explorer.heldGroup.parent === explorer.armR.el);
        if (stoneSlot) stoneSlot.click();
        const eqStone = !!stoneSlot && player.heldItem === 'stone' && stoneSlot.classList.contains('active')
          && stoneSlot.getAttribute('aria-pressed') === 'true' && explorer.heldGroup.visible && explorer.heldKind === 'stone'
          && heldMesh('stone') && handAttached && explorer.visibleHeldItems().join() === 'stone';
        if (meatSlot) meatSlot.click();
        const swapMeat = !!meatSlot && player.heldItem === 'meat' && meatSlot.classList.contains('active')
          && !stoneSlot.classList.contains('active') && stoneSlot.getAttribute('aria-pressed') === 'false'
          && explorer.heldKind === 'meat' && explorer.heldGroup.visible && heldMesh('meat') && !heldMesh('stone')
          && explorer.visibleHeldItems().join() === 'meat';
        // 새 아이템(불꽃열매·황금사과·캡슐)도 손에 든다
        const emberSlot = hb.querySelector('.hb-slot[data-item="ember"]');
        const goldSlot = hb.querySelector('.hb-slot[data-item="gold"]');
        const capSlot = hb.querySelector('.hb-slot[data-item="capsule"]');
        player.inv.ember = Math.max(1, player.inv.ember); player.inv.gold = Math.max(1, player.inv.gold); player.inv.capsule = Math.max(1, player.inv.capsule);
        updateInvHUD();
        if (emberSlot) emberSlot.click(); const eqEmber = player.heldItem === 'ember' && explorer.heldKind === 'ember' && heldMesh('ember');
        if (goldSlot) goldSlot.click(); const eqGold = player.heldItem === 'gold' && explorer.heldKind === 'gold' && heldMesh('gold');
        if (capSlot) capSlot.click(); const eqCap = player.heldItem === 'capsule' && explorer.heldKind === 'capsule' && heldMesh('capsule');
        if (capSlot) capSlot.click();
        const release = player.heldItem === null && !explorer.heldGroup.visible && explorer.handEmpty() && explorer.visibleHeldItems().length === 0;
        if (woodSlot) woodSlot.click();
        const emptyToast = !!woodSlot && /보유한 아이템이 없어요/.test(dom.toast.textContent) && player.heldItem === null;
        player.inv = { ...keepInv }; player.heldItem = keepHeld;
        updateInvHUD();
        chk('hotbar-equip-3d', eqStone && swapMeat && eqEmber && eqGold && eqCap && release && emptyToast && handAttached,
          `stone=${eqStone} meat=${swapMeat} ember=${eqEmber} gold=${eqGold} capsule=${eqCap} release=${release} emptyToast=${emptyToast} attached=${handAttached}`);
      }
      {
        const ex = explorer, armR = ex.armR;
        const heldBefore = player.heldItem;
        const invBefore = { ...player.inv };
        const strayGroups = () => armR.el.children.filter((c) => c.isGroup && c !== ex.heldGroup && c.visible).length;
        const noLegacy = !('spear' in ex);
        player.heldItem = null; syncHeldItem();
        tick(1 / 60, true);
        const empty1 = player.heldItem === null && ex.heldKind === null && ex.handEmpty() && !ex.heldGroup.visible && ex.visibleHeldItems().length === 0 && strayGroups() === 0 && noLegacy;
        const lowered = Math.abs(armR.sh.rotation.x) < 0.25 && armR.el.rotation.x > -0.55 && armR.el.rotation.x < -0.15;
        ex.setRiding(true);
        const emptyRiding = ex.handEmpty() && strayGroups() === 0 && ex.visibleHeldItems().length === 0;
        ex.setRiding(false);
        player.inv.stone = Math.max(1, player.inv.stone || 0); updateInvHUD();
        const slot = dom.hotbar && dom.hotbar.querySelector('.hb-slot[data-item="stone"]');
        if (slot) slot.click();
        tick(1 / 60, true);
        const oneHeld = player.heldItem === 'stone' && ex.visibleHeldItems().join() === 'stone' && strayGroups() === 0;
        if (slot) slot.click();
        tick(1 / 60, true);
        const emptyAgain = player.heldItem === null && ex.handEmpty() && ex.visibleHeldItems().length === 0 && strayGroups() === 0;
        player.inv = invBefore; player.heldItem = heldBefore;
        updateInvHUD();
        chk('empty-hands-no-prop', empty1 && lowered && emptyRiding && oneHeld && emptyAgain,
          `empty=${empty1} lowered=${lowered} armX=${armR.sh.rotation.x.toFixed(2)} elbowX=${armR.el.rotation.x.toFixed(2)} ridingEmpty=${emptyRiding} oneHeld=${oneHeld} emptyAgain=${emptyAgain} stray=${strayGroups()} spearProp=${!noLegacy}`);
      }

      // 1) 24종 스폰·개체 수
      const have = new Set(wilds.map((w) => w.sp.id));
      const missing = SPECIES_LIST.map((s) => s.id).filter((id) => !have.has(id));
      chk('species-24-spawned', SPECIES_LIST.length >= 20 && missing.length === 0, `total=${SPECIES_LIST.length} wilds=${wilds.length} missing=${missing.join(',') || 'none'}`);
      chk('wild-count-40-55', wilds.length >= 40 && wilds.length <= 55, `wilds=${wilds.length}`);
      tick(0.016, true); renderer.render(scene, camera);
      chk('render-initial', renderer.info.render.calls > 30 && renderer.info.render.triangles > 20000, `calls=${renderer.info.render.calls} tris=${renderer.info.render.triangles}`);

      // 2) 24종 모델 (기본 + 진화 2·3단계)
      const origYaw = player.yaw;
      let built = 0; const badUpdate = [];
      for (const sp of SPECIES_LIST) {
        let rig;
        try { rig = buildDragon(sp.id); } catch (err) { badUpdate.push(sp.id + ':build'); continue; }
        scene.add(rig.group);
        rig.group.position.set(player.pos.x, player.pos.y + 0.2, player.pos.z + 3);
        let ok = true;
        try {
          rig.update(app.time, 0.016, 0.8, { flying: false, exhausted: false });
          rig.update(app.time + 0.016, 0.016, 0.8, { flying: true, pitch: -0.1 });
          rig.play('breath', 0.8); rig.update(app.time + 0.03, 0.016, 0.8, {});
          rig.play('attack', 0.5); rig.update(app.time + 0.05, 0.016, 0.8, {});
        } catch (err) { ok = false; badUpdate.push(sp.id + ':update'); }
        if (rig.group.children.length === 0) { ok = false; badUpdate.push(sp.id + ':empty'); }
        scene.remove(rig.group);
        if (ok) built++;
      }
      let stageOk = false, stageInfo = '';
      try {
        const r1 = buildDragon('flamedragon', { stage: 1 });
        const r2 = buildDragon('flamedragon', { stage: 2 });
        const r3 = buildDragon('flamedragon', { stage: 3 });
        stageOk = r2.aura && !r1.aura && r3.orbit && r3.height > r2.height && r2.height > r1.height && r3.seat.y > r1.seat.y;
        stageInfo = `h ${r1.height.toFixed(1)}→${r2.height.toFixed(1)}→${r3.height.toFixed(1)} seat ${r1.seat.y.toFixed(1)}→${r3.seat.y.toFixed(1)} aura2=${!!r2.aura} orbit3=${!!r3.orbit}`;
      } catch (err) { stageInfo = 'err ' + err.message; }
      chk('species-24-models', built === SPECIES_LIST.length && stageOk, `built=${built}/${SPECIES_LIST.length} bad=${badUpdate.join(',') || 'none'} | ${stageInfo}`);
      tick(0.016, false);
      chk('render-after-build', renderer.info.render.calls > 30 && renderer.info.render.triangles > 20000, `calls=${renderer.info.render.calls} tris=${renderer.info.render.triangles}`);

      // 3) 이동·달리기·방향
      debug.teleport(0, 26, Math.PI);
      const p0 = player.pos.clone();
      app.debugInput = { x: 0, y: 1 };
      for (let i = 0; i < 40; i++) tick(1 / 60, true);
      app.debugInput = null;
      chk('player-movement', player.pos.distanceTo(p0) > 1.5, `moved=${player.pos.distanceTo(p0).toFixed(2)}`);
      {
        debug.teleport(0, 26, Math.PI);
        app.debugInput = { x: 0, y: 1 };
        for (let i = 0; i < 40; i++) tick(1 / 60, true);
        const walkDist = Math.hypot(player.pos.x - 0, player.pos.z - 26);
        debug.teleport(0, 26, Math.PI);
        debug.setSprint(true);
        app.debugInput = { x: 0, y: 1 };
        for (let i = 0; i < 40; i++) tick(1 / 60, true);
        const sprintDist = Math.hypot(player.pos.x - 0, player.pos.z - 26);
        const gaitSprint = player.gait, dustMade = fx.some((f) => f.kind === 'dust');
        debug.setSprint(false); app.debugInput = null;
        chk('sprint-boost', sprintDist > walkDist * 1.3 && gaitSprint > 1.1 && dustMade, `walk=${walkDist.toFixed(2)} sprint=${sprintDist.toFixed(2)} ratio=${(sprintDist / walkDist).toFixed(2)} dust=${dustMade}`);
      }
      {
        debug.teleport(0, 26, Math.PI);
        app.camYaw = Math.PI; app.camFollowPause = 0;
        const b0 = player.pos.clone();
        app.debugInput = { x: 0, y: -1 };
        for (let i = 0; i < 45; i++) tick(1 / 60, true);
        app.debugInput = null;
        const backDist = player.pos.distanceTo(b0), backYawErr = Math.abs(angleDiff(player.yaw, 0));
        chk('back-turnaround', backDist > 2 && backYawErr < 0.5, `moved=${backDist.toFixed(2)}m yaw=${player.yaw.toFixed(2)}`);
      }

      // 4) 필드 채집(불꽃열매·황금사과·물고기·고기) + 자원·제작
      {
        const pk = pickups.find((p) => p.active && (p.kind === 'ember' || p.kind === 'gold'));
        let got = false; let info = '';
        if (pk) {
          const before = player.inv[pk.kind];
          debug.teleport(pk.x, pk.z, 0);
          for (let i = 0; i < 8; i++) tick(1 / 60, true);
          got = player.inv[pk.kind] > before;
          info = `${pk.kind} ${before}→${player.inv[pk.kind]}`;
        }
        const kinds = new Set(pickups.map((p) => p.kind));
        chk('harvest-pickup', !!pk && got, info + ` active=${pickups.filter((p) => p.active).length}`);
        chk('harvest-kinds-4foods', ['ember', 'gold', 'fish', 'meat', 'stone'].every((k) => kinds.has(k)), [...kinds].join(','));
      }
      {
        const campNear = nodes.filter((n) => n.alive && Math.hypot(n.x - app.spawn.x, n.z - app.spawn.z) < 40).length;
        chk('resource-nodes', nodes.length >= 20 && campNear >= 3 && nodes.some((n) => n.kind === 'tree') && nodes.some((n) => n.kind === 'rock'), `nodes=${nodes.length} campNear=${campNear}`);
        const st = pickups.find((p) => p.kind === 'stone' && p.active);
        const st0 = player.inv.stone;
        if (st) { debug.teleport(st.x, st.z, 0); tick(1 / 60, true); }
        chk('stone-pickup', !!st && player.inv.stone > st0, `stone ${st0}→${player.inv.stone}`);
        const tree = nodes.find((n) => n.kind === 'tree' && n.alive);
        let brokeTree = false, wood0 = player.inv.wood, hits = 0;
        if (tree) {
          debug.teleport(tree.x + 1.5, tree.z + 1.5, 0);
          for (let i = 0; i < 12 && tree.alive; i++) { tick(1 / 30, true); hitNode(tree); hits++; }
          brokeTree = !tree.alive;
        }
        chk('tree-breakable', !!tree && brokeTree && player.inv.wood > wood0, `hits=${hits} wood ${wood0}→${player.inv.wood}`);
        const rock = nodes.find((n) => n.kind === 'rock' && n.alive);
        let brokeRock = false, stone0 = player.inv.stone;
        if (rock) {
          debug.teleport(rock.x + 1.5, rock.z + 1.5, 0);
          for (let i = 0; i < 14 && rock.alive; i++) { tick(1 / 30, true); hitNode(rock); }
          brokeRock = !rock.alive;
        }
        chk('rock-breakable', !!rock && brokeRock && player.inv.stone > stone0, `stone ${stone0}→${player.inv.stone}`);
        player.inv.wood = Math.max(player.inv.wood, 20);
        player.inv.stone = Math.max(player.inv.stone, 20);
        player.inv.ember = Math.max(player.inv.ember, 6);
        player.inv.gold = Math.max(player.inv.gold, 6);
        const w0 = player.inv.wood, s0 = player.inv.stone, saddle0 = app.craft.saddle;
        const made = craftItem('saddle');
        chk('craft-saddle', made && app.craft.saddle === saddle0 + 1 && player.inv.wood === w0 - 3 && player.inv.stone === s0 - 2, `saddle=${app.craft.saddle} wood ${w0}→${player.inv.wood} stone ${s0}→${player.inv.stone}`);
        const cap0 = player.inv.capsule, w1 = player.inv.wood, s1 = player.inv.stone;
        const madeCap = craftItem('capsule');
        chk('craft-capsule', madeCap && player.inv.capsule === cap0 + 1 && player.inv.wood === w1 - 2 && player.inv.stone === s1 - 2, `capsule ${cap0}→${player.inv.capsule} wood ${w1}→${player.inv.wood} stone ${s1}→${player.inv.stone}`);
        const axeOk = craftItem('axe');
        chk('craft-axe', axeOk && app.craft.axe === 1 && nodeDamage() > 16, `axe=${app.craft.axe} nodeDmg=${nodeDamage()}`);
        const m0 = player.inv.meat, f0 = player.inv.fish;
        const feedOk = craftItem('feed');
        chk('craft-feed', feedOk && player.inv.meat === m0 + 4 && player.inv.fish === f0 + 4, `meat ${m0}→${player.inv.meat} fish ${f0}→${player.inv.fish}`);
      }

      // 4b) 야생 드래곤 도보 약화는 핫바에서 아이템을 든 상태에서만 (빈손 공격 차단 → 아이템 장착 시 HP 감소)
      {
        const tw = wilds.find((w) => w.sp.id === 'infernodrake' && !w.captured) || wilds.slice().sort((a, b) => b.maxHp - a.maxHp)[0];
        let emptyBlocked = false, emptyToast = '', stoneDmg = 0, axeDmg = 0, foodDmg = 0;
        if (tw) {
          const keepHp = tw.hp, keepAxe = app.craft.axe, keepHeld = player.heldItem, keepInv = { ...player.inv };
          const near = wilds.filter((w) => w !== tw && Math.hypot(w.pos.x - tw.pos.x, w.pos.z - tw.pos.z) < 14).map((w) => ({ w, hp: w.hp, exhausted: w.exhausted, state: w.state }));
          const face = () => { const tx = tw.pos.x + 3, tz = tw.pos.z + 3; debug.teleport(tx, tz, yawTo(tx, tz, tw.pos.x, tw.pos.z)); tick(1 / 60, true); };
          const resetTw = () => { tw.hp = tw.maxHp; tw.exhausted = false; tw.captured = false; tw.state = 'idle'; tw.stun = 0; tw.retaliateT = 0; tw.fleeT = 0; };
          const hitTw = () => { face(); cooldowns.attack = 0; pressAttack(); };
          player.inv.stone = Math.max(1, player.inv.stone || 0);
          player.inv.wood = Math.max(1, player.inv.wood || 0);
          player.inv.meat = Math.max(1, player.inv.meat || 0);
          // 빈손 공격 → 대미지 0 + 안내 토스트 (Space/도보 공격)
          player.heldItem = null; syncHeldItem();
          resetTw(); face();
          dom.toast.textContent = '';
          const hp0 = tw.hp;
          hitTw();
          const blockPress = tw.hp === hp0 && /핫바/.test(dom.toast.textContent) && /아이템/.test(dom.toast.textContent);
          const blockToast = dom.toast.textContent;
          // 드래곤 탭 → 상호작용 패널의 '약화시키기'(attackTarget) 경로도 빈손 차단
          resetTw(); face(); dom.toast.textContent = '';
          cooldowns.attack = 0;
          const atEmpty = attackTarget(tw);
          const blockPanel = atEmpty === true && tw.hp === hp0 && /핫바/.test(dom.toast.textContent);
          emptyBlocked = blockPress && blockPanel;
          emptyToast = blockToast;
          // 돌을 들고(도끼 제작 전) → 기본 도구 대미지 (패널 약화시키기 경로)
          app.craft.axe = 0;
          resetTw(); face(); player.heldItem = 'stone'; syncHeldItem();
          cooldowns.attack = 0;
          const hp1 = tw.hp; const atStone = attackTarget(tw); stoneDmg = hp1 - tw.hp;
          // 돌도끼 제작 완료 + 돌을 들고 → 더 강한 대미지
          app.craft.axe = 1;
          resetTw(); player.heldItem = 'stone'; syncHeldItem();
          const hp2 = tw.hp; hitTw(); axeDmg = hp2 - tw.hp;
          // 먹이(고기)를 들고 → 소량 약화
          resetTw(); player.heldItem = 'meat'; syncHeldItem();
          const hp3 = tw.hp; hitTw(); foodDmg = hp3 - tw.hp;
          // 상태 복원
          for (const n of near) { n.w.hp = n.hp; n.w.exhausted = n.exhausted; n.w.state = n.state; }
          tw.hp = keepHp; tw.state = 'idle'; tw.retaliateT = 0; tw.fleeT = 0; tw.stun = 0; tw.exhausted = false;
          app.craft.axe = keepAxe;
          player.inv = { ...keepInv }; player.heldItem = keepHeld; syncHeldItem();
          cooldowns.attack = 0;
        }
        chk('weaken-requires-hotbar-item', !!tw && emptyBlocked && stoneDmg > 0 && axeDmg > stoneDmg && foodDmg > 0 && foodDmg < stoneDmg,
          `emptyBlocked=${emptyBlocked} emptyToast=${emptyToast} stoneDmg=${stoneDmg} axeDmg=${axeDmg} foodDmg=${foodDmg} target=${tw && tw.sp.id}`);
      }

      // 5) 약화 필수 규칙 + 먹이로 길들이기 (불꽃열매 좋아하는 파이어 드래곤)
      const fl = wilds.find((w) => w.sp.id === 'flamedragon' && !w.exhausted && !w.captured);
      let tameAfterFood = 0, blockHealthy = false, healthyToast = '', hpRatioAfterHit = 1;
      if (fl) {
        const heldBefore5 = player.heldItem;
        player.inv.stone = Math.max(1, player.inv.stone || 0);
        player.heldItem = 'stone'; syncHeldItem();
        const rtx = fl.pos.x + 3, rtz = fl.pos.z + 3;
        debug.teleport(rtx, rtz, yawTo(rtx, rtz, fl.pos.x, fl.pos.z));
        tick(1 / 60, true);
        app.debugInput = null;
        focus = fl;
        const invEmberBlock = player.inv.ember;
        cooldowns.food = 0;
        throwFood('ember');
        blockHealthy = player.inv.ember === invEmberBlock && /약화/.test(dom.toast.textContent) && fl.tame === 0;
        healthyToast = dom.toast.textContent;
        for (let i = 0; i < 10 && fl.hp > fl.maxHp * TAME_HP_RATIO; i++) {
          const tx = fl.pos.x + 3, tz = fl.pos.z + 3;
          debug.teleport(tx, tz, yawTo(tx, tz, fl.pos.x, fl.pos.z));
          tick(1 / 60, true);
          cooldowns.attack = 0;
          pressAttack();
          tick(1 / 30, true);
        }
        hpRatioAfterHit = fl.hp / fl.maxHp;
        focus = fl;
        const invE0 = player.inv.ember;
        cooldowns.food = 0;
        throwFood('ember');
        if (player.inv.ember === invE0) { cooldowns.food = 0; throwFood('ember'); }
        for (let i = 0; i < 360 && tameAfterFood === 0; i++) { tick(1 / 30, true); tameAfterFood = fl.tame; }
        tameAfterFood = fl.tame;
        player.heldItem = heldBefore5; syncHeldItem();
      }
      chk('weaken-required-block', blockHealthy, `blocked=${blockHealthy} toast=${healthyToast}`);
      chk('weaken-hp-ratio', hpRatioAfterHit <= TAME_HP_RATIO + 1e-6, `hpRatio=${(hpRatioAfterHit * 100).toFixed(0)}% after attack`);
      chk('throw-food-tame', tameAfterFood > 0, `flamedragon.tame=${tameAfterFood.toFixed(1)}`);

      // 5b) 먹이 4종·틀린 먹이 차단·상호작용 패널
      {
        const SI = START_INV;
        chk('start-inventory', SI.meat >= 5 && SI.fish >= 5 && SI.ember >= 3 && SI.gold >= 3 && SI.capsule >= 3, JSON.stringify(SI));
        const diets = new Set(SPECIES_LIST.map((s) => s.diet));
        chk('diet-4-types', ['meat', 'fish', 'ember', 'gold'].every((d) => diets.has(d)), [...diets].join(','));
        const els = new Set(SPECIES_LIST.map((s) => s.el));
        chk('elements-diverse', ['fire', 'ice', 'storm', 'nature', 'water', 'dark', 'cosmic', 'gold'].every((e) => els.has(e)), [...els].join(','));
      }
      const gw = wilds.find((w) => w.sp.id === 'glacierwyvern' && !w.exhausted && !w.captured);
      let wrongBlocked = false, rightFed = false, panelOpen = false, healthyBlocked = false, panelTameable = false;
      if (gw) {
        const tx0 = gw.pos.x + 3, tz0 = gw.pos.z + 3;
        debug.teleport(tx0, tz0, yawTo(tx0, tz0, gw.pos.x, gw.pos.z));
        tick(1 / 60, true);
        const tame0 = gw.tame, invFBefore = player.inv.fish;
        cooldowns.feed = 0;
        const r0 = feedEntity(gw, gw.sp.diet);
        healthyBlocked = r0 === false && gw.tame === tame0 && player.inv.fish === invFBefore && /약화/.test(dom.toast.textContent);
        const heldBefore5b = player.heldItem;
        player.inv.stone = Math.max(1, player.inv.stone || 0);
        player.heldItem = 'stone'; syncHeldItem();
        for (let i = 0; i < 12 && gw.hp > gw.maxHp * TAME_HP_RATIO; i++) {
          const tx = gw.pos.x + 3, tz = gw.pos.z + 3;
          debug.teleport(tx, tz, yawTo(tx, tz, gw.pos.x, gw.pos.z));
          tick(1 / 60, true);
          cooldowns.attack = 0;
          pressAttack();
          tick(1 / 30, true);
        }
        openInteract({ kind: 'dino', e: gw });
        panelTameable = /길들이기 가능/.test(dom.ipState.textContent) && /길들이기 가능/.test(dom.ipHint.textContent);
        player.heldItem = heldBefore5b; syncHeldItem();
        const invMeat0 = player.inv.meat;
        cooldowns.feed = 0;
        const r1 = feedEntity(gw, 'meat');
        wrongBlocked = r1 === false && gw.tame === tame0 && player.inv.meat === invMeat0;
        cooldowns.feed = 0;
        const tameBefore = gw.tame, invF0 = player.inv.fish;
        const r2 = feedEntity(gw, gw.sp.diet);
        rightFed = r2 === true && gw.tame > tameBefore && player.inv.fish === invF0 - 1;
        panelOpen = !dom.interact.classList.contains('hidden') && dom.ipName.textContent === gw.sp.name && dom.ipFoods.querySelectorAll('button[data-food]').length === 4;
        closeInteract();
      }
      chk('weaken-healthy-blocked', healthyBlocked, 'healthy dragon: right food blocked & not consumed');
      chk('weaken-panel-tameable', panelTameable, 'interact panel shows 길들이기 가능');
      chk('diet-food-mismatch-blocked', wrongBlocked, 'wrong food must not tame or consume');
      chk('diet-food-match-tames', rightFed, 'right food tames & consumes 1');
      chk('interact-panel-4foods', panelOpen, 'panel with name + 4 food chips');

      // 6) 교감 → 길들이기 성공
      let tamed1 = null, selftestBondInfo = '';
      if (fl && !fl.tamed) {
        debug.teleport(fl.pos.x + 2, fl.pos.z + 2, 0);
        fl.tame = 94; fl.stun = 0; fl.state = 'idle'; fl.retaliateT = 0; fl.fleeT = 0;
        cooldowns.bond = 0;
        const dPre = Math.hypot(fl.pos.x - player.pos.x, fl.pos.z - player.pos.z);
        pressBond();
        const tamePost = fl.tame;
        for (let i = 0; i < 5; i++) tick(1 / 30, true);
        tamed1 = party.find((c) => c.sp.id === 'flamedragon');
        selftestBondInfo = `d=${dPre.toFixed(1)} tameAfterPress=${tamePost.toFixed(1)} tamed=${fl.tamed} toast=${dom.toast.textContent}`;
      }
      chk('bond-and-tame', !!tamed1 && tamed1.out === true && party.length >= 1, `party=${party.length} ${selftestBondInfo}`);

      // 7) 탑승·주행·비행·브레스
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
        const rideMoved = tamed1.pos.distanceTo(r0);
        chk('mount-and-ride', player.riding === tamed1 && rideMoved > 1.0 && tamed1.saddled, `moved=${rideMoved.toFixed(2)} saddled=${tamed1.saddled}`);
      } else chk('mount-and-ride', false, 'no tamed flamedragon');

      let flightOk = false, flightInfo = '';
      if (tamed1 && player.riding === tamed1) {
        try {
          if (tamed1.flying) toggleFly();
          const alt0 = player.alt;
          toggleFly();
          const tookOff = tamed1.flying && player.flying && player.alt >= 3;
          debug.input.up = true; app.debugInput = { x: 0, y: 1 };
          for (let i = 0; i < 50; i++) tick(1 / 60, true);
          const altUp = player.alt, yUp = tamed1.pos.y;
          debug.input.up = false; debug.input.down = true;
          for (let i = 0; i < 50; i++) tick(1 / 60, true);
          const altDown = player.alt;
          for (let i = 0; i < 200 && tamed1.flying; i++) tick(1 / 60, true);
          debug.input.down = false; app.debugInput = null;
          const landed = !tamed1.flying && !player.flying && player.alt === 0 && !input.up && !input.down;
          flightOk = !!tookOff && altUp > alt0 + 3 && altDown < altUp - 1 && landed;
          flightInfo = `tookOff=${tookOff} alt ${alt0.toFixed(1)}→${altUp.toFixed(1)}→${altDown.toFixed(1)} yUp=${yUp.toFixed(1)} landed=${landed}`;
        } catch (err) { flightInfo = 'err ' + (err && err.message); }
      }
      chk('flight-takeoff-altitude-land', flightOk, flightInfo);

      let breathOk = false, breathInfo = '';
      if (tamed1 && player.riding === tamed1) {
        try {
          // 활공 지점으로 이동해 앞쪽에 약점 속성(얼음) 드래곤을 세운다: 불 > 얼음 1.6배
          const px = 0, pz = 30;
          const w = wilds.find((x) => x.sp.id === 'frostdragon' && !x.exhausted && !x.captured) || wilds.find((x) => x.sp.el === 'ice' && !x.exhausted && !x.captured);
          tamed1.pos.set(px, heightAt(px, pz), pz); tamed1.yaw = 0; tamed1.flying = false; tamed1.alt = 0; player.flying = false; player.alt = 0;
          player.pos.copy(tamed1.pos);
          tick(1 / 60, true);
          let hpB = 0, before = null;
          if (w) {
            const wz = pz + 8;
            const wy = heightAt(px, wz);
            w.pos.set(px, wy, wz); w.yaw = Math.PI; w.state = 'idle'; w.stateT = 3; w.stun = 0; w.retaliateT = 0; w.fleeT = 0; w.exhausted = false;
            w.hp = w.maxHp; w.flying = false; w.alt = 0;
            hpB = w.hp;
            app.breathCd = 0;
            const okB = useBreath();
            const cd = app.breathCd;
            const parts = fx.filter((f) => f.kind === 'breath').length;
            tick(1 / 30, true);
            before = { okB, cd, parts, hpAfter: w.hp, mult: app.lastBreath && app.lastBreath.mult, note: app.lastBreath && app.lastBreath.note, toast: dom.toast.textContent, info: app.lastBreath };
            for (let i = 0; i < 40; i++) tick(1 / 30, true);
            breathOk = okB && cd > 0 && parts >= 20 && w.hp < hpB && Math.abs(before.mult - 1.6) < 1e-6 && (before.note || '').includes('굉장') ;
            breathInfo = `ok=${okB} cd=${cd.toFixed(2)} particles=${parts} ${w.sp.id} hp ${hpB}→${w.hp} mult=${before.mult} note=${before.note} hits=${before.info && before.info.hits}`;
            w.hp = w.maxHp;
          } else breathInfo = 'no ice target';
        } catch (err) { breathInfo = 'err ' + (err && err.message); }
      }
      chk('breath-element-damage-type', breathOk, breathInfo);

      // 7b) 밥 주기 → 포만감·HP·경험치·레벨업 + 진화(Lv.3→2단계, Lv.5→3단계)
      let lvOk = false, lvInfo = '', evoOk = false, evoInfo = '';
      if (tamed1) {
        if (player.riding) dismount();
        debug.teleport(tamed1.pos.x + 3, tamed1.pos.z + 3, 0);
        tick(1 / 60, true);
        // 초기화: 1레벨 1단계
        tamed1.level = 1; tamed1.xp = 0; tamed1.stage = 1; rebuildRig(tamed1); tamed1.maxHp = eMaxHp(tamed1); tamed1.hp = Math.round(tamed1.maxHp * 0.5);
        tamed1.full = 40; tamed1.mode = 'stay';
        const lv0 = tamed1.level, hp0 = tamed1.hp, maxHp0 = tamed1.maxHp, full0 = tamed1.full;
        player.inv[tamed1.sp.diet] = Math.max(player.inv[tamed1.sp.diet], 30);
        cooldowns.feed = 0;
        const fed1 = feedEntity(tamed1, tamed1.sp.diet);
        const afterOne = { full: tamed1.full, hp: tamed1.hp, xp: tamed1.xp };
        let guard = 0;
        while (tamed1.level <= lv0 && guard++ < 8) { cooldowns.feed = 0; feedEntity(tamed1, tamed1.sp.diet); tick(1 / 30, true); }
        lvOk = fed1 && afterOne.full > full0 && afterOne.hp > hp0 && afterOne.xp > 0 && tamed1.level > lv0 && tamed1.maxHp > maxHp0 && eDmg(tamed1) > tamed1.sp.dmg * 1.1;
        lvInfo = `full ${full0}→${Math.round(afterOne.full)} hp ${hp0}→${afterOne.hp} xp=${afterOne.xp} lv ${lv0}→${tamed1.level} maxHp ${maxHp0}→${tamed1.maxHp} stage=${tamed1.stage}`;
        openInteract({ kind: 'dino', e: tamed1 });
        lvOk = lvOk && /Lv\./.test(dom.ipLevel.textContent) && !dom.ipFullRow.classList.contains('hidden') && !dom.ipXpRow.classList.contains('hidden') && dom.ipFullTxt.textContent.endsWith('%');
        closeInteract();
        // 진화 단계 확인: Lv3 도달 시 2단계, Lv5 도달 시 3단계 + 덩치·오라·궤도
        const st0 = tamed1.stage, h0 = tamed1.rig.height, r0e = tamed1.radius, a0 = !!tamed1.rig.aura;
        // Lv.3 → 2단계 진화
        tamed1.level = 2; tamed1.xp = xpNeed(2) - 5; tamed1.full = 60; tamed1.maxHp = eMaxHp(tamed1); tamed1.hp = 10; tamed1.mode = 'stay';
        debug.teleport(tamed1.pos.x + 3, tamed1.pos.z + 3, 0); tick(1 / 60, true);
        cooldowns.feed = 0;
        feedEntity(tamed1, tamed1.sp.diet);
        for (let i = 0; i < 4; i++) tick(1 / 30, true);
        const st1 = tamed1.stage, h1 = tamed1.rig.height, r1 = tamed1.radius, a1 = !!tamed1.rig.aura, toastEv1 = dom.toast.textContent;
        const okStage2 = st1 === 2 && h1 > h0 && tamed1.radius > r0e && !a0 && a1 && tamed1.hp === tamed1.maxHp && /진화/.test(toastEv1);
        // Lv.5 → 3단계 초진화
        tamed1.level = 4; tamed1.xp = xpNeed(4) - 5; tamed1.full = 60; tamed1.maxHp = eMaxHp(tamed1); tamed1.hp = 10; tamed1.mode = 'stay';
        debug.teleport(tamed1.pos.x + 3, tamed1.pos.z + 3, 0); tick(1 / 60, true);
        cooldowns.feed = 0;
        feedEntity(tamed1, tamed1.sp.diet);
        for (let i = 0; i < 4; i++) tick(1 / 30, true);
        const st2 = tamed1.stage, h2 = tamed1.rig.height, a2 = !!tamed1.rig.aura, o2 = !!tamed1.rig.orbit, toastEv = dom.toast.textContent;
        evoOk = okStage2 && st2 === 3 && h2 > h1 && tamed1.radius > r1 && a2 && o2 && tamed1.hp === tamed1.maxHp && /초진화/.test(toastEv);
        evoInfo = `stage ${st0}→${st1}→${st2} height ${h0.toFixed(1)}→${h1.toFixed(1)}→${h2.toFixed(1)} radius ${r0e.toFixed(2)}→${r1.toFixed(2)}→${tamed1.radius.toFixed(2)} aura2=${a1} orbit3=${o2} toast=${toastEv.slice(0, 40)}…`;
      }
      chk('tamed-feed-fullness-levelup', lvOk, lvInfo);
      chk('evolution-lv3-lv5', evoOk, evoInfo);

      // 7c) 속성 상성표 + 동료 배틀(함께 싸워 XP 획득·타입 배율)
      let typeOk = false, typeInfo = '';
      try {
        const t = typeMultiplier;
        typeOk = t('fire', 'nature') > 1.2 && t('water', 'fire') > 1.2 && t('storm', 'water') > 1.2 && t('fire', 'water') < 0.8 && t('nature', 'fire') < 0.8 && t('ice', 'nature') > 1.2 && t('dark', 'cosmic') > 1.2 && t('gold', 'dark') > 1.2;
        const u = new Set(SPECIES_LIST.map((s) => s.el));
        typeInfo = `fire>nature=${t('fire', 'nature')} water>fire=${t('water', 'fire')} storm>water=${t('storm', 'water')} fire<water=${t('fire', 'water')} nature<fire=${t('nature', 'fire')} ice>nature=${t('ice', 'nature')}`;
      } catch (err) { typeInfo = 'err ' + err.message; }
      chk('type-chart', typeOk, typeInfo);

      let compOk = false, compInfo = '';
      {
        try {
          if (tamed1) tamed1.mode = 'stay';
          const comp = debug.addCompanion('tidedragon'); comp.mode = 'follow'; comp.level = 1; comp.stage = 1;
          const foe = wilds.find((w) => w.sp.id === 'infernodrake' && !w.captured && !w.exhausted) || wilds.find((w) => w.sp.el === 'fire' && !w.captured && !w.exhausted);
          if (foe) {
            const px = 60, pz = 40;
            debug.teleport(px, pz, 0);
            comp.pos.set(px, heightAt(px, pz), pz);
            foe.pos.set(px + 3, heightAt(px + 3, pz), pz); foe.flying = false; foe.alt = 0; foe.hp = foe.maxHp; foe.state = 'chase'; foe.retaliateT = 9; foe.stun = 0; foe.exhausted = false;
            const hp0 = foe.hp, xp0 = comp.xp, mult = typeMultiplier(comp.sp.el, foe.sp.el);
            let hits = 0;
            for (let i = 0; i < 90 && foe.hp === hp0; i++) tick(1 / 60, true);
            hits = 1;
            tick(1 / 30, true);
            compOk = foe.hp < hp0 && mult >= 1.5 && comp.xp > xp0;
            compInfo = `comp=${comp.sp.id}(${comp.sp.el}) vs ${foe.sp.id}(${foe.sp.el}) mult=${mult} hp ${hp0}→${foe.hp} compXp ${xp0}→${comp.xp} dmgBase=${Math.round(eDmg(comp) * 1.4)}`;
            foe.hp = foe.maxHp; foe.state = 'idle'; foe.retaliateT = 0; foe.lastHitT = -99;
          } else compInfo = 'no fire foe';
          debug.removeCompanion(comp);
        } catch (err) { compInfo = 'err ' + (err && err.message); }
      }
      chk('companion-battle-xp-type', compOk, compInfo);

      // 7d) 드래곤 캡슐 포획 (약화 필수 → 3D 볼 비행·흔들림 → 포획 성공) + 실패 시 빠져나옴
      let capOk = false, capInfo = '', capFailOk = false, capFailInfo = '';
      {
        try {
          if (player.riding) dismount();
          const w = wilds.find((x) => x.sp.id === 'frostwhelp' && !x.exhausted && !x.captured) || wilds.find((x) => !x.exhausted && !x.captured && x.sp.temper !== 'aggressive');
          if (w) {
            debug.teleport(w.pos.x + 4, w.pos.z + 4, yawTo(w.pos.x + 4, w.pos.z + 4, w.pos.x, w.pos.z));
            w.stun = 0; w.state = 'idle'; w.stateT = 3; w.retaliateT = 0; w.fleeT = 0; w.tame = 0; w.hp = w.maxHp;
            player.inv.capsule = Math.max(player.inv.capsule, 3);
            const cap0 = player.inv.capsule;
            const blocked = throwCapsule(w) === false && player.inv.capsule === cap0 && /약화/.test(dom.toast.textContent);
            // 약화 + 친밀도 → 확률 90% 이상이면 확정 포획
            w.hp = Math.round(w.maxHp * 0.5); w.tame = 92;
            const before = party.length, dexBefore = dex.caught[w.sp.id] || 0;
            const thrown = throwCapsule(w);
            const flying = captures.length === 1 && w.captured === true && w.group.visible === false && player.inv.capsule === cap0 - 1;
            let sawShake = false;
            for (let i = 0; i < 260 && captures.length; i++) {
              tick(1 / 30, true);
              if (captures.length && captures[0].phase === 'shake' && Math.abs(captures[0].mesh.rotation.z) > 0.05) sawShake = true;
            }
            const caught = party[party.length - 1];
            const ok = blocked && thrown && flying && sawShake && party.length === before + 1 && caught && caught.sp.id === w.sp.id && caught.out === false && caught.tamed && caught.group.visible === false && !wilds.includes(w) && (dex.caught[w.sp.id] || 0) === dexBefore + 1 && /포획 성공/.test(dom.toast.textContent);
            capOk = ok;
            capInfo = `blocked=${blocked} thrown=${thrown} flying=${flying} sawShake=${sawShake} party=${before}→${party.length} out=${caught && caught.out} dex ${dexBefore}→${dex.caught[w.sp.id] || 0} toast=${dom.toast.textContent.slice(0, 30)}…`;
            // 실패(빠져나옴) 케이스
            const w2 = wilds.find((x) => x !== w && !x.exhausted && !x.captured && x.sp.temper !== 'aggressive') || wilds.find((x) => !x.exhausted && !x.captured);
            if (w2) {
              debug.teleport(w2.pos.x + 4, w2.pos.z + 4, yawTo(w2.pos.x + 4, w2.pos.z + 4, w2.pos.x, w2.pos.z));
              w2.hp = Math.round(w2.maxHp * 0.5); w2.tame = 60; w2.stun = 0; w2.exhausted = false; w2.captured = false; w2.state = 'idle'; w2.stateT = 3;
              const tameB = w2.tame, pB = party.length, nBefore = wilds.length;
              const thr = throwCapsule(w2, 'fail');
              for (let i = 0; i < 260 && captures.length; i++) tick(1 / 30, true);
              capFailOk = thr && captures.length === 0 && w2.captured === false && wilds.includes(w2) && wilds.length === nBefore && party.length === pB && w2.tame > tameB && w2.group.visible === true && /빠져나왔다/.test(dom.toast.textContent);
              capFailInfo = `thrown=${thr} inWilds=${wilds.includes(w2)} captured=${w2.captured} visible=${w2.group.visible} tame ${tameB.toFixed(0)}→${w2.tame.toFixed(0)} party=${party.length} pending=${captures.length}`;
              w2.hp = w2.maxHp; w2.state = 'idle'; w2.retaliateT = 0; w2.fleeT = 0;
            }
          } else capInfo = 'no target';
        } catch (err) { capInfo = 'err ' + (err && err.stack ? err.stack.split('\n')[0] : err); }
      }
      chk('capsule-capture', capOk, capInfo);
      chk('capsule-fail-release', capFailOk, capFailInfo);

      // 7e) 파티 꺼내기/볼에 넣기 + 도감 UI
      let relOk = false, relInfo = '';
      {
        try {
          const inBall = party.find((e) => !e.out);
          if (inBall) {
            const nm = inBall.name;
            const s1 = summonDragon(inBall) === true && inBall.out === true && inBall.group.visible === true;
            openParty();
            const html = dom.partyBody.innerHTML;
            const hasDex = /드래곤 도감/.test(dom.partyBody.textContent) && new RegExp(`${dexCaughtCount()}/${SPECIES_LIST.length}종 포획`).test(dom.partyBody.textContent);
            const hasRecallBtn = !!dom.partyBody.querySelector('button[data-act="recall"]');
            const hasSummonBtn = !!dom.partyBody.querySelector('button[data-act="summon"]') || party.every((e) => e.out);
            closeParty();
            const s2 = recallDragon(inBall) === true && inBall.out === false && inBall.group.visible === false && inBall.shadow.visible === false;
            openParty();
            const hasSummonAfter = !!dom.partyBody.querySelector('button[data-act="summon"]');
            const dexText = dom.partyBody.textContent;
            const unseenOk = /❓ \?\?\?/.test(html) || dexSeenCount() === SPECIES_LIST.length;
            const caughtLabel = new RegExp(`${inBall.sp.name}[\\s\\S]*포획`).test(dom.partyBody.textContent);
            closeParty();
            relOk = s1 && s2 && hasDex && hasRecallBtn && hasSummonAfter && unseenOk && caughtLabel;
            relInfo = `summon=${s1} recall=${s2} dex=${hasDex} recallBtn=${hasRecallBtn} summonAfter=${hasSummonAfter} unseenCard=${unseenOk} caughtCard=${caughtLabel} name=${nm}`;
            if (!inBall.out) summonDragon(inBall, true);
          } else relInfo = 'no dragon in ball';
        } catch (err) { relInfo = 'err ' + (err && err.message); }
      }
      chk('party-in-out-and-dex-ui', relOk, relInfo);

      // 8) 24종 탑승·비행·브레스 확인
      const skillFails = [];
      let skillOk = 0;
      app.craft.saddle = Math.max(app.craft.saddle, 40);
      debug.teleport(0, 26, Math.PI);
      for (const sp of SPECIES_LIST) {
        if (player.riding) dismount(true);
        const e = debug.addCompanion(sp.id);
        e.mode = 'stay';
        let ok = true;
        try {
          mountEntity(e);
          app.breathCd = 0;
          const parts0 = fx.filter((f) => f.kind === 'breath').length;
          const br = useBreath();
          for (let i = 0; i < 6; i++) tick(1 / 60, true);
          const cdSet = app.breathCd > 0 && br && fx.some((f) => f.kind === 'breath');
          if (!cdSet) { ok = false; skillFails.push(sp.id + ':breath'); }
          toggleFly();
          for (let i = 0; i < 8; i++) tick(1 / 60, true);
          if (!player.flying || !e.flying || player.alt < 2) { ok = false; skillFails.push(sp.id + ':fly'); }
          if (player.riding !== e) { ok = false; skillFails.push(sp.id + ':ride'); }
        } catch (err) { ok = false; skillFails.push(sp.id + ':err ' + (err && err.message)); }
        try { if (player.riding) { toggleFly(); dismount(true); } } catch { /* ignore */ }
        e.flying = false; e.alt = 0; player.alt = 0; player.flying = false;
        debug.removeCompanion(e);
        if (ok) skillOk++;
      }
      chk('species-24-ride-fly-breath', skillOk === SPECIES_LIST.length, `ok=${skillOk}/${SPECIES_LIST.length} fails=${skillFails.join(',') || 'none'}`);

      // 9) 24종 야생 렌더 확인
      const visFails = [];
      debug.teleport(0, 26, Math.PI);
      for (const sp of SPECIES_LIST) {
        let e = null;
        try {
          e = makeEntity(sp, player.pos.x, player.pos.z + 10, { flying: sp.biome === 'sky', alt: sp.biome === 'sky' ? 12 : 0 });
          e.state = 'idle';
          e.rig.update(app.time, 0.016, 0.5, { flying: sp.biome === 'sky' });
          e.group.position.copy(e.pos);
          syncEntity(e);
          if (!isFinite(e.pos.x) || !e.group.children.length) visFails.push(sp.id);
        } catch (err) { visFails.push(sp.id + ':' + (err && err.message)); }
        if (e) { scene.remove(e.group); scene.remove(e.shadow); }
      }
      chk('species-24-wild-render', visFails.length === 0, `fails=${visFails.join(',') || 'none'}`);
      {
        const tempers = { gentle: 0, neutral: 0, aggressive: 0 };
        for (const w of wilds) tempers[w.sp.temper]++;
        chk('temper-3-tiers', tempers.gentle > 0 && tempers.neutral > 0 && tempers.aggressive > 0, JSON.stringify(tempers));
      }

      // 10) 시작 메뉴(▶ 플레이 | 🌍 내 월드) + 내 월드 저장/이어하기
      {
        try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
        refreshWorldEntry();
        const noSaveOk = !!dom.btnWorld && dom.btnWorld.disabled === true && /아직 저장된 월드가 없어요/.test(dom.worldNote.textContent) && !!dom.btnStart && !dom.btnStart.disabled;
        const startWasHidden = dom.start.classList.contains('hidden');
        if (startWasHidden) dom.start.classList.remove('hidden');
        const rPlay = dom.btnStart.getBoundingClientRect(), rWorld = dom.btnWorld.getBoundingClientRect();
        const sideBySide = rPlay.width > 40 && rWorld.width > 40 && rPlay.right <= rWorld.left + 1 && Math.abs(rPlay.top - rWorld.top) < 4
          && rPlay.left >= 0 && rWorld.right <= innerWidth + 0.5 && rPlay.bottom <= innerHeight + 0.5 && rPlay.height <= 110;
        const menuInfo = `play=${rPlay.left | 0},${rPlay.top | 0} ${rPlay.width | 0}x${rPlay.height | 0} world=${rWorld.left | 0},${rWorld.top | 0} ${rWorld.width | 0}x${rWorld.height | 0} vp=${innerWidth}x${innerHeight}`;
        if (startWasHidden) dom.start.classList.add('hidden');
        chk('start-menu-two-buttons', noSaveOk && sideBySide, `${menuInfo} disabled=${dom.btnWorld.disabled}`);
      }
      {
        debug.newWorld();
        tick(1 / 60, true);
        const sp0 = { x: app.spawn.x, z: app.spawn.z };
        player.inv.meat = 37; player.inv.fish = 21; player.inv.ember = 18; player.inv.gold = 15; player.inv.capsule = 9; player.inv.wood = 14; player.inv.stone = 9;
        app.craft.saddle = 2; app.craft.axe = 1;
        player.heldItem = 'capsule'; syncHeldItem();
        const comp = debug.addCompanion('flamedragon', sp0.x + 4, sp0.z + 8);
        comp.name = '루비'; comp.level = 3; comp.stage = 2; comp.xp = 12; comp.full = 44; comp.saddled = true; comp.mode = 'stay'; comp.out = true;
        rebuildRig(comp); comp.maxHp = eMaxHp(comp); comp.hp = Math.round(comp.maxHp * 0.8);
        const keepHp = comp.hp;
        // 볼 속 드래곤도 함께 저장되는지
        const comp2 = debug.addCompanion('frostwhelp', sp0.x + 6, sp0.z + 9, { out: false });
        comp2.name = '서리'; comp2.mode = 'stay';
        debug.teleport(sp0.x - 12, sp0.z + 14, 1.25);
        player.hp = 77;
        const savedPos = { x: player.pos.x, z: player.pos.z };
        const didSave = saveWorld('selftest');
        const entryOk = !!dom.btnWorld && !dom.btnWorld.disabled && /드래곤 2마리/.test(dom.worldNote.textContent) && /저장/.test(dom.worldNote.textContent);
        const raw = readSave();
        const rawOk = !!raw && raw.party.length === 2 && raw.player.inv.meat === 37 && raw.player.inv.capsule === 9 && raw.player.heldItem === 'capsule'
          && raw.spawn.x === sp0.x && raw.party[0].stage === 2 && raw.party[0].name === '루비' && raw.party[0].full === 44 && raw.party[0].out === true && raw.party[1].out === false;
        player.inv.meat = 0; player.inv.wood = 0; player.inv.capsule = 0; app.craft.saddle = 0; app.craft.axe = 0; player.hp = 10;
        player.heldItem = null; syncHeldItem();
        debug.removeCompanion(comp); debug.removeCompanion(comp2);
        app.spawn.x = 12345; app.spawn.z = -12345;
        player.pos.set(sp0.x + 300, 0, sp0.z + 300);
        const didLoad = loadWorld();
        tick(1 / 60, true);
        const ep = party.find((p) => p.name === '루비'), ep2 = party.find((p) => p.name === '서리');
        const posOk = didLoad && Math.hypot(player.pos.x - savedPos.x, player.pos.z - savedPos.z) < 0.6;
        const invOk = player.inv.meat === 37 && player.inv.fish === 21 && player.inv.ember === 18 && player.inv.gold === 15 && player.inv.capsule === 9 && player.inv.wood === 14 && player.inv.stone === 9;
        const craftOk = app.craft.saddle === 2 && app.craft.axe === 1;
        const heldOk = player.heldItem === 'capsule' && explorer.heldKind === 'capsule' && explorer.heldGroup.visible;
        const spawnOk2 = Math.hypot(app.spawn.x - sp0.x, app.spawn.z - sp0.z) < 0.01;
        const compOk = party.length === 2 && !!ep && ep.sp.id === 'flamedragon' && ep.stage === 2 && ep.level === 3 && ep.xp === 12 && Math.abs(ep.full - 44) < 0.3 && ep.name === '루비' && ep.saddled === true && ep.mode === 'stay' && ep.out === true && ep.group.visible === true && Math.abs(ep.hp - keepHp) <= 1 && !!ep2 && ep2.out === false && ep2.group.visible === false;
        chk('world-save-load', didSave && entryOk && rawOk && posOk && invOk && craftOk && heldOk && player.hp === 77 && spawnOk2 && compOk,
          `save=${didSave} entry=${entryOk} raw=${rawOk} load=${didLoad} pos=${posOk} inv=${invOk} craft=${craftOk} held=${heldOk} hp=${player.hp} spawn=${spawnOk2} party=${party.length} comp=${compOk}${ep ? ` (${ep.sp.id} st${ep.stage} lv${ep.level} full${ep.full} hp${ep.hp}/${ep.maxHp} out=${ep.out})` : ''}`);
        if (ep) {
          ep.saddled = true; ep.mode = 'stay'; ep.out = true;
          const mounted = mountEntity(ep);
          const rx = sp0.x + 22, rz = sp0.z + 4;
          ep.pos.set(rx, heightAt(rx, rz), rz);
          tick(1 / 60, true);
          const rideSaved = saveWorld('selftest-riding');
          const rideLoaded = loadWorld();
          tick(1 / 60, true);
          const okRide = mounted && rideSaved && rideLoaded && party.length === 2 && Math.hypot(player.pos.x - rx, player.pos.z - rz) < 12 && !player.riding;
          chk('world-save-load-riding', okRide, `mounted=${mounted} ridePos=${rx.toFixed(1)},${rz.toFixed(1)} loaded=${player.pos.x.toFixed(1)},${player.pos.z.toFixed(1)} party=${party.length}`);
        }
      }
      {
        const pts = []; const zones = new Set();
        let allOk = true, campOk = true, badInfo = '';
        for (let i = 0; i < 10; i++) {
          const sp = debug.newWorld();
          tick(1 / 60, true);
          const ok = spawnSpotOk(app.spawn.x, app.spawn.z, null) && Math.hypot(app.spawn.x - sp.x, app.spawn.z - sp.z) < 0.01;
          if (!ok) { allOk = false; badInfo = `x=${app.spawn.x.toFixed(1)} z=${app.spawn.z.toFixed(1)} h=${heightAt(app.spawn.x, app.spawn.z).toFixed(1)}`; }
          pts.push({ x: app.spawn.x, z: app.spawn.z, zone: app.spawn.zone });
          zones.add(app.spawn.zone);
          const campNearOk = !!(world.camp && world.camp.children[0] && Math.hypot(world.camp.children[0].position.x - app.spawn.x, world.camp.children[0].position.z - app.spawn.z) < 20);
          const nodeNear = nodes.some((n) => n.starter && n.alive && Math.hypot(n.x - app.spawn.x, n.z - app.spawn.z) < 40);
          const pickNear = pickups.some((p) => p.starter && Math.hypot(p.x - app.spawn.x, p.z - app.spawn.z) < 30);
          if (!(campNearOk && nodeNear && pickNear)) campOk = false;
        }
        let distinct = 0, consecGap = 1e9;
        for (let i = 0; i < pts.length; i++) {
          if (!pts.slice(0, i).some((q) => Math.hypot(q.x - pts[i].x, q.z - pts[i].z) < 40)) distinct++;
          if (i > 0) consecGap = Math.min(consecGap, Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
        }
        chk('random-spawn-diversity', allOk && campOk && distinct >= 7 && zones.size >= 2 && consecGap >= 100,
          `distinct=${distinct}/10 zones=${[...zones].join(',')} consecGap=${consecGap.toFixed(0)}m safe=${allOk} camp=${campOk} pts=${pts.slice(0, 4).map((q) => `${q.zone}(${q.x.toFixed(0)},${q.z.toFixed(0)})`).join(' ')} ${badInfo}`);
      }

      debug.teleport(0, 26, Math.PI);
      tick(0.016, false);
      const r = renderer.info.render;
      chk('render-final', r.calls > 30 && r.triangles > 20000, `calls=${r.calls} tris=${r.triangles}`);
      const st = window.__dragon.state();
      chk('state-finite', isFinite(st.player.x) && isFinite(st.player.y) && isFinite(st.player.z) && isFinite(st.player.hp), JSON.stringify(st.player));
      player.yaw = origYaw;
      const passed = checks.filter((c) => c.ok).length;
      return { ok: passed === checks.length, passed, total: checks.length, species: SPECIES_LIST.length, checks };
    } catch (err) {
      checks.push({ name: 'exception', ok: false, info: (err && err.stack) || String(err) });
      return { ok: false, passed: checks.filter((c) => c.ok).length, total: checks.length, checks };
    } finally {
      app.debugInput = null;
      debug.input.up = false; debug.input.down = false;
      app.manual = prevManual;
      try {
        if (prevSaveRaw === null) localStorage.removeItem(SAVE_KEY); else localStorage.setItem(SAVE_KEY, prevSaveRaw);
        if (prevDexRaw === null) localStorage.removeItem(DEX_KEY); else localStorage.setItem(DEX_KEY, prevDexRaw);
        dex.seen = dexSnap.seen; dex.caught = dexSnap.caught;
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

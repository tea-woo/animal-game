// DRAGON TAMER — 드래곤 24종 데이터 · 속성 · 속성 상성 · 성격 3단계 · 먹이
export const TEMPERS = {
  gentle: { id: 'gentle', name: '순함', icon: '💚', color: '#7ee091', desc: '위협하거나 공격하면 도망친다' },
  neutral: { id: 'neutral', name: '중립', icon: '🟡', color: '#f5c85a', desc: '먼저 때리면 반격한다' },
  aggressive: { id: 'aggressive', name: '사나움', icon: '🔴', color: '#ff7466', desc: '가까이 가면 먼저 덤빈다' },
};

// 속성 — 브레스 색감·눈 발광·상성에 쓰인다
export const ELEMENTS = {
  fire: { id: 'fire', name: '화염', icon: '🔥', color: '#ff8a3a', hex: 0xff7a2a, rgb: [255, 138, 58] },
  ice: { id: 'ice', name: '빙결', icon: '❄️', color: '#9fe6ff', hex: 0x9fe6ff, rgb: [159, 230, 255] },
  storm: { id: 'storm', name: '번개', icon: '⚡', color: '#ffe65a', hex: 0xffe65a, rgb: [255, 230, 90] },
  nature: { id: 'nature', name: '자연', icon: '🌿', color: '#7ee06a', hex: 0x7ee06a, rgb: [126, 224, 106] },
  water: { id: 'water', name: '물', icon: '🌊', color: '#4fb8ff', hex: 0x4fb8ff, rgb: [79, 184, 255] },
  dark: { id: 'dark', name: '어둠', icon: '🌙', color: '#b07aff', hex: 0xb07aff, rgb: [176, 122, 255] },
  cosmic: { id: 'cosmic', name: '우주', icon: '✨', color: '#ff8ae0', hex: 0xff8ae0, rgb: [255, 138, 224] },
  gold: { id: 'gold', name: '황금', icon: '🌟', color: '#ffd76a', hex: 0xffd85a, rgb: [255, 216, 90] },
};

// 속성 상성표 (공격 속성 → 방어 속성 배율). 표에 없으면 1.0
export const TYPE_CHART = {
  fire: { ice: 1.6, nature: 1.5, water: 0.6, fire: 0.7 },
  ice: { nature: 1.5, storm: 1.3, fire: 0.6, ice: 0.7 },
  storm: { water: 1.6, ice: 1.3, nature: 0.6, storm: 0.7 },
  nature: { water: 1.5, storm: 1.5, fire: 0.6, nature: 0.7 },
  water: { fire: 1.6, nature: 0.6, storm: 0.6, water: 0.7 },
  dark: { cosmic: 1.6, gold: 0.6, dark: 0.7 },
  cosmic: { gold: 1.6, dark: 0.6, cosmic: 0.7 },
  gold: { dark: 1.6, cosmic: 0.6, gold: 0.7 },
};
export function typeMultiplier(atkEl, defEl) {
  if (!atkEl || !defEl) return 1;
  const row = TYPE_CHART[atkEl];
  if (!row) return 1;
  return row[defEl] ?? 1.0;
}
export function typeNote(mult) {
  if (mult >= 1.5) return '효과가 굉장했다!';
  if (mult <= 0.7) return '효과가 별로인 듯하다…';
  return '';
}

// 이동 방식(o)
export const SPECIES = {
  /* ── 🔥 화염계 ─────────────────────────────── */
  emberling: {
    id: 'emberling', name: '불꽃 새끼룡', en: 'Emberling', emoji: '🐲', el: 'fire', diet: 'ember', temper: 'gentle',
    hp: 95, walk: 2.9, run: 6.8, mountedSpeed: 12, flySpeed: 16, radius: 0.95, height: 2.3,
    aggro: 0, dmg: 12, attackRange: 3.2, attackCd: 1.5, tameMul: 1.25, biome: 'plains',
    color: '#ff8a3a',
    desc: '온몸이 깜빡이는 불꽃으로 덮인 아기 용. 겁이 많고 호기심도 많다.',
  },
  flamedragon: {
    id: 'flamedragon', name: '파이어 드래곤', en: 'Flame Dragon', emoji: '🐉', el: 'fire', diet: 'ember', temper: 'gentle',
    hp: 210, walk: 2.5, run: 6.0, mountedSpeed: 11, flySpeed: 17, radius: 1.5, height: 3.6,
    aggro: 0, dmg: 20, attackRange: 4.2, attackCd: 1.7, tameMul: 0.85, biome: 'plains',
    color: '#ff7a2a',
    desc: '불타는 뿔과 주홍빛 날개를 지닌 화염계의 대표 드래곤. 하늘을 나는 불꽃 브레스를 쏜다.',
  },
  magmawyvern: {
    id: 'magmawyvern', name: '마그마 와이번', en: 'Magma Wyvern', emoji: '🐉', el: 'fire', diet: 'ember', temper: 'aggressive',
    hp: 265, walk: 2.6, run: 6.4, mountedSpeed: 11.5, flySpeed: 17.5, radius: 1.7, height: 4.0,
    aggro: 16, dmg: 24, attackRange: 4.6, attackCd: 1.8, tameMul: 0.6, biome: 'volcano',
    color: '#d9542a',
    desc: '화산 협곡을 배회하는 두 다리와 거대한 날개를 가진 와이번. 용암처럼 뜨거운 브레스를 뿜는다.',
  },
  infernodrake: {
    id: 'infernodrake', name: '인페르노 드레이크', en: 'Inferno Drake', emoji: '🐉', el: 'fire', diet: 'ember', temper: 'aggressive',
    hp: 380, walk: 2.3, run: 5.8, mountedSpeed: 10.5, flySpeed: 16.5, radius: 2.1, height: 5.0,
    aggro: 19, dmg: 30, attackRange: 5.4, attackCd: 2.0, tameMul: 0.42, biome: 'volcano',
    color: '#c23a22',
    desc: '화염계 최상위 포식자. 뿔과 날개, 꼬리 끝까지 불꽃이 타오른다.',
  },

  /* ── ❄️ 빙결계 ─────────────────────────────── */
  frostwhelp: {
    id: 'frostwhelp', name: '서리 새끼룡', en: 'Frost Whelp', emoji: '🐲', el: 'ice', diet: 'fish', temper: 'gentle',
    hp: 90, walk: 2.9, run: 6.6, mountedSpeed: 12, flySpeed: 16, radius: 0.9, height: 2.2,
    aggro: 0, dmg: 11, attackRange: 3.2, attackCd: 1.5, tameMul: 1.25, biome: 'snow',
    color: '#bfe9ff',
    desc: '서리가 내려앉은 솜털 날개를 가진 아기 용. 눈밭을 좋아한다.',
  },
  frostdragon: {
    id: 'frostdragon', name: '프로스트 드래곤', en: 'Frost Dragon', emoji: '🐉', el: 'ice', diet: 'fish', temper: 'gentle',
    hp: 220, walk: 2.5, run: 6.0, mountedSpeed: 11, flySpeed: 17, radius: 1.5, height: 3.6,
    aggro: 0, dmg: 21, attackRange: 4.2, attackCd: 1.7, tameMul: 0.85, biome: 'snow',
    color: '#8fd8ff',
    desc: '투명한 얼음 뿔과 서리 날개를 지닌 빙결계 드래곤. 냉기를 뿜어 적을 얼린다.',
  },
  glacierwyvern: {
    id: 'glacierwyvern', name: '글래시어 와이번', en: 'Glacier Wyvern', emoji: '🐉', el: 'ice', diet: 'fish', temper: 'neutral',
    hp: 280, walk: 2.4, run: 6.2, mountedSpeed: 11.5, flySpeed: 17.5, radius: 1.8, height: 4.2,
    aggro: 0, dmg: 25, attackRange: 4.8, attackCd: 1.8, tameMul: 0.62, biome: 'snow',
    color: '#7cc8f0',
    desc: '빙하처럼 날카로운 날개를 가진 와이번. 건드리면 얼음 브레스로 맞선다.',
  },
  blizzarddrake: {
    id: 'blizzarddrake', name: '눈보라 드레이크', en: 'Blizzard Drake', emoji: '🐉', el: 'ice', diet: 'fish', temper: 'aggressive',
    hp: 360, walk: 2.2, run: 5.6, mountedSpeed: 10.5, flySpeed: 16.5, radius: 2.0, height: 4.9,
    aggro: 18, dmg: 29, attackRange: 5.2, attackCd: 2.0, tameMul: 0.45, biome: 'snow',
    color: '#a8dcf5',
    desc: '눈보라를 몰고 다니는 거대한 설룡. 숨을 들이쉬면 폭설이 쏟아진다.',
  },

  /* ── ⚡ 번개·폭풍계 ─────────────────────────── */
  squallwhelp: {
    id: 'squallwhelp', name: '돌풍 새끼룡', en: 'Squall Whelp', emoji: '🐲', el: 'storm', diet: 'meat', temper: 'gentle',
    hp: 95, walk: 3.0, run: 7.0, mountedSpeed: 12.5, flySpeed: 17, radius: 0.9, height: 2.2,
    aggro: 0, dmg: 13, attackRange: 3.2, attackCd: 1.4, tameMul: 1.2, biome: 'plains',
    color: '#ffe65a',
    desc: '뾰족뾰족한 정전기 털이 서 있는 장난꾸러기 아기 용.',
  },
  stormdragon: {
    id: 'stormdragon', name: '스톰 드래곤', en: 'Storm Dragon', emoji: '🐉', el: 'storm', diet: 'meat', temper: 'neutral',
    hp: 255, walk: 2.6, run: 6.4, mountedSpeed: 11.5, flySpeed: 18, radius: 1.7, height: 4.0,
    aggro: 0, dmg: 23, attackRange: 4.6, attackCd: 1.7, tameMul: 0.7, biome: 'plains',
    color: '#f2d64a',
    desc: '하늘을 가르는 번개 날개를 가진 폭풍계 드래곤. 번개 브레스를 쏜다.',
  },
  lightningwyvern: {
    id: 'lightningwyvern', name: '라이트닝 와이번', en: 'Lightning Wyvern', emoji: '🐉', el: 'storm', diet: 'meat', temper: 'aggressive',
    hp: 290, walk: 2.7, run: 6.8, mountedSpeed: 12, flySpeed: 18.5, radius: 1.8, height: 4.2,
    aggro: 17, dmg: 26, attackRange: 4.8, attackCd: 1.8, tameMul: 0.58, biome: 'sky',
    color: '#e8c93a',
    desc: '구름 사이를 내리꽂는 하늘의 사냥꾼. 번개처럼 빠르다.',
  },
  thunderdrake: {
    id: 'thunderdrake', name: '썬더 드레이크', en: 'Thunder Drake', emoji: '🐉', el: 'storm', diet: 'meat', temper: 'aggressive',
    hp: 400, walk: 2.4, run: 6.0, mountedSpeed: 11, flySpeed: 17.5, radius: 2.2, height: 5.2,
    aggro: 20, dmg: 32, attackRange: 5.4, attackCd: 2.0, tameMul: 0.4, biome: 'sky',
    color: '#ffd23a',
    desc: '천둥소리를 몰고 다니는 폭풍계 최강자. 날갯짓마다 벼락이 튄다.',
  },

  /* ── 🌿 자연·숲계 ───────────────────────────── */
  blossomdrake: {
    id: 'blossomdrake', name: '블로섬 드레이크', en: 'Blossom Drake', emoji: '🐲', el: 'nature', diet: 'gold', temper: 'gentle',
    hp: 105, walk: 2.8, run: 6.6, mountedSpeed: 12, flySpeed: 16, radius: 0.95, height: 2.3,
    aggro: 0, dmg: 12, attackRange: 3.2, attackCd: 1.5, tameMul: 1.2, biome: 'plains',
    color: '#ffb4d8',
    desc: '꽃잎 날개를 가진 새끼 용. 지나가는 곳마다 꽃가루가 흩날린다.',
  },
  mossdrake: {
    id: 'mossdrake', name: '모스 드레이크', en: 'Moss Drake', emoji: '🐉', el: 'nature', diet: 'gold', temper: 'gentle',
    hp: 200, walk: 2.4, run: 5.6, mountedSpeed: 10.5, flySpeed: 15.5, radius: 1.4, height: 3.4,
    aggro: 0, dmg: 18, attackRange: 4.0, attackCd: 1.7, tameMul: 0.88, biome: 'jungle',
    color: '#6fae52',
    desc: '등에 이끼와 작은 꽃이 자라는 온순한 숲의 드래곤.',
  },
  forestwyvern: {
    id: 'forestwyvern', name: '포레스트 와이번', en: 'Forest Wyvern', emoji: '🐉', el: 'nature', diet: 'gold', temper: 'neutral',
    hp: 265, walk: 2.6, run: 6.2, mountedSpeed: 11, flySpeed: 17, radius: 1.7, height: 4.0,
    aggro: 0, dmg: 24, attackRange: 4.6, attackCd: 1.8, tameMul: 0.65, biome: 'jungle',
    color: '#4f9a4a',
    desc: '나뭇잎 같은 날개로 숲을 소리 없이 활공하는 와이번.',
  },
  emerald: {
    id: 'emerald', name: '에메랄드 드래곤', en: 'Emerald Dragon', emoji: '🐉', el: 'nature', diet: 'gold', temper: 'gentle',
    hp: 240, walk: 2.5, run: 6.0, mountedSpeed: 11, flySpeed: 17, radius: 1.6, height: 3.8,
    aggro: 0, dmg: 23, attackRange: 4.4, attackCd: 1.7, tameMul: 0.78, biome: 'plains',
    color: '#3fc06a',
    desc: '에메랄드빛 비늘과 결정 뿔을 지닌 자연계의 수호자. 생명의 숨결을 뿜는다.',
  },

  /* ── 🌊 바다·물계 ───────────────────────────── */
  tidedragon: {
    id: 'tidedragon', name: '타이드 드래곤', en: 'Tide Dragon', emoji: '🐉', el: 'water', diet: 'fish', temper: 'gentle',
    hp: 245, walk: 2.5, run: 6.0, mountedSpeed: 11, flySpeed: 17, radius: 1.7, height: 3.9,
    aggro: 0, dmg: 22, attackRange: 4.4, attackCd: 1.7, tameMul: 0.8, biome: 'beach',
    color: '#3fa8e8',
    desc: '파도처럼 출렁이는 지느러미 날개를 가진 물의 드래곤. 거센 물줄기 브레스를 쏜다.',
  },
  aquawyvern: {
    id: 'aquawyvern', name: '아쿠아 와이번', en: 'Aqua Wyvern', emoji: '🐉', el: 'water', diet: 'fish', temper: 'neutral',
    hp: 260, walk: 2.5, run: 6.2, mountedSpeed: 11.5, flySpeed: 17.5, radius: 1.65, height: 3.9,
    aggro: 0, dmg: 24, attackRange: 4.6, attackCd: 1.8, tameMul: 0.66, biome: 'beach',
    color: '#2f8fd8',
    desc: '바닷바람을 타고 해안을 누비는 와이번. 물보라 브레스로 적을 밀쳐낸다.',
  },
  abyssdrake: {
    id: 'abyssdrake', name: '심해 드레이크', en: 'Abyss Drake', emoji: '🐉', el: 'water', diet: 'fish', temper: 'aggressive',
    hp: 340, walk: 2.3, run: 5.8, mountedSpeed: 11, flySpeed: 16.5, radius: 2.0, height: 4.8,
    aggro: 18, dmg: 29, attackRange: 5.2, attackCd: 1.9, tameMul: 0.46, biome: 'beach',
    color: '#1f5f9e',
    desc: '깊은 바다의 압력 속에서 살아남은 거대한 물의 포식자.',
  },

  /* ── 🌙 어둠·우주·황금계 ─────────────────────── */
  shadowdragon: {
    id: 'shadowdragon', name: '섀도우 드래곤', en: 'Shadow Dragon', emoji: '🐉', el: 'dark', diet: 'meat', temper: 'aggressive',
    hp: 380, walk: 2.5, run: 6.4, mountedSpeed: 11.5, flySpeed: 18, radius: 2.1, height: 5.0,
    aggro: 20, dmg: 31, attackRange: 5.2, attackCd: 1.9, tameMul: 0.42, biome: 'volcano',
    color: '#6a3fa8',
    desc: '그림자 속을 미끄러지듯 나는 어둠의 드래곤. 보랏빛 어둠 브레스를 뿜는다.',
  },
  moondragon: {
    id: 'moondragon', name: '문 드래곤', en: 'Moon Dragon', emoji: '🐉', el: 'dark', diet: 'fish', temper: 'gentle',
    hp: 225, walk: 2.5, run: 6.0, mountedSpeed: 11, flySpeed: 17, radius: 1.5, height: 3.6,
    aggro: 0, dmg: 21, attackRange: 4.2, attackCd: 1.7, tameMul: 0.8, biome: 'desert',
    color: '#8f7ae0',
    desc: '초승달 뿔을 가진 밤의 드래곤. 달빛처럼 은은한 어둠 브레스를 쏜다.',
  },
  cosmicdragon: {
    id: 'cosmicdragon', name: '코스믹 드래곤', en: 'Cosmic Dragon', emoji: '🐉', el: 'cosmic', diet: 'gold', temper: 'neutral',
    hp: 330, walk: 2.5, run: 6.4, mountedSpeed: 11.5, flySpeed: 18.5, radius: 1.9, height: 4.6,
    aggro: 0, dmg: 28, attackRange: 4.8, attackCd: 1.9, tameMul: 0.5, biome: 'sky',
    color: '#ff7ad8',
    desc: '별가루 날개로 밤하늘을 나는 우주계 드래곤. 별똥별 브레스를 쏜다.',
  },
  goldendragon: {
    id: 'goldendragon', name: '골든 드래곤', en: 'Golden Dragon', emoji: '🐉', el: 'gold', diet: 'gold', temper: 'gentle',
    hp: 340, walk: 2.4, run: 6.0, mountedSpeed: 11, flySpeed: 17, radius: 1.95, height: 4.7,
    aggro: 0, dmg: 28, attackRange: 4.6, attackCd: 1.9, tameMul: 0.45, biome: 'plains',
    color: '#ffd24a',
    desc: '황금빛 비늘이 반짝이는 전설의 드래곤. 만나기만 해도 행운이 온다고 한다.',
  },
  solardragon: {
    id: 'solardragon', name: '솔라 드래곤', en: 'Solar Dragon', emoji: '🐉', el: 'gold', diet: 'ember', temper: 'neutral',
    hp: 360, walk: 2.4, run: 6.0, mountedSpeed: 11, flySpeed: 17.5, radius: 2.05, height: 4.9,
    aggro: 0, dmg: 30, attackRange: 5.0, attackCd: 1.9, tameMul: 0.48, biome: 'desert',
    color: '#ffb83a',
    desc: '태양의 불꽃 갈기를 가진 황금계 드래곤. 작열하는 빛 브레스를 쏜다.',
  },
};

export const SPECIES_LIST = Object.values(SPECIES);

export const FOODS = {
  meat: { id: 'meat', name: '고기', icon: '🍖', color: '#c2554a', label: '🍖 고기' },
  fish: { id: 'fish', name: '물고기', icon: '🐟', color: '#4aa6d8', label: '🐟 물고기' },
  ember: { id: 'ember', name: '불꽃열매', icon: '🔥', color: '#ff8a3a', label: '🔥 불꽃열매' },
  gold: { id: 'gold', name: '황금사과', icon: '🍎', color: '#ffd24a', label: '🍎 황금사과' },
};
export const DIET_ORDER = ['meat', 'fish', 'ember', 'gold'];

// 진화 단계별 배율 (Lv.3 → 2단계, Lv.5 → 3단계)
export const EVOLVE_LEVELS = [3, 5];
export const STAGE_MUL = {
  1: { hp: 1.0, dmg: 1.0, scale: 1.0, label: '' },
  2: { hp: 1.25, dmg: 1.2, scale: 1.16, label: '진화' },
  3: { hp: 1.55, dmg: 1.45, scale: 1.32, label: '초진화' },
};

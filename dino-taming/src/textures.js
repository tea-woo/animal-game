// DINO TAMER — 절차적 캔버스 텍스처 (픽셀 비늘·종별 무늬, 지면, 빛망울, 하늘, 구름, 하트)
import THREE from './three.js?v=20261227a';

function cv(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function tex(canvas, repeat = 1) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* ══════════════════════════════════════════════════════
   20261227a: 픽셀/복셀풍 텍스처 시스템
   - NearestFilter + 밉맵 끔 → iPhone에서도 각진 픽셀 비늘이 또렷하게 살아남는다
   - 모든 무늬는 결정론적 해시로 픽셀 단위 계산 → 종이 같으면 항상 같은 무늬, 1회 생성 후 캐시
   ══════════════════════════════════════════════════════ */
function pxTex(canvas, repeat = 1, clampEdge = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.anisotropy = 1;
  return t;
}

function pxRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// 픽셀 해시 (0..1) — 무늬의 점·비늘 방향을 결정론적으로
function hash2(x, y, s) {
  let n = Math.imul((x | 0) + 37 * s, 374761393) ^ Math.imul((y | 0) + 11 * s, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const sstep = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const cmix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const cscale = (a, k) => [Math.min(255, a[0] * k), Math.min(255, a[1] * k), Math.min(255, a[2] * k)];
const cluma = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
const gray = (v) => [v, v, v];

function paintPixels(W, H, fn) {
  const c = cv(W, H);
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const col = fn(x, y);
      const i = (y * W + x) * 4;
      d[i] = Math.max(0, Math.min(255, col[0] | 0));
      d[i + 1] = Math.max(0, Math.min(255, col[1] | 0));
      d[i + 2] = Math.max(0, Math.min(255, col[2] | 0));
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/* ── 회색 픽셀 비늘 텍스처 (color 로 곱해 쓰는 용도: 다리·발톱·골판·날개막·프릴) ── */
const SKINS = {};
function pixelTint(kind) {
  const W = 48, H = 48;
  const s = hashStr(kind) % 97;
  const canvas = paintPixels(W, H, (x, y) => {
    let v = 226; // 기본 밝기 (0..255)
    const h = hash2(x, y, s + 3);
    if (kind === 'stripes') {
      // 물결 세로줄무늬 + 비늘 점
      const wob = Math.sin(y * 0.42 + s) * 2.4 + Math.sin(y * 0.16 + 1.1) * 1.6;
      const ph = ((x + wob) % 12 + 12) % 12;
      if (ph < 3.2) v = 150;
      else if (ph < 4.2) v = 186;
      if ((x + y) % 4 === 0 && h > 0.55) v *= 0.93;
      if (h > 0.92) v = Math.min(255, v + 34);
    } else if (kind === 'mottle') {
      // 얼룩·반점 (4픽셀 블록 노이즈)
      const n = hash2(x >> 2, y >> 2, s + 5);
      if (n > 0.62) v = 168 + h * 14;
      else if (n < 0.28) v = 240;
      if (h > 0.9) v = Math.min(255, v + 32);
      if (h < 0.07) v *= 0.86;
    } else if (kind === 'rough') {
      // 악어 껍질 같은 각진 비늘판 (5픽셀 셀)
      const row = Math.floor(y / 5), off = (row % 2) * 2.5;
      const fx = (x + off) % 5, fy = y % 5;
      if (fx < 1 || fy < 1) v = 158;
      else {
        const cs = hash2(Math.floor((x + off) / 5), row, s + 7);
        v = cs > 0.64 ? 196 : 232;
        if (fx === 2 && fy === 2) v = Math.min(255, v + 22);
      }
      if (h > 0.93) v = Math.min(255, v + 30);
    } else if (kind === 'armor') {
      // 뼈판/갑옷 — 굵은 다각형 판 + 이음매
      const row = Math.floor(y / 10), off = (row % 2) * 5;
      const gx = (x + off) % 10, gy = y % 10;
      if (gx < 1 || gy < 1) v = 140;
      else {
        v = 214 + (hash2(row, Math.floor((x + off) / 10), s + 9) - 0.5) * 40;
        if (gx === 5 && gy === 5) v = 250;
        if (gx === 1 && gy === 1) v = 240;
        if (gx === 8 || gy === 8) v *= 0.88;
      }
      if (h > 0.94) v *= 0.84;
    } else if (kind === 'wing') {
      // 날개 막 / 돛 막 — 맥주름 + 얼룩
      const n = hash2(x >> 2, y >> 2, s + 11);
      v = 222 + (n - 0.5) * 26;
      const vn = Math.abs(Math.sin((x * 0.22 + y * 0.34 + s) * 1.0)) < 0.16;
      if (vn) v *= 0.82;
      if ((y % 9) === 0) v *= 0.9;
      if (h > 0.93) v = Math.min(255, v + 26);
    } else if (kind === 'frill') {
      // 프릴 — 동심 고리 + 방사 줄무늬 + 반점 (중앙 기준)
      const dx = x - 24, dy = y - 24;
      const r = Math.sqrt(dx * dx + dy * dy);
      const a = Math.atan2(dy, dx);
      const ring = Math.floor(r / 5) % 2;
      v = ring ? 214 : 238;
      const spoke = Math.abs(Math.sin(a * 6 + 0.4)) < 0.2;
      if (spoke && r > 6) v = 168;
      if (r > 5 && r < 9) v = 150;
      if (Math.abs(r - 15) < 1.2) v = 250;
      if (h > 0.93) v *= 0.86;
    } else {
      // 'scales' 기본 — 각진 비늘 + 반점
      const row = Math.floor(y / 4), off = (row % 2) * 2;
      const fx = (x + off) % 4, fy = y % 4;
      if (fy === 0) v = 182;
      else if (fx === 0) v = 200;
      else v = (row + Math.floor((x + off) / 4)) % 2 ? 232 : 222;
      if (h > 0.91) v = Math.min(255, v + 30);
      if (h < 0.07) v *= 0.86;
    }
    return gray(Math.max(0, Math.min(255, v)));
  });
  return pxTex(canvas, 2);
}
const SKIN_KINDS = new Set(['scales', 'stripes', 'mottle', 'rough', 'armor', 'wing', 'frill']);
export function skinTexture(kind = 'scales') {
  const k = SKIN_KINDS.has(kind) ? kind : 'scales';
  if (SKINS[k]) return SKINS[k];
  SKINS[k] = pixelTint(k);
  return SKINS[k];
}

/* ══════════════════════════════════════════════════════
   종별 풀컬러 픽셀 텍스처
   - UV: u = 몸 길이 방향(반복), v = 몸통 둘레 (0 = 등 정중선 → 0.5 = 배 → 1 = 등 정중선)
   - 캔버스는 위/아래 가장자리가 등, 가운데가 배 — 배에서 멀어질수록(d→1) 어두운 등색
   ══════════════════════════════════════════════════════ */
// 영웅 종·하이브리드 수동 팔레트/무늬 (나머지 종은 빌더의 링 색상에서 자동 추출)
export const SKIN_STYLE = {
  raptor: { pattern: 'stripes', top: [176, 94, 42], dark: [98, 44, 20], belly: [234, 214, 172], accent: [244, 222, 160] },
  rex: { pattern: 'tiger', top: [128, 82, 50], dark: [50, 32, 22], belly: [228, 206, 166], accent: [206, 164, 110] },
  spino: { pattern: 'spino', top: [52, 58, 44], dark: [26, 30, 24], belly: [154, 152, 136], accent: [214, 208, 180] },
  indominus: { pattern: 'carbon', top: [226, 224, 214], dark: [84, 88, 92], belly: [244, 242, 234], accent: [252, 252, 248] },
  indoraptor: { pattern: 'obsidian', top: [24, 22, 22], dark: [12, 11, 11], belly: [78, 68, 54], accent: [244, 182, 46] },
  scorpios: { pattern: 'venom', top: [74, 54, 38], dark: [28, 20, 16], belly: [178, 150, 114], accent: [212, 132, 52] },
  utahraptor: { pattern: 'snow', top: [214, 220, 226], dark: [112, 130, 152], belly: [248, 248, 244], accent: [190, 204, 220] },
  pyroraptor: { pattern: 'ember', top: [198, 54, 28], dark: [72, 18, 12], belly: [244, 196, 130], accent: [252, 186, 64] },
  dimetrodon: { pattern: 'sailback', top: [128, 98, 62], dark: [72, 50, 28], belly: [228, 212, 174], accent: [206, 170, 104] },
  megalodon: { pattern: 'shark', top: [98, 126, 150], dark: [56, 78, 100], belly: [238, 240, 240], accent: [214, 224, 232] },
  mosa: { pattern: 'aqua', top: [54, 88, 122], dark: [28, 52, 82], belly: [204, 218, 214], accent: [150, 186, 200] },
  plesio: { pattern: 'aqua', top: [84, 160, 156], dark: [42, 100, 104], belly: [216, 228, 216], accent: [180, 222, 214] },
  archelon: { pattern: 'aqua', top: [96, 114, 86], dark: [56, 72, 54], belly: [216, 202, 160], accent: [188, 190, 140] },
  baryonyx: { pattern: 'spino', top: [92, 118, 104], dark: [44, 64, 60], belly: [226, 222, 196], accent: [206, 214, 186] },
  brachio: { pattern: 'mottle', top: [122, 138, 112], dark: [76, 92, 72], belly: [210, 212, 188], accent: [192, 198, 168] },
  trike: { pattern: 'rough', top: [142, 158, 74], dark: [84, 98, 44], belly: [226, 210, 162], accent: [236, 224, 170] },
  stego: { pattern: 'rough', top: [96, 138, 64], dark: [50, 80, 38], belly: [222, 210, 162], accent: [232, 222, 172] },
};

const DINO_TEX = {};
export function dinoSkinTexture(spec) {
  if (DINO_TEX[spec.id]) return DINO_TEX[spec.id];
  const W = 64, H = 64;
  const seed = hashStr(spec.id || 'dino');
  const top = spec.top, dark = spec.dark, belly = spec.belly;
  const accent = spec.accent || cmix(belly, [255, 255, 255], 0.45);
  const finish = cmix(belly, [255, 255, 255], 0.5);
  const pattern = spec.pattern || 'scales';
  const body = paintPixels(W, H, (x, y) => {
    // raw: 0 = 배 중앙, 1 = 등 정중선. 배 밴드를 넓히기 위해 0.1~0.94 구간을 다시 0~1로 매핑
    const raw = Math.abs((y + 0.5) - H / 2) / (H / 2);
    const d = Math.max(0, Math.min(1, (raw - 0.1) / 0.84)); // 0 = 배, 1 = 등
    const tTop = sstep(0.2, 0.58, d);
    let col = cmix(belly, top, tTop);
    if (d > 0.82) col = cmix(col, dark, sstep(0.82, 1.0, d) * 0.85);
    const h = hash2(x, y, seed % 89 + 1);
    if (pattern === 'stripes') {
      const wob = Math.sin(y * 0.34 + seed) * 2.2 + Math.sin(y * 0.13 + 1.3) * 1.5;
      const ph = ((x + wob) % 16 + 16) % 16;
      if (ph < 4.4 && d > 0.26) col = cmix(col, dark, 0.8 * sstep(0.26, 0.46, d));
      else if (ph >= 4.4 && ph < 5.8 && d > 0.3) col = cmix(col, accent, 0.35 * sstep(0.3, 0.5, d));
      if (d > 0.3 && d < 0.86 && hash2(x >> 1, y >> 1, 33) > 0.9) col = cmix(col, finish, 0.5);
    } else if (pattern === 'tiger') {
      const wob = Math.sin(y * 0.28 + seed) * 3 + Math.sin(y * 0.11 + 0.7) * 2;
      const ph = ((x + wob) % 20 + 20) % 20;
      if (ph < 6.2 && d > 0.24) col = cmix(col, dark, 0.86 * sstep(0.24, 0.44, d));
      else if (ph >= 6.2 && ph < 8 && d > 0.3) col = cmix(col, accent, 0.5 * sstep(0.3, 0.5, d));
      if (d > 0.3 && d < 0.82 && hash2(x >> 1, y >> 1, 31) > 0.9) col = cmix(col, finish, 0.45);
    } else if (pattern === 'mottle') {
      if (hash2(x >> 2, y >> 2, 7) > 0.64 && d > 0.24) col = cmix(col, dark, 0.66 * sstep(0.24, 0.46, d));
      if (hash2(x >> 1, y >> 1, 11) > 0.93) col = cmix(col, finish, 0.5);
    } else if (pattern === 'rough') {
      const row = Math.floor(y / 6), off = (row % 2) * 3;
      const fx = (x + off) % 6, fy = y % 6;
      if (fx < 1 || fy < 1) col = cmix(col, dark, 0.62);
      else if (hash2(Math.floor((x + off) / 6), row, 5) > 0.66) col = cmix(col, dark, 0.38);
      if (hash2(x >> 1, y >> 1, 13) > 0.92) col = cmix(col, finish, 0.5);
    } else if (pattern === 'armor') {
      const row = Math.floor(y / 10), off = (row % 2) * 5;
      const gx = (x + off) % 10, gy = y % 10;
      if (gx < 1 || gy < 1) col = cmix(col, dark, 0.72);
      else {
        col = cmix(col, finish, 0.2);
        if (gx === 5 && gy === 5) col = cmix(col, finish, 0.5);
        if (gx === 8 || gy === 8) col = cmix(col, dark, 0.28);
      }
    } else if (pattern === 'spino') {
      // 참고 사진처럼: 어두운 올리브-숯색 등 + 옆구리·꼬리의 불규칙한 하얀 픽셀 점무늬 무리 + 회백색 배
      const flank = sstep(0.16, 0.34, d) * (1 - sstep(0.74, 0.92, d));
      if (flank > 0.03) {
        const wob = Math.sin(y * 0.33 + seed) * 3.4 + Math.sin(y * 0.12 + 0.7) * 2.2;
        const period = 26;
        const idx = Math.floor((x + wob) / period);
        const ph = ((x + wob) % period + period) % period;
        const width = 5.5 + 2.5 * Math.sin(seed % 13 + idx * 1.7);
        const inBand = ph < width;
        const dens = (inBand ? 0.64 : 0.1) * (0.5 + 0.5 * flank);
        if (hash2(x, y, 17) < dens) col = cmix(col, accent, 0.82 * Math.min(1, 0.4 + flank));
        else if (flank > 0.3 && hash2(x >> 1, y >> 1, 19) > 0.86) col = cmix(col, [98, 102, 90], 0.36);
      }
      if (d > 0.88) col = cmix(col, dark, 0.85);
      if (d < 0.16 && hash2(x >> 1, y, 29) > 0.88) col = cmix(col, finish, 0.4);
      if (h > 0.85) col = cscale(col, 0.9);
    } else if (pattern === 'carbon') {
      const wob = Math.sin(y * 0.3 + seed) * 2.5;
      const ph = ((x + wob) % 17 + 17) % 17;
      if (ph < 5 && d > 0.22) col = cmix(col, dark, (0.55 + 0.35 * hash2(x, y, 37)) * sstep(0.22, 0.42, d));
      if (d > 0.35 && d < 0.86 && hash2(x >> 2, y >> 2, 41) > 0.78) col = cmix(col, dark, 0.5);
      if (d > 0.86) col = cmix(col, dark, 0.55);
      if (h > 0.9) col = cmix(col, [255, 255, 252], 0.55);
    } else if (pattern === 'obsidian') {
      const wob = Math.sin(y * 0.22 + seed) * 2;
      const ph = ((x + wob) % 15 + 15) % 15;
      if (ph < 2.2 && d > 0.28 && d < 0.93) col = cmix(col, accent, 0.88);
      else if (ph >= 2.2 && ph < 5.2 && d > 0.3) col = cmix(col, accent, 0.3 * hash2(x, y, 47));
      if (d > 0.9) col = cmix(col, accent, 0.6);
      if (h > 0.9) col = cmix(col, [62, 58, 54], 0.5);
    } else if (pattern === 'venom') {
      const wob = Math.sin(y * 0.4 + seed) * 3;
      const ph = ((x + wob) % 13 + 13) % 13;
      if (ph < 4 && d > 0.28) col = cmix(col, accent, 0.46 * sstep(0.28, 0.46, d));
      if (ph >= 6.4 && ph < 9.4 && d > 0.4) col = cmix(col, dark, 0.82);
      if (hash2(x, y, 59) > 0.9) col = cmix(col, [236, 190, 120], 0.5);
    } else if (pattern === 'snow') {
      const wob = Math.sin(y * 0.3 + seed) * 2;
      const ph = ((x + wob) % 18 + 18) % 18;
      if (ph < 3.2 && d > 0.26) col = cmix(col, dark, 0.72 * sstep(0.26, 0.44, d));
      if (d > 0.36 && d < 0.86 && hash2(x >> 2, y >> 2, 61) > 0.82) col = cmix(col, dark, 0.34);
      if (d > 0.86) col = cmix(col, accent, 0.5);
    } else if (pattern === 'ember') {
      const wob = Math.sin(y * 0.32 + seed) * 2.5;
      const ph = ((x + wob) % 15 + 15) % 15;
      if (ph < 4 && d > 0.26) col = cmix(col, dark, 0.84 * sstep(0.26, 0.44, d));
      else if (ph >= 6 && ph < 9 && d > 0.34 && d < 0.9) col = cmix(col, accent, 0.55);
      if (hash2(x, y, 67) > 0.92) col = cmix(col, accent, 0.6);
    } else if (pattern === 'shark') {
      if (d > 0.34 && d < 0.8 && hash2(x >> 1, y >> 1, 71) > 0.88) col = cmix(col, finish, 0.35);
      if (d > 0.9) col = cmix(col, dark, 0.8);
    } else if (pattern === 'aqua') {
      if (d > 0.3 && hash2(x >> 2, y >> 2, 73) > 0.62) col = cmix(col, dark, 0.55 * sstep(0.3, 0.46, d));
      if (d > 0.3 && d < 0.86 && hash2(x >> 1, y >> 1, 79) > 0.9) col = cmix(col, finish, 0.45);
    } else if (pattern === 'sailback') {
      const wob = Math.sin(y * 0.3 + seed) * 2.5;
      const ph = ((x + wob) % 17 + 17) % 17;
      if (ph < 5 && d > 0.25) col = cmix(col, dark, 0.82 * sstep(0.25, 0.44, d));
      else if (ph >= 6.5 && ph < 8.5 && d > 0.3) col = cmix(col, accent, 0.5 * sstep(0.3, 0.5, d));
      if (hash2(x, y, 81) > 0.92) col = cmix(col, finish, 0.5);
    } else {
      // 'scales' — 잔 비늘·점
      const row = Math.floor(y / 4), off = (row % 2) * 2;
      const fx = (x + off) % 4, fy = y % 4;
      if (fx < 1 || fy < 1) col = cmix(col, dark, 0.34);
      if (d > 0.34 && d < 0.86 && hash2(x >> 1, y >> 1, 83) > 0.9) col = cmix(col, finish, 0.45);
    }
    // 공통 픽셀 노이즈 (미세한 복셀 질감)
    if (h > 0.93) col = cmix(col, finish, 0.18);
    else if (h < 0.06) col = cscale(col, 0.88);
    return col;
  });
  // 배·아래턱 전용 (밝은 배 기본 + 미세 점·주름)
  const bellyCanvas = paintPixels(32, 32, (x, y) => {
    let col = belly;
    const h = hash2(x, y, seed % 71 + 7);
    if ((y % 6) === 0) col = cmix(col, [255, 255, 255], 0.14);
    if (h > 0.9) col = cmix(col, finish, 0.45);
    else if (h < 0.08) col = cscale(col, 0.9);
    return col;
  });
  const out = { body: pxTex(body, 1), belly: pxTex(bellyCanvas, 1) };
  DINO_TEX[spec.id] = out;
  return out;
}

/* ── 돛(sail) 무늬 텍스처 — 참고 사진의 벌집/육각 세포 패턴 ────────────── */
export const SAIL_STYLE = {
  spino: { base: [102, 66, 46], rim: [32, 36, 28], cells: [[122, 132, 64], [94, 110, 56], [144, 138, 66], [156, 84, 56]], line: [214, 200, 96], line2: [130, 74, 48], nX: 7, nY: 3 },
  dimetrodon: { base: [96, 54, 30], rim: [40, 26, 16], cells: [[160, 82, 44], [124, 62, 34], [190, 114, 50], [98, 52, 30]], line: [238, 178, 88], line2: [92, 44, 28], nX: 7, nY: 3 },
  baryonyx: { base: [54, 78, 70], rim: [22, 34, 32], cells: [[88, 124, 106], [62, 98, 86], [116, 140, 98], [152, 90, 60]], line: [172, 210, 164], line2: [42, 70, 62], nX: 6, nY: 2 },
};
const SAIL_TEX = {};
export function sailTexture(key) {
  if (SAIL_TEX[key]) return SAIL_TEX[key];
  const P = SAIL_STYLE[key] || SAIL_STYLE.spino;
  const W = 128, H = 64;
  const colW = W / P.nX, rowH = (H - 14) / P.nY;
  const canvas = paintPixels(W, H, (x, y) => {
    // 상단 어두운 테두리 (uv.y=1 → 캔버스 위) — 얇은 스캘럽
    const rimY = 4 + Math.round(Math.abs(Math.sin(x * Math.PI / 16)) * 2.4);
    if (y < rimY) return y === rimY - 1 ? cmix(P.rim, P.line, 0.25) : P.rim;
    if (y >= H - 3) return cmix(P.base, P.rim, 0.55);
    for (let r = 0; r < P.nY; r++) {
      const cy = 8 + rowH * (r + 0.5);
      const off = (r % 2) * colW * 0.5;
      const c0 = Math.round((x + 0.5 - off) / colW - 0.5);
      for (let dc = -1; dc <= 1; dc++) {
        const c = c0 + dc;
        const cx = colW * (c + 0.5) + off;
        const dx = Math.abs(x + 0.5 - cx), dy = Math.abs(y + 0.5 - cy);
        const rw = colW * 0.44, rh = rowH * 0.4;
        const q = dy <= rh ? dx / rw : (dx + (dy - rh) * 0.9) / rw;
        if (q <= 1.0) {
          if (q > 0.78) return P.line;
          const ci = (((r * 3 + c) % P.cells.length) + P.cells.length) % P.cells.length;
          let col = P.cells[ci];
          if (dy > rh * 0.15 && dx < rw * 0.34) col = cscale(col, 0.84);
          if (dy < -rh * 0.35) col = cmix(col, P.line, 0.24);
          if (hash2(x, y, 97) > 0.9) col = cscale(col, 0.9);
          return col;
        }
      }
    }
    // 세포 사이 막 — 붉은갈색 바탕 + 점
    if (hash2(x >> 1, y >> 1, 99) > 0.84) return cmix(P.base, P.line2, 0.55);
    return P.base;
  });
  const t = pxTex(canvas, 1, true);
  SAIL_TEX[key] = t;
  return t;
}

export function groundTexture() {
  // 20261225b: 바닥에 그어져 있던 진한 복셀 격자(32px 블록 + 경계선) 제거 —
  // 계단식 블록 지형(flatShading)은 지오메트리가 담당하고, 텍스처는 경계선 없는 은은한 색 얼룩·풀결만 남긴다.
  const W = 512, H = 512;
  const c = cv(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#e9e9e2';
  g.fillRect(0, 0, W, H);
  const TAU2 = Math.PI * 2;
  // 이음매 없이 타일링되도록 가장자리에서 넘치는 얼룩은 반대편에도 그린다 (선·경계 없음)
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * W, y = Math.random() * H;
    const rx = 6 + Math.random() * 26, ry = 4 + Math.random() * 16, rot = Math.random() * 3;
    g.fillStyle = Math.random() < 0.55 ? 'rgba(70,80,50,0.075)' : 'rgba(255,255,240,0.065)';
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      const px = x + ox, py = y + oy;
      if (px + rx < 0 || px - rx > W || py + rx < 0 || py - rx > H) continue;
      g.beginPath();
      g.ellipse(px, py, rx, ry, rot, 0, TAU2);
      g.fill();
    }
  }
  // 풀결 — 짧은 은은한 풀잎 결 (가장자리에서 잘리지 않게 안쪽에만)
  for (let i = 0; i < 900; i++) {
    const x = 8 + Math.random() * (W - 16), y = 14 + Math.random() * (H - 20);
    g.strokeStyle = Math.random() < 0.6 ? 'rgba(40,70,30,0.11)' : 'rgba(120,140,70,0.11)';
    g.lineWidth = 1 + Math.random();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 6, y - 4 - Math.random() * 7); g.stroke();
  }
  return tex(c, 58);
}

export function glowTexture(color = '255,255,255') {
  const c = cv(128, 128);
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, `rgba(${color},1)`);
  gr.addColorStop(0.35, `rgba(${color},0.55)`);
  gr.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function cloudTexture() {
  const c = cv(256, 128);
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 128);
  for (let i = 0; i < 16; i++) {
    const x = 40 + Math.random() * 176, y = 50 + Math.random() * 40, r = 20 + Math.random() * 34;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.4)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function heartTexture() {
  const c = cv(64, 64);
  const g = c.getContext('2d');
  g.clearRect(0, 0, 64, 64);
  g.font = '48px serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(255,80,130,0.9)'; g.shadowBlur = 10;
  g.fillText('💗', 32, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function skyTexture() {
  const W = 1024, H = 512;
  const c = cv(W, H);
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0.00, '#1c4f9c');
  gr.addColorStop(0.18, '#2f78c4');
  gr.addColorStop(0.34, '#63a8de');
  gr.addColorStop(0.455, '#a8d6ee');
  gr.addColorStop(0.50, '#ffe9c4');
  gr.addColorStop(0.525, '#ffd9a2');
  gr.addColorStop(0.58, '#dfc9a6');
  gr.addColorStop(0.75, '#b8a98c');
  gr.addColorStop(1.00, '#6f7a5e');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);

  // 태양 광채
  const sx = W * 0.72, sy = H * 0.435;
  const sg = g.createRadialGradient(sx, sy, 0, sx, sy, 180);
  sg.addColorStop(0, 'rgba(255,250,220,1)');
  sg.addColorStop(0.12, 'rgba(255,238,180,0.85)');
  sg.addColorStop(0.4, 'rgba(255,210,130,0.25)');
  sg.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = sg;
  g.fillRect(sx - 190, sy - 190, 380, 380);

  // 옅은 구름 띠
  for (let i = 0; i < 46; i++) {
    const y = H * (0.2 + Math.random() * 0.24);
    const x = Math.random() * W;
    const w = 40 + Math.random() * 130, h = 3 + Math.random() * 9;
    g.beginPath();
    g.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    g.fillStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.12})`;
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

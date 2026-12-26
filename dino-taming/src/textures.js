// DINO TAMER — 절차적 캔버스 텍스처 (피부 비늘·무늬, 지면, 빛망울, 하늘, 구름, 하트)
import THREE from './three.js?v=20261226c';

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

function speckle(g, W, H, n, dark = true, alpha = 0.08, maxR = 2.2) {
  for (let i = 0; i < n; i++) {
    const x = Math.random() * W, y = Math.random() * H, r = 0.5 + Math.random() * maxR;
    g.fillStyle = dark ? `rgba(0,0,0,${alpha * (0.4 + Math.random())})` : `rgba(255,255,255,${alpha * (0.4 + Math.random())})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
}

function scales(g, W, H, dark = 0.16, light = 0.08) {
  const s = W / 22;
  for (let row = 0, y = 0; y < H + s; row++, y += s * 0.72) {
    for (let x = (row % 2 ? s * 0.5 : 0); x < W + s; x += s) {
      g.beginPath();
      g.arc(x, y, s * 0.55, 0.1 * Math.PI, 0.9 * Math.PI);
      g.strokeStyle = `rgba(0,0,0,${dark})`;
      g.lineWidth = Math.max(1, W / 190);
      g.stroke();
      g.beginPath();
      g.arc(x, y - s * 0.28, s * 0.28, 0.15 * Math.PI, 0.85 * Math.PI);
      g.fillStyle = `rgba(255,255,255,${light})`;
      g.fill();
    }
  }
}

const SKINS = {};

export function skinTexture(kind = 'scales') {
  if (SKINS[kind]) return SKINS[kind];
  const W = 256, H = 256;
  const c = cv(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#efefef';
  g.fillRect(0, 0, W, H);

  if (kind === 'scales') {
    scales(g, W, H, 0.17, 0.09);
    speckle(g, W, H, 260, true, 0.07, 3);
  } else if (kind === 'stripes') {
    // 세로 물결 줄무늬 + 비늘
    for (let i = 0; i < 8; i++) {
      const x0 = (i + 0.3) * (W / 8);
      g.beginPath();
      for (let y = 0; y <= H; y += 8) {
        const x = x0 + Math.sin(y * 0.05 + i * 1.7) * 9 + Math.sin(y * 0.13 + i) * 3;
        if (y === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.strokeStyle = 'rgba(0,0,0,0.30)';
      g.lineWidth = 13;
      g.lineCap = 'round';
      g.stroke();
      g.strokeStyle = 'rgba(0,0,0,0.16)';
      g.lineWidth = 24;
      g.stroke();
    }
    scales(g, W, H, 0.14, 0.07);
    speckle(g, W, H, 220, true, 0.08, 2.4);
  } else if (kind === 'mottle') {
    for (let i = 0; i < 70; i++) {
      g.beginPath();
      g.ellipse(Math.random() * W, Math.random() * H, 6 + Math.random() * 20, 4 + Math.random() * 12, Math.random() * 3, 0, Math.PI * 2);
      g.fillStyle = Math.random() < 0.6 ? 'rgba(0,0,0,0.13)' : 'rgba(255,255,255,0.08)';
      g.fill();
    }
    scales(g, W, H, 0.12, 0.06);
    speckle(g, W, H, 300, true, 0.08, 3);
  } else if (kind === 'rough') {
    for (let y = 0; y < H; y += 11) {
      g.beginPath();
      for (let x = 0; x <= W; x += 8) {
        const yy = y + Math.sin(x * 0.06 + y) * 3;
        if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
      }
      g.strokeStyle = 'rgba(0,0,0,0.10)';
      g.lineWidth = 2; g.stroke();
    }
    for (let i = 0; i < 90; i++) {
      g.beginPath();
      g.ellipse(Math.random() * W, Math.random() * H, 4 + Math.random() * 10, 3 + Math.random() * 8, Math.random() * 3, 0, Math.PI * 2);
      g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.07)';
      g.fill();
    }
    speckle(g, W, H, 240, true, 0.07, 2.6);
  } else if (kind === 'armor') {
    // 뼈판/갑옷 — 굵은 다각형 판
    for (let y = 0; y < H; y += 20) {
      for (let x = 0; x < W; x += 20) {
        g.beginPath();
        const ox = (Math.floor(y / 20) % 2) * 10;
        g.ellipse(x + ox, y, 9, 7, 0, 0, Math.PI * 2);
        g.fillStyle = 'rgba(255,255,255,0.10)'; g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.26)'; g.lineWidth = 2; g.stroke();
      }
    }
    speckle(g, W, H, 200, true, 0.09, 2.6);
  } else if (kind === 'wing') {
    g.fillStyle = '#f3f0ea';
    g.fillRect(0, 0, W, H);
    // 날개 막 맥주름
    for (let i = 0; i < 12; i++) {
      g.beginPath();
      let x = 0, y = (i / 11) * H;
      g.moveTo(x, y);
      for (let k = 0; k < 8; k++) {
        x += W / 8; y += Math.sin(i * 1.3 + k) * 10;
        g.lineTo(x, y);
      }
      g.strokeStyle = 'rgba(0,0,0,0.13)'; g.lineWidth = 1 + (i % 3); g.stroke();
    }
    speckle(g, W, H, 180, true, 0.06, 4);
  } else if (kind === 'frill') {
    g.fillStyle = '#efefef'; g.fillRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2;
    for (let r = 18; r < 128; r += 20) {
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
      g.strokeStyle = `rgba(0,0,0,${0.10 + (r % 40 === 18 ? 0.08 : 0)})`; g.lineWidth = 4; g.stroke();
    }
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      g.beginPath(); g.arc(cx + Math.cos(a) * 100, cy + Math.sin(a) * 100, 7, 0, Math.PI * 2);
      g.fillStyle = 'rgba(0,0,0,0.20)'; g.fill();
    }
  }
  SKINS[kind] = tex(c, 2);
  return SKINS[kind];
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

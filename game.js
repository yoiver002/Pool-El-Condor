(() => {
  'use strict';

  window.addEventListener('error', (e) => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;top:12px;left:12px;right:12px;z-index:99999;background:#7f1d1d;color:#fff;padding:14px;font-family:monospace;font-size:13px;border-radius:8px;';
    box.textContent = `ERROR JS: ${e.message} (Línea ${e.lineno})`;
    document.body.appendChild(box);
  });

  if (typeof THREE === 'undefined') {
    throw new Error('Three.js no se cargó. Revisa la conexión o index.html.');
  }

  // ==========================================================================
  // 1. CONSTANTES FÍSICAS, GEOMÉTRICAS Y CACHÉ DEL DOM
  // ==========================================================================
  const TABLE_W = 2.54, TABLE_D = 1.27;
  const HALF_W = TABLE_W / 2, HALF_D = TABLE_D / 2;
  const BALL_R = 0.028575, BALL_DIAM = BALL_R * 2, BALL_DIAM_SQ = BALL_DIAM * BALL_DIAM;

  const FIXED_PHYS_DT = 1 / 120;
  const SUBSTEPS_PER_TICK = 8; // 960 Hz de resolución efectiva de colisión
  const MAX_FRAME_DT = 0.033;
  const GRAVITY = 9.81;

  const MU_SLIDE = 0.20;
  const MU_ROLL = 0.015;
  const MU_SPIN_Y = 0.012;
  const SLIDE_EPS = 0.035;
  const LOW_SPEED_THRESH = 0.08;
  const STOP_SPEED = 0.008;
  const CUE_ELEV_RAD = (5 * Math.PI) / 180;

  const BALL_REST = 0.94;
  const COLLISION_THROW = 0.04;
  const CUSHION_TANGENT_LOSS = 0.15;
  const MAX_SHOT_SPEED = 6.8;

  const POCKET_R_CORNER = 0.062, POCKET_R_SIDE = 0.064;
  const DROP_R_CORNER = 0.052, DROP_R_SIDE = 0.054;
  const JAW_R = 0.016;

  const POCKETS = [
    { x: -HALF_W - 0.006, z: -HALF_D - 0.006, r: POCKET_R_CORNER, dropR: DROP_R_CORNER, corner: true  },
    { x: 0,               z: -HALF_D - 0.016, r: POCKET_R_SIDE,   dropR: DROP_R_SIDE,   corner: false },
    { x: HALF_W + 0.006,  z: -HALF_D - 0.006, r: POCKET_R_CORNER, dropR: DROP_R_CORNER, corner: true  },
    { x: -HALF_W - 0.006, z: HALF_D + 0.006,  r: POCKET_R_CORNER, dropR: DROP_R_CORNER, corner: true  },
    { x: 0,               z: HALF_D + 0.016,  r: POCKET_R_SIDE,   dropR: DROP_R_SIDE,   corner: false },
    { x: HALF_W + 0.006,  z: HALF_D + 0.006,  r: POCKET_R_CORNER, dropR: DROP_R_CORNER, corner: true  }
  ];

  const POCKET_JAWS = [];
  [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
    POCKET_JAWS.push({ x: sx * (HALF_W - 0.074), z: sz * (HALF_D + JAW_R * 0.55), r: JAW_R });
    POCKET_JAWS.push({ x: sx * (HALF_W + JAW_R * 0.55), z: sz * (HALF_D - 0.074), r: JAW_R });
  }));
  [-1, 1].forEach(sz => {
    POCKET_JAWS.push({ x: -0.062, z: sz * (HALF_D + JAW_R * 0.45), r: JAW_R });
    POCKET_JAWS.push({ x:  0.062, z: sz * (HALF_D + JAW_R * 0.45), r: JAW_R });
  });

  const COLORS = {
    0:  '#f4f0e4',
    1:  '#eab308',
    2:  '#1d4ed8',
    3:  '#dc2626',
    4:  '#6d28d9',
    5:  '#ea580c',
    6:  '#15803d',
    7:  '#7f1d1d',
    8:  '#0b0c0f',
    9:  '#eab308',
    10: '#1d4ed8',
    11: '#dc2626',
    12: '#6d28d9',
    13: '#ea580c',
    14: '#15803d',
    15: '#7f1d1d'
  };

  const $ = (id) => document.getElementById(id);
  const DOM = {
    canvas: $('game-canvas'),
    lockHint: $('lock-hint'),
    spinDial: $('spin-dial'),
    spinDot: $('spin-dot'),
    spinReadout: $('spin-readout'),
    powerRingFill: $('power-ring-fill'),
    powerPctLabel: $('power-pct-label'),
    turnText: $('turn-text'),
    aimReticle: $('aim-reticle'),
    toastBanner: $('toast-banner'),
    victoryOverlay: $('victory-overlay'),
    victoryReason: $('victory-reason'),
    victoryWinner: $('victory-winner'),
    btnRematch: $('btn-rematch'),
    btnToggleCpu: $('btn-toggle-cpu'),
    btnToggleQr: $('btn-toggle-qr'),
    tvRemoteCard: $('tv-remote-card'),
    tvRoomCode: $('tv-room-code'),
    tvControllersStatus: $('tv-controllers-status'),
    qrCodeBox: $('qr-code-box'),
    players: {
      1: {
        name: $('p1-name'), card: $('p1-card'), group: $('p1-group'),
        shots: $('p1-shots'), fouls: $('p1-fouls'), balls: $('p1-balls'),
        sbName: $('sb-p1-name'), sbGroup: $('sb-p1-group'), sbFouls: $('sb-p1-fouls'), sbShots: $('sb-p1-shots')
      },
      2: {
        name: $('p2-name'), card: $('p2-card'), group: $('p2-group'),
        shots: $('p2-shots'), fouls: $('p2-fouls'), balls: $('p2-balls'),
        sbName: $('sb-p2-name'), sbGroup: $('sb-p2-group'), sbFouls: $('sb-p2-fouls'), sbShots: $('sb-p2-shots')
      }
    }
  };

  // ==========================================================================
  // 2. UTILIDADES MATEMÁTICAS DE SUAVIZADO (CRITICALLY DAMPED SPRING)
  // ==========================================================================
  function shortAngle(a, b) {
    return Math.atan2(Math.sin(b - a), Math.cos(b - a));
  }

  function smoothDamp(current, target, velState, key, smoothTime, dt) {
    const st = Math.max(0.0001, smoothTime);
    const omega = 2.0 / st;
    const x = omega * dt;
    const exp = 1.0 / (1.0 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = current - target;
    const temp = (velState[key] + omega * change) * dt;
    velState[key] = (velState[key] - omega * temp) * exp;
    return target + (change + temp) * exp;
  }

  function smoothDampAngle(current, target, velState, key, smoothTime, dt) {
    const diff = shortAngle(current, target);
    return smoothDamp(current, current + diff, velState, key, smoothTime, dt);
  }

  // ==========================================================================
  // 3. AUDIO SINTÉTICO LIGERO
  // ==========================================================================
  let audioCtx = null;
  let lastToneMs = 0;
  function playTone(freqStart, freqEnd, dur, vol, type = 'sine') {
    if (vol <= 0.001) return;
    const nowMs = performance.now();
    if (nowMs - lastToneMs < 20) return;
    lastToneMs = nowMs;

    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
      return;
    }
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + dur);
    gain.gain.setValueAtTime(Math.max(0.001, Math.min(0.85, vol)), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.005);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  // ==========================================================================
  // 4. RENDERER OPTIMIZADO Y FUSIONADOR DE GEOMETRÍA
  // ==========================================================================
  const canvas = DOM.canvas;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    stencil: false
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  let shadowsDirty = true;
  const MAX_ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  function configureTexture(tex, repeatX = 1, repeatY = 1, isColor = true) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = MAX_ANISO;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function makeCanvasTex(w, h, drawFn, repeatX = 1, repeatY = 1, isColor = true) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    drawFn(c.getContext('2d'), w, h);
    return configureTexture(new THREE.CanvasTexture(c), repeatX, repeatY, isColor);
  }

  function hash2D(x, y) {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  }

  function mergeStaticGeometries(entries) {
    let totalVerts = 0;
    let totalIndices = 0;

    for (let i = 0; i < entries.length; i++) {
      const geo = entries[i].geometry;
      const posAttr = geo.attributes.position;
      totalVerts += posAttr.count;
      totalIndices += geo.index ? geo.index.count : posAttr.count;
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

    let vOffset = 0;
    let iOffset = 0;
    const tmpV = new THREE.Vector3();
    const tmpN = new THREE.Vector3();
    const normalMat = new THREE.Matrix3();

    for (let i = 0; i < entries.length; i++) {
      const { geometry: geo, matrix } = entries[i];
      const posAttr = geo.attributes.position;
      const normAttr = geo.attributes.normal;
      const uvAttr = geo.attributes.uv;
      const count = posAttr.count;

      if (matrix) normalMat.getNormalMatrix(matrix);

      for (let v = 0; v < count; v++) {
        tmpV.fromBufferAttribute(posAttr, v);
        if (matrix) tmpV.applyMatrix4(matrix);
        const pIdx = (vOffset + v) * 3;
        positions[pIdx] = tmpV.x;
        positions[pIdx + 1] = tmpV.y;
        positions[pIdx + 2] = tmpV.z;

        if (normAttr) {
          tmpN.fromBufferAttribute(normAttr, v);
          if (matrix) tmpN.applyMatrix3(normalMat).normalize();
          normals[pIdx] = tmpN.x;
          normals[pIdx + 1] = tmpN.y;
          normals[pIdx + 2] = tmpN.z;
        }

        const uIdx = (vOffset + v) * 2;
        if (uvAttr) {
          uvs[uIdx] = uvAttr.getX(v);
          uvs[uIdx + 1] = uvAttr.getY(v);
        } else {
          uvs[uIdx] = tmpV.x;
          uvs[uIdx + 1] = tmpV.z;
        }
      }

      if (geo.index) {
        const idxArr = geo.index.array;
        for (let k = 0; k < idxArr.length; k++) {
          indices[iOffset + k] = idxArr[k] + vOffset;
        }
        iOffset += idxArr.length;
      } else {
        for (let k = 0; k < count; k++) {
          indices[iOffset + k] = vOffset + k;
        }
        iOffset += count;
      }

      vOffset += count;
      geo.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
    return merged;
  }

  // ==========================================================================
  // 5. DOMO PANORÁMICO 360° Y CAPAS DE PARALAJE (OPTIMIZADO EN VRAM)
  // ==========================================================================
  const scene = new THREE.Scene();

  function drawDiamondLattice(ctx, x, y, w, h, step = 18) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    ctx.lineWidth = 3.2;
    for (let d = -h; d < w + h; d += step) {
      ctx.strokeStyle = 'rgba(34, 19, 10, 0.90)';
      ctx.beginPath();
      ctx.moveTo(x + d, y);
      ctx.lineTo(x + d + h, y + h);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 206, 134, 0.25)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + d + 2, y);
      ctx.lineTo(x + d + h + 2, y + h);
      ctx.stroke();
      ctx.lineWidth = 3.2;

      ctx.strokeStyle = 'rgba(28, 16, 8, 0.88)';
      ctx.beginPath();
      ctx.moveTo(x + d + h, y);
      ctx.lineTo(x + d, y + h);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTropicalPlant(ctx, cx, baseY, scale = 1.0) {
    ctx.fillStyle = '#3b2316';
    ctx.beginPath();
    ctx.moveTo(cx - 24 * scale, baseY - 38 * scale);
    ctx.lineTo(cx + 24 * scale, baseY - 38 * scale);
    ctx.lineTo(cx + 18 * scale, baseY);
    ctx.lineTo(cx - 18 * scale, baseY);
    ctx.closePath();
    ctx.fill();

    const fronds = 13;
    for (let i = 0; i < fronds; i++) {
      const t = (i / (fronds - 1)) - 0.5;
      const ang = -Math.PI * 0.5 + t * 1.9;
      const len = (62 + (i % 3) * 18) * scale;
      const ex = cx + Math.cos(ang) * len;
      const ey = (baseY - 34 * scale) + Math.sin(ang) * len * 0.85;
      const ctrlX = cx + Math.cos(ang) * len * 0.55;
      const ctrlY = (baseY - 48 * scale) + Math.sin(ang) * len * 0.45;

      ctx.strokeStyle = i % 2 === 0 ? '#1e381d' : '#2d4f28';
      ctx.lineWidth = 5.5 * scale;
      ctx.beginPath();
      ctx.moveTo(cx, baseY - 34 * scale);
      ctx.quadraticCurveTo(ctrlX, ctrlY, ex, ey);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(164, 196, 98, 0.35)';
      ctx.lineWidth = 2.0 * scale;
      ctx.beginPath();
      ctx.moveTo(ctrlX, ctrlY);
      ctx.quadraticCurveTo((ctrlX + ex) * 0.5, (ctrlY + ey) * 0.5 - 2, ex, ey);
      ctx.stroke();
    }
  }

  function createPanoramicSunsetTexture() {
    const W = 1536, H = 768;
    const rawCanvas = document.createElement('canvas');
    rawCanvas.width = W;
    rawCanvas.height = H;
    const ctx = rawCanvas.getContext('2d');

    const skyGrad = ctx.createLinearGradient(0, 0, 0, H * 0.55);
    skyGrad.addColorStop(0.00, '#27466b');
    skyGrad.addColorStop(0.32, '#587899');
    skyGrad.addColorStop(0.58, '#b5927c');
    skyGrad.addColorStop(0.80, '#eab06e');
    skyGrad.addColorStop(0.95, '#ffda98');
    skyGrad.addColorStop(1.00, '#ffebb8');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H * 0.55);

    const sunX = W * 0.16, sunY = H * 0.47;
    const sunHalo = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 290);
    sunHalo.addColorStop(0.00, 'rgba(255, 253, 240, 0.98)');
    sunHalo.addColorStop(0.16, 'rgba(255, 220, 152, 0.72)');
    sunHalo.addColorStop(0.52, 'rgba(240, 156, 84, 0.25)');
    sunHalo.addColorStop(1.00, 'rgba(240, 156, 84, 0.00)');
    ctx.fillStyle = sunHalo;
    ctx.fillRect(0, 0, W, H * 0.72);

    for (let i = 0; i < 24; i++) {
      const cx = hash2D(i, 1.3) * W;
      const cy = H * (0.12 + hash2D(i, 4.7) * 0.30);
      const cw = 100 + hash2D(i, 8.1) * 210;
      const ch = 10 + hash2D(i, 2.9) * 16;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cw * 0.55);
      cg.addColorStop(0, 'rgba(255, 226, 178, 0.32)');
      cg.addColorStop(1, 'rgba(255, 190, 130, 0.00)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, ch, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const seaTop = H * 0.495;
    const seaGrad = ctx.createLinearGradient(0, seaTop, 0, H * 0.80);
    seaGrad.addColorStop(0.00, '#2e5d82');
    seaGrad.addColorStop(0.20, '#184263');
    seaGrad.addColorStop(0.58, '#0f2b42');
    seaGrad.addColorStop(1.00, '#1c1510');
    ctx.fillStyle = seaGrad;
    ctx.fillRect(0, seaTop, W, H * 0.32);

    for (let r = 0; r < 110; r++) {
      const t = r / 110;
      const ry = seaTop + 3 + t * (H * 0.25);
      const spread = 22 + t * 200;
      const rx = sunX + (hash2D(r, 9.2) - 0.5) * spread * 2.4;
      const rw = 16 + hash2D(r, 3.1) * (40 + t * 75);
      const rh = 1.4 + t * 2.6;
      ctx.fillStyle = `rgba(255, 228, 168, ${0.46 * (1 - t * 0.72)})`;
      ctx.fillRect(rx - rw * 0.5, ry, rw, rh);
    }

    ctx.fillStyle = '#362c25';
    ctx.beginPath();
    ctx.moveTo(0, seaTop + 2);
    for (let x = 0; x <= W * 0.64; x += 24) {
      const hVal = 4 + Math.sin(x * 0.009) * 6 + hash2D(x, 5.1) * 5;
      ctx.lineTo(x, seaTop - hVal);
    }
    ctx.lineTo(W * 0.64, seaTop + 4);
    ctx.closePath();
    ctx.fill();

    for (let b = 0; b < 14; b++) {
      const bx = W * (0.04 + b * 0.042);
      const bw = 20 + (b % 3) * 11;
      const bh = 12 + ((b * 5) % 4) * 7;
      ctx.fillStyle = b % 2 === 0 ? '#9c8470' : '#7b6a5d';
      ctx.fillRect(bx, seaTop - bh, bw, bh);
      ctx.fillStyle = 'rgba(255, 218, 145, 0.45)';
      ctx.fillRect(bx + 3, seaTop - bh + 3, bw - 6, 2.5);
    }

    ctx.fillStyle = '#2d1e14';
    ctx.fillRect(W * 0.10, seaTop + 20, W * 0.46, 6);
    [0.14, 0.22, 0.31, 0.40, 0.49].forEach((bu, idx) => {
      const bx = W * bu;
      const by = seaTop + 14 + (idx % 2) * 11;
      const bw = 56 + (idx % 3) * 18;

      ctx.fillStyle = '#ede7dd';
      ctx.beginPath();
      ctx.moveTo(bx - bw * 0.5, by);
      ctx.lineTo(bx + bw * 0.52, by);
      ctx.lineTo(bx + bw * 0.43, by + 9);
      ctx.lineTo(bx - bw * 0.45, by + 9);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#1f2d3a';
      ctx.fillRect(bx - bw * 0.45, by + 7, bw * 0.88, 2.5);

      ctx.fillStyle = '#f5f1ea';
      ctx.fillRect(bx - bw * 0.22, by - 8, bw * 0.44, 8);
      ctx.fillStyle = '#1d2b38';
      ctx.fillRect(bx - bw * 0.18, by - 5.5, bw * 0.14, 4);
      ctx.fillRect(bx + bw * 0.02, by - 5.5, bw * 0.14, 4);

      ctx.fillStyle = '#d6cfc4';
      ctx.fillRect(bx - 1, by - 20, 1.5, 12);
    });

    [0.06, 0.11, 0.46, 0.56].forEach((pu, idx) => {
      const px = W * pu;
      const py = seaTop + 6;
      const ph = 62 + (idx % 2) * 20;
      ctx.strokeStyle = '#291c13';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(px + 9, py - ph * 0.5, px + 4, py - ph);
      ctx.stroke();

      ctx.fillStyle = '#22311d';
      for (let f = 0; f < 7; f++) {
        const ang = (f / 7) * Math.PI * 2 + 0.2;
        ctx.beginPath();
        ctx.ellipse(px + 4 + Math.cos(ang) * 18, py - ph + Math.sin(ang) * 8, 20, 4.2, ang * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    const deckFloorGrad = ctx.createLinearGradient(0, H * 0.74, 0, H);
    deckFloorGrad.addColorStop(0.0, '#3a2416');
    deckFloorGrad.addColorStop(0.4, '#26170d');
    deckFloorGrad.addColorStop(1.0, '#170e08');
    ctx.fillStyle = deckFloorGrad;
    ctx.fillRect(0, H * 0.74, W, H * 0.26);

    const barX = W * 0.62, barW = W * 0.36;
    const wallTop = H * 0.16, wallH = H * 0.60;
    ctx.fillStyle = '#cfc5b6';
    ctx.fillRect(barX, wallTop, barW, wallH);

    for (let sy = wallTop; sy < wallTop + wallH; sy += 12) {
      ctx.fillStyle = 'rgba(72, 58, 44, 0.24)';
      ctx.fillRect(barX, sy + 10.5, barW, 1.5);
      ctx.fillStyle = 'rgba(255, 248, 236, 0.22)';
      ctx.fillRect(barX, sy, barW, 1.2);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(barX, wallTop, barW, wallH);
    ctx.clip();
    for (let s = 0; s < 8; s++) {
      const sx = barX + s * 72;
      const g = ctx.createLinearGradient(sx, wallTop, sx + 90, wallTop + wallH);
      g.addColorStop(0, 'rgba(255, 214, 145, 0.36)');
      g.addColorStop(1, 'rgba(255, 190, 110, 0.10)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(sx, wallTop);
      ctx.lineTo(sx + 36, wallTop);
      ctx.lineTo(sx + 126, wallTop + wallH);
      ctx.lineTo(sx + 90, wallTop + wallH);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    const doorX = W * 0.74, doorY = H * 0.28, doorW = 84, doorH = H * 0.48;
    ctx.fillStyle = '#e8e3da';
    ctx.fillRect(doorX - 6, doorY - 6, doorW + 12, doorH + 6);
    ctx.fillStyle = '#dbd5ca';
    ctx.fillRect(doorX, doorY, doorW, doorH);
    for (let ly = doorY + 11; ly < doorY + doorH - 11; ly += 6) {
      if (Math.abs(ly - (doorY + doorH * 0.5)) < 12) continue;
      ctx.fillStyle = '#8b8378';
      ctx.fillRect(doorX + 9, ly, doorW - 18, 2);
      ctx.fillStyle = '#f7f4ee';
      ctx.fillRect(doorX + 9, ly + 2, doorW - 18, 1.5);
    }

    ctx.fillStyle = '#29170d';
    ctx.fillRect(0, H * 0.11, W, 18);
    ctx.fillRect(0, H * 0.24, W, 11);
    drawDiamondLattice(ctx, 0, H * 0.125, W, H * 0.115, 14);

    drawDiamondLattice(ctx, 0, H * 0.25, W * 0.13, H * 0.50, 14);
    drawDiamondLattice(ctx, W * 0.50, H * 0.25, W * 0.13, H * 0.50, 14);

    ctx.fillStyle = '#2c190e';
    ctx.fillRect(W * 0.13, H * 0.53, W * 0.37, 11);
    ctx.fillRect(0, H * 0.735, W, 15);
    for (let bx = W * 0.135; bx < W * 0.50; bx += 15) {
      ctx.fillStyle = '#331e11';
      ctx.fillRect(bx, H * 0.54, 4.5, H * 0.20);
      ctx.fillStyle = 'rgba(255, 202, 128, 0.24)';
      ctx.fillRect(bx + 4.5, H * 0.54, 1.2, H * 0.20);
    }

    [0.02, 0.13, 0.32, 0.50, 0.62, 0.96].forEach(pu => {
      const px = W * pu;
      ctx.fillStyle = '#25140b';
      ctx.fillRect(px - 7.5, H * 0.11, 15, H * 0.64);
      ctx.fillStyle = 'rgba(255, 205, 132, 0.30)';
      ctx.fillRect(px + 7.5, H * 0.11, 2, H * 0.64);
    });

    drawTropicalPlant(ctx, W * 0.14, H * 0.74, 0.86);
    drawTropicalPlant(ctx, W * 0.49, H * 0.74, 0.78);
    drawTropicalPlant(ctx, W * 0.64, H * 0.74, 0.82);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = W;
    outCanvas.height = H;
    const oCtx = outCanvas.getContext('2d');
    const pad = 24;
    oCtx.filter = 'blur(2.4px)';
    oCtx.drawImage(rawCanvas, 0, -6, W, H + 12);
    oCtx.drawImage(rawCanvas, W - pad, 0, pad, H, -pad, -6, pad, H + 12);
    oCtx.drawImage(rawCanvas, 0, 0, pad, H, W, -6, pad, H + 12);
    oCtx.filter = 'none';

    const tex = new THREE.CanvasTexture(outCanvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  const skyPanoramaTex = createPanoramicSunsetTexture();

  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(35, 36, 24),
    new THREE.MeshBasicMaterial({
      map: skyPanoramaTex,
      side: THREE.BackSide,
      depthWrite: false
    })
  );
  skyDome.renderOrder = -10;
  scene.add(skyDome);

  function createNearPergolaCardTexture() {
    const W = 768, H = 384;
    const raw = document.createElement('canvas');
    raw.width = W;
    raw.height = H;
    const ctx = raw.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(34, 19, 10, 0.96)';
    ctx.fillRect(0, 9, W, 14);
    ctx.fillRect(0, 72, W, 9);
    drawDiamondLattice(ctx, 0, 20, W, 54, 12);

    [24, 261, 507, 744].forEach(px => {
      ctx.fillStyle = 'rgba(30, 17, 9, 0.96)';
      ctx.fillRect(px - 7.5, 9, 15, H - 9);
      ctx.fillStyle = 'rgba(255, 206, 136, 0.34)';
      ctx.fillRect(px + 7.5, 9, 2.2, H - 9);

      ctx.strokeStyle = 'rgba(34, 19, 10, 0.95)';
      ctx.lineWidth = 7.5;
      ctx.beginPath();
      ctx.moveTo(px, 124);
      ctx.lineTo(px + 41, 78);
      ctx.moveTo(px, 124);
      ctx.lineTo(px - 41, 78);
      ctx.stroke();
    });

    drawDiamondLattice(ctx, 27, 80, 230, 274, 12);
    drawDiamondLattice(ctx, 512, 80, 230, 274, 12);

    ctx.fillStyle = 'rgba(36, 21, 12, 0.95)';
    ctx.fillRect(261, 201, 246, 9);
    ctx.fillRect(0, 351, W, 14);
    for (let bx = 272; bx < 501; bx += 14) {
      ctx.fillStyle = 'rgba(40, 24, 14, 0.92)';
      ctx.fillRect(bx, 208, 3.8, 144);
      ctx.fillStyle = 'rgba(255, 202, 130, 0.24)';
      ctx.fillRect(bx + 3.8, 208, 1.2, 144);
    }

    drawTropicalPlant(ctx, 266, 355, 0.69);
    drawTropicalPlant(ctx, 501, 355, 0.66);

    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const oCtx = out.getContext('2d');
    oCtx.filter = 'blur(1.2px)';
    oCtx.drawImage(raw, 0, 0);
    oCtx.filter = 'none';

    const tex = new THREE.CanvasTexture(out);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function createBarWallCardTexture() {
    const W = 768, H = 384;
    const raw = document.createElement('canvas');
    raw.width = W;
    raw.height = H;
    const ctx = raw.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    const wx = 90, ww = 585, wy = 24, wh = 338;
    ctx.fillStyle = 'rgba(206, 196, 180, 0.95)';
    ctx.fillRect(wx, wy, ww, wh);
    for (let y = wy; y < wy + wh; y += 12) {
      ctx.fillStyle = 'rgba(68, 54, 40, 0.24)';
      ctx.fillRect(wx, y + 10.5, ww, 1.5);
      ctx.fillStyle = 'rgba(255, 248, 236, 0.22)';
      ctx.fillRect(wx, y, ww, 1.2);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(wx, wy, ww, wh);
    ctx.clip();
    for (let s = 0; s < 7; s++) {
      const sx = wx + s * 86;
      const g = ctx.createLinearGradient(sx, wy, sx + 105, wy + wh);
      g.addColorStop(0, 'rgba(255, 214, 145, 0.35)');
      g.addColorStop(1, 'rgba(255, 190, 110, 0.08)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(sx, wy);
      ctx.lineTo(sx + 42, wy);
      ctx.lineTo(sx + 147, wy + wh);
      ctx.lineTo(sx + 105, wy + wh);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    const dx = 330, dy = 95, dw = 114, dh = 267;
    ctx.fillStyle = '#ebe6dd';
    ctx.fillRect(dx - 7.5, dy - 7.5, dw + 15, dh + 7.5);
    ctx.fillStyle = '#ddd7cc';
    ctx.fillRect(dx, dy, dw, dh);
    for (let ly = dy + 12; ly < dy + dh - 10; ly += 7) {
      if (Math.abs(ly - (dy + dh * 0.5)) < 14) continue;
      ctx.fillStyle = '#8b8378';
      ctx.fillRect(dx + 10, ly, dw - 20, 2.2);
      ctx.fillStyle = '#faf7f2';
      ctx.fillRect(dx + 10, ly + 2.2, dw - 20, 1.5);
    }

    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const oCtx = out.getContext('2d');
    oCtx.filter = 'blur(1.4px)';
    oCtx.drawImage(raw, 0, 0);
    oCtx.filter = 'none';

    const tex = new THREE.CanvasTexture(out);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function createAmbientSunRaysTexture() {
    const W = 768, H = 384;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    for (let i = 0; i < 16; i++) {
      const lx = (i + 0.5) * (W / 16);
      const sag = Math.sin((i % 5) / 4 * Math.PI) * 18;
      const ly = 42 + sag;
      const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, 20);
      g.addColorStop(0.0, 'rgba(255, 234, 178, 0.58)');
      g.addColorStop(0.45, 'rgba(245, 175, 85, 0.18)');
      g.addColorStop(1.0, 'rgba(245, 175, 85, 0.00)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(lx, ly, 20, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let s = 0; s < 6; s++) {
      const sx = 68 + s * 116;
      const sg = ctx.createLinearGradient(sx, 15, sx + 120, H);
      sg.addColorStop(0.0, 'rgba(255, 222, 156, 0.16)');
      sg.addColorStop(1.0, 'rgba(255, 214, 145, 0.00)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(sx, 15);
      ctx.lineTo(sx + 48, 15);
      ctx.lineTo(sx + 165, H);
      ctx.lineTo(sx + 100, H);
      ctx.closePath();
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const parallaxPergolaCard = new THREE.Mesh(
    new THREE.CylinderGeometry(3.9, 3.9, 2.75, 12, 1, true, -Math.PI * 0.85, Math.PI * 1.15),
    new THREE.MeshBasicMaterial({
      map: createNearPergolaCardTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide
    })
  );
  parallaxPergolaCard.position.y = 0.62;
  parallaxPergolaCard.renderOrder = -6;
  scene.add(parallaxPergolaCard);

  const parallaxBarWallCard = new THREE.Mesh(
    new THREE.CylinderGeometry(5.4, 5.4, 2.95, 10, 1, true, Math.PI * 0.25, Math.PI * 0.90),
    new THREE.MeshBasicMaterial({
      map: createBarWallCardTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide
    })
  );
  parallaxBarWallCard.position.y = 0.68;
  parallaxBarWallCard.renderOrder = -7;
  scene.add(parallaxBarWallCard);

  const parallaxSunRaysCard = new THREE.Mesh(
    new THREE.CylinderGeometry(7.2, 7.2, 3.4, 12, 1, true, -Math.PI, Math.PI * 2),
    new THREE.MeshBasicMaterial({
      map: createAmbientSunRaysTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending
    })
  );
  parallaxSunRaysCard.position.y = 0.85;
  parallaxSunRaysCard.renderOrder = -5;
  scene.add(parallaxSunRaysCard);

  (() => {
    const pmremGen = new THREE.PMREMGenerator(renderer);
    pmremGen.compileEquirectangularShader();
    const envRT = pmremGen.fromEquirectangular(skyPanoramaTex);
    scene.environment = envRT.texture;
    pmremGen.dispose();
  })();

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.05, 65);
  camera.up.set(0, 1, 0);

  // ==========================================================================
  // 6. ILUMINACIÓN CINEMATOGRÁFICA DE ATARDECER Y FRANJAS DE SOMBRA DE PÉRGOLA
  // ==========================================================================
  const hemiLight = new THREE.HemisphereLight(0xa8ccf0, 0x3b2818, 0.72);
  hemiLight.castShadow = false;
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffdca8, 2.25);
  sunLight.position.set(2.8, 2.75, -2.15);
  sunLight.target.position.set(0, -0.1, 0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 1.4;
  sunLight.shadow.camera.far = 7.6;
  sunLight.shadow.camera.left = -1.95;
  sunLight.shadow.camera.right = 1.95;
  sunLight.shadow.camera.top = 1.55;
  sunLight.shadow.camera.bottom = -1.55;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);
  scene.add(sunLight.target);

  (() => {
    const goboGroup = new THREE.Group();
    const goboMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const slatGeo = new THREE.BoxGeometry(0.036, 0.02, 2.6);
    [-0.68, -0.44, -0.20, 0.04, 0.28, 0.52].forEach(offset => {
      const slat = new THREE.Mesh(slatGeo, goboMat);
      slat.position.set(offset, 0, 0);
      slat.castShadow = true;
      slat.receiveShadow = false;
      goboGroup.add(slat);
    });
    goboGroup.position.set(1.32, 1.18, -0.82);
    goboGroup.rotation.set(0.24, 0.56, -0.46);
    scene.add(goboGroup);
  })();

  const lampLight = new THREE.PointLight(0xffe5b8, 1.45, 3.4, 1.25);
  lampLight.position.set(0, 1.24, 0);
  lampLight.castShadow = false;
  scene.add(lampLight);

  // ==========================================================================
  // 7. TEXTURAS PROCEDURALES OPTIMIZADAS (PAÑO, PIEDRA, MADERA, BOLAS)
  // ==========================================================================
  function createFeltMaps() {
    const size = 256;
    const colCanvas = document.createElement('canvas');
    const bumpCanvas = document.createElement('canvas');
    colCanvas.width = bumpCanvas.width = size;
    colCanvas.height = bumpCanvas.height = size;

    const cCtx = colCanvas.getContext('2d');
    const bCtx = bumpCanvas.getContext('2d');
    const cImg = cCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);

    const cd = cImg.data, bd = bImg.data;
    const baseR = 0x22, baseG = 0x3c, baseB = 0x4b;

    const sinLut = new Float32Array(size);
    for (let i = 0; i < size; i++) sinLut[i] = Math.sin(i * 1.5708);

    for (let y = 0; y < size; y++) {
      const wy = sinLut[y];
      const yCell = y >> 3;
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const weave = sinLut[x] * wy;
        const micro = (hash2D(x * 0.85, y * 0.85) - 0.5) * 2.0;
        const macro = (hash2D(x >> 3, yCell) - 0.5) * 1.4;
        const tone = weave * 4.4 + micro * 5.6 + macro * 3.6;

        cd[idx]     = Math.max(0, Math.min(255, baseR + tone * 0.80));
        cd[idx + 1] = Math.max(0, Math.min(255, baseG + tone * 0.96));
        cd[idx + 2] = Math.max(0, Math.min(255, baseB + tone * 1.08));
        cd[idx + 3] = 255;

        const bVal = Math.max(0, Math.min(255, 128 + weave * 40 + micro * 34));
        bd[idx] = bd[idx + 1] = bd[idx + 2] = bVal;
        bd[idx + 3] = 255;
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    const wearGrad = cCtx.createRadialGradient(size * 0.5, size * 0.5, 10, size * 0.5, size * 0.5, size * 0.48);
    wearGrad.addColorStop(0, 'rgba(65, 98, 118, 0.14)');
    wearGrad.addColorStop(0.55, 'rgba(48, 76, 94, 0.05)');
    wearGrad.addColorStop(1, 'rgba(14, 26, 34, 0.16)');
    cCtx.fillStyle = wearGrad;
    cCtx.fillRect(0, 0, size, size);

    cCtx.strokeStyle = 'rgba(195, 218, 232, 0.17)';
    cCtx.lineWidth = 1.2;
    cCtx.beginPath();
    cCtx.moveTo(size * 0.25, 0);
    cCtx.lineTo(size * 0.25, size);
    cCtx.stroke();

    [0.25, 0.74].forEach(px => {
      cCtx.fillStyle = 'rgba(214, 230, 240, 0.25)';
      cCtx.beginPath();
      cCtx.arc(size * px, size * 0.5, 1.8, 0, Math.PI * 2);
      cCtx.fill();
    });

    return {
      map: configureTexture(new THREE.CanvasTexture(colCanvas), 1, 1, true),
      bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), 8, 4, false)
    };
  }

  function createStoneMaps() {
    const size = 256;
    const colCanvas = document.createElement('canvas');
    const bumpCanvas = document.createElement('canvas');
    colCanvas.width = bumpCanvas.width = size;
    colCanvas.height = bumpCanvas.height = size;

    const cCtx = colCanvas.getContext('2d');
    const bCtx = bumpCanvas.getContext('2d');
    const cImg = cCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);
    const cd = cImg.data, bd = bImg.data;
    const baseR = 0x8e, baseG = 0x8f, baseB = 0x8d;

    for (let y = 0; y < size; y++) {
      const y14 = Math.floor(y / 14), y5 = Math.floor(y / 5);
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const c1 = hash2D(Math.floor(x / 14), y14);
        const c2 = hash2D(Math.floor(x / 5), y5);
        const fine = hash2D(x * 1.1, y * 1.1);
        const pore = fine < 0.03 ? -12 : (fine > 0.97 ? 10 : 0);
        const delta = (c1 - 0.5) * 11 + (c2 - 0.5) * 7 + (fine - 0.5) * 6 + pore;

        cd[idx]     = Math.max(0, Math.min(255, baseR + delta));
        cd[idx + 1] = Math.max(0, Math.min(255, baseG + delta));
        cd[idx + 2] = Math.max(0, Math.min(255, baseB + delta * 0.98));
        cd[idx + 3] = 255;

        const bVal = Math.max(0, Math.min(255, 128 + (fine - 0.5) * 36 + pore * 1.4));
        bd[idx] = bd[idx + 1] = bd[idx + 2] = bVal;
        bd[idx + 3] = 255;
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    return {
      map: configureTexture(new THREE.CanvasTexture(colCanvas), 3, 3, true),
      bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), 3, 3, false)
    };
  }

  function createWoodMaps(baseHexStr, planks = 6, repeatX = 3, repeatY = 3) {
    const size = 256;
    const colCanvas = document.createElement('canvas');
    const bumpCanvas = document.createElement('canvas');
    colCanvas.width = bumpCanvas.width = size;
    colCanvas.height = bumpCanvas.height = size;

    const cCtx = colCanvas.getContext('2d');
    const bCtx = bumpCanvas.getContext('2d');
    const plankW = size / planks;

    for (let p = 0; p < planks; p++) {
      const px = p * plankW;
      const shade = 0.88 + hash2D(p, 3.7) * 0.24;
      cCtx.fillStyle = baseHexStr;
      cCtx.fillRect(px, 0, plankW, size);

      cCtx.fillStyle = shade > 1 ? `rgba(255,220,185,${(shade - 1) * 0.35})` : `rgba(12,7,3,${(1 - shade) * 0.45})`;
      cCtx.fillRect(px, 0, plankW, size);

      for (let g = 0; g < 16; g++) {
        const gx = px + (g / 16) * plankW;
        const alpha = 0.05 + hash2D(p * 50 + g, 1.9) * 0.11;
        cCtx.strokeStyle = g % 2 === 0 ? `rgba(22,12,5,${alpha})` : `rgba(145,92,52,${alpha * 0.75})`;
        cCtx.lineWidth = 1 + (g % 3) * 0.4;
        cCtx.beginPath();
        cCtx.moveTo(gx, 0);
        for (let y = 0; y <= size; y += 64) {
          const wave = Math.sin(y * 0.048 + p * 2.1 + g * 0.4) * 2.0;
          cCtx.lineTo(gx + wave, y);
        }
        cCtx.stroke();
      }

      cCtx.fillStyle = 'rgba(10, 6, 3, 0.72)';
      cCtx.fillRect(px, 0, 1.5, size);
      bCtx.fillStyle = '#808080';
      bCtx.fillRect(px, 0, plankW, size);
      bCtx.fillStyle = '#181818';
      bCtx.fillRect(px, 0, 1.5, size);
    }

    return {
      map: configureTexture(new THREE.CanvasTexture(colCanvas), repeatX, repeatY, true),
      bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), repeatX, repeatY, false)
    };
  }

  function makeBallTex(num) {
    const tex = makeCanvasTex(256, 128, (ctx, w, h) => {
      const col = COLORS[num] || '#f4f0e4';
      const ivoryBase = '#f5f1e6';

      ctx.fillStyle = (num === 0 || num >= 9) ? ivoryBase : col;
      ctx.fillRect(0, 0, w, h);

      const sheen = ctx.createLinearGradient(0, 0, 0, h);
      sheen.addColorStop(0.00, 'rgba(255,255,255,0.08)');
      sheen.addColorStop(0.50, 'rgba(255,255,255,0.00)');
      sheen.addColorStop(1.00, 'rgba(0,0,0,0.09)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, w, h);

      if (num >= 9) {
        const bandTop = 30;
        const bandH = 68;
        ctx.fillStyle = col;
        ctx.fillRect(0, bandTop, w, bandH);

        ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
        ctx.fillRect(0, bandTop - 0.5, w, 1);
        ctx.fillRect(0, bandTop + bandH - 0.5, w, 1);
      }

      if (num > 0) {
        [64, 192].forEach(cx => {
          const cy = 64;
          const r = 19;

          const circleGrad = ctx.createRadialGradient(cx - 3, cy - 3.5, 1.5, cx, cy, r);
          circleGrad.addColorStop(0.00, '#ffffff');
          circleGrad.addColorStop(0.78, '#f8f6ef');
          circleGrad.addColorStop(1.00, '#e6e0d2');

          ctx.fillStyle = circleGrad;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = 'rgba(15, 17, 22, 0.28)';
          ctx.lineWidth = 0.9;
          ctx.stroke();

          ctx.fillStyle = '#0b0d12';
          ctx.font = '800 20.5px "Segoe UI", system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(num), cx, cy + 0.8);
        });
      }
    }, 1, 1, true);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  const contactShadowTex = makeCanvasTex(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
    g.addColorStop(0.00, 'rgba(6, 11, 15, 0.48)');
    g.addColorStop(0.45, 'rgba(6, 11, 15, 0.24)');
    g.addColorStop(0.78, 'rgba(6, 11, 15, 0.06)');
    g.addColorStop(1.00, 'rgba(6, 11, 15, 0.00)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }, 1, 1, false);

  const railCorridorTex = makeCanvasTex(64, 64, (ctx, w, h) => {
    const gx = ctx.createLinearGradient(0, 0, w, 0);
    gx.addColorStop(0.00, 'rgba(255,255,255,0.00)');
    gx.addColorStop(0.04, 'rgba(255,255,255,0.92)');
    gx.addColorStop(0.10, 'rgba(255,255,255,0.16)');
    gx.addColorStop(0.50, 'rgba(255,255,255,0.12)');
    gx.addColorStop(0.90, 'rgba(255,255,255,0.16)');
    gx.addColorStop(0.96, 'rgba(255,255,255,0.92)');
    gx.addColorStop(1.00, 'rgba(255,255,255,0.00)');
    ctx.fillStyle = gx;
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'destination-in';
    const gy = ctx.createLinearGradient(0, h, 0, 0);
    gy.addColorStop(0.00, 'rgba(255,255,255,0.12)');
    gy.addColorStop(0.08, 'rgba(255,255,255,1.00)');
    gy.addColorStop(0.93, 'rgba(255,255,255,1.00)');
    gy.addColorStop(1.00, 'rgba(255,255,255,0.00)');
    ctx.fillStyle = gy;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }, 1, 1, false);
  railCorridorTex.wrapS = THREE.ClampToEdgeWrapping;
  railCorridorTex.wrapT = THREE.ClampToEdgeWrapping;

  const cutLineTex = makeCanvasTex(32, 64, (ctx, w, h) => {
    const gx = ctx.createLinearGradient(0, 0, w, 0);
    gx.addColorStop(0.00, 'rgba(255,255,255,0.00)');
    gx.addColorStop(0.22, 'rgba(255,255,255,1.00)');
    gx.addColorStop(0.78, 'rgba(255,255,255,1.00)');
    gx.addColorStop(1.00, 'rgba(255,255,255,0.00)');
    ctx.fillStyle = gx;
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'destination-in';
    const gy = ctx.createLinearGradient(0, h, 0, 0);
    gy.addColorStop(0.00, 'rgba(255,255,255,0.15)');
    gy.addColorStop(0.08, 'rgba(255,255,255,1.00)');
    gy.addColorStop(0.76, 'rgba(255,255,255,0.92)');
    gy.addColorStop(1.00, 'rgba(255,255,255,0.00)');
    ctx.fillStyle = gy;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }, 1, 1, false);
  cutLineTex.wrapS = THREE.ClampToEdgeWrapping;
  cutLineTex.wrapT = THREE.ClampToEdgeWrapping;

  // ==========================================================================
  // 8. MESA DE BILLAR 3D, LÁMPARA Y DECK INMEDIATO
  // ==========================================================================
  function buildBeveledCushionAlongX(xStart, xEnd, zRail, dirZ, miterStart, miterEnd, cushT, railH) {
    const noseY = BALL_R * 1.24;
    const prof = [
      [0.0,           0.0025],
      [0.0,           railH],
      [cushT * 0.72,  railH],
      [cushT,         noseY],
      [cushT * 0.36,  0.0045]
    ];

    const pos = [];
    const uvs = [];
    const pushVert = (v) => {
      pos.push(v[0], v[1], v[2]);
      uvs.push(v[0] * 2.0, (v[2] + v[1]) * 2.0);
    };
    const addQuadCCW = (a, b, c, d) => {
      pushVert(a); pushVert(b); pushVert(c);
      pushVert(a); pushVert(c); pushVert(d);
    };
    const addTriCCW = (a, b, c) => {
      pushVert(a); pushVert(b); pushVert(c);
    };

    const p0 = prof.map(([d, y]) => [xStart + miterStart * d, y, zRail + dirZ * d]);
    const p1 = prof.map(([d, y]) => [xEnd + miterEnd * d, y, zRail + dirZ * d]);

    for (let i = 0; i < prof.length; i++) {
      const ni = (i + 1) % prof.length;
      if (dirZ > 0) addQuadCCW(p0[i], p0[ni], p1[ni], p1[i]);
      else addQuadCCW(p1[i], p1[ni], p0[ni], p0[i]);
    }

    if (dirZ > 0) {
      addTriCCW(p0[0], p0[2], p0[1]);
      addTriCCW(p0[0], p0[3], p0[2]);
      addTriCCW(p0[0], p0[4], p0[3]);
      addTriCCW(p1[0], p1[1], p1[2]);
      addTriCCW(p1[0], p1[2], p1[3]);
      addTriCCW(p1[0], p1[3], p1[4]);
    } else {
      addTriCCW(p0[0], p0[1], p0[2]);
      addTriCCW(p0[0], p0[2], p0[3]);
      addTriCCW(p0[0], p0[3], p0[4]);
      addTriCCW(p1[0], p1[2], p1[1]);
      addTriCCW(p1[0], p1[3], p1[2]);
      addTriCCW(p1[0], p1[4], p1[3]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  function buildBeveledCushionAlongZ(zStart, zEnd, xRail, dirX, miterStart, miterEnd, cushT, railH) {
    const noseY = BALL_R * 1.24;
    const prof = [
      [0.0,           0.0025],
      [0.0,           railH],
      [cushT * 0.72,  railH],
      [cushT,         noseY],
      [cushT * 0.36,  0.0045]
    ];

    const pos = [];
    const uvs = [];
    const pushVert = (v) => {
      pos.push(v[0], v[1], v[2]);
      uvs.push(v[2] * 2.0, (v[0] + v[1]) * 2.0);
    };
    const addQuadCCW = (a, b, c, d) => {
      pushVert(a); pushVert(b); pushVert(c);
      pushVert(a); pushVert(c); pushVert(d);
    };
    const addTriCCW = (a, b, c) => {
      pushVert(a); pushVert(b); pushVert(c);
    };

    const p0 = prof.map(([d, y]) => [xRail + dirX * d, y, zStart + miterStart * d]);
    const p1 = prof.map(([d, y]) => [xRail + dirX * d, y, zEnd + miterEnd * d]);

    for (let i = 0; i < prof.length; i++) {
      const ni = (i + 1) % prof.length;
      if (dirX < 0) addQuadCCW(p0[i], p0[ni], p1[ni], p1[i]);
      else addQuadCCW(p1[i], p1[ni], p0[ni], p0[i]);
    }

    if (dirX < 0) {
      addTriCCW(p0[0], p0[2], p0[1]);
      addTriCCW(p0[0], p0[3], p0[2]);
      addTriCCW(p0[0], p0[4], p0[3]);
      addTriCCW(p1[0], p1[1], p1[2]);
      addTriCCW(p1[0], p1[2], p1[3]);
      addTriCCW(p1[0], p1[3], p1[4]);
    } else {
      addTriCCW(p0[0], p0[1], p0[2]);
      addTriCCW(p0[0], p0[2], p0[3]);
      addTriCCW(p0[0], p0[3], p0[4]);
      addTriCCW(p1[0], p1[2], p1[1]);
      addTriCCW(p1[0], p1[3], p1[2]);
      addTriCCW(p1[0], p1[4], p1[3]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  (() => {
    const tableGroup = new THREE.Group();

    const buckets = {
      cushion: [],
      stone: [],
      champagneMetal: [],
      darkCharcoal: [],
      leather: [],
      pitBlack: [],
      darkBronze: [],
      brass: []
    };

    const tmpObj = new THREE.Object3D();
    function addPart(bucket, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
      tmpObj.position.set(x, y, z);
      tmpObj.rotation.set(rx, ry, rz);
      tmpObj.scale.set(sx, sy, sz);
      tmpObj.updateMatrix();
      bucket.push({ geometry: geo, matrix: tmpObj.matrix.clone() });
    }

    const feltMaps = createFeltMaps();
    const feltMat = new THREE.MeshStandardMaterial({
      map: feltMaps.map,
      bumpMap: feltMaps.bumpMap,
      bumpScale: 0.0025,
      roughness: 0.86,
      metalness: 0.0,
      envMapIntensity: 0.35
    });
    const felt = new THREE.Mesh(
      new THREE.PlaneGeometry(TABLE_W + 0.09, TABLE_D + 0.09),
      feltMat
    );
    felt.rotation.x = -Math.PI / 2;
    felt.castShadow = false;
    felt.receiveShadow = true;
    tableGroup.add(felt);

    const cushMat = new THREE.MeshStandardMaterial({
      color: 0x244050,
      roughness: 0.80,
      metalness: 0.0,
      envMapIntensity: 0.45
    });

    const railH = 0.039, cushT = 0.044;
    [-1, 1].forEach(sz => {
      const zRail = sz * (HALF_D + cushT);
      const dirZ = -sz;
      addPart(buckets.cushion, buildBeveledCushionAlongX(-HALF_W + 0.072, -0.064, zRail, dirZ, 1.0, -0.268, cushT, railH));
      addPart(buckets.cushion, buildBeveledCushionAlongX(0.064, HALF_W - 0.072, zRail, dirZ, 0.268, -1.0, cushT, railH));
    });
    [-1, 1].forEach(sx => {
      const xRail = sx * (HALF_W + cushT);
      const dirX = -sx;
      addPart(buckets.cushion, buildBeveledCushionAlongZ(-HALF_D + 0.072, HALF_D - 0.072, xRail, dirX, 1.0, -1.0, cushT, railH));
    });

    const cushionMesh = new THREE.Mesh(mergeStaticGeometries(buckets.cushion), cushMat);
    cushionMesh.castShadow = false;
    cushionMesh.receiveShadow = true;
    tableGroup.add(cushionMesh);

    const stoneMaps = createStoneMaps();
    const stoneMat = new THREE.MeshStandardMaterial({
      map: stoneMaps.map,
      bumpMap: stoneMaps.bumpMap,
      bumpScale: 0.0012,
      roughness: 0.62,
      metalness: 0.08,
      envMapIntensity: 0.48
    });

    const fM = 0.152, fH = 0.052;
    const oW = TABLE_W + fM * 2, oD = TABLE_D + fM * 2;
    const topRailW = fM - cushT - 0.001;

    const longStoneLen = HALF_W - 0.146;
    [-1, 1].forEach(sz => [-1, 1].forEach(sx => {
      addPart(
        buckets.stone,
        new THREE.BoxGeometry(longStoneLen, fH - 0.002, topRailW),
        sx * (longStoneLen / 2 + 0.0685),
        (fH - 0.002) / 2 + 0.001,
        sz * (HALF_D + cushT + 0.001 + topRailW / 2)
      );
    }));

    const shortStoneLen = TABLE_D - 0.146;
    [-1, 1].forEach(sx => {
      addPart(
        buckets.stone,
        new THREE.BoxGeometry(topRailW, fH - 0.002, shortStoneLen),
        sx * (HALF_W + cushT + 0.001 + topRailW / 2),
        (fH - 0.002) / 2 + 0.001,
        0
      );
    });

    const stoneMesh = new THREE.Mesh(mergeStaticGeometries(buckets.stone), stoneMat);
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    tableGroup.add(stoneMesh);

    const champagneMetalMat = new THREE.MeshStandardMaterial({
      color: 0x9f978c,
      roughness: 0.34,
      metalness: 0.68,
      envMapIntensity: 0.72
    });

    const darkCharcoalMat = new THREE.MeshStandardMaterial({
      color: 0x242322,
      roughness: 0.42,
      metalness: 0.55,
      envMapIntensity: 0.5
    });

    [-1, 1].forEach(sz => {
      addPart(buckets.darkCharcoal, new THREE.BoxGeometry(oW - 0.32, 0.009, 0.010), 0, fH - 0.002, sz * (oD / 2 - 0.003));
    });
    [-1, 1].forEach(sx => {
      addPart(buckets.darkCharcoal, new THREE.BoxGeometry(0.010, 0.009, oD - 0.32), sx * (oW / 2 - 0.003), fH - 0.002, 0);
    });

    const cPkX = HALF_W + 0.006;
    const cPkZ = HALF_D + 0.006;
    const cOx = oW / 2 - cPkX;
    const cOz = oD / 2 - cPkZ;
    const cIn = (HALF_D + cushT + 0.001) - cPkZ;
    const armL = 0.085;
    const armS = 0.081;
    const capR = POCKET_R_CORNER + 0.0125;
    const capCut = Math.sqrt(Math.max(0.0001, capR * capR - cIn * cIn));
    const ca1 = Math.atan2(cIn, -capCut);
    const ca2 = Math.atan2(-capCut, cIn);

    const buildCornerCapGeo = (xArm, zArm) => {
      const sh = new THREE.Shape();
      sh.moveTo(cOx, cOz);
      sh.lineTo(-xArm, cOz);
      sh.lineTo(-xArm, cIn);
      sh.lineTo(-capCut, cIn);
      sh.absarc(0, 0, capR, ca1, ca2, true);
      sh.lineTo(cIn, -zArm);
      sh.lineTo(cOx, -zArm);
      sh.closePath();

      const g = new THREE.ExtrudeGeometry(sh, {
        depth: fH - 0.003,
        bevelEnabled: true,
        bevelThickness: 0.0025,
        bevelSize: 0.0025,
        bevelSegments: 2,
        curveSegments: 20
      });
      g.rotateX(Math.PI / 2);
      return g;
    };

    const cornerCapSpecs = [
      { x:  cPkX, z:  cPkZ, ry: 0,            xArm: armL, zArm: armS },
      { x: -cPkX, z: -cPkZ, ry: Math.PI,      xArm: armL, zArm: armS },
      { x:  cPkX, z: -cPkZ, ry: Math.PI / 2,  xArm: armS, zArm: armL },
      { x: -cPkX, z:  cPkZ, ry: -Math.PI / 2, xArm: armS, zArm: armL }
    ];
    cornerCapSpecs.forEach(({ x, z, ry, xArm, zArm }) => {
      addPart(buckets.champagneMetal, buildCornerCapGeo(xArm, zArm), x, fH + 0.0005, z, 0, ry, 0);
    });

    const sPkZ = HALF_D + 0.016;
    const sIn = (HALF_D + cushT + 0.001) - sPkZ;
    const sOut = oD / 2 - sPkZ;
    const sR = POCKET_R_SIDE + 0.0125;
    const sCut = Math.sqrt(Math.max(0.0001, sR * sR - sIn * sIn));
    const sHalfW = Math.max(0.078, sCut + 0.007);
    const sa1 = Math.atan2(sIn, -sCut);
    const sa2 = Math.atan2(sIn, sCut);

    [
      { z:  sPkZ, ry: 0 },
      { z: -sPkZ, ry: Math.PI }
    ].forEach(({ z, ry }) => {
      const sShape = new THREE.Shape();
      sShape.moveTo(sHalfW, sOut);
      sShape.lineTo(-sHalfW, sOut);
      sShape.lineTo(-sHalfW, sIn);
      sShape.lineTo(-sCut, sIn);
      sShape.absarc(0, 0, sR, sa1, sa2, true);
      sShape.lineTo(sCut, sIn);
      sShape.lineTo(sHalfW, sIn);
      sShape.closePath();

      const sGeo = new THREE.ExtrudeGeometry(sShape, {
        depth: fH - 0.003,
        bevelEnabled: true,
        bevelThickness: 0.0025,
        bevelSize: 0.0025,
        bevelSegments: 2,
        curveSegments: 20
      });
      sGeo.rotateX(Math.PI / 2);
      addPart(buckets.champagneMetal, sGeo, 0, fH + 0.0005, z, 0, ry, 0);
    });

    const apronW = oW - 0.09, apronD = oD - 0.09;
    addPart(buckets.champagneMetal, new THREE.BoxGeometry(apronW, 0.165, apronD), 0, -0.115, 0);
    addPart(buckets.darkCharcoal, new THREE.BoxGeometry(oW - 0.03, 0.026, oD - 0.03), 0, -0.015, 0);
    addPart(buckets.darkCharcoal, new THREE.BoxGeometry(apronW + 0.026, 0.026, apronD + 0.026), 0, -0.205, 0);

    [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
      addPart(buckets.darkCharcoal, new THREE.BoxGeometry(0.062, 0.185, 0.062), sx * (apronW / 2 - 0.016), -0.115, sz * (apronD / 2 - 0.016));
      const legX = sx * (apronW / 2 - 0.11);
      const legZ = sz * (apronD / 2 - 0.11);
      addPart(buckets.champagneMetal, new THREE.BoxGeometry(0.115, 0.49, 0.115), legX, -0.46, legZ);
      addPart(buckets.darkCharcoal, new THREE.BoxGeometry(0.128, 0.035, 0.128), legX, -0.712, legZ);
    }));

    const champagneMesh = new THREE.Mesh(mergeStaticGeometries(buckets.champagneMetal), champagneMetalMat);
    champagneMesh.castShadow = true;
    champagneMesh.receiveShadow = true;
    tableGroup.add(champagneMesh);

    const charcoalMesh = new THREE.Mesh(mergeStaticGeometries(buckets.darkCharcoal), darkCharcoalMat);
    charcoalMesh.castShadow = true;
    charcoalMesh.receiveShadow = true;
    tableGroup.add(charcoalMesh);

    const leatherMat = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.72, metalness: 0.15 });
    const pitBlackMat = new THREE.MeshBasicMaterial({ color: 0x050506 });

    POCKETS.forEach(p => {
      const linerGeo = new THREE.CylinderGeometry(p.r + 0.011, p.r + 0.010, 0.095, 24, 1, true);
      const idx = linerGeo.index.array;
      for (let i = 0; i < idx.length; i += 3) {
        const tmp = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = tmp;
      }
      linerGeo.computeVertexNormals();
      addPart(buckets.leather, linerGeo, p.x, 0.004, p.z);

      addPart(buckets.leather, new THREE.RingGeometry(p.r, p.r + 0.012, 24), p.x, fH + 0.0033, p.z, -Math.PI / 2, 0, 0);
      addPart(buckets.leather, new THREE.RingGeometry(p.r, p.r + 0.013, 24), p.x, 0.0018, p.z, -Math.PI / 2, 0, 0);

      addPart(buckets.pitBlack, new THREE.CircleGeometry(p.r + 0.011, 24), p.x, -0.055, p.z, -Math.PI / 2, 0, 0);
      addPart(buckets.pitBlack, new THREE.CircleGeometry(p.r, 24), p.x, 0.0010, p.z, -Math.PI / 2, 0, 0);
    });

    tableGroup.add(new THREE.Mesh(mergeStaticGeometries(buckets.leather), leatherMat));
    tableGroup.add(new THREE.Mesh(mergeStaticGeometries(buckets.pitBlack), pitBlackMat));

    const dShape = new THREE.Shape();
    dShape.moveTo(0, 0.0075);
    dShape.lineTo(0.0042, 0);
    dShape.lineTo(0, -0.0075);
    dShape.lineTo(-0.0042, 0);
    dShape.closePath();

    const diamondGeo = new THREE.ExtrudeGeometry(dShape, { depth: 0.0014, bevelEnabled: false });
    diamondGeo.rotateX(-Math.PI / 2);

    const diamondMat = new THREE.MeshStandardMaterial({
      color: 0xeae6dc,
      roughness: 0.24,
      metalness: 0.65
    });

    const diamondCoords = [];
    const stepGrid = TABLE_W / 8;
    const longSightZ = HALF_D + cushT + 0.001 + topRailW * 0.5;
    [-1, 1].forEach(sz => {
      [-3, -2, -1, 1, 2, 3].forEach(m => {
        diamondCoords.push({ x: m * stepGrid, z: sz * longSightZ, rotY: 0 });
      });
    });
    const shortSightX = HALF_W + cushT + 0.001 + topRailW * 0.5;
    [-1, 1].forEach(sx => {
      [-1, 0, 1].forEach(m => {
        diamondCoords.push({ x: sx * shortSightX, z: m * stepGrid, rotY: Math.PI / 2 });
      });
    });

    const diamondInst = new THREE.InstancedMesh(diamondGeo, diamondMat, diamondCoords.length);
    diamondCoords.forEach((dc, idx) => {
      tmpObj.position.set(dc.x, fH - 0.0005, dc.z);
      tmpObj.rotation.set(0, dc.rotY, 0);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      diamondInst.setMatrixAt(idx, tmpObj.matrix);
    });
    diamondInst.instanceMatrix.needsUpdate = true;
    diamondInst.receiveShadow = true;
    tableGroup.add(diamondInst);

    const deckMaps = createWoodMaps('#472b19', 10, 6, 6);
    const floorAlphaTex = makeCanvasTex(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.24, w * 0.5, h * 0.5, w * 0.5);
      g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
      g.addColorStop(0.76, 'rgba(255,255,255,0.94)');
      g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }, 1, 1, false);

    const immediateFloor = new THREE.Mesh(
      new THREE.CircleGeometry(5.4, 32),
      new THREE.MeshStandardMaterial({
        map: deckMaps.map,
        bumpMap: deckMaps.bumpMap,
        bumpScale: 0.002,
        alphaMap: floorAlphaTex,
        transparent: true,
        roughness: 0.76,
        metalness: 0.03
      })
    );
    immediateFloor.rotation.x = -Math.PI / 2;
    immediateFloor.position.y = -0.73;
    immediateFloor.receiveShadow = true;
    tableGroup.add(immediateFloor);

    const darkBronzeMat = new THREE.MeshStandardMaterial({ color: 0x332215, roughness: 0.34, metalness: 0.76 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc99c52, roughness: 0.28, metalness: 0.84 });
    const shadeOuterMat = new THREE.MeshStandardMaterial({ color: 0x261a11, roughness: 0.38, metalness: 0.50 });
    const diffuserMat = new THREE.MeshBasicMaterial({ color: 0xfff1d4 });

    addPart(buckets.darkBronze, new THREE.BoxGeometry(1.16, 0.045, 0.36), 0, 1.525, 0);
    addPart(buckets.darkBronze, new THREE.BoxGeometry(1.48, 0.028, 0.58), 0, 1.288, 0);
    [-0.44, 0.44].forEach(rx => {
      addPart(buckets.darkBronze, new THREE.CylinderGeometry(0.018, 0.022, 0.032, 10), rx, 1.555, 0);
      addPart(buckets.darkBronze, new THREE.CylinderGeometry(0.036, 0.026, 0.035, 10), rx, 2.26, 0);
      addPart(buckets.brass, new THREE.CylinderGeometry(0.0085, 0.0085, 0.76, 8), rx, 1.90, 0);
    });
    addPart(buckets.brass, new THREE.BoxGeometry(1.20, 0.016, 0.40), 0, 1.502, 0);
    addPart(buckets.brass, new THREE.BoxGeometry(1.49, 0.010, 0.59), 0, 1.304, 0);

    const shadeBody = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.43, 0.21, 4), shadeOuterMat);
    shadeBody.rotation.y = Math.PI / 4;
    shadeBody.scale.set(2.38, 1.0, 0.90);
    shadeBody.position.set(0, 1.395, 0);
    tableGroup.add(shadeBody);

    const diffuserPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.38, 0.48), diffuserMat);
    diffuserPanel.rotation.x = Math.PI / 2;
    diffuserPanel.position.set(0, 1.273, 0);
    tableGroup.add(diffuserPanel);

    tableGroup.add(new THREE.Mesh(mergeStaticGeometries(buckets.darkBronze), darkBronzeMat));
    tableGroup.add(new THREE.Mesh(mergeStaticGeometries(buckets.brass), brassMat));

    scene.add(tableGroup);
  })();

  // ==========================================================================
  // 9. BOLAS DE RESINA FENÓLICA, SOMBRAS INSTANCIADAS Y TACO FUSIONADO
  // ==========================================================================
  const balls = [];
  const ballsGroup = new THREE.Group();
  const ballGeo = new THREE.SphereGeometry(BALL_R, 24, 18);

  const contactShadowGeo = new THREE.PlaneGeometry(BALL_DIAM * 1.48, BALL_DIAM * 1.48);
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    depthWrite: false
  });
  const contactShadowInst = new THREE.InstancedMesh(contactShadowGeo, contactShadowMat, 16);
  contactShadowInst.renderOrder = 1;
  scene.add(contactShadowInst);

  const _shadowDummy = new THREE.Object3D();

  for (let num = 0; num <= 15; num++) {
    const ballMat = new THREE.MeshPhysicalMaterial({
      map: makeBallTex(num),
      roughness: 0.06,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.035,
      envMapIntensity: 1.05
    });
    const mesh = new THREE.Mesh(ballGeo, ballMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    ballsGroup.add(mesh);

    balls.push({
      num, mesh,
      x: 0, y: BALL_R, z: 0,
      prevX: 0, prevY: BALL_R, prevZ: 0,
      vx: 0, vy: 0, vz: 0,
      wx: 0, wy: 0, wz: 0,
      pocketed: false, falling: false, pocketTarget: null
    });
  }
  scene.add(ballsGroup);

  const cueSpinDot3D = new THREE.Mesh(
    new THREE.CircleGeometry(BALL_R * 0.16, 12),
    new THREE.MeshBasicMaterial({ color: 0xef4444 })
  );
  scene.add(cueSpinDot3D);

  const cueGroup = new THREE.Group();
  cueGroup.rotation.order = 'YXZ';
  (() => {
    const mapleShaftTex = makeCanvasTex(64, 256, (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0.0, '#f4e0c2');
      grad.addColorStop(0.55, '#ecc898');
      grad.addColorStop(1.0, '#dcab71');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 16; i++) {
        const x = (i / 16) * w;
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(130, 82, 38, 0.07)' : 'rgba(255, 240, 215, 0.08)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        for (let y = 0; y <= h; y += 64) {
          ctx.lineTo(x + Math.sin(y * 0.03 + i) * 1.5, y);
        }
        ctx.stroke();
      }
    }, 1, 1, true);

    const linenGripTex = makeCanvasTex(64, 64, (ctx, w, h) => {
      ctx.fillStyle = '#1b1613';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 3) {
        ctx.fillStyle = (y % 6 === 0) ? 'rgba(215, 198, 175, 0.16)' : 'rgba(10, 8, 6, 0.45)';
        ctx.fillRect(0, y, w, 1.5);
      }
    }, 2, 4, true);

    const cueBuckets = {
      tip: [], ferrule: [], shaft: [], black: [], joint: [], butt: [], grip: []
    };
    const tmpC = new THREE.Object3D();
    const addCuePart = (bucket, rTop, rBot, len, segs, zPos) => {
      const geo = new THREE.CylinderGeometry(rTop, rBot, len, segs);
      tmpC.position.set(0, 0, zPos);
      tmpC.rotation.set(Math.PI / 2, 0, 0);
      tmpC.updateMatrix();
      bucket.push({ geometry: geo, matrix: tmpC.matrix.clone() });
    };

    addCuePart(cueBuckets.tip,     0.0056, 0.0060, 0.006, 10, 0.046);
    addCuePart(cueBuckets.ferrule, 0.0060, 0.0063, 0.024, 10, 0.061);
    addCuePart(cueBuckets.shaft,   0.0063, 0.0108, 0.70,  12, 0.423);
    addCuePart(cueBuckets.black,   0.0108, 0.0110, 0.006, 12, 0.776);
    addCuePart(cueBuckets.joint,   0.0110, 0.0113, 0.022, 12, 0.790);
    addCuePart(cueBuckets.black,   0.0113, 0.0115, 0.006, 12, 0.804);
    addCuePart(cueBuckets.butt,    0.0115, 0.0130, 0.22,  12, 0.917);
    addCuePart(cueBuckets.grip,    0.0130, 0.0146, 0.31,  12, 1.182);
    addCuePart(cueBuckets.butt,    0.0146, 0.0155, 0.14,  12, 1.407);
    addCuePart(cueBuckets.black,   0.0155, 0.0145, 0.018, 10, 1.486);

    const cueSpecs = [
      { key: 'tip',     mat: new THREE.MeshLambertMaterial({ color: 0x1d63b8 }) },
      { key: 'ferrule', mat: new THREE.MeshLambertMaterial({ color: 0xf7f5ee }) },
      { key: 'shaft',   mat: new THREE.MeshStandardMaterial({ map: mapleShaftTex, roughness: 0.26, metalness: 0.06 }) },
      { key: 'black',   mat: new THREE.MeshLambertMaterial({ color: 0x121215 }) },
      { key: 'joint',   mat: new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.22, metalness: 0.88 }) },
      { key: 'butt',    mat: new THREE.MeshStandardMaterial({ color: 0x3b2112, roughness: 0.24, metalness: 0.08 }) },
      { key: 'grip',    mat: new THREE.MeshLambertMaterial({ map: linenGripTex }) }
    ];

    cueSpecs.forEach(({ key, mat }) => {
      const mesh = new THREE.Mesh(mergeStaticGeometries(cueBuckets[key]), mat);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      cueGroup.add(mesh);
    });
  })();
  scene.add(cueGroup);

  // ==========================================================================
  // 10. SISTEMA DE APUNTADO (CONTORNO EN BOLA OBJETIVO + ARO + CORREDOR)
  // ==========================================================================
  const corridorGeo = new THREE.PlaneGeometry(BALL_DIAM, 1.0);
  corridorGeo.rotateX(-Math.PI / 2);
  corridorGeo.translate(0, 0, 0.5);
  const guideBeamMat = new THREE.MeshBasicMaterial({
    map: railCorridorTex,
    color: 0xffffff,
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const guideBeam = new THREE.Mesh(corridorGeo, guideBeamMat);
  guideBeam.renderOrder = 2;
  scene.add(guideBeam);

  const ghostGroup = new THREE.Group();

  const ghostBaseRingMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const ghostBaseRing = new THREE.Mesh(
    new THREE.RingGeometry(BALL_R * 0.90, BALL_R * 1.04, 40),
    ghostBaseRingMat
  );
  ghostBaseRing.rotation.x = -Math.PI / 2;
  ghostBaseRing.renderOrder = 3;
  ghostGroup.add(ghostBaseRing);

  const ghostBaseDiscMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.16,
    depthWrite: false
  });
  const ghostBaseDisc = new THREE.Mesh(
    new THREE.CircleGeometry(BALL_R * 0.90, 40),
    ghostBaseDiscMat
  );
  ghostBaseDisc.rotation.x = -Math.PI / 2;
  ghostBaseDisc.position.y = -0.0001;
  ghostBaseDisc.renderOrder = 3;
  ghostGroup.add(ghostBaseDisc);

  scene.add(ghostGroup);

  const targetHighlightGroup = new THREE.Group();

  const targetFrontRimMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uOpacity: { value: 1.0 }
    },
    vertexShader: /* glsl */`
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float rim = pow(1.0 - ndotv, 2.2);
        float alpha = (0.04 + rim * 0.88) * uOpacity;
        gl_FragColor = vec4(vec3(1.65), alpha);
      }
    `
  });

  const targetFrontShell = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_R * 1.012, 24, 18),
    targetFrontRimMat
  );
  targetFrontShell.renderOrder = 5;
  targetHighlightGroup.add(targetFrontShell);

  const targetBackHaloMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uOpacity: { value: 1.0 }
    },
    vertexShader: /* glsl */`
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float ndotv = dot(N, V);
        float halo = pow(clamp(-ndotv / 0.40, 0.0, 1.0), 1.3);
        gl_FragColor = vec4(vec3(1.65), halo * 0.85 * uOpacity);
      }
    `
  });

  const targetBackHalo = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_R * 1.08, 24, 18),
    targetBackHaloMat
  );
  targetBackHalo.renderOrder = 4;
  targetHighlightGroup.add(targetBackHalo);

  const targetFloorRing = new THREE.Mesh(
    new THREE.RingGeometry(BALL_R * 0.92, BALL_R * 1.06, 40),
    ghostBaseRingMat
  );
  targetFloorRing.rotation.x = -Math.PI / 2;
  targetFloorRing.position.y = -BALL_R + 0.0026;
  targetFloorRing.renderOrder = 3;
  targetHighlightGroup.add(targetFloorRing);

  const targetFloorDisc = new THREE.Mesh(
    new THREE.CircleGeometry(BALL_R * 0.92, 40),
    ghostBaseDiscMat
  );
  targetFloorDisc.rotation.x = -Math.PI / 2;
  targetFloorDisc.position.y = -BALL_R + 0.0025;
  targetFloorDisc.renderOrder = 3;
  targetHighlightGroup.add(targetFloorDisc);

  targetHighlightGroup.visible = false;
  scene.add(targetHighlightGroup);

  const cutBeamGeo = new THREE.PlaneGeometry(BALL_R * 0.72, 1.0);
  cutBeamGeo.rotateX(-Math.PI / 2);
  cutBeamGeo.translate(0, 0, 0.5);

  const targetDirLineMat = new THREE.MeshBasicMaterial({
    map: cutLineTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const targetDirLine = new THREE.Mesh(cutBeamGeo, targetDirLineMat);
  targetDirLine.renderOrder = 3;
  scene.add(targetDirLine);

  const cushionBounceLineMat = new THREE.MeshBasicMaterial({
    map: cutLineTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const cushionBounceLine = new THREE.Mesh(cutBeamGeo, cushionBounceLineMat);
  cushionBounceLine.renderOrder = 3;
  scene.add(cushionBounceLine);

  // ==========================================================================
  // 11. ESTADO Y REGLAS DEL JUEGO
  // ==========================================================================
  const state = {
    phase: 'AIMING',
    currentPlayer: 1,
    vsCPU: false,
    groups: { 1: null, 2: null },
    shots: { 1: 0, 2: 0 },
    fouls: { 1: 0, 2: 0 },
    isBreakShot: true,
    aimAngle: 0,
    shotYaw: 0,
    power: 0,
    isCharging: false,
    spinX: 0,
    spinY: 0,
    cameraMode: 'AIM',
    dramaticBall: null,
    dramaticTarget: null,
    dramaticHoldTimer: 0,
    orbitYaw: 0,
    turnPocketed: [],
    firstHitBall: null,
    cuePocketed: false,
    eightPocketed: false
  };

  // Variables suavizadas para interacción y animación fluida
  let visualAimAngle = 0;
  let visualPower = 0;
  let visualSpinX = 0;
  let visualSpinY = 0;
  const inputVel = { aim: 0, power: 0, spinX: 0, spinY: 0 };

  const cueStrikeAnim = {
    active: false,
    t: 0,
    dur: 0.20,
    startPb: 0,
    angle: 0,
    spinX: 0,
    spinY: 0,
    cueX: 0,
    cueZ: 0
  };

  let aimGuideAlpha = 1.0;
  let hasTargetHit = false;
  let hasWallBounce = false;
  let lastPowerUIPct = -1;
  const predResult = { hit: null, nx: 0, nz: 0 };

  function updateBallRenderTransform(b, x, y, z) {
    if (b.pocketed) {
      b.mesh.visible = false;
      _shadowDummy.position.set(0, -10, 0);
      _shadowDummy.scale.setScalar(0.001);
      _shadowDummy.updateMatrix();
      contactShadowInst.setMatrixAt(b.num, _shadowDummy.matrix);
      contactShadowInst.instanceMatrix.needsUpdate = true;
      return;
    }

    b.mesh.visible = true;
    b.mesh.position.set(x, y, z);

    if (b.falling) {
      if (y > -0.015) {
        const s = Math.max(0.01, (y + 0.015) / (BALL_R + 0.015));
        _shadowDummy.position.set(x, 0.0006, z);
        _shadowDummy.scale.setScalar(s);
      } else {
        _shadowDummy.position.set(0, -10, 0);
        _shadowDummy.scale.setScalar(0.001);
      }
    } else {
      _shadowDummy.position.set(x, 0.0006, z);
      _shadowDummy.scale.setScalar(1);
    }
    _shadowDummy.updateMatrix();
    contactShadowInst.setMatrixAt(b.num, _shadowDummy.matrix);
    contactShadowInst.instanceMatrix.needsUpdate = true;
  }

  function syncBallVisuals(b) {
    updateBallRenderTransform(b, b.x, b.y, b.z);
  }

  function resetBall(b, x, z) {
    b.x = b.prevX = x;
    b.y = b.prevY = BALL_R;
    b.z = b.prevZ = z;
    b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0;
    b.pocketed = b.falling = false;
    b.pocketTarget = null;
  }

  let cpuTimer = null;
  let lDown = false, rDown = false;
  let physicsAccum = 0;
  let chargeDir = 1;

  function cancelPendingCPU() {
    if (cpuTimer !== null) {
      clearTimeout(cpuTimer);
      cpuTimer = null;
    }
  }

  function isCueSpotClear(x, z, pad = 0.002) {
    const minD = BALL_DIAM + pad;
    const minDSq = minD * minD;
    for (let i = 1; i < balls.length; i++) {
      const b = balls[i];
      if (b.pocketed || b.falling) continue;
      const dx = x - b.x, dz = z - b.z;
      if (dx * dx + dz * dz < minDSq) return false;
    }
    return true;
  }

  function findClearCueSpot(prefX, prefZ, maxX = HALF_W - BALL_R * 1.25) {
    const minX = -HALF_W + BALL_R * 1.25;
    const minZ = -HALF_D + BALL_R * 1.25;
    const maxZ =  HALF_D - BALL_R * 1.25;
    const cx = Math.max(minX, Math.min(maxX, prefX));
    const cz = Math.max(minZ, Math.min(maxZ, prefZ));
    if (isCueSpotClear(cx, cz)) return { x: cx, z: cz };

    for (let r = 0.04; r <= 0.65; r += 0.04) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const tx = Math.max(minX, Math.min(maxX, cx + Math.cos(a) * r));
        const tz = Math.max(minZ, Math.min(maxZ, cz + Math.sin(a) * r));
        if (isCueSpotClear(tx, tz)) return { x: tx, z: tz };
      }
    }
    return { x: cx, z: cz };
  }

  function resetRack() {
    cancelPendingCPU();
    Object.assign(state, {
      phase: 'AIMING',
      currentPlayer: 1,
      groups: { 1: null, 2: null },
      shots: { 1: 0, 2: 0 },
      fouls: { 1: 0, 2: 0 },
      isBreakShot: true,
      aimAngle: 0,
      shotYaw: 0,
      power: 0,
      isCharging: false,
      spinX: 0,
      spinY: 0,
      cameraMode: 'AIM',
      dramaticBall: null,
      dramaticTarget: null,
      dramaticHoldTimer: 0,
      orbitYaw: 0,
      turnPocketed: [],
      firstHitBall: null,
      cuePocketed: false,
      eightPocketed: false
    });
    lDown = false;
    rDown = false;
    chargeDir = 1;
    physicsAccum = 0;
    visualAimAngle = 0;
    visualPower = 0;
    visualSpinX = 0;
    visualSpinY = 0;
    inputVel.aim = inputVel.power = inputVel.spinX = inputVel.spinY = 0;
    cueStrikeAnim.active = false;
    aimGuideAlpha = 0.0;
    shadowsDirty = true;
    _aimCache.valid = false;
    updatePowerRingUI(0);
    updateSpinDialUI();

    resetBall(balls[0], -HALF_W * 0.5, 0);
    balls[0].mesh.quaternion.identity();
    syncBallVisuals(balls[0]);

    const order = [1, 9, 2, 3, 8, 10, 11, 4, 12, 5, 6, 13, 14, 7, 15];
    const apexX = HALF_W * 0.48, sp = BALL_R * 2.015, stepX = sp * Math.cos(Math.PI / 6);
    let k = 0;
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c <= r; c++) {
        const b = balls[order[k++]];
        resetBall(b, apexX + r * stepX, (c - r / 2) * sp);
        b.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        syncBallVisuals(b);
      }
    }
    syncAimVisuals(visualAimAngle, visualPower, visualSpinX, visualSpinY);
    snapCamera();
    if (DOM.victoryOverlay) DOM.victoryOverlay.classList.add('hidden');
    updateHUD();
  }

  // ==========================================================================
  // 12. MOTOR DE FÍSICA DE CUERPOS RÍGIDOS 3D (FIXED-TIMESTEP + EARLY-OUT)
  // ==========================================================================
  const _omegaAxis = new THREE.Vector3();
  const _deltaQuat = new THREE.Quaternion();

  function isInPocketMouth(x, z) {
    for (let p = 0; p < POCKETS.length; p++) {
      const pk = POCKETS[p], dx = x - pk.x, dz = z - pk.z;
      if (dx * dx + dz * dz < pk.r * pk.r) return pk;
    }
    return null;
  }

  function cushionRest(vn) {
    return 0.78 - 0.06 * Math.min(1, vn / MAX_SHOT_SPEED);
  }

  function bounceStraightCushion(b, nx, nz) {
    const vn = b.vx * nx + b.vz * nz;
    if (vn >= 0) return;
    const tx = -nz, tz = nx;
    const vt = b.vx * tx + b.vz * tz;
    const imp = Math.abs(vn);
    const newVn = -vn * cushionRest(imp);
    const spinThrow = -b.wy * BALL_R * 0.34;
    const newVt = vt * (1 - CUSHION_TANGENT_LOSS) + spinThrow;

    b.vx = newVn * nx + newVt * tx;
    b.vz = newVn * nz + newVt * tz;
    b.wy = b.wy * 0.55 - (vt / BALL_R) * 0.15;
    b.wx *= 0.85; b.wz *= 0.85;
    if (imp > 0.2) playTone(112, 40, 0.08, Math.min(0.45, imp / 10));
  }

  function stepPhysicsFixed(tickDt) {
    const dt = tickDt / SUBSTEPS_PER_TICK;
    let moving = false;
    const minX = -HALF_W + BALL_R, maxX = HALF_W - BALL_R;
    const minZ = -HALF_D + BALL_R, maxZ = HALF_D - BALL_R;
    const minJawD = BALL_R + JAW_R, minJawDSq = minJawD * minJawD;
    const safeZoneX = HALF_W - 0.12;
    const safeZoneZ = HALF_D - 0.12;

    for (let s = 0; s < SUBSTEPS_PER_TICK; s++) {
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (b.pocketed) continue;

        if (b.falling) {
          b.vy -= GRAVITY * dt;
          b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
          if (b.pocketTarget) {
            const dx = b.x - b.pocketTarget.x, dz = b.z - b.pocketTarget.z;
            const d = Math.hypot(dx, dz);
            const fallT = Math.max(0, Math.min(1, (BALL_R - b.y) / BALL_R));
            const innerR = Math.max(0.005, b.pocketTarget.r - BALL_R * 0.65);
            const maxR = b.pocketTarget.dropR + (innerR - b.pocketTarget.dropR) * fallT;
            if (d > maxR) {
              const nx = dx / d, nz = dz / d;
              b.x = b.pocketTarget.x + nx * maxR;
              b.z = b.pocketTarget.z + nz * maxR;
              const vn = b.vx * nx + b.vz * nz;
              if (vn > 0) { b.vx -= 1.4 * vn * nx; b.vz -= 1.4 * vn * nz; }
            }
          }
          const wMag = Math.hypot(b.wx, b.wy, b.wz);
          if (wMag > 1e-5) {
            const invW = 1 / wMag;
            _omegaAxis.set(b.wx * invW, b.wy * invW, b.wz * invW);
            _deltaQuat.setFromAxisAngle(_omegaAxis, wMag * dt);
            b.mesh.quaternion.premultiply(_deltaQuat);
          }
          if (b.y <= -0.075) b.pocketed = true;
          else moving = true;
          continue;
        }

        // Salto rápido si la bola está completamente en reposo
        if (b.vx === 0 && b.vz === 0 && b.wx === 0 && b.wy === 0 && b.wz === 0) continue;

        b.x += b.vx * dt;
        b.z += b.vz * dt;

        const wMag = Math.hypot(b.wx, b.wy, b.wz);
        if (wMag > 1e-5) {
          const invW = 1 / wMag;
          _omegaAxis.set(b.wx * invW, b.wy * invW, b.wz * invW);
          _deltaQuat.setFromAxisAngle(_omegaAxis, wMag * dt);
          b.mesh.quaternion.premultiply(_deltaQuat);
        }

        const vcx = b.vx + b.wz * BALL_R;
        const vcz = b.vz - b.wx * BALL_R;
        const vcMag = Math.hypot(vcx, vcz);
        const spd = Math.hypot(b.vx, b.vz);

        if (vcMag > SLIDE_EPS) {
          const ux = vcx / vcMag, uz = vcz / vcMag;
          const dv = Math.min(MU_SLIDE * GRAVITY * dt, vcMag / 3.5);
          b.vx -= ux * dv;
          b.vz -= uz * dv;
          const dw = (2.5 * dv) / BALL_R;
          b.wz -= ux * dw;
          b.wx += uz * dw;

          if (Math.abs(b.wy) > 0.2 && spd > 0.12) {
            const sw = MU_SLIDE * GRAVITY * Math.sin(CUE_ELEV_RAD) * (b.wy * BALL_R * 0.22);
            const dx = b.vx / spd, dz = b.vz / spd;
            b.vx += -dz * sw * dt;
            b.vz +=  dx * sw * dt;
          }
        } else if (spd > 0) {
          let decel = MU_ROLL * GRAVITY;
          if (spd < LOW_SPEED_THRESH) {
            const t = 1 - spd / LOW_SPEED_THRESH;
            decel += 0.42 * t * t;
          }
          const nSpd = Math.max(0, spd - decel * dt);
          if (nSpd < STOP_SPEED && Math.abs(b.wy) < 0.25) {
            b.vx = b.vz = b.wx = b.wy = b.wz = 0;
          } else if (nSpd > 0) {
            const k = nSpd / spd;
            b.vx *= k; b.vz *= k;
            b.wx = b.vz / BALL_R;
            b.wz = -b.vx / BALL_R;
          } else {
            b.vx = b.vz = b.wx = b.wz = 0;
          }
        }

        if (Math.abs(b.wy) > 0) {
          const dec = MU_SPIN_Y * (GRAVITY / BALL_R) * dt;
          b.wy = Math.abs(b.wy) <= dec ? 0 : b.wy - Math.sign(b.wy) * dec;
        }

        if (Math.hypot(b.vx, b.vz) > STOP_SPEED || Math.hypot(b.wx, b.wy, b.wz) > 0.25) {
          moving = true;
        }
      }

      // Colisiones entre bolas
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (a.pocketed || a.falling) continue;
        const aStill = a.vx === 0 && a.vz === 0;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (b.pocketed || b.falling) continue;
          if (aStill && b.vx === 0 && b.vz === 0) continue;

          const dx = b.x - a.x, dz = b.z - a.z;
          if (Math.abs(dx) >= BALL_DIAM || Math.abs(dz) >= BALL_DIAM) continue;
          const dSq = dx * dx + dz * dz;

          if (dSq > 1e-10 && dSq < BALL_DIAM_SQ) {
            if (a.num === 0 && state.firstHitBall === null) state.firstHitBall = b.num;
            if (b.num === 0 && state.firstHitBall === null) state.firstHitBall = a.num;

            const d = Math.sqrt(dSq), nx = dx / d, nz = dz / d;
            const ov = (BALL_DIAM - d) * 0.5;
            a.x -= nx * ov; a.z -= nz * ov;
            b.x += nx * ov; b.z += nz * ov;

            const tx = -nz, tz = nx;
            const vAn = a.vx * nx + a.vz * nz, vAt = a.vx * tx + a.vz * tz;
            const vBn = b.vx * nx + b.vz * nz, vBt = b.vx * tx + b.vz * tz;
            const relVn = vBn - vAn;

            if (relVn < 0) {
              const impN = -(1 + BALL_REST) * relVn * 0.5;
              const nVAn = vAn - impN, nVBn = vBn + impN;
              const throwImp = COLLISION_THROW * ((vAt - vBt) - (a.wy + b.wy) * BALL_R * 0.175);
              const nVAt = vAt - throwImp, nVBt = vBt + throwImp;

              a.vx = nVAn * nx + nVAt * tx; a.vz = nVAn * nz + nVAt * tz;
              b.vx = nVBn * nx + nVBt * tx; b.vz = nVBn * nz + nVBt * tz;

              const dWy = (a.wy - b.wy) * COLLISION_THROW;
              a.wy -= dWy; b.wy += dWy;

              moving = true;
              if (Math.abs(relVn) > 0.12) {
                playTone(2500 + Math.random() * 350, 760, 0.032, Math.min(0.65, Math.abs(relVn) / 7));
              }
            }
          }
        }
      }

      // Colisiones con bandas, mordazas y troneras (con broad-phase perimetral)
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (b.pocketed || b.falling) continue;
        if (b.vx === 0 && b.vz === 0) continue;
        if (Math.abs(b.x) < safeZoneX && Math.abs(b.z) < safeZoneZ) continue;

        for (let j = 0; j < POCKET_JAWS.length; j++) {
          const jaw = POCKET_JAWS[j], dx = b.x - jaw.x, dz = b.z - jaw.z, dSq = dx * dx + dz * dz;
          if (dSq > 1e-10 && dSq < minJawDSq) {
            const d = Math.sqrt(dSq), nx = dx / d, nz = dz / d;
            b.x = jaw.x + nx * minJawD; b.z = jaw.z + nz * minJawD;
            const vn = b.vx * nx + b.vz * nz;
            if (vn < 0) {
              const tx = -nz, tz = nx, vt = b.vx * tx + b.vz * tz;
              const nVn = -vn * cushionRest(Math.abs(vn));
              const nVt = vt * (1 - CUSHION_TANGENT_LOSS) - b.wy * BALL_R * 0.18;
              b.vx = nVn * nx + nVt * tx; b.vz = nVn * nz + nVt * tz;
              b.wy *= 0.65;
            }
          }
        }

        const mouthPk = isInPocketMouth(b.x, b.z);
        if (!mouthPk) {
          if (b.x < minX) { b.x = minX; bounceStraightCushion(b, 1, 0); }
          else if (b.x > maxX) { b.x = maxX; bounceStraightCushion(b, -1, 0); }
          if (b.z < minZ) { b.z = minZ; bounceStraightCushion(b, 0, 1); }
          else if (b.z > maxZ) { b.z = maxZ; bounceStraightCushion(b, 0, -1); }
        } else {
          b.vx += (mouthPk.x - b.x) * 3.8 * dt;
          b.vz += (mouthPk.z - b.z) * 3.8 * dt;
        }

        for (let p = 0; p < POCKETS.length; p++) {
          const pk = POCKETS[p], dx = b.x - pk.x, dz = b.z - pk.z;
          if (dx * dx + dz * dz < pk.dropR * pk.dropR) {
            b.falling = true; b.pocketTarget = pk; b.vy = -0.15;
            b.vx = b.vx * 0.65 + (pk.x - b.x) * 1.4;
            b.vz = b.vz * 0.65 + (pk.z - b.z) * 1.4;
            playTone(145, 46, 0.22, 0.4, 'sawtooth');
            if (b.num === 0) state.cuePocketed = true;
            else if (b.num === 8) state.eightPocketed = true;
            else state.turnPocketed.push(b.num);
            if (state.cameraMode === 'DRAMATIC_8' && state.dramaticBall === b) {
              state.dramaticHoldTimer = 0.65;
            }
            sendHapticToControllers([55]);
            updateHUD();
            moving = true;
            break;
          }
        }
      }
    }

    return moving;
  }

  // ==========================================================================
  // 13. REGLAS DE TURNO Y PREDICCIÓN SWEPT SPHERE (2R)
  // ==========================================================================
  function countRemaining(player) {
    const grp = state.groups[player];
    if (!grp) return 7;
    let c = 0;
    for (let i = 1; i <= 15; i++) {
      if (i !== 8 && !balls[i].pocketed && ((grp === 'SOLIDS' && i <= 7) || (grp === 'STRIPES' && i >= 9))) c++;
    }
    return c;
  }

  function evaluateTurnEnd() {
    const p = state.currentPlayer, opp = p === 1 ? 2 : 1, myGrp = state.groups[p];

    if (state.eightPocketed) {
      if (countRemaining(p) === 0 && !state.cuePocketed && !state.isBreakShot) endGame(p, 'BOLA 8 EMBOCADA LEGALMENTE');
      else endGame(opp, state.cuePocketed ? 'FALTA AL EMBOCAR LA BOLA 8' : 'BOLA 8 EMBOCADA ANTES DE TIEMPO');
      return;
    }

    let foul = false, reason = '';
    if (state.cuePocketed) { foul = true; reason = 'FALTA: BOLA BLANCA EMBOCADA'; }
    else if (state.firstHitBall === null) { foul = true; reason = 'FALTA: NO SE TOCÓ NINGUNA BOLA'; }
    else if (myGrp === null && state.firstHitBall === 8) {
      foul = true; reason = 'FALTA: TOCASTE LA BOLA 8 EN MESA ABIERTA';
    }
    else if (myGrp !== null) {
      const hitS = state.firstHitBall >= 1 && state.firstHitBall <= 7;
      const hitR = state.firstHitBall >= 9 && state.firstHitBall <= 15;
      if (countRemaining(p) > 0) {
        if ((myGrp === 'SOLIDS' && !hitS) || (myGrp === 'STRIPES' && !hitR)) { foul = true; reason = 'FALTA: BOLA CONTRARIA PRIMERO'; }
      } else if (state.firstHitBall !== 8) { foul = true; reason = 'FALTA: DEBÍAS TOCAR LA BOLA 8'; }
    }

    let scored = false;
    if (!foul && state.turnPocketed.length > 0) {
      if (myGrp === null && !state.isBreakShot) {
        const chosen = state.turnPocketed[0] <= 7 ? 'SOLIDS' : 'STRIPES';
        state.groups[p] = chosen;
        state.groups[opp] = chosen === 'SOLIDS' ? 'STRIPES' : 'SOLIDS';
        const label = p === 1 ? 'JUGADOR 1' : (state.vsCPU ? 'CPU' : 'JUGADOR 2');
        showToast(`${label}: ${chosen === 'SOLIDS' ? 'LISAS (1-7)' : 'RAYADAS (9-15)'}`);
        scored = true;
      } else if (myGrp !== null) {
        scored = state.turnPocketed.some(n => myGrp === 'SOLIDS' ? n <= 7 : n >= 9);
      } else scored = true;
    }

    state.isBreakShot = false;
    state.dramaticBall = null;
    state.dramaticTarget = null;
    state.dramaticHoldTimer = 0;
    state.isCharging = false;
    state.power = 0;
    visualPower = 0;
    inputVel.power = 0;
    lDown = false;
    chargeDir = 1;
    updatePowerRingUI(0);

    if (foul) {
      state.fouls[p]++; state.currentPlayer = opp;
      const spot = findClearCueSpot(-HALF_W * 0.45, 0);
      resetBall(balls[0], spot.x, spot.z);
      syncBallVisuals(balls[0]);
      state.phase = 'BALL_IN_HAND';
      state.cameraMode = 'OVERHEAD';
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      sendHapticToControllers([90, 60, 90]);
      showToast(`${reason} • BOLA EN MANO`);
    } else {
      if (!scored) state.currentPlayer = opp;
      state.phase = 'AIMING';
      state.cameraMode = 'AIM';
      aimAtClosest();
      visualAimAngle = state.aimAngle;
      inputVel.aim = 0;
    }

    state.spinX = state.spinY = 0;
    visualSpinX = visualSpinY = 0;
    shadowsDirty = true;
    syncAimVisuals(visualAimAngle, visualPower, visualSpinX, visualSpinY);
    updateSpinDialUI(); updateHUD();
    cancelPendingCPU();
    if (state.phase !== 'GAME_OVER' && state.vsCPU && state.currentPlayer === 2) {
      cpuTimer = setTimeout(() => { cpuTimer = null; runCPU(); }, 900);
    }
  }

  function endGame(win, reason) {
    state.phase = 'GAME_OVER';
    state.orbitYaw = camYaw;
    state.cameraMode = 'VICTORY_ORBIT';
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    sendHapticToControllers([120, 60, 180]);
    if (DOM.victoryReason) DOM.victoryReason.textContent = reason;
    if (DOM.victoryWinner) DOM.victoryWinner.textContent = `GANADOR: ${win === 1 ? 'JUGADOR 1' : (state.vsCPU ? 'CPU' : 'JUGADOR 2')}`;
    [1, 2].forEach(i => {
      const pDom = DOM.players[i];
      if (!pDom) return;
      if (pDom.sbName) pDom.sbName.textContent = i === 1 ? 'JUGADOR 1' : (state.vsCPU ? 'CPU' : 'JUGADOR 2');
      if (pDom.sbGroup) pDom.sbGroup.textContent = state.groups[i] === 'SOLIDS' ? 'LISAS' : (state.groups[i] === 'STRIPES' ? 'RAYADAS' : 'ABIERTA');
      if (pDom.sbFouls) pDom.sbFouls.textContent = state.fouls[i];
      if (pDom.sbShots) pDom.sbShots.textContent = state.shots[i];
    });
    if (DOM.victoryOverlay) DOM.victoryOverlay.classList.remove('hidden');
    updateHUD();
  }

  function computeAimPrediction(angle) {
    const cue = balls[0];
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);

    const minX = -HALF_W + BALL_R;
    const maxX =  HALF_W - BALL_R;
    const minZ = -HALF_D + BALL_R;
    const maxZ =  HALF_D - BALL_R;

    let tWall = 4.5;
    let wallNx = 0, wallNz = 0;

    if (dx > 1e-6) {
      const tx = (maxX - cue.x) / dx;
      if (tx > 0 && tx < tWall) { tWall = tx; wallNx = -1; wallNz = 0; }
    } else if (dx < -1e-6) {
      const tx = (minX - cue.x) / dx;
      if (tx > 0 && tx < tWall) { tWall = tx; wallNx = 1; wallNz = 0; }
    }

    if (dz > 1e-6) {
      const tz = (maxZ - cue.z) / dz;
      if (tz > 0 && tz < tWall) { tWall = tz; wallNx = 0; wallNz = -1; }
    } else if (dz < -1e-6) {
      const tz = (minZ - cue.z) / dz;
      if (tz > 0 && tz < tWall) { tWall = tz; wallNx = 0; wallNz = 1; }
    }

    let tMin = Math.max(0.005, tWall);
    let hit = null;

    for (let i = 1; i < balls.length; i++) {
      const b = balls[i];
      if (b.pocketed || b.falling) continue;

      const rx = b.x - cue.x;
      const rz = b.z - cue.z;
      const proj = rx * dx + rz * dz;
      if (proj <= 0) continue;

      const perpSq = (rx * rx + rz * rz) - (proj * proj);
      if (perpSq < BALL_DIAM_SQ) {
        const hitDist = proj - Math.sqrt(BALL_DIAM_SQ - perpSq);
        if (hitDist >= -1e-4 && hitDist < tMin) {
          tMin = Math.max(0.001, hitDist);
          hit = b;
        }
      }
    }

    const gx = cue.x + dx * tMin;
    const gz = cue.z + dz * tMin;

    guideBeam.position.set(cue.x, 0.0022, cue.z);
    guideBeam.rotation.y = Math.atan2(dx, dz);
    guideBeam.scale.set(1, 1, Math.max(0.005, tMin));

    ghostGroup.position.set(gx, 0.0024, gz);

    if (hit) {
      const ox = hit.x - gx;
      const oz = hit.z - gz;
      const invLen = 1 / (Math.hypot(ox, oz) || 1);
      const nx = ox * invLen;
      const nz = oz * invLen;

      hasTargetHit = true;
      hasWallBounce = false;

      targetHighlightGroup.visible = true;
      targetHighlightGroup.position.set(hit.x, BALL_R, hit.z);

      targetDirLine.position.set(hit.x, 0.0027, hit.z);
      targetDirLine.rotation.y = Math.atan2(nx, nz);
      targetDirLine.scale.set(1, 1, BALL_R * 6.5);
      predResult.hit = hit;
      predResult.nx = nx;
      predResult.nz = nz;
      return predResult;
    } else {
      hasTargetHit = false;
      targetHighlightGroup.visible = false;
      if (wallNx !== 0 || wallNz !== 0) {
        hasWallBounce = true;
        const dotDN = dx * wallNx + dz * wallNz;
        const rfx = dx - 2 * dotDN * wallNx;
        const rfz = dz - 2 * dotDN * wallNz;
        cushionBounceLine.position.set(gx, 0.0026, gz);
        cushionBounceLine.rotation.y = Math.atan2(rfx, rfz);
        cushionBounceLine.scale.set(1, 1, BALL_R * 4.5);
      } else {
        hasWallBounce = false;
      }
      predResult.hit = null;
      predResult.nx = 0;
      predResult.nz = 0;
      return predResult;
    }
  }

  const _aimCache = { valid: false, x: 0, z: 0, angle: 0, pwr: 0, sX: 0, sY: 0 };

  function syncAimVisuals(angle, pwr, sX, sY) {
    if (state.phase !== 'AIMING') return;
    const cue = balls[0];
    if (
      _aimCache.valid &&
      Math.abs(cue.x - _aimCache.x) < 1e-5 &&
      Math.abs(cue.z - _aimCache.z) < 1e-5 &&
      Math.abs(angle - _aimCache.angle) < 1e-5 &&
      Math.abs(pwr - _aimCache.pwr) < 1e-5 &&
      Math.abs(sX - _aimCache.sX) < 1e-5 &&
      Math.abs(sY - _aimCache.sY) < 1e-5
    ) {
      return;
    }
    _aimCache.valid = true;
    _aimCache.x = cue.x;
    _aimCache.z = cue.z;
    _aimCache.angle = angle;
    _aimCache.pwr = pwr;
    _aimCache.sX = sX;
    _aimCache.sY = sY;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const rx = -dz, rz = dx;
    const pb = pwr * 0.24;
    const ox = sX * BALL_R * 0.65;
    const oy = sY * BALL_R * 0.65;
    const backD = Math.sqrt(Math.max(0.0001, BALL_R * BALL_R - ox * ox - oy * oy));

    cueGroup.position.set(
      cue.x - dx * (pb + 0.004) + rx * ox,
      BALL_R + 0.004 + oy,
      cue.z - dz * (pb + 0.004) + rz * ox
    );
    cueGroup.rotation.y = -angle - Math.PI / 2;
    cueGroup.rotation.x = -CUE_ELEV_RAD;

    const surfX = cue.x - dx * (backD + 0.0007) + rx * ox;
    const surfY = BALL_R + oy;
    const surfZ = cue.z - dz * (backD + 0.0007) + rz * ox;
    cueSpinDot3D.position.set(surfX, surfY, surfZ);
    cueSpinDot3D.lookAt(
      surfX + (surfX - cue.x),
      surfY + (surfY - BALL_R),
      surfZ + (surfZ - cue.z)
    );

    computeAimPrediction(angle);
    shadowsDirty = true;
  }

  function isDecisiveBall(ballNum) {
    const grp = state.groups[state.currentPlayer];
    const rem = countRemaining(state.currentPlayer);
    if (ballNum === 8 && rem === 0) return true;
    if (grp !== null && rem === 1) {
      if (grp === 'SOLIDS' && ballNum >= 1 && ballNum <= 7) return true;
      if (grp === 'STRIPES' && ballNum >= 9 && ballNum <= 15) return true;
    }
    return false;
  }

  function shootCueBall() {
    if (state.phase !== 'AIMING') return;
    const pwr = Math.max(0.08, state.power), spd = pwr * MAX_SHOT_SPEED;
    const pred = computeAimPrediction(state.aimAngle);

    state.shotYaw = state.aimAngle;
    state.dramaticBall = null;
    state.dramaticTarget = null;
    state.dramaticHoldTimer = 0;

    if (pred.hit && isDecisiveBall(pred.hit.num) && pwr > 0.22) {
      for (let p = 0; p < POCKETS.length; p++) {
        const pk = POCKETS[p];
        const px = pk.x - pred.hit.x, pz = pk.z - pred.hit.z;
        const dp = Math.hypot(px, pz) || 1;
        if ((px / dp) * pred.nx + (pz / dp) * pred.nz > 0.94) {
          state.cameraMode = 'DRAMATIC_8';
          state.dramaticBall = pred.hit;
          state.dramaticTarget = pk;
          break;
        }
      }
    }
    if (state.cameraMode !== 'DRAMATIC_8') {
      state.cameraMode = 'ACTION';
    }

    const cue = balls[0], dx = Math.cos(state.aimAngle), dz = Math.sin(state.aimAngle);

    // Animación fluida del golpe del taco hacia la bola
    cueStrikeAnim.active = true;
    cueStrikeAnim.t = 0;
    cueStrikeAnim.dur = 0.22;
    cueStrikeAnim.startPb = Math.max(0.03, visualPower * 0.24);
    cueStrikeAnim.angle = state.aimAngle;
    cueStrikeAnim.spinX = visualSpinX;
    cueStrikeAnim.spinY = visualSpinY;
    cueStrikeAnim.cueX = cue.x;
    cueStrikeAnim.cueZ = cue.z;

    cue.vx = dx * spd; cue.vz = dz * spd; cue.vy = 0;

    const rollRate = spd / BALL_R;
    const topRate = state.spinY * 2.55 * rollRate;
    cue.wx = dz * topRate;
    cue.wz = -dx * topRate;
    cue.wy = state.spinX * 2.45 * rollRate;

    state.shots[state.currentPlayer]++;
    state.phase = 'SIMULATING'; state.isCharging = false; state.power = 0; visualPower = 0; inputVel.power = 0; chargeDir = 1;
    state.turnPocketed = []; state.firstHitBall = null;
    state.cuePocketed = state.eightPocketed = false;
    shadowsDirty = true;

    playTone(220 + pwr * 180, 52, 0.075, Math.min(0.7, pwr * 0.7), 'triangle');
    updatePowerRingUI(0); updateHUD();
  }

  function aimAtClosest() {
    const cue = balls[0], grp = state.groups[state.currentPlayer], rem = countRemaining(state.currentPlayer);
    let bestD = Infinity, target = null;
    for (let i = 1; i <= 15; i++) {
      const b = balls[i];
      if (b.pocketed || (grp === null && i === 8)) continue;
      if (grp !== null && rem > 0 && ((grp === 'SOLIDS' && i > 7) || (grp === 'STRIPES' && i < 9))) continue;
      if (grp !== null && rem === 0 && i !== 8) continue;
      const d = Math.hypot(b.x - cue.x, b.z - cue.z);
      if (d < bestD) { bestD = d; target = b; }
    }
    if (target) state.aimAngle += shortAngle(state.aimAngle, Math.atan2(target.z - cue.z, target.x - cue.x));
  }

  function runCPU() {
    if (!state.vsCPU || state.currentPlayer !== 2 || state.phase === 'GAME_OVER') return;
    if (state.phase === 'BALL_IN_HAND') {
      const limX = state.isBreakShot ? -HALF_W * 0.5 : HALF_W - BALL_R * 1.25;
      const spot = findClearCueSpot(-HALF_W * 0.4, (Math.random() - 0.5) * 0.45, limX);
      resetBall(balls[0], spot.x, spot.z);
      syncBallVisuals(balls[0]);
      state.phase = 'AIMING';
      state.cameraMode = 'AIM';
    }
    if (state.phase !== 'AIMING') return;
    aimAtClosest();
    state.aimAngle += (Math.random() - 0.5) * 0.03;
    visualAimAngle = state.aimAngle;
    state.power = 0.55 + Math.random() * 0.25;
    visualPower = state.power;
    shootCueBall();
  }

  // ==========================================================================
  // 14. CÁMARA CINEMATOGRÁFICA CON AMORTIGUACIÓN CRÍTICA (CALMA Y FLUIDA)
  // ==========================================================================
  let camYaw = 0, camDist = 0.54, camH = 0.145;
  const camCenter = new THREE.Vector3(), camLook = new THREE.Vector3();
  const desCenter = new THREE.Vector3(), desLook = new THREE.Vector3();
  const camTargetOut = { yaw: 0, dist: 0.54, h: 0.145, smoothTime: 0.45 };

  const camVel = {
    yaw: 0, dist: 0, h: 0,
    cx: 0, cy: 0, cz: 0,
    lx: 0, ly: 0, lz: 0
  };

  function getCamTarget() {
    const cue = balls[0];

    if (state.cameraMode === 'AIM' && state.phase === 'AIMING') {
      desCenter.set(cue.x, BALL_R, cue.z);
      desLook.set(
        cue.x + Math.cos(visualAimAngle) * 0.85,
        0.026,
        cue.z + Math.sin(visualAimAngle) * 0.85
      );
      camTargetOut.yaw = visualAimAngle;
      camTargetOut.dist = 0.54;
      camTargetOut.h = 0.145;
      camTargetOut.smoothTime = 0.24;
      return camTargetOut;
    }

    if (state.cameraMode === 'DRAMATIC_8' && state.dramaticTarget && state.dramaticBall) {
      const tb = state.dramaticBall;
      const pk = state.dramaticTarget;
      const toPkYaw = Math.atan2(pk.z - tb.z, pk.x - tb.x);
      desCenter.set(tb.x, Math.max(-0.02, tb.y), tb.z);
      desLook.set(
        tb.x + (pk.x - tb.x) * 0.42,
        Math.max(-0.02, tb.y * 0.65),
        tb.z + (pk.z - tb.z) * 0.42
      );
      camTargetOut.yaw = toPkYaw + 0.18;
      camTargetOut.dist = 0.30;
      camTargetOut.h = 0.18;
      camTargetOut.smoothTime = 0.44;
      return camTargetOut;
    }

    if (state.phase === 'GAME_OVER' || state.cameraMode === 'VICTORY_ORBIT') {
      desCenter.set(0, 0, 0);
      desLook.set(0, 0.02, 0);
      camTargetOut.yaw = state.orbitYaw;
      camTargetOut.dist = 1.94;
      camTargetOut.h = 1.16;
      camTargetOut.smoothTime = 0.72;
      return camTargetOut;
    }

    if (state.cameraMode === 'OVERHEAD' || state.phase === 'BALL_IN_HAND') {
      desCenter.set(0, 0, 0);
      desLook.set(0, 0, 0.01);
      camTargetOut.yaw = -Math.PI / 2;
      camTargetOut.dist = 1.05;
      camTargetOut.h = 2.38;
      camTargetOut.smoothTime = 0.46;
      return camTargetOut;
    }

    // Vista general tranquila al ejecutar el tiro
    desCenter.set(0, 0, 0);
    desLook.set(0, -0.02, 0);
    camTargetOut.yaw = state.shotYaw;
    camTargetOut.dist = 1.62;
    camTargetOut.h = 1.62;
    camTargetOut.smoothTime = 0.78;
    return camTargetOut;
  }

  function snapCamera() {
    const t = getCamTarget();
    camYaw = t.yaw; camDist = t.dist; camH = t.h;
    camCenter.copy(desCenter); camLook.copy(desLook);
    camVel.yaw = camVel.dist = camVel.h = 0;
    camVel.cx = camVel.cy = camVel.cz = 0;
    camVel.lx = camVel.ly = camVel.lz = 0;
    camera.up.set(0, 1, 0);
    camera.position.set(
      camCenter.x - Math.cos(camYaw) * camDist,
      camCenter.y + camH,
      camCenter.z - Math.sin(camYaw) * camDist
    );
    camera.lookAt(camLook);
  }

  function updateCamera(dt) {
    if (state.phase === 'GAME_OVER') {
      state.cameraMode = 'VICTORY_ORBIT';
      state.orbitYaw += dt * 0.085;
    }

    if (state.cameraMode === 'DRAMATIC_8' && state.dramaticBall && state.dramaticBall.pocketed) {
      state.dramaticHoldTimer -= dt;
      if (state.dramaticHoldTimer <= 0) {
        state.cameraMode = 'ACTION';
      }
    }

    const t = getCamTarget();
    const st = t.smoothTime;
    camera.up.set(0, 1, 0);

    // En modo AIM, una vez asentada la cámara, sigue el visualAimAngle suavizado sin deriva
    const isAimMode = state.cameraMode === 'AIM' && state.phase === 'AIMING';
    const yawSmooth = isAimMode && Math.abs(shortAngle(camYaw, t.yaw)) < 0.03 ? 0.055 : st;

    camYaw = smoothDampAngle(camYaw, t.yaw, camVel, 'yaw', yawSmooth, dt);
    camDist = smoothDamp(camDist, t.dist, camVel, 'dist', st, dt);
    camH = smoothDamp(camH, t.h, camVel, 'h', st, dt);

    camCenter.x = smoothDamp(camCenter.x, desCenter.x, camVel, 'cx', st, dt);
    camCenter.y = smoothDamp(camCenter.y, desCenter.y, camVel, 'cy', st, dt);
    camCenter.z = smoothDamp(camCenter.z, desCenter.z, camVel, 'cz', st, dt);

    camLook.x = smoothDamp(camLook.x, desLook.x, camVel, 'lx', st, dt);
    camLook.y = smoothDamp(camLook.y, desLook.y, camVel, 'ly', st, dt);
    camLook.z = smoothDamp(camLook.z, desLook.z, camVel, 'lz', st, dt);

    camera.position.set(
      camCenter.x - Math.cos(camYaw) * camDist,
      camCenter.y + camH,
      camCenter.z - Math.sin(camYaw) * camDist
    );
    camera.lookAt(camLook);
  }

  // ==========================================================================
  // 15. CONTROLES DE ENTRADA (RATÓN, TECLADO Y MANDO MÓVIL P2P)
  // ==========================================================================
  const keys = {};
  const _ray = new THREE.Raycaster();
  const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_R);
  const _pt = new THREE.Vector3();
  const _mouseNDC = new THREE.Vector2();

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('pointerlockchange', () => {
    const lk = document.pointerLockElement === canvas, h = DOM.lockHint;
    if (!lk) { lDown = false; rDown = false; state.isCharging = false; }
    if (h) {
      h.textContent = lk ? 'RATÓN BLOQUEADO 1:1 • MUEVE PARA APUNTAR • CLIC IZQ PARA TIRAR' : 'CLIC EN LA MESA PARA BLOQUEAR RATÓN (1:1) • O ESCANEA EL QR CON TU TELÉFONO';
      h.classList.toggle('locked', lk);
    }
  });

  window.addEventListener('blur', () => {
    lDown = false;
    rDown = false;
    state.isCharging = false;
    Object.keys(keys).forEach(k => { keys[k] = false; });
  });

  canvas.addEventListener('mousedown', e => {
    if (state.vsCPU && state.currentPlayer === 2) return;
    if (e.button === 2) { rDown = true; return; }
    if (e.button !== 0) return;
    if (state.phase === 'BALL_IN_HAND') {
      placeCue(e);
      state.phase = 'AIMING';
      state.cameraMode = 'AIM';
      aimAtClosest();
      visualAimAngle = state.aimAngle;
      syncAimVisuals(visualAimAngle, visualPower, visualSpinX, visualSpinY);
      updateHUD();
      if (document.pointerLockElement !== canvas && canvas.requestPointerLock) canvas.requestPointerLock();
      return;
    }
    if (state.phase === 'AIMING') {
      if (document.pointerLockElement !== canvas && canvas.requestPointerLock) { canvas.requestPointerLock(); return; }
      chargeDir = 1;
      lDown = state.isCharging = true;
    }
  });

  window.addEventListener('mousemove', e => {
    if (state.vsCPU && state.currentPlayer === 2) return;
    if (state.phase === 'BALL_IN_HAND') { placeCue(e); return; }
    if (state.phase === 'AIMING' && document.pointerLockElement === canvas) {
      state.aimAngle += e.movementX * (e.shiftKey || rDown ? 0.00055 : 0.0024);
    }
  });

  window.addEventListener('mouseup', e => {
    if (e.button === 2) rDown = false;
    if (e.button === 0 && lDown) { lDown = false; if (state.phase === 'AIMING' && state.isCharging) shootCueBall(); }
  });

  function placeCue(e) {
    _mouseNDC.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    _ray.setFromCamera(_mouseNDC, camera);
    if (_ray.ray.intersectPlane(_plane, _pt)) {
      const limX = state.isBreakShot ? -HALF_W * 0.5 : HALF_W - BALL_R * 1.25;
      const nx = Math.max(-HALF_W + BALL_R * 1.25, Math.min(limX, _pt.x));
      const nz = Math.max(-HALF_D + BALL_R * 1.25, Math.min(HALF_D - BALL_R * 1.25, _pt.z));
      if (!isCueSpotClear(nx, nz)) return;
      balls[0].x = balls[0].prevX = nx;
      balls[0].z = balls[0].prevZ = nz;
      syncBallVisuals(balls[0]);
      computeAimPrediction(visualAimAngle);
      shadowsDirty = true;
    }
  }

  if (DOM.spinDial) {
    let draggingSpin = false;
    const setSpinFromEvent = (e) => {
      if (state.phase !== 'AIMING' || (state.vsCPU && state.currentPlayer === 2)) return;
      const r = DOM.spinDial.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      const ny = -(((e.clientY - r.top) / r.height) * 2 - 1);
      const m = Math.hypot(nx, ny), k = m > 0.85 ? 0.85 / m : 1;
      state.spinX = nx * k; state.spinY = ny * k;
      updateSpinDialUI();
    };
    DOM.spinDial.addEventListener('mousedown', e => {
      e.stopPropagation();
      draggingSpin = true;
      setSpinFromEvent(e);
    });
    window.addEventListener('mousemove', e => { if (draggingSpin) setSpinFromEvent(e); });
    window.addEventListener('mouseup', () => { draggingSpin = false; });
  }

  window.addEventListener('keydown', e => {
    if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) {
      e.preventDefault();
    }
    keys[e.code] = true;
    const isCpuTurn = state.vsCPU && state.currentPlayer === 2;

    if (e.code === 'KeyC' && state.phase === 'AIMING' && !isCpuTurn) {
      state.cameraMode = state.cameraMode === 'AIM' ? 'OVERHEAD' : 'AIM';
      broadcastStateToControllers();
    }
    if (e.code === 'KeyF') (!document.fullscreenElement ? document.documentElement.requestFullscreen() : document.exitFullscreen()).catch(() => {});
    if (e.code === 'KeyM') {
      state.vsCPU = !state.vsCPU;
      if (DOM.btnToggleCpu) DOM.btnToggleCpu.textContent = state.vsCPU ? 'MODO: VS CPU' : 'MODO: 2 JUGADORES';
      resetRack();
    }
    if (e.code === 'Space' && state.phase === 'AIMING' && !isCpuTurn && !e.repeat) {
      chargeDir = 1;
      state.isCharging = true;
    }
    if (e.code === 'Enter') {
      if (state.phase === 'GAME_OVER') resetRack();
      else if (state.phase === 'BALL_IN_HAND' && !isCpuTurn) {
        state.phase = 'AIMING'; state.cameraMode = 'AIM'; aimAtClosest();
        visualAimAngle = state.aimAngle;
        syncAimVisuals(visualAimAngle, visualPower, visualSpinX, visualSpinY);
        updateHUD();
      }
    }
  });
  window.addEventListener('keyup', e => {
    keys[e.code] = false;
    const isCpuTurn = state.vsCPU && state.currentPlayer === 2;
    if (e.code === 'Space' && state.phase === 'AIMING' && state.isCharging && !isCpuTurn) {
      shootCueBall();
    }
  });

  // ==========================================================================
  // 16. CONEXIÓN INALÁMBRICA P2P (WEBRTC / PEERJS) PARA TELÉFONOS MÓVILES
  // ==========================================================================
  const PEER_CONFIG = {
    debug: 1,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
        // Para jugar entre redes distintas (Wi-Fi TV vs datos móviles 4G/5G), añade aquí tu servidor TURN:
        // { urls: 'turn:tu-servidor:3478', username: '...', credential: '...' }
      ]
    }
  };
  const PING_INTERVAL_MS = 5000;
  const PONG_TIMEOUT_MS = 15000;
  const RECONNECT_DELAY_MS = 2500;
  const QR_SIZE_PX = 124;

  const controllers = new Map();
  let tvPeer = null;
  let roomCode = '';
  let heartbeatTimer = null;
  let peerReconnectTimer = null;

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  function setControllersStatus(text, statusClass = '') {
    if (!DOM.tvControllersStatus) return;
    DOM.tvControllersStatus.textContent = text;
    DOM.tvControllersStatus.classList.remove('connected', 'pending', 'error');
    if (statusClass) DOM.tvControllersStatus.classList.add(statusClass);
  }

  function formatTvPeerError(err) {
    const type = err && err.type ? err.type : '';
    if (type === 'unavailable-id') return 'No se pudo asignar un código de sala libre';
    if (type === 'network' || type === 'socket-error' || type === 'socket-closed') return 'Sin conexión con servidor P2P';
    if (type === 'server-error') return 'El servidor PeerJS no responde';
    if (type === 'browser-incompatible' || type === 'webrtc') return 'Navegador sin soporte WebRTC';
    if (type === 'ssl-unavailable') return 'El servidor P2P requiere HTTPS';
    return `Error P2P (${type || 'desconocido'})`;
  }

  function renderRoomQR(code) {
    if (!DOM.qrCodeBox) return;
    DOM.qrCodeBox.innerHTML = '';
    DOM.qrCodeBox.removeAttribute('title');
    if (typeof QRCode === 'undefined') {
      DOM.qrCodeBox.textContent = code;
      DOM.qrCodeBox.title = 'Código de sala (no se pudo cargar el generador QR)';
      return;
    }
    try {
      const controllerUrl = new URL('controller.html', window.location.href);
      controllerUrl.searchParams.set('room', code);
      new QRCode(DOM.qrCodeBox, {
        text: controllerUrl.toString(),
        width: QR_SIZE_PX,
        height: QR_SIZE_PX,
        colorDark: '#0f172a',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
    } catch (_) {
      DOM.qrCodeBox.innerHTML = '';
      DOM.qrCodeBox.textContent = code;
      DOM.qrCodeBox.title = 'Código de sala (error al generar el QR)';
    }
  }

  function updateControllersUI() {
    const count = controllers.size;
    if (count === 0) {
      setControllersStatus('Sin teléfonos conectados');
    } else if (count === 1) {
      setControllersStatus('1 teléfono conectado (Listo)', 'connected');
    } else {
      setControllersStatus('2 teléfonos conectados (J1 y J2)', 'connected');
    }
    if (DOM.lockHint) {
      DOM.lockHint.classList.toggle('hidden', count > 0);
    }
  }

  function safeSend(conn, payload) {
    if (!conn || !conn.open) return;
    try { conn.send(payload); } catch (_) {}
  }

  function numOr(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function broadcastStateToControllers() {
    if (controllers.size === 0) return;
    const total = controllers.size;
    controllers.forEach(({ conn, playerNum }) => {
      const isCpuTurn = state.vsCPU && state.currentPlayer === 2;
      const canAct = !isCpuTurn && (total === 1 || playerNum === state.currentPlayer || state.phase === 'GAME_OVER');
      safeSend(conn, {
        type: 'STATE_SYNC',
        phase: state.phase,
        currentPlayer: state.currentPlayer,
        assignedPlayer: playerNum,
        totalControllers: total,
        vsCPU: state.vsCPU,
        groups: state.groups,
        isBreakShot: state.isBreakShot,
        isOverheadCam: state.cameraMode === 'OVERHEAD',
        spinX: state.spinX,
        spinY: state.spinY,
        canAct
      });
    });
  }

  function sendHapticToControllers(pattern) {
    controllers.forEach(({ conn }) => safeSend(conn, { type: 'HAPTIC', pattern }));
  }

  function handleControllerMessage(playerNum, msg) {
    if (!msg || typeof msg !== 'object') return;
    const total = controllers.size;
    const isCpuTurn = state.vsCPU && state.currentPlayer === 2;
    const canAct = !isCpuTurn && (total === 1 || playerNum === state.currentPlayer);

    if (msg.type === 'REMATCH' && state.phase === 'GAME_OVER') {
      resetRack();
      return;
    }

    if (msg.type === 'TOGGLE_CPU') {
      state.vsCPU = !state.vsCPU;
      if (DOM.btnToggleCpu) DOM.btnToggleCpu.textContent = state.vsCPU ? 'MODO: VS CPU' : 'MODO: 2 JUGADORES';
      resetRack();
      return;
    }

    if (!canAct) return;

    if (msg.type === 'AIM_DELTA' && state.phase === 'AIMING') {
      state.aimAngle += numOr(msg.delta, 0);
    } else if (msg.type === 'SPIN_UPDATE' && state.phase === 'AIMING') {
      const nx = numOr(msg.spinX, 0);
      const ny = numOr(msg.spinY, 0);
      const m = Math.hypot(nx, ny), k = m > 0.85 ? 0.85 / m : 1;
      state.spinX = nx * k;
      state.spinY = ny * k;
      updateSpinDialUI();
    } else if (msg.type === 'POWER_PREVIEW' && state.phase === 'AIMING') {
      const p = Math.max(0, Math.min(1, numOr(msg.power, 0)));
      state.power = p;
      state.isCharging = p > 0.01;
      updatePowerRingUI(p);
    } else if (msg.type === 'SHOOT' && state.phase === 'AIMING') {
      const rawP = numOr(msg.power, state.power);
      if (rawP < 0.08) {
        state.power = 0; state.isCharging = false; updatePowerRingUI(0);
        return;
      }
      state.power = Math.min(1, rawP);
      shootCueBall();
    } else if (msg.type === 'PLACE_CUE_DELTA' && state.phase === 'BALL_IN_HAND') {
      const limX = state.isBreakShot ? -HALF_W * 0.5 : HALF_W - BALL_R * 1.25;
      const nx = Math.max(-HALF_W + BALL_R * 1.25, Math.min(limX, balls[0].x + numOr(msg.dx, 0)));
      const nz = Math.max(-HALF_D + BALL_R * 1.25, Math.min(HALF_D - BALL_R * 1.25, balls[0].z + numOr(msg.dz, 0)));
      if (!isCueSpotClear(nx, nz)) return;
      balls[0].x = balls[0].prevX = nx;
      balls[0].z = balls[0].prevZ = nz;
      syncBallVisuals(balls[0]);
      computeAimPrediction(visualAimAngle);
      shadowsDirty = true;
    } else if (msg.type === 'CONFIRM_CUE_POS' && state.phase === 'BALL_IN_HAND') {
      state.phase = 'AIMING';
      state.cameraMode = 'AIM';
      aimAtClosest();
      visualAimAngle = state.aimAngle;
      syncAimVisuals(visualAimAngle, visualPower, visualSpinX, visualSpinY);
      updateHUD();
    } else if (msg.type === 'TOGGLE_CAM' && state.phase === 'AIMING') {
      state.cameraMode = state.cameraMode === 'AIM' ? 'OVERHEAD' : 'AIM';
      broadcastStateToControllers();
    }
  }

  function stopHeartbeat() {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function removeController(peerId, expectedConn, closeConn = false) {
    const entry = controllers.get(peerId);
    if (!entry || (expectedConn && entry.conn !== expectedConn)) return;
    controllers.delete(peerId);
    if (closeConn) {
      try { entry.conn.close(); } catch (_) {}
    }
    if (controllers.size === 0) {
      stopHeartbeat();
      if (state.isCharging && !lDown && !keys['Space'] && state.phase === 'AIMING') {
        state.power = 0;
        state.isCharging = false;
        updatePowerRingUI(0);
      }
    }
    updateControllersUI();
    broadcastStateToControllers();
    showToast(`MANDO ${entry.playerNum ?? '?'} DESCONECTADO`);
  }

  function startHeartbeat() {
    if (heartbeatTimer !== null) return;
    heartbeatTimer = setInterval(() => {
      if (controllers.size === 0) {
        stopHeartbeat();
        return;
      }
      const now = Date.now();
      Array.from(controllers.entries()).forEach(([peerId, entry]) => {
        if (now - entry.lastSeen > PONG_TIMEOUT_MS) {
          removeController(peerId, entry.conn, true);
        } else if (entry.conn.open) {
          safeSend(entry.conn, { type: 'PING' });
        }
      });
    }, PING_INTERVAL_MS);
  }

  function cleanupTVRemoteHost() {
    clearTimeout(peerReconnectTimer);
    peerReconnectTimer = null;
    stopHeartbeat();
    controllers.forEach(({ conn }) => {
      try { conn.close(); } catch (_) {}
    });
    controllers.clear();
    if (tvPeer) {
      const oldPeer = tvPeer;
      tvPeer = null;
      try { oldPeer.destroy(); } catch (_) {}
    }
  }

  let peerRetries = 0;
  function initTVRemoteHost() {
    cleanupTVRemoteHost();
    updateControllersUI();

    roomCode = generateRoomCode();
    if (DOM.tvRoomCode) DOM.tvRoomCode.textContent = roomCode;
    renderRoomQR(roomCode);

    if (typeof Peer === 'undefined') {
      setControllersStatus('No se pudo cargar PeerJS', 'error');
      return;
    }

    setControllersStatus('Conectando sala P2P...', 'pending');

    const currentTvPeer = new Peer(`b8tv-${roomCode}`, PEER_CONFIG);
    tvPeer = currentTvPeer;

    currentTvPeer.on('open', () => {
      if (tvPeer !== currentTvPeer) return;
      peerRetries = 0;
      if (controllers.size === 0) updateControllersUI();
    });

    currentTvPeer.on('disconnected', () => {
      if (tvPeer !== currentTvPeer || currentTvPeer.destroyed) return;
      if (controllers.size === 0) {
        setControllersStatus('Reconectando servidor P2P...', 'pending');
      }
      clearTimeout(peerReconnectTimer);
      peerReconnectTimer = setTimeout(() => {
        if (tvPeer === currentTvPeer && !currentTvPeer.destroyed && currentTvPeer.disconnected) {
          try { currentTvPeer.reconnect(); } catch (_) {}
        }
      }, RECONNECT_DELAY_MS);
    });

    currentTvPeer.on('error', (err) => {
      if (tvPeer !== currentTvPeer) return;
      const type = err && err.type ? err.type : '';
      if (type === 'unavailable-id' && peerRetries < 5) {
        peerRetries++;
        initTVRemoteHost();
        return;
      }
      if (
        controllers.size > 0 &&
        (type === 'network' || type === 'socket-error' || type === 'socket-closed' || type === 'server-error')
      ) {
        return;
      }
      if (controllers.size === 0) {
        setControllersStatus(formatTvPeerError(err), 'error');
      }
    });

    currentTvPeer.on('connection', (conn) => {
      if (tvPeer !== currentTvPeer) {
        try { conn.close(); } catch (_) {}
        return;
      }
      let playerNum = null;
      let iceBound = false;

      const onDisconnect = () => {
        removeController(conn.peer, conn, false);
      };

      conn.on('open', () => {
        if (tvPeer !== currentTvPeer) {
          try { conn.close(); } catch (_) {}
          return;
        }
        const existing = controllers.get(conn.peer);
        if (existing && existing.conn !== conn) {
          controllers.delete(conn.peer);
          try { existing.conn.close(); } catch (_) {}
        }
        if (controllers.size >= 2) {
          safeSend(conn, {
            type: 'REJECTED',
            reason: `La sala ${roomCode} ya tiene 2 mandos conectados.`
          });
          setTimeout(() => { try { conn.close(); } catch (_) {} }, 120);
          return;
        }
        const usedNums = new Set();
        controllers.forEach(c => usedNums.add(c.playerNum));
        playerNum = !usedNums.has(1) ? 1 : 2;
        controllers.set(conn.peer, { conn, playerNum, lastSeen: Date.now() });
        startHeartbeat();

        if (!iceBound && conn.peerConnection) {
          iceBound = true;
          conn.peerConnection.addEventListener('connectionstatechange', () => {
            const st = conn.peerConnection.connectionState;
            if (st === 'failed' || st === 'closed') onDisconnect();
          });
          conn.peerConnection.addEventListener('iceconnectionstatechange', () => {
            const st = conn.peerConnection.iceConnectionState;
            if (st === 'failed' || st === 'closed') onDisconnect();
          });
        }

        if (controllers.size >= 2 && state.vsCPU) {
          state.vsCPU = false;
          if (DOM.btnToggleCpu) DOM.btnToggleCpu.textContent = 'MODO: 2 JUGADORES';
        }
        updateControllersUI();
        broadcastStateToControllers();
        showToast(`TELÉFONO CONECTADO (MANDO ${playerNum})`);
      });

      conn.on('data', (data) => {
        const entry = controllers.get(conn.peer);
        if (entry && entry.conn === conn) {
          entry.lastSeen = Date.now();
        }
        if (data && typeof data === 'object' && data.type === 'PONG') {
          return;
        }
        if (playerNum !== null) handleControllerMessage(playerNum, data);
      });

      conn.on('close', onDisconnect);
      conn.on('error', onDisconnect);
    });
  }

  if (DOM.btnToggleQr) {
    DOM.btnToggleQr.addEventListener('click', () => {
      if (!DOM.tvRemoteCard) return;
      const minimized = DOM.tvRemoteCard.classList.toggle('minimized');
      DOM.btnToggleQr.textContent = minimized ? '+' : '—';
    });
  }

  // ==========================================================================
  // 17. ILUSTRACIONES SVG DEL HUD Y ACTUALIZACIÓN DE INTERFAZ
  // ==========================================================================
  function createHudBallSVG(num, isPocketed) {
    const col = COLORS[num] || '#eab308';
    const isStripe = num >= 9;
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('class', 'hud-ball-svg' + (isPocketed ? ' pocketed' : ''));
    svg.setAttribute('aria-label', `Bola ${num}${isPocketed ? ' embocada' : ''}`);

    const clipId = `ball-clip-${num}-${Math.random().toString(36).slice(2, 7)}`;
    svg.innerHTML = `
      <defs>
        <clipPath id="${clipId}">
          <circle cx="16" cy="16" r="14.5" />
        </clipPath>
        <radialGradient id="shine-${clipId}" cx="32%" cy="28%" r="68%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.45" />
          <stop offset="45%" stop-color="#ffffff" stop-opacity="0.06" />
          <stop offset="82%" stop-color="#000000" stop-opacity="0.18" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0.48" />
        </radialGradient>
      </defs>
      <g clip-path="url(#${clipId})">
        <rect x="0" y="0" width="32" height="32" fill="${isStripe ? '#f5f3eb' : col}" />
        ${isStripe ? `<rect x="0" y="7.5" width="32" height="17" fill="${col}" />` : ''}
        <circle cx="16" cy="16" r="14.5" fill="url(#shine-${clipId})" />
        <circle cx="16" cy="16" r="6.6" fill="#faf8f2" stroke="rgba(0,0,0,0.22)" stroke-width="0.6" />
        <text x="16" y="16.4" text-anchor="middle" dominant-baseline="central"
              font-family="Segoe UI, Arial, sans-serif" font-weight="800" font-size="8.4" fill="#0f1116">${num}</text>
      </g>
      <circle cx="16" cy="16" r="14.5" fill="none" stroke="rgba(255,255,255,0.25)" stroke-width="0.7" />
    `;
    return svg;
  }

  function updateHUD() {
    [1, 2].forEach(p => {
      const pDom = DOM.players[p];
      if (!pDom) return;
      if (pDom.name) pDom.name.textContent = p === 1 ? 'JUGADOR 1' : (state.vsCPU ? 'CPU (CÓNDOR IA)' : 'JUGADOR 2');
      if (pDom.card) pDom.card.classList.toggle('active', state.currentPlayer === p);
      const grp = state.groups[p];
      if (pDom.group) {
        pDom.group.textContent = grp === 'SOLIDS' ? 'LISAS (1-7)' : (grp === 'STRIPES' ? 'RAYADAS (9-15)' : 'ABIERTA');
        pDom.group.className = 'group-badge ' + (grp ? grp.toLowerCase() : '');
      }
      if (pDom.shots) pDom.shots.textContent = state.shots[p];
      if (pDom.fouls) pDom.fouls.textContent = state.fouls[p];
      if (pDom.balls) {
        pDom.balls.innerHTML = '';
        if (grp) {
          const start = grp === 'SOLIDS' ? 1 : 9;
          const end = grp === 'SOLIDS' ? 7 : 15;
          for (let n = start; n <= end; n++) {
            pDom.balls.appendChild(createHudBallSVG(n, balls[n].pocketed));
          }
          if (countRemaining(p) === 0) {
            pDom.balls.appendChild(createHudBallSVG(8, balls[8].pocketed));
          }
        } else {
          const span = document.createElement('span');
          span.className = 'rack-placeholder';
          span.textContent = 'Mesa abierta • Emboca para asignar grupo';
          pDom.balls.appendChild(span);
        }
      }
    });
    const pName = state.currentPlayer === 1 ? 'JUGADOR 1' : (state.vsCPU ? 'CPU' : 'JUGADOR 2');
    if (DOM.turnText) {
      DOM.turnText.textContent = `TURNO: ${pName}${state.phase === 'BALL_IN_HAND' ? ' • BOLA EN MANO' : (state.isBreakShot ? ' • SAQUE' : '')}`;
    }
    if (DOM.aimReticle) DOM.aimReticle.classList.toggle('hidden', state.phase !== 'AIMING');
    broadcastStateToControllers();
  }

  function updatePowerRingUI(p) {
    const pctInt = Math.round(p * 100);
    if (pctInt === lastPowerUIPct) return;
    lastPowerUIPct = pctInt;

    if (DOM.powerRingFill) DOM.powerRingFill.style.strokeDashoffset = 251.2 - p * 251.2;
    if (DOM.powerPctLabel) {
      if (p > 0.01) {
        DOM.powerPctLabel.textContent = `${pctInt}%`;
        DOM.powerPctLabel.classList.remove('hidden');
      } else {
        DOM.powerPctLabel.classList.add('hidden');
      }
    }
  }

  function updateSpinDialUI() {
    if (DOM.spinDot) {
      DOM.spinDot.style.left = `${50 + state.spinX * 45}%`;
      DOM.spinDot.style.top = `${50 - state.spinY * 45}%`;
    }
    if (DOM.spinReadout) {
      const parts = [];
      if (state.spinY > 0.14) parts.push('CORRIDO');
      else if (state.spinY < -0.14) parts.push('RETROCESO');
      if (state.spinX < -0.14) parts.push('IZQ');
      else if (state.spinX > 0.14) parts.push('DER');
      DOM.spinReadout.textContent = parts.length ? parts.join(' • ') : 'CENTRO';
    }
  }

  let toastT = null;
  function showToast(m) {
    if (!DOM.toastBanner) return;
    DOM.toastBanner.textContent = m;
    DOM.toastBanner.classList.remove('hidden');
    DOM.toastBanner.style.animation = 'none';
    void DOM.toastBanner.offsetWidth;
    DOM.toastBanner.style.animation = '';
    clearTimeout(toastT);
    toastT = setTimeout(() => DOM.toastBanner.classList.add('hidden'), 2600);
  }

  if (DOM.btnRematch) DOM.btnRematch.addEventListener('click', resetRack);
  if (DOM.btnToggleCpu) {
    DOM.btnToggleCpu.addEventListener('click', () => {
      state.vsCPU = !state.vsCPU;
      DOM.btnToggleCpu.textContent = state.vsCPU ? 'MODO: VS CPU' : 'MODO: 2 JUGADORES';
      resetRack();
    });
  }
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // ==========================================================================
  // 18. BUCLE PRINCIPAL CON INTERPOLACIÓN DE FÍSICA Y RENDER BAJO DEMANDA
  // ==========================================================================
  let lastTime = performance.now();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    lastTime = performance.now();
    const now = Date.now();
    controllers.forEach((entry) => {
      entry.lastSeen = now;
      safeSend(entry.conn, { type: 'PING' });
    });
    if (tvPeer && !tvPeer.destroyed && tvPeer.disconnected) {
      try { tvPeer.reconnect(); } catch (_) {}
    }
  });

  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) cleanupTVRemoteHost();
  });

  window.addEventListener('pageshow', (e) => {
    if (e.persisted && (!tvPeer || tvPeer.destroyed)) {
      initTVRemoteHost();
    }
  });

  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(MAX_FRAME_DT, Math.max(0, (now - lastTime) * 0.001));
    lastTime = now;

    if (state.phase === 'AIMING' && !(state.vsCPU && state.currentPlayer === 2)) {
      if (keys['ArrowLeft'])  state.aimAngle -= dt * 1.15;
      if (keys['ArrowRight']) state.aimAngle += dt * 1.15;
      if (keys['KeyW']) { state.spinY = Math.min(0.85, state.spinY + dt * 1.2); updateSpinDialUI(); }
      if (keys['KeyS']) { state.spinY = Math.max(-0.85, state.spinY - dt * 1.2); updateSpinDialUI(); }
      if (keys['KeyA']) { state.spinX = Math.max(-0.85, state.spinX - dt * 1.2); updateSpinDialUI(); }
      if (keys['KeyD']) { state.spinX = Math.min(0.85, state.spinX + dt * 1.2); updateSpinDialUI(); }
    }

    if (state.isCharging && (lDown || keys['Space'])) {
      state.power += chargeDir * dt * 1.05;
      if (state.power >= 1) { state.power = 1; chargeDir = -1; }
      else if (state.power <= 0.08) { state.power = 0.08; chargeDir = 1; }
      updatePowerRingUI(state.power);
    }

    const isAim = state.phase === 'AIMING';

    // Suavizado continuo de apuntado, efecto y potencia del taco
    visualAimAngle = smoothDampAngle(visualAimAngle, state.aimAngle, inputVel, 'aim', 0.042, dt);
    visualPower = smoothDamp(visualPower, state.power, inputVel, 'power', 0.038, dt);
    visualSpinX = smoothDamp(visualSpinX, state.spinX, inputVel, 'spinX', 0.045, dt);
    visualSpinY = smoothDamp(visualSpinY, state.spinY, inputVel, 'spinY', 0.045, dt);

    if (cueStrikeAnim.active) {
      cueStrikeAnim.t += dt;
      const prog = Math.min(1, cueStrikeAnim.t / cueStrikeAnim.dur);
      const dx = Math.cos(cueStrikeAnim.angle);
      const dz = Math.sin(cueStrikeAnim.angle);
      const rx = -dz, rz = dx;
      const ox = cueStrikeAnim.spinX * BALL_R * 0.65;
      const oy = cueStrikeAnim.spinY * BALL_R * 0.65;

      // Golpe fluido hacia adelante (0..0.35) y retirada suave (0.35..1.0)
      let pb;
      if (prog < 0.35) {
        const k = prog / 0.35;
        const ease = 1 - (1 - k) * (1 - k);
        pb = cueStrikeAnim.startPb * (1 - ease) - 0.012 * ease;
      } else {
        const k = (prog - 0.35) / 0.65;
        pb = -0.012 + k * 0.14;
      }

      cueGroup.visible = true;
      cueGroup.position.set(
        cueStrikeAnim.cueX - dx * (pb + 0.004) + rx * ox,
        BALL_R + 0.004 + oy,
        cueStrikeAnim.cueZ - dz * (pb + 0.004) + rz * ox
      );
      cueGroup.rotation.y = -cueStrikeAnim.angle - Math.PI / 2;
      cueGroup.rotation.x = -CUE_ELEV_RAD;
      shadowsDirty = true;

      if (prog >= 1) {
        cueStrikeAnim.active = false;
        cueGroup.visible = isAim;
      }
    } else {
      cueGroup.visible = isAim;
    }

    cueSpinDot3D.visible = isAim;

    if (state.phase === 'SIMULATING') {
      _aimCache.valid = false;
      physicsAccum = Math.min(physicsAccum + dt, MAX_FRAME_DT);
      let stillMoving = true;

      while (physicsAccum >= FIXED_PHYS_DT) {
        for (let i = 0; i < balls.length; i++) {
          const b = balls[i];
          b.prevX = b.x;
          b.prevY = b.y;
          b.prevZ = b.z;
        }
        stillMoving = stepPhysicsFixed(FIXED_PHYS_DT);
        physicsAccum -= FIXED_PHYS_DT;
        if (!stillMoving) {
          physicsAccum = 0;
          break;
        }
      }

      const alpha = stillMoving ? (physicsAccum / FIXED_PHYS_DT) : 1;
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        const ix = b.prevX + (b.x - b.prevX) * alpha;
        const iy = b.prevY + (b.y - b.prevY) * alpha;
        const iz = b.prevZ + (b.z - b.prevZ) * alpha;
        updateBallRenderTransform(b, ix, iy, iz);
      }
      shadowsDirty = true;

      if (!stillMoving) evaluateTurnEnd();
    } else if (isAim) {
      syncAimVisuals(visualAimAngle, visualPower, visualSpinX, visualSpinY);
    } else {
      _aimCache.valid = false;
    }

    const targetGuideAlpha = isAim ? 1.0 : 0.0;
    const fadeDelta = dt / 0.16;
    if (aimGuideAlpha < targetGuideAlpha) {
      aimGuideAlpha = Math.min(targetGuideAlpha, aimGuideAlpha + fadeDelta);
    } else if (aimGuideAlpha > targetGuideAlpha) {
      aimGuideAlpha = Math.max(targetGuideAlpha, aimGuideAlpha - fadeDelta);
    }

    const guideVisible = aimGuideAlpha > 0.002;
    guideBeam.visible = guideVisible;
    ghostGroup.visible = guideVisible;
    targetHighlightGroup.visible = guideVisible && hasTargetHit;
    targetDirLine.visible = guideVisible && hasTargetHit;
    cushionBounceLine.visible = guideVisible && !hasTargetHit && hasWallBounce;

    if (guideVisible) {
      const targetPulse = 0.52 + 0.48 * (0.5 + 0.5 * Math.sin(now * 0.0042));
      guideBeamMat.opacity = aimGuideAlpha;
      ghostBaseRingMat.opacity = 0.85 * aimGuideAlpha;
      ghostBaseDiscMat.opacity = 0.16 * aimGuideAlpha;
      targetFrontRimMat.uniforms.uOpacity.value = targetPulse * aimGuideAlpha;
      targetBackHaloMat.uniforms.uOpacity.value = targetPulse * aimGuideAlpha;
      targetDirLineMat.opacity = 0.34 * aimGuideAlpha;
      cushionBounceLineMat.opacity = 0.28 * aimGuideAlpha;
    }

    updateCamera(dt);

    if (shadowsDirty) {
      renderer.shadowMap.needsUpdate = true;
      shadowsDirty = false;
    }

    renderer.render(scene, camera);
  }

  resetRack();
  initTVRemoteHost();
  requestAnimationFrame(animate);
})();

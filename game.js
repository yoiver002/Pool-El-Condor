/* ==========================================================================
   BILLAR POOL PRO 3D • EDICIÓN COSTERA TV (MOTOR 3D, FÍSICA, REGLAS Y PEERJS)
   Sistema Cinematográfico de 5 Cámaras + Bola 8, 53 Puntos y Bola 9
   ========================================================================== */

(() => {
  'use strict';

  // --------------------------------------------------------------------------
  // 1. CONSTANTES DE MESA, FÍSICA Y MODALIDADES
  // --------------------------------------------------------------------------
  const TABLE_Y = 0.78;
  const PLAY_W = 1.42; // Ancho útil del paño (eje X: -0.71 a +0.71)
  const PLAY_D = 2.84; // Largo útil del paño (eje Z: -1.42 a +1.42)
  const HALF_W = PLAY_W * 0.5;
  const HALF_D = PLAY_D * 0.5;
  const BALL_R = 0.028575;
  const BALL_Y = TABLE_Y + BALL_R;
  const FOOT_Z = -HALF_D * 0.5; // -0.71 (punto de pie / triángulo)
  const HEAD_Z = HALF_D * 0.5;  // +0.71 (línea de cabeza / saque)

  const POCKET_RADIUS_CORNER = 0.062;
  const POCKET_RADIUS_SIDE = 0.068;
  const POCKETS = [
    { x: -HALF_W - 0.012, z: -HALF_D - 0.012, r: POCKET_RADIUS_CORNER },
    { x: HALF_W + 0.012, z: -HALF_D - 0.012, r: POCKET_RADIUS_CORNER },
    { x: -HALF_W - 0.022, z: 0, r: POCKET_RADIUS_SIDE },
    { x: HALF_W + 0.022, z: 0, r: POCKET_RADIUS_SIDE },
    { x: -HALF_W - 0.012, z: HALF_D + 0.012, r: POCKET_RADIUS_CORNER },
    { x: HALF_W + 0.012, z: HALF_D + 0.012, r: POCKET_RADIUS_CORNER }
  ];

  const BALL_COLORS = {
    0: '#f8fafc',
    1: '#eab308',
    2: '#2563eb',
    3: '#dc2626',
    4: '#7e22ce',
    5: '#ea580c',
    6: '#16a34a',
    7: '#991b1b',
    8: '#111827',
    9: '#eab308',
    10: '#2563eb',
    11: '#dc2626',
    12: '#7e22ce',
    13: '#ea580c',
    14: '#16a34a',
    15: '#991b1b'
  };

  const MODE_META = {
    '8BALL': {
      title: 'BOLA 8',
      badge: 'BOLA 8 • PARTIDA FINALIZADA',
      metricHeader: 'GRUPO'
    },
    '53PTS': {
      title: '53 PUNTOS',
      badge: '53 PUNTOS • PARTIDA FINALIZADA',
      metricHeader: 'PUNTOS'
    },
    '9BALL': {
      title: 'BOLA 9',
      badge: 'BOLA 9 • PARTIDA FINALIZADA',
      metricHeader: 'BOLAS'
    }
  };

  // --------------------------------------------------------------------------
  // 2. ESTADO GLOBAL DEL JUEGO, CÁMARAS CINEMATOGRÁFICAS Y CONTROL REMOTO
  // --------------------------------------------------------------------------
  let gameMode = '8BALL'; // '8BALL' | '53PTS' | '9BALL'
  let gameState = 'MENU'; // 'MENU' | 'AIMING' | 'BALL_IN_HAND' | 'SHOT_IN_PROGRESS' | 'GAME_OVER'
  let isCpuEnabled = false;
  let currentTurn = 1; // 1 o 2
  let isBreakShot = true;

  // Vista manual opcional durante apuntado: false = Cámara 1 (Baja Íntima), true = Cámara 2 (Vista General)
  let manualOverviewToggle = false;

  // Estados cinematográficos de cámara
  let camAimYaw = Math.PI;          // Ángulo orbital suavizado de Cámara 1
  let shotOverviewYaw = Math.PI;    // Ángulo fijo de Cámara 2 durante el tiro
  let victoryOrbitYaw = Math.PI * 0.78; // Ángulo orbital lento SOLO en Victoria
  let camCurrentFov = 46;

  // Estado de Cámara 3 (Primer Plano Dramático de Tronera en el Tiro Ganador)
  const pocketCloseUp = {
    active: false,
    ball: null,
    pocket: null,
    holdTimer: 0
  };

  // Apuntado, potencia y efecto
  let aimAngle = Math.PI; // Apunta hacia -Z (hacia el triángulo)
  let shotPower = 0;      // 0..1
  let isChargingShot = false;
  let spinX = 0;          // -1..1 (efecto lateral)
  let spinY = 0;          // -1..1 (corrido / retroceso)
  let validBallInHand = true;

  // Seguimiento de jugada actual
  let firstHitBallNum = null;
  let railContactAfterHit = false;
  let pocketedThisTurn = [];
  let cueBallScratched = false;
  let cpuThinkTimer = 0;

  // Datos de jugadores
  const players = {
    1: { name: 'JUGADOR 1', group: null, score: 0, pocketed: [], shots: 0, fouls: 0 },
    2: { name: 'JUGADOR 2', group: null, score: 0, pocketed: [], shots: 0, fouls: 0 }
  };

  // Estado suavizado del joystick remoto (anti-lag 60 FPS)
  let remoteJoyX = 0;
  let remoteJoyY = 0;
  const MAX_TURN_SPEED = 1.35; // rad/s
  const BIH_MOVE_SPEED = 0.95; // m/s con joystick en Bola en Mano

  // Controles de teclado / ratón local
  const keysPressed = {};
  let isPointerLocked = false;

  // Red PeerJS
  let peer = null;
  let roomCode = '';
  const connectedControllers = []; // [{ conn, playerNum, name }]

  // --------------------------------------------------------------------------
  // 3. REFERENCIAS AL DOM
  // --------------------------------------------------------------------------
  const canvas = document.getElementById('game-canvas');
  const modeMenuOverlay = document.getElementById('mode-menu-overlay');
  const startModeCards = document.querySelectorAll('#start-mode-grid .mode-card');
  const btnMenuCpu = document.getElementById('btn-menu-cpu');
  const btnStartMatch = document.getElementById('btn-start-match');

  const p1Card = document.getElementById('p1-card');
  const p2Card = document.getElementById('p2-card');
  const p1NameEl = document.getElementById('p1-name');
  const p2NameEl = document.getElementById('p2-name');
  const p1GroupEl = document.getElementById('p1-group');
  const p2GroupEl = document.getElementById('p2-group');
  const p1BallsEl = document.getElementById('p1-balls');
  const p2BallsEl = document.getElementById('p2-balls');
  const p1ShotsEl = document.getElementById('p1-shots');
  const p2ShotsEl = document.getElementById('p2-shots');
  const p1FoulsEl = document.getElementById('p1-fouls');
  const p2FoulsEl = document.getElementById('p2-fouls');

  const turnTextEl = document.getElementById('turn-text');
  const objectivePillEl = document.getElementById('mode-objective-pill');
  const btnOpenModes = document.getElementById('btn-open-modes');
  const btnToggleCpu = document.getElementById('btn-toggle-cpu');
  const toastBanner = document.getElementById('toast-banner');

  const aimReticle = document.getElementById('aim-reticle');
  const powerRingFill = document.getElementById('power-ring-fill');
  const powerPctLabel = document.getElementById('power-pct-label');

  const tvRemoteCard = document.getElementById('tv-remote-card');
  const btnToggleQr = document.getElementById('btn-toggle-qr');
  const qrCodeBox = document.getElementById('qr-code-box');
  const tvRoomCodeEl = document.getElementById('tv-room-code');
  const tvControllersStatusEl = document.getElementById('tv-controllers-status');

  const spinDial = document.getElementById('spin-dial');
  const spinDot = document.getElementById('spin-dot');
  const spinReadout = document.getElementById('spin-readout');
  const lockHint = document.getElementById('lock-hint');

  const victoryOverlay = document.getElementById('victory-overlay');
  const victoryModeBadge = document.getElementById('victory-mode-badge');
  const victoryWinnerEl = document.getElementById('victory-winner');
  const victoryReasonEl = document.getElementById('victory-reason');
  const sbColMetric = document.getElementById('sb-col-metric');
  const sbP1Name = document.getElementById('sb-p1-name');
  const sbP1Group = document.getElementById('sb-p1-group');
  const sbP1Shots = document.getElementById('sb-p1-shots');
  const sbP1Fouls = document.getElementById('sb-p1-fouls');
  const sbP2Name = document.getElementById('sb-p2-name');
  const sbP2Group = document.getElementById('sb-p2-group');
  const sbP2Shots = document.getElementById('sb-p2-shots');
  const sbP2Fouls = document.getElementById('sb-p2-fouls');
  const victoryModeBtns = document.querySelectorAll('#victory-mode-tabs .v-mode-btn');
  const btnRematch = document.getElementById('btn-rematch');

  // --------------------------------------------------------------------------
  // 4. UTILIDADES MATEMÁTICAS DE ROTACIÓN SIN SALTOS DE 360°
  // --------------------------------------------------------------------------
  function shortestAngleDiff(from, to) {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
  }

  function lerpAngle(from, to, t) {
    return from + shortestAngleDiff(from, to) * t;
  }

  // --------------------------------------------------------------------------
  // 5. SINTETIZADOR DE AUDIO (WEB AUDIO API)
  // --------------------------------------------------------------------------
  let audioCtx = null;

  function ensureAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function playBallClack(intensity = 0.5) {
    if (!audioCtx) return;
    const vol = Math.min(1, Math.max(0.04, intensity));
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1650 + Math.random() * 280, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.045);

    gain.gain.setValueAtTime(vol * 0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  function playCueStrike(power = 0.6) {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320 + power * 240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);

    gain.gain.setValueAtTime(Math.min(0.65, 0.15 + power * 0.5), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  function playRailThud(intensity = 0.4) {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.07);

    gain.gain.setValueAtTime(Math.min(0.35, intensity * 0.3), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  function playPocketDrop() {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.18);

    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  // --------------------------------------------------------------------------
  // 6. ESCENA 3D THREE.JS (AMBIENTE COSTERO SIN TECHO + LÁMPARA OCULTABLE)
  // --------------------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x132638);
  scene.fog = new THREE.FogExp2(0x162b3e, 0.02);

  const camera = new THREE.PerspectiveCamera(
    46,
    window.innerWidth / window.innerHeight,
    0.04,
    120
  );
  camera.up.set(0, 1, 0);

  const camPosCurrent = new THREE.Vector3(0, TABLE_Y + 2.45, 2.35);
  const camLookCurrent = new THREE.Vector3(0, TABLE_Y, 0);
  camera.position.copy(camPosCurrent);
  camera.lookAt(camLookCurrent);

  // Iluminación cálida costera + foco cenital de mesa
  const hemiLight = new THREE.HemisphereLight(0xffe8c2, 0x1e3a4c, 0.85);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffdfb0, 1.15);
  sunLight.position.set(6.5, 8.2, -5.5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 25;
  const dCam = 3.2;
  sunLight.shadow.camera.left = -dCam;
  sunLight.shadow.camera.right = dCam;
  sunLight.shadow.camera.top = dCam;
  sunLight.shadow.camera.bottom = -dCam;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  const tableLight = new THREE.PointLight(0xfff6e0, 1.35, 7.5, 1.4);
  tableLight.position.set(0, TABLE_Y + 1.55, 0);
  tableLight.castShadow = true;
  tableLight.shadow.mapSize.set(1024, 1024);
  scene.add(tableLight);

  // Grupo de lámpara colgante (se oculta en Bola en Mano, Vista General Alta y Primer Plano Tronera)
  const lampGroup = new THREE.Group();
  function buildHangingLamp() {
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4a34a,
      metalness: 0.78,
      roughness: 0.25
    });
    const shadeMat = new THREE.MeshStandardMaterial({
      color: 0x0f4c3a,
      roughness: 0.38,
      metalness: 0.15,
      side: THREE.DoubleSide
    });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff5d6 });

    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.35, 14), brassMat);
    beam.rotation.x = Math.PI * 0.5;
    beam.position.set(0, TABLE_Y + 1.85, 0);
    lampGroup.add(beam);

    [-0.48, 0.48].forEach((zOff) => {
      const shade = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 0.16, 24, 1, true),
        shadeMat
      );
      shade.position.set(0, TABLE_Y + 1.73, zOff);
      lampGroup.add(shade);

      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.008, 10, 28), brassMat);
      rim.rotation.x = Math.PI * 0.5;
      rim.position.set(0, TABLE_Y + 1.65, zOff);
      lampGroup.add(rim);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 14), bulbMat);
      bulb.position.set(0, TABLE_Y + 1.66, zOff);
      lampGroup.add(bulb);
    });

    scene.add(lampGroup);
  }
  buildHangingLamp();

  // Entorno costero abierto (SIN TECHO NI PÉRGOLA SUPERIOR)
  function buildCoastalEnvironment() {
    const deckCanvas = document.createElement('canvas');
    deckCanvas.width = 512;
    deckCanvas.height = 512;
    const dCtx = deckCanvas.getContext('2d');
    dCtx.fillStyle = '#4a3222';
    dCtx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 16; i++) {
      const y = i * 32;
      dCtx.fillStyle = i % 2 === 0 ? '#543927' : '#462f20';
      dCtx.fillRect(0, y + 1, 512, 30);
      dCtx.fillStyle = '#291a10';
      dCtx.fillRect(0, y, 512, 2);
    }
    const deckTex = new THREE.CanvasTexture(deckCanvas);
    deckTex.wrapS = THREE.RepeatWrapping;
    deckTex.wrapT = THREE.RepeatWrapping;
    deckTex.repeat.set(8, 8);

    const deckMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.72, metalness: 0.05 })
    );
    deckMesh.rotation.x = -Math.PI * 0.5;
    deckMesh.receiveShadow = true;
    scene.add(deckMesh);

    const oceanMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(140, 140),
      new THREE.MeshStandardMaterial({
        color: 0x0e4d6e,
        roughness: 0.25,
        metalness: 0.45
      })
    );
    oceanMesh.rotation.x = -Math.PI * 0.5;
    oceanMesh.position.y = -0.35;
    scene.add(oceanMesh);

    const railMat = new THREE.MeshStandardMaterial({ color: 0x5c3c26, roughness: 0.65 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x99d5e8,
      transparent: true,
      opacity: 0.22,
      roughness: 0.12
    });
    const perimeter = 6.2;
    const railConfigs = [
      { x: 0, z: -perimeter, w: perimeter * 2, d: 0.08 },
      { x: 0, z: perimeter, w: perimeter * 2, d: 0.08 },
      { x: -perimeter, z: 0, w: 0.08, d: perimeter * 2 },
      { x: perimeter, z: 0, w: 0.08, d: perimeter * 2 }
    ];
    railConfigs.forEach((rc) => {
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(rc.w, 0.06, rc.d), railMat);
      topRail.position.set(rc.x, 0.92, rc.z);
      scene.add(topRail);

      const glassPanel = new THREE.Mesh(
        new THREE.BoxGeometry(rc.w > 0.1 ? rc.w - 0.1 : 0.02, 0.84, rc.d > 0.1 ? rc.d - 0.1 : 0.02),
        glassMat
      );
      glassPanel.position.set(rc.x, 0.46, rc.z);
      scene.add(glassPanel);
    });
  }
  buildCoastalEnvironment();

  // Construcción de la mesa de billar 3D
  function buildPoolTable() {
    const tableGroup = new THREE.Group();

    const feltCanvas = document.createElement('canvas');
    feltCanvas.width = 256;
    feltCanvas.height = 256;
    const fCtx = feltCanvas.getContext('2d');
    fCtx.fillStyle = '#0d6e4c';
    fCtx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4500; i++) {
      fCtx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)';
      fCtx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
    const feltTex = new THREE.CanvasTexture(feltCanvas);
    feltTex.wrapS = THREE.RepeatWrapping;
    feltTex.wrapT = THREE.RepeatWrapping;
    feltTex.repeat.set(6, 12);

    const bedMesh = new THREE.Mesh(
      new THREE.BoxGeometry(PLAY_W + 0.14, 0.08, PLAY_D + 0.14),
      new THREE.MeshStandardMaterial({ map: feltTex, roughness: 0.82, metalness: 0.02 })
    );
    bedMesh.position.y = TABLE_Y - 0.04;
    bedMesh.receiveShadow = true;
    tableGroup.add(bedMesh);

    const lineMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.22
    });
    const headLine = new THREE.Mesh(new THREE.PlaneGeometry(PLAY_W - 0.02, 0.004), lineMat);
    headLine.rotation.x = -Math.PI * 0.5;
    headLine.position.set(0, TABLE_Y + 0.0008, HEAD_Z);
    tableGroup.add(headLine);

    const footSpot = new THREE.Mesh(new THREE.CircleGeometry(0.009, 16), lineMat);
    footSpot.rotation.x = -Math.PI * 0.5;
    footSpot.position.set(0, TABLE_Y + 0.0008, FOOT_Z);
    tableGroup.add(footSpot);

    const cushionMat = new THREE.MeshStandardMaterial({
      color: 0x0a593d,
      roughness: 0.72
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x4b2615,
      roughness: 0.34,
      metalness: 0.08
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9a74a,
      metalness: 0.8,
      roughness: 0.25
    });

    const railH = 0.042;
    const cushionThick = 0.045;
    const frameThick = 0.11;

    [-HALF_D - cushionThick * 0.5, HALF_D + cushionThick * 0.5].forEach((zPos) => {
      const cush = new THREE.Mesh(
        new THREE.BoxGeometry(PLAY_W - 0.13, railH, cushionThick),
        cushionMat
      );
      cush.position.set(0, TABLE_Y + railH * 0.5, zPos);
      cush.castShadow = true;
      cush.receiveShadow = true;
      tableGroup.add(cush);

      const sign = Math.sign(zPos);
      const wood = new THREE.Mesh(
        new THREE.BoxGeometry(PLAY_W + frameThick * 2 + cushionThick * 2, railH + 0.015, frameThick),
        woodMat
      );
      wood.position.set(0, TABLE_Y + railH * 0.45, zPos + sign * (cushionThick * 0.5 + frameThick * 0.5));
      wood.castShadow = true;
      tableGroup.add(wood);
    });

    const segLen = HALF_D - 0.135;
    [-HALF_W - cushionThick * 0.5, HALF_W + cushionThick * 0.5].forEach((xPos) => {
      [-HALF_D * 0.5 - 0.01, HALF_D * 0.5 + 0.01].forEach((zSeg) => {
        const cush = new THREE.Mesh(
          new THREE.BoxGeometry(cushionThick, railH, segLen),
          cushionMat
        );
        cush.position.set(xPos, TABLE_Y + railH * 0.5, zSeg);
        cush.castShadow = true;
        cush.receiveShadow = true;
        tableGroup.add(cush);
      });

      const sign = Math.sign(xPos);
      const wood = new THREE.Mesh(
        new THREE.BoxGeometry(frameThick, railH + 0.015, PLAY_D + cushionThick * 2),
        woodMat
      );
      wood.position.set(xPos + sign * (cushionThick * 0.5 + frameThick * 0.5), TABLE_Y + railH * 0.45, 0);
      wood.castShadow = true;
      tableGroup.add(wood);
    });

    const holeMat = new THREE.MeshBasicMaterial({ color: 0x050709 });
    POCKETS.forEach((p) => {
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r * 0.85, 0.05, 24), holeMat);
      hole.position.set(p.x, TABLE_Y - 0.018, p.z);
      tableGroup.add(hole);

      const collar = new THREE.Mesh(
        new THREE.TorusGeometry(p.r + 0.008, 0.008, 10, 24),
        brassMat
      );
      collar.rotation.x = Math.PI * 0.5;
      collar.position.set(p.x, TABLE_Y + 0.025, p.z);
      tableGroup.add(collar);
    });

    const diamondGeo = new THREE.OctahedronGeometry(0.007, 0);
    [-0.355, 0, 0.355].forEach((dx) => {
      [-HALF_D - 0.095, HALF_D + 0.095].forEach((dz) => {
        const d = new THREE.Mesh(diamondGeo, brassMat);
        d.scale.set(1, 0.25, 1.5);
        d.position.set(dx, TABLE_Y + railH + 0.011, dz);
        tableGroup.add(d);
      });
    });
    [-1.065, -0.71, -0.355, 0.355, 0.71, 1.065].forEach((dz) => {
      [-HALF_W - 0.095, HALF_W + 0.095].forEach((dx) => {
        const d = new THREE.Mesh(diamondGeo, brassMat);
        d.scale.set(1.5, 0.25, 1);
        d.position.set(dx, TABLE_Y + railH + 0.011, dz);
        tableGroup.add(d);
      });
    });

    const apron = new THREE.Mesh(
      new THREE.BoxGeometry(PLAY_W + 0.18, 0.16, PLAY_D + 0.18),
      woodMat
    );
    apron.position.y = TABLE_Y - 0.14;
    tableGroup.add(apron);

    [
      [-HALF_W - 0.02, -HALF_D + 0.08],
      [HALF_W + 0.02, -HALF_D + 0.08],
      [-HALF_W - 0.02, HALF_D - 0.08],
      [HALF_W + 0.02, HALF_D - 0.08]
    ].forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.055, TABLE_Y - 0.18, 16),
        woodMat
      );
      leg.position.set(lx, (TABLE_Y - 0.18) * 0.5, lz);
      leg.castShadow = true;
      tableGroup.add(leg);
    });

    scene.add(tableGroup);
  }
  buildPoolTable();

  // --------------------------------------------------------------------------
  // 7. GENERACIÓN DE TEXTURAS DE BOLAS (0 A 15), TACO Y GHOST BALL
  // --------------------------------------------------------------------------
  const ballGeo = new THREE.SphereGeometry(BALL_R, 32, 24);
  const ballMaterialsCache = {};

  function getBallMaterial(num) {
    if (ballMaterialsCache[num]) return ballMaterialsCache[num];

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d');

    if (num === 0) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, 256, 128);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(64, 64, 7, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const isStripe = num >= 9;
      const color = BALL_COLORS[num] || '#eab308';

      if (isStripe) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, 256, 128);
        ctx.fillStyle = color;
        ctx.fillRect(0, 32, 256, 64);
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 256, 128);
      }

      [64, 192].forEach((cx) => {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(cx, 64, 21, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 22px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(num), cx, 65);
      });
    }

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.14,
      metalness: 0.04
    });
    ballMaterialsCache[num] = mat;
    return mat;
  }

  let balls = [];
  let cueBall = null;

  function createBall(num, x, z) {
    const mesh = new THREE.Mesh(ballGeo, getBallMaterial(num));
    mesh.position.set(x, BALL_Y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);

    const ballObj = {
      num,
      mesh,
      vx: 0,
      vz: 0,
      spinX: 0,
      spinY: 0,
      pocketed: false,
      sinking: false,
      sinkTarget: null
    };
    balls.push(ballObj);
    if (num === 0) cueBall = ballObj;
    return ballObj;
  }

  function clearAllBalls() {
    balls.forEach((b) => scene.remove(b.mesh));
    balls = [];
    cueBall = null;
  }

  // Taco de billar 3D
  const cueGroup = new THREE.Group();
  function buildCueStick() {
    const cueLen = 1.44;
    const shaftMat = new THREE.MeshStandardMaterial({ color: 0xf3d7a8, roughness: 0.32 });
    const buttMat = new THREE.MeshStandardMaterial({ color: 0x3b1c0e, roughness: 0.28 });
    const tipMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.7 });

    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.0065, 0.014, 14), tipMat);
    tip.rotation.x = Math.PI * 0.5;
    tip.position.z = -0.007;
    cueGroup.add(tip);

    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0065, 0.011, cueLen * 0.52, 16),
      shaftMat
    );
    shaft.rotation.x = Math.PI * 0.5;
    shaft.position.z = -cueLen * 0.26 - 0.014;
    shaft.castShadow = true;
    cueGroup.add(shaft);

    const butt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.016, cueLen * 0.48, 16),
      buttMat
    );
    butt.rotation.x = Math.PI * 0.5;
    butt.position.z = -cueLen * 0.76 - 0.014;
    butt.castShadow = true;
    cueGroup.add(butt);

    scene.add(cueGroup);
  }
  buildCueStick();

  // Sistema de apuntado Ghost Ball + Líneas de trayectoria
  const ghostBallMesh = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_R, 24, 18),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.36
    })
  );
  scene.add(ghostBallMesh);

  const bihRingMesh = new THREE.Mesh(
    new THREE.RingGeometry(BALL_R * 1.15, BALL_R * 1.55, 28),
    new THREE.MeshBasicMaterial({
      color: 0x34d399,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85
    })
  );
  bihRingMesh.rotation.x = -Math.PI * 0.5;
  bihRingMesh.visible = false;
  scene.add(bihRingMesh);

  function createGuideLine(colorHex, opacity = 0.75) {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3()
    ]);
    const mat = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity
    });
    const line = new THREE.Line(geo, mat);
    scene.add(line);
    return line;
  }

  const aimMainLine = createGuideLine(0xfef08a, 0.82);
  const targetPathLine = createGuideLine(0x38bdf8, 0.85);
  const cueDeflectLine = createGuideLine(0xffffff, 0.48);

  // --------------------------------------------------------------------------
  // 8. FORMACIONES DE BOLAS POR MODALIDAD (BOLA 8, 53 PUNTOS, BOLA 9)
  // --------------------------------------------------------------------------
  function setupRackForMode(mode) {
    clearAllBalls();
    createBall(0, 0, HEAD_Z);

    const gap = BALL_R * 2 + 0.0005;
    const rowStepZ = gap * Math.cos(Math.PI / 6);

    if (mode === '8BALL') {
      const rows = [
        [1],
        [2, 9],
        [3, 8, 10],
        [11, 4, 12, 5],
        [6, 13, 7, 14, 15]
      ];
      rows.forEach((row, rIdx) => {
        const z = FOOT_Z - rIdx * rowStepZ;
        const startX = -((row.length - 1) * gap) * 0.5;
        row.forEach((num, cIdx) => {
          createBall(num, startX + cIdx * gap, z);
        });
      });
    } else if (mode === '53PTS') {
      const rows = [
        [6],
        [7, 8],
        [9, 15, 10],
        [11, 12, 13, 14]
      ];
      rows.forEach((row, rIdx) => {
        const z = FOOT_Z - rIdx * rowStepZ;
        const startX = -((row.length - 1) * gap) * 0.5;
        row.forEach((num, cIdx) => {
          createBall(num, startX + cIdx * gap, z);
        });
      });
    } else if (mode === '9BALL') {
      const diamondRows = [
        [1],
        [2, 3],
        [4, 9, 5],
        [6, 7],
        [8]
      ];
      diamondRows.forEach((row, rIdx) => {
        const z = FOOT_Z - rIdx * rowStepZ;
        const startX = -((row.length - 1) * gap) * 0.5;
        row.forEach((num, cIdx) => {
          createBall(num, startX + cIdx * gap, z);
        });
      });
    }
  }

  function getLowestActiveBallNumber() {
    let minNum = Infinity;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (!b.pocketed && !b.sinking && b.num > 0 && b.num < minNum) {
        minNum = b.num;
      }
    }
    return minNum === Infinity ? null : minNum;
  }

  function respotBall(ballObj) {
    if (!ballObj) return;
    ballObj.pocketed = false;
    ballObj.sinking = false;
    ballObj.sinkTarget = null;
    ballObj.vx = 0;
    ballObj.vz = 0;
    ballObj.spinX = 0;
    ballObj.spinY = 0;
    ballObj.mesh.visible = true;
    ballObj.mesh.scale.set(1, 1, 1);

    let testX = 0;
    let testZ = FOOT_Z;
    const minSpacing = BALL_R * 2.05;

    for (let attempt = 0; attempt < 40; attempt++) {
      let blocked = false;
      for (let i = 0; i < balls.length; i++) {
        const other = balls[i];
        if (other === ballObj || other.pocketed) continue;
        const dx = other.mesh.position.x - testX;
        const dz = other.mesh.position.z - testZ;
        if (dx * dx + dz * dz < minSpacing * minSpacing) {
          blocked = true;
          break;
        }
      }
      if (!blocked) break;
      testZ -= BALL_R * 2.08;
      if (testZ < -HALF_D + BALL_R * 1.5) {
        testZ = FOOT_Z + BALL_R * 2.2;
      }
    }

    ballObj.mesh.position.set(testX, BALL_Y, testZ);
  }

  // --------------------------------------------------------------------------
  // 9. DETECCIÓN DE TIRO GANADOR PARA CÁMARA 3 (PRIMER PLANO DE TRONERA)
  // --------------------------------------------------------------------------
  function isWinningDecisiveBall(ballObj) {
    if (!ballObj || ballObj.num === 0 || ballObj.pocketed) return false;
    const activePlayer = players[currentTurn];

    if (gameMode === '8BALL') {
      if (ballObj.num !== 8 || isBreakShot || !activePlayer.group) return false;
      const groupBallsLeft = balls.filter(
        (b) =>
          !b.pocketed &&
          (activePlayer.group === 'SOLIDS' ? b.num >= 1 && b.num <= 7 : b.num >= 9 && b.num <= 15)
      ).length;
      return groupBallsLeft === 0;
    }

    if (gameMode === '9BALL') {
      if (ballObj.num !== 9) return false;
      // En Bola 9, solo es victoria válida si el primer contacto fue la bola menor (o aún no tocó y la 9 es la menor)
      const low = getLowestActiveBallNumber();
      if (firstHitBallNum !== null) {
        // Verificar que la primera bola tocada haya sido legal
        return true;
      }
      return low === 9;
    }

    if (gameMode === '53PTS') {
      return activePlayer.score + ballObj.num >= 53;
    }

    return false;
  }

  function isPathClearBetween(x1, z1, x2, z2, ignoreBallA, ignoreBallB) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-4) return true;
    const ux = dx / dist;
    const uz = dz / dist;
    const clearRadius = BALL_R * 1.92;

    for (let i = 0; i < balls.length; i++) {
      const other = balls[i];
      if (other.pocketed || other === ignoreBallA || other === ignoreBallB) continue;
      const ox = other.mesh.position.x - x1;
      const oz = other.mesh.position.z - z1;
      const proj = ox * ux + oz * uz;
      if (proj > 0 && proj < dist) {
        const perpSq = ox * ox + oz * oz - proj * proj;
        if (perpSq < clearRadius * clearRadius) {
          return false;
        }
      }
    }
    return true;
  }

  function findPocketAlignment(bx, bz, vx, vz, ballObj) {
    const speed = Math.hypot(vx, vz);
    if (speed < 0.25) return null;
    const ux = vx / speed;
    const uz = vz / speed;

    let bestPocket = null;
    let bestScore = Infinity;

    for (let i = 0; i < POCKETS.length; i++) {
      const p = POCKETS[i];
      const toX = p.x - bx;
      const toZ = p.z - bz;
      const dist = Math.hypot(toX, toZ);
      if (dist < 0.01 || dist > 2.6) continue;

      const proj = toX * ux + toZ * uz;
      if (proj <= 0) continue;

      const perpDist = Math.sqrt(Math.max(0, dist * dist - proj * proj));
      // Verificar que la trayectoria pasa por la boca de la tronera y que la velocidad alcanza
      if (perpDist <= p.r * 0.92 && speed >= dist * 0.85) {
        if (isPathClearBetween(bx, bz, p.x, p.z, ballObj, cueBall)) {
          if (dist < bestScore) {
            bestScore = dist;
            bestPocket = p;
          }
        }
      }
    }
    return bestPocket;
  }

  function evaluateWinningPocketCloseUp() {
    if (gameState !== 'SHOT_IN_PROGRESS' || cueBallScratched) {
      pocketCloseUp.active = false;
      return;
    }

    // Si la blanca va directo hacia una tronera, no activar cámara ganadora
    if (cueBall && !cueBall.pocketed) {
      const cueHazard = findPocketAlignment(
        cueBall.mesh.position.x,
        cueBall.mesh.position.z,
        cueBall.vx,
        cueBall.vz,
        cueBall
      );
      if (cueHazard) {
        pocketCloseUp.active = false;
        return;
      }
    }

    // 1. Si ya hay una bola decisiva activa en primer plano, mantenerla hasta que caiga o pierda línea
    if (pocketCloseUp.active && pocketCloseUp.ball) {
      const b = pocketCloseUp.ball;
      if (b.sinking || b.pocketed) {
        pocketCloseUp.holdTimer = Math.max(pocketCloseUp.holdTimer, 0.55);
        return;
      }
      const stillOnLine = findPocketAlignment(
        b.mesh.position.x,
        b.mesh.position.z,
        b.vx,
        b.vz,
        b
      );
      if (stillOnLine) {
        pocketCloseUp.pocket = stillOnLine;
        return;
      } else {
        pocketCloseUp.active = false;
        pocketCloseUp.ball = null;
        pocketCloseUp.pocket = null;
      }
    }

    // 2. Comprobar si alguna bola decisiva en movimiento va directa a una tronera
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (!isWinningDecisiveBall(b)) continue;
      if (b.sinking) {
        pocketCloseUp.active = true;
        pocketCloseUp.ball = b;
        pocketCloseUp.pocket = b.sinkTarget || POCKETS[0];
        pocketCloseUp.holdTimer = 0.65;
        return;
      }
      const targetPocket = findPocketAlignment(
        b.mesh.position.x,
        b.mesh.position.z,
        b.vx,
        b.vz,
        b
      );
      if (targetPocket) {
        pocketCloseUp.active = true;
        pocketCloseUp.ball = b;
        pocketCloseUp.pocket = targetPocket;
        pocketCloseUp.holdTimer = 0.65;
        return;
      }
    }

    // 3. Predicción inmediata tras el golpe de la blanca hacia la bola decisiva
    if (cueBall && !cueBall.pocketed && Math.hypot(cueBall.vx, cueBall.vz) > 0.35) {
      const cSpeed = Math.hypot(cueBall.vx, cueBall.vz);
      const dirX = cueBall.vx / cSpeed;
      const dirZ = cueBall.vz / cSpeed;
      const hitRadius = BALL_R * 2;

      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (!isWinningDecisiveBall(b)) continue;

        const toX = b.mesh.position.x - cueBall.mesh.position.x;
        const toZ = b.mesh.position.z - cueBall.mesh.position.z;
        const proj = toX * dirX + toZ * dirZ;
        if (proj <= 0) continue;

        const perpSq = toX * toX + toZ * toZ - proj * proj;
        if (perpSq < hitRadius * hitRadius) {
          const thc = Math.sqrt(hitRadius * hitRadius - perpSq);
          const tHit = proj - thc;
          if (tHit > 0 && tHit < 1.8) {
            const ghostX = cueBall.mesh.position.x + dirX * tHit;
            const ghostZ = cueBall.mesh.position.z + dirZ * tHit;
            const impX = b.mesh.position.x - ghostX;
            const impZ = b.mesh.position.z - ghostZ;
            const impLen = Math.hypot(impX, impZ) || 1;
            const estSpeed = cSpeed * 0.85;
            const predictedPocket = findPocketAlignment(
              b.mesh.position.x,
              b.mesh.position.z,
              (impX / impLen) * estSpeed,
              (impZ / impLen) * estSpeed,
              b
            );
            if (predictedPocket && isPathClearBetween(cueBall.mesh.position.x, cueBall.mesh.position.z, ghostX, ghostZ, cueBall, b)) {
              pocketCloseUp.active = true;
              pocketCloseUp.ball = b;
              pocketCloseUp.pocket = predictedPocket;
              pocketCloseUp.holdTimer = 0.65;
              return;
            }
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 10. INICIO DE PARTIDA, FLUJO DE TURNOS Y REGLAS POR MODALIDAD
  // --------------------------------------------------------------------------
  function showToast(msg) {
    toastBanner.textContent = msg;
    toastBanner.classList.remove('hidden');
    toastBanner.style.animation = 'none';
    void toastBanner.offsetWidth;
    toastBanner.style.animation = '';
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      toastBanner.classList.add('hidden');
    }, 2600);
  }

  function startNewMatch(selectedMode) {
    if (selectedMode) gameMode = selectedMode;
    syncModeButtonsUI();

    players[1] = {
      name: connectedControllers[0]?.name || 'JUGADOR 1',
      group: null,
      score: 0,
      pocketed: [],
      shots: 0,
      fouls: 0
    };
    players[2] = {
      name: isCpuEnabled ? 'CPU PRO' : (connectedControllers[1]?.name || 'JUGADOR 2'),
      group: null,
      score: 0,
      pocketed: [],
      shots: 0,
      fouls: 0
    };

    currentTurn = 1;
    isBreakShot = true;
    aimAngle = Math.PI;
    camAimYaw = Math.PI;
    shotOverviewYaw = Math.PI;
    manualOverviewToggle = false;
    pocketCloseUp.active = false;
    pocketCloseUp.ball = null;
    pocketCloseUp.pocket = null;
    pocketCloseUp.holdTimer = 0;

    shotPower = 0;
    isChargingShot = false;
    setSpin(0, 0);

    setupRackForMode(gameMode);

    modeMenuOverlay.classList.add('hidden');
    victoryOverlay.classList.add('hidden');

    enterBallInHand(true);
    showToast(`MODALIDAD: ${MODE_META[gameMode].title} • COLOCA LA BLANCA PARA SACAR`);
    updateHUD();
  }

  function enterBallInHand(breakPlacement = false) {
    gameState = 'BALL_IN_HAND';
    manualOverviewToggle = false;
    pocketCloseUp.active = false;
    isBreakShot = breakPlacement;
    shotPower = 0;
    isChargingShot = false;
    remoteJoyX = 0;
    remoteJoyY = 0;

    if (cueBall) {
      cueBall.pocketed = false;
      cueBall.sinking = false;
      cueBall.vx = 0;
      cueBall.vz = 0;
      cueBall.mesh.visible = true;
      cueBall.mesh.scale.set(1, 1, 1);
      if (breakPlacement) {
        cueBall.mesh.position.set(0, BALL_Y, HEAD_Z + 0.18);
      } else {
        cueBall.mesh.position.set(0, BALL_Y, HEAD_Z);
      }
      validateCueBallPlacement();
    }

    updateHUD();
  }

  function validateCueBallPlacement() {
    if (!cueBall) return false;
    const pos = cueBall.mesh.position;
    const minX = -HALF_W + BALL_R + 0.004;
    const maxX = HALF_W - BALL_R - 0.004;
    const minZ = isBreakShot ? HEAD_Z : -HALF_D + BALL_R + 0.004;
    const maxZ = HALF_D - BALL_R - 0.004;

    pos.x = Math.max(minX, Math.min(maxX, pos.x));
    pos.z = Math.max(minZ, Math.min(maxZ, pos.z));
    pos.y = BALL_Y;

    let overlap = false;
    const minDist = BALL_R * 2.04;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b === cueBall || b.pocketed) continue;
      const dx = b.mesh.position.x - pos.x;
      const dz = b.mesh.position.z - pos.z;
      if (dx * dx + dz * dz < minDist * minDist) {
        overlap = true;
        break;
      }
    }

    validBallInHand = !overlap;
    bihRingMesh.position.set(pos.x, TABLE_Y + 0.002, pos.z);
    bihRingMesh.material.color.setHex(validBallInHand ? 0x34d399 : 0xef4444);
    return validBallInHand;
  }

  function confirmBallInHandPlacement() {
    if (gameState !== 'BALL_IN_HAND') return false;
    if (!validateCueBallPlacement()) {
      showToast('POSICIÓN INVÁLIDA • SEPARA LA BLANCA DE OTRAS BOLAS');
      return false;
    }
    gameState = 'AIMING';
    manualOverviewToggle = false;
    bihRingMesh.visible = false;

    const target = findSuggestedTargetBall(currentTurn);
    if (target && cueBall) {
      const dx = target.mesh.position.x - cueBall.mesh.position.x;
      const dz = target.mesh.position.z - cueBall.mesh.position.z;
      aimAngle = Math.atan2(dx, dz);
    } else {
      aimAngle = Math.PI;
    }

    if (isCpuEnabled && currentTurn === 2) {
      cpuThinkTimer = 0.85;
    }
    updateHUD();
    return true;
  }

  function executeShot(powerOverride = null) {
    if (gameState !== 'AIMING' || !cueBall) return;
    const p = powerOverride !== null ? powerOverride : shotPower;
    if (p < 0.04) {
      shotPower = 0;
      isChargingShot = false;
      updatePowerRingUI(0);
      return;
    }

    ensureAudio();
    playCueStrike(p);

    const maxSpeed = 6.2;
    const speed = (0.14 + Math.pow(p, 1.35) * 0.86) * maxSpeed;
    const dirX = Math.sin(aimAngle);
    const dirZ = Math.cos(aimAngle);

    cueBall.vx = dirX * speed;
    cueBall.vz = dirZ * speed;
    cueBall.spinX = spinX * speed * 0.35;
    cueBall.spinY = spinY * speed * 0.55;

    players[currentTurn].shots += 1;
    firstHitBallNum = null;
    railContactAfterHit = false;
    pocketedThisTurn = [];
    cueBallScratched = false;

    shotPower = 0;
    isChargingShot = false;
    updatePowerRingUI(0);

    // Fijar orientación de Cámara 2 (Vista General Completa de la Mesa) desde el ángulo del tiro
    shotOverviewYaw = aimAngle;
    manualOverviewToggle = false;
    pocketCloseUp.active = false;
    pocketCloseUp.ball = null;
    pocketCloseUp.pocket = null;
    pocketCloseUp.holdTimer = 0;

    gameState = 'SHOT_IN_PROGRESS';
    evaluateWinningPocketCloseUp();
    updateHUD();
  }

  function declareVictory(winnerNum, reasonText) {
    gameState = 'GAME_OVER';
    const winner = players[winnerNum];

    // Iniciar la órbita lenta de victoria desde el ángulo actual de cámara para evitar saltos
    const dx = camPosCurrent.x;
    const dz = camPosCurrent.z;
    victoryOrbitYaw = Math.hypot(dx, dz) > 0.1 ? Math.atan2(dx, dz) : Math.PI * 0.78;

    victoryModeBadge.textContent = MODE_META[gameMode].badge;
    victoryWinnerEl.textContent = `GANADOR: ${winner.name}`;
    victoryReasonEl.textContent = reasonText;
    sbColMetric.textContent = MODE_META[gameMode].metricHeader;

    sbP1Name.textContent = players[1].name;
    sbP2Name.textContent = players[2].name;
    sbP1Shots.textContent = players[1].shots;
    sbP2Shots.textContent = players[2].shots;
    sbP1Fouls.textContent = players[1].fouls;
    sbP2Fouls.textContent = players[2].fouls;

    if (gameMode === '8BALL') {
      sbP1Group.textContent =
        players[1].group === 'SOLIDS' ? 'LISAS' : players[1].group === 'STRIPES' ? 'RAYADAS' : 'ABIERTA';
      sbP2Group.textContent =
        players[2].group === 'SOLIDS' ? 'LISAS' : players[2].group === 'STRIPES' ? 'RAYADAS' : 'ABIERTA';
    } else if (gameMode === '53PTS') {
      sbP1Group.textContent = `${players[1].score} / 53 PTS`;
      sbP2Group.textContent = `${players[2].score} / 53 PTS`;
    } else if (gameMode === '9BALL') {
      sbP1Group.textContent = `${players[1].pocketed.length} BOLAS`;
      sbP2Group.textContent = `${players[2].pocketed.length} BOLAS`;
    }

    syncModeButtonsUI();
    victoryOverlay.classList.remove('hidden');
    updateHUD();
  }

  function evaluateShotOutcome() {
    pocketCloseUp.active = false;
    pocketCloseUp.ball = null;
    pocketCloseUp.pocket = null;
    pocketCloseUp.holdTimer = 0;

    const activePlayer = players[currentTurn];
    const opponentNum = currentTurn === 1 ? 2 : 1;
    const opponentPlayer = players[opponentNum];

    // ----------------------------------------------------------------------
    // REGLAS MODALIDAD A: 53 PUNTOS (Bolas 6 a 15)
    // ----------------------------------------------------------------------
    if (gameMode === '53PTS') {
      const foul = cueBallScratched || firstHitBallNum === null;

      if (foul) {
        activePlayer.fouls += 1;
        pocketedThisTurn.forEach((b) => respotBall(b));
        isBreakShot = false;
        currentTurn = opponentNum;
        showToast(
          cueBallScratched
            ? `FALTA: BLANCA EMBOCADA • BOLA EN MANO PARA ${opponentPlayer.name}`
            : `FALTA: NO TOCÓ NINGUNA BOLA • BOLA EN MANO PARA ${opponentPlayer.name}`
        );
        enterBallInHand(false);
        return;
      }

      isBreakShot = false;
      let pointsEarned = 0;
      pocketedThisTurn.forEach((b) => {
        pointsEarned += b.num;
        activePlayer.pocketed.push(b.num);
      });
      activePlayer.score += pointsEarned;

      if (activePlayer.score >= 53) {
        updateHUD();
        declareVictory(currentTurn, `ALCANZÓ ${activePlayer.score} PUNTOS (META: 53 PTS)`);
        return;
      }

      const remaining = balls.filter((b) => !b.pocketed && b.num > 0).length;
      if (remaining === 0) {
        const w = players[1].score >= players[2].score ? 1 : 2;
        declareVictory(w, `MESA COMPLETADA • ${players[w].score} PUNTOS`);
        return;
      }

      if (pocketedThisTurn.length > 0) {
        showToast(`+${pointsEarned} PTS (${activePlayer.score}/53) • CONTINÚA ${activePlayer.name}`);
        gameState = 'AIMING';
      } else {
        currentTurn = opponentNum;
        gameState = 'AIMING';
      }
      updateHUD();
      if (isCpuEnabled && currentTurn === 2 && gameState === 'AIMING') {
        cpuThinkTimer = 0.9;
      }
      return;
    }

    // ----------------------------------------------------------------------
    // REGLAS MODALIDAD B: BOLA 9 (9-Ball, Bolas 1 a 9 en rombo)
    // ----------------------------------------------------------------------
    if (gameMode === '9BALL') {
      let requiredTarget = Infinity;
      balls.forEach((b) => {
        if (b.num > 0 && (!b.pocketed || pocketedThisTurn.includes(b))) {
          if (b.num < requiredTarget) requiredTarget = b.num;
        }
      });

      const hitWrongBall = firstHitBallNum === null || firstHitBallNum !== requiredTarget;
      const foul = cueBallScratched || hitWrongBall;
      const nineBallPocketed = pocketedThisTurn.find((b) => b.num === 9);

      if (foul) {
        activePlayer.fouls += 1;
        if (nineBallPocketed) {
          respotBall(nineBallPocketed);
        }
        pocketedThisTurn.forEach((b) => {
          if (b.num !== 9) activePlayer.pocketed.push(b.num);
        });

        isBreakShot = false;
        currentTurn = opponentNum;
        let reason = `FALTA • BOLA EN MANO PARA ${opponentPlayer.name}`;
        if (cueBallScratched) {
          reason = `FALTA: BLANCA EMBOCADA • BOLA EN MANO PARA ${opponentPlayer.name}`;
        } else if (firstHitBallNum === null) {
          reason = `FALTA: NO TOCÓ LA BOLA ${requiredTarget} • BOLA EN MANO`;
        } else {
          reason = `FALTA: TOCÓ BOLA ${firstHitBallNum} ANTES QUE LA ${requiredTarget}`;
        }
        showToast(reason);
        enterBallInHand(false);
        return;
      }

      isBreakShot = false;
      pocketedThisTurn.forEach((b) => {
        activePlayer.pocketed.push(b.num);
      });

      if (nineBallPocketed) {
        updateHUD();
        declareVictory(currentTurn, 'BOLA 9 EMBOCADA LEGALMENTE');
        return;
      }

      if (pocketedThisTurn.length > 0) {
        const nextLow = getLowestActiveBallNumber();
        showToast(`BOLA EMBOCADA • SIGUE ${activePlayer.name} (OBJETIVO: BOLA ${nextLow})`);
        gameState = 'AIMING';
      } else {
        currentTurn = opponentNum;
        gameState = 'AIMING';
      }
      updateHUD();
      if (isCpuEnabled && currentTurn === 2 && gameState === 'AIMING') {
        cpuThinkTimer = 0.9;
      }
      return;
    }

    // ----------------------------------------------------------------------
    // REGLAS MODALIDAD CLÁSICA: BOLA 8 (15 Bolas)
    // ----------------------------------------------------------------------
    const eightBall = pocketedThisTurn.find((b) => b.num === 8);
    const objectBallsPocketed = pocketedThisTurn.filter((b) => b.num !== 8);

    let wrongFirstHit = false;
    if (firstHitBallNum === null) {
      wrongFirstHit = true;
    } else if (!isBreakShot && activePlayer.group) {
      const remainingGroupCount = balls.filter(
        (b) =>
          !b.pocketed &&
          !pocketedThisTurn.includes(b) &&
          (activePlayer.group === 'SOLIDS' ? b.num >= 1 && b.num <= 7 : b.num >= 9 && b.num <= 15)
      ).length;

      if (remainingGroupCount === 0) {
        if (firstHitBallNum !== 8) wrongFirstHit = true;
      } else {
        const hitIsSolid = firstHitBallNum >= 1 && firstHitBallNum <= 7;
        const hitIsStripe = firstHitBallNum >= 9 && firstHitBallNum <= 15;
        if (firstHitBallNum === 8) wrongFirstHit = true;
        else if (activePlayer.group === 'SOLIDS' && !hitIsSolid) wrongFirstHit = true;
        else if (activePlayer.group === 'STRIPES' && !hitIsStripe) wrongFirstHit = true;
      }
    }

    const foul = cueBallScratched || wrongFirstHit;

    objectBallsPocketed.forEach((b) => {
      if (b.num >= 1 && b.num <= 7) {
        if (players[1].group === 'SOLIDS') players[1].pocketed.push(b.num);
        else if (players[2].group === 'SOLIDS') players[2].pocketed.push(b.num);
      } else if (b.num >= 9 && b.num <= 15) {
        if (players[1].group === 'STRIPES') players[1].pocketed.push(b.num);
        else if (players[2].group === 'STRIPES') players[2].pocketed.push(b.num);
      }
    });

    if (eightBall) {
      if (isBreakShot) {
        respotBall(eightBall);
      } else {
        const groupBallsLeft = balls.filter(
          (b) =>
            !b.pocketed &&
            (activePlayer.group === 'SOLIDS' ? b.num >= 1 && b.num <= 7 : b.num >= 9 && b.num <= 15)
        ).length;

        if (!activePlayer.group || groupBallsLeft > 0 || foul) {
          activePlayer.fouls += 1;
          declareVictory(
            opponentNum,
            foul
              ? `${activePlayer.name} COMETIÓ FALTA AL EMBOCAR LA BOLA 8`
              : `${activePlayer.name} EMBOCÓ LA BOLA 8 ANTES DE TIEMPO`
          );
          return;
        } else {
          declareVictory(currentTurn, 'BOLA 8 EMBOCADA LEGALMENTE');
          return;
        }
      }
    }

    if (foul) {
      activePlayer.fouls += 1;
      isBreakShot = false;
      currentTurn = opponentNum;
      showToast(
        cueBallScratched
          ? `FALTA: BLANCA EMBOCADA • BOLA EN MANO PARA ${opponentPlayer.name}`
          : `FALTA DE GOLPEO • BOLA EN MANO PARA ${opponentPlayer.name}`
      );
      enterBallInHand(false);
      return;
    }

    let keepTurn = false;
    if (!isBreakShot && !activePlayer.group && objectBallsPocketed.length > 0) {
      const firstIn = objectBallsPocketed[0];
      if (firstIn.num >= 1 && firstIn.num <= 7) {
        activePlayer.group = 'SOLIDS';
        opponentPlayer.group = 'STRIPES';
      } else {
        activePlayer.group = 'STRIPES';
        opponentPlayer.group = 'SOLIDS';
      }
      balls.forEach((b) => {
        if (b.pocketed && b.num > 0 && b.num !== 8) {
          if (b.num <= 7) {
            const owner = players[1].group === 'SOLIDS' ? players[1] : players[2];
            if (!owner.pocketed.includes(b.num)) owner.pocketed.push(b.num);
          } else {
            const owner = players[1].group === 'STRIPES' ? players[1] : players[2];
            if (!owner.pocketed.includes(b.num)) owner.pocketed.push(b.num);
          }
        }
      });
      showToast(
        `${activePlayer.name}: ${activePlayer.group === 'SOLIDS' ? 'LISAS (1-7)' : 'RAYADAS (9-15)'}`
      );
      keepTurn = true;
    } else if (objectBallsPocketed.length > 0) {
      if (isBreakShot || !activePlayer.group) {
        keepTurn = true;
      } else {
        keepTurn = objectBallsPocketed.some((b) =>
          activePlayer.group === 'SOLIDS' ? b.num >= 1 && b.num <= 7 : b.num >= 9 && b.num <= 15
        );
      }
    }

    isBreakShot = false;
    if (!keepTurn) {
      currentTurn = opponentNum;
    }
    gameState = 'AIMING';
    updateHUD();

    if (isCpuEnabled && currentTurn === 2 && gameState === 'AIMING') {
      cpuThinkTimer = 0.9;
    }
  }

  // --------------------------------------------------------------------------
  // 11. MOTOR DE FÍSICA DE 16 SUBPASOS
  // --------------------------------------------------------------------------
  function stepPhysics(dt) {
    if (gameState !== 'SHOT_IN_PROGRESS') return;

    const substeps = 16;
    const subDt = dt / substeps;
    const rollingFriction = Math.pow(0.42, subDt);
    const restitutionBall = 0.94;
    const restitutionRail = 0.82;

    for (let step = 0; step < substeps; step++) {
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (b.pocketed) continue;

        if (b.sinking && b.sinkTarget) {
          b.mesh.position.x += (b.sinkTarget.x - b.mesh.position.x) * 14 * subDt;
          b.mesh.position.z += (b.sinkTarget.z - b.mesh.position.z) * 14 * subDt;
          b.mesh.position.y -= 1.25 * subDt;
          const sc = Math.max(0.1, b.mesh.scale.x - 2.6 * subDt);
          b.mesh.scale.set(sc, sc, sc);
          if (b.mesh.position.y < TABLE_Y - 0.045) {
            b.sinking = false;
            b.pocketed = true;
            b.mesh.visible = false;
            b.vx = 0;
            b.vz = 0;
          }
          continue;
        }

        const speed = Math.hypot(b.vx, b.vz);
        if (speed > 0.01 && Math.abs(b.spinY) > 0.001) {
          const dirX = b.vx / speed;
          const dirZ = b.vz / speed;
          const spinForce = b.spinY * 1.45 * subDt;
          b.vx += dirX * spinForce;
          b.vz += dirZ * spinForce;
          b.spinY *= Math.pow(0.12, subDt);
        }

        b.mesh.position.x += b.vx * subDt;
        b.mesh.position.z += b.vz * subDt;

        if (speed > 0.002) {
          const rotAngle = (speed * subDt) / BALL_R;
          const axis = new THREE.Vector3(b.vz / speed, 0, -b.vx / speed).normalize();
          b.mesh.rotateOnWorldAxis(axis, rotAngle);
        }

        b.vx *= rollingFriction;
        b.vz *= rollingFriction;
        if (Math.hypot(b.vx, b.vz) < 0.012) {
          b.vx = 0;
          b.vz = 0;
          b.spinX = 0;
          b.spinY = 0;
        }

        let captured = false;
        for (let pIdx = 0; pIdx < POCKETS.length; pIdx++) {
          const p = POCKETS[pIdx];
          const dx = p.x - b.mesh.position.x;
          const dz = p.z - b.mesh.position.z;
          if (dx * dx + dz * dz < p.r * p.r) {
            b.sinking = true;
            b.sinkTarget = { x: p.x, z: p.z };
            captured = true;
            if (step === 0) playPocketDrop();
            if (b.num === 0) {
              cueBallScratched = true;
              pocketCloseUp.active = false;
            } else if (!pocketedThisTurn.includes(b)) {
              pocketedThisTurn.push(b);
            }
            break;
          }
        }
        if (captured) continue;

        const px = b.mesh.position.x;
        const pz = b.mesh.position.z;
        const nearCornerZ = Math.abs(pz) > HALF_D - 0.085;
        const nearSideZ = Math.abs(pz) < 0.072;
        const nearCornerX = Math.abs(px) > HALF_W - 0.085;

        if (!nearCornerZ && !nearSideZ) {
          if (px - BALL_R < -HALF_W) {
            b.mesh.position.x = -HALF_W + BALL_R;
            b.vx = Math.abs(b.vx) * restitutionRail;
            b.vz += b.spinX * 0.25;
            b.spinX *= 0.5;
            if (firstHitBallNum !== null) railContactAfterHit = true;
            if (Math.abs(b.vx) > 0.25) playRailThud(Math.abs(b.vx) / 4);
          } else if (px + BALL_R > HALF_W) {
            b.mesh.position.x = HALF_W - BALL_R;
            b.vx = -Math.abs(b.vx) * restitutionRail;
            b.vz -= b.spinX * 0.25;
            b.spinX *= 0.5;
            if (firstHitBallNum !== null) railContactAfterHit = true;
            if (Math.abs(b.vx) > 0.25) playRailThud(Math.abs(b.vx) / 4);
          }
        }

        if (!nearCornerX) {
          if (pz - BALL_R < -HALF_D) {
            b.mesh.position.z = -HALF_D + BALL_R;
            b.vz = Math.abs(b.vz) * restitutionRail;
            b.vx -= b.spinX * 0.25;
            b.spinX *= 0.5;
            if (firstHitBallNum !== null) railContactAfterHit = true;
            if (Math.abs(b.vz) > 0.25) playRailThud(Math.abs(b.vz) / 4);
          } else if (pz + BALL_R > HALF_D) {
            b.mesh.position.z = HALF_D - BALL_R;
            b.vz = -Math.abs(b.vz) * restitutionRail;
            b.vx += b.spinX * 0.25;
            b.spinX *= 0.5;
            if (firstHitBallNum !== null) railContactAfterHit = true;
            if (Math.abs(b.vz) > 0.25) playRailThud(Math.abs(b.vz) / 4);
          }
        }
      }

      const minDist = BALL_R * 2;
      const minDistSq = minDist * minDist;

      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (a.pocketed || a.sinking) continue;

        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (b.pocketed || b.sinking) continue;

          const dx = b.mesh.position.x - a.mesh.position.x;
          const dz = b.mesh.position.z - a.mesh.position.z;
          const distSq = dx * dx + dz * dz;

          if (distSq > 0 && distSq < minDistSq) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const nz = dz / dist;

            const overlap = (minDist - dist) * 0.5;
            a.mesh.position.x -= nx * overlap;
            a.mesh.position.z -= nz * overlap;
            b.mesh.position.x += nx * overlap;
            b.mesh.position.z += nz * overlap;

            if (firstHitBallNum === null) {
              if (a.num === 0) firstHitBallNum = b.num;
              else if (b.num === 0) firstHitBallNum = a.num;
            }

            const rvx = b.vx - a.vx;
            const rvz = b.vz - a.vz;
            const velAlongNormal = rvx * nx + rvz * nz;

            if (velAlongNormal < 0) {
              const impulse = (-(1 + restitutionBall) * velAlongNormal) * 0.5;
              a.vx -= impulse * nx;
              a.vz -= impulse * nz;
              b.vx += impulse * nx;
              b.vz += impulse * nz;

              if (Math.abs(velAlongNormal) > 0.12) {
                playBallClack(Math.abs(velAlongNormal) / 4.2);
              }
            }
          }
        }
      }
    }

    evaluateWinningPocketCloseUp();

    const anyMoving = balls.some(
      (b) => !b.pocketed && (b.sinking || Math.hypot(b.vx, b.vz) > 0.005)
    );
    if (!anyMoving) {
      evaluateShotOutcome();
    }
  }

  // --------------------------------------------------------------------------
  // 12. ACTUALIZACIÓN DE GHOST BALL, TACO Y SISTEMA CINEMATOGRÁFICO DE CÁMARAS
  // --------------------------------------------------------------------------
  function updateAimingVisuals() {
    const showAim = gameState === 'AIMING' && cueBall && !cueBall.pocketed;
    cueGroup.visible = showAim;
    ghostBallMesh.visible = showAim;
    aimMainLine.visible = showAim;
    targetPathLine.visible = false;
    cueDeflectLine.visible = false;
    bihRingMesh.visible = gameState === 'BALL_IN_HAND' && cueBall !== null;

    if (!showAim) return;

    const origin = cueBall.mesh.position;
    const dirX = Math.sin(aimAngle);
    const dirZ = Math.cos(aimAngle);

    // Al cargar potencia, únicamente el taco retrocede; la cámara permanece totalmente quieta
    const pullback = 0.032 + shotPower * 0.28;
    cueGroup.position.set(
      origin.x - dirX * pullback,
      origin.y + 0.011,
      origin.z - dirZ * pullback
    );
    cueGroup.rotation.set(0, aimAngle, 0);
    cueGroup.rotateX(0.055);

    let bestT = Infinity;
    let hitBall = null;
    const hitRadius = BALL_R * 2;

    if (Math.abs(dirX) > 1e-5) {
      const tx = dirX > 0 ? (HALF_W - BALL_R - origin.x) / dirX : (-HALF_W + BALL_R - origin.x) / dirX;
      if (tx > 0 && tx < bestT) bestT = tx;
    }
    if (Math.abs(dirZ) > 1e-5) {
      const tz = dirZ > 0 ? (HALF_D - BALL_R - origin.z) / dirZ : (-HALF_D + BALL_R - origin.z) / dirZ;
      if (tz > 0 && tz < bestT) bestT = tz;
    }

    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b === cueBall || b.pocketed || b.sinking) continue;
      const toBallX = b.mesh.position.x - origin.x;
      const toBallZ = b.mesh.position.z - origin.z;
      const proj = toBallX * dirX + toBallZ * dirZ;
      if (proj <= 0) continue;

      const perpSq = toBallX * toBallX + toBallZ * toBallZ - proj * proj;
      if (perpSq < hitRadius * hitRadius) {
        const thc = Math.sqrt(hitRadius * hitRadius - perpSq);
        const tHit = proj - thc;
        if (tHit > 0 && tHit < bestT) {
          bestT = tHit;
          hitBall = b;
        }
      }
    }

    const ghostX = origin.x + dirX * bestT;
    const ghostZ = origin.z + dirZ * bestT;
    ghostBallMesh.position.set(ghostX, BALL_Y, ghostZ);

    aimMainLine.geometry.setFromPoints([
      new THREE.Vector3(origin.x, BALL_Y, origin.z),
      new THREE.Vector3(ghostX, BALL_Y, ghostZ)
    ]);

    if (hitBall) {
      const nx = hitBall.mesh.position.x - ghostX;
      const nz = hitBall.mesh.position.z - ghostZ;
      const nLen = Math.hypot(nx, nz) || 1;
      const unx = nx / nLen;
      const unz = nz / nLen;

      targetPathLine.visible = true;
      targetPathLine.geometry.setFromPoints([
        new THREE.Vector3(hitBall.mesh.position.x, BALL_Y, hitBall.mesh.position.z),
        new THREE.Vector3(
          hitBall.mesh.position.x + unx * 0.48,
          BALL_Y,
          hitBall.mesh.position.z + unz * 0.48
        )
      ]);

      let tx = -unz;
      let tz = unx;
      if (tx * dirX + tz * dirZ < 0) {
        tx = -tx;
        tz = -tz;
      }
      cueDeflectLine.visible = true;
      cueDeflectLine.geometry.setFromPoints([
        new THREE.Vector3(ghostX, BALL_Y, ghostZ),
        new THREE.Vector3(ghostX + tx * 0.34, BALL_Y, ghostZ + tz * 0.34)
      ]);
    }
  }

  function updateCamera(dt) {
    camera.up.set(0, 1, 0);

    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    let targetFov = 46;
    let posLerpRate = 7.5;
    let lookLerpRate = 9.0;

    // Determinar qué cámara corresponde según el estado exacto del juego
    const isBihView = gameState === 'BALL_IN_HAND';
    const isWinningPocketView =
      gameState === 'SHOT_IN_PROGRESS' && pocketCloseUp.active && pocketCloseUp.ball !== null;
    const isGeneralOverview =
      gameState === 'MENU' ||
      (gameState === 'SHOT_IN_PROGRESS' && !isWinningPocketView) ||
      (gameState === 'AIMING' && manualOverviewToggle);
    const isVictoryView = gameState === 'GAME_OVER';

    // Ocultar lámpara colgante cuando la cámara está alta o en primer plano de tronera
    lampGroup.visible = !(isBihView || isGeneralOverview || isWinningPocketView);

    if (isVictoryView) {
      // --------------------------------------------------------------------
      // CÁMARA 4 — CÁMARA DE VICTORIA (Solo en GAME_OVER, prohibida entre turnos)
      // --------------------------------------------------------------------
      victoryOrbitYaw += 0.14 * dt; // Rotación orbital muy lenta y elegante
      const orbitDist = 2.75;
      const orbitHeight = TABLE_Y + 1.52;
      desiredPos.set(
        Math.sin(victoryOrbitYaw) * orbitDist,
        orbitHeight,
        Math.cos(victoryOrbitYaw) * orbitDist
      );
      desiredLook.set(0, TABLE_Y + 0.04, 0);
      targetFov = 46;
      posLerpRate = 2.4;
      lookLerpRate = 3.2;
    } else if (isBihView) {
      // --------------------------------------------------------------------
      // CÁMARA 5 — BOLA EN MANO (Vista superior limpia ~82°, sin techo ni lámpara)
      // --------------------------------------------------------------------
      desiredPos.set(0, TABLE_Y + 3.28, 0.44);
      desiredLook.set(0, TABLE_Y, 0);
      targetFov = 48;
      posLerpRate = 5.5;
      lookLerpRate = 6.5;
    } else if (isWinningPocketView) {
      // --------------------------------------------------------------------
      // CÁMARA 3 — PRIMER PLANO DRAMÁTICO DE TRONERA EN EL TIRO GANADOR
      // --------------------------------------------------------------------
      const targetBall = pocketCloseUp.ball;
      const pocket = pocketCloseUp.pocket || { x: 0, z: 0 };
      const bPos = targetBall.mesh.position;

      // Posicionar la cámara en ángulo alto (~54°) detrás de la línea bola -> tronera
      const toPocketX = pocket.x - bPos.x;
      const toPocketZ = pocket.z - bPos.z;
      const distP = Math.hypot(toPocketX, toPocketZ);
      let backX = -Math.sin(shotOverviewYaw);
      let backZ = -Math.cos(shotOverviewYaw);
      if (distP > 0.03) {
        backX = -(toPocketX / distP);
        backZ = -(toPocketZ / distP);
      }

      const focusX = bPos.x * 0.65 + pocket.x * 0.35;
      const focusZ = bPos.z * 0.65 + pocket.z * 0.35;

      desiredPos.set(
        focusX + backX * 0.36,
        TABLE_Y + 0.46,
        focusZ + backZ * 0.36
      );
      desiredLook.set(
        bPos.x * 0.55 + pocket.x * 0.45,
        TABLE_Y + 0.012,
        bPos.z * 0.55 + pocket.z * 0.45
      );
      targetFov = 42;
      posLerpRate = 7.2;
      lookLerpRate = 9.5;
    } else if (isGeneralOverview) {
      // --------------------------------------------------------------------
      // CÁMARA 2 — VISTA GENERAL COMPLETA DE LA MESA (~46°, 100% paño y 6 troneras)
      // --------------------------------------------------------------------
      const yaw = gameState === 'MENU' ? Math.PI * 0.85 : shotOverviewYaw;
      const elevationRad = THREE.MathUtils.degToRad(46);
      const camDistance = 3.56;
      const horizDist = Math.cos(elevationRad) * camDistance;
      const heightOffset = Math.sin(elevationRad) * camDistance;

      desiredPos.set(
        -Math.sin(yaw) * horizDist,
        TABLE_Y + heightOffset,
        -Math.cos(yaw) * horizDist
      );
      desiredLook.set(0, TABLE_Y, 0);
      targetFov = 47;
      posLerpRate = 4.6; // Transición suave y amortiguada al disparar
      lookLerpRate = 5.4;
    } else if (cueBall) {
      // --------------------------------------------------------------------
      // CÁMARA 1 — VISTA BAJA ÍNTIMA DE APUNTADO (~13.8° rasante sobre el paño)
      // --------------------------------------------------------------------
      // Si el usuario está apuntando activamente, responder 1:1 para que la bola blanca
      // quede anclada al mismo punto de pantalla; si acaba de volver desde otra cámara,
      // suavizar por el camino angular más corto.
      const angleDiff = Math.abs(shortestAngleDiff(camAimYaw, aimAngle));
      if (angleDiff < 0.08) {
        camAimYaw = aimAngle;
      } else {
        camAimYaw = lerpAngle(camAimYaw, aimAngle, 1 - Math.exp(-10 * dt));
      }

      const cb = cueBall.mesh.position;
      const dirX = Math.sin(camAimYaw);
      const dirZ = Math.cos(camAimYaw);

      // Distancia corta (0.42m) y altura baja (TABLE_Y + 0.165m) -> ángulo rasante ~13.8°
      // Bola blanca grande y nítida en el tercio inferior central + taco entrando desde abajo
      const backDist = 0.42;
      const camHeight = TABLE_Y + 0.165;
      const lookAhead = 0.22;
      const lookHeight = TABLE_Y + 0.008;

      desiredPos.set(cb.x - dirX * backDist, camHeight, cb.z - dirZ * backDist);
      desiredLook.set(cb.x + dirX * lookAhead, lookHeight, cb.z + dirZ * lookAhead);
      targetFov = 46;

      // Retorno directo y sedoso tras terminar el tiro o confirmar Bola en Mano
      const distToDesired = camPosCurrent.distanceTo(desiredPos);
      if (distToDesired < 0.05) {
        // Anclaje exacto en órbita limpia al apuntar (sin vibraciones ni zoom al cargar fuerza)
        camPosCurrent.copy(desiredPos);
        camLookCurrent.copy(desiredLook);
        camera.position.copy(camPosCurrent);
        camera.lookAt(camLookCurrent);
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-8 * dt));
          camera.updateProjectionMatrix();
        }
        return;
      }

      posLerpRate = 5.8;
      lookLerpRate = 7.2;
    }

    const posAlpha = 1 - Math.exp(-posLerpRate * dt);
    const lookAlpha = 1 - Math.exp(-lookLerpRate * dt);
    camPosCurrent.lerp(desiredPos, posAlpha);
    camLookCurrent.lerp(desiredLook, lookAlpha);

    camera.position.copy(camPosCurrent);
    camera.lookAt(camLookCurrent);

    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * dt));
      camera.updateProjectionMatrix();
    }
  }

  // --------------------------------------------------------------------------
  // 13. INTELIGENCIA ARTIFICIAL (CPU) PARA LAS 3 MODALIDADES
  // --------------------------------------------------------------------------
  function findSuggestedTargetBall(playerNum) {
    const activeBalls = balls.filter((b) => !b.pocketed && !b.sinking && b.num > 0);
    if (activeBalls.length === 0) return null;

    if (gameMode === '9BALL') {
      const low = getLowestActiveBallNumber();
      return activeBalls.find((b) => b.num === low) || activeBalls[0];
    }

    if (gameMode === '53PTS') {
      activeBalls.sort((a, b) => b.num - a.num);
      return activeBalls[0];
    }

    const p = players[playerNum];
    if (!p.group) {
      return activeBalls.find((b) => b.num !== 8) || activeBalls[0];
    }
    const groupBalls = activeBalls.filter((b) =>
      p.group === 'SOLIDS' ? b.num >= 1 && b.num <= 7 : b.num >= 9 && b.num <= 15
    );
    if (groupBalls.length > 0) return groupBalls[0];
    return activeBalls.find((b) => b.num === 8) || activeBalls[0];
  }

  function updateCpuAI(dt) {
    if (!isCpuEnabled || currentTurn !== 2) return;

    if (gameState === 'BALL_IN_HAND') {
      cpuThinkTimer -= dt;
      if (cpuThinkTimer <= 0) {
        if (cueBall) {
          cueBall.mesh.position.set(
            (Math.random() - 0.5) * 0.35,
            BALL_Y,
            isBreakShot ? HEAD_Z + 0.15 : 0.25
          );
          validateCueBallPlacement();
        }
        confirmBallInHandPlacement();
      }
      return;
    }

    if (gameState === 'AIMING') {
      if (cpuThinkTimer <= 0) cpuThinkTimer = 0.95;
      cpuThinkTimer -= dt;
      if (cpuThinkTimer <= 0) {
        const target = findSuggestedTargetBall(2);
        if (target && cueBall) {
          let bestAim = Math.atan2(
            target.mesh.position.x - cueBall.mesh.position.x,
            target.mesh.position.z - cueBall.mesh.position.z
          );
          let bestScore = -Infinity;

          POCKETS.forEach((p) => {
            const toPocketX = p.x - target.mesh.position.x;
            const toPocketZ = p.z - target.mesh.position.z;
            const distP = Math.hypot(toPocketX, toPocketZ) || 1;
            const ux = toPocketX / distP;
            const uz = toPocketZ / distP;

            const ghostX = target.mesh.position.x - ux * (BALL_R * 2);
            const ghostZ = target.mesh.position.z - uz * (BALL_R * 2);

            const shotX = ghostX - cueBall.mesh.position.x;
            const shotZ = ghostZ - cueBall.mesh.position.z;
            const distS = Math.hypot(shotX, shotZ) || 1;
            const alignment = (shotX / distS) * ux + (shotZ / distS) * uz;

            if (alignment > 0.2 && alignment - distP * 0.12 > bestScore) {
              bestScore = alignment - distP * 0.12;
              bestAim = Math.atan2(shotX, shotZ);
            }
          });

          aimAngle = bestAim + (Math.random() - 0.5) * 0.032;
          const power = isBreakShot ? 0.92 : 0.52 + Math.random() * 0.24;
          executeShot(power);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 14. ACTUALIZACIÓN DE HUD, SVG DE BOLAS Y SINCRONIZACIÓN REMOTA
  // --------------------------------------------------------------------------
  function createSmallBallSvg(num, pocketed = false, isTarget = false) {
    const color = BALL_COLORS[num] || '#eab308';
    const isStripe = num >= 9;
    const classes = ['hud-ball-svg'];
    if (pocketed) classes.push('pocketed');
    if (isTarget) classes.push('target-ball');

    return `<svg class="${classes.join(' ')}" viewBox="0 0 28 28">
      <circle cx="14" cy="14" r="13" fill="${isStripe ? '#f8fafc' : color}" stroke="rgba(255,255,255,0.35)" stroke-width="1"/>
      ${isStripe ? `<rect x="2" y="8" width="24" height="12" rx="4" fill="${color}"/>` : ''}
      <circle cx="14" cy="14" r="6.2" fill="#ffffff"/>
      <text x="14" y="16.5" text-anchor="middle" font-size="7.5" font-weight="900" fill="#0f172a">${num}</text>
    </svg>`;
  }

  function updatePowerRingUI(p) {
    const circumference = 251.2;
    powerRingFill.style.strokeDashoffset = String(circumference * (1 - p));
    if (p > 0.01) {
      powerPctLabel.classList.remove('hidden');
      powerPctLabel.textContent = `${Math.round(p * 100)}%`;
    } else {
      powerPctLabel.classList.add('hidden');
    }
  }

  function setSpin(nx, ny) {
    spinX = Math.max(-0.85, Math.min(0.85, nx));
    spinY = Math.max(-0.85, Math.min(0.85, ny));
    spinDot.style.left = `${50 + spinX * 36}%`;
    spinDot.style.top = `${50 - spinY * 36}%`;

    if (Math.hypot(spinX, spinY) < 0.08) {
      spinReadout.textContent = 'CENTRO';
    } else {
      const vLabel = spinY > 0.15 ? 'CORRIDO' : spinY < -0.15 ? 'RETROCESO' : '';
      const hLabel = spinX > 0.15 ? 'DER' : spinX < -0.15 ? 'IZQ' : '';
      spinReadout.textContent = [vLabel, hLabel].filter(Boolean).join(' • ');
    }
  }

  function syncModeButtonsUI() {
    startModeCards.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === gameMode);
    });
    victoryModeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === gameMode);
    });
    btnOpenModes.textContent = `MODALIDAD: ${MODE_META[gameMode].title}`;
  }

  function updateHUD() {
    p1Card.classList.toggle('active', currentTurn === 1);
    p2Card.classList.toggle('active', currentTurn === 2);

    p1NameEl.textContent = players[1].name;
    p2NameEl.textContent = players[2].name;
    p1ShotsEl.textContent = players[1].shots;
    p2ShotsEl.textContent = players[2].shots;
    p1FoulsEl.textContent = players[1].fouls;
    p2FoulsEl.textContent = players[2].fouls;

    const activePlayer = players[currentTurn];
    let stateLabel = 'APUNTANDO';
    if (gameState === 'BALL_IN_HAND') stateLabel = isBreakShot ? 'SAQUE (BOLA EN MANO)' : 'BOLA EN MANO';
    else if (gameState === 'SHOT_IN_PROGRESS') stateLabel = 'TIRO EN CURSO';
    else if (gameState === 'GAME_OVER') stateLabel = 'PARTIDA FINALIZADA';

    turnTextEl.textContent = `TURNO: ${activePlayer.name} • ${stateLabel}`;

    let objectiveText = '';

    if (gameMode === '8BALL') {
      [1, 2].forEach((pNum) => {
        const p = players[pNum];
        const badgeEl = pNum === 1 ? p1GroupEl : p2GroupEl;
        const rackEl = pNum === 1 ? p1BallsEl : p2BallsEl;

        badgeEl.className = 'group-badge';
        if (!p.group) {
          badgeEl.textContent = 'ABIERTA';
          rackEl.innerHTML = '<span class="rack-placeholder">Mesa abierta • Emboca para asignar grupo</span>';
        } else if (p.group === 'SOLIDS') {
          badgeEl.textContent = 'LISAS (1-7)';
          badgeEl.classList.add('solids');
          rackEl.innerHTML = [1, 2, 3, 4, 5, 6, 7]
            .map((n) => createSmallBallSvg(n, p.pocketed.includes(n)))
            .join('');
        } else {
          badgeEl.textContent = 'RAYADAS (9-15)';
          badgeEl.classList.add('stripes');
          rackEl.innerHTML = [9, 10, 11, 12, 13, 14, 15]
            .map((n) => createSmallBallSvg(n, p.pocketed.includes(n)))
            .join('');
        }
      });

      objectiveText = !activePlayer.group
        ? 'BOLA 8 • MESA ABIERTA'
        : `BOLA 8 • ${activePlayer.group === 'SOLIDS' ? 'LISAS' : 'RAYADAS'}`;
    } else if (gameMode === '53PTS') {
      [1, 2].forEach((pNum) => {
        const p = players[pNum];
        const badgeEl = pNum === 1 ? p1GroupEl : p2GroupEl;
        const rackEl = pNum === 1 ? p1BallsEl : p2BallsEl;

        badgeEl.className = 'group-badge points';
        badgeEl.textContent = `${p.score} / 53 PTS`;

        if (p.pocketed.length === 0) {
          rackEl.innerHTML = '<span class="rack-placeholder">Bolas 6 a 15 • Suma puntos por valor</span>';
        } else {
          rackEl.innerHTML = p.pocketed.map((n) => createSmallBallSvg(n, false)).join('');
        }
      });

      objectiveText = `53 PUNTOS • J1: ${players[1].score}/53 • J2: ${players[2].score}/53`;
    } else if (gameMode === '9BALL') {
      const lowestTarget = getLowestActiveBallNumber();
      [1, 2].forEach((pNum) => {
        const p = players[pNum];
        const badgeEl = pNum === 1 ? p1GroupEl : p2GroupEl;
        const rackEl = pNum === 1 ? p1BallsEl : p2BallsEl;

        badgeEl.className = 'group-badge nineball';
        badgeEl.textContent = lowestTarget ? `OBJETIVO: #${lowestTarget}` : 'BOLA 9';

        if (p.pocketed.length === 0) {
          rackEl.innerHTML = '<span class="rack-placeholder">Golpea primero la bola menor en mesa</span>';
        } else {
          rackEl.innerHTML = p.pocketed.map((n) => createSmallBallSvg(n, false)).join('');
        }
      });

      objectiveText = lowestTarget
        ? `BOLA 9 • GOLPEAR PRIMERO BOLA #${lowestTarget}`
        : 'BOLA 9 • ROTACIÓN';
    }

    objectivePillEl.textContent = objectiveText;
    syncControllersState(objectiveText);
  }

  // --------------------------------------------------------------------------
  // 15. CONEXIÓN INALÁMBRICA PEERJS + CÓDIGO QR PARA MANDO MÓVIL
  // --------------------------------------------------------------------------
  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }

  function updateControllersStatusUI() {
    if (connectedControllers.length === 0) {
      tvControllersStatusEl.textContent = 'Sin teléfonos conectados';
      tvControllersStatusEl.classList.remove('connected');
    } else {
      const names = connectedControllers.map((c) => `M${c.playerNum}: ${c.name}`).join(' • ');
      tvControllersStatusEl.textContent = `Conectado (${connectedControllers.length}): ${names}`;
      tvControllersStatusEl.classList.add('connected');
    }
  }

  function syncControllersState(objectiveText = '') {
    if (connectedControllers.length === 0) return;
    const lowestTarget = gameMode === '9BALL' ? getLowestActiveBallNumber() : null;

    connectedControllers.forEach((ctrl) => {
      if (!ctrl.conn || !ctrl.conn.open) return;
      const canControlTurn =
        gameState !== 'SHOT_IN_PROGRESS' &&
        (ctrl.playerNum === currentTurn || (connectedControllers.length === 1 && !isCpuEnabled));

      ctrl.conn.send({
        t: 'state',
        player: ctrl.playerNum,
        turn: currentTurn,
        canPlay: canControlTurn,
        gameState,
        mode: gameMode,
        objective: objectiveText || objectivePillEl.textContent,
        targetBall: lowestTarget,
        validPlacement: validBallInHand,
        p1Score: players[1].score,
        p2Score: players[2].score
      });
    });
  }

  function initPeerRemote() {
    roomCode = generateRoomCode();
    tvRoomCodeEl.textContent = roomCode;

    const baseUrl = window.location.href.split('?')[0].split('#')[0];
    const controllerUrl = baseUrl.endsWith('/')
      ? `${baseUrl}controller.html?room=${roomCode}`
      : baseUrl.replace(/[^/]*$/, `controller.html?room=${roomCode}`);

    if (typeof QRCode !== 'undefined') {
      qrCodeBox.innerHTML = '';
      new QRCode(qrCodeBox, {
        text: controllerUrl,
        width: 96,
        height: 96,
        colorDark: '#0f172a',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
    }

    if (typeof Peer === 'undefined') return;
    peer = new Peer(`pooltv-${roomCode}`, { debug: 0 });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        const assignedPlayer =
          !connectedControllers.some((c) => c.playerNum === 1) ? 1 : 2;
        const entry = {
          conn,
          playerNum: assignedPlayer,
          name: `MÓVIL ${assignedPlayer}`
        };
        connectedControllers.push(entry);

        if (assignedPlayer === 2 && isCpuEnabled) {
          isCpuEnabled = false;
          btnToggleCpu.textContent = '2 JUGADORES';
          btnMenuCpu.textContent = 'RIVAL: 2 JUGADORES';
        }

        updateControllersStatusUI();
        showToast(`MANDO MÓVIL CONECTADO (JUGADOR ${assignedPlayer})`);
        updateHUD();
      });

      conn.on('data', (data) => {
        if (!data || typeof data !== 'object') return;
        const ctrl = connectedControllers.find((c) => c.conn === conn);
        if (!ctrl) return;

        if (data.t === 'join') {
          const cleanName = String(data.name || `JUGADOR ${ctrl.playerNum}`)
            .trim()
            .slice(0, 14)
            .toUpperCase();
          ctrl.name = cleanName || `JUGADOR ${ctrl.playerNum}`;
          players[ctrl.playerNum].name = ctrl.name;
          updateControllersStatusUI();
          updateHUD();
          return;
        }

        const allowed =
          ctrl.playerNum === currentTurn ||
          (connectedControllers.length === 1 && !(isCpuEnabled && currentTurn === 2));

        if (data.t === 'cam') {
          if (gameState === 'AIMING') {
            manualOverviewToggle = !manualOverviewToggle;
            shotOverviewYaw = aimAngle;
          }
          return;
        }

        if (data.t === 'rematch' && gameState === 'GAME_OVER') {
          startNewMatch(data.mode || gameMode);
          return;
        }

        if (!allowed) return;

        if (data.t === 'joy') {
          remoteJoyX = Number(data.x) || 0;
          remoteJoyY = Number(data.y) || 0;
        } else if (data.t === 'place') {
          confirmBallInHandPlacement();
        } else if (data.t === 'power') {
          if (gameState === 'AIMING') {
            manualOverviewToggle = false;
            shotPower = Math.max(0, Math.min(1, Number(data.p) || 0));
            updatePowerRingUI(shotPower);
          }
        } else if (data.t === 'shoot') {
          if (gameState === 'AIMING') {
            remoteJoyX = 0;
            remoteJoyY = 0;
            executeShot(Math.max(0, Math.min(1, Number(data.p) || 0)));
          }
        } else if (data.t === 'spin') {
          setSpin(Number(data.x) || 0, Number(data.y) || 0);
        }
      });

      conn.on('close', () => {
        const idx = connectedControllers.findIndex((c) => c.conn === conn);
        if (idx !== -1) {
          const removed = connectedControllers.splice(idx, 1)[0];
          players[removed.playerNum].name =
            removed.playerNum === 2 && isCpuEnabled ? 'CPU PRO' : `JUGADOR ${removed.playerNum}`;
          remoteJoyX = 0;
          remoteJoyY = 0;
          updateControllersStatusUI();
          updateHUD();
        }
      });
    });
  }

  // --------------------------------------------------------------------------
  // 16. CONTROLES LOCALES (TECLADO, RATÓN Y MENÚS UI)
  // --------------------------------------------------------------------------
  startModeCards.forEach((card) => {
    card.addEventListener('click', () => {
      ensureAudio();
      gameMode = card.dataset.mode;
      syncModeButtonsUI();
    });
  });

  victoryModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudio();
      gameMode = btn.dataset.mode;
      syncModeButtonsUI();
    });
  });

  function toggleCpuMode() {
    isCpuEnabled = !isCpuEnabled;
    const label = isCpuEnabled ? 'RIVAL: CPU PRO' : 'RIVAL: 2 JUGADORES';
    btnMenuCpu.textContent = label;
    btnToggleCpu.textContent = isCpuEnabled ? 'VS CPU PRO' : '2 JUGADORES';
    players[2].name = isCpuEnabled ? 'CPU PRO' : (connectedControllers[1]?.name || 'JUGADOR 2');
    updateHUD();
    if (isCpuEnabled && currentTurn === 2 && (gameState === 'AIMING' || gameState === 'BALL_IN_HAND')) {
      cpuThinkTimer = 0.85;
    }
  }

  btnMenuCpu.addEventListener('click', () => {
    ensureAudio();
    toggleCpuMode();
  });

  btnToggleCpu.addEventListener('click', () => {
    ensureAudio();
    toggleCpuMode();
  });

  btnStartMatch.addEventListener('click', () => {
    ensureAudio();
    startNewMatch(gameMode);
  });

  btnOpenModes.addEventListener('click', () => {
    ensureAudio();
    gameState = 'MENU';
    syncModeButtonsUI();
    modeMenuOverlay.classList.remove('hidden');
  });

  btnRematch.addEventListener('click', () => {
    ensureAudio();
    startNewMatch(gameMode);
  });

  btnToggleQr.addEventListener('click', () => {
    tvRemoteCard.classList.toggle('minimized');
    btnToggleQr.textContent = tvRemoteCard.classList.contains('minimized') ? '+' : '—';
  });

  spinDial.addEventListener('mousedown', (e) => {
    ensureAudio();
    const updateFromMouse = (ev) => {
      const rect = spinDial.getBoundingClientRect();
      const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((ev.clientY - rect.top) / rect.height) * 2 - 1);
      setSpin(nx, ny);
    };
    updateFromMouse(e);
    const onMove = (ev) => updateFromMouse(ev);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  canvas.addEventListener('click', () => {
    ensureAudio();
    if (gameState === 'BALL_IN_HAND') {
      confirmBallInHandPlacement();
      return;
    }
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      canvas.requestPointerLock();
    }
  });

  document.addEventListener('pointerlockchange', () => {
    isPointerLocked = document.pointerLockElement === canvas;
    lockHint.classList.toggle('locked', isPointerLocked);
    lockHint.textContent = isPointerLocked
      ? 'RATÓN BLOQUEADO • MUEVE PARA APUNTAR • MANTÉN CLIC PARA POTENCIA'
      : 'CLIC EN LA MESA PARA BLOQUEAR RATÓN (1:1) • O ESCANEA EL QR CON TU TELÉFONO';
  });

  document.addEventListener('mousemove', (e) => {
    if (!isPointerLocked) return;
    if (gameState === 'AIMING' && !(isCpuEnabled && currentTurn === 2)) {
      aimAngle -= e.movementX * 0.0022;
    } else if (gameState === 'BALL_IN_HAND' && cueBall) {
      cueBall.mesh.position.x += e.movementX * 0.0018;
      cueBall.mesh.position.z += e.movementY * 0.0018;
      validateCueBallPlacement();
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !isPointerLocked) return;
    if (gameState === 'AIMING' && !(isCpuEnabled && currentTurn === 2)) {
      manualOverviewToggle = false;
      isChargingShot = true;
      shotPower = 0.05;
    }
  });

  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    if (isChargingShot && gameState === 'AIMING') {
      executeShot();
    }
  });

  window.addEventListener('keydown', (e) => {
    keysPressed[e.code] = true;

    if (e.code === 'KeyC') {
      if (gameState === 'AIMING') {
        manualOverviewToggle = !manualOverviewToggle;
        shotOverviewYaw = aimAngle;
      }
    } else if (e.code === 'KeyM') {
      toggleCpuMode();
    } else if (e.code === 'KeyF') {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    } else if (e.code === 'Enter') {
      if (gameState === 'MENU') startNewMatch(gameMode);
      else if (gameState === 'GAME_OVER') startNewMatch(gameMode);
      else if (gameState === 'BALL_IN_HAND') confirmBallInHandPlacement();
    } else if (e.code === 'Space') {
      if (gameState === 'BALL_IN_HAND') {
        e.preventDefault();
        confirmBallInHandPlacement();
      } else if (gameState === 'AIMING' && !(isCpuEnabled && currentTurn === 2)) {
        e.preventDefault();
        manualOverviewToggle = false;
        isChargingShot = true;
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    keysPressed[e.code] = false;
    if (e.code === 'Space' && isChargingShot && gameState === 'AIMING') {
      executeShot();
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // --------------------------------------------------------------------------
  // 17. BUCLE PRINCIPAL A 60 FPS (INTEGRACIÓN SUAVE DEL JOYSTICK REMOTO)
  // --------------------------------------------------------------------------
  let lastFrameTime = performance.now();
  let powerChargeDir = 1;

  function processContinuousInputs(dt) {
    const isHumanTurn = !(isCpuEnabled && currentTurn === 2);

    if (gameState === 'AIMING' && isHumanTurn) {
      if (Math.abs(remoteJoyX) > 0.0001) {
        aimAngle -= remoteJoyX * MAX_TURN_SPEED * dt;
      }

      const fine = keysPressed['ShiftLeft'] || keysPressed['ShiftRight'] ? 0.28 : 1.0;
      if (keysPressed['ArrowLeft']) aimAngle += 1.25 * fine * dt;
      if (keysPressed['ArrowRight']) aimAngle -= 1.25 * fine * dt;

      if (keysPressed['KeyW']) setSpin(spinX, spinY + 1.4 * dt);
      if (keysPressed['KeyS']) setSpin(spinX, spinY - 1.4 * dt);
      if (keysPressed['KeyA']) setSpin(spinX - 1.4 * dt, spinY);
      if (keysPressed['KeyD']) setSpin(spinX + 1.4 * dt, spinY);

      if (isChargingShot) {
        shotPower += powerChargeDir * 0.85 * dt;
        if (shotPower >= 1) {
          shotPower = 1;
          powerChargeDir = -1;
        } else if (shotPower <= 0.06) {
          shotPower = 0.06;
          powerChargeDir = 1;
        }
        updatePowerRingUI(shotPower);
      }
    } else if (gameState === 'BALL_IN_HAND' && isHumanTurn && cueBall) {
      let moved = false;

      if (Math.abs(remoteJoyX) > 0.0001 || Math.abs(remoteJoyY) > 0.0001) {
        cueBall.mesh.position.x += remoteJoyX * BIH_MOVE_SPEED * dt;
        cueBall.mesh.position.z += remoteJoyY * BIH_MOVE_SPEED * dt;
        moved = true;
      }

      if (keysPressed['ArrowLeft'] || keysPressed['KeyA']) {
        cueBall.mesh.position.x -= BIH_MOVE_SPEED * dt;
        moved = true;
      }
      if (keysPressed['ArrowRight'] || keysPressed['KeyD']) {
        cueBall.mesh.position.x += BIH_MOVE_SPEED * dt;
        moved = true;
      }
      if (keysPressed['ArrowUp'] || keysPressed['KeyW']) {
        cueBall.mesh.position.z -= BIH_MOVE_SPEED * dt;
        moved = true;
      }
      if (keysPressed['ArrowDown'] || keysPressed['KeyS']) {
        cueBall.mesh.position.z += BIH_MOVE_SPEED * dt;
        moved = true;
      }

      if (moved) {
        const prevValid = validBallInHand;
        validateCueBallPlacement();
        if (prevValid !== validBallInHand) {
          syncControllersState();
        }
      }
    }
  }

  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - lastFrameTime) * 0.001);
    lastFrameTime = now;

    processContinuousInputs(dt);
    updateCpuAI(dt);
    stepPhysics(dt);
    updateAimingVisuals();
    updateCamera(dt);

    renderer.render(scene, camera);
  }

  // Inicialización al cargar
  setupRackForMode('8BALL');
  syncModeButtonsUI();
  updateHUD();
  initPeerRemote();
  requestAnimationFrame(animate);
})();

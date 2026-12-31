import * as THREE from 'three';
import { sfx } from './sound.js';

// ─── DOM References ─────────────────────────────────────────────────────────
const canvas = document.getElementById('game-canvas');
const labelsLayer = document.getElementById('labels-layer');
const toastLayer = document.getElementById('toast-layer');

const joinScreen = document.getElementById('join-screen');
const joinForm = document.getElementById('join-form');
const nameInput = document.getElementById('player-name');
const colorPicker = document.getElementById('color-picker');
const hatPicker = document.getElementById('hat-picker');
const joinQrMini = document.getElementById('join-qr-mini');
const joinUrlText = document.getElementById('join-url-text');
const btnCopyJoinUrl = document.getElementById('btn-copy-join-url');

const lobbyScreen = document.getElementById('lobby-screen');
const hostBadge = document.getElementById('host-badge');
const hostControls = document.getElementById('host-controls');
const modeElimBtn = document.getElementById('mode-elim');
const modeCrownBtn = document.getElementById('mode-crown');
const btnSweeper = document.getElementById('btn-sweeper');
const sweeperStateEl = document.getElementById('sweeper-state');
const btnBotMinus = document.getElementById('btn-bot-minus');
const btnBotPlus = document.getElementById('btn-bot-plus');
const botCountEl = document.getElementById('bot-count');
const playerCountBadge = document.getElementById('player-count-badge');
const lobbyPlayerList = document.getElementById('lobby-player-list');
const btnStartMatch = document.getElementById('btn-start-match');
const guestWaitPill = document.getElementById('guest-wait-pill');
const btnOpenQrLobby = document.getElementById('btn-open-qr-lobby');

const hudScreen = document.getElementById('hud-screen');
const hudModeLabel = document.getElementById('hud-mode-label');
const hudRoundText = document.getElementById('hud-round-text');
const hudSubLabel = document.getElementById('hud-sub-label');
const hudSubValue = document.getElementById('hud-sub-value');
const hudTimer = document.getElementById('hud-timer');
const hudScoreList = document.getElementById('hud-score-list');
const hudBanner = document.getElementById('hud-banner');
const countdownDisplay = document.getElementById('countdown-display');
const spectatorBanner = document.getElementById('spectator-banner');
const desktopHints = document.getElementById('desktop-hints');
const touchControls = document.getElementById('touch-controls');
const dashCdFill = document.getElementById('dash-cd-fill');

const resultScreen = document.getElementById('result-screen');
const resultCrownIcon = document.getElementById('result-crown-icon');
const resultTitle = document.getElementById('result-title');
const resultSubtitle = document.getElementById('result-subtitle');
const resultRanking = document.getElementById('result-ranking');
const resultActions = document.getElementById('result-actions');
const resultAutoMsg = document.getElementById('result-auto-msg');
const btnPlayAgain = document.getElementById('btn-play-again');
const btnResultLobby = document.getElementById('btn-result-lobby');

const btnSound = document.getElementById('btn-sound');
const btnQr = document.getElementById('btn-qr');
const btnTouchToggle = document.getElementById('btn-touch-toggle');
const btnBackLobby = document.getElementById('btn-back-lobby');

const qrModal = document.getElementById('qr-modal');
const btnCloseQr = document.getElementById('btn-close-qr');
const modalQrImg = document.getElementById('modal-qr-img');
const modalPrimaryUrl = document.getElementById('modal-primary-url');
const btnCopyModalUrl = document.getElementById('btn-copy-modal-url');
const modalExtraUrls = document.getElementById('modal-extra-urls');

const joystickZone = document.getElementById('joystick-zone');
const joystickThumb = document.getElementById('joystick-thumb');
const btnTouchJump = document.getElementById('btn-touch-jump');
const btnTouchDash = document.getElementById('btn-touch-dash');

// ─── Config & State ─────────────────────────────────────────────────────────
const HAT_META = {
  none: { emoji: '🙂', label: 'بدون' },
  tarboosh: { emoji: '🎩', label: 'طربوش' },
  crown: { emoji: '👑', label: 'تاج' },
  cap: { emoji: '🧢', label: 'قبعة' },
  horns: { emoji: '😈', label: 'قرون' },
  headphones: { emoji: '🎧', label: 'سماعة' },
  halo: { emoji: '😇', label: 'هالة' },
};

const PICKUP_META = {
  mega: { color: 0xff5f49, accent: 0xffe0d8, label: 'عملاق' },
  shield: { color: 0xf59e0b, accent: 0xfff3c4, label: 'درع' },
  turbo: { color: 0x0ea5e9, accent: 0xd0f0ff, label: 'تيربو' },
};

let myId = null;
let hasJoined = false;
let latestState = null;
let networkInfo = null;
let selectedColor = '#ff6b57';
let selectedHat = 'tarboosh';
let lastCountdownInt = -1;
let bannerTimer = 0;
let shakeIntensity = 0;
let touchVisible = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
let lastLobbySignature = '';

const savedName = localStorage.getItem('arena_name') || '';
if (savedName) nameInput.value = savedName;

// ─── Socket.IO Connection ───────────────────────────────────────────────────
const socket = io();

socket.on('welcome', (data) => {
  myId = data.id;
  if (data.palette) buildColorPicker(data.palette);
  if (data.hats) buildHatPicker(data.hats);
});

socket.on('joined', (data) => {
  myId = data.id;
  hasJoined = true;
  joinScreen.classList.add('hidden');
  updateTouchVisibility();
});

socket.on('state', (snap) => {
  const prevPhase = latestState?.phase;
  latestState = snap;
  handleServerEvents(snap.events || []);
  sync3DWorld(snap);
  syncUI(snap, prevPhase);
});

// Load offline hotspot info + QR code
async function loadNetworkInfo() {
  try {
    const res = await fetch('/api/info');
    networkInfo = await res.json();
    joinUrlText.textContent = networkInfo.primaryUrl;
    modalPrimaryUrl.textContent = networkInfo.primaryUrl;
    let qrUrl = networkInfo.qrDataUrl || '';
    if (!qrUrl && window.QRCodeLib && typeof window.QRCodeLib.toDataURL === 'function') {
      try {
        qrUrl = await window.QRCodeLib.toDataURL(networkInfo.primaryUrl, {
          width: 240,
          margin: 2,
          color: { dark: '#172536', light: '#ffffff' },
        });
      } catch (_) {}
    }
    if (qrUrl) {
      joinQrMini.src = qrUrl;
      joinQrMini.classList.remove('hidden');
      modalQrImg.src = qrUrl;
    }
    if (networkInfo.urls && networkInfo.urls.length > 1) {
      modalExtraUrls.innerHTML = networkInfo.urls
        .slice(1, 4)
        .map((u) => `<div>${u.name}: ${u.url}</div>`)
        .join('');
    }
    if (networkInfo.palette && !colorPicker.children.length) {
      buildColorPicker(networkInfo.palette);
    }
    if (networkInfo.hats && !hatPicker.children.length) {
      buildHatPicker(networkInfo.hats);
    }
  } catch (err) {
    joinUrlText.textContent = window.location.origin;
  }
}
loadNetworkInfo();

function buildColorPicker(palette) {
  colorPicker.innerHTML = '';
  palette.forEach((c, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'color-swatch' + (c.hex === selectedColor || (idx === 0 && !palette.some(x => x.hex === selectedColor)) ? ' selected' : '');
    btn.style.background = c.hex;
    btn.title = c.name;
    btn.setAttribute('aria-label', c.name);
    btn.addEventListener('click', () => {
      selectedColor = c.hex;
      [...colorPicker.children].forEach((el) => el.classList.remove('selected'));
      btn.classList.add('selected');
      sfx.unlock();
      sfx.tick();
    });
    colorPicker.appendChild(btn);
  });
}

function buildHatPicker(hats) {
  hatPicker.innerHTML = '';
  hats.forEach((h) => {
    const meta = HAT_META[h] || { emoji: '🙂', label: h };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hat-option' + (h === selectedHat ? ' selected' : '');
    btn.textContent = meta.emoji;
    btn.title = meta.label;
    btn.addEventListener('click', () => {
      selectedHat = h;
      [...hatPicker.children].forEach((el) => el.classList.remove('selected'));
      btn.classList.add('selected');
      sfx.unlock();
      sfx.tick();
    });
    hatPicker.appendChild(btn);
  });
}

// ─── Procedural Canvas Textures (Tactile Sunlit Ceramic Arena) ──────────────
function createRingTexture({ baseHex, stripeHex, rimHex, radialSegments = 16, ringCount = 2 }) {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle checkerboard/radial ceramic wedges
  for (let i = 0; i < radialSegments; i++) {
    const a0 = (i / radialSegments) * Math.PI * 2;
    const a1 = ((i + 1) / radialSegments) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, size * 0.52, a0, a1);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? baseHex : stripeHex;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // Concentric ceramic seam lines
  for (let r = 1; r <= ringCount; r++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (r / (ringCount + 0.5)) * (size * 0.48), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.38)';
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  // Crisp outer rim band
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.485, 0, Math.PI * 2);
  ctx.strokeStyle = rimHex;
  ctx.lineWidth = 18;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWaterTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0ea5c6';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 18; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const rx = 20 + Math.random() * 44;
    const ry = 8 + Math.random() * 14;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ─── Three.js Scene Setup ───────────────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x88d4ee);
scene.fog = new THREE.FogExp2(0xbde7f7, 0.011);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 220);
camera.position.set(0, 18, 22);

// Sunlit Mediterranean Lighting
const hemiLight = new THREE.HemisphereLight(0xf6fbff, 0x3b8ea5, 0.92);
hemiLight.position.set(0, 40, 0);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff4df, 1.85);
sunLight.position.set(16, 30, 14);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 4;
sunLight.shadow.camera.far = 75;
const d = 20;
sunLight.shadow.camera.left = -d;
sunLight.shadow.camera.right = d;
sunLight.shadow.camera.top = d;
sunLight.shadow.camera.bottom = -d;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);

const rimLight = new THREE.DirectionalLight(0x7be0ff, 0.55);
rimLight.position.set(-18, 12, -16);
scene.add(rimLight);

// Ocean Plane
const waterTex = createWaterTexture();
const waterGeo = new THREE.CircleGeometry(140, 48);
const waterMat = new THREE.MeshStandardMaterial({
  map: waterTex,
  color: 0x16a8c7,
  roughness: 0.25,
  metalness: 0.08,
});
const ocean = new THREE.Mesh(waterGeo, waterMat);
ocean.rotation.x = -Math.PI / 2;
ocean.position.y = -5.6;
ocean.receiveShadow = true;
scene.add(ocean);

// Fluffy Clouds
const clouds = [];
const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
for (let i = 0; i < 14; i++) {
  const cg = new THREE.Group();
  const puffs = 3 + (i % 3);
  for (let k = 0; k < puffs; k++) {
    const r = 1.6 + Math.random() * 1.4;
    const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), cloudMat);
    puff.position.set((k - 1) * 1.9, Math.random() * 0.6, (Math.random() - 0.5) * 1.1);
    puff.scale.y = 0.62;
    cg.add(puff);
  }
  const ang = (i / 14) * Math.PI * 2;
  const dist = 34 + Math.random() * 34;
  cg.position.set(Math.cos(ang) * dist, 10 + Math.random() * 12, Math.sin(ang) * dist);
  cg.userData = { angle: ang, dist, speed: 0.015 + Math.random() * 0.02, baseY: cg.position.y };
  scene.add(cg);
  clouds.push(cg);
}

// ─── Arena Rings (Matches Server Constants!) ────────────────────────────────
const ARENA_CONST = {
  innerRadius: 7.4,
  middleRadius: 10.9,
  outerRadius: 14.4,
};

function makeCylinderRing(innerR, outerR, height, topMat, sideMat) {
  const group = new THREE.Group();
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  if (innerR > 0) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.08,
    bevelSegments: 2,
    curveSegments: 48,
  });
  extrude.rotateX(Math.PI / 2);

  // Remap top UVs to planar circle for clean painted ceramic pattern
  const pos = extrude.attributes.position;
  const uv = extrude.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uv.setXY(i, x / (outerR * 2.04) + 0.5, z / (outerR * 2.04) + 0.5);
  }

  const mesh = new THREE.Mesh(extrude, [topMat, sideMat]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return { group, mesh, baseMat: topMat };
}

// Inner safe limestone/cream core
const innerTex = createRingTexture({
  baseHex: '#fff7e8',
  stripeHex: '#f4e6cc',
  rimHex: '#0f9d90',
  radialSegments: 12,
  ringCount: 2,
});
const innerRing = makeCylinderRing(
  0,
  ARENA_CONST.innerRadius,
  2.2,
  new THREE.MeshStandardMaterial({ map: innerTex, roughness: 0.52, metalness: 0.02 }),
  new THREE.MeshStandardMaterial({ color: 0xd6bfa0, roughness: 0.78 })
);
innerRing.group.position.y = -0.14;
scene.add(innerRing.group);

// Center emblem disc
const centerDisc = new THREE.Mesh(
  new THREE.CylinderGeometry(1.75, 1.85, 0.08, 32),
  new THREE.MeshStandardMaterial({ color: 0x0f9d90, roughness: 0.45 })
);
centerDisc.position.y = 0.01;
centerDisc.receiveShadow = true;
scene.add(centerDisc);
const centerStar = new THREE.Mesh(
  new THREE.CylinderGeometry(1.18, 1.18, 0.1, 8),
  new THREE.MeshStandardMaterial({ color: 0xfff7e8, roughness: 0.4 })
);
centerStar.position.y = 0.015;
centerStar.receiveShadow = true;
scene.add(centerStar);

// Floating island underside pedestal
const rockBase = new THREE.Mesh(
  new THREE.ConeGeometry(ARENA_CONST.innerRadius - 0.5, 7.5, 14),
  new THREE.MeshStandardMaterial({ color: 0xa4886c, roughness: 0.92, flatShading: true })
);
rockBase.rotation.x = Math.PI;
rockBase.position.y = -5.7;
scene.add(rockBase);

// Middle ring (teal ceramic — crumbles second)
const middleTex = createRingTexture({
  baseHex: '#bfece7',
  stripeHex: '#92dcd4',
  rimHex: '#f59e0b',
  radialSegments: 16,
  ringCount: 1,
});
const middleRing = makeCylinderRing(
  ARENA_CONST.innerRadius + 0.04,
  ARENA_CONST.middleRadius,
  1.65,
  new THREE.MeshStandardMaterial({ map: middleTex, roughness: 0.5, metalness: 0.04 }),
  new THREE.MeshStandardMaterial({ color: 0x227c77, roughness: 0.72 })
);
middleRing.group.position.y = -0.14;
scene.add(middleRing.group);

// Outer ring (warm terracotta/coral — crumbles first)
const outerTex = createRingTexture({
  baseHex: '#ffcfb8',
  stripeHex: '#f7b295',
  rimHex: '#ff5f49',
  radialSegments: 20,
  ringCount: 1,
});
const outerRing = makeCylinderRing(
  ARENA_CONST.middleRadius + 0.04,
  ARENA_CONST.outerRadius,
  1.25,
  new THREE.MeshStandardMaterial({ map: outerTex, roughness: 0.55, metalness: 0.03 }),
  new THREE.MeshStandardMaterial({ color: 0xc2543d, roughness: 0.76 })
);
outerRing.group.position.y = -0.14;
scene.add(outerRing.group);

// Decorative corner buoys bobbing in the sea
const buoys = [];
for (let i = 0; i < 6; i++) {
  const a = (i / 6) * Math.PI * 2 + 0.2;
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.56, 0.5, 14),
    new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? 0xff5f49 : 0xf59e0b, roughness: 0.4 })
  );
  const top = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 })
  );
  top.position.y = 0.4;
  g.add(base, top);
  g.position.set(Math.cos(a) * 19.5, -5.3, Math.sin(a) * 19.5);
  g.userData = { phase: i * 1.1 };
  scene.add(g);
  buoys.push(g);
}

// ─── Bouncy Bumper Pillars ──────────────────────────────────────────────────
const bumperMeshes = [];
const bumperPositions = [
  { x: 4.9, z: 0, r: 0.92 },
  { x: -2.45, z: 4.24, r: 0.92 },
  { x: -2.45, z: -4.24, r: 0.92 },
];
bumperPositions.forEach((bp) => {
  const g = new THREE.Group();
  g.position.set(bp.x, 0, bp.z);

  const ped = new THREE.Mesh(
    new THREE.CylinderGeometry(bp.r * 0.95, bp.r * 1.05, 0.45, 24),
    new THREE.MeshStandardMaterial({ color: 0x172536, roughness: 0.4 })
  );
  ped.position.y = 0.22;
  ped.castShadow = true;
  ped.receiveShadow = true;

  const cushion = new THREE.Mesh(
    new THREE.CylinderGeometry(bp.r, bp.r, 1.05, 24),
    new THREE.MeshStandardMaterial({ color: 0xff5f49, roughness: 0.32, metalness: 0.05 })
  );
  cushion.position.y = 0.92;
  cushion.castShadow = true;

  const band = new THREE.Mesh(
    new THREE.TorusGeometry(bp.r + 0.02, 0.14, 12, 28),
    new THREE.MeshStandardMaterial({ color: 0xffe066, roughness: 0.25, emissive: 0x664400, emissiveIntensity: 0.15 })
  );
  band.rotation.x = Math.PI / 2;
  band.position.y = 0.92;

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(bp.r * 0.85, bp.r, 0.22, 24),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 })
  );
  cap.position.y = 1.54;
  cap.castShadow = true;

  g.add(ped, cushion, band, cap);
  g.userData = { pulse: 0 };
  scene.add(g);
  bumperMeshes.push(g);
});

// ─── Rotating Sweeper Beam ──────────────────────────────────────────────────
const sweeperGroup = new THREE.Group();
const hub = new THREE.Mesh(
  new THREE.CylinderGeometry(0.95, 1.1, 1.25, 20),
  new THREE.MeshStandardMaterial({ color: 0x172536, roughness: 0.38, metalness: 0.25 })
);
hub.position.y = 0.62;
hub.castShadow = true;
sweeperGroup.add(hub);

const hubCap = new THREE.Mesh(
  new THREE.SphereGeometry(0.68, 16, 12),
  new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.25 })
);
hubCap.position.y = 1.2;
sweeperGroup.add(hubCap);

const sweeperBarMesh = new THREE.Mesh(
  new THREE.CylinderGeometry(0.32, 0.32, 1, 16),
  new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.28, metalness: 0.1 })
);
sweeperBarMesh.rotation.z = Math.PI / 2;
sweeperBarMesh.position.y = 0.62;
sweeperBarMesh.castShadow = true;
sweeperGroup.add(sweeperBarMesh);

const tipMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.25, emissive: 0x660000, emissiveIntensity: 0.2 });
const tipA = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 12), tipMat);
const tipB = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 12), tipMat);
tipA.position.y = 0.62;
tipB.position.y = 0.62;
sweeperGroup.add(tipA, tipB);
scene.add(sweeperGroup);

// ─── Floating Golden Crown ──────────────────────────────────────────────────
const crownGroup = new THREE.Group();
const goldMat = new THREE.MeshStandardMaterial({
  color: 0xffd43b,
  roughness: 0.2,
  metalness: 0.72,
  emissive: 0x996600,
  emissiveIntensity: 0.22,
});
const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.46, 0.34, 16), goldMat);
crownGroup.add(crownBase);
for (let i = 0; i < 5; i++) {
  const a = (i / 5) * Math.PI * 2;
  const spike = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.44, 6), goldMat);
  spike.position.set(Math.cos(a) * 0.42, 0.32, Math.sin(a) * 0.42);
  crownGroup.add(spike);
  const gem = new THREE.Mesh(
    new THREE.SphereGeometry(0.085, 8, 8),
    new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? 0xff4d4d : 0x0ea5e9, emissive: 0x331111, emissiveIntensity: 0.3 })
  );
  gem.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
  crownGroup.add(gem);
}
crownGroup.visible = false;
scene.add(crownGroup);

// ─── Expressive 3D Character Builder ────────────────────────────────────────
function buildHatMesh(hatType, playerColorHex) {
  const g = new THREE.Group();
  if (hatType === 'tarboosh') {
    const fez = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.4, 0.42, 16),
      new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.65 })
    );
    fez.position.y = 0.16;
    const tassel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.06, 0.34, 8),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.3 })
    );
    tassel.position.set(0.28, 0.16, 0.12);
    tassel.rotation.z = -0.32;
    g.add(fez, tassel);
  } else if (hatType === 'crown') {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.32, 0.22, 12), goldMat);
    band.position.y = 0.08;
    g.add(band);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const s = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.25, 4), goldMat);
      s.position.set(Math.cos(a) * 0.28, 0.28, Math.sin(a) * 0.28);
      g.add(s);
    }
  } else if (hatType === 'cap') {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
    );
    dome.position.y = -0.05;
    const brim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.48, 0.48, 0.06, 16, 1, false, -0.9, 1.8),
      new THREE.MeshStandardMaterial({ color: playerColorHex, roughness: 0.45 })
    );
    brim.position.set(0, -0.02, 0.22);
    g.add(dome, brim);
  } else if (hatType === 'horns') {
    const hornMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.4 });
    [-1, 1].forEach((side) => {
      const h = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.42, 10), hornMat);
      h.position.set(side * 0.34, 0.14, 0);
      h.rotation.z = side * -0.45;
      g.add(h);
    });
  } else if (hatType === 'headphones') {
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.48, 0.055, 8, 24, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0x172536, roughness: 0.35 })
    );
    band.position.y = -0.04;
    const cupMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.28 });
    [-1, 1].forEach((side) => {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.14, 14), cupMat);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(side * 0.5, -0.18, 0);
      g.add(cup);
    });
    g.add(band);
  } else if (hatType === 'halo') {
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.38, 0.055, 10, 24),
      new THREE.MeshStandardMaterial({ color: 0xfff08a, emissive: 0xf59e0b, emissiveIntensity: 0.6, roughness: 0.2 })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.28;
    g.add(halo);
  }
  return g;
}

function createPlayerMesh(p) {
  const root = new THREE.Group();
  const visual = new THREE.Group();
  root.add(visual);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(p.color),
    roughness: 0.32,
    metalness: 0.04,
  });

  // Cute toy bean/capsule body
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.56, 0.55, 10, 20), bodyMat);
  body.position.y = 0.84;
  body.castShadow = true;
  body.receiveShadow = true;
  visual.add(body);

  // Cream belly patch facing +Z
  const facePlate = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 16, 12),
    new THREE.MeshStandardMaterial({ color: 0xfff7ec, roughness: 0.48 })
  );
  facePlate.scale.set(0.95, 0.78, 0.52);
  facePlate.position.set(0, 0.96, 0.36);
  visual.add(facePlate);

  // Expressive eyes
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x172536, roughness: 0.2 });
  [-0.15, 0.15].forEach((ex) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 10), eyeMat);
    eye.position.set(ex, 1.03, 0.55);
    const shine = new THREE.Mesh(
      new THREE.SphereGeometry(0.03, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    shine.position.set(ex + 0.028, 1.06, 0.62);
    visual.add(eye, shine);
  });

  // Cute little arms
  [-1, 1].forEach((side) => {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.26, 6, 10), bodyMat);
    arm.position.set(side * 0.6, 0.78, 0.08);
    arm.rotation.z = side * 0.42;
    arm.castShadow = true;
    visual.add(arm);
  });

  // Hat anchor
  const hatAnchor = new THREE.Group();
  hatAnchor.position.y = 1.56;
  hatAnchor.add(buildHatMesh(p.hat, p.color));
  visual.add(hatAnchor);

  // Shield aura ring
  const shieldMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.98, 20, 16),
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.28,
      roughness: 0.1,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.35,
      depthWrite: false,
    })
  );
  shieldMesh.position.y = 0.88;
  shieldMesh.visible = false;
  root.add(shieldMesh);

  // Ground blob shadow helper ring for self clarity
  const footRing = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.78, 24),
    new THREE.MeshBasicMaterial({
      color: p.id === myId ? 0xffffff : 0x172536,
      transparent: true,
      opacity: p.id === myId ? 0.85 : 0.22,
      side: THREE.DoubleSide,
    })
  );
  footRing.rotation.x = -Math.PI / 2;
  footRing.position.y = 0.04;
  root.add(footRing);

  // Floating HTML label
  const tagEl = document.createElement('div');
  tagEl.className = 'player-tag' + (p.id === myId ? ' is-me' : '');
  tagEl.innerHTML = `<div class="tag-emote hidden"></div><div class="tag-crown-time hidden"></div><div class="tag-bubble"><span class="tag-dot" style="background:${p.color}"></span><span class="tag-name"></span></div>`;
  tagEl.querySelector('.tag-name').textContent = p.name;
  labelsLayer.appendChild(tagEl);

  scene.add(root);
  return {
    root,
    visual,
    bodyMat,
    hatAnchor,
    shieldMesh,
    footRing,
    tagEl,
    baseColor: new THREE.Color(p.color),
    hat: p.hat,
    colorHex: p.color,
    name: p.name,
    tx: p.x,
    ty: p.y,
    tz: p.z,
    tyaw: p.yaw,
    emoteTimer: 0,
    prevGrounded: true,
    squash: 1,
  };
}

// ─── Particles & FX Pool ────────────────────────────────────────────────────
const particles = [];
const particleGeo = new THREE.SphereGeometry(0.16, 7, 7);

function spawnBurst(x, y, z, colorHex, count = 10, speed = 7, upward = 4) {
  for (let i = 0; i < count; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(particleGeo, mat);
    mesh.position.set(x, y, z);
    const a = Math.random() * Math.PI * 2;
    const s = (0.35 + Math.random() * 0.75) * speed;
    const life = 0.35 + Math.random() * 0.28;
    scene.add(mesh);
    particles.push({
      mesh,
      vx: Math.cos(a) * s,
      vy: (0.4 + Math.random() * 0.8) * upward,
      vz: Math.sin(a) * s,
      life,
      maxLife: life,
      scale: 0.7 + Math.random() * 0.9,
      gravity: 16,
    });
  }
}

function spawnSplash(x, z) {
  spawnBurst(x, -5.2, z, 0xe0f7ff, 18, 9, 8.5);
  spawnBurst(x, -5.2, z, 0x38bdf8, 12, 6, 5.5);
}

// ─── Dynamic Maps ───────────────────────────────────────────────────────────
const playerViews = new Map();
const pickupViews = new Map();

function sync3DWorld(snap) {
  // Arena rings state
  updateRingVisual(outerRing, snap.rings.outer, -10.5);
  updateRingVisual(middleRing, snap.rings.middle, -10.5);

  // Sweeper
  sweeperGroup.visible = snap.sweeper.enabled;
  if (snap.sweeper.enabled) {
    sweeperGroup.rotation.y = -snap.sweeper.angle;
    const len = snap.sweeper.length * 2;
    sweeperBarMesh.scale.set(1, len, 1);
    tipA.position.x = snap.sweeper.length;
    tipB.position.x = -snap.sweeper.length;
  }

  // Crown
  crownGroup.visible = snap.crown.active;
  if (snap.crown.active) {
    crownGroup.position.set(snap.crown.x, snap.crown.y, snap.crown.z);
  }

  // Pickups
  const activePickupIds = new Set();
  for (const pk of snap.pickups) {
    activePickupIds.add(pk.id);
    if (!pickupViews.has(pk.id)) {
      const meta = PICKUP_META[pk.type] || PICKUP_META.mega;
      const g = new THREE.Group();
      const orb = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.56, 0),
        new THREE.MeshStandardMaterial({
          color: meta.color,
          roughness: 0.2,
          metalness: 0.25,
          emissive: meta.color,
          emissiveIntensity: 0.25,
        })
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.75, 0.08, 8, 20),
        new THREE.MeshBasicMaterial({ color: meta.accent })
      );
      ring.rotation.x = Math.PI / 2;
      g.add(orb, ring);
      g.position.set(pk.x, 1.0, pk.z);
      g.userData = { orb, ring };
      scene.add(g);
      pickupViews.set(pk.id, g);
    }
    const g = pickupViews.get(pk.id);
    g.position.set(pk.x, 1.05 + Math.sin(performance.now() * 0.005 + pk.id) * 0.22, pk.z);
    g.userData.orb.rotation.y += 0.04;
    g.userData.ring.rotation.z += 0.03;
  }
  for (const [id, mesh] of pickupViews.entries()) {
    if (!activePickupIds.has(id)) {
      scene.remove(mesh);
      pickupViews.delete(id);
    }
  }

  // Players
  const seenIds = new Set();
  for (const p of snap.players) {
    seenIds.add(p.id);
    let v = playerViews.get(p.id);
    if (!v) {
      v = createPlayerMesh(p);
      playerViews.set(p.id, v);
    }
    if (v.name !== p.name) {
      v.name = p.name;
      v.tagEl.querySelector('.tag-name').textContent = p.name;
    }
    v.tx = p.x;
    v.ty = p.y;
    v.tz = p.z;
    v.tyaw = p.yaw;
    v.root.visible = p.alive && !p.spectating;
    v.tagEl.style.display = p.alive && !p.spectating ? 'flex' : 'none';
    v.shieldMesh.visible = p.shield;
    v.footRing.visible = p.grounded;
    v.footRing.position.y = Math.max(0.04, 0.04 - p.y);
    if (p.id === myId) {
      v.tagEl.classList.add('is-me');
      v.footRing.material.color.setHex(0xffffff);
      v.footRing.material.opacity = 0.85;
    }

    // Power-up scale & hit flash
    const targetScale = p.mega ? 1.42 : 1.0;
    v.visual.scale.lerp(new THREE.Vector3(targetScale, targetScale * v.squash, targetScale), 0.25);
    v.squash += (1 - v.squash) * 0.22;

    if (p.hitFlash) {
      v.bodyMat.emissive.setHex(0xffffff);
      v.bodyMat.emissiveIntensity = 0.7;
    } else if (p.turbo) {
      v.bodyMat.emissive.setHex(0x0ea5e9);
      v.bodyMat.emissiveIntensity = 0.35;
    } else if (p.dashing) {
      v.bodyMat.emissive.set(v.baseColor);
      v.bodyMat.emissiveIntensity = 0.45;
    } else {
      v.bodyMat.emissiveIntensity = 0;
    }

    // Dash / Turbo trail particles
    if ((p.dashing || p.turbo) && Math.random() < 0.55) {
      spawnBurst(p.x, p.y + 0.55, p.z, p.turbo ? 0x38bdf8 : 0xffffff, 1, 1.5, 1.2);
    }

    // Crown time pill above holder
    const ctEl = v.tagEl.querySelector('.tag-crown-time');
    if (snap.mode === 'crown' && snap.crown.holderId === p.id) {
      ctEl.textContent = `👑 ${p.crownTime.toFixed(1)} / 30`;
      ctEl.classList.remove('hidden');
    } else {
      ctEl.classList.add('hidden');
    }
  }

  for (const [id, v] of playerViews.entries()) {
    if (!seenIds.has(id)) {
      scene.remove(v.root);
      v.tagEl.remove();
      playerViews.delete(id);
    }
  }
}

function updateRingVisual(ringObj, stateName, fallenY) {
  const t = performance.now();
  if (stateName === 'solid') {
    ringObj.group.position.x = 0;
    ringObj.group.position.z = 0;
    ringObj.group.position.y += (-0.14 - ringObj.group.position.y) * 0.14;
    ringObj.baseMat.emissive.setHex(0x000000);
    ringObj.baseMat.emissiveIntensity = 0;
  } else if (stateName === 'shaking') {
    ringObj.group.position.x = Math.sin(t * 0.065) * 0.14;
    ringObj.group.position.z = Math.cos(t * 0.075) * 0.14;
    ringObj.group.position.y = -0.14 + Math.sin(t * 0.04) * 0.08;
    const pulse = (Math.sin(t * 0.018) + 1) * 0.5;
    ringObj.baseMat.emissive.setHex(0xff3b30);
    ringObj.baseMat.emissiveIntensity = pulse * 0.42;
  } else {
    ringObj.group.position.x = 0;
    ringObj.group.position.z = 0;
    ringObj.group.position.y += (fallenY - ringObj.group.position.y) * 0.065;
    ringObj.baseMat.emissiveIntensity = 0;
  }
}

// ─── Server Events -> Juice, Particles, Audio, Toasts ───────────────────────
function showToast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  toastLayer.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function showBanner(text, duration = 2.6) {
  hudBanner.textContent = text;
  hudBanner.classList.remove('hidden');
  bannerTimer = duration;
}

function handleServerEvents(events) {
  for (const ev of events) {
    if (ev.type === 'hit') {
      sfx.hit(ev.power);
      spawnBurst(ev.x, ev.y, ev.z, 0xfff3b0, 8, 7 * ev.power, 4);
      shakeIntensity = Math.min(0.65, shakeIntensity + 0.18 * ev.power);
    } else if (ev.type === 'bumper') {
      sfx.bumper();
      spawnBurst(ev.x, ev.y, ev.z, 0xffe066, 10, 8, 4.5);
      shakeIntensity = Math.min(0.55, shakeIntensity + 0.16);
      bumperPositions.forEach((bp, i) => {
        if (Math.hypot(bp.x - ev.bx, bp.z - ev.bz) < 0.5) {
          bumperMeshes[i].userData.pulse = 1;
        }
      });
    } else if (ev.type === 'dash') {
      if (ev.id === myId) sfx.dash();
      spawnBurst(ev.x, ev.y, ev.z, 0xffffff, 7, 4.5, 2.5);
    } else if (ev.type === 'jump') {
      if (ev.id === myId) sfx.jump();
      const v = playerViews.get(ev.id);
      if (v) v.squash = 1.28;
      spawnBurst(ev.x, ev.y, ev.z, 0xf6efe0, 5, 3, 1.8);
    } else if (ev.type === 'pickup') {
      sfx.pickup();
      const meta = PICKUP_META[ev.kind] || PICKUP_META.mega;
      spawnBurst(ev.x, 1.0, ev.z, meta.color, 12, 6.5, 5);
      if (ev.id === myId) {
        const names = { mega: '💪 أصبحت عملاقاً!', shield: '🛡️ درع الصدمة مفعّل!', turbo: '⚡ تيربو الدفع مفعّل!' };
        showToast(names[ev.kind] || 'قوة خارقة!');
      }
    } else if (ev.type === 'ko') {
      sfx.ko();
      spawnSplash(ev.x, ev.z);
      shakeIntensity = Math.min(0.75, shakeIntensity + 0.25);
      showToast(`💦 ${ev.name} سقط في البحر!`);
    } else if (ev.type === 'ringWarn') {
      sfx.ringWarn();
      showBanner(ev.ring === 'outer' ? '⚠️ الحلقة الخارجية ستسقط الآن!' : '⚠️ الحلقة الوسطى ستسقط!', 3.6);
    } else if (ev.type === 'ringFall') {
      sfx.ringFall();
      shakeIntensity = Math.min(0.9, shakeIntensity + 0.45);
    } else if (ev.type === 'crownGrab') {
      sfx.crownGrab();
      spawnBurst(ev.x, 1.8, ev.z, 0xffd43b, 12, 6, 5);
      showToast(`👑 ${ev.name} حصل على التاج!`);
    } else if (ev.type === 'go') {
      sfx.go();
    } else if (ev.type === 'roundEnd' || ev.type === 'matchEnd') {
      sfx.win();
    } else if (ev.type === 'join') {
      showToast(`✨ انضم ${ev.name}`);
    } else if (ev.type === 'emote') {
      const v = playerViews.get(ev.id);
      if (v) {
        const em = v.tagEl.querySelector('.tag-emote');
        em.textContent = ev.emoji;
        em.classList.remove('hidden');
        v.emoteTimer = 2.1;
      }
    }
  }
}

// ─── UI Sync ────────────────────────────────────────────────────────────────
function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function syncUI(snap) {
  if (!hasJoined) return;

  const isHost = !snap.hostId || snap.hostId === myId;
  const me = snap.players.find((p) => p.id === myId);

  btnBackLobby.classList.toggle('hidden', !isHost || snap.phase === 'lobby');

  // Toggle screens
  lobbyScreen.classList.toggle('hidden', snap.phase !== 'lobby');
  hudScreen.classList.toggle('hidden', !(snap.phase === 'countdown' || snap.phase === 'playing'));
  resultScreen.classList.toggle('hidden', !(snap.phase === 'roundEnd' || snap.phase === 'matchEnd'));

  // ── Lobby
  if (snap.phase === 'lobby') {
    hostBadge.textContent = isHost ? '👑 أنت المضيف' : 'ضيف';
    hostBadge.classList.toggle('is-host', isHost);
    hostControls.classList.toggle('hidden', !isHost);
    btnStartMatch.classList.toggle('hidden', !isHost);
    guestWaitPill.classList.toggle('hidden', isHost);

    modeElimBtn.classList.toggle('active', snap.mode === 'elimination');
    modeCrownBtn.classList.toggle('active', snap.mode === 'crown');
    btnSweeper.classList.toggle('active', snap.sweeperEnabled);
    sweeperStateEl.textContent = snap.sweeperEnabled ? 'تعمل' : 'متوقفة';

    const botCount = snap.players.filter((p) => p.isBot).length;
    botCountEl.textContent = String(botCount);
    playerCountBadge.textContent = String(snap.players.length);

    const sig = snap.players.map((p) => `${p.id}:${p.name}:${p.color}:${p.id === snap.hostId}`).join('|');
    if (sig !== lastLobbySignature) {
      lastLobbySignature = sig;
      lobbyPlayerList.innerHTML = '';
      snap.players.forEach((p) => {
        const li = document.createElement('li');
        li.className = 'player-item';
        const tag = p.id === snap.hostId ? '👑 مضيف' : p.isBot ? '🤖 بوت' : '';
        li.innerHTML = `<span class="p-dot" style="background:${p.color}"></span><span class="p-name"></span>${tag ? `<span class="p-tag">${tag}</span>` : ''}`;
        li.querySelector('.p-name').textContent = p.name;
        lobbyPlayerList.appendChild(li);
      });
    }
  }

  // ── Active HUD
  if (snap.phase === 'countdown' || snap.phase === 'playing') {
    hudModeLabel.textContent = snap.mode === 'crown' ? 'تاج الملك' : 'الإقصاء';
    hudRoundText.textContent = `الجولة ${snap.round}`;
    if (snap.mode === 'crown') {
      hudSubLabel.textContent = 'الهدف';
      hudSubValue.textContent = '30ث';
    } else {
      hudSubLabel.textContent = 'الأحياء';
      hudSubValue.textContent = String(snap.players.filter((p) => p.alive && !p.spectating).length);
    }
    hudTimer.textContent = formatTime(snap.roundTime);

    // Countdown display
    if (snap.phase === 'countdown') {
      const c = Math.ceil(snap.countdown);
      countdownDisplay.textContent = c > 0 ? String(c) : 'انطلق!';
      countdownDisplay.classList.remove('hidden');
      if (c !== lastCountdownInt && c > 0) {
        lastCountdownInt = c;
        sfx.tick();
      }
    } else {
      lastCountdownInt = -1;
      countdownDisplay.classList.add('hidden');
    }

    spectatorBanner.classList.toggle('hidden', !(me && me.spectating));

    // Dash cooldown overlay on touch button
    if (me) {
      dashCdFill.style.height = `${Math.round(me.dashCdRatio * 100)}%`;
    }

    // Mini live scoreboard
    const sorted = [...snap.players].sort((a, b) =>
      snap.mode === 'crown' ? b.crownTime - a.crownTime : b.score - a.score
    );
    hudScoreList.innerHTML = sorted
      .map((p) => {
        const val = snap.mode === 'crown' ? `${p.crownTime.toFixed(0)}ث` : p.score;
        const deadClass = snap.mode === 'elimination' && !p.alive && !p.spectating ? 'dead' : '';
        return `<li class="score-row ${deadClass}"><span class="s-dot" style="background:${p.color}"></span><span class="s-name"></span><span class="s-val">${val}</span></li>`;
      })
      .join('');
    sorted.forEach((p, idx) => {
      hudScoreList.children[idx].querySelector('.s-name').textContent = p.name;
    });

    updateTouchVisibility();
  }

  // ── Round / Match End
  if (snap.phase === 'roundEnd' || snap.phase === 'matchEnd') {
    const isMatch = snap.phase === 'matchEnd';
    resultCrownIcon.textContent = isMatch ? '👑' : '🏆';
    resultTitle.textContent = isMatch ? 'انتهت المباراة!' : `انتهت الجولة ${snap.round}!`;
    resultSubtitle.textContent = snap.lastWinnerName ? `الفائز: ${snap.lastWinnerName}` : 'تعادل!';

    const ranked = [...snap.players].sort((a, b) => b.score - a.score || b.kos - a.kos);
    const medals = ['🥇', '🥈', '🥉'];
    resultRanking.innerHTML = ranked
      .map((p, i) => `<li class="rank-row"><span class="rank-pos">${medals[i] || i + 1}</span><span class="rank-dot" style="background:${p.color}"></span><span class="rank-name"></span><span class="rank-stats">${p.score} نقطة · ${p.kos} إسقاط</span></li>`)
      .join('');
    ranked.forEach((p, i) => {
      resultRanking.children[i].querySelector('.rank-name').textContent = p.name;
    });

    resultActions.classList.toggle('hidden', !(isMatch && isHost));
    resultAutoMsg.classList.toggle('hidden', isMatch);
    if (isMatch && !isHost) {
      resultAutoMsg.textContent = 'بانتظار المضيف لبدء جولة جديدة...';
      resultAutoMsg.classList.remove('hidden');
    }
  }
}

// ─── Input System (Keyboard + Touch Joystick + Buttons) ─────────────────────
const keys = new Set();
const joyVec = { x: 0, z: 0 };
let lastSentInput = '';

function sendInput(jump = false, dash = false) {
  if (!hasJoined) return;
  let ix = joyVec.x;
  let iz = joyVec.z;

  if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) iz -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) iz += 1;

  const len = Math.hypot(ix, iz);
  if (len > 1) {
    ix /= len;
    iz /= len;
  }

  const key = `${ix.toFixed(2)},${iz.toFixed(2)}`;
  if (key !== lastSentInput || jump || dash) {
    lastSentInput = key;
    socket.emit('input', { ix, iz, jump, dash });
  }
}

setInterval(() => sendInput(false, false), 50);

window.addEventListener('keydown', (e) => {
  if (document.activeElement === nameInput) return;
  const code = e.code;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
    e.preventDefault();
  }
  const fresh = !keys.has(code);
  keys.add(code);
  if (fresh && hasJoined) {
    sfx.unlock();
    if (code === 'Space') sendInput(true, false);
    if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyE' || code === 'KeyF') sendInput(false, true);
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

// Click canvas during match to dash-bump
canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 0 && hasJoined && latestState?.phase === 'playing' && !touchVisible) {
    sfx.unlock();
    sendInput(false, true);
  }
});

// Virtual Joystick
let joyTouchId = null;
let joyCenter = { x: 0, y: 0 };
const MAX_JOY_R = 44;

joystickZone.addEventListener('pointerdown', (e) => {
  sfx.unlock();
  joyTouchId = e.pointerId;
  joystickZone.setPointerCapture(e.pointerId);
  const rect = joystickZone.getBoundingClientRect();
  joyCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  updateJoystick(e.clientX, e.clientY);
});

joystickZone.addEventListener('pointermove', (e) => {
  if (e.pointerId !== joyTouchId) return;
  updateJoystick(e.clientX, e.clientY);
});

function resetJoystick(e) {
  if (e && e.pointerId !== joyTouchId) return;
  joyTouchId = null;
  joyVec.x = 0;
  joyVec.z = 0;
  joystickThumb.style.transform = 'translate(0px, 0px)';
  sendInput(false, false);
}
joystickZone.addEventListener('pointerup', resetJoystick);
joystickZone.addEventListener('pointercancel', resetJoystick);

function updateJoystick(cx, cy) {
  let dx = cx - joyCenter.x;
  let dy = cy - joyCenter.y;
  const dist = Math.hypot(dx, dy);
  if (dist > MAX_JOY_R) {
    dx = (dx / dist) * MAX_JOY_R;
    dy = (dy / dist) * MAX_JOY_R;
  }
  joystickThumb.style.transform = `translate(${dx}px, ${dy}px)`;
  joyVec.x = dx / MAX_JOY_R;
  joyVec.z = dy / MAX_JOY_R;
  sendInput(false, false);
}

btnTouchJump.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  sfx.unlock();
  sendInput(true, false);
});

btnTouchDash.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  sfx.unlock();
  sendInput(false, true);
});

function updateTouchVisibility() {
  touchControls.classList.toggle('hidden', !touchVisible);
  desktopHints.classList.toggle('hidden', touchVisible);
}

// ─── DOM Button Listeners ───────────────────────────────────────────────────
joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  sfx.unlock();
  const name = nameInput.value.trim() || 'لاعب';
  localStorage.setItem('arena_name', name);
  socket.emit('join', { name, color: selectedColor, hat: selectedHat });
});

modeElimBtn.addEventListener('click', () => { sfx.unlock(); sfx.tick(); socket.emit('setMode', 'elimination'); });
modeCrownBtn.addEventListener('click', () => { sfx.unlock(); sfx.tick(); socket.emit('setMode', 'crown'); });
btnSweeper.addEventListener('click', () => {
  sfx.unlock();
  sfx.tick();
  socket.emit('setSweeper', !(latestState?.sweeperEnabled));
});
btnBotMinus.addEventListener('click', () => { sfx.unlock(); socket.emit('removeBot'); });
btnBotPlus.addEventListener('click', () => { sfx.unlock(); socket.emit('addBot'); });
btnStartMatch.addEventListener('click', () => { sfx.unlock(); sfx.go(); socket.emit('startGame'); });
btnPlayAgain.addEventListener('click', () => { sfx.unlock(); sfx.go(); socket.emit('startGame'); });
btnResultLobby.addEventListener('click', () => { sfx.unlock(); socket.emit('returnLobby'); });
btnBackLobby.addEventListener('click', () => { sfx.unlock(); socket.emit('returnLobby'); });

btnSound.addEventListener('click', () => {
  sfx.unlock();
  const muted = sfx.toggleMute();
  btnSound.textContent = muted ? '🔇' : '🔊';
});

btnTouchToggle.addEventListener('click', () => {
  touchVisible = !touchVisible;
  updateTouchVisibility();
});

function openQrModal() { qrModal.classList.remove('hidden'); }
function closeQrModal() { qrModal.classList.add('hidden'); }
btnQr.addEventListener('click', openQrModal);
btnOpenQrLobby.addEventListener('click', openQrModal);
btnCloseQr.addEventListener('click', closeQrModal);
qrModal.addEventListener('click', (e) => { if (e.target === qrModal) closeQrModal(); });

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('✅ تم نسخ الرابط!');
  } catch {
    showToast(text);
  }
}
btnCopyJoinUrl.addEventListener('click', () => copyText(joinUrlText.textContent));
btnCopyModalUrl.addEventListener('click', () => copyText(modalPrimaryUrl.textContent));

document.querySelectorAll('.emote-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sfx.unlock();
    socket.emit('quickEmote', btn.dataset.emoji);
  });
});

// ─── Render & Animation Loop ────────────────────────────────────────────────
let lastFrame = performance.now();
const camTarget = new THREE.Vector3(0, 0, 0);
const camPosTarget = new THREE.Vector3(0, 18, 22);
const projVec = new THREE.Vector3();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  // Water drift & buoy bob
  waterTex.offset.x += dt * 0.04;
  waterTex.offset.y += dt * 0.025;
  buoys.forEach((b) => {
    b.position.y = -5.3 + Math.sin(now * 0.002 + b.userData.phase) * 0.14;
    b.rotation.z = Math.sin(now * 0.0018 + b.userData.phase) * 0.08;
  });

  // Drifting clouds
  clouds.forEach((c) => {
    c.userData.angle += c.userData.speed * dt;
    c.position.x = Math.cos(c.userData.angle) * c.userData.dist;
    c.position.z = Math.sin(c.userData.angle) * c.userData.dist;
    c.position.y = c.userData.baseY + Math.sin(now * 0.0007 + c.userData.dist) * 0.5;
  });

  // Bumper bounce pulse
  bumperMeshes.forEach((b) => {
    if (b.userData.pulse > 0) {
      b.userData.pulse = Math.max(0, b.userData.pulse - dt * 5.5);
      const s = 1 + Math.sin(b.userData.pulse * Math.PI) * 0.24;
      b.scale.set(s, 1 - (s - 1) * 0.3, s);
    } else {
      b.scale.set(1, 1, 1);
    }
  });

  // Crown spin
  if (crownGroup.visible) {
    crownGroup.rotation.y += dt * 2.2;
    crownGroup.position.y += Math.sin(now * 0.006) * 0.003;
  }

  // Banner auto hide
  if (bannerTimer > 0) {
    bannerTimer -= dt;
    if (bannerTimer <= 0) hudBanner.classList.add('hidden');
  }

  // Smooth player interpolation & projected HTML name tags
  const w = window.innerWidth;
  const h = window.innerHeight;
  let meView = null;

  for (const [id, v] of playerViews.entries()) {
    const lerp = Math.min(1, dt * 16);
    v.root.position.x += (v.tx - v.root.position.x) * lerp;
    v.root.position.y += (v.ty - v.root.position.y) * lerp;
    v.root.position.z += (v.tz - v.root.position.z) * lerp;

    let diff = v.tyaw - v.visual.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    v.visual.rotation.y += diff * Math.min(1, dt * 18);

    // Subtle waddle bob when moving
    const speed = Math.hypot(v.tx - v.root.position.x, v.tz - v.root.position.z);
    v.visual.rotation.z = Math.sin(now * 0.018) * Math.min(0.14, speed * 0.4);

    if (v.emoteTimer > 0) {
      v.emoteTimer -= dt;
      if (v.emoteTimer <= 0) v.tagEl.querySelector('.tag-emote').classList.add('hidden');
    }

    if (v.root.visible) {
      projVec.set(v.root.position.x, v.root.position.y + 2.15, v.root.position.z);
      projVec.project(camera);
      const sx = (projVec.x * 0.5 + 0.5) * w;
      const sy = (-projVec.y * 0.5 + 0.5) * h;
      if (projVec.z < 1) {
        v.tagEl.style.left = `${sx}px`;
        v.tagEl.style.top = `${sy}px`;
      } else {
        v.tagEl.style.display = 'none';
      }
    }

    if (id === myId) meView = v;
  }

  // Particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.life -= dt;
    if (pt.life <= 0) {
      scene.remove(pt.mesh);
      pt.mesh.material.dispose();
      particles.splice(i, 1);
      continue;
    }
    pt.vy -= pt.gravity * dt;
    pt.mesh.position.x += pt.vx * dt;
    pt.mesh.position.y += pt.vy * dt;
    pt.mesh.position.z += pt.vz * dt;
    const ratio = pt.life / pt.maxLife;
    pt.mesh.scale.setScalar(pt.scale * ratio);
    pt.mesh.material.opacity = ratio;
  }

  // Dynamic Camera (scenic orbit in join/lobby, responsive arena view in match)
  const inMatch = latestState && (latestState.phase === 'playing' || latestState.phase === 'countdown');
  if (!hasJoined || !inMatch) {
    const orbit = now * 0.00022;
    camPosTarget.set(Math.sin(orbit) * 23, 14.5, Math.cos(orbit) * 23);
    camTarget.set(0, 0.5, 0);
  } else {
    let focusX = 0;
    let focusZ = 0;
    if (meView && meView.root.visible) {
      focusX = meView.root.position.x * 0.42;
      focusZ = meView.root.position.z * 0.42;
    }
    const camZoom = w < 760 ? 26 : 22.8;
    camPosTarget.set(focusX * 0.85, camZoom * 0.88, focusZ + camZoom * 1.05);
    camTarget.set(focusX * 0.55, 0.25, focusZ * 0.55);
  }

  camera.position.lerp(camPosTarget, Math.min(1, dt * 4.2));
  if (shakeIntensity > 0.005) {
    camera.position.x += (Math.random() - 0.5) * shakeIntensity;
    camera.position.y += (Math.random() - 0.5) * shakeIntensity;
    shakeIntensity *= Math.exp(-8.5 * dt);
  }
  camera.lookAt(camTarget);

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

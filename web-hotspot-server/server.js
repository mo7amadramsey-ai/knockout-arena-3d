const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingInterval: 5000,
  pingTimeout: 10000,
});

// Serve static game files and local offline vendor packages (ZERO internet required)
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules/three/build')));

// ─── Arena & Game Constants ─────────────────────────────────────────────────
const ARENA = {
  innerRadius: 7.4,
  middleRadius: 10.9,
  outerRadius: 14.4,
  bumpers: [
    { x: 4.9, z: 0, r: 0.92 },
    { x: -2.45, z: 4.24, r: 0.92 },
    { x: -2.45, z: -4.24, r: 0.92 },
  ],
  sweeperHeight: 0.62,
  sweeperHalfThickness: 0.34,
  playerBaseRadius: 0.66,
  playerHeight: 1.5,
  killY: -5.5,
  gravity: -28,
  jumpVel: 11.4,
  moveSpeed: 8.6,
  dashSpeed: 20.5,
  dashDuration: 0.21,
  dashCooldown: 1.55,
  turboDashCooldown: 0.32,
  crownGoal: 30,
  targetScore: 10,
};

const PALETTE = [
  { id: 'coral', name: 'مرجاني', hex: '#ff6b57' },
  { id: 'teal', name: 'فيروزي', hex: '#14b8a6' },
  { id: 'amber', name: 'عنبر', hex: '#f59e0b' },
  { id: 'cobalt', name: 'نيلي', hex: '#3b82f6' },
  { id: 'lime', name: 'ليموني', hex: '#84cc16' },
  { id: 'rose', name: 'وردي', hex: '#f43f5e' },
  { id: 'sky', name: 'سماوي', hex: '#0ea5e9' },
  { id: 'emerald', name: 'زمردي', hex: '#10b981' },
];

const HATS = ['none', 'tarboosh', 'crown', 'cap', 'horns', 'headphones', 'halo'];

const BOT_NAMES = [
  'البطل ⚡',
  'صاروخ 🚀',
  'زعيم الدفع',
  'نجم الساحة',
  'المشاغب',
  'صقر الجنوب',
  'برق',
  'أسد',
];

const POWERUP_TYPES = ['mega', 'shield', 'turbo'];

// ─── Network / Hotspot IP Detection ─────────────────────────────────────────
function scoreInterface(name, address) {
  const n = (name || '').toLowerCase();
  let score = 0;
  // Common mobile hotspot subnets
  if (address.startsWith('192.168.43.')) score += 100; // Android hotspot
  if (address.startsWith('192.168.137.')) score += 100; // Windows Mobile Hotspot
  if (address.startsWith('172.20.10.')) score += 100; // iOS Personal Hotspot
  if (address.startsWith('192.168.')) score += 40;
  if (address.startsWith('10.')) score += 25;
  if (address.startsWith('172.')) score += 20;
  if (/ap|hotspot|swlan|tether|wlan|wi-fi|wifi|en0|eth/.test(n)) score += 30;
  if (/docker|veth|br-|virbr|lo|tun|tap/.test(n)) score -= 80;
  return score;
}

function getLocalUrls() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      candidates.push({
        name,
        ip: addr.address,
        url: `http://${addr.address}:${PORT}`,
        score: scoreInterface(name, addr.address),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length === 0) {
    candidates.push({
      name: 'localhost',
      ip: '127.0.0.1',
      url: `http://127.0.0.1:${PORT}`,
      score: 0,
    });
  }
  return candidates;
}

async function buildNetworkInfo() {
  const urls = getLocalUrls();
  const primary = urls[0];
  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(primary.url, {
      width: 240,
      margin: 2,
      color: { dark: '#172536', light: '#ffffff' },
    });
  } catch (err) {
    console.error('QR generation failed:', err);
  }
  return {
    port: PORT,
    primaryUrl: primary.url,
    primaryIp: primary.ip,
    urls: urls.map(({ name, ip, url }) => ({ name, ip, url })),
    qrDataUrl,
    arena: ARENA,
    palette: PALETTE,
    hats: HATS,
  };
}

app.get('/api/info', async (req, res) => {
  res.json(await buildNetworkInfo());
});

// ─── Authoritative Game State ───────────────────────────────────────────────
let nextBotId = 1;
let nextPickupId = 1;

const state = {
  phase: 'lobby', // lobby | countdown | playing | roundEnd | matchEnd
  mode: 'elimination', // elimination | crown
  sweeperEnabled: true,
  hostId: null,
  round: 0,
  countdownTimer: 0,
  roundTime: 0,
  roundEndTimer: 0,
  lastWinnerId: null,
  lastWinnerName: '',
  lastWinnerReason: '',
  rings: {
    outer: 'solid', // solid | shaking | fallen
    middle: 'solid',
  },
  sweeper: {
    angle: 0,
    speed: 0.72,
    length: ARENA.middleRadius - 0.3,
  },
  crown: {
    active: false,
    holderId: null,
    x: 0,
    y: 1.5,
    z: 0,
    stealLock: 0,
  },
  pickups: [],
  pickupTimer: 5,
  players: new Map(), // id -> player object
  events: [], // transient fx events flushed per broadcast
};

function emitFx(type, payload) {
  state.events.push({ type, ...payload });
}

function getActiveRadius() {
  if (state.rings.middle === 'fallen') return ARENA.innerRadius;
  if (state.rings.outer === 'fallen') return ARENA.middleRadius;
  return ARENA.outerRadius;
}

function pickSpawnSpot(index, total) {
  const angle = (index / Math.max(1, total)) * Math.PI * 2 + 0.35;
  const dist = Math.min(7.8, Math.max(4.6, getActiveRadius() - 2.6));
  // Make sure spawn isn't inside a bumper pillar
  let x = Math.cos(angle) * dist;
  let z = Math.sin(angle) * dist;
  for (const b of ARENA.bumpers) {
    const dx = x - b.x;
    const dz = z - b.z;
    const d = Math.hypot(dx, dz);
    if (d < b.r + 1.5) {
      const push = (b.r + 1.65) / (d || 1);
      x = b.x + dx * push;
      z = b.z + dz * push;
    }
  }
  return { x, z, yaw: Math.atan2(-x, -z) };
}

function createPlayerObj({ id, name, color, hat, isBot = false }) {
  const safeColor = PALETTE.some((c) => c.hex === color)
    ? color
    : PALETTE[state.players.size % PALETTE.length].hex;
  const safeHat = HATS.includes(hat) ? hat : 'none';
  return {
    id,
    name: sanitizeName(name || (isBot ? 'بوت' : 'لاعب')),
    color: safeColor,
    hat: safeHat,
    isBot,
    // Match stats
    score: 0,
    kos: 0,
    crownTime: 0,
    wins: 0,
    // Physics
    x: 0,
    y: 0.4,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    grounded: true,
    coyoteTimer: 0,
    alive: true,
    spectating: state.phase === 'playing',
    respawnTimer: 0,
    // Abilities & effects
    dashTimer: 0,
    dashCd: 0,
    dashDirX: 0,
    dashDirZ: 1,
    megaTimer: 0,
    shieldTimer: 0,
    turboTimer: 0,
    stunTimer: 0,
    hitFlash: 0,
    lastHitBy: null,
    lastHitTimer: 0,
    // Input state
    input: { ix: 0, iz: 0, jump: false, dash: false, jumpQueued: false, dashQueued: false },
    // Bot memory
    botTimer: Math.random() * 0.5,
    botAngleOffset: (Math.random() - 0.5) * 0.8,
  };
}

function sanitizeName(str) {
  return String(str || '')
    .replace(/[\r\n\t<>]/g, '')
    .trim()
    .slice(0, 16) || 'لاعب';
}

function getHumanPlayers() {
  return [...state.players.values()].filter((p) => !p.isBot);
}

function ensureHost() {
  if (state.hostId && state.players.has(state.hostId) && !state.players.get(state.hostId).isBot) {
    return;
  }
  const humans = getHumanPlayers();
  state.hostId = humans.length > 0 ? humans[0].id : null;
}

function addBot() {
  if (state.players.size >= 8) return null;
  const id = `bot_${nextBotId++}`;
  const usedColors = new Set([...state.players.values()].map((p) => p.color));
  const colorObj = PALETTE.find((c) => !usedColors.has(c.hex)) || PALETTE[Math.floor(Math.random() * PALETTE.length)];
  const name = BOT_NAMES[(nextBotId - 2) % BOT_NAMES.length];
  const hat = HATS[1 + Math.floor(Math.random() * (HATS.length - 1))];
  const bot = createPlayerObj({ id, name, color: colorObj.hex, hat, isBot: true });
  const spot = pickSpawnSpot(state.players.size, Math.max(4, state.players.size + 1));
  bot.x = spot.x;
  bot.z = spot.z;
  bot.yaw = spot.yaw;
  if (state.phase === 'playing' || state.phase === 'countdown') {
    bot.spectating = false;
    bot.alive = true;
  }
  state.players.set(id, bot);
  emitFx('join', { name: bot.name, color: bot.color });
  return bot;
}

function removeBot() {
  const bots = [...state.players.values()].filter((p) => p.isBot);
  if (bots.length === 0) return false;
  const last = bots[bots.length - 1];
  if (state.crown.holderId === last.id) dropCrown();
  state.players.delete(last.id);
  return true;
}

function dropCrown() {
  state.crown.holderId = null;
  state.crown.x = 0;
  state.crown.y = 1.6;
  state.crown.z = 0;
  state.crown.stealLock = 0.5;
  emitFx('crownDrop', {});
}

function resetPlayersForRound(fullMatchReset = false) {
  const all = [...state.players.values()];
  all.forEach((p, idx) => {
    const spot = pickSpawnSpot(idx, all.length);
    p.x = spot.x;
    p.y = 0.35;
    p.z = spot.z;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.yaw = spot.yaw;
    p.grounded = true;
    p.coyoteTimer = 0;
    p.alive = true;
    p.spectating = false;
    p.respawnTimer = 0;
    p.dashTimer = 0;
    p.dashCd = 0;
    p.megaTimer = 0;
    p.shieldTimer = 0;
    p.turboTimer = 0;
    p.stunTimer = 0;
    p.hitFlash = 0;
    p.lastHitBy = null;
    p.lastHitTimer = 0;
    p.crownTime = 0;
    p.input.jumpQueued = false;
    p.input.dashQueued = false;
    if (fullMatchReset) {
      p.score = 0;
      p.kos = 0;
      p.wins = 0;
    }
  });
}

function startNewMatch() {
  if (state.players.size === 0) return;
  // Auto-add bots if only 1 player starts so it's immediately fun!
  if (state.players.size === 1) {
    addBot();
    addBot();
    addBot();
  }
  state.round = 1;
  state.lastWinnerId = null;
  state.lastWinnerName = '';
  state.lastWinnerReason = '';
  startRound(true);
}

function startRound(fullMatchReset = false) {
  state.rings.outer = 'solid';
  state.rings.middle = 'solid';
  state.sweeper.angle = Math.random() * Math.PI * 2;
  state.sweeper.speed = state.mode === 'crown' ? 0.52 : 0.68;
  state.sweeper.length = ARENA.middleRadius - 0.1;
  state.pickups = [];
  state.pickupTimer = 4.2;
  state.roundTime = 0;
  state.crown.active = state.mode === 'crown';
  state.crown.holderId = null;
  state.crown.x = 0;
  state.crown.y = 1.6;
  state.crown.z = 0;
  state.crown.stealLock = 0;
  resetPlayersForRound(fullMatchReset);
  state.phase = 'countdown';
  state.countdownTimer = 3.0;
  emitFx('roundStart', { round: state.round, mode: state.mode });
}

function returnToLobby() {
  state.phase = 'lobby';
  state.rings.outer = 'solid';
  state.rings.middle = 'solid';
  state.pickups = [];
  state.crown.active = false;
  state.crown.holderId = null;
  resetPlayersForRound(false);
}

function spawnPickup() {
  if (state.pickups.length >= 2) return;
  const maxR = Math.max(3.0, getActiveRadius() - 2.3);
  let x = 0;
  let z = 0;
  for (let tries = 0; tries < 12; tries++) {
    const a = Math.random() * Math.PI * 2;
    const d = 1.8 + Math.random() * (maxR - 1.8);
    x = Math.cos(a) * d;
    z = Math.sin(a) * d;
    const hitBumper = ARENA.bumpers.some((b) => Math.hypot(x - b.x, z - b.z) < b.r + 1.1);
    const nearCrown = state.crown.active && !state.crown.holderId && Math.hypot(x, z) < 2.2;
    if (!hitBumper && !nearCrown) break;
  }
  const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
  state.pickups.push({
    id: nextPickupId++,
    type,
    x,
    z,
    age: 0,
  });
  emitFx('pickupSpawn', { kind: type, x, z });
}

function getPlayerRadius(p) {
  return ARENA.playerBaseRadius * (p.megaTimer > 0 ? 1.42 : 1.0);
}

function getPlayerMass(p) {
  return p.megaTimer > 0 ? 2.15 : 1.0;
}

// ─── AI Bot Brain ───────────────────────────────────────────────────────────
function updateBotAI(p, dt) {
  if (!p.alive || p.spectating) {
    p.input.ix = 0;
    p.input.iz = 0;
    return;
  }

  p.botTimer -= dt;
  if (p.botTimer <= 0) {
    p.botTimer = 0.25 + Math.random() * 0.35;
    p.botAngleOffset = (Math.random() - 0.5) * 0.7;
  }

  const safeR = getActiveRadius() - 1.35;
  const distFromCenter = Math.hypot(p.x, p.z);

  let targetX = 0;
  let targetZ = 0;
  let wantsDash = false;
  let wantsJump = false;

  // 1. Prioritize staying on safe ring!
  if (distFromCenter > safeR - 1.1 || (state.rings.outer === 'shaking' && distFromCenter > ARENA.middleRadius - 1.0) || (state.rings.middle === 'shaking' && distFromCenter > ARENA.innerRadius - 1.0)) {
    targetX = 0;
    targetZ = 0;
  } else {
    // 2. Look for crown in crown mode
    if (state.mode === 'crown' && state.crown.active && state.crown.holderId !== p.id) {
      if (!state.crown.holderId) {
        targetX = state.crown.x;
        targetZ = state.crown.z;
      } else {
        const holder = state.players.get(state.crown.holderId);
        if (holder && holder.alive) {
          targetX = holder.x;
          targetZ = holder.z;
          const d = Math.hypot(holder.x - p.x, holder.z - p.z);
          if (d < 4.5 && d > 1.0 && p.dashCd <= 0) wantsDash = true;
        }
      }
    } else if (state.mode === 'crown' && state.crown.holderId === p.id) {
      // Evade nearest enemy while staying inside safe radius
      let nearest = null;
      let minD = Infinity;
      for (const other of state.players.values()) {
        if (other.id === p.id || !other.alive) continue;
        const d = Math.hypot(other.x - p.x, other.z - p.z);
        if (d < minD) { minD = d; nearest = other; }
      }
      if (nearest && minD < 6.0) {
        const awayX = p.x - nearest.x;
        const awayZ = p.z - nearest.z;
        const len = Math.hypot(awayX, awayZ) || 1;
        targetX = p.x + (awayX / len) * 5;
        targetZ = p.z + (awayZ / len) * 5;
        const tr = Math.hypot(targetX, targetZ);
        if (tr > safeR - 1.6) {
          const a = Math.atan2(targetZ, targetX) + Math.PI * 0.45;
          targetX = Math.cos(a) * (safeR - 2.4);
          targetZ = Math.sin(a) * (safeR - 2.4);
        }
        if (minD < 2.8 && p.dashCd <= 0) wantsDash = true;
      } else {
        const wander = performance.now() * 0.0005 + Number(p.id.slice(4));
        targetX = Math.cos(wander) * Math.min(4.2, safeR - 2.5);
        targetZ = Math.sin(wander) * Math.min(4.2, safeR - 2.5);
      }
    } else {
      // Elimination: look for pickup or attack nearest alive opponent
      let pickedGoal = false;
      for (const pk of state.pickups) {
        const d = Math.hypot(pk.x - p.x, pk.z - p.z);
        if (d < 4.5 && Math.hypot(pk.x, pk.z) < safeR - 0.8) {
          targetX = pk.x;
          targetZ = pk.z;
          pickedGoal = true;
          break;
        }
      }

      if (!pickedGoal) {
        let nearest = null;
        let minD = Infinity;
        for (const other of state.players.values()) {
          if (other.id === p.id || !other.alive || other.spectating) continue;
          const d = Math.hypot(other.x - p.x, other.z - p.z);
          if (d < minD) { minD = d; nearest = other; }
        }
        if (nearest) {
          targetX = nearest.x;
          targetZ = nearest.z;
          const targetCenterDist = Math.hypot(nearest.x, nearest.z);
          if (minD < 4.6 && minD > 0.9 && p.dashCd <= 0 && targetCenterDist < safeR + 0.5) {
            wantsDash = Math.random() < 0.72;
          }
        }
      }
    }
  }

  // Slight steering around bumpers
  for (const b of ARENA.bumpers) {
    const dx = p.x - b.x;
    const dz = p.z - b.z;
    const d = Math.hypot(dx, dz);
    if (d < b.r + 1.45) {
      targetX += (dx / (d || 1)) * 3.0;
      targetZ += (dz / (d || 1)) * 3.0;
    }
  }

  // Jump over approaching sweeper beam
  if (state.sweeperEnabled && p.grounded && distFromCenter > 0.8 && distFromCenter < state.sweeper.length + 0.6) {
    const playerAngle = Math.atan2(p.z, p.x);
    let diff = playerAngle - state.sweeper.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    // Check both ends of sweeper bar
    const diffOpp = Math.atan2(Math.sin(diff + Math.PI), Math.cos(diff + Math.PI));
    if ((diff > 0 && diff < 0.42) || (diffOpp > 0 && diffOpp < 0.42)) {
      if (Math.random() < 0.82) wantsJump = true;
    }
  }

  let dx = targetX - p.x;
  let dz = targetZ - p.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 0.25) {
    const ang = Math.atan2(dz, dx) + p.botAngleOffset * 0.25;
    p.input.ix = Math.cos(ang);
    p.input.iz = Math.sin(ang);
  } else {
    p.input.ix = 0;
    p.input.iz = 0;
  }

  if (wantsJump) p.input.jumpQueued = true;
  if (wantsDash) p.input.dashQueued = true;
}

// ─── Physics Simulation Step ────────────────────────────────────────────────
function stepPhysics(dt) {
  // Update sweeper bar
  if (state.sweeperEnabled && (state.phase === 'playing' || state.phase === 'lobby')) {
    if (state.phase === 'playing' && state.mode === 'elimination') {
      state.sweeper.speed = Math.min(1.85, 0.68 + state.roundTime * 0.022);
    } else if (state.phase === 'playing') {
      state.sweeper.speed = 0.62;
    } else {
      state.sweeper.speed = 0.45;
    }
    state.sweeper.angle += state.sweeper.speed * dt;
    if (state.sweeper.angle > Math.PI * 2) state.sweeper.angle -= Math.PI * 2;
    state.sweeper.length = Math.min(state.sweeper.length, getActiveRadius() - 0.35);
    if (state.rings.outer === 'solid') {
      state.sweeper.length = ARENA.middleRadius - 0.2;
    }
  }

  // Handle countdown phase
  if (state.phase === 'countdown') {
    state.countdownTimer -= dt;
    if (state.countdownTimer <= 0) {
      state.phase = 'playing';
      emitFx('go', {});
    }
    return;
  }

  // Handle round end delay
  if (state.phase === 'roundEnd') {
    state.roundEndTimer -= dt;
    if (state.roundEndTimer <= 0) {
      state.round += 1;
      startRound(false);
    }
    return;
  }

  // In lobby or matchEnd, keep light idle showcase physics (no KOs or timers)
  const isPlaying = state.phase === 'playing';

  if (isPlaying) {
    state.roundTime += dt;

    // Elimination crumbling rings!
    if (state.mode === 'elimination') {
      if (state.roundTime >= 22 && state.rings.outer !== 'fallen') {
        state.rings.outer = 'fallen';
        emitFx('ringFall', { ring: 'outer' });
      } else if (state.roundTime >= 17 && state.rings.outer === 'solid') {
        state.rings.outer = 'shaking';
        emitFx('ringWarn', { ring: 'outer' });
      }
      if (state.roundTime >= 40 && state.rings.middle !== 'fallen') {
        state.rings.middle = 'fallen';
        emitFx('ringFall', { ring: 'middle' });
      } else if (state.roundTime >= 35 && state.rings.middle === 'solid') {
        state.rings.middle = 'shaking';
        emitFx('ringWarn', { ring: 'middle' });
      }
    }

    // Power-up spawning
    state.pickupTimer -= dt;
    if (state.pickupTimer <= 0) {
      spawnPickup();
      state.pickupTimer = 8.5 + Math.random() * 2.5;
    }

    // Crown steal lock
    if (state.crown.stealLock > 0) state.crown.stealLock -= dt;
  }

  // Update pickup age
  for (const pk of state.pickups) {
    pk.age += dt;
  }

  const activeRadius = getActiveRadius();

  // Player loop
  for (const p of state.players.values()) {
    if (p.spectating) continue;

    if (!p.alive) {
      if (isPlaying && state.mode === 'crown') {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          const spot = pickSpawnSpot(Math.floor(Math.random() * 6), 6);
          p.x = spot.x;
          p.y = 4.5;
          p.z = spot.z;
          p.vx = 0;
          p.vy = -1;
          p.vz = 0;
          p.alive = true;
          p.grounded = false;
          p.shieldTimer = 1.5;
          emitFx('respawn', { id: p.id, x: p.x, z: p.z });
        }
      }
      continue;
    }

    // Timers
    if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);
    if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - dt);
    if (p.megaTimer > 0) p.megaTimer = Math.max(0, p.megaTimer - dt);
    if (p.shieldTimer > 0) p.shieldTimer = Math.max(0, p.shieldTimer - dt);
    if (p.turboTimer > 0) p.turboTimer = Math.max(0, p.turboTimer - dt);
    if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - dt);
    if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt);
    if (p.lastHitTimer > 0) {
      p.lastHitTimer -= dt;
      if (p.lastHitTimer <= 0) p.lastHitBy = null;
    }

    // Run bot AI if applicable
    if (p.isBot && isPlaying) {
      updateBotAI(p, dt);
    } else if (p.isBot && !isPlaying) {
      // Cute gentle idle circle in lobby
      const a = state.sweeper.angle * 0.6 + Number(p.id.slice(4)) * 1.3;
      p.input.ix = Math.cos(a) * 0.25;
      p.input.iz = Math.sin(a) * 0.25;
    }

    // Normalize input vector
    let ix = Number(p.input.ix) || 0;
    let iz = Number(p.input.iz) || 0;
    const ilen = Math.hypot(ix, iz);
    if (ilen > 1) {
      ix /= ilen;
      iz /= ilen;
    }

    // Update facing yaw
    if (ilen > 0.08 && p.dashTimer <= 0) {
      const targetYaw = Math.atan2(ix, iz);
      let diff = targetYaw - p.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      p.yaw += diff * Math.min(1, dt * 14);
    }

    // Movement acceleration
    const moveBoost = p.turboTimer > 0 ? 1.24 : 1.0;
    const accel = p.grounded ? (p.stunTimer > 0 ? 18 : 54) : 22;
    if (p.dashTimer <= 0) {
      p.vx += ix * accel * moveBoost * dt;
      p.vz += iz * accel * moveBoost * dt;

      // Ground damping / air drag
      const damp = p.grounded ? Math.exp(-6.2 * dt) : Math.exp(-1.15 * dt);
      p.vx *= damp;
      p.vz *= damp;

      // Soft speed cap only when not knocked faster than move speed
      const maxSpd = ARENA.moveSpeed * moveBoost;
      const curSpd = Math.hypot(p.vx, p.vz);
      if (curSpd > maxSpd && p.stunTimer <= 0 && p.grounded) {
        // smoothly pull back toward maxSpd
        const blend = curSpd + (maxSpd - curSpd) * Math.min(1, dt * 7);
        p.vx = (p.vx / curSpd) * blend;
        p.vz = (p.vz / curSpd) * blend;
      }
    }

    // Dash action
    if (p.input.dashQueued) {
      p.input.dashQueued = false;
      if (p.dashCd <= 0 && isPlaying) {
        let dx = ix;
        let dz = iz;
        if (Math.hypot(dx, dz) < 0.15) {
          dx = Math.sin(p.yaw);
          dz = Math.cos(p.yaw);
        } else {
          const dlen = Math.hypot(dx, dz);
          dx /= dlen;
          dz /= dlen;
        }
        p.dashDirX = dx;
        p.dashDirZ = dz;
        p.yaw = Math.atan2(dx, dz);
        const dashSpd = ARENA.dashSpeed * (p.turboTimer > 0 ? 1.2 : 1.0);
        p.vx = dx * dashSpd;
        p.vz = dz * dashSpd;
        p.dashTimer = ARENA.dashDuration;
        p.dashCd = p.turboTimer > 0 ? ARENA.turboDashCooldown : ARENA.dashCooldown;
        emitFx('dash', { id: p.id, x: p.x, y: p.y + 0.5, z: p.z, color: p.color });
      }
    }

    // Jump & Coyote Time
    if (p.grounded) {
      p.coyoteTimer = 0.12;
    } else {
      p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
    }

    if (p.input.jumpQueued) {
      p.input.jumpQueued = false;
      if (p.coyoteTimer > 0) {
        p.vy = ARENA.jumpVel;
        p.grounded = false;
        p.coyoteTimer = 0;
        emitFx('jump', { id: p.id, x: p.x, y: 0.05, z: p.z });
      }
    }

    // Gravity
    p.vy += ARENA.gravity * dt;

    // Integrate position
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;

    // Floor collision with concentric arena
    const pr = getPlayerRadius(p);
    const distFromCenter = Math.hypot(p.x, p.z);
    const onArena = distFromCenter <= activeRadius + pr * 0.42;

    if (!isPlaying && distFromCenter > activeRadius - pr - 0.3) {
      // Keep lobby players nicely inside the arena
      const clampedR = activeRadius - pr - 0.3;
      p.x = (p.x / distFromCenter) * clampedR;
      p.z = (p.z / distFromCenter) * clampedR;
      const nx = -p.x / clampedR;
      const nz = -p.z / clampedR;
      const vn = p.vx * nx + p.vz * nz;
      if (vn < 0) {
        p.vx -= vn * nx * 1.4;
        p.vz -= vn * nz * 1.4;
      }
    }

    if (onArena && p.y <= 0 && p.y >= -1.25 && p.vy <= 0) {
      p.y = 0;
      p.vy = 0;
      p.grounded = true;
    } else if (p.y > 0.01 || !onArena) {
      p.grounded = false;
    }

    // Bumper pillar collisions
    for (const b of ARENA.bumpers) {
      const dx = p.x - b.x;
      const dz = p.z - b.z;
      const d = Math.hypot(dx, dz);
      const minD = b.r + pr;
      if (d < minD && p.y < 2.2) {
        const nx = dx / (d || 1);
        const nz = dz / (d || 1);
        p.x = b.x + nx * minD;
        p.z = b.z + nz * minD;
        const speed = Math.max(12.5, Math.hypot(p.vx, p.vz) * 1.38);
        p.vx = nx * speed;
        p.vz = nz * speed;
        p.vy = Math.max(p.vy, 3.2);
        p.grounded = false;
        p.dashTimer = 0;
        p.stunTimer = 0.22;
        p.hitFlash = 0.2;
        emitFx('bumper', { x: b.x + nx * b.r, y: 0.9, z: b.z + nz * b.r, bx: b.x, bz: b.z });
      }
    }

    // Rotating sweeper beam collision (jumpable!)
    if (state.sweeperEnabled && isPlaying && p.y < ARENA.sweeperHeight + 0.36 && p.y > -0.7) {
      const cosA = Math.cos(state.sweeper.angle);
      const sinA = Math.sin(state.sweeper.angle);
      // Project player onto sweeper axis
      const proj = p.x * cosA + p.z * sinA;
      if (Math.abs(proj) <= state.sweeper.length) {
        const perp = -p.x * sinA + p.z * cosA;
        const hitDist = ARENA.sweeperHalfThickness + pr * 0.8;
        if (Math.abs(perp) < hitDist) {
          // Tangential velocity sign of rotating beam
          const sideSign = proj >= 0 ? 1 : -1;
          const pushX = -sinA * sideSign;
          const pushZ = cosA * sideSign;
          const knock = p.shieldTimer > 0 ? 6.5 : 13.5;
          p.vx = pushX * knock + (p.x / (distFromCenter || 1)) * 4.5;
          p.vz = pushZ * knock + (p.z / (distFromCenter || 1)) * 4.5;
          p.vy = Math.max(p.vy, 4.6);
          p.grounded = false;
          p.dashTimer = 0;
          p.stunTimer = 0.28;
          p.hitFlash = 0.25;
          // Push out of bar
          const sep = hitDist - Math.abs(perp) + 0.2;
          p.x += (-sinA) * Math.sign(perp || sideSign) * sep;
          p.z += cosA * Math.sign(perp || sideSign) * sep;
          emitFx('hit', { x: p.x, y: p.y + 0.7, z: p.z, power: 0.9 });
        }
      }
    }

    // Pickup collection
    if (isPlaying) {
      for (let i = state.pickups.length - 1; i >= 0; i--) {
        const pk = state.pickups[i];
        if (Math.hypot(p.x - pk.x, p.z - pk.z) < pr + 0.85 && p.y < 1.8) {
          if (pk.type === 'mega') p.megaTimer = 7.0;
          if (pk.type === 'shield') p.shieldTimer = 7.0;
          if (pk.type === 'turbo') p.turboTimer = 6.0;
          emitFx('pickup', { id: p.id, kind: pk.type, x: pk.x, z: pk.z });
          state.pickups.splice(i, 1);
        }
      }

      // Crown pickup
      if (state.mode === 'crown' && state.crown.active && !state.crown.holderId && state.crown.stealLock <= 0) {
        if (Math.hypot(p.x - state.crown.x, p.z - state.crown.z) < pr + 0.9 && p.y < 2.2) {
          state.crown.holderId = p.id;
          state.crown.stealLock = 0.85;
          emitFx('crownGrab', { id: p.id, name: p.name, x: p.x, z: p.z });
        }
      }

      // Ring-out KO check
      if (p.y < ARENA.killY) {
        p.alive = false;
        p.respawnTimer = 2.1;
        emitFx('ko', { id: p.id, name: p.name, x: p.x, z: p.z, by: p.lastHitBy });
        if (p.lastHitBy && p.lastHitBy !== p.id) {
          const attacker = state.players.get(p.lastHitBy);
          if (attacker) {
            attacker.kos += 1;
            attacker.score += 1;
          }
        }
        if (state.crown.holderId === p.id) {
          dropCrown();
        }
      }
    }
  }

  // Player-to-player collisions!
  const list = [...state.players.values()].filter((p) => p.alive && !p.spectating);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (Math.abs(a.y - b.y) > 1.45) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      const ra = getPlayerRadius(a);
      const rb = getPlayerRadius(b);
      const minD = ra + rb;
      if (d < minD) {
        const nx = d > 0.0001 ? dx / d : 1;
        const nz = d > 0.0001 ? dz / d : 0;
        const overlap = minD - d;

        const ma = getPlayerMass(a);
        const mb = getPlayerMass(b);
        const invSum = 1 / (ma + mb);
        a.x -= nx * overlap * (mb * invSum);
        a.z -= nz * overlap * (mb * invSum);
        b.x += nx * overlap * (ma * invSum);
        b.z += nz * overlap * (ma * invSum);

        // Compute dash & power-up knockback
        const aAttack = (a.dashTimer > 0 ? 1.0 : 0) + (a.megaTimer > 0 ? 0.55 : 0);
        const bAttack = (b.dashTimer > 0 ? 1.0 : 0) + (b.megaTimer > 0 ? 0.55 : 0);

        const relVx = b.vx - a.vx;
        const relVz = b.vz - a.vz;
        const sepVel = relVx * nx + relVz * nz;

        let pushOnB = Math.max(7.2, -sepVel * 1.15) * (1 + aAttack * 0.92);
        let pushOnA = Math.max(7.2, -sepVel * 1.15) * (1 + bAttack * 0.92);

        if (b.shieldTimer > 0) {
          pushOnB *= 0.4;
          pushOnA *= 1.45;
        }
        if (a.shieldTimer > 0) {
          pushOnA *= 0.4;
          pushOnB *= 1.45;
        }

        // Apply mass ratio so Mega resists knockback
        pushOnB *= 1 / Math.sqrt(mb);
        pushOnA *= 1 / Math.sqrt(ma);

        if (isPlaying) {
          b.vx = nx * pushOnB + a.vx * 0.28;
          b.vz = nz * pushOnB + a.vz * 0.28;
          a.vx = -nx * pushOnA + b.vx * 0.28;
          a.vz = -nz * pushOnA + b.vz * 0.28;

          if (aAttack > 0 || bAttack > 0) {
            const big = Math.max(aAttack, bAttack) > 0.5;
            if (aAttack >= bAttack) {
              b.vy = Math.max(b.vy, big ? 4.4 : 2.6);
              b.stunTimer = 0.26;
              b.hitFlash = 0.25;
              b.lastHitBy = a.id;
              b.lastHitTimer = 4.5;
            }
            if (bAttack >= aAttack) {
              a.vy = Math.max(a.vy, big ? 4.4 : 2.6);
              a.stunTimer = 0.26;
              a.hitFlash = 0.25;
              a.lastHitBy = b.id;
              a.lastHitTimer = 4.5;
            }
            a.dashTimer = 0;
            b.dashTimer = 0;
          } else {
            b.lastHitBy = a.id;
            b.lastHitTimer = 3.5;
            a.lastHitBy = b.id;
            a.lastHitTimer = 3.5;
          }

          // Crown steal check
          if (state.mode === 'crown' && state.crown.stealLock <= 0) {
            if (state.crown.holderId === a.id) {
              state.crown.holderId = b.id;
              state.crown.stealLock = 1.15;
              emitFx('crownGrab', { id: b.id, name: b.name, x: b.x, z: b.z });
            } else if (state.crown.holderId === b.id) {
              state.crown.holderId = a.id;
              state.crown.stealLock = 1.15;
              emitFx('crownGrab', { id: a.id, name: a.name, x: a.x, z: a.z });
            }
          }

          const midX = (a.x + b.x) * 0.5;
          const midY = (a.y + b.y) * 0.5 + 0.75;
          const midZ = (a.z + b.z) * 0.5;
          const power = Math.min(1.8, Math.max(pushOnA, pushOnB) / 12);
          emitFx('hit', { x: midX, y: midY, z: midZ, power });
        } else {
          // Gentle lobby bump
          a.vx -= nx * 3.5;
          a.vz -= nz * 3.5;
          b.vx += nx * 3.5;
          b.vz += nz * 3.5;
        }
      }
    }
  }

  // Crown follow & win check
  if (isPlaying && state.mode === 'crown' && state.crown.active && state.crown.holderId) {
    const holder = state.players.get(state.crown.holderId);
    if (holder && holder.alive) {
      state.crown.x = holder.x;
      state.crown.y = holder.y + (holder.megaTimer > 0 ? 2.6 : 2.15);
      state.crown.z = holder.z;
      holder.crownTime += dt;
      if (holder.crownTime >= ARENA.crownGoal) {
        finishRound(holder, 'crown');
      }
    } else {
      dropCrown();
    }
  }

  // Elimination win check
  if (isPlaying && state.mode === 'elimination') {
    const participants = [...state.players.values()].filter((p) => !p.spectating);
    const alive = participants.filter((p) => p.alive);
    if (participants.length >= 2 && alive.length <= 1) {
      finishRound(alive[0] || null, 'last');
    } else if (participants.length === 1 && alive.length === 0) {
      finishRound(null, 'draw');
    }
  }
}

function finishRound(winner, reason) {
  if (winner) {
    winner.wins += 1;
    winner.score += state.mode === 'crown' ? 5 : 3;
    state.lastWinnerId = winner.id;
    state.lastWinnerName = winner.name;
    state.lastWinnerReason = reason;
  } else {
    state.lastWinnerId = null;
    state.lastWinnerName = 'تعادل!';
    state.lastWinnerReason = 'draw';
  }

  // Check if match winner reached target score (or crown mode instant win)
  const topPlayer = [...state.players.values()].sort((a, b) => b.score - a.score)[0];
  if (state.mode === 'crown' || (topPlayer && topPlayer.score >= ARENA.targetScore)) {
    state.phase = 'matchEnd';
    state.lastWinnerId = topPlayer ? topPlayer.id : state.lastWinnerId;
    state.lastWinnerName = topPlayer ? topPlayer.name : state.lastWinnerName;
    emitFx('matchEnd', { winnerName: state.lastWinnerName, winnerId: state.lastWinnerId });
  } else {
    state.phase = 'roundEnd';
    state.roundEndTimer = 3.2;
    emitFx('roundEnd', { winnerName: state.lastWinnerName, winnerId: state.lastWinnerId, reason });
  }
}

// ─── Snapshot Serialization ─────────────────────────────────────────────────
function serializeState() {
  const players = [];
  for (const p of state.players.values()) {
    players.push({
      id: p.id,
      name: p.name,
      color: p.color,
      hat: p.hat,
      isBot: p.isBot,
      score: p.score,
      kos: p.kos,
      wins: p.wins,
      crownTime: Number(p.crownTime.toFixed(1)),
      x: Number(p.x.toFixed(2)),
      y: Number(p.y.toFixed(2)),
      z: Number(p.z.toFixed(2)),
      vx: Number(p.vx.toFixed(2)),
      vz: Number(p.vz.toFixed(2)),
      yaw: Number(p.yaw.toFixed(2)),
      alive: p.alive,
      spectating: p.spectating,
      grounded: p.grounded,
      dashing: p.dashTimer > 0,
      dashCdRatio: Number(Math.min(1, p.dashCd / (p.turboTimer > 0 ? ARENA.turboDashCooldown : ARENA.dashCooldown)).toFixed(2)),
      mega: p.megaTimer > 0,
      shield: p.shieldTimer > 0,
      turbo: p.turboTimer > 0,
      hitFlash: p.hitFlash > 0,
    });
  }

  const events = state.events;
  state.events = [];

  return {
    phase: state.phase,
    mode: state.mode,
    sweeperEnabled: state.sweeperEnabled,
    hostId: state.hostId,
    round: state.round,
    countdown: Math.max(0, Number(state.countdownTimer.toFixed(1))),
    roundTime: Number(state.roundTime.toFixed(1)),
    lastWinnerId: state.lastWinnerId,
    lastWinnerName: state.lastWinnerName,
    lastWinnerReason: state.lastWinnerReason,
    rings: state.rings,
    sweeper: {
      enabled: state.sweeperEnabled,
      angle: Number(state.sweeper.angle.toFixed(3)),
      length: Number(state.sweeper.length.toFixed(2)),
    },
    crown: {
      active: state.crown.active,
      holderId: state.crown.holderId,
      x: Number(state.crown.x.toFixed(2)),
      y: Number(state.crown.y.toFixed(2)),
      z: Number(state.crown.z.toFixed(2)),
    },
    pickups: state.pickups.map((pk) => ({
      id: pk.id,
      type: pk.type,
      x: Number(pk.x.toFixed(2)),
      z: Number(pk.z.toFixed(2)),
      age: Number(pk.age.toFixed(2)),
    })),
    players,
    events,
  };
}

// ─── Socket.IO Handlers ─────────────────────────────────────────────────────
io.on('connection', (socket) => {
  socket.emit('welcome', { id: socket.id, arena: ARENA, palette: PALETTE, hats: HATS });

  socket.on('join', (payload = {}) => {
    let player = state.players.get(socket.id);
    if (!player) {
      player = createPlayerObj({
        id: socket.id,
        name: payload.name,
        color: payload.color,
        hat: payload.hat,
        isBot: false,
      });
      const spot = pickSpawnSpot(state.players.size, Math.max(4, state.players.size + 1));
      player.x = spot.x;
      player.z = spot.z;
      player.yaw = spot.yaw;
      if (state.phase === 'countdown') {
        player.spectating = false;
        player.alive = true;
      }
      state.players.set(socket.id, player);
      ensureHost();
      emitFx('join', { name: player.name, color: player.color });
    } else {
      player.name = sanitizeName(payload.name || player.name);
      if (PALETTE.some((c) => c.hex === payload.color)) player.color = payload.color;
      if (HATS.includes(payload.hat)) player.hat = payload.hat;
    }
    socket.emit('joined', { id: socket.id, hostId: state.hostId });
  });

  socket.on('updateProfile', (payload = {}) => {
    const p = state.players.get(socket.id);
    if (!p) return;
    if (payload.name !== undefined) p.name = sanitizeName(payload.name);
    if (PALETTE.some((c) => c.hex === payload.color)) p.color = payload.color;
    if (HATS.includes(payload.hat)) p.hat = payload.hat;
  });

  socket.on('input', (payload = {}) => {
    const p = state.players.get(socket.id);
    if (!p || p.isBot) return;
    p.input.ix = Math.max(-1, Math.min(1, Number(payload.ix) || 0));
    p.input.iz = Math.max(-1, Math.min(1, Number(payload.iz) || 0));
    if (payload.jump) p.input.jumpQueued = true;
    if (payload.dash) p.input.dashQueued = true;
  });

  // Host actions (allow any human if somehow host is null)
  const isHost = () => !state.hostId || state.hostId === socket.id;

  socket.on('setMode', (mode) => {
    if (!isHost()) return;
    if (mode === 'elimination' || mode === 'crown') {
      state.mode = mode;
    }
  });

  socket.on('setSweeper', (enabled) => {
    if (!isHost()) return;
    state.sweeperEnabled = Boolean(enabled);
  });

  socket.on('addBot', () => {
    if (!isHost()) return;
    addBot();
  });

  socket.on('removeBot', () => {
    if (!isHost()) return;
    removeBot();
  });

  socket.on('startGame', () => {
    if (!isHost()) return;
    startNewMatch();
  });

  socket.on('returnLobby', () => {
    if (!isHost()) return;
    returnToLobby();
  });

  socket.on('quickEmote', (emoji) => {
    const p = state.players.get(socket.id);
    if (!p) return;
    const allowed = ['😂', '🔥', '😎', '😱', '👏', '💀'];
    if (allowed.includes(emoji)) {
      emitFx('emote', { id: p.id, emoji });
    }
  });

  socket.on('disconnect', () => {
    const p = state.players.get(socket.id);
    if (p) {
      if (state.crown.holderId === p.id) dropCrown();
      state.players.delete(socket.id);
      emitFx('leave', { name: p.name });
      ensureHost();
      // If all humans left, reset to lobby cleanly
      if (getHumanPlayers().length === 0) {
        returnToLobby();
      }
    }
  });
});

// ─── Fixed Timestep Loops ───────────────────────────────────────────────────
const TICK_MS = 1000 / 60;
const SEND_MS = 1000 / 30;
let lastTick = performance.now();

setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastTick) / 1000);
  lastTick = now;
  stepPhysics(dt);
}, TICK_MS);

setInterval(() => {
  if (io.engine.clientsCount > 0) {
    io.emit('state', serializeState());
  }
}, SEND_MS);

// ─── Start Server ───────────────────────────────────────────────────────────
server.listen(PORT, '0.0.0.0', async () => {
  const info = await buildNetworkInfo();
  console.log('\n======================================================');
  console.log('   ساحة الدفع 3D  |  Knockout Arena 3D (Hotspot LAN)  ');
  console.log('======================================================');
  console.log(`  الرابط الرئيسي للأصدقاء:  ${info.primaryUrl}`);
  if (info.urls.length > 1) {
    console.log('  عناوين الشبكة المتاحة:');
    info.urls.forEach((u) => console.log(`    - ${u.url}  (${u.name})`));
  }
  console.log('  للاستخدام المحلي على هذا الجهاز: http://localhost:' + PORT);
  console.log('======================================================\n');
  try {
    const asciiQr = await QRCode.toString(info.primaryUrl, { type: 'terminal', small: true });
    console.log(asciiQr);
  } catch (_) {}
});

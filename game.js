(() => {
  'use strict';

  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  // UI elements
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlaySubtitle = document.getElementById('overlay-subtitle');
  const btnStart = document.getElementById('btn-start');
  const btnReset = document.getElementById('btn-reset');
  const btnNext = document.getElementById('btn-next');
  const btnAudio = document.getElementById('btn-audio');
  const tempSlider = document.getElementById('temp-slider');
  const tempValue = document.getElementById('temp-value');
  const shardCountEl = document.getElementById('shard-count');
  const scoreValueEl = document.getElementById('score-value');
  const timerValueEl = document.getElementById('timer-value');
  const levelBadgeEl = document.getElementById('level-badge');
  const hintTextEl = document.getElementById('hint-text');
  const levelDotsEl = document.getElementById('level-dots');
  const toastEl = document.getElementById('toast');
  const meterFill = document.getElementById('meter-fill');
  const meterBulb = document.getElementById('meter-bulb');
  const meterStatus = document.getElementById('meter-status');
  const circuitArm = document.getElementById('circuit-arm');
  const circuitBulb = document.getElementById('circuit-bulb');
  const circuitState = document.getElementById('circuit-state');
  const wireLeft = document.getElementById('wire-left');
  const wireRight = document.getElementById('wire-right');
  const btnRelease = document.getElementById('btn-release');
  const btnPause = document.getElementById('btn-pause');
  const stripTelemetry = document.getElementById('strip-telemetry');
  const presetBtns = document.querySelectorAll('.preset-btn');
  const btnHeat = document.getElementById('btn-heat');
  const btnCool = document.getElementById('btn-cool');
  const tempRateEl = document.getElementById('temp-rate');
  const chkDrift = document.getElementById('chk-drift');
  const rateBtns = document.querySelectorAll('.rate-btn');
  const metalPairSelect = document.getElementById('metal-pair');
  let paused = false;
  let heatingHeld = false;
  let coolingHeld = false;
  let thermalPower = 65;
  let naturalDrift = true;
  let lastAmbientTemp = 0;
  let tempRate = 0;

  // Real linear thermal expansion coefficients (alpha in 10^-6 / °C)
  const METALS = {
    brass: { name: 'Brass', alpha: 19.0, color: '#e0a938' },
    steel: { name: 'Steel', alpha: 12.0, color: '#7391b5' },
    copper: { name: 'Copper', alpha: 16.5, color: '#d97a4b' },
    aluminum: { name: 'Alum', alpha: 23.1, color: '#c2cdd8' },
    invar: { name: 'Invar', alpha: 1.2, color: '#8b9bb4' },
  };
  let activePair = ['brass', 'steel'];
  let selectedStripIdx = 0;
  let mirrorRotate = false;
  let circuitConnected = false;
  let latchActive = false;
  let latchProgress = 0; // 0 = locked, 1 = open
  let resinDrops = [];
  let resinTimer = 0;
  let score = 0;
  let accuracyTicks = 0;
  let totalTicks = 0;
  let resinHits = 0;

  // Audio synthesizer (Web Audio API)
  let audioCtx = null;
  let audioEnabled = true;
  function ensureAudio() {
    if (!audioEnabled) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, duration = 0.12, type = 'sine', gainVal = 0.08, endFreq = null) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playClink(speed) {
    const intensity = Math.min(1, speed / 350);
    if (intensity < 0.08) return;
    playTone(260 + intensity * 240, 0.07, 'triangle', 0.03 + intensity * 0.05, 160);
  }

  function playShard() {
    playTone(587.33, 0.12, 'sine', 0.09, 880);
    setTimeout(() => playTone(880, 0.18, 'triangle', 0.07, 1174.66), 60);
  }

  function playWin() {
    [440, 554.37, 659.25, 880].forEach((f, i) => {
      setTimeout(() => playTone(f, 0.3, 'triangle', 0.09), i * 85);
    });
  }

  function playFail() {
    playTone(220, 0.25, 'sawtooth', 0.05, 110);
  }

  // Toast helper
  let toastTimer = null;
  function showToast(msg, ms = 1800) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  // Level definitions
  // Each bimetallic strip has:
  //   x, y (anchor point), length, thickness, baseAngle (radians),
  //   brassOnTop (bool: determines bend direction when heated),
  //   maxBend (radians at temp = +100 / -100),
  //   segments (discretized curve segments for physics collision)
  const LEVELS = [
    {
      name: 'The Thermal Bridge',
      hint: 'Heat the ambient slider right (or click the burner) to bend the brass-topped strip down and guide the orb.',
      spawn: { x: 130, y: 150, r: 17 },
      goal: { x: 930, y: 450, w: 96, h: 64 },
      ambientStart: 0,
      platforms: [
        { x: 60, y: 260, w: 220, h: 20, angle: 0.09 },
        { x: 780, y: 488, w: 240, h: 20, angle: 0 },
      ],
      strips: [
        {
          x: 270,
          y: 280,
          length: 280,
          thickness: 16,
          baseAngle: -0.22,
          brassOnTop: true,
          maxBend: 0.95,
          segments: 12,
          sensitivity: 1.0,
        },
        {
          x: 560,
          y: 420,
          length: 230,
          thickness: 16,
          baseAngle: 0.05,
          brassOnTop: false,
          maxBend: 0.75,
          segments: 10,
          sensitivity: 0.9,
        },
      ],
      burners: [
        { x: 400, y: 380, radius: 170, power: 75, active: false, mode: 'heat' },
      ],
      shards: [
        { x: 410, y: 295, r: 10 },
        { x: 620, y: 365, r: 10 },
        { x: 850, y: 430, r: 10 },
      ],
    },
    {
      name: 'Dual Cantilever',
      hint: 'Opposite metal orientations bend in opposite directions! Balance heat & cool to bridge the central gap.',
      spawn: { x: 120, y: 110, r: 17 },
      goal: { x: 950, y: 260, w: 96, h: 64 },
      ambientStart: -15,
      platforms: [
        { x: 60, y: 210, w: 190, h: 20, angle: 0.14 },
        { x: 485, y: 460, w: 130, h: 18, angle: 0 },
        { x: 880, y: 300, w: 170, h: 20, angle: 0 },
      ],
      strips: [
        {
          x: 245,
          y: 238,
          length: 250,
          thickness: 16,
          baseAngle: 0.25,
          brassOnTop: true,
          maxBend: 1.05,
          segments: 12,
          sensitivity: 1.0,
        },
        {
          x: 610,
          y: 460,
          length: 290,
          thickness: 16,
          baseAngle: -0.58,
          brassOnTop: false,
          maxBend: 1.05,
          segments: 12,
          sensitivity: 1.0,
        },
      ],
      burners: [
        { x: 360, y: 370, radius: 180, power: 80, active: false, mode: 'heat' },
        { x: 750, y: 360, radius: 190, power: -80, active: false, mode: 'cool' },
      ],
      shards: [
        { x: 360, y: 270, r: 10 },
        { x: 550, y: 410, r: 10 },
        { x: 770, y: 280, r: 10 },
      ],
    },
    {
      name: 'The Crucible Lift',
      hint: 'Release the orb with Space, then toggle heat/cool at the right moment to launch it into the elevated Crucible.',
      spawn: { x: 135, y: 120, r: 17 },
      goal: { x: 930, y: 200, w: 96, h: 64 },
      ambientStart: 0,
      platforms: [
        { x: 70, y: 220, w: 190, h: 20, angle: 0.2 },
        { x: 850, y: 240, w: 190, h: 20, angle: 0 },
      ],
      strips: [
        {
          x: 240,
          y: 262,
          length: 240,
          thickness: 16,
          baseAngle: 0.35,
          brassOnTop: true,
          maxBend: 1.05,
          segments: 12,
          sensitivity: 1.1,
        },
        {
          x: 470,
          y: 485,
          length: 300,
          thickness: 16,
          baseAngle: -0.25,
          brassOnTop: false,
          maxBend: 1.25,
          segments: 14,
          sensitivity: 1.2,
        },
      ],
      burners: [
        { x: 610, y: 530, radius: 220, power: 100, active: false, mode: 'heat' },
        { x: 330, y: 390, radius: 175, power: -75, active: false, mode: 'cool' },
      ],
      shards: [
        { x: 360, y: 310, r: 10 },
        { x: 610, y: 340, r: 10 },
        { x: 780, y: 195, r: 10 },
      ],
    },
    {
      name: 'Thermal Gate',
      targetTemp: 65,
      hint: 'Target: Heat to ≥ +85°C (slider +65) to close the circuit latch and bridge the high Crucible.',
      spawn: { x: 115, y: 105, r: 17 },
      goal: { x: 940, y: 350, w: 96, h: 64 },
      ambientStart: -20,
      platforms: [
        { x: 55, y: 205, w: 175, h: 20, angle: 0.16 },
        { x: 430, y: 420, w: 120, h: 18, angle: 0.04 },
        { x: 860, y: 390, w: 180, h: 20, angle: 0 },
      ],
      strips: [
        {
          x: 225,
          y: 235,
          length: 230,
          thickness: 16,
          baseAngle: 0.12,
          brassOnTop: true,
          maxBend: 1.15,
          segments: 12,
          sensitivity: 1.05,
        },
        {
          x: 540,
          y: 425,
          length: 300,
          thickness: 15,
          baseAngle: -0.35,
          brassOnTop: false,
          maxBend: 1.25,
          segments: 14,
          sensitivity: 1.15,
        },
      ],
      burners: [
        { x: 330, y: 345, radius: 170, power: 85, active: false, mode: 'heat' },
        { x: 690, y: 350, radius: 190, power: 90, active: false, mode: 'heat' },
      ],
      shards: [
        { x: 335, y: 270, r: 10 },
        { x: 490, y: 375, r: 10 },
        { x: 760, y: 295, r: 10 },
      ],
    },
    {
      name: 'Cryo Gauntlet',
      targetTemp: -45,
      hint: 'Target: Cool to ≤ -25°C (slider -45) to reverse-bend the relay and thread the Cryo Gauntlet.',
      spawn: { x: 115, y: 95, r: 17 },
      goal: { x: 955, y: 220, w: 96, h: 64 },
      ambientStart: 35,
      platforms: [
        { x: 50, y: 190, w: 170, h: 20, angle: 0.2 },
        { x: 410, y: 365, w: 130, h: 18, angle: -0.05 },
        { x: 870, y: 260, w: 175, h: 20, angle: 0 },
      ],
      strips: [
        {
          x: 215,
          y: 226,
          length: 225,
          thickness: 16,
          baseAngle: 0.3,
          brassOnTop: false,
          maxBend: 1.2,
          segments: 12,
          sensitivity: 1.1,
        },
        {
          x: 535,
          y: 355,
          length: 325,
          thickness: 14,
          baseAngle: -0.45,
          brassOnTop: true,
          maxBend: 1.35,
          segments: 14,
          sensitivity: 1.2,
        },
      ],
      burners: [
        { x: 325, y: 320, radius: 185, power: -95, active: false, mode: 'cool' },
        { x: 700, y: 280, radius: 205, power: -100, active: false, mode: 'cool' },
      ],
      shards: [
        { x: 325, y: 245, r: 10 },
        { x: 475, y: 315, r: 10 },
        { x: 765, y: 185, r: 10 },
      ],
    },
  ];

  // Game state
  let currentLevelIdx = 0;
  let completedLevels = new Set();
  let mode = 'title'; // title | playing | won | lost
  let orb = null;
  let orbReleased = false;
  let ambientTemp = 0; // -100 to 100 (maps to -80°C to +120°C display)
  let strips = [];
  let platforms = [];
  let burners = [];
  let shards = [];
  let particles = [];
  let levelTime = 0;
  let lastFrameTime = performance.now();
  let keys = {};

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function renderLevelDots() {
    levelDotsEl.innerHTML = '';
    LEVELS.forEach((_, idx) => {
      const btn = document.createElement('button');
      btn.className = 'level-dot';
      if (idx === currentLevelIdx) btn.classList.add('active');
      if (completedLevels.has(idx)) btn.classList.add('done');
      btn.textContent = idx + 1;
      btn.title = `Level ${idx + 1}: ${LEVELS[idx].name}`;
      btn.addEventListener('click', () => {
        loadLevel(idx);
        if (mode === 'title') {
          mode = 'playing';
          overlay.classList.remove('visible');
        }
      });
      levelDotsEl.appendChild(btn);
    });
  }

  function updateTempUI() {
    const celsius = Math.round(20 + ambientTemp);
    tempValue.textContent = `${celsius}°C`;
    tempSlider.value = Math.round(ambientTemp);

    const pct = Math.max(4, Math.min(100, (ambientTemp + 100) / 2));
    if (meterFill) meterFill.style.height = `${pct}%`;

    if (ambientTemp > 20) {
      tempValue.style.color = '#ff8552';
      if (meterFill) meterFill.style.background = 'linear-gradient(180deg, #ff6b35, #f59e0b)';
      if (meterBulb) meterBulb.style.boxShadow = '0 0 18px rgba(255, 107, 53, 0.8)';
      if (meterStatus) {
        meterStatus.textContent = 'HEATED';
        meterStatus.className = 'meter-status hot';
      }
    } else if (ambientTemp < -20) {
      tempValue.style.color = '#60cdf9';
      if (meterFill) meterFill.style.background = 'linear-gradient(180deg, #38bdf8, #0ea5e9)';
      if (meterBulb) meterBulb.style.boxShadow = '0 0 18px rgba(56, 189, 248, 0.8)';
      if (meterStatus) {
        meterStatus.textContent = 'COOLED';
        meterStatus.className = 'meter-status cool';
      }
    } else {
      tempValue.style.color = '#f3ede0';
      if (meterFill) meterFill.style.background = 'linear-gradient(180deg, #ffd166, #f59e0b)';
      if (meterBulb) meterBulb.style.boxShadow = '0 0 14px rgba(245, 158, 11, 0.5)';
      if (meterStatus) {
        meterStatus.textContent = 'NEUTRAL';
        meterStatus.className = 'meter-status neutral';
      }
    }

    if (circuitArm) {
      const tipY = 32 - (ambientTemp / 100) * 14;
      const ctrlY = 32 - (ambientTemp / 100) * 20;
      const closed = Math.abs(ambientTemp) >= 35;
      circuitArm.setAttribute('d', `M72 32 Q110 ${ctrlY.toFixed(1)} 148 ${closed ? 32 : tipY.toFixed(1)}`);
      const isHeat = ambientTemp > 0;
      if (wireLeft && wireRight && circuitBulb && circuitState) {
        wireLeft.className.baseVal = closed ? (isHeat ? 'wire active-heat' : 'wire active-cool') : 'wire';
        wireRight.className.baseVal = closed ? (isHeat ? 'wire active-heat' : 'wire active-cool') : 'wire';
        circuitBulb.className.baseVal = closed ? (isHeat ? 'load-bulb on-heat' : 'load-bulb on-cool') : 'load-bulb';
        circuitState.textContent = closed ? 'CLOSED' : 'OPEN';
        circuitState.className = closed ? 'circuit-state closed' : 'circuit-state';
      }
    }
  }

  function updateStripTelemetry() {
    if (!stripTelemetry) return;
    const mA = METALS[activePair[0]];
    const mB = METALS[activePair[1]];
    const deltaAlpha = Math.abs(mA.alpha - mB.alpha).toFixed(1);
    stripTelemetry.innerHTML = strips
      .map((s, i) => {
        const c = Math.round(20 + s.currentTemp);
        const pct = Math.max(0, Math.min(100, (s.currentTemp + 100) / 2));
        const deg = Math.round((s.bend * 180) / Math.PI);
        const orient = s.brassOnTop ? `${mA.name}↑` : `${mB.name}↑`;
        const selMark = i === selectedStripIdx ? ' ★' : '';
        const resinTag = s.resinLoad > 0.05 ? ` · 🫗${Math.round(s.resinLoad * 100)}%` : '';
        return `<div class="strip-row">
          <div class="strip-row-head"><span>Strip ${i + 1}${selMark} (${orient} · Δα ${deltaAlpha})${resinTag}</span><span>${c}°C · ${deg}°</span></div>
          <div class="strip-bar-bg"><div class="strip-bar-fill" style="width:${pct.toFixed(0)}%"></div></div>
        </div>`;
      })
      .join('');
  }

  function loadLevel(idx) {
    currentLevelIdx = idx;
    const def = LEVELS[idx];
    orb = {
      x: def.spawn.x,
      y: def.spawn.y,
      r: def.spawn.r,
      vx: 0,
      vy: 0,
      angle: 0,
      vAngle: 0,
      trail: [],
    };
    orbReleased = false;
    ambientTemp = def.ambientStart;
    platforms = def.platforms.map((p) => ({ ...p }));
    strips = def.strips.map((s) => ({
      ...s,
      currentTemp: ambientTemp,
      bend: 0,
      resinLoad: 0, // 0..1 hardened resin coating that restricts bending
      prevPoints: [],
      points: [],
    }));
    burners = def.burners.map((b) => ({ ...b }));
    shards = def.shards.map((sh) => ({ ...sh, collected: false, bob: Math.random() * Math.PI * 2 }));
    particles = [];
    resinDrops = [];
    resinTimer = 2.0;
    score = 0;
    accuracyTicks = 0;
    totalTicks = 0;
    resinHits = 0;
    if (scoreValueEl) scoreValueEl.textContent = '0';
    levelTime = 0;
    circuitConnected = false;
    latchActive = false;
    latchProgress = 0;

    levelBadgeEl.textContent = `Level ${idx + 1} / ${LEVELS.length}`;
    hintTextEl.textContent = def.hint;
    shardCountEl.textContent = `0 / ${shards.length}`;
    timerValueEl.textContent = '00:00';
    btnNext.hidden = true;
    updateTempUI();
    renderLevelDots();

    // Compute initial strip geometry
    strips.forEach((s) => {
      updateStripGeometry(s);
      s.prevPoints = s.points.map((pt) => ({ ...pt }));
    });

    if (mode !== 'title') {
      mode = 'playing';
      overlay.classList.remove('visible');
    }
  }

  function updateStripGeometry(strip) {
    const segs = strip.segments;
    const segLen = strip.length / segs;
    const mHigh = METALS[activePair[0]];
    const mLow = METALS[activePair[1]];
    // Physical curvature: κ ∝ (α_top - α_bottom) * ΔT / h
    const alphaTop = strip.brassOnTop ? mHigh.alpha : mLow.alpha;
    const alphaBot = strip.brassOnTop ? mLow.alpha : mHigh.alpha;
    const deltaAlpha = alphaTop - alphaBot;
    // Reference Δα = 7.0 (Brass/Steel) gives full nominal bend at ±100°C
    const expansionFactor = deltaAlpha / 7.0;
    const thicknessFactor = 16 / strip.thickness;
    const rawBend = (strip.currentTemp / 100) * strip.maxBend * strip.sensitivity * expansionFactor * thicknessFactor;
    const flexibility = Math.max(0.18, 1 - (strip.resinLoad || 0) * 0.82);
    const targetBend = Math.max(-2.2, Math.min(2.2, rawBend * flexibility));
    const responseRate = 0.14 * flexibility;
    strip.bend += (targetBend - strip.bend) * responseRate;

    const pts = [{ x: strip.x, y: strip.y }];
    let angle = strip.baseAngle;
    let cx = strip.x;
    let cy = strip.y;
    const dAngle = strip.bend / segs;
    for (let i = 0; i < segs; i++) {
      angle += dAngle;
      cx += Math.cos(angle) * segLen;
      cy += Math.sin(angle) * segLen;
      pts.push({ x: cx, y: cy });
    }
    strip.prevPoints = strip.points.length ? strip.points : pts.map((p) => ({ ...p }));
    strip.points = pts;
  }

  function spawnParticles(x, y, color, count = 8, speed = 120) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.3 + Math.random() * 0.7) * speed;
      particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 20,
        r: 2 + Math.random() * 3,
        life: 0.4 + Math.random() * 0.45,
        maxLife: 0.85,
        color,
      });
    }
  }

  function collideCircleSegment(ball, p1, p2, thickness, segVx = 0, segVy = 0, restitution = 0.35) {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 0.0001) return;
    let t = ((ball.x - p1.x) * dx + (ball.y - p1.y) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const closestX = p1.x + t * dx;
    const closestY = p1.y + t * dy;

    const nxRaw = ball.x - closestX;
    const nyRaw = ball.y - closestY;
    const dist = Math.hypot(nxRaw, nyRaw);
    const minDist = ball.r + thickness * 0.5;

    if (dist < minDist && dist > 0.0001) {
      const nx = nxRaw / dist;
      const ny = nyRaw / dist;
      const overlap = minDist - dist;
      ball.x += nx * overlap;
      ball.y += ny * overlap;

      const rvx = ball.vx - segVx;
      const rvy = ball.vy - segVy;
      const velAlongNormal = rvx * nx + rvy * ny;

      if (velAlongNormal < 0) {
        const j = -(1 + restitution) * velAlongNormal;
        ball.vx += nx * j;
        ball.vy += ny * j;

        // Tangent friction & roll
        const tx = -ny;
        const ty = nx;
        const vt = rvx * tx + rvy * ty;
        ball.vx -= tx * vt * 0.03;
        ball.vy -= ty * vt * 0.03;
        ball.vAngle = vt / ball.r;

        if (-velAlongNormal > 75) {
          playClink(-velAlongNormal);
          spawnParticles(closestX, closestY, '#ffd166', 4, 90);
        }
      }
    }
  }

  function stepPhysics(dt) {
    lastAmbientTemp = ambientTemp;

    // Keyboard & button heating/cooling controls
    const heatActive = heatingHeld || keys['ArrowRight'] || keys['KeyD'] || keys['KeyH'];
    const coolActive = coolingHeld || keys['ArrowLeft'] || keys['KeyA'] || keys['KeyC'];

    if (heatActive && !coolActive) {
      ambientTemp = Math.min(100, ambientTemp + thermalPower * dt);
    } else if (coolActive && !heatActive) {
      ambientTemp = Math.max(-100, ambientTemp - thermalPower * dt);
    } else if (naturalDrift && Math.abs(ambientTemp) > 0.2) {
      // Natural drift toward 0 (20°C room temperature)
      const driftRate = 7.5;
      ambientTemp -= Math.sign(ambientTemp) * Math.min(Math.abs(ambientTemp), driftRate * dt);
    }

    tempRate = dt > 0 ? (ambientTemp - lastAmbientTemp) / dt : 0;
    if (tempRateEl) {
      const sign = tempRate > 0.15 ? '+' : '';
      tempRateEl.textContent = `${sign}${tempRate.toFixed(1)}°C/s`;
      tempRateEl.style.color = tempRate > 0.5 ? '#ff8552' : tempRate < -0.5 ? '#60cdf9' : '#9aa3b2';
    }
    if (btnHeat) btnHeat.classList.toggle('active', heatActive);
    if (btnCool) btnCool.classList.toggle('active', coolActive);
    updateTempUI();

    // Strip rotation controls (Q/E or ArrowUp/ArrowDown) for selected strip
    if (strips[selectedStripIdx]) {
      const sel = strips[selectedStripIdx];
      let dAngle = 0;
      if (keys['KeyQ'] || keys['ArrowUp']) dAngle = -1.15 * dt;
      if (keys['KeyE'] || keys['ArrowDown']) dAngle = 1.15 * dt;
      if (dAngle !== 0) {
        sel.baseAngle = Math.max(-1.45, Math.min(1.45, sel.baseAngle + dAngle));
        if (mirrorRotate) {
          strips.forEach((s, i) => {
            if (i !== selectedStripIdx) {
              s.baseAngle = Math.max(-1.45, Math.min(1.45, s.baseAngle - dAngle));
            }
          });
        }
      }
    }

    // Circuit contact check: when any strip tip nears the level's contact terminal
    const goalDef = LEVELS[currentLevelIdx].goal;
    const termX = goalDef.x - 125;
    const termY = goalDef.y - 35;
    const wasConnected = circuitConnected;
    circuitConnected = strips.some((s) => {
      const tip = s.points[s.points.length - 1];
      return tip && Math.hypot(tip.x - termX, tip.y - termY) < 42;
    }) || Math.abs(ambientTemp) >= 55;

    if (circuitConnected && !wasConnected) {
      latchActive = true;
      score += 300;
      if (scoreValueEl) scoreValueEl.textContent = String(score);
      playTone(660, 0.1, 'triangle', 0.08, 990);
      spawnParticles(termX, termY, '#ffd166', 14, 130);
      showToast('Circuit CLOSED — Latch Engaged! (+300)', 1800);
    }
    latchProgress += ((latchActive ? 1 : 0) - latchProgress) * 0.09;

    // Update bimetallic strips from ambient + active burners
    for (const s of strips) {
      const midX = s.x + Math.cos(s.baseAngle) * (s.length * 0.5);
      const midY = s.y + Math.sin(s.baseAngle) * (s.length * 0.5);
      let targetTemp = ambientTemp;
      for (const b of burners) {
        if (!b.active) continue;
        const d = Math.hypot(midX - b.x, midY - b.y);
        if (d < b.radius) {
          const factor = 1 - d / b.radius;
          targetTemp += b.power * (0.4 + 0.6 * factor);
        }
      }
      targetTemp = Math.max(-100, Math.min(100, targetTemp));
      s.currentTemp += (targetTemp - s.currentTemp) * 0.12;
      updateStripGeometry(s);
    }

    // Ambient burner particles
    for (const b of burners) {
      if (b.active && Math.random() < 0.35) {
        particles.push({
          x: b.x + (Math.random() - 0.5) * 32,
          y: b.y - 10,
          vx: (Math.random() - 0.5) * 28,
          vy: b.mode === 'heat' ? -55 - Math.random() * 55 : 25 + Math.random() * 35,
          r: 2 + Math.random() * 3.5,
          life: 0.45 + Math.random() * 0.35,
          maxLife: 0.8,
          color: b.mode === 'heat' ? '#ff6b35' : '#38bdf8',
        });
      }
    }

    // Falling resin hazard (active from level 2 onward, or gentle drip in level 1)
    if (mode === 'playing' && !paused) {
      resinTimer -= dt;
      const interval = Math.max(1.4, 3.6 - currentLevelIdx * 0.45);
      if (resinTimer <= 0) {
        resinTimer = interval;
        const targetStrip = strips[Math.floor(Math.random() * strips.length)];
        if (targetStrip && targetStrip.points.length > 2) {
          const idx = 2 + Math.floor(Math.random() * (targetStrip.points.length - 3));
          const pt = targetStrip.points[idx];
          resinDrops.push({
            x: pt.x + (Math.random() - 0.5) * 30,
            y: 12,
            vy: 60 + Math.random() * 40,
            r: 6 + Math.random() * 3,
          });
        }
      }

      for (let i = resinDrops.length - 1; i >= 0; i--) {
        const d = resinDrops[i];
        d.vy += 320 * dt;
        d.y += d.vy * dt;
        let hit = false;
        for (const s of strips) {
          if (s.points.some((pt) => Math.hypot(d.x - pt.x, d.y - pt.y) < s.thickness * 0.75 + d.r)) {
            s.resinLoad = Math.min(1, (s.resinLoad || 0) + 0.24);
            resinHits++;
            spawnParticles(d.x, d.y, '#d97706', 8, 90);
            playTone(190, 0.08, 'sine', 0.04, 120);
            hit = true;
            break;
          }
        }
        if (hit || d.y > H + 20) resinDrops.splice(i, 1);
      }

      // Strong heat softens and clears hardened resin
      for (const s of strips) {
        if (s.resinLoad > 0 && s.currentTemp > 45) {
          const meltRate = ((s.currentTemp - 45) / 55) * 0.14;
          s.resinLoad = Math.max(0, s.resinLoad - meltRate * dt);
        }
      }
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    if (mode !== 'playing' || paused) return;

    if (orbReleased) {
      levelTime += dt;
      timerValueEl.textContent = formatTime(levelTime);

      // Accuracy tracking: reward staying near targetTemp or maintaining clean control
      totalTicks++;
      const lvl = LEVELS[currentLevelIdx];
      const onTarget = typeof lvl.targetTemp === 'number'
        ? Math.abs(ambientTemp - lvl.targetTemp) <= 35
        : circuitConnected || Math.abs(ambientTemp) >= 10;
      if (onTarget) accuracyTicks++;

      const subSteps = 4;
      const subDt = dt / subSteps;
      for (let step = 0; step < subSteps; step++) {
        orb.vy += 680 * subDt; // gravity
        orb.vx *= 0.9992;
        orb.vy *= 0.9992;
        orb.x += orb.vx * subDt;
        orb.y += orb.vy * subDt;
        orb.angle += orb.vAngle * subDt;

        // Static platforms
        for (const pl of platforms) {
          const cx = pl.x + pl.w / 2;
          const cy = pl.y + pl.h / 2;
          const dx = Math.cos(pl.angle) * (pl.w / 2);
          const dy = Math.sin(pl.angle) * (pl.w / 2);
          collideCircleSegment(orb, { x: cx - dx, y: cy - dy }, { x: cx + dx, y: cy + dy }, pl.h, 0, 0, 0.3);
        }

        // Bimetallic strips (with moving segment velocity!)
        for (const s of strips) {
          for (let i = 0; i < s.points.length - 1; i++) {
            const p1 = s.points[i];
            const p2 = s.points[i + 1];
            const pp1 = s.prevPoints[i] || p1;
            const pp2 = s.prevPoints[i + 1] || p2;
            const segVx = (((p1.x - pp1.x) + (p2.x - pp2.x)) * 0.5) / dt;
            const segVy = (((p1.y - pp1.y) + (p2.y - pp2.y)) * 0.5) / dt;
            collideCircleSegment(orb, p1, p2, s.thickness, segVx * 0.55, segVy * 0.55, 0.42);
          }
        }

        // Canvas walls (left/right/ceiling)
        if (orb.x - orb.r < 0) {
          orb.x = orb.r;
          orb.vx = Math.abs(orb.vx) * 0.5;
        }
        if (orb.x + orb.r > W) {
          orb.x = W - orb.r;
          orb.vx = -Math.abs(orb.vx) * 0.5;
        }
        if (orb.y - orb.r < 0) {
          orb.y = orb.r;
          orb.vy = Math.abs(orb.vy) * 0.5;
        }
      }

      // Orb trail
      orb.trail.push({ x: orb.x, y: orb.y });
      if (orb.trail.length > 18) orb.trail.shift();

      // Shard collection
      for (const sh of shards) {
        if (sh.collected) continue;
        if (Math.hypot(orb.x - sh.x, orb.y - sh.y) < orb.r + sh.r + 6) {
          sh.collected = true;
          score += 250;
          if (scoreValueEl) scoreValueEl.textContent = String(score);
          playShard();
          spawnParticles(sh.x, sh.y, '#ffd166', 14, 140);
          const count = shards.filter((s) => s.collected).length;
          shardCountEl.textContent = `${count} / ${shards.length}`;
        }
      }

      // Goal check
      const goal = LEVELS[currentLevelIdx].goal;
      if (
        orb.x > goal.x - goal.w * 0.4 &&
        orb.x < goal.x + goal.w * 0.4 &&
        orb.y > goal.y - goal.h * 0.6 &&
        orb.y < goal.y + goal.h * 0.45
      ) {
        mode = 'won';
        completedLevels.add(currentLevelIdx);
        const timeBonus = Math.max(0, Math.round((45 - levelTime) * 15));
        const collected = shards.filter((s) => s.collected).length;
        const acc = totalTicks > 0 ? Math.max(0, Math.min(100, Math.round((accuracyTicks / totalTicks) * 100 - resinHits * 4))) : 100;
        score += 500 + timeBonus;
        if (scoreValueEl) scoreValueEl.textContent = String(score);
        playWin();
        spawnParticles(goal.x, goal.y - 10, '#34d399', 26, 200);
        spawnParticles(goal.x, goal.y - 10, '#ffd166', 20, 180);
        renderLevelDots();
        overlayTitle.textContent = currentLevelIdx < LEVELS.length - 1 ? `LEVEL ${currentLevelIdx + 1} CLEARED!` : 'EXPERIMENT COMPLETE';
        overlaySubtitle.innerHTML =
          `Score: <strong>${score}</strong> &nbsp;·&nbsp; Time: <strong>${formatTime(levelTime)}</strong><br />` +
          `Shards: <strong>${collected} / ${shards.length}</strong> &nbsp;·&nbsp; Accuracy: <strong>${acc}%</strong>`;
        if (currentLevelIdx < LEVELS.length - 1) {
          btnNext.hidden = false;
          btnStart.textContent = 'Next Level →';
        } else {
          btnStart.textContent = 'Play Again';
        }
        overlay.classList.add('visible');
      }

      // Fall out check
      if (orb.y - orb.r > H + 40) {
        mode = 'lost';
        playFail();
        const collected = shards.filter((s) => s.collected).length;
        const acc = totalTicks > 0 ? Math.max(0, Math.min(100, Math.round((accuracyTicks / totalTicks) * 100 - resinHits * 5))) : 0;
        overlayTitle.textContent = 'ORB LOST';
        overlaySubtitle.innerHTML =
          `Score: <strong>${score}</strong> &nbsp;·&nbsp; Time: <strong>${formatTime(levelTime)}</strong><br />` +
          `Shards: <strong>${collected} / ${shards.length}</strong> &nbsp;·&nbsp; Accuracy: <strong>${acc}%</strong>`;
        btnStart.textContent = 'Retry Level';
        overlay.classList.add('visible');
      }
    }
  }

  // Rendering
  function drawBackground() {
    const grad = ctx.createRadialGradient(W * 0.5, H * 0.15, 40, W * 0.5, H * 0.5, W * 0.7);
    grad.addColorStop(0, '#1e2430');
    grad.addColorStop(1, '#0f1218');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Blueprint grid
    ctx.strokeStyle = 'rgba(235, 180, 90, 0.05)';
    ctx.lineWidth = 1;
    const step = 40;
    ctx.beginPath();
    for (let x = 0; x <= W; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = 0; y <= H; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();

    // Subtle ambient temperature tint
    if (Math.abs(ambientTemp) > 5) {
      const alpha = Math.abs(ambientTemp) / 100 * 0.09;
      ctx.fillStyle = ambientTemp > 0 ? `rgba(255, 107, 53, ${alpha})` : `rgba(56, 189, 248, ${alpha})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawBurner(b) {
    // Influence aura
    if (b.active) {
      const aura = ctx.createRadialGradient(b.x, b.y, 12, b.x, b.y, b.radius);
      if (b.mode === 'heat') {
        aura.addColorStop(0, 'rgba(255, 107, 53, 0.28)');
        aura.addColorStop(1, 'rgba(255, 107, 53, 0)');
      } else {
        aura.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
        aura.addColorStop(1, 'rgba(56, 189, 248, 0)');
      }
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Emitter body
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.fillStyle = '#242a35';
    ctx.strokeStyle = b.active
      ? b.mode === 'heat' ? '#ff6b35' : '#38bdf8'
      : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Symbol
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = b.active ? '#fff' : 'rgba(255,255,255,0.55)';
    ctx.fillText(b.mode === 'heat' ? '🔥' : '❄️', 0, 1);

    ctx.font = '600 10px sans-serif';
    ctx.fillStyle = b.active ? (b.mode === 'heat' ? '#ffb394' : '#9be2ff') : '#8d96a6';
    ctx.fillText(b.active ? 'ON' : 'OFF', 0, 36);
    ctx.restore();
  }

  function drawPlatform(pl) {
    ctx.save();
    const cx = pl.x + pl.w / 2;
    const cy = pl.y + pl.h / 2;
    ctx.translate(cx, cy);
    ctx.rotate(pl.angle);

    const g = ctx.createLinearGradient(0, -pl.h / 2, 0, pl.h / 2);
    g.addColorStop(0, '#3e4756');
    g.addColorStop(1, '#232832');
    ctx.fillStyle = g;
    ctx.strokeStyle = 'rgba(212, 160, 58, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-pl.w / 2, -pl.h / 2, pl.w, pl.h, 6);
    ctx.fill();
    ctx.stroke();

    // Brass rivets
    ctx.fillStyle = '#b7892e';
    ctx.beginPath();
    ctx.arc(-pl.w / 2 + 12, 0, 3, 0, Math.PI * 2);
    ctx.arc(pl.w / 2 - 12, 0, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawBimetallicStrip(s) {
    const pts = s.points;
    if (pts.length < 2) return;
    const half = s.thickness * 0.5;
    const mHigh = METALS[activePair[0]];
    const mLow = METALS[activePair[1]];
    const offsetTop = s.brassOnTop ? mHigh.color : mLow.color;
    const offsetBot = s.brassOnTop ? mLow.color : mHigh.color;

    // Draw two bonded layers along normals
    const drawLayer = (side, color) => {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = half;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < pts.length; i++) {
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const dx = next.x - prev.x;
        const dy = next.y - prev.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const ox = pts[i].x + nx * side * (half * 0.5);
        const oy = pts[i].y + ny * side * (half * 0.5);
        if (i === 0) ctx.moveTo(ox, oy);
        else ctx.lineTo(ox, oy);
      }
      ctx.stroke();
    };

    // Subtle thermal glow
    if (Math.abs(s.currentTemp) > 20) {
      ctx.save();
      ctx.shadowBlur = 18;
      ctx.shadowColor = s.currentTemp > 0 ? 'rgba(255,107,53,0.55)' : 'rgba(56,189,248,0.55)';
      drawLayer(-1, offsetTop);
      ctx.restore();
    }

    drawLayer(-1, offsetTop);
    drawLayer(1, offsetBot);

    // Hardened amber resin crust overlay
    if (s.resinLoad > 0.04) {
      ctx.save();
      ctx.strokeStyle = `rgba(217, 119, 6, ${0.35 + s.resinLoad * 0.55})`;
      ctx.lineWidth = s.thickness + 6 * s.resinLoad;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 1; i < pts.length - 1; i++) {
        if (i === 1) ctx.moveTo(pts[i].x, pts[i].y);
        else ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Rivets along centerline
    ctx.fillStyle = '#1b1f27';
    for (let i = 1; i < pts.length - 1; i += 2) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Anchor clamp
    const isSelected = strips[selectedStripIdx] === s;
    ctx.save();
    if (isSelected) {
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.75)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(s.x, s.y, 20, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#2c3340';
    ctx.strokeStyle = isSelected ? '#ffd166' : '#d4a03a';
    ctx.lineWidth = isSelected ? 3 : 2.5;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawCircuitOverlay() {
    const goalDef = LEVELS[currentLevelIdx].goal;
    const termX = goalDef.x - 125;
    const termY = goalDef.y - 35;
    const latchX = goalDef.x - 52;
    const latchY = goalDef.y - 50;

    // Conduit wire from terminal to latch
    ctx.save();
    ctx.strokeStyle = circuitConnected ? '#ffd166' : 'rgba(154,163,178,0.35)';
    ctx.lineWidth = circuitConnected ? 3 : 2;
    if (circuitConnected) {
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 12;
    }
    ctx.beginPath();
    ctx.moveTo(termX, termY);
    ctx.lineTo(latchX, termY);
    ctx.lineTo(latchX, latchY);
    ctx.stroke();

    // Terminal pad
    ctx.fillStyle = circuitConnected ? '#ffd166' : '#2c3340';
    ctx.strokeStyle = circuitConnected ? '#fff3b0' : '#6e87a8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(termX, termY, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Latch gate bar (slides up when activated)
    ctx.shadowBlur = 0;
    const lift = latchProgress * 38;
    ctx.fillStyle = latchActive ? '#34d399' : '#d97706';
    ctx.fillRect(latchX - 5, latchY - 12 - lift, 10, 42);
    ctx.font = '700 9px sans-serif';
    ctx.fillStyle = latchActive ? '#6ee7b7' : '#fcd34d';
    ctx.textAlign = 'center';
    ctx.fillText(latchActive ? 'LATCH OPEN' : 'LATCH', latchX, latchY - 18 - lift);
    ctx.restore();
  }

  function drawGoal() {
    const g = LEVELS[currentLevelIdx].goal;
    ctx.save();
    ctx.translate(g.x, g.y);

    // Glow
    const aura = ctx.createRadialGradient(0, -10, 6, 0, -10, g.w * 0.85);
    aura.addColorStop(0, 'rgba(52, 211, 153, 0.3)');
    aura.addColorStop(1, 'rgba(52, 211, 153, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, -10, g.w * 0.85, 0, Math.PI * 2);
    ctx.fill();

    // Crucible bowl
    ctx.strokeStyle = '#34d399';
    ctx.fillStyle = 'rgba(20, 42, 36, 0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-g.w * 0.45, -g.h * 0.45);
    ctx.lineTo(-g.w * 0.32, g.h * 0.4);
    ctx.lineTo(g.w * 0.32, g.h * 0.4);
    ctx.lineTo(g.w * 0.45, -g.h * 0.45);
    ctx.fill();
    ctx.stroke();

    ctx.font = '700 11px sans-serif';
    ctx.fillStyle = '#6ee7b7';
    ctx.textAlign = 'center';
    ctx.fillText('CRUCIBLE', 0, 8);
    ctx.restore();
  }

  function drawShards(timeSec) {
    for (const sh of shards) {
      if (sh.collected) continue;
      const by = sh.y + Math.sin(timeSec * 3.5 + sh.bob) * 4;
      ctx.save();
      ctx.translate(sh.x, by);
      ctx.rotate(timeSec * 1.4 + sh.bob);
      ctx.fillStyle = '#ffd166';
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(0, -sh.r);
      ctx.lineTo(sh.r * 0.72, 0);
      ctx.lineTo(0, sh.r);
      ctx.lineTo(-sh.r * 0.72, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function drawOrb() {
    if (!orb) return;
    // Trail
    for (let i = 0; i < orb.trail.length; i++) {
      const pt = orb.trail[i];
      const alpha = (i / orb.trail.length) * 0.28;
      ctx.fillStyle = `rgba(245, 158, 11, ${alpha})`;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, orb.r * (0.4 + 0.5 * (i / orb.trail.length)), 0, Math.PI * 2);
      ctx.fill();
    }

    // Orb body
    ctx.save();
    ctx.translate(orb.x, orb.y);
    ctx.rotate(orb.angle);
    const g = ctx.createRadialGradient(-orb.r * 0.3, -orb.r * 0.3, 2, 0, 0, orb.r);
    g.addColorStop(0, '#fff7cc');
    g.addColorStop(0.5, '#f59e0b');
    g.addColorStop(1, '#92400e');
    ctx.shadowColor = 'rgba(245, 158, 11, 0.75)';
    ctx.shadowBlur = 20;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, orb.r, 0, Math.PI * 2);
    ctx.fill();

    // Specular highlight
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.beginPath();
    ctx.arc(-orb.r * 0.32, -orb.r * 0.32, orb.r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Ready prompt ring
    if (!orbReleased && mode === 'playing') {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.65)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.r + 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 11px sans-serif';
      ctx.fillStyle = '#ffd166';
      ctx.textAlign = 'center';
      ctx.fillText('PRESS SPACE', orb.x, orb.y - orb.r - 18);
      ctx.restore();
    }
  }

  function drawParticles() {
    for (const p of particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function render(now) {
    const dt = Math.min(0.033, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    stepPhysics(dt);
    updateStripTelemetry();

    drawBackground();
    burners.forEach(drawBurner);
    platforms.forEach(drawPlatform);
    strips.forEach(drawBimetallicStrip);
    drawGoal();
    drawCircuitOverlay();
    drawShards(now / 1000);
    drawOrb();
    // Draw falling resin droplets
    for (const d of resinDrops) {
      ctx.save();
      ctx.fillStyle = '#f59e0b';
      ctx.shadowColor = '#d97706';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(d.x - d.r * 0.85, d.y);
      ctx.lineTo(d.x, d.y - d.r * 1.9);
      ctx.lineTo(d.x + d.r * 0.85, d.y);
      ctx.fill();
      ctx.restore();
    }
    drawParticles();

    requestAnimationFrame(render);
  }

  // Events
  btnStart.addEventListener('click', () => {
    ensureAudio();
    if (btnStart.textContent === 'Play Again') {
      completedLevels.clear();
      loadLevel(0);
    } else if (btnStart.textContent === 'Next Level →' && currentLevelIdx < LEVELS.length - 1) {
      loadLevel(currentLevelIdx + 1);
    } else if (btnStart.textContent === 'Retry Level') {
      loadLevel(currentLevelIdx);
    } else {
      mode = 'playing';
      overlay.classList.remove('visible');
    }
    showToast('Press Space to release the Amber Orb!');
  });

  btnReset.addEventListener('click', () => {
    ensureAudio();
    loadLevel(currentLevelIdx);
  });

  btnNext.addEventListener('click', () => {
    ensureAudio();
    if (currentLevelIdx < LEVELS.length - 1) {
      loadLevel(currentLevelIdx + 1);
    }
  });

  btnAudio.addEventListener('click', () => {
    audioEnabled = !audioEnabled;
    btnAudio.textContent = audioEnabled ? '🔊' : '🔇';
  });

  tempSlider.addEventListener('input', (e) => {
    ambientTemp = Number(e.target.value);
    updateTempUI();
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudio();
      ambientTemp = Number(btn.dataset.temp);
      updateTempUI();
      playTone(ambientTemp > 0 ? 360 : ambientTemp < 0 ? 520 : 280, 0.08, 'sine', 0.05);
    });
  });

  if (btnRelease) {
    btnRelease.addEventListener('click', () => {
      ensureAudio();
      if (mode === 'title') {
        mode = 'playing';
        overlay.classList.remove('visible');
      }
      if (!orbReleased && mode === 'playing') {
        orbReleased = true;
        playTone(392, 0.1, 'sine', 0.07, 523);
      }
    });
  }

  if (btnPause) {
    btnPause.addEventListener('click', () => {
      paused = !paused;
      btnPause.textContent = paused ? 'Resume' : 'Pause';
      showToast(paused ? 'Paused' : 'Resumed', 1200);
    });
  }

  // Hold-to-heat / hold-to-cool button bindings
  const bindHold = (el, setter) => {
    if (!el) return;
    const on = (e) => { e.preventDefault(); ensureAudio(); setter(true); };
    const off = () => setter(false);
    el.addEventListener('mousedown', on);
    el.addEventListener('touchstart', on, { passive: false });
    window.addEventListener('mouseup', off);
    window.addEventListener('touchend', off);
    el.addEventListener('mouseleave', off);
  };
  bindHold(btnHeat, (v) => { heatingHeld = v; });
  bindHold(btnCool, (v) => { coolingHeld = v; });

  rateBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      thermalPower = Number(btn.dataset.rate);
      rateBtns.forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  if (chkDrift) {
    chkDrift.addEventListener('change', (e) => {
      naturalDrift = e.target.checked;
    });
  }

  if (metalPairSelect) {
    metalPairSelect.addEventListener('change', (e) => {
      activePair = e.target.value.split('-');
      const mA = METALS[activePair[0]];
      const mB = METALS[activePair[1]];
      showToast(`${mA.name} / ${mB.name} (Δα = ${Math.abs(mA.alpha - mB.alpha).toFixed(1)}×10⁻⁶/°C)`, 2200);
    });
  }

  canvas.addEventListener('click', (e) => {
    ensureAudio();
    const rect = canvas.getBoundingClientRect();
    const scaleX = W / rect.width;
    const scaleY = H / rect.height;
    const mx = (e.clientX - rect.left) * scaleX;
    const my = (e.clientY - rect.top) * scaleY;

    // Check burner toggle
    for (const b of burners) {
      if (Math.hypot(mx - b.x, my - b.y) <= 32) {
        b.active = !b.active;
        playTone(b.active ? (b.mode === 'heat' ? 320 : 520) : 180, 0.12, 'triangle', 0.08);
        return;
      }
    }

    // Clicking near unreleased orb releases it
    if (mode === 'playing' && !orbReleased && Math.hypot(mx - orb.x, my - orb.y) <= 45) {
      orbReleased = true;
      playTone(392, 0.1, 'sine', 0.07, 523);
      return;
    }

    // Check strip selection (click near anchor or any strip point)
    for (let i = 0; i < strips.length; i++) {
      const s = strips[i];
      const hit = s.points.some((pt) => Math.hypot(mx - pt.x, my - pt.y) <= 22);
      if (hit) {
        selectedStripIdx = i;
        if (e.shiftKey) {
          s.brassOnTop = !s.brassOnTop;
          showToast(`Strip ${i + 1} metals flipped`, 1200);
        } else {
          showToast(`Selected Strip ${i + 1} (Q/E or Wheel to rotate)`, 1400);
        }
        playTone(440, 0.06, 'sine', 0.05);
        return;
      }
    }
  });

  canvas.addEventListener('wheel', (e) => {
    if (!strips[selectedStripIdx]) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.06 : -0.06;
    strips[selectedStripIdx].baseAngle = Math.max(-1.45, Math.min(1.45, strips[selectedStripIdx].baseAngle + delta));
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Space' && mode === 'playing') {
      e.preventDefault();
      if (!orbReleased) {
        ensureAudio();
        orbReleased = true;
        playTone(392, 0.1, 'sine', 0.07, 523);
      }
    } else if (e.code === 'KeyR' && mode !== 'title') {
      loadLevel(currentLevelIdx);
    } else if (e.code === 'Tab' && strips.length > 0) {
      e.preventDefault();
      selectedStripIdx = (selectedStripIdx + 1) % strips.length;
      showToast(`Selected Strip ${selectedStripIdx + 1}`, 1000);
    } else if (e.code === 'KeyF' && strips[selectedStripIdx]) {
      strips[selectedStripIdx].brassOnTop = !strips[selectedStripIdx].brassOnTop;
      showToast(`Strip ${selectedStripIdx + 1} metals flipped`, 1200);
      playTone(360, 0.08, 'triangle', 0.05);
    } else if (e.code === 'Digit1' && strips[0]) {
      selectedStripIdx = 0;
    } else if (e.code === 'Digit2' && strips[1]) {
      selectedStripIdx = 1;
    } else if (e.code === 'KeyM') {
      mirrorRotate = !mirrorRotate;
      showToast(`Mirror rotation ${mirrorRotate ? 'ON' : 'OFF'}`, 1400);
      playTone(mirrorRotate ? 520 : 320, 0.08, 'sine', 0.06);
    }
  });

  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  // Boot
  loadLevel(0);
  requestAnimationFrame(render);
})();

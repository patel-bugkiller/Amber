(() => {
  'use strict';

  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  // HUD
  const hud = document.getElementById('hud');
  const hudLevel = document.getElementById('hud-level');
  const hudObjective = document.getElementById('hud-objective');
  const hudTemp = document.getElementById('hud-temp');
  const hudTarget = document.getElementById('hud-target');
  const hudState = document.getElementById('hud-thermal-state');
  const hudBend = document.getElementById('hud-bend');
  const hudMirror = document.getElementById('hud-mirror');
  const hudResinWrap = document.getElementById('hud-resin-wrap');
  const hudResin = document.getElementById('hud-resin');
  const hudCircuit = document.getElementById('hud-circuit');

  // Menus
  const menus = {
    main: document.getElementById('menu-main'),
    levels: document.getElementById('menu-levels'),
    instructions: document.getElementById('menu-instructions'),
    controls: document.getElementById('menu-controls'),
    credits: document.getElementById('menu-credits'),
    stats: document.getElementById('menu-stats'),
    pause: document.getElementById('menu-pause'),
    victory: document.getElementById('menu-victory'),
    defeat: document.getElementById('menu-defeat'),
  };

  const victoryLevelName = document.getElementById('victory-level-name');
  const victoryTime = document.getElementById('victory-time');
  const btnNextLevel = document.getElementById('btn-next-level');
  const defeatReason = document.getElementById('defeat-reason');
  const btnMute = document.getElementById('btn-mute');

  // Audio
  let audioCtx = null;
  let muted = false;
  let bgmStarted = false;
  let bgmGain = null;
  let sfxCooldown = 0;
  let warnCooldown = 0;
  function initAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    if (audioCtx && !bgmStarted && !muted) {
      bgmStarted = true;
      bgmGain = audioCtx.createGain();
      bgmGain.gain.value = 0.018;
      bgmGain.connect(audioCtx.destination);
      // Warm ambient amber drone chord (A2 + E3 + A3)
      [110, 164.81, 220].forEach((freq, i) => {
        const osc = audioCtx.createOscillator();
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.value = freq;
        osc.connect(bgmGain);
        osc.start();
      });
    }
    return audioCtx;
  }
  function tone(freq, dur = 0.1, type = 'triangle', vol = 0.06, endFreq = null) {
    if (muted) return;
    initAudio();
    if (!audioCtx) return;
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq !== null) osc.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur);
  }

  // Metals catalog with real linear thermal expansion coefficients (10^-6 / °C)
  const METALS = {
    brass:    { name: 'Brass',    alpha: 19.0, color: '#e0a938' },
    steel:    { name: 'Steel',    alpha: 12.0, color: '#6e87a8' },
    copper:   { name: 'Copper',   alpha: 16.5, color: '#d97a4b' },
    aluminum: { name: 'Alum',     alpha: 23.1, color: '#c4d0dc' },
    invar:    { name: 'Invar',    alpha: 1.2,  color: '#8898b0' },
  };
  const METAL_PAIRS = [
    ['brass', 'steel'],      // Δα = 7.0
    ['aluminum', 'invar'],   // Δα = 21.9
    ['copper', 'steel'],     // Δα = 4.5
  ];

  // Level Definitions
  const LEVELS = [
    {
      id: 0,
      badge: 'LEVEL 1: AMBER AWAKENING',
      objective: 'Heat Strip A to 120°C (±8°C) and rotate Mirror M1 to 45° to engage both latches.',
      hasResin: false,
      strips: [
        { name: 'Strip A', x: 250, y: 430, len: 250, temp: 25, target: 120, tol: 8, hardening: 0, pairIdx: 0 },
      ],
      mirror: { name: 'M1', x: 760, y: 210, angle: 0, targetAngle: 45 },
      emitter: { x: 140, y: 210 },
      sensor: { x: 760, y: 540 },
    },
    {
      id: 1,
      badge: 'LEVEL 2: THE HARDENING DEPTHS',
      objective: 'Heat Strip A (140°C ±6°C) & Strip B (95°C ±6°C), align Mirror M1 to 45°, avoid resin drips.',
      hasResin: true,
      strips: [
        { name: 'Strip A', x: 210, y: 450, len: 230, temp: 25, target: 140, tol: 6, hardening: 0, pairIdx: 1 },
        { name: 'Strip B', x: 460, y: 520, len: 210, temp: 25, target: 95, tol: 6, hardening: 0, pairIdx: 2 },
      ],
      mirror: { name: 'M1', x: 840, y: 200, angle: 90, targetAngle: 45 },
      emitter: { x: 140, y: 200 },
      sensor: { x: 840, y: 545 },
    },
  ];

  // Runtime state
  let currentLevelIdx = 0;
  let state = 'menu'; // menu | playing | paused | victory | defeat
  let level = null;
  let strips = [];
  let mirror = null;
  let selectedIdx = 0; // 0..strips.length-1 = strips, strips.length = mirror
  let resinDrops = [];
  let resinTimer = 1.6;
  let elapsed = 0;
  let challengeMode = false;
  let challengeTimeLeft = 60;
  let challengeAttempts = 3;
  let keys = {};
  let sparks = [];
  let dustMotes = Array.from({ length: 28 }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: 1 + Math.random() * 2.2,
    vy: -8 - Math.random() * 14,
    vx: (Math.random() - 0.5) * 10,
    phase: Math.random() * Math.PI * 2,
  }));
  let lastTime = performance.now();

  function showMenu(name) {
    Object.values(menus).forEach((m) => m.classList.add('hidden'));
    if (name && menus[name]) menus[name].classList.remove('hidden');
  }

  function startLevel(idx, isChallenge = challengeMode) {
    challengeMode = isChallenge;
    currentLevelIdx = idx;
    level = LEVELS[idx];
    strips = level.strips.map((s) => ({ ...s, bendDeg: 0 }));
    mirror = { ...level.mirror };
    selectedIdx = 0;
    resinDrops = [];
    resinTimer = 1.8;
    elapsed = 0;
    challengeTimeLeft = idx === 0 ? 60 : 45;
    sparks = [];
    state = 'playing';
    hudLevel.textContent = level.badge;
    hudObjective.textContent = level.objective;
    hudResinWrap.style.display = level.hasResin ? 'flex' : 'none';
    hud.classList.remove('hidden');
    showMenu(null);
    updateHUD();
  }

  function spawnSparks(x, y, color, count = 8) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 120;
      sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.4 + Math.random() * 0.35, color });
    }
  }

  function isStripCorrect(s) {
    return Math.abs(s.temp - s.target) <= s.tol;
  }

  function isMirrorAligned() {
    const a = ((mirror.angle % 360) + 360) % 360;
    return a === mirror.targetAngle || a === mirror.targetAngle + 180;
  }

  function updateHUD() {
    if (!level) return;
    const isMirrorSelected = selectedIdx === strips.length;
    const activeStrip = strips[Math.min(selectedIdx, strips.length - 1)];

    hudTemp.textContent = `${Math.round(activeStrip.temp)}°C`;
    hudTarget.textContent = `${activeStrip.target}°C ±${activeStrip.tol}°C`;
    hudBend.textContent = `${activeStrip.bendDeg.toFixed(1)}°`;
    hudMirror.textContent = `${((mirror.angle % 360) + 360) % 360}°`;

    if (isStripCorrect(activeStrip)) {
      hudState.textContent = 'CORRECT';
      hudState.className = 'value state-badge correct';
    } else if (activeStrip.temp < activeStrip.target - activeStrip.tol) {
      hudState.textContent = 'COLD';
      hudState.className = 'value state-badge cold';
    } else {
      hudState.textContent = 'OVERHEAT';
      hudState.className = 'value state-badge hot';
    }

    if (level.hasResin) {
      const maxH = Math.max(...strips.map((s) => s.hardening));
      hudResin.textContent = `${Math.round(maxH)}%`;
      hudResin.style.color = maxH >= 75 ? '#ef4444' : maxH >= 40 ? '#f97316' : '#f6eedc';
    }

    const totalLatches = strips.length + 1;
    const engaged = strips.filter(isStripCorrect).length + (isMirrorAligned() ? 1 : 0);
    hudCircuit.textContent = `${engaged} / ${totalLatches}`;

    if (isMirrorSelected) {
      hudObjective.textContent = `[Mirror M1 Selected] Press Space/E or click to rotate 45° (target: 45°).`;
    } else {
      hudObjective.textContent = `[${activeStrip.name} Selected] W/↑ Heat · S/↓ Cool · A/D Switch mechanism.`;
    }
  }

  function step(dt) {
    // Update sparks even on menu/victory
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) sparks.splice(i, 1);
    }

    // Smooth drifting amber dust motes
    for (const m of dustMotes) {
      m.y += m.vy * dt;
      m.x += Math.sin(performance.now() * 0.001 + m.phase) * 8 * dt + m.vx * dt;
      if (m.y < -10) { m.y = H + 10; m.x = Math.random() * W; }
      if (m.x < -10) m.x = W + 10;
      if (m.x > W + 10) m.x = -10;
    }

    if (state !== 'playing') return;
    elapsed += dt;

    // Challenge Mode countdown & limited attempts
    if (challengeMode) {
      challengeTimeLeft -= dt;
      if (challengeTimeLeft <= 0) {
        challengeAttempts--;
        tone(200, 0.22, 'sawtooth', 0.06, 110);
        if (challengeAttempts <= 0) {
          state = 'defeat';
          defeatReason.textContent = 'Challenge Failed — Out of time and attempts!';
          showMenu('defeat');
          return;
        }
        startLevel(currentLevelIdx, true);
        return;
      }
    }

    // Heating / cooling on selected strip with procedural audio feedback
    sfxCooldown = Math.max(0, sfxCooldown - dt);
    warnCooldown = Math.max(0, warnCooldown - dt);
    if (selectedIdx < strips.length) {
      const s = strips[selectedIdx];
      const wasOk = isStripCorrect(s);
      const speedFactor = Math.max(0.15, 1 - s.hardening / 115);
      const rate = 68 * speedFactor;
      if (keys['KeyW'] || keys['ArrowUp']) {
        s.temp = Math.min(200, s.temp + rate * dt);
        if (sfxCooldown <= 0) { tone(190 + s.temp, 0.06, 'sine', 0.025, 220 + s.temp); sfxCooldown = 0.14; }
      }
      if (keys['KeyS'] || keys['ArrowDown']) {
        s.temp = Math.max(0, s.temp - rate * dt);
        if (sfxCooldown <= 0) { tone(360 - s.temp * 0.5, 0.06, 'sine', 0.02, 260); sfxCooldown = 0.16; }
      }
      // Circuit activation chime when entering target tolerance
      if (!wasOk && isStripCorrect(s)) {
        tone(587.33, 0.12, 'triangle', 0.07, 880);
        spawnSparks(s.x + s.len, s.y, '#34d399', 10);
      }
    }
    // Warning beep when hardening reaches critical (>=75%)
    if (level.hasResin && warnCooldown <= 0 && strips.some((s) => s.hardening >= 75)) {
      tone(280, 0.14, 'square', 0.03, 210);
      warnCooldown = 1.4;
    }

    // Update bimetallic strip bending scaled by differential expansion (Δα)
    for (const s of strips) {
      const [topKey, botKey] = METAL_PAIRS[s.pairIdx || 0];
      const deltaAlpha = Math.abs(METALS[topKey].alpha - METALS[botKey].alpha);
      const expansionFactor = deltaAlpha / 7.0; // Brass/Steel normalized to 1.0
      const targetBend = ((s.temp - 20) / 140) * 52 * Math.min(1.6, Math.max(0.6, expansionFactor));
      s.bendDeg += (targetBend - s.bendDeg) * Math.min(1, dt * 8);
    }

    // Resin hazards in Level 2
    if (level.hasResin) {
      resinTimer -= dt;
      if (resinTimer <= 0) {
        resinTimer = 1.35 + Math.random() * 0.9;
        const target = strips[Math.floor(Math.random() * strips.length)];
        resinDrops.push({
          x: target.x + 50 + Math.random() * (target.len - 60),
          y: 78,
          vy: 150 + Math.random() * 70,
          r: 8,
        });
      }

      for (let i = resinDrops.length - 1; i >= 0; i--) {
        const d = resinDrops[i];
        d.y += d.vy * dt;
        let hit = false;

        // 1. Accurate collision against curved bimetallic strips (quadratic Bezier sampling)
        for (const s of strips) {
          const rad = (s.bendDeg * Math.PI) / 180;
          const expandedLen = s.len * (1 + Math.max(0, (s.temp - 20) / 200) * 0.08);
          const endX = s.x + Math.cos(-rad * 0.45) * expandedLen;
          const endY = s.y + Math.sin(-rad * 0.45) * expandedLen;
          const midX = s.x + expandedLen * 0.5;
          const midY = s.y - Math.sin(rad) * 44;

          for (let step = 0; step <= 10; step++) {
            const t = step / 10;
            const omt = 1 - t;
            const px = omt * omt * s.x + 2 * omt * t * midX + t * t * endX;
            const py = omt * omt * s.y + 2 * omt * t * midY + t * t * endY;
            if (Math.hypot(d.x - px, d.y - py) < d.r + 12) {
              s.hardening = Math.min(100, s.hardening + 25);
              spawnSparks(px, py, '#d97706', 10);
              tone(180, 0.12, 'sawtooth', 0.05, 110);
              hit = true;
              if (s.hardening >= 100) {
                state = 'defeat';
                defeatReason.textContent = `${s.name} permanently hardened by amber resin (100%).`;
                showMenu('defeat');
                return;
              }
              break;
            }
          }
          if (hit) break;
        }

        // 2. Collision against Mirror M1 & Light Sensor/Emitter housings
        if (!hit && Math.hypot(d.x - mirror.x, d.y - mirror.y) < d.r + 42) {
          spawnSparks(d.x, d.y, '#9be2ff', 8);
          tone(520, 0.07, 'triangle', 0.04, 340);
          hit = true;
        }
        if (!hit && Math.hypot(d.x - level.sensor.x, d.y - level.sensor.y) < d.r + 24) {
          spawnSparks(d.x, d.y, '#ffd166', 8);
          hit = true;
        }

        if (hit || d.y > H + 20) resinDrops.splice(i, 1);
      }
    }

    updateHUD();

    // Persistent Game Stats
  const statsKey = 'amber_bimetallic_stats_v1';
  let stats = { completed: [], totalScore: 0, accSum: 0, runs: 0, bestTime: null };
  try {
    const saved = JSON.parse(localStorage.getItem(statsKey));
    if (saved) stats = { ...stats, ...saved };
  } catch {}
  function saveStats() {
    try { localStorage.setItem(statsKey, JSON.stringify(stats)); } catch {}
  }
  function renderStats() {
    document.getElementById('stat-levels').textContent = `${stats.completed.length} / ${LEVELS.length}`;
    document.getElementById('stat-score').textContent = String(stats.totalScore);
    const avg = stats.runs > 0 ? Math.round(stats.accSum / stats.runs) : 0;
    document.getElementById('stat-accuracy').textContent = `${avg}%`;
    document.getElementById('stat-best-time').textContent = stats.bestTime !== null ? `${stats.bestTime.toFixed(1)}s` : '--';
  }

  // Victory check
    const allStripsOk = strips.every(isStripCorrect);
    if (allStripsOk && isMirrorAligned()) {
      state = 'victory';
      tone(523.25, 0.18, 'triangle', 0.08);
      setTimeout(() => tone(659.25, 0.22, 'triangle', 0.08), 110);
      setTimeout(() => tone(783.99, 0.35, 'triangle', 0.09), 220);
      spawnSparks(level.sensor.x, level.sensor.y, '#34d399', 26);
      victoryLevelName.textContent = `${level.badge} — Complete`;
      victoryTime.textContent = `${elapsed.toFixed(1)}s`;
      btnNextLevel.style.display = currentLevelIdx < LEVELS.length - 1 ? 'block' : 'none';
      showMenu('victory');
    }
  }

  function draw() {
    // Warm fossilized amber background
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.35, 60, W * 0.5, H * 0.5, W * 0.72);
    bg.addColorStop(0, '#2a1d10');
    bg.addColorStop(1, '#0e0a06');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle blueprint grid
    ctx.strokeStyle = 'rgba(245, 179, 66, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // Ambient floating amber dust motes
    const tSec = performance.now() * 0.001;
    for (const m of dustMotes) {
      const alpha = 0.14 + 0.14 * Math.sin(tSec * 2 + m.phase);
      ctx.fillStyle = `rgba(255, 209, 102, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!level) return;

    const aligned = isMirrorAligned();

    // Circuit lines connecting mechanisms
    ctx.save();
    ctx.strokeStyle = strips.every(isStripCorrect) && aligned ? '#34d399' : 'rgba(245, 179, 66, 0.28)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(level.sensor.x, level.sensor.y);
    ctx.lineTo(level.sensor.x, 620);
    ctx.lineTo(250, 620);
    ctx.lineTo(250, strips[0].y);
    ctx.stroke();
    ctx.restore();

    // Optical light beam from emitter -> mirror -> sensor (or deflected)
    ctx.save();
    const em = level.emitter;
    const mir = mirror;
    const sen = level.sensor;
    ctx.strokeStyle = aligned ? '#34d399' : '#ffd166';
    ctx.shadowColor = aligned ? '#34d399' : '#f59e0b';
    ctx.shadowBlur = 16;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(em.x, em.y);
    ctx.lineTo(mir.x, mir.y);
    if (aligned) {
      ctx.lineTo(sen.x, sen.y);
    } else {
      const rad = (mir.angle * Math.PI) / 180;
      const dx = Math.cos(rad * 2) * 320;
      const dy = Math.sin(rad * 2) * 320;
      ctx.lineTo(mir.x + dx, mir.y + dy);
    }
    ctx.stroke();
    ctx.restore();

    // Emitter housing
    ctx.save();
    ctx.fillStyle = '#241a10';
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(em.x, em.y, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = '700 10px sans-serif';
    ctx.fillStyle = '#ffd166';
    ctx.textAlign = 'center';
    ctx.fillText('LIGHT SOURCE', em.x, em.y + 34);
    ctx.restore();

    // Mirror M1
    const mirSel = selectedIdx === strips.length;
    ctx.save();
    ctx.translate(mir.x, mir.y);
    if (mirSel) {
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.8)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.rotate(((mir.angle - 90) * Math.PI) / 180);
    ctx.strokeStyle = aligned ? '#34d399' : '#9be2ff';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-42, 0);
    ctx.lineTo(42, 0);
    ctx.stroke();
    ctx.restore();

    ctx.font = '700 11px sans-serif';
    ctx.fillStyle = aligned ? '#34d399' : '#ffd166';
    ctx.textAlign = 'center';
    ctx.fillText(`MIRROR ${mir.name} (${((mir.angle % 360) + 360) % 360}°)`, mir.x, mir.y - 62);

    // Sensor / Latch 2
    ctx.save();
    ctx.fillStyle = aligned ? 'rgba(52, 211, 153, 0.25)' : '#1e160d';
    ctx.strokeStyle = aligned ? '#34d399' : '#f59e0b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(sen.x, sen.y, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = '700 10px sans-serif';
    ctx.fillStyle = aligned ? '#6ee7b7' : '#ffd166';
    ctx.textAlign = 'center';
    ctx.fillText(aligned ? 'LATCH ACTIVE' : 'LIGHT SENSOR', sen.x, sen.y + 42);
    ctx.restore();

    // Draw Bimetallic Strips
    strips.forEach((s, i) => {
      const sel = i === selectedIdx;
      const ok = isStripCorrect(s);
      // Realistic visual thermal elongation + bending
      const rad = (s.bendDeg * Math.PI) / 180;
      const expandedLen = s.len * (1 + Math.max(0, (s.temp - 20) / 200) * 0.08);
      const endX = s.x + Math.cos(-rad * 0.45) * expandedLen;
      const endY = s.y + Math.sin(-rad * 0.45) * expandedLen;
      const midX = s.x + expandedLen * 0.5;
      const midY = s.y - Math.sin(rad) * 44;

      // Bonded top/bottom metal curved layers using real metal colors
      const [topKey, botKey] = METAL_PAIRS[s.pairIdx || 0];
      const mTop = METALS[topKey];
      const mBot = METALS[botKey];
      const deltaAlpha = Math.abs(mTop.alpha - mBot.alpha).toFixed(1);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineWidth = 10;
      ctx.strokeStyle = mTop.color;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - 5);
      ctx.quadraticCurveTo(midX, midY - 5, endX, endY - 5);
      ctx.stroke();

      ctx.strokeStyle = mBot.color;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y + 5);
      ctx.quadraticCurveTo(midX, midY + 5, endX, endY + 5);
      ctx.stroke();

      // Hardening crust overlay
      if (s.hardening > 0) {
        ctx.strokeStyle = `rgba(217, 119, 6, ${0.25 + (s.hardening / 100) * 0.65})`;
        ctx.lineWidth = 22;
        ctx.beginPath();
        ctx.moveTo(s.x + 20, s.y);
        ctx.quadraticCurveTo(midX, midY, endX - 20, endY);
        ctx.stroke();
      }
      ctx.restore();

      // Anchor clamp
      ctx.save();
      if (sel) {
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.85)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 24, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = '#241a10';
      ctx.strokeStyle = ok ? '#34d399' : '#d4a03a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 11px sans-serif';
      ctx.fillStyle = ok ? '#6ee7b7' : '#ffd166';
      ctx.textAlign = 'left';
      ctx.fillText(`${s.name} [${mTop.name}/${mBot.name} Δα ${deltaAlpha}]: ${Math.round(s.temp)}°C / ${s.target}°C ±${s.tol}°`, s.x, s.y + 38);
      ctx.restore();

      // Target latch pad near optimal bend
      const tRad = (((s.target - 20) / 140) * 52 * Math.PI) / 180;
      const lx = s.x + Math.cos(-tRad * 0.45) * s.len;
      const ly = s.y + Math.sin(-tRad * 0.45) * s.len;
      ctx.save();
      ctx.fillStyle = ok ? '#34d399' : 'rgba(245, 179, 66, 0.25)';
      ctx.strokeStyle = ok ? '#6ee7b7' : '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(lx, ly, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    });

    // Resin drops (Level 2)
    for (const d of resinDrops) {
      ctx.save();
      ctx.fillStyle = '#f59e0b';
      ctx.shadowColor = '#d97706';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Sparks
    for (const p of sparks) {
      ctx.globalAlpha = Math.max(0, p.life / 0.75);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Animated Temperature Gauge with Target Zone Arc
    drawTempGauge();

    // Interactive Tutorial Banner (Level 1 only)
    if (state === 'playing' && currentLevelIdx === 0 && !challengeMode) {
      drawTutorialBanner();
    }

    // Challenge Mode HUD badge
    if (state === 'playing' && challengeMode) {
      ctx.save();
      ctx.fillStyle = 'rgba(24, 15, 10, 0.9)';
      ctx.strokeStyle = challengeTimeLeft < 12 ? '#ef4444' : '#f59e0b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(28, H - 62, 310, 42, 10);
      ctx.fill();
      ctx.stroke();
      ctx.font = '700 13px sans-serif';
      ctx.fillStyle = challengeTimeLeft < 12 ? '#f87171' : '#ffd166';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`⏱ ${Math.ceil(challengeTimeLeft)}s   ·   ♥ ${challengeAttempts} Attempts Left`, 44, H - 41);
      ctx.restore();
    }
  }

  function drawTutorialBanner() {
    let stepText = 'STEP 1/3: Hold [W / ↑] to heat Strip A into the green zone (120°C ±8°C).';
    if (isStripCorrect(strips[0]) && selectedIdx !== strips.length && !isMirrorAligned()) {
      stepText = 'STEP 2/3: Nice! Press [D] or click Mirror M1 to select it.';
    } else if (isStripCorrect(strips[0]) && !isMirrorAligned()) {
      stepText = 'STEP 3/3: Press [Space / E] or click Mirror M1 to rotate it to 45°!';
    }
    ctx.save();
    ctx.fillStyle = 'rgba(18, 13, 8, 0.88)';
    ctx.strokeStyle = 'rgba(245, 179, 66, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(28, H - 62, 620, 42, 10);
    ctx.fill();
    ctx.stroke();
    ctx.font = '700 13px sans-serif';
    ctx.fillStyle = '#ffd166';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`💡 ${stepText}`, 44, H - 41);
    ctx.restore();
  }

  function drawTempGauge() {
    const activeStrip = strips[Math.min(selectedIdx, strips.length - 1)];
    if (!activeStrip) return;
    const gx = 1070;
    const gy = 635;
    const r = 68;
    const startA = Math.PI;
    const endA = Math.PI * 2;
    const toAngle = (t) => startA + (Math.max(0, Math.min(200, t)) / 200) * Math.PI;

    ctx.save();
    // Dial backdrop
    ctx.fillStyle = 'rgba(18, 13, 8, 0.85)';
    ctx.strokeStyle = 'rgba(245, 179, 66, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(gx, gy, r + 14, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Base track arc
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(gx, gy, r, startA, endA);
    ctx.stroke();

    // Target tolerance arc (bright emerald green)
    const tLow = toAngle(activeStrip.target - activeStrip.tol);
    const tHigh = toAngle(activeStrip.target + activeStrip.tol);
    ctx.strokeStyle = '#34d399';
    ctx.shadowColor = '#34d399';
    ctx.shadowBlur = 10;
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(gx, gy, r, tLow, tHigh);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Animated needle
    const nAngle = toAngle(activeStrip.temp);
    const ok = isStripCorrect(activeStrip);
    const cold = activeStrip.temp < activeStrip.target - activeStrip.tol;
    const nColor = ok ? '#34d399' : cold ? '#38bdf8' : '#f97316';
    ctx.strokeStyle = nColor;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    ctx.lineTo(gx + Math.cos(nAngle) * (r - 6), gy + Math.sin(nAngle) * (r - 6));
    ctx.stroke();

    // Pivot cap
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(gx, gy, 6, 0, Math.PI * 2);
    ctx.fill();

    // Labels
    ctx.font = '700 13px sans-serif';
    ctx.fillStyle = nColor;
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(activeStrip.temp)}°C`, gx, gy - 22);
    ctx.font = '700 9px sans-serif';
    ctx.fillStyle = '#b8a88a';
    ctx.fillText(`${activeStrip.name} · TARGET ${activeStrip.target}°C ±${activeStrip.tol}°`, gx, gy + 16);
    ctx.restore();
  }

  function loop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    step(dt);
    draw();
    requestAnimationFrame(loop);
  }

  // Rotate mirror by 45 degrees
  function rotateMirror() {
    if (!mirror) return;
    mirror.angle = (mirror.angle + 45) % 360;
    tone(isMirrorAligned() ? 660 : 380, 0.09, 'triangle', 0.07);
    if (isMirrorAligned()) spawnSparks(mirror.x, mirror.y, '#34d399', 12);
    updateHUD();
  }

  // Controls
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) && state === 'playing') {
      e.preventDefault();
    }
    if (e.code === 'Escape' && (state === 'playing' || state === 'paused')) {
      if (state === 'playing') { state = 'paused'; showMenu('pause'); }
      else { state = 'playing'; showMenu(null); }
      return;
    }
    if (state !== 'playing') return;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
      selectedIdx = (selectedIdx - 1 + strips.length + 1) % (strips.length + 1);
      updateHUD();
    } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
      selectedIdx = (selectedIdx + 1) % (strips.length + 1);
      updateHUD();
    } else if (e.code === 'Space' || e.code === 'KeyE') {
      rotateMirror();
    } else if (e.code === 'KeyM' && selectedIdx < strips.length) {
      strips[selectedIdx].pairIdx = ((strips[selectedIdx].pairIdx || 0) + 1) % METAL_PAIRS.length;
      tone(520, 0.07, 'sine', 0.06);
      updateHUD();
    } else if (e.code === 'KeyR') {
      startLevel(currentLevelIdx);
    }
  });

  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { keys = {}; });

  canvas.addEventListener('click', (e) => {
    if (state !== 'playing') return;
    const rect = canvas.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * W;
    const my = ((e.clientY - rect.top) / rect.height) * H;
    if (Math.hypot(mx - mirror.x, my - mirror.y) < 58) {
      selectedIdx = strips.length;
      rotateMirror();
      return;
    }
    strips.forEach((s, i) => {
      if (mx >= s.x - 20 && mx <= s.x + s.len + 20 && Math.abs(my - s.y) < 38) {
        selectedIdx = i;
        tone(440, 0.06, 'sine', 0.05);
        updateHUD();
      }
    });
  });

  // Menu button bindings
  document.getElementById('btn-start').addEventListener('click', () => startLevel(0, false));
  document.getElementById('btn-challenge').addEventListener('click', () => {
    challengeAttempts = 3;
    startLevel(0, true);
  });
  document.getElementById('btn-level-select').addEventListener('click', () => showMenu('levels'));
  document.getElementById('btn-stats').addEventListener('click', () => { renderStats(); showMenu('stats'); });
  document.getElementById('btn-instructions').addEventListener('click', () => showMenu('instructions'));
  document.getElementById('btn-controls').addEventListener('click', () => showMenu('controls'));
  document.getElementById('btn-credits').addEventListener('click', () => showMenu('credits'));
  document.getElementById('btn-play-l1').addEventListener('click', () => startLevel(0));
  document.getElementById('btn-play-l2').addEventListener('click', () => startLevel(1));
  document.querySelectorAll('.back-to-menu').forEach((b) => b.addEventListener('click', () => showMenu('main')));
  document.getElementById('btn-resume').addEventListener('click', () => { state = 'playing'; showMenu(null); });
  document.getElementById('btn-restart-hud').addEventListener('click', () => startLevel(currentLevelIdx));
  document.getElementById('btn-restart-pause').addEventListener('click', () => startLevel(currentLevelIdx));
  document.getElementById('btn-restart-defeat').addEventListener('click', () => startLevel(currentLevelIdx));
  document.getElementById('btn-replay').addEventListener('click', () => startLevel(currentLevelIdx));
  document.getElementById('btn-next-level').addEventListener('click', () => startLevel(Math.min(LEVELS.length - 1, currentLevelIdx + 1)));
  document.getElementById('btn-pause-hud').addEventListener('click', () => { state = 'paused'; showMenu('pause'); });
  const goMain = () => { state = 'menu'; hud.classList.add('hidden'); showMenu('main'); };
  document.getElementById('btn-menu-pause').addEventListener('click', goMain);
  document.getElementById('btn-menu-victory').addEventListener('click', goMain);
  document.getElementById('btn-menu-defeat').addEventListener('click', goMain);
  btnMute.addEventListener('click', () => {
    muted = !muted;
    btnMute.textContent = muted ? '🔇' : '🔊';
    if (bgmGain) bgmGain.gain.value = muted ? 0 : 0.018;
  });

  // Boot
  requestAnimationFrame(loop);
})();

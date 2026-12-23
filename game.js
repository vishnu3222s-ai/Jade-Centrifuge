(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const controls = {
    selected: document.getElementById("selectedDrum"),
    turns: document.getElementById("turnCount"),
    levelNumber: document.getElementById("levelNumber"),
    levelName: document.getElementById("levelName"),
    levelDescription: document.getElementById("levelDescription"),
    levelSeal: document.getElementById("levelSeal"),
    panelNumber: document.querySelector(".panel-number"),
    bridgeText: document.getElementById("bridgeText"),
    bridgeFill: document.getElementById("bridgeFill"),
    bridgeHint: document.getElementById("bridgeHint"),
    stressText: document.getElementById("stressText"),
    stressFill: document.getElementById("stressFill"),
    buttons: [...document.querySelectorAll(".drum-button")],
    selector: document.querySelector(".drum-selector"),
    sound: document.getElementById("soundToggle")
  };

  const TAU = Math.PI * 2;
  const COLORS = {
    paper: "#e4dcc1", muted: "#a9b69f", jade: "#9bc792", light: "#d5e6b5",
    deep: "#193d32", gold: "#d0b476", darkGold: "#80683f", stone: "#766f5f"
  };
  const levels = [
    {
      name: "The Quiet Current",
      description: "Turn each density drum until the stones meet at the north gate. Build an alternating-polarity bridge to the collector.",
      divisions: 8, sequence: [1, -1, 1], starts: [2, 5, 1],
      decoys: [[0, 5], [2, 7], [3, 6]], stressLimit: 3, weightStart: 2
    },
    {
      name: "The Emperor's Measure",
      description: "Four drums, a tighter cadence. Align the polarity stones in sequence before the cracked counterweight completes its circuit.",
      divisions: 10, sequence: [1, -1, 1, -1], starts: [3, 8, 1, 6],
      decoys: [[0, 6, 9], [2, 4, 7], [3, 5, 8], [0, 2, 9]],
      stressLimit: 3, weightStart: 1
    }
  ];

  let state;
  let levelIndex = 0;
  let selected = 0;
  let soundOn = true;
  let audioContext = null;
  let lastTime = 0;
  let particles = [];
  let board = { w: 1000, h: 727, cx: 500, cy: 350, radii: [] };
  let size = { w: 1000, h: 727, dpr: 1 };
  let pointer = { x: 0, y: 0, down: false };

  function makeLevel(index) {
    const config = levels[index];
    state = {
      rings: config.sequence.map((polarity, i) => ({
        polarity,
        divisions: config.divisions,
        phase: 0,
        targetPhase: 0,
        baseSlot: config.starts[i],
        decoys: config.decoys[i],
        wobble: 0,
        wobbleVelocity: 0,
        highlight: 0
      })),
      turns: 0,
      strain: 0,
      weightIndex: config.weightStart,
      weightAngle: slotAngle(config.weightStart, config.divisions),
      weightTarget: slotAngle(config.weightStart, config.divisions),
      gameStatus: "playing",
      bridgeCount: 0,
      particles: [],
      message: "",
      messageTimer: 0,
      tick: 0
    };
    selected = 0;
    syncControls();
  }

  function slotAngle(slot, divisions) {
    return -Math.PI / 2 + slot * TAU / divisions;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!rect.width || !rect.height) return;
    size = { w: rect.width, h: rect.height, dpr };
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scale = Math.min(rect.width / 1000, rect.height / 727);
    board = {
      w: rect.width,
      h: rect.height,
      scale,
      cx: rect.width / 2,
      cy: rect.height * (rect.width < 600 ? .48 : .48),
      radii: state.rings.map((_, i) => 83 + i * 68)
    };
  }

  function syncControls() {
    const config = levels[levelIndex];
    controls.selected.textContent = ["INNER", "MIDDLE", "OUTER", "RIM"][selected];
    controls.turns.textContent = String(state.turns).padStart(2, "0");
    controls.levelNumber.textContent = String(levelIndex + 1).padStart(2, "0");
    controls.levelName.textContent = config.name;
    controls.levelDescription.textContent = config.description;
    controls.levelSeal.textContent = ["I", "II"][levelIndex];
    controls.panelNumber.textContent = `${String(levelIndex + 1).padStart(2, "0")} / 02`;
    controls.selector.classList.toggle("has-four", state.rings.length === 4);
    controls.buttons.forEach((button, i) => {
      button.classList.toggle("active", i === selected);
      button.setAttribute("aria-pressed", i === selected ? "true" : "false");
      button.hidden = i >= state.rings.length;
    });
    updateReadout();
    resize();
  }

  function updateReadout() {
    if (!state) return;
    const fullBridge = state.bridgeCount === state.rings.length;
    controls.bridgeText.textContent = fullBridge ? "STABLE" : state.bridgeCount ? `${state.bridgeCount} / ${state.rings.length} LINKS` : "UNFORMED";
    controls.bridgeFill.style.width = `${Math.round(state.bridgeCount / state.rings.length * 100)}%`;
    controls.bridgeHint.textContent = fullBridge
      ? "The bridge is stable. The collector is receiving the jade."
      : "Opposite jade polarities must touch at every drum.";
    controls.stressText.textContent = `${state.strain} / ${levels[levelIndex].stressLimit}`;
    controls.stressFill.style.width = `${state.strain / levels[levelIndex].stressLimit * 100}%`;
  }

  function selectDrum(index) {
    if (state.gameStatus !== "playing" || index < 0 || index >= state.rings.length) return;
    selected = index;
    syncControls();
    playTone(340, .04, "sine", .025);
  }

  function rotate(direction) {
    if (state.gameStatus !== "playing") return;
    const ring = state.rings[selected];
    const step = TAU / ring.divisions;
    ring.targetPhase += direction * step;
    ring.highlight = 1;
    ring.wobbleVelocity += direction * .11;
    state.turns += 1;
    state.weightIndex = (state.weightIndex + 1) % levels[levelIndex].divisions;
    state.weightTarget = slotAngle(state.weightIndex, levels[levelIndex].divisions);
    state.tick += 1;
    evaluateBridge();
    if (state.weightIndex === 0 && state.bridgeCount !== state.rings.length) {
      state.strain += 1;
      state.message = "THE COUNTERWEIGHT STRIKES";
      state.messageTimer = 1.2;
      burst(board.cx + Math.cos(-Math.PI / 2) * (board.radii[board.radii.length - 1] + 45) * board.scale,
        board.cy + Math.sin(-Math.PI / 2) * (board.radii[board.radii.length - 1] + 45) * board.scale, "#d8aa71", 12);
      playTone(115, .24, "triangle", .045);
      if (state.strain >= levels[levelIndex].stressLimit) {
        state.gameStatus = "lost";
        state.message = "THE STONE HAS CRACKED";
      }
    } else {
      playTone(direction > 0 ? 240 : 205, .08, "triangle", .035);
    }
    if (state.gameStatus === "playing" && state.bridgeCount === state.rings.length) {
      state.gameStatus = "won";
      state.message = levelIndex === 0 ? "BRIDGE STABILIZED" : "THE GARDEN IS IN BALANCE";
      state.messageTimer = 100;
      burst(board.cx, board.cy - (board.radii[board.radii.length - 1] + 25) * board.scale, "#d4c38f", 42);
      playVictory();
    }
    syncControls();
  }

  function evaluateBridge() {
    const gate = -Math.PI / 2;
    let linked = 0;
    let prior = 0;
    for (let i = 0; i < state.rings.length; i++) {
      const ring = state.rings[i];
      const angle = slotAngle(ring.baseSlot, ring.divisions) + ring.targetPhase;
      const delta = Math.atan2(Math.sin(angle - gate), Math.cos(angle - gate));
      const aligned = Math.abs(delta) < .02;
      if (!aligned) break;
      if (i > 0 && prior === ring.polarity) break;
      prior = ring.polarity;
      linked += 1;
    }
    state.bridgeCount = linked;
  }

  function restart() {
    makeLevel(levelIndex);
    particles = [];
    playTone(300, .09, "sine", .025);
  }

  function nextLevel() {
    if (levelIndex === 0) {
      levelIndex = 1;
      makeLevel(levelIndex);
      particles = [];
      playTone(440, .12, "sine", .04);
    } else {
      levelIndex = 0;
      makeLevel(levelIndex);
    }
  }

  function playTone(frequency, duration, type, volume) {
    if (!soundOn) return;
    try {
      audioContext = audioContext || new (window.AudioContext || window.webkitAudioContext)();
      if (audioContext.state === "suspended") audioContext.resume();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
      gain.gain.setValueAtTime(volume, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + duration);
    } catch (error) {
      console.warn("Audio playback is unavailable.", error);
    }
  }

  function playVictory() {
    playTone(523, .17, "sine", .035);
    window.setTimeout(() => playTone(659, .2, "sine", .03), 100);
    window.setTimeout(() => playTone(784, .34, "sine", .035), 220);
  }

  function burst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 25 + Math.random() * 100;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
        life: .65 + Math.random() * .8, maxLife: .65 + Math.random() * .8, size: 1 + Math.random() * 3, color });
    }
  }

  function update(dt) {
    if (!state) return;
    state.rings.forEach(ring => {
      ring.phase += (ring.targetPhase - ring.phase) * Math.min(1, dt * 8);
      ring.wobbleVelocity += -ring.wobble * 15 * dt;
      ring.wobbleVelocity *= Math.pow(.045, dt);
      ring.wobble += ring.wobbleVelocity * dt;
      ring.highlight = Math.max(0, ring.highlight - dt * 1.3);
    });
    const weightDiff = Math.atan2(Math.sin(state.weightTarget - state.weightAngle), Math.cos(state.weightTarget - state.weightAngle));
    state.weightAngle += weightDiff * Math.min(1, dt * 5);
    if (state.messageTimer > 0) state.messageTimer -= dt;
    particles = particles.filter(p => p.life > 0);
    particles.forEach(p => {
      p.life -= dt;
      p.vy += 70 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    });
  }

  function draw() {
    const { w, h, cx, cy, radii } = board;
    ctx.clearRect(0, 0, w, h);
    drawGarden(w, h);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(board.scale, board.scale);
    drawCompass(Math.min(1000, 727) * .45);
    drawDrums(radii);
    drawCore(radii[0]);
    drawTargetGate(radii[radii.length - 1]);
    drawCounterweight(radii[radii.length - 1]);
    ctx.restore();
    drawParticles();
    drawOverlay(w, h);
  }

  function drawGarden(w, h) {
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, "#203d31");
    gradient.addColorStop(.5, "#152f29");
    gradient.addColorStop(1, "#0e2925");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * .5, h * .47, 10, w * .5, h * .47, h * .58);
    glow.addColorStop(0, "rgba(110,145,95,.2)");
    glow.addColorStop(1, "rgba(13,31,26,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    drawGardenFoliage(w, h);
    ctx.strokeStyle = "rgba(218,198,144,.08)";
    ctx.lineWidth = 1;
    for (let i = -h; i < w; i += 62) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke();
    }
    ctx.fillStyle = "rgba(8,25,21,.29)";
    ctx.fillRect(0, h * .83, w, h * .17);
    ctx.strokeStyle = "rgba(212,192,139,.23)";
    ctx.beginPath(); ctx.moveTo(0, h * .83); ctx.lineTo(w, h * .83); ctx.stroke();
    drawStonePavers(w, h);
    drawLotus(w * .11, h * .72, .75);
    drawLotus(w * .88, h * .29, .55);
    drawLotus(w * .91, h * .7, .42);
  }

  function drawGardenFoliage(w, h) {
    const sprigs = [
      [18, 30, 1.1], [70, 110, .8], [w - 30, 55, 1], [w - 100, 84, .75],
      [20, h - 120, .82], [w - 32, h - 115, .9], [w * .2, 20, .58], [w * .78, h - 75, .7]
    ];
    sprigs.forEach(([x, y, scale]) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.strokeStyle = "rgba(137,174,119,.3)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, 38); ctx.quadraticCurveTo(8, 6, 27, -15); ctx.stroke();
      for (let i = 0; i < 6; i++) {
        const yy = 26 - i * 7;
        const direction = i % 2 ? -1 : 1;
        ctx.fillStyle = "rgba(118,159,108,.24)";
        ctx.beginPath();
        ctx.ellipse(direction * (7 + i), yy, 12, 4, direction * -.4, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    });
  }

  function drawStonePavers(w, h) {
    ctx.save();
    ctx.translate(w * .5, h * .91);
    ctx.strokeStyle = "rgba(205,195,166,.11)";
    ctx.lineWidth = 1;
    for (let row = 0; row < 3; row++) {
      const y = row * 22;
      const width = w * (.49 + row * .13);
      ctx.beginPath(); ctx.moveTo(-width / 2, y); ctx.lineTo(width / 2, y); ctx.stroke();
      for (let x = -width / 2; x < width / 2; x += 53) {
        ctx.beginPath(); ctx.moveTo(x + ((row % 2) * 25), y); ctx.lineTo(x + ((row % 2) * 25), y + 22); ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawLotus(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = "rgba(111,157,117,.53)";
    ctx.beginPath(); ctx.ellipse(0, 0, 25, 8, -.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(190,205,158,.22)";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(16, -5); ctx.stroke();
    ctx.restore();
  }

  function drawCompass(radius) {
    ctx.save();
    ctx.strokeStyle = "rgba(220,198,141,.13)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 32; i++) {
      const angle = i * TAU / 32 - Math.PI / 2;
      const inner = radius - (i % 4 === 0 ? 10 : 4);
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawDrums(radii) {
    state.rings.forEach((ring, ringIndex) => {
      const r = radii[ringIndex];
      const thickness = Math.max(34, 47 - ringIndex * 3);
      const selectedRing = selected === ringIndex;
      const wobble = ring.wobble;
      ctx.save();
      ctx.rotate(ring.phase + wobble);
      ctx.shadowColor = selectedRing ? "rgba(190,218,156,.22)" : "rgba(0,0,0,.25)";
      ctx.shadowBlur = selectedRing ? 16 : 8;
      const metal = ctx.createLinearGradient(-r, -r, r, r);
      metal.addColorStop(0, "#6c6144");
      metal.addColorStop(.24, "#a58b59");
      metal.addColorStop(.49, "#66583d");
      metal.addColorStop(.72, "#bd9e64");
      metal.addColorStop(1, "#5e5139");
      ctx.beginPath();
      ctx.arc(0, 0, r + thickness / 2, 0, TAU);
      ctx.arc(0, 0, r - thickness / 2, TAU, 0, true);
      ctx.closePath();
      ctx.fillStyle = metal;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = selectedRing ? "rgba(226,220,174,.85)" : "rgba(224,195,125,.53)";
      ctx.lineWidth = selectedRing ? 2 : 1;
      ctx.beginPath(); ctx.arc(0, 0, r + thickness / 2, 0, TAU); ctx.stroke();
      ctx.strokeStyle = "rgba(37,44,32,.78)";
      ctx.beginPath(); ctx.arc(0, 0, r - thickness / 2, 0, TAU); ctx.stroke();
      drawRingTeeth(r, thickness, ring.divisions);
      drawSlotMarkers(r, thickness, ring.divisions, ringIndex);
      drawOre(r, thickness, ring, ringIndex);
      ctx.restore();
    });
  }

  function drawRingTeeth(r, thickness, divisions) {
    ctx.fillStyle = "rgba(54,48,34,.76)";
    const teeth = divisions * 2;
    for (let i = 0; i < teeth; i++) {
      const angle = i * TAU / teeth;
      ctx.save();
      ctx.rotate(angle);
      ctx.fillRect(r - 2, -2.2, thickness + 5, 4.4);
      ctx.restore();
    }
  }

  function drawSlotMarkers(r, thickness, divisions, ringIndex) {
    for (let i = 0; i < divisions; i++) {
      const angle = i * TAU / divisions;
      const inner = r - thickness * .34;
      const outer = r + thickness * .34;
      ctx.strokeStyle = i === 0 ? "rgba(244,219,157,.92)" : "rgba(42,49,35,.54)";
      ctx.lineWidth = i === 0 ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
      ctx.stroke();
    }
    if (selected === ringIndex) {
      ctx.strokeStyle = "rgba(213,232,177,.38)";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
    }
  }

  function drawOre(r, thickness, ring, ringIndex) {
    const positions = [ring.baseSlot, ...ring.decoys];
    positions.forEach((slot, index) => {
      const angle = slot * TAU / ring.divisions + ring.phase + ring.wobble - Math.PI / 2;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const isPrimary = index === 0;
      drawJadeStone(x, y, isPrimary ? 15 : 10, isPrimary ? ring.polarity : (slot % 2 ? 1 : -1), isPrimary, ringIndex);
    });
  }

  function drawJadeStone(x, y, radius, polarity, primary, ringIndex) {
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = primary ? "rgba(152,218,158,.53)" : "rgba(106,163,126,.25)";
    ctx.shadowBlur = primary ? 11 : 4;
    const jade = ctx.createRadialGradient(-radius * .35, -radius * .4, 1, 0, 0, radius * 1.3);
    jade.addColorStop(0, primary ? "#d2e8b3" : "#b4d2a4");
    jade.addColorStop(.42, primary ? "#75b587" : "#548c70");
    jade.addColorStop(1, "#204c42");
    ctx.fillStyle = jade;
    ctx.beginPath();
    ctx.moveTo(-radius * .83, -radius * .23);
    ctx.quadraticCurveTo(-radius * .46, -radius * 1.15, radius * .42, -radius * .72);
    ctx.quadraticCurveTo(radius * 1.14, -.1 * radius, radius * .64, radius * .72);
    ctx.quadraticCurveTo(-radius * .2, radius * 1.05, -radius * .83, radius * .37);
    ctx.quadraticCurveTo(-radius * 1.1, 0, -radius * .83, -radius * .23);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = primary ? "rgba(226,237,182,.76)" : "rgba(185,218,166,.48)";
    ctx.lineWidth = primary ? 1.4 : 1;
    ctx.stroke();
    ctx.strokeStyle = "rgba(230,239,191,.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-radius * .35, -radius * .28);
    ctx.quadraticCurveTo(radius * .04, -radius * .62, radius * .4, -radius * .27);
    ctx.stroke();
    ctx.fillStyle = polarity > 0 ? "#f0d28b" : "#a8d7dc";
    ctx.beginPath();
    ctx.arc(0, 0, primary ? 3.3 : 2.3, 0, TAU);
    ctx.fill();
    if (primary) {
      ctx.fillStyle = "#24483d";
      ctx.font = "bold 7px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(polarity > 0 ? "+" : "−", 0, .3);
      ctx.strokeStyle = "rgba(244,226,164,.65)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(0, 0, radius + 4 + Math.sin(state.tick * .4 + ringIndex) * 1.2, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }

  function drawCore(innerRadius) {
    const r = innerRadius - 43;
    const grad = ctx.createRadialGradient(-12, -14, 2, 0, 0, r);
    grad.addColorStop(0, "#5c856a");
    grad.addColorStop(.64, "#285447");
    grad.addColorStop(1, "#173d34");
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(216,191,130,.65)";
    ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
    ctx.strokeStyle = "rgba(194,216,159,.38)";
    ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(0, 0, r - 7, 0, TAU); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      ctx.save(); ctx.rotate(i * TAU / 8);
      ctx.strokeStyle = "rgba(215,198,147,.45)";
      ctx.beginPath(); ctx.moveTo(0, -r + 7); ctx.lineTo(0, -r + 13); ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = "rgba(229,219,188,.72)";
    ctx.textAlign = "center";
    ctx.font = "500 9px 'DM Mono', monospace";
    ctx.fillText("JADE", 0, -2);
    ctx.fillStyle = "rgba(211,194,144,.76)";
    ctx.font = "8px 'DM Mono', monospace";
    ctx.fillText("HEART", 0, 10);
    if (state.bridgeCount > 0) {
      const pulse = .38 + .2 * Math.sin(state.tick + performance.now() / 460);
      ctx.fillStyle = `rgba(204,241,172,${pulse})`;
      ctx.beginPath(); ctx.arc(0, 0, r * .46, 0, TAU); ctx.fill();
    }
  }

  function drawTargetGate(radius) {
    const gateAngle = -Math.PI / 2;
    const x = Math.cos(gateAngle) * (radius + 18);
    const y = Math.sin(gateAngle) * (radius + 18);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(gateAngle + Math.PI / 2);
    ctx.fillStyle = "#b79b63";
    ctx.beginPath();
    ctx.moveTo(-14, 0); ctx.lineTo(0, -24); ctx.lineTo(14, 0); ctx.lineTo(0, 8); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(250,229,165,.78)";
    ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = "#273b2f";
    ctx.beginPath(); ctx.arc(0, -1, 3.5, 0, TAU); ctx.fill();
    ctx.restore();

    if (state.bridgeCount > 0) {
      const count = state.bridgeCount;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "rgba(204,239,174,.67)";
      ctx.lineWidth = 3;
      ctx.shadowColor = "#c4eda9";
      ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -(board.radii[count - 1] || radius)); ctx.stroke();
      ctx.restore();
    }
    const outer = radius + 43;
    ctx.strokeStyle = state.bridgeCount === state.rings.length ? "rgba(216,197,135,.95)" : "rgba(215,193,138,.58)";
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, outer, 0, TAU); ctx.stroke();
    ctx.strokeStyle = "rgba(35,47,34,.95)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, outer - 5, 0, TAU); ctx.stroke();
    ctx.fillStyle = "#c8ad73";
    ctx.beginPath(); ctx.arc(0, -outer, 9, 0, TAU); ctx.fill();
    ctx.fillStyle = "#f4e3b1";
    ctx.beginPath(); ctx.arc(0, -outer, 3.5, 0, TAU); ctx.fill();
  }

  function drawCounterweight(radius) {
    const orbit = radius + 65;
    const x = Math.cos(state.weightAngle) * orbit;
    const y = Math.sin(state.weightAngle) * orbit;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(state.weightAngle + Math.PI / 2);
    ctx.shadowColor = "rgba(0,0,0,.55)";
    ctx.shadowBlur = 10;
    const stone = ctx.createLinearGradient(-18, -18, 18, 18);
    stone.addColorStop(0, "#a99c7d");
    stone.addColorStop(.52, "#716d5f");
    stone.addColorStop(1, "#494c43");
    ctx.fillStyle = stone;
    ctx.beginPath();
    ctx.moveTo(-15, -12); ctx.lineTo(-7, -21); ctx.lineTo(10, -18);
    ctx.lineTo(19, -6); ctx.lineTo(16, 11); ctx.lineTo(3, 19);
    ctx.lineTo(-13, 14); ctx.lineTo(-20, 2); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(219,203,160,.8)";
    ctx.lineWidth = 1; ctx.stroke();
    ctx.strokeStyle = "rgba(42,43,38,.85)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-2, -15); ctx.lineTo(3, -5); ctx.lineTo(-4, 2); ctx.lineTo(2, 13); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(3, -5); ctx.lineTo(12, -8); ctx.stroke();
    ctx.restore();
  }

  function drawParticles() {
    particles.forEach(p => {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  function drawOverlay(w, h) {
    if (state.messageTimer > 0 && state.gameStatus === "playing") {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "500 10px 'DM Mono', monospace";
      ctx.fillStyle = "#e2c17c";
      ctx.shadowColor = "rgba(0,0,0,.8)"; ctx.shadowBlur = 5;
      ctx.fillText(state.message, w / 2, h * .14);
      ctx.restore();
    }
    if (state.gameStatus === "playing") return;
    ctx.fillStyle = "rgba(5,17,14,.62)";
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.textAlign = "center";
    ctx.shadowColor = "rgba(0,0,0,.5)";
    ctx.shadowBlur = 18;
    ctx.fillStyle = state.gameStatus === "won" ? "#d7e3bb" : "#e4c28b";
    ctx.font = `500 ${Math.max(18, Math.min(29, w * .035))}px 'Playfair Display', Georgia, serif`;
    ctx.fillText(state.message, w / 2, h * .43);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#d1d0bd";
    ctx.font = "10px 'DM Mono', monospace";
    const hint = state.gameStatus === "lost"
      ? "THE DRUMS HAVE BEEN RESET · PRESS R OR RESTART"
      : levelIndex === 0 ? "THE FIRST CURRENT IS CALM · CONTINUE TO THE NEXT TRIAL" : "THE GARDEN IS RESTORED · RESTART TO PLAY AGAIN";
    ctx.fillText(hint, w / 2, h * .49);
    if (state.gameStatus === "won" && levelIndex === 0) {
      ctx.fillStyle = "#dfc584";
      ctx.font = "500 9px 'DM Mono', monospace";
      ctx.fillText("CLICK THE BOARD OR PRESS ENTER FOR TRIAL II", w / 2, h * .54);
    }
    ctx.restore();
  }

  function frame(time) {
    const dt = Math.min(.04, (time - lastTime) / 1000 || 0);
    lastTime = time;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  canvas.addEventListener("pointerdown", event => {
    pointer = canvasPoint(event);
    if (state.gameStatus === "won") {
      if (levelIndex === 0) nextLevel();
      else restart();
      return;
    }
    if (state.gameStatus === "lost") {
      restart();
      return;
    }
    const dx = pointer.x - board.cx;
    const dy = pointer.y - board.cy;
    const dist = Math.hypot(dx, dy) / board.scale;
    const ringIndex = board.radii.findIndex((r, i) => Math.abs(dist - r) < 27);
    if (ringIndex >= 0) {
      selectDrum(ringIndex);
      canvas.focus();
    }
  });

  document.addEventListener("keydown", event => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement || event.target.isContentEditable) return;
    handleKey(event);
  });

  function handleKey(event) {
    if (["ArrowLeft", "ArrowRight", " "].includes(event.key)) event.preventDefault();
    if (event.key === "ArrowLeft" || event.key.toLowerCase() === "a") rotate(-1);
    if (event.key === "ArrowRight" || event.key.toLowerCase() === "d" || event.key === " ") rotate(1);
    if (/^[1-4]$/.test(event.key)) selectDrum(Number(event.key) - 1);
    if (event.key.toLowerCase() === "r") restart();
    if (event.key === "Enter" && state.gameStatus === "won" && levelIndex === 0) nextLevel();
    if (event.key === "Enter" && state.gameStatus === "lost") restart();
  }

  controls.buttons.forEach(button => button.addEventListener("click", () => selectDrum(Number(button.dataset.drum))));
  document.getElementById("turnLeft").addEventListener("click", () => rotate(-1));
  document.getElementById("turnRight").addEventListener("click", () => rotate(1));
  document.getElementById("restart").addEventListener("click", restart);
  controls.sound.addEventListener("click", () => {
    soundOn = !soundOn;
    controls.sound.setAttribute("aria-pressed", soundOn ? "true" : "false");
    controls.sound.innerHTML = `<span class="sound-icon">${soundOn ? "♫" : "∅"}</span> SOUND ${soundOn ? "ON" : "OFF"}`;
    if (soundOn) playTone(440, .07, "sine", .025);
  });
  window.addEventListener("resize", resize);
  makeLevel(levelIndex);
  resize();
  requestAnimationFrame(frame);
})();

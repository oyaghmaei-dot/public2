(() => {
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const startScreen = document.getElementById("start-screen");
  const endScreen = document.getElementById("end-screen");
  const startButton = document.getElementById("start-button");
  const restartButton = document.getElementById("restart-button");
  const soundToggle = document.getElementById("sound-toggle");
  const hitMarker = document.getElementById("hit-marker");
  const damageFlash = document.getElementById("damage-flash");
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const map = [
    "1111111111111111",
    "1000000000000001",
    "1000100001000001",
    "1000000000000001",
    "1000001100000001",
    "1000000000000001",
    "1000000000000001",
    "1000110000110001",
    "1000110000110001",
    "1000000000000001",
    "1000000000000001",
    "1000001100000001",
    "1000000000000001",
    "1000000001000001",
    "1000000000000001",
    "1111111111111111"
  ];
  const fov = Math.PI / 3;
  const lightStations = [[3.5, 3.5], [11.5, 3.5], [3.5, 11.5], [11.5, 11.5]];
  const keys = new Set();
  const state = {
    running: false,
    player: { x: 2.5, y: 2.5, angle: .35, health: 100, ammo: 12, score: 0 },
    enemy: { x: 12.5, y: 12.5, health: 100, attackTimer: 1.1, hurt: 0 },
    shotCooldown: 0,
    reloadTimer: 0,
    lastTime: 0,
    elapsed: 0,
    zBuffer: [],
    hitTimer: 0,
    damageTimer: 0
  };
  let width = 0;
  let height = 0;
  let animationFrame = 0;
  let audioContext = null;
  let soundEnabled = true;

  function getAudioContext() {
    if (!AudioContextClass || !soundEnabled) return null;
    if (!audioContext) audioContext = new AudioContextClass();
    if (audioContext.state === "suspended") audioContext.resume();
    return audioContext;
  }

  function playTone(startFrequency, endFrequency, duration, type, volume, delay = 0) {
    const audio = getAudioContext();
    if (!audio) return;
    const start = audio.currentTime + delay;
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(startFrequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), start + duration);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .01);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + .02);
  }

  function playNoise(duration, volume, frequency = 1100) {
    const audio = getAudioContext();
    if (!audio) return;
    const length = Math.floor(audio.sampleRate * duration);
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) samples[i] = Math.random() * 2 - 1;
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const envelope = audio.createGain();
    source.buffer = buffer;
    filter.type = "lowpass";
    filter.frequency.value = frequency;
    envelope.gain.setValueAtTime(volume, audio.currentTime);
    envelope.gain.exponentialRampToValueAtTime(.0001, audio.currentTime + duration);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(audio.destination);
    source.start();
  }

  function playSound(name) {
    if (!soundEnabled) return;
    if (name === "start") {
      playTone(390, 690, .24, "sine", .07);
      playTone(560, 920, .3, "triangle", .045, .12);
    } else if (name === "fire") {
      playTone(300, 75, .16, "sawtooth", .12);
      playNoise(.075, .055, 1900);
    } else if (name === "hit") {
      playTone(260, 130, .13, "triangle", .1);
      playNoise(.045, .04, 2600);
    } else if (name === "hostile") {
      playTone(145, 52, .24, "square", .07);
      playNoise(.11, .055, 520);
    } else if (name === "reload") {
      playTone(480, 720, .11, "sine", .045);
      playTone(680, 940, .13, "sine", .045, .15);
    } else if (name === "victory") {
      playTone(523, 784, .28, "triangle", .075);
      playTone(659, 988, .32, "triangle", .075, .14);
      playTone(784, 1175, .46, "triangle", .075, .3);
    } else if (name === "defeat") {
      playTone(250, 170, .32, "triangle", .09);
      playTone(190, 75, .55, "sawtooth", .07, .2);
    }
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    width = Math.max(1, Math.floor(rect.width * ratio));
    height = Math.max(1, Math.floor(rect.height * ratio));
    canvas.width = width;
    canvas.height = height;
    ctx.imageSmoothingEnabled = false;
  }

  function isWall(x, y) {
    const column = Math.floor(x);
    const row = Math.floor(y);
    return row < 0 || column < 0 || row >= map.length || column >= map[0].length || map[row][column] === "1";
  }

  function hasLineOfSight(x1, y1, x2, y2) {
    const distance = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.ceil(distance * 12);
    for (let step = 1; step < steps; step += 1) {
      const t = step / steps;
      if (isWall(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return false;
    }
    return true;
  }

  function castRay(angle) {
    const rayX = Math.cos(angle);
    const rayY = Math.sin(angle);
    let mapX = Math.floor(state.player.x);
    let mapY = Math.floor(state.player.y);
    const deltaX = Math.abs(1 / (rayX || 1e-10));
    const deltaY = Math.abs(1 / (rayY || 1e-10));
    const stepX = rayX < 0 ? -1 : 1;
    const stepY = rayY < 0 ? -1 : 1;
    let sideX = (rayX < 0 ? state.player.x - mapX : mapX + 1 - state.player.x) * deltaX;
    let sideY = (rayY < 0 ? state.player.y - mapY : mapY + 1 - state.player.y) * deltaY;
    let side = 0;
    let steps = 0;
    while (steps < 40) {
      if (sideX < sideY) {
        sideX += deltaX;
        mapX += stepX;
        side = 0;
      } else {
        sideY += deltaY;
        mapY += stepY;
        side = 1;
      }
      steps += 1;
      if (isWall(mapX + .5, mapY + .5)) break;
    }
    const distance = side === 0
      ? (mapX - state.player.x + (1 - stepX) / 2) / rayX
      : (mapY - state.player.y + (1 - stepY) / 2) / rayY;
    const wallX = side === 0 ? state.player.y + distance * rayY : state.player.x + distance * rayX;
    return { distance: Math.max(.01, distance), side, wallX: wallX - Math.floor(wallX), mapX, mapY };
  }

  function drawWorld() {
    const horizon = Math.floor(height * .48);
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, "#111d27");
    sky.addColorStop(.68, "#26363d");
    sky.addColorStop(1, "#53605b");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, horizon);
    const floor = ctx.createLinearGradient(0, horizon, 0, height);
    floor.addColorStop(0, "#3b4a45");
    floor.addColorStop(.35, "#283633");
    floor.addColorStop(1, "#10171b");
    ctx.fillStyle = floor;
    ctx.fillRect(0, horizon, width, height - horizon);
    drawFloorLighting(horizon);
    drawCeiling(horizon);
    drawFloorGrid(horizon);
    ctx.fillStyle = "rgba(197, 229, 194, .26)";
    ctx.fillRect(0, horizon, width, 1);

    const rays = Math.max(320, Math.floor(width * .72));
    const stripWidth = width / rays + .8;
    state.zBuffer = new Array(rays);
    for (let i = 0; i < rays; i += 1) {
      const camera = (2 * i / rays) - 1;
      const rayAngle = state.player.angle + Math.atan(camera * Math.tan(fov / 2));
      const ray = castRay(rayAngle);
      const correctedDistance = Math.max(.1, ray.distance * Math.cos(rayAngle - state.player.angle));
      state.zBuffer[i] = correctedDistance;
      const wallHeight = Math.min(height * 1.8, height / correctedDistance * .76);
      const top = horizon - wallHeight / 2;
      const hitX = state.player.x + Math.cos(rayAngle) * ray.distance;
      const hitY = state.player.y + Math.sin(rayAngle) * ray.distance;
      const panel = Math.floor(ray.wallX * 2);
      const panelU = ray.wallX * 2 - panel;
      const baseShade = Math.max(.12, 1 - correctedDistance / 17) * (ray.side ? .72 : 1);
      let localLight = 0;
      for (const light of lightStations) {
        localLight = Math.max(localLight, Math.max(0, 1 - Math.hypot(hitX - light[0], hitY - light[1]) / 4.4));
      }
      const material = (ray.mapX * 5 + ray.mapY * 3 + panel) % 3;
      const palettes = [[77, 112, 113], [94, 105, 107], [72, 91, 99]];
      const stripe = material === 1 ? .9 : 1;
      const seam = panelU < .035 || panelU > .965 ? .58 : 1;
      const lightAmount = localLight * .27;
      const shade = baseShade * stripe * seam;
      const palette = palettes[material];
      const fog = Math.min(.48, correctedDistance / 30);
      const r = Math.floor(palette[0] * shade + 45 * lightAmount + 34 * fog);
      const g = Math.floor(palette[1] * shade + 120 * lightAmount + 39 * fog);
      const b = Math.floor(palette[2] * shade + 154 * lightAmount + 42 * fog);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(i * stripWidth, top, stripWidth + 1, wallHeight);
      const beamHeight = Math.max(1, wallHeight * .012);
      ctx.fillStyle = `rgba(9, 18, 22, ${.18 + (1 - baseShade) * .25})`;
      ctx.fillRect(i * stripWidth, top + wallHeight * .16, stripWidth + 1, beamHeight);
      ctx.fillRect(i * stripWidth, top + wallHeight * .83, stripWidth + 1, beamHeight);
      if (panelU > .47 && panelU < .53 && panel % 3 === 1) {
        ctx.fillStyle = `rgba(153, 255, 218, ${.3 + localLight * .42})`;
        ctx.fillRect(i * stripWidth, top + wallHeight * .26, stripWidth + 1, wallHeight * .32);
      }
      if (panelU < .04) {
        ctx.fillStyle = `rgba(181, 219, 203, ${.08 * baseShade})`;
        ctx.fillRect(i * stripWidth, top, stripWidth + 1, wallHeight);
      }
    }
    drawEnemy(horizon, rays);
    drawDust();
    drawWeapon();
    drawVignette();
  }

  function drawCeiling(horizon) {
    const center = width / 2;
    ctx.save();
    ctx.lineWidth = Math.max(1, width / 900);
    ctx.strokeStyle = "rgba(150, 203, 195, .11)";
    for (let rail = -2; rail <= 2; rail += 1) {
      ctx.beginPath();
      ctx.moveTo(center + rail * width * .055, horizon);
      ctx.lineTo(center + rail * width * .23, 0);
      ctx.stroke();
    }
    for (let depth = 1; depth <= 7; depth += 1) {
      const y = horizon - height * .44 / depth;
      if (y < 2) continue;
      const halfWidth = width * .47 / depth;
      ctx.strokeStyle = `rgba(163, 198, 184, ${.06 + .012 * (8 - depth)})`;
      ctx.beginPath();
      ctx.moveTo(center - halfWidth, y);
      ctx.lineTo(center + halfWidth, y);
      ctx.stroke();
      if (depth < 5) {
        const lampRadius = Math.max(2, width * .0025 / depth);
        const glow = ctx.createRadialGradient(center, y, 0, center, y, lampRadius * 10);
        glow.addColorStop(0, "rgba(210, 255, 204, .26)");
        glow.addColorStop(1, "rgba(161, 242, 190, 0)");
        ctx.fillStyle = glow;
        ctx.fillRect(center - lampRadius * 10, y - lampRadius * 10, lampRadius * 20, lampRadius * 20);
        ctx.fillStyle = "rgba(211, 255, 208, .76)";
        ctx.fillRect(center - lampRadius, y - lampRadius * .35, lampRadius * 2, lampRadius * .7);
      }
    }
    ctx.restore();
  }

  function drawFloorLighting(horizon) {
    for (const light of lightStations) {
      const dx = light[0] - state.player.x;
      const dy = light[1] - state.player.y;
      const distance = Math.hypot(dx, dy);
      if (distance < .65) continue;
      let relative = Math.atan2(dy, dx) - state.player.angle;
      while (relative > Math.PI) relative -= Math.PI * 2;
      while (relative < -Math.PI) relative += Math.PI * 2;
      if (Math.abs(relative) > fov * .7) continue;
      const screenX = width / 2 + Math.tan(relative) / Math.tan(fov / 2) * width / 2;
      const screenY = horizon + height * .48 / distance;
      if (screenY < horizon || screenY > height + height * .3) continue;
      const radius = Math.min(width * .22, height * 1.8 / distance);
      ctx.save();
      ctx.translate(screenX, screenY);
      ctx.scale(1, .27);
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      glow.addColorStop(0, `rgba(161, 255, 192, ${Math.min(.2, .07 + .5 / distance)})`);
      glow.addColorStop(.45, "rgba(120, 224, 169, .055)");
      glow.addColorStop(1, "rgba(110, 209, 166, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
      ctx.restore();
    }
  }

  function drawFloorGrid(horizon) {
    const forwardX = Math.cos(state.player.angle);
    const forwardY = Math.sin(state.player.angle);
    const rightX = -forwardY;
    const rightY = forwardX;
    ctx.lineWidth = Math.max(1, width / 1150);
    ctx.strokeStyle = "rgba(184, 227, 194, .1)";
    for (let depth = 1; depth < 18; depth += 1) {
      const y = horizon + height * .48 / depth;
      if (y >= height) continue;
      ctx.globalAlpha = Math.max(.16, 1 - depth / 21);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    for (let y = horizon + 2; y < height; y += 4) {
      const depth = (height * .48) / Math.max(1, y - horizon);
      if (depth > 18) continue;
      const leftAngle = -Math.tan(fov / 2);
      const rightAngle = Math.tan(fov / 2);
      const leftX = state.player.x + depth * (forwardX + rightX * leftAngle);
      const leftY = state.player.y + depth * (forwardY + rightY * leftAngle);
      const rightWorldX = state.player.x + depth * (forwardX + rightX * rightAngle);
      const rightWorldY = state.player.y + depth * (forwardY + rightY * rightAngle);
      const horizontalSpan = rightWorldX - leftX;
      const verticalSpan = rightWorldY - leftY;
      const opacity = Math.max(.015, .13 * (1 - depth / 18));
      ctx.globalAlpha = opacity;
      for (let line = Math.floor(Math.min(leftX, rightWorldX)); line <= Math.ceil(Math.max(leftX, rightWorldX)); line += 1) {
        const t = (line - leftX) / (horizontalSpan || 1);
        if (t >= 0 && t <= 1) {
          const screenX = width * t;
          ctx.beginPath();
          ctx.moveTo(screenX, y);
          ctx.lineTo(screenX, Math.min(height, y + 4));
          ctx.stroke();
        }
      }
      for (let line = Math.floor(Math.min(leftY, rightWorldY)); line <= Math.ceil(Math.max(leftY, rightWorldY)); line += 1) {
        const t = (line - leftY) / (verticalSpan || 1);
        if (t >= 0 && t <= 1) {
          const screenX = width * t;
          ctx.beginPath();
          ctx.moveTo(screenX, y);
          ctx.lineTo(screenX, Math.min(height, y + 4));
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawDust() {
    for (let i = 0; i < 34; i += 1) {
      const drift = state.elapsed * (.003 + i % 5 * .0005);
      const x = ((i * 67.31 + Math.sin(state.elapsed * .16 + i) * 18 + drift * width) % width + width) % width;
      const y = height * (.18 + ((i * 29.17) % 100) / 150);
      const radius = Math.max(1, width * (.0006 + i % 3 * .00025));
      const shimmer = .08 + .1 * (Math.sin(state.elapsed * 1.8 + i * 2) + 1) / 2;
      ctx.fillStyle = `rgba(204, 244, 218, ${shimmer})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawVignette() {
    const vignette = ctx.createRadialGradient(width * .5, height * .47, height * .12, width * .5, height * .5, width * .72);
    vignette.addColorStop(0, "rgba(2, 8, 12, 0)");
    vignette.addColorStop(.72, "rgba(2, 8, 12, .12)");
    vignette.addColorStop(1, "rgba(2, 8, 12, .56)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  function drawEnemy(horizon, rays) {
    const enemy = state.enemy;
    if (enemy.health <= 0) return;
    const dx = enemy.x - state.player.x;
    const dy = enemy.y - state.player.y;
    const distance = Math.hypot(dx, dy);
    let relative = Math.atan2(dy, dx) - state.player.angle;
    while (relative > Math.PI) relative -= Math.PI * 2;
    while (relative < -Math.PI) relative += Math.PI * 2;
    if (Math.abs(relative) > fov * .75) return;
    const screenX = width / 2 + Math.tan(relative) / Math.tan(fov / 2) * width / 2;
    const size = Math.min(height * 1.25, height * .88 / Math.max(.4, distance));
    const spriteWidth = size * .48;
    const spriteHeight = size * .84;
    if (screenX < -spriteWidth || screenX > width + spriteWidth) return;
    const depthIndex = Math.max(0, Math.min(rays - 1, Math.floor(screenX / width * rays)));
    if (state.zBuffer[depthIndex] < distance - .25) return;
    const groundY = horizon + height * .48 / Math.max(.5, distance);
    const top = groundY - spriteHeight;
    const left = screenX - spriteWidth / 2;
    const hurtTint = enemy.hurt > 0;
    ctx.save();
    ctx.translate(left, top);
    ctx.scale(spriteWidth / 100, spriteHeight / 170);
    ctx.shadowColor = hurtTint ? "#ff755c" : "rgba(255, 89, 67, .72)";
    ctx.shadowBlur = hurtTint ? 30 : 16;
    const armor = ctx.createLinearGradient(18, 20, 86, 142);
    armor.addColorStop(0, hurtTint ? "#ffe5d8" : "#b0bdba");
    armor.addColorStop(.42, hurtTint ? "#f3a291" : "#65787d");
    armor.addColorStop(1, hurtTint ? "#b7655a" : "#26383e");
    ctx.fillStyle = armor;
    ctx.beginPath();
    ctx.moveTo(34, 98); ctx.lineTo(31, 128); ctx.lineTo(23, 157); ctx.lineTo(27, 166);
    ctx.lineTo(45, 166); ctx.lineTo(51, 133); ctx.lineTo(58, 166); ctx.lineTo(76, 166);
    ctx.lineTo(79, 158); ctx.lineTo(68, 126); ctx.lineTo(66, 96); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#26353b";
    ctx.fillRect(28, 160, 19, 7);
    ctx.fillRect(57, 160, 21, 7);
    ctx.fillStyle = armor;
    ctx.beginPath();
    ctx.moveTo(25, 45); ctx.lineTo(14, 57); ctx.lineTo(9, 104); ctx.lineTo(18, 121);
    ctx.lineTo(30, 113); ctx.lineTo(35, 74); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(70, 45); ctx.lineTo(84, 57); ctx.lineTo(91, 100); ctx.lineTo(83, 119);
    ctx.lineTo(71, 112); ctx.lineTo(65, 74); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#3e5056";
    ctx.beginPath();
    ctx.moveTo(27, 42); ctx.lineTo(36, 35); ctx.lineTo(65, 35); ctx.lineTo(74, 44);
    ctx.lineTo(69, 103); ctx.lineTo(59, 117); ctx.lineTo(40, 117); ctx.lineTo(30, 102); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#788b8c";
    ctx.beginPath();
    ctx.moveTo(35, 53); ctx.lineTo(43, 46); ctx.lineTo(58, 46); ctx.lineTo(67, 54);
    ctx.lineTo(64, 91); ctx.lineTo(57, 104); ctx.lineTo(43, 104); ctx.lineTo(36, 91); ctx.closePath(); ctx.fill();
    ctx.fillStyle = hurtTint ? "#fff3e2" : "#ff624b";
    ctx.shadowColor = "#ff624b";
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(37, 68); ctx.lineTo(63, 68); ctx.lineTo(59, 81); ctx.lineTo(50, 87); ctx.lineTo(41, 81); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#26363c";
    ctx.fillRect(43, 28, 14, 12);
    const helmet = ctx.createLinearGradient(29, 3, 70, 44);
    helmet.addColorStop(0, hurtTint ? "#fff0e4" : "#c1c9c5");
    helmet.addColorStop(.48, hurtTint ? "#d78877" : "#74868a");
    helmet.addColorStop(1, hurtTint ? "#8e514b" : "#26383e");
    ctx.fillStyle = helmet;
    ctx.beginPath();
    ctx.moveTo(29, 23); ctx.lineTo(34, 9); ctx.lineTo(45, 3); ctx.lineTo(63, 6);
    ctx.lineTo(72, 20); ctx.lineTo(68, 39); ctx.lineTo(59, 48); ctx.lineTo(38, 45); ctx.lineTo(30, 36); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#17262d";
    ctx.beginPath();
    ctx.moveTo(34, 24); ctx.lineTo(43, 19); ctx.lineTo(62, 20); ctx.lineTo(68, 25);
    ctx.lineTo(63, 33); ctx.lineTo(39, 33); ctx.closePath(); ctx.fill();
    ctx.fillStyle = hurtTint ? "#fff5db" : "#ff5744";
    ctx.shadowColor = "#ff5744";
    ctx.shadowBlur = 11;
    ctx.fillRect(39, 25, 22, 4);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#b8c9c0";
    ctx.fillRect(47, 9, 3, 8);
    ctx.fillStyle = "#202f35";
    ctx.fillRect(38, 91, 24, 4);
    ctx.fillRect(15, 102, 8, 5);
    ctx.fillRect(78, 98, 8, 5);
    ctx.strokeStyle = "rgba(213, 236, 221, .55)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(33, 48); ctx.lineTo(29, 69); ctx.moveTo(67, 49); ctx.lineTo(73, 69);
    ctx.moveTo(40, 50); ctx.lineTo(50, 46); ctx.lineTo(60, 50);
    ctx.stroke();
    ctx.restore();
  }

  function drawWeapon() {
    const scale = Math.min(height / 440, width / 940);
    const kick = state.shotCooldown > .12 ? 9 * scale : 0;
    const sway = Math.sin(state.elapsed * 2.8) * 2.5 * scale;
    ctx.save();
    ctx.translate(width / 2 + sway, height + kick);
    ctx.scale(scale, scale);
    ctx.shadowColor = "rgba(0, 0, 0, .62)";
    ctx.shadowBlur = 24;
    const arm = ctx.createLinearGradient(-100, -36, 100, 5);
    arm.addColorStop(0, "#18252b");
    arm.addColorStop(.5, "#536267");
    arm.addColorStop(1, "#172329");
    ctx.fillStyle = arm;
    ctx.beginPath();
    ctx.moveTo(-94, 12); ctx.lineTo(-78, -47); ctx.lineTo(-50, -63);
    ctx.lineTo(-38, -18); ctx.lineTo(-50, 16); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(94, 12); ctx.lineTo(78, -47); ctx.lineTo(50, -63);
    ctx.lineTo(38, -18); ctx.lineTo(50, 16); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#202d33";
    ctx.beginPath();
    ctx.moveTo(-65, 8); ctx.lineTo(-53, -58); ctx.lineTo(-39, -112);
    ctx.lineTo(-27, -140); ctx.lineTo(27, -140); ctx.lineTo(39, -112);
    ctx.lineTo(53, -58); ctx.lineTo(65, 8); ctx.closePath();
    ctx.closePath(); ctx.fill();
    const body = ctx.createLinearGradient(-55, -120, 55, -4);
    body.addColorStop(0, "#859399");
    body.addColorStop(.18, "#485a60");
    body.addColorStop(.6, "#28373d");
    body.addColorStop(1, "#131d22");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(-47, -17); ctx.lineTo(-39, -102); ctx.lineTo(-25, -129);
    ctx.lineTo(25, -129); ctx.lineTo(39, -102); ctx.lineTo(47, -17);
    ctx.lineTo(25, 8); ctx.lineTo(-25, 8); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(203, 223, 214, .58)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#10191e";
    ctx.beginPath();
    ctx.moveTo(-23, -126); ctx.lineTo(-16, -166); ctx.lineTo(16, -166); ctx.lineTo(23, -126); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#66777b";
    ctx.fillRect(-12, -178, 24, 19);
    ctx.fillStyle = "#17242a";
    ctx.fillRect(-9, -176, 18, 14);
    ctx.fillStyle = "rgba(189, 255, 116, .8)";
    ctx.shadowColor = "#d4ff54";
    ctx.shadowBlur = 16;
    ctx.fillRect(-7, -174, 14, 4);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#9dbb68";
    ctx.fillRect(-26, -91, 52, 5);
    ctx.fillStyle = "#141f24";
    ctx.fillRect(-28, -79, 56, 25);
    ctx.fillStyle = "#31444a";
    ctx.fillRect(-22, -75, 44, 16);
    ctx.fillStyle = "#b4ff72";
    ctx.shadowColor = "#b4ff72";
    ctx.shadowBlur = 12;
    ctx.fillRect(-4, -73, 8, 10);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#152127";
    ctx.beginPath();
    ctx.moveTo(-19, -50); ctx.lineTo(19, -50); ctx.lineTo(13, -19); ctx.lineTo(-12, -19); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#56666a";
    ctx.fillRect(-38, -93, 8, 35);
    ctx.fillRect(30, -93, 8, 35);
    ctx.fillStyle = "#293a40";
    ctx.fillRect(-46, -49, 15, 17);
    ctx.fillRect(31, -49, 15, 17);
    ctx.fillStyle = "#a3b39b";
    ctx.fillRect(-41, -45, 5, 3);
    ctx.fillRect(36, -45, 5, 3);
    ctx.strokeStyle = "rgba(211, 234, 217, .34)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-23, -111); ctx.lineTo(-14, -120); ctx.lineTo(14, -120); ctx.lineTo(23, -111);
    ctx.moveTo(-29, -31); ctx.lineTo(-18, -25); ctx.lineTo(18, -25); ctx.lineTo(29, -31);
    ctx.stroke();
    for (const bolt of [-33, 33]) {
      ctx.fillStyle = "#b3c6bd";
      ctx.beginPath();
      ctx.arc(bolt, -64, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (state.shotCooldown > .12) {
      const flash = ctx.createRadialGradient(0, -179, 1, 0, -179, 28);
      flash.addColorStop(0, "rgba(240, 255, 166, .95)");
      flash.addColorStop(1, "rgba(167, 255, 83, 0)");
      ctx.fillStyle = flash;
      ctx.fillRect(-30, -210, 60, 62);
      ctx.fillStyle = "#ecff9e";
      ctx.beginPath();
      ctx.moveTo(-10, -167); ctx.lineTo(0, -194); ctx.lineTo(10, -167); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function movePlayer(forward, turn, delta) {
    state.player.angle += turn * 2.25 * delta;
    if (!forward) return;
    const speed = 2.65 * delta * forward;
    const nextX = state.player.x + Math.cos(state.player.angle) * speed;
    const nextY = state.player.y + Math.sin(state.player.angle) * speed;
    if (!isWall(nextX + Math.sign(speed) * .18 * Math.cos(state.player.angle), state.player.y)) state.player.x = nextX;
    if (!isWall(state.player.x, nextY + Math.sign(speed) * .18 * Math.sin(state.player.angle))) state.player.y = nextY;
  }

  function updateEnemy(delta) {
    const enemy = state.enemy;
    if (enemy.health <= 0 || state.player.health <= 0) return;
    const dx = state.player.x - enemy.x;
    const dy = state.player.y - enemy.y;
    const distance = Math.hypot(dx, dy);
    if (distance > 2.2) {
      const speed = Math.min(1.05, distance * .26) * delta;
      const nextX = enemy.x + dx / distance * speed;
      const nextY = enemy.y + dy / distance * speed;
      if (!isWall(nextX, enemy.y)) enemy.x = nextX;
      if (!isWall(enemy.x, nextY)) enemy.y = nextY;
    }
    enemy.attackTimer -= delta;
    if (enemy.attackTimer <= 0 && distance < 8 && hasLineOfSight(enemy.x, enemy.y, state.player.x, state.player.y)) {
      enemy.attackTimer = 1.35 + Math.random() * .55;
      const damage = distance < 3 ? 13 : 8;
      state.player.health = Math.max(0, state.player.health - damage);
      playSound("hostile");
      state.damageTimer = .3;
      damageFlash.classList.remove("active");
      void damageFlash.offsetWidth;
      damageFlash.classList.add("active");
      updateHud();
      if (state.player.health <= 0) finishGame(false);
    }
    enemy.hurt = Math.max(0, enemy.hurt - delta);
  }

  function shoot() {
    if (!state.running || state.shotCooldown > 0 || state.reloadTimer > 0) return;
    if (state.player.ammo <= 0) {
      reload();
      return;
    }
    state.player.ammo -= 1;
    state.shotCooldown = .22;
    playSound("fire");
    updateHud();
    const enemy = state.enemy;
    const dx = enemy.x - state.player.x;
    const dy = enemy.y - state.player.y;
    const distance = Math.hypot(dx, dy);
    const angleToEnemy = Math.atan2(dy, dx);
    let difference = angleToEnemy - state.player.angle;
    while (difference > Math.PI) difference -= Math.PI * 2;
    while (difference < -Math.PI) difference += Math.PI * 2;
    const aimTolerance = Math.atan(.38 / Math.max(1, distance));
    if (enemy.health > 0 && Math.abs(difference) < aimTolerance && distance < 11 && hasLineOfSight(state.player.x, state.player.y, enemy.x, enemy.y)) {
      enemy.health = Math.max(0, enemy.health - 25);
      playSound("hit");
      enemy.hurt = .14;
      state.player.score += 100;
      state.hitTimer = .18;
      hitMarker.classList.add("active");
      updateHud();
      if (enemy.health <= 0) finishGame(true);
    } else {
      hitMarker.classList.remove("active");
    }
  }

  function reload() {
    if (!state.running || state.player.ammo === 12 || state.reloadTimer > 0) return;
    state.reloadTimer = 1;
    playSound("reload");
    document.getElementById("status-text").textContent = "RECHARGING CELLS...";
    window.setTimeout(() => {
      if (state.running) {
        state.player.ammo = 12;
        state.reloadTimer = 0;
        updateHud();
      }
    }, 900);
  }

  function updateHud() {
    const playerHealth = state.player.health;
    const enemyHealth = state.enemy.health;
    document.getElementById("health-value").textContent = String(playerHealth);
    document.getElementById("health-meter").style.width = `${playerHealth}%`;
    document.getElementById("enemy-health-value").textContent = `${enemyHealth}%`;
    document.getElementById("enemy-health-meter").style.width = `${enemyHealth}%`;
    document.getElementById("ammo-value").textContent = String(state.player.ammo);
    document.getElementById("ammo-cells").innerHTML = Array.from({ length: 12 }, (_, i) => `<span class="${i >= state.player.ammo ? "empty" : ""}"></span>`).join("");
  }

  function finishGame(victory) {
    state.running = false;
    playSound(victory ? "victory" : "defeat");
    endScreen.classList.remove("hidden");
    document.getElementById("end-eyebrow").textContent = victory ? "TARGET NEUTRALIZED" : "VITALS CRITICAL";
    const title = document.getElementById("end-title");
    title.textContent = victory ? "VICTORY" : "DEFEAT";
    title.classList.toggle("defeat", !victory);
    document.getElementById("end-copy").textContent = victory
      ? `Warden-9 eliminated. Score: ${state.player.score.toLocaleString()}`
      : "The Warden got the better of you. Regroup and try again.";
    document.getElementById("status-text").textContent = victory ? "MISSION COMPLETE" : "PILOT DOWN";
    document.querySelector(".center-status").classList.remove("active");
    window.cancelAnimationFrame(animationFrame);
  }

  function resetGame() {
    state.player = { x: 2.5, y: 2.5, angle: .35, health: 100, ammo: 12, score: 0 };
    state.enemy = { x: 12.5, y: 12.5, health: 100, attackTimer: 1.1, hurt: 0 };
    state.shotCooldown = 0;
    state.reloadTimer = 0;
    state.elapsed = 0;
    state.lastTime = performance.now();
    state.running = true;
    getAudioContext();
    playSound("start");
    startScreen.style.display = "none";
    endScreen.classList.add("hidden");
    document.getElementById("status-text").textContent = "COMBAT ACTIVE";
    document.querySelector(".center-status").classList.add("active");
    updateHud();
    animationFrame = window.requestAnimationFrame(loop);
  }

  function loop(now) {
    if (!state.running) return;
    const delta = Math.min(.04, (now - state.lastTime) / 1000 || 0);
    state.lastTime = now;
    state.elapsed += delta;
    state.shotCooldown = Math.max(0, state.shotCooldown - delta);
    state.hitTimer = Math.max(0, state.hitTimer - delta);
    if (state.hitTimer <= 0) hitMarker.classList.remove("active");
    const forward = (keys.has("ArrowUp") || keys.has("w") || keys.has("W") ? 1 : 0) - (keys.has("ArrowDown") || keys.has("s") || keys.has("S") ? 1 : 0);
    const turn = (keys.has("ArrowRight") || keys.has("d") || keys.has("D") ? 1 : 0) - (keys.has("ArrowLeft") || keys.has("a") || keys.has("A") ? 1 : 0);
    movePlayer(forward, turn, delta);
    if (keys.has(" ")) shoot();
    updateEnemy(delta);
    drawWorld();
    animationFrame = window.requestAnimationFrame(loop);
  }

  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("keydown", event => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(event.key)) event.preventDefault();
    keys.add(event.key);
    if (event.key === "r" || event.key === "R") reload();
  });
  window.addEventListener("keyup", event => keys.delete(event.key));
  startButton.addEventListener("click", resetGame);
  restartButton.addEventListener("click", resetGame);
  soundToggle.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    soundToggle.setAttribute("aria-pressed", String(soundEnabled));
    soundToggle.setAttribute("aria-label", soundEnabled ? "Mute game sounds" : "Enable game sounds");
    soundToggle.innerHTML = `<span aria-hidden="true">${soundEnabled ? "♫" : "♪"}</span> SOUND ${soundEnabled ? "ON" : "OFF"}`;
    if (soundEnabled) getAudioContext();
  });
  if (!AudioContextClass) {
    soundToggle.disabled = true;
    soundToggle.title = "Audio is not supported in this browser";
  }
  canvas.addEventListener("click", () => {
    if (state.running) shoot();
  });
  resizeCanvas();
  drawWorld();
})();

'use strict';

// I keep the sign-in artwork self-contained so it works with the app's strict CSP.
(function SetUpLoginArtwork() {
  const host = document.getElementById('login-artwork');
  if (!host || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) return;
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);

  const mobile = window.innerWidth < 700;
  const count = mobile ? 2100 : 3600;
  const cloud = new Float32Array(count * 3);
  const network = new Float32Array(count * 3);
  const flow = new Float32Array(count * 3);
  const particles = new Array(count);
  const hubs = [
    [-2.9, 1.9, 0], [-1.45, 0.15, 1.5], [0, 2.25, -1.1],
    [1.55, 0.35, 1.35], [2.9, 1.9, 0], [1.55, -1.55, -1.2],
    [0, -2.15, 1.15], [-1.55, -1.45, -1.25], [0, 0, 0]
  ];
  const edges = [[0,1],[0,2],[1,2],[1,3],[2,3],[2,4],[3,4],[1,6],[3,5],[5,4],[5,6],[6,7],[7,0],[7,8],[8,1],[8,2],[8,3],[8,5],[8,6]];
  let seed = 19791;
  function Random() {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  }
  function Gaussian() {
    return Math.sqrt(-2 * Math.log(Math.max(0.00001, Random()))) * Math.cos(Random() * Math.PI * 2);
  }

  for (let i = 0; i < count; i += 1) {
    const index = i * 3;
    const a = Random() * Math.PI * 2;
    const b = Math.acos(2 * Random() - 1);
    const radius = 1.7 + Random() * 2.25;
    cloud[index] = Math.sin(b) * Math.cos(a) * radius * 1.22;
    cloud[index + 1] = Math.cos(b) * radius * 0.94;
    cloud[index + 2] = Math.sin(b) * Math.sin(a) * radius * 0.58;

    const hub = hubs[i % hubs.length];
    const spread = 0.27 + Random() * 0.19;
    network[index] = hub[0] + Gaussian() * spread;
    network[index + 1] = hub[1] + Gaussian() * spread;
    network[index + 2] = hub[2] + Gaussian() * spread;

    const t = (i / count) * 2 - 1;
    const strand = (i % 3) - 1;
    const offset = (Random() - 0.5) * 0.72;
    flow[index] = Math.sin(t * Math.PI) * 2.25 + strand * 0.2 + offset * 0.25;
    flow[index + 1] = t * 3.0 + offset * 0.28;
    flow[index + 2] = Math.sin(t * Math.PI * 2 + strand) * 0.8 + offset;
    particles[i] = { size: 0.55 + Random() * 1.05, tone: Random() };
  }

  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  function Resize() {
    const bounds = host.getBoundingClientRect();
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const resizeObserver = new ResizeObserver(Resize);
  resizeObserver.observe(host);
  Resize();

  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
  host.addEventListener('pointermove', (event) => {
    const bounds = host.getBoundingClientRect();
    pointer.targetX = ((event.clientX - bounds.left) / bounds.width - 0.5) * 0.24;
    pointer.targetY = ((event.clientY - bounds.top) / bounds.height - 0.5) * -0.18;
  }, { passive: true });
  host.addEventListener('pointerleave', () => { pointer.targetX = 0; pointer.targetY = 0; }, { passive: true });

  const projected = new Array(count);
  function Project(x, y, z, rotationX, rotationY) {
    const cosY = Math.cos(rotationY);
    const sinY = Math.sin(rotationY);
    const cosX = Math.cos(rotationX);
    const sinX = Math.sin(rotationX);
    const rotatedX = x * cosY - z * sinY;
    const rotatedZ = x * sinY + z * cosY;
    const rotatedY = y * cosX - rotatedZ * sinX;
    const depth = y * sinX + rotatedZ * cosX;
    const perspective = 9.2 / (11.2 - depth);
    const scale = Math.min(width, height) * 0.115;
    return { x: width * 0.5 + rotatedX * perspective * scale, y: height * 0.51 + rotatedY * perspective * scale, depth, perspective };
  }

  let elapsed = 7.4;
  let previousTime = 0;
  let frameId = 0;
  function DrawNetwork(rotationX, rotationY, opacity) {
    context.save();
    context.globalAlpha = opacity;
    context.lineWidth = 0.8;
    context.strokeStyle = 'rgba(183, 35, 51, 0.38)';
    context.beginPath();
    for (const [a, b] of edges) {
      const first = Project(...hubs[a], rotationX, rotationY);
      const second = Project(...hubs[b], rotationX, rotationY);
      context.moveTo(first.x, first.y);
      context.lineTo(second.x, second.y);
    }
    context.stroke();
    for (const hub of hubs) {
      const point = Project(...hub, rotationX, rotationY);
      const radius = 2.8 + Math.max(0, point.depth) * 0.25;
      context.beginPath();
      context.fillStyle = 'rgba(190, 31, 48, 0.78)';
      context.shadowColor = 'rgba(190, 31, 48, 0.42)';
      context.shadowBlur = 12;
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  function DrawFlow(rotationX, rotationY, opacity, time) {
    context.save();
    context.globalAlpha = opacity;
    for (let strand = -1; strand <= 1; strand += 1) {
      context.beginPath();
      for (let step = 0; step <= 100; step += 1) {
        const t = (step / 50) - 1;
        const x = Math.sin(t * Math.PI + time * 0.08) * 2.25 + strand * 0.2;
        const y = t * 3.0;
        const z = Math.sin(t * Math.PI * 2 + strand) * 0.8;
        const point = Project(x, y, z, rotationX, rotationY);
        if (step === 0) context.moveTo(point.x, point.y);
        else context.lineTo(point.x, point.y);
      }
      context.strokeStyle = strand === 0 ? 'rgba(190, 31, 48, 0.42)' : 'rgba(110, 118, 128, 0.2)';
      context.lineWidth = strand === 0 ? 1.5 : 0.8;
      context.shadowColor = 'rgba(190, 31, 48, 0.3)';
      context.shadowBlur = strand === 0 ? 10 : 0;
      context.stroke();
    }
    context.restore();
  }

  function Animate(timestamp) {
    frameId = window.requestAnimationFrame(Animate);
    const delta = previousTime ? Math.min((timestamp - previousTime) / 1000, 0.04) : 0.016;
    previousTime = timestamp;
    elapsed += delta;
    const phaseLength = 7.4;
    const phase = Math.floor(elapsed / phaseLength) % 3;
    const progress = (elapsed % phaseLength) / phaseLength;
    const eased = progress * progress * (3 - 2 * progress);
    const from = phase === 0 ? cloud : phase === 1 ? network : flow;
    const to = phase === 0 ? network : phase === 1 ? flow : cloud;
    pointer.x += (pointer.targetX - pointer.x) * Math.min(1, delta * 1.8);
    pointer.y += (pointer.targetY - pointer.y) * Math.min(1, delta * 1.8);
    const rotationY = Math.sin(elapsed * 0.11) * 0.1 + pointer.x;
    const rotationX = Math.cos(elapsed * 0.09) * 0.055 + pointer.y;

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    const glow = context.createRadialGradient(width * 0.5, height * 0.5, 0, width * 0.5, height * 0.5, Math.min(width, height) * 0.46);
    glow.addColorStop(0, 'rgba(190, 31, 48, 0.095)');
    glow.addColorStop(0.58, 'rgba(190, 31, 48, 0.028)');
    glow.addColorStop(1, 'rgba(190, 31, 48, 0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);

    for (let i = 0; i < count; i += 1) {
      const index = i * 3;
      const x = from[index] + (to[index] - from[index]) * eased;
      const y = from[index + 1] + (to[index + 1] - from[index + 1]) * eased;
      const z = from[index + 2] + (to[index + 2] - from[index + 2]) * eased;
      projected[i] = Project(x, y, z, rotationX, rotationY);
    }

    if (phase === 0) DrawNetwork(rotationX, rotationY, 0.16 + eased * 0.48);
    if (phase === 1) DrawNetwork(rotationX, rotationY, 0.7 * (1 - eased));
    if (phase === 1) DrawFlow(rotationX, rotationY, eased * 0.72, elapsed);
    if (phase === 2) DrawFlow(rotationX, rotationY, 0.62 * (1 - eased), elapsed);

    for (let i = 0; i < particles.length; i += 1) {
      const particle = particles[i];
      const point = projected[i];
      const depthScale = Math.max(0.5, Math.min(1.45, point.perspective));
      const radius = particle.size * depthScale;
      const red = particle.tone > 0.42 && particle.tone < 0.88;
      const pale = particle.tone >= 0.88;
      const alpha = (0.38 + particle.tone * 0.46) * Math.max(0.5, Math.min(1.1, 0.78 + point.depth * 0.06));
      context.fillStyle = pale ? `rgba(190, 195, 202, ${alpha * 0.72})` : red ? `rgba(190, 31, 48, ${alpha})` : `rgba(48, 55, 64, ${alpha * 0.76})`;
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.fill();
    }
  }

  const visibilityHandler = () => {
    if (document.hidden) {
      window.cancelAnimationFrame(frameId);
      frameId = 0;
      previousTime = 0;
    } else if (!frameId) {
      frameId = window.requestAnimationFrame(Animate);
    }
  };
  document.addEventListener('visibilitychange', visibilityHandler);
  frameId = window.requestAnimationFrame(Animate);

  window.addEventListener('pagehide', () => {
    window.cancelAnimationFrame(frameId);
    resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', visibilityHandler);
  }, { once: true });
})();

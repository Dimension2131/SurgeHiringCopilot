'use strict';

// I draw the 404 page's letters as a cloud of small squares. The page always has a real heading for screen readers, so the
// cloud is only decoration. Each square is pulled back to its spot in the word by a spring, and the pointer pushes, pulls
// or swirls the squares nearby. A quick click or tap on the cloud picks a different push (repel, attract or vortex) and a
// different word at random, and the squares swirl across to it. There are no buttons: the page is a toy, not a control panel.
// With reduced motion on, I draw the word still and nothing moves; a click still changes the word.
(() => {
  const canvas = document.getElementById('notfound-canvas');
  if (!canvas) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  const mask = document.createElement('canvas');
  const maskContext = mask.getContext('2d', { willReadFrequently: true });
  if (!maskContext) return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const brandTag = document.querySelector('meta[name="app-brand"]');
  const brandWord = (brandTag && brandTag.dataset.lower ? brandTag.dataset.lower : 'home').toUpperCase().slice(0, 10);
  const Words = ['404', 'LOST', 'OOPS', 'NOPE', 'HELLO', brandWord].filter((word, index, all) => all.indexOf(word) === index);
  const Modes = ['repel', 'attract', 'vortex'];
  const WordFont = '"Arial Black", "Segoe UI Black", "Helvetica Neue", Arial, sans-serif';
  const MaximumParticles = 2600;
  const Spring = 0.06;
  const Friction = 0.86;
  // The last shade is the ink colour, so it is near-black on the light theme and near-white on the dark one.
  const LightPalette = ['#c81f26', '#c81f26', '#b01a21', '#d9444b', '#17191d'];
  const DarkPalette = ['#e0343c', '#e0343c', '#c81f26', '#f0575e', '#e7e9ed'];
  const Palette = () => (window.SurgeTheme && window.SurgeTheme.IsDark() ? DarkPalette : LightPalette);

  let width = 0;
  let height = 0;
  let ratio = 1;
  let wordIndex = 0;
  let mode = 'repel';
  let particles = [];
  const pointer = { x: -9999, y: -9999, down: false, active: false };
  let frameId = 0;
  let pressedAt = 0;

  // I find the spots a word covers, by drawing it in a hidden canvas and reading which pixels are filled.
  function SampleWord(word) {
    mask.width = Math.max(1, Math.floor(width));
    mask.height = Math.max(1, Math.floor(height));
    maskContext.clearRect(0, 0, mask.width, mask.height);
    maskContext.font = '900 100px ' + WordFont;
    const wordWidth = maskContext.measureText(word).width || 1;
    const size = Math.min(width * 0.86 / (wordWidth / 100), height * 0.8 / 0.72, 340);
    maskContext.font = '900 ' + size + 'px ' + WordFont;
    maskContext.textAlign = 'center';
    maskContext.textBaseline = 'middle';
    maskContext.fillStyle = '#000';
    maskContext.fillText(word, width / 2, height / 2 + size * 0.04);
    const pixels = maskContext.getImageData(0, 0, mask.width, mask.height).data;
    let step = Math.max(3, Math.round(size / 40));
    let spots = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      spots = [];
      for (let y = 0; y < mask.height; y += step) {
        for (let x = 0; x < mask.width; x += step) {
          if (pixels[(y * mask.width + x) * 4 + 3] > 128) spots.push({ x: x + step / 2, y: y + step / 2 });
        }
      }
      if (spots.length <= MaximumParticles) break;
      step += 1;
    }
    return { spots, step };
  }

  // I give every square a new spot in the word, shuffled so the move looks like a swirl and not a slide.
  function AssignTargets(word, immediate) {
    const { spots, step } = SampleWord(word);
    for (let i = spots.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    const size = Math.max(2, step * 0.72);
    while (particles.length < spots.length) {
      particles.push({ x: Math.random() * width, y: Math.random() * height, vx: 0, vy: 0, tx: 0, ty: 0, size, shade: particles.length % LightPalette.length });
    }
    particles.length = spots.length;
    particles.forEach((particle, index) => {
      particle.tx = spots[index].x;
      particle.ty = spots[index].y;
      particle.size = size;
      if (immediate) { particle.x = particle.tx; particle.y = particle.ty; particle.vx = 0; particle.vy = 0; }
    });
  }

  function Resize() {
    const box = canvas.getBoundingClientRect();
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, box.width);
    height = Math.max(1, box.height);
    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    particles = [];
    AssignTargets(Words[wordIndex], true);
    Draw();
  }

  function Step() {
    const radius = Math.min(130, width * 0.28);
    for (const particle of particles) {
      particle.vx += (particle.tx - particle.x) * Spring;
      particle.vy += (particle.ty - particle.y) * Spring;
      if (pointer.active) {
        const dx = particle.x - pointer.x;
        const dy = particle.y - pointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance < radius && distance > 0.001) {
          const strength = 1 - distance / radius;
          const ux = dx / distance;
          const uy = dy / distance;
          const pull = pointer.down ? -1 : 1;
          if (mode === 'repel') { particle.vx += ux * strength * 6 * pull; particle.vy += uy * strength * 6 * pull; }
          else if (mode === 'attract') { particle.vx -= ux * strength * 4 * pull; particle.vy -= uy * strength * 4 * pull; }
          else { particle.vx += (-uy * 5 - ux * 1.2 * pull) * strength; particle.vy += (ux * 5 - uy * 1.2 * pull) * strength; }
        }
      }
      particle.vx *= Friction;
      particle.vy *= Friction;
      particle.x += particle.vx;
      particle.y += particle.vy;
    }
  }

  function Draw() {
    context.clearRect(0, 0, width, height);
    const palette = Palette();
    for (const particle of particles) {
      context.fillStyle = palette[particle.shade];
      context.fillRect(particle.x - particle.size / 2, particle.y - particle.size / 2, particle.size, particle.size);
    }
  }

  // When the theme changes the colours change at once, even when the animation is not running (reduced motion).
  if (window.SurgeTheme) window.SurgeTheme.OnChange(() => Draw());

  function Loop() { Step(); Draw(); frameId = window.requestAnimationFrame(Loop); }
  function Start() { if (reducedMotion || frameId) return; frameId = window.requestAnimationFrame(Loop); }
  function Stop() { window.cancelAnimationFrame(frameId); frameId = 0; }

  // I choose something other than what is showing now, so a click always visibly changes the page.
  function PickDifferent(options, current) {
    const others = options.filter((option) => option !== current);
    return others[Math.floor(Math.random() * others.length)] || current;
  }

  function Surprise() {
    mode = PickDifferent(Modes, mode);
    wordIndex = Words.indexOf(PickDifferent(Words, Words[wordIndex]));
    AssignTargets(Words[wordIndex], reducedMotion);
    if (reducedMotion) Draw();
  }

  function SetPointer(event) {
    const box = canvas.getBoundingClientRect();
    pointer.x = event.clientX - box.left;
    pointer.y = event.clientY - box.top;
    pointer.active = true;
  }
  canvas.addEventListener('pointermove', (event) => { if (!reducedMotion) SetPointer(event); });
  canvas.addEventListener('pointerdown', (event) => { SetPointer(event); pointer.down = true; pressedAt = Date.now(); });
  canvas.addEventListener('pointerup', () => { pointer.down = false; if (Date.now() - pressedAt < 220) Surprise(); });
  canvas.addEventListener('pointerleave', () => { pointer.active = false; pointer.down = false; });
  canvas.addEventListener('pointercancel', () => { pointer.active = false; pointer.down = false; });

  if (reducedMotion) {
    const hint = document.getElementById('notfound-hint');
    if (hint) hint.textContent = 'Motion is switched off on your device, so the letters stay still. Click the letters to change the word.';
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) Stop(); else Start(); });
  let resizeTimer = 0;
  window.addEventListener('resize', () => { window.clearTimeout(resizeTimer); resizeTimer = window.setTimeout(Resize, 150); });
  // I wait for the fonts, so the letters are measured with the real face.
  (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => { Resize(); Start(); });
})();

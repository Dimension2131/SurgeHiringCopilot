'use strict';

// I draw the sign-in artwork. It starts as a code editor made of thick, rounded lines. The lines break into
// pieces and the whole pack flies to the right while the camera follows it. The pack slams into the word,
// each letter flashing as the pieces hit, and the leftover code bursts into a few code words and fades. The
// word then holds, breaks apart and flows back into the editor.
//
// The word comes from LOGIN_ART_WORD in the .env file. The server puts it into the page as data-word.
//
// Why the word stays readable: I do not scatter dots over the letters. I draw the word once into a hidden
// canvas, read it row by row on the same grid the code lines use, and turn every filled run of pixels into a
// thick bar. The letters are therefore built from exactly the same kind of piece as the editor. Everything is
// seeded, so a resize rebuilds the identical picture instead of re-rolling the dice mid-animation.
(() => {
  const host = document.getElementById('login-artwork');
  const canvas = document.getElementById('code-artwork');
  if (!host || !canvas) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  const maskCanvas = document.createElement('canvas');
  const mask = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!mask) return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // The server fills in data-word. If the page was opened without it (a placeholder is still there), use RASH.
  const WORD = (() => {
    const given = (host.dataset.word || '').trim();
    return given && given.indexOf('__') !== 0 ? given : 'RASH';
  })();

  // ---- Timeline, in seconds. One loop lasts CYCLE_END. ----
  const TYPE_END = 1.6;        // first loop only: the lines type themselves in
  const BREAK_AT = 1.9;        // lines split into pieces and loosen
  const BREAK_LEN = 0.8;
  const LAUNCH_AT = 2.7;       // the pack takes off; each piece leaves after its own small delay
  const LAUNCH_SPREAD = 0.5;   // the letters are hit one after another within this window
  const FLY_LEN = 2.6;         // the first pieces hit the word about FLY_LEN after launch
  const CAMERA_LAG = 0.05;     // the camera trails the middle of the pack by this much
  const SHEEN_AT = 6.5;        // one soft highlight sweeps across the finished word
  const SHEEN_LEN = 1.4;
  const RETURN_AT = 10.8;      // the word breaks apart and flows back into code
  const RETURN_SPREAD = 0.7;
  const RETURN_LEN = 2.2;
  const RELAX_AT = 13.7;       // the pieces rejoin into whole lines
  const RELAX_LEN = 0.9;
  const CYCLE_END = 15.2;
  const STATIC_AT = 9.0;       // the moment I show when motion is switched off
  const BURST_WORDS = 14;      // how many code words burst out of the impact

  const TOKENS = ['const', 'return', 'async', 'await', 'function', 'class', '=>', '()', '{}', '&&', '===', 'new', 'true', 'import', 'export', 'if', 'else', 'let', 'null', '[]'];
  // ink, slate, brand red and a lighter red; the weights roughly match how a syntax-highlighted editor looks.
  const HOME_COLOURS = [[52, 56, 62], [52, 56, 62], [119, 125, 133], [197, 31, 43], [214, 90, 99], [119, 125, 133]];
  const WORD_COLOURS = [[197, 31, 43], [197, 31, 43], [188, 27, 40], [205, 40, 52]];
  const MONO = 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace';
  const WORD_FONT = '"Arial Black", "Segoe UI Black", "Helvetica Neue", Arial, sans-serif';

  const Clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
  const Smooth = (value) => { const v = Clamp01(value); return v * v * (3 - 2 * v); };
  const EaseInOut = (value) => { const v = Clamp01(value); return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2; };
  const EaseOut = (value) => 1 - Math.pow(1 - Clamp01(value), 3);
  const Mix = (from, to, amount) => from + (to - from) * amount;

  // A small seeded random number generator (mulberry32), so every build looks the same.
  function SeededRandom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let width = 1;
  let height = 1;
  let ratio = 1;
  let pitch = 12;
  let tokenFont = 12;
  let gutterX = 0;
  let wordShift = 0;      // how far to the right of the editor the word sits, in the same units as the canvas
  let hitAt = 0;          // when most of the pieces have hit the word
  let impact = { x: 0, y: 0 };
  let rowCentres = [];
  let wordBars = [];
  let debris = [];
  let bars = [];
  let streaks = [];
  let caret = null;

  // I draw one pill-shaped bar centred on (0, 0).
  function Pill(w, h) {
    const radius = Math.min(h / 2, w / 2);
    context.beginPath();
    context.moveTo(-w / 2 + radius, -h / 2);
    context.lineTo(w / 2 - radius, -h / 2);
    context.arc(w / 2 - radius, 0, radius, -Math.PI / 2, Math.PI / 2);
    context.lineTo(-w / 2 + radius, h / 2);
    context.arc(-w / 2 + radius, 0, radius, Math.PI / 2, Math.PI * 1.5);
    context.closePath();
  }

  // I cut a run of filled pixels into token-sized bars with tiny gaps, so the finished letters still look like code.
  function CutRunIntoBars(start, end, row, y, thick, rand, out) {
    const gap = Math.max(2, pitch * 0.2);
    const minimum = pitch * 2.2;
    if (end - start < pitch * 0.9) return;
    let cursor = start;
    while (cursor < end - 0.5) {
      const remaining = end - cursor;
      let piece = pitch * (2.6 + rand() * 4.4);
      if (remaining - piece < minimum) piece = remaining;
      piece = Math.min(piece, remaining);
      out.push({ x: cursor + piece / 2, y, w: Math.max(piece, 2), h: thick, row });
      cursor += piece + gap;
    }
  }

  // I measure the word in the hidden canvas and work out the letter size and the row pitch.
  function MeasureWord() {
    maskCanvas.width = Math.max(1, Math.ceil(width));
    maskCanvas.height = Math.max(1, Math.ceil(height));
    mask.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    mask.font = '900 100px ' + WORD_FONT;
    const probe = mask.measureText(WORD);
    const wordWidth100 = probe.actualBoundingBoxLeft + probe.actualBoundingBoxRight || probe.width;
    const ascent100 = probe.actualBoundingBoxAscent;
    const descent100 = probe.actualBoundingBoxDescent;
    const size = Math.min(width * 0.8 / (wordWidth100 / 100), height * 0.42 / ((ascent100 + descent100) / 100), 320);
    const capHeight = (ascent100 + descent100) * size / 100;
    pitch = Math.max(7, Math.min(16, Math.round(capHeight / 14)));
    return { size, ascent: ascent100 * size / 100, descent: descent100 * size / 100, thick: pitch * 0.78 };
  }

  // I build the editor lines, the word bars and the pairing between them for the current canvas size.
  function BuildComposition() {
    const rand = SeededRandom(20261212);
    const wordInfo = MeasureWord();
    const thick = wordInfo.thick;
    const homeThick = pitch * 0.62;
    tokenFont = Math.max(9, Math.min(16, Math.round(pitch * 1.1)));
    wordShift = width * 1.5;

    mask.font = '900 ' + wordInfo.size + 'px ' + WORD_FONT;
    mask.textAlign = 'center';
    mask.textBaseline = 'alphabetic';
    mask.fillStyle = '#000';
    mask.fillText(WORD, width * 0.5, height * 0.5 + (wordInfo.ascent - wordInfo.descent) / 2);

    const rowCount = Math.max(8, Math.floor(height * 0.86 / pitch));
    const gridTop = (height - rowCount * pitch) / 2;
    rowCentres = [];
    for (let row = 0; row < rowCount; row += 1) rowCentres.push(gridTop + row * pitch + pitch / 2);

    // Word bars: every grid row that crosses a letter gives one or more runs of filled pixels.
    const targets = [];
    for (let row = 0; row < rowCount; row += 1) {
      const y = rowCentres[row];
      const pixelRow = Math.round(y);
      if (pixelRow < 0 || pixelRow >= maskCanvas.height) continue;
      const data = mask.getImageData(0, pixelRow, maskCanvas.width, 1).data;
      let runStart = -1;
      let lastFilled = -1;
      for (let x = 0; x <= maskCanvas.width; x += 1) {
        const filled = x < maskCanvas.width && data[x * 4 + 3] > 140;
        if (filled) {
          if (runStart < 0) runStart = x;
          lastFilled = x;
        } else if (runStart >= 0 && x - lastFilled > 3) {
          CutRunIntoBars(runStart, lastFilled + 1, row, y, thick, rand, targets);
          runStart = -1;
        }
      }
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    targets.forEach((bar) => {
      minX = Math.min(minX, bar.x - bar.w / 2);
      maxX = Math.max(maxX, bar.x + bar.w / 2);
      minY = Math.min(minY, bar.y);
      maxY = Math.max(maxY, bar.y);
    });
    if (!targets.length) { minX = 0; maxX = width; minY = 0; maxY = height; }
    // A bar knows where it sits on screen when the camera is on the word (lx) and where it is in the world (x).
    targets.forEach((bar) => { bar.lx = bar.x; bar.x += wordShift; });
    wordBars = targets;
    impact = { x: (minX + maxX) / 2 + wordShift, y: (minY + maxY) / 2 };

    // Editor lines: indented rows of touching tokens, with the odd blank line, like real source code.
    const pieces = [];
    const left = width * 0.1;
    const available = width * 0.8;
    const indentUnit = pitch * 2.4;
    gutterX = width * 0.05;
    for (let row = 0; row < rowCount; row += 1) {
      if (rand() < 0.1) continue;
      const indent = [0, 0, 1, 1, 2, 3][Math.floor(rand() * 6)] * indentUnit;
      const rightEdge = left + available * (0.3 + rand() * 0.7);
      const isComment = rand() < 0.07;
      const rowPieces = [];
      let cursor = left + indent;
      while (cursor < rightEdge - pitch) {
        let length = isComment ? Math.min(rightEdge - cursor, pitch * (10 + rand() * 12)) : pitch * (1.4 + rand() * 5.2);
        length = Math.min(length, rightEdge - cursor);
        if (length < pitch * 0.9) break;
        const colour = isComment ? [170, 176, 184] : HOME_COLOURS[Math.floor(rand() * HOME_COLOURS.length)];
        rowPieces.push({ homeX: cursor + length / 2, homeY: rowCentres[row], homeW: length, homeH: homeThick, row, colour });
        cursor += length + (rand() < 0.18 ? pitch * 0.8 : 2.5);
        if (isComment) break;
      }
      rowPieces.forEach((piece, index) => {
        piece.spreadX = (index - (rowPieces.length - 1) / 2) * pitch * (0.45 + rand() * 0.25);
        piece.spreadY = (rand() - 0.5) * pitch * 1.6;
        piece.tilt = (rand() - 0.5) * 0.5;
        piece.revealAt = row * 0.012 + (piece.homeX / width) * 0.35;
        pieces.push(piece);
      });
    }

    // Pair each word bar with a nearby, unused line piece. A little noise keeps the paths from looking regimented.
    const order = targets.map((_, index) => index).sort(() => rand() - 0.5);
    const used = new Set();
    bars = [];
    for (const targetIndex of order) {
      const target = targets[targetIndex];
      let best = null;
      let bestScore = Infinity;
      for (let i = 0; i < pieces.length; i += 1) {
        if (used.has(i)) continue;
        const dx = pieces[i].homeX - target.lx;
        const dy = pieces[i].homeY - target.y;
        const score = (dx * dx + dy * dy) * (0.55 + rand() * 0.9);
        if (score < bestScore) { bestScore = score; best = i; }
      }
      let piece;
      if (best === null) {
        // More bars than pieces (a very small canvas): a spare piece appears out of nothing while it travels.
        piece = { homeX: target.lx + (rand() - 0.5) * pitch * 12, homeY: target.y + (rand() - 0.5) * pitch * 12, homeW: target.w, homeH: homeThick, row: target.row, colour: HOME_COLOURS[0], spreadX: 0, spreadY: 0, tilt: (rand() - 0.5) * 0.5, revealAt: 0, spare: true };
      } else {
        used.add(best);
        piece = pieces[best];
      }
      piece.target = target;
      piece.targetColour = WORD_COLOURS[Math.floor(rand() * WORD_COLOURS.length)];
      piece.carrier = rand() < 0.12; // a few bars show their code word while they fly
      // The letters are hit from left to right: the pieces for the first letters leave, and arrive, first.
      const across = maxX > minX ? (target.lx - minX) / (maxX - minX) : 0;
      piece.delay = across * LAUNCH_SPREAD * 0.7 + rand() * LAUNCH_SPREAD * 0.3;
      bars.push(piece);
    }

    // Every piece the word does not need still joins the flight. It crashes into the word too, and a few of
    // them turn into code words that burst out of the impact. The rest just break up on contact.
    debris = pieces.filter((piece) => !piece.target);
    const wordy = new Set();
    const candidates = debris.map((_, index) => index).sort(() => rand() - 0.5).slice(0, BURST_WORDS);
    candidates.forEach((index) => wordy.add(index));
    debris.forEach((piece, index) => {
      const lx = Mix(minX, maxX, rand());
      const y = Mix(minY - pitch * 2, maxY + pitch * 2, rand());
      piece.target = { x: lx + wordShift, lx, y, w: piece.homeW * 0.6, h: piece.homeH, row: piece.row };
      piece.targetColour = piece.colour;
      piece.debris = true;
      piece.burst = wordy.has(index);
      piece.word = TOKENS[Math.floor(rand() * TOKENS.length)];
      piece.delay = rand() * LAUNCH_SPREAD;
    });

    [...bars, ...debris].forEach((piece) => {
      const target = piece.target;
      const dx = target.x - piece.homeX;
      const dy = target.y - piece.homeY;
      const distance = Math.hypot(dx, dy) || 1;
      // The paths bend only a little, so the pack reads as one stream heading right.
      const bend = (rand() < 0.5 ? -1 : 1) * Math.min(distance * 0.2, height * 0.14) * (0.4 + rand() * 0.6);
      piece.controlX = (piece.homeX + target.x) / 2 + (-dy / distance) * bend;
      piece.controlY = (piece.homeY + target.y) / 2 + (dx / distance) * bend;
      piece.delayBack = rand() * RETURN_SPREAD;
      if (!piece.word) piece.word = TOKENS[Math.floor(rand() * TOKENS.length)];
    });

    hitAt = bars.length
      ? bars.reduce((sum, piece) => sum + LAUNCH_AT + piece.delay + FLY_LEN, 0) / bars.length
      : LAUNCH_AT + FLY_LEN;

    // Speed lines that rush past while the camera moves.
    streaks = [];
    for (let index = 0; index < 30; index += 1) {
      streaks.push({ x: rand() * (width + 400), y: rand() * height, length: width * (0.08 + rand() * 0.22), speed: 0.5 + rand() * 1.1, thick: 2 + rand() * 3, red: rand() < 0.3 });
    }

    // A blinking caret sits at the end of one editor line, well above the word.
    caret = null;
    const caretRow = Math.max(1, Math.floor(rowCount * 0.2));
    const rowEnds = pieces.filter((piece) => piece.row === caretRow).map((piece) => piece.homeX + piece.homeW / 2);
    if (rowEnds.length) caret = { x: Math.max(...rowEnds) + pitch * 0.7, y: rowCentres[caretRow] };
  }

  // ---- Motion ----
  // Where the camera is. It uses the same speed-up curve as the pieces, timed to the middle of the pack, so
  // the pack stays in frame with the early pieces a little ahead and the late ones a little behind. It stops
  // as the pack hits the word. Coming back, it follows the middle of the returning pieces the same way.
  function CameraX(time) {
    const forward = Math.pow(Clamp01((time - (LAUNCH_AT + LAUNCH_SPREAD / 2 + CAMERA_LAG)) / FLY_LEN), 1.8);
    const back = EaseInOut((time - (RETURN_AT + RETURN_SPREAD / 2)) / RETURN_LEN);
    return wordShift * Clamp01(forward - back);
  }

  // How far along its path a piece is: 0 in the editor, 1 on the word. It speeds up all the way in, so it hits hard.
  function ProgressOf(piece, time) {
    const forward = Math.pow(Clamp01((time - (LAUNCH_AT + piece.delay)) / FLY_LEN), 1.8);
    const back = EaseInOut((time - (RETURN_AT + piece.delayBack)) / RETURN_LEN);
    return forward * (1 - back);
  }

  function PlaceOn(piece, m, loose, out) {
    const u = 1 - m;
    out.x = u * u * piece.homeX + 2 * u * m * piece.controlX + m * m * piece.target.x + piece.spreadX * loose;
    out.y = u * u * piece.homeY + 2 * u * m * piece.controlY + m * m * piece.target.y + piece.spreadY * loose;
  }

  // ---- Drawing ----
  // The pieces were drawn for a white page: dark and mid greys. On the dark theme the greys are turned light so they show,
  // and the red stays red. A colour partway between grey and red (while a piece changes colour) is blended by how grey it is.
  let darkTheme = Boolean(window.SurgeTheme && window.SurgeTheme.IsDark());
  function ForTheme(colour) {
    if (!darkTheme) return colour;
    const spread = Math.max(colour[0], colour[1], colour[2]) - Math.min(colour[0], colour[1], colour[2]);
    const greyness = 1 - Clamp01(spread / 60);
    if (greyness === 0) return colour;
    const level = (colour[0] + colour[1] + colour[2]) / 3;
    const flipped = 252 - level * 0.95;
    return [Mix(colour[0], flipped, greyness), Mix(colour[1], flipped + 2, greyness), Mix(colour[2], flipped + 5, greyness)];
  }

  function Rgb(colour, lighten) {
    return 'rgb(' + Math.round(Mix(colour[0], 255, lighten)) + ',' + Math.round(Mix(colour[1], 255, lighten)) + ',' + Math.round(Mix(colour[2], 255, lighten)) + ')';
  }

  function RevealOf(piece, time, isFirstLoop) {
    if (!isFirstLoop || time > TYPE_END + 0.6) return 1;
    return Smooth((time - piece.revealAt) / 0.45);
  }

  const here = { x: 0, y: 0 };
  const before = { x: 0, y: 0 };

  function DrawPiece(piece, time, spread, isFirstLoop, camX, sheenCentre) {
    const reveal = RevealOf(piece, time, isFirstLoop);
    if (reveal <= 0) return;
    const m = ProgressOf(piece, time);
    const back = EaseInOut((time - (RETURN_AT + piece.delayBack)) / RETURN_LEN);
    const arrive = LAUNCH_AT + piece.delay + FLY_LEN;
    const landed = time - arrive;
    const loose = spread * (1 - m);

    // Debris breaks up on contact; on the way back it re-forms out of nothing.
    let alpha = 1;
    if (piece.debris) alpha = back > 0 ? Smooth(back * 4) : landed > 0 ? 1 - Smooth(landed / 0.3) : 1;
    if (alpha <= 0.01) return;

    PlaceOn(piece, m, loose, here);
    PlaceOn(piece, ProgressOf(piece, time - 0.04), loose, before);
    let vx = (here.x - before.x) / 0.04;
    let vy = (here.y - before.y) / 0.04;
    const speed = Math.hypot(vx, vy);
    const streak = Math.min(speed * 0.03, pitch * 16);
    let x = here.x;
    let y = here.y;

    // The code words that burst out of the impact drift away from its centre while they fade.
    const bursting = piece.burst && back === 0 && landed > 0;
    if (bursting) {
      const away = Math.hypot(x - impact.x, y - impact.y) || 1;
      const drift = pitch * 11 * EaseOut(landed / 1.6);
      x += ((x - impact.x) / away) * drift;
      y += ((y - impact.y) / away) * drift - landed * pitch * 1.5;
      alpha = 1 - Smooth(landed / 1.6);
      if (alpha <= 0.01) return;
    }

    const screenX = x - camX;
    if (screenX < -width * 0.3 - piece.homeW || screenX > width * 1.3 + piece.homeW) return;

    // A bar that has just landed squashes and flashes white-hot for a moment.
    const bump = !piece.debris && back === 0 && landed > 0 ? Math.exp(-landed * 8) : 0;
    let w = Mix(piece.homeW, piece.target.w, m) * (m === 0 ? reveal : 1) * (1 - 0.18 * bump);
    const h = Mix(piece.homeH, piece.target.h, m) * (1 + 0.5 * bump);
    let lighten = 0.8 * bump;
    if (sheenCentre !== null && m > 0.98 && !piece.debris) {
      const distance = (piece.target.x - camX - sheenCentre) / (width * 0.09);
      lighten = Math.max(lighten, 0.5 * Math.exp(-distance * distance));
    }

    let rotation = piece.tilt * (loose + 1.5 * Math.sin(Math.PI * m));
    if (speed > 120 && streak > 1) {
      // Fast pieces stretch along their path and point where they are heading.
      let heading = Math.atan2(vy, vx);
      if (heading > Math.PI / 2) heading -= Math.PI;
      if (heading < -Math.PI / 2) heading += Math.PI;
      const align = Smooth(speed / 900);
      rotation = Mix(rotation, heading, align);
      x -= (vx / speed) * streak / 2;
      y -= (vy / speed) * streak / 2;
      w += streak;
    }
    let tokenMix = 0;
    if (piece.burst) tokenMix = bursting ? 1 : Smooth(m * 3);
    else if (piece.carrier) tokenMix = Clamp01(Math.sin(Math.PI * m) * 1.8);

    const colour = ForTheme([
      Mix(piece.colour[0], piece.targetColour[0], m),
      Mix(piece.colour[1], piece.targetColour[1], m),
      Mix(piece.colour[2], piece.targetColour[2], m),
    ]);
    const spareFade = piece.spare ? Smooth(m * 2) : 1;
    const drawX = m === 0 ? piece.homeX - piece.homeW / 2 + w / 2 + piece.spreadX * loose : x;
    context.save();
    context.translate(drawX - camX, y);
    if (rotation) context.rotate(rotation);
    context.fillStyle = Rgb(colour, lighten);
    context.globalAlpha = alpha * spareFade * (1 - 0.85 * tokenMix);
    Pill(w, h);
    context.fill();
    if (tokenMix > 0.04) {
      context.globalAlpha = alpha * spareFade * tokenMix;
      if (bursting) context.font = '700 ' + Math.round(tokenFont * 1.9) + 'px ' + MONO;
      context.fillText(piece.word, 0, 0);
      if (bursting) context.font = '600 ' + tokenFont + 'px ' + MONO;
    }
    context.restore();
  }

  function DrawStreaks(time, camX) {
    const cameraSpeed = Math.abs(CameraX(time) - CameraX(time - 0.04)) / 0.04;
    const intensity = Clamp01(cameraSpeed / (width * 0.6));
    if (intensity < 0.03) return;
    const span = width + 400;
    for (const streak of streaks) {
      const x = ((((streak.x - camX * streak.speed) % span) + span) % span) - 200;
      const length = streak.length * (0.35 + intensity);
      context.save();
      context.translate(x, streak.y);
      context.globalAlpha = 0.3 * intensity;
      context.fillStyle = streak.red ? 'rgb(214,90,99)' : (darkTheme ? 'rgb(120,127,137)' : 'rgb(190,195,202)');
      Pill(length, streak.thick);
      context.fill();
      context.restore();
    }
  }

  // The flash, the two shock rings and the faint outline of the word that the pack is flying towards.
  function DrawImpact(time, camX) {
    const age = time - hitAt;
    const centreX = impact.x - camX;
    const outline = 0.09 * Smooth((time - LAUNCH_AT) / 0.8) * (1 - Smooth((time - hitAt + 0.4) / 0.8));
    if (outline > 0.005) {
      context.fillStyle = 'rgb(197,31,43)';
      context.globalAlpha = outline;
      for (const bar of wordBars) {
        context.save();
        context.translate(bar.x - camX, bar.y);
        Pill(bar.w, bar.h);
        context.fill();
        context.restore();
      }
    }
    const flash = 0.32 * Math.exp(-Math.pow(age / 0.45, 2));
    if (flash > 0.01) {
      // The glow must fade out before it reaches the top and bottom of the canvas, or its edge shows as a line.
      const gradient = context.createRadialGradient(centreX, impact.y, 0, centreX, impact.y, Math.min(width * 0.6, height * 0.5));
      gradient.addColorStop(0, 'rgba(197,31,43,' + flash + ')');
      gradient.addColorStop(1, 'rgba(197,31,43,0)');
      context.globalAlpha = 1;
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
    }
    for (let ring = 0; ring < 2; ring += 1) {
      const ringAge = age - ring * 0.14;
      if (ringAge <= 0 || ringAge >= 1.1) continue;
      context.globalAlpha = 0.4 * (1 - ringAge / 1.1);
      context.strokeStyle = 'rgb(197,31,43)';
      context.lineWidth = Math.max(1.5, 4 - ringAge * 3);
      context.beginPath();
      context.arc(centreX, impact.y, Mix(pitch * 3, Math.min(width * 0.55, height * 0.75), EaseOut(ringAge / 1.1)), 0, Math.PI * 2);
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  function DrawGutter(camX, dim) {
    const x = gutterX - camX;
    if (x < -40) return;
    context.fillStyle = darkTheme ? 'rgb(86,93,103)' : 'rgb(200,204,210)';
    context.globalAlpha = 0.55 * (1 - dim);
    const half = Math.max(2.5, pitch * 0.5);
    for (let row = 0; row < rowCentres.length; row += 1) {
      context.fillRect(x, rowCentres[row] - pitch * 0.22, half * 1.4 + (row % 10 === 0 ? pitch * 0.5 : 0), pitch * 0.44);
    }
    context.globalAlpha = 1;
  }

  function DrawAt(time, isFirstLoop) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    // The camera shakes as the pack hits the word, and settles within about a second.
    const hitAge = Math.abs(time - hitAt);
    const shake = reducedMotion || hitAge > 1.6 ? 0 : 8 * Math.exp(-hitAge * 4.5);
    context.setTransform(ratio, 0, 0, ratio, shake * Math.sin(time * 57) * ratio, shake * 0.6 * Math.cos(time * 43) * ratio);

    const camX = CameraX(time);
    const spread = Smooth((time - BREAK_AT) / BREAK_LEN) * (1 - Smooth((time - RELAX_AT) / RELAX_LEN));
    const sheenCentre = time > SHEEN_AT && time < SHEEN_AT + SHEEN_LEN + 0.4
      ? Mix(width * 0.1, width * 0.95, Smooth((time - SHEEN_AT) / SHEEN_LEN)) : null;

    DrawStreaks(time, camX);
    DrawImpact(time, camX);
    DrawGutter(camX, Smooth((time - LAUNCH_AT) / 0.6) * (1 - Smooth((time - RETURN_AT) / 1.5)));
    context.font = '600 ' + tokenFont + 'px ' + MONO;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const piece of debris) DrawPiece(piece, time, spread, isFirstLoop, camX, sheenCentre);
    for (const piece of bars) DrawPiece(piece, time, spread, isFirstLoop, camX, sheenCentre);

    // The caret blinks only while the editor is whole: at the start and just before the loop restarts.
    const editorVisible = time < BREAK_AT + 0.2 || time > RELAX_AT + RELAX_LEN * 0.6;
    if (caret && editorVisible && !reducedMotion && Math.floor(time * 1.8) % 2 === 0) {
      context.fillStyle = 'rgb(197,31,43)';
      context.fillRect(caret.x - camX, caret.y - pitch * 0.5, Math.max(2, pitch * 0.2), pitch);
    }
  }

  // ---- Sizing, running and pausing ----
  let frameId = 0;
  let startedAt = 0;
  let pausedAt = 0;
  let resizeTimer = 0;

  function Resize() {
    const bounds = host.getBoundingClientRect();
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    BuildComposition();
    if (reducedMotion) DrawAt(STATIC_AT, false);
  }

  function Frame(now) {
    frameId = window.requestAnimationFrame(Frame);
    if (!startedAt) startedAt = now;
    const elapsed = (now - startedAt) / 1000;
    const loop = Math.floor(elapsed / CYCLE_END);
    DrawAt(elapsed - loop * CYCLE_END, loop === 0);
  }

  function Start() {
    if (reducedMotion || frameId || document.hidden) return;
    if (pausedAt) { startedAt += window.performance.now() - pausedAt; pausedAt = 0; }
    frameId = window.requestAnimationFrame(Frame);
  }

  function Stop() {
    if (!frameId) return;
    window.cancelAnimationFrame(frameId);
    frameId = 0;
    pausedAt = window.performance.now();
  }

  // On a theme change the next frame already uses the new colours; with reduced motion nothing is running, so I draw once.
  if (window.SurgeTheme) {
    window.SurgeTheme.OnChange((dark) => { darkTheme = dark; if (reducedMotion) DrawAt(STATIC_AT, false); });
  }

  Resize();
  Start();
  // I rebuild after the size has settled, not on every pixel of a drag, and I keep the animation's clock running.
  new ResizeObserver(() => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(Resize, 120);
  }).observe(host);
  // I pause while the tab is hidden, and I also restart after the Back button restores this page from memory
  // (the browser keeps the page alive but my pagehide handler has stopped the frames).
  document.addEventListener('visibilitychange', () => (document.hidden ? Stop() : Start()));
  window.addEventListener('pagehide', Stop);
  window.addEventListener('pageshow', (event) => { if (event.persisted) Start(); });
})();

/* =========================================
   tunerscript.js  –  Chromatic Tuner
   ========================================= */

'use strict';

// ── DOM refs ──────────────────────────────
const chladniCanvas  = document.getElementById('chladni-canvas');
const meterCanvas    = document.getElementById('meter-canvas');
const ctx            = chladniCanvas.getContext('2d');
const mctx           = meterCanvas.getContext('2d');

const noteNameEl     = document.getElementById('note-name');
const noteEnharmEl   = document.getElementById('note-enharmonic');
const pitchDotEl     = document.getElementById('pitch-dot');
const centsValueEl   = document.getElementById('cents-value');
const meterDotEl     = document.getElementById('meter-dot');
const refDisplayEl   = document.getElementById('ref-display');
const animTile       = document.querySelector('.tuner-anim-tile');
const meterTile      = document.querySelector('.tuner-meter-tile');
const threshInput    = document.getElementById('threshold-input');
const meterTrackEl   = document.getElementById('meter-track');

const homeBtn            = document.getElementById('homeBtn');
const settingsBtn        = document.getElementById('btn-settings');
const infoBtn            = document.getElementById('btn-info');
const settingsModal      = document.getElementById('tuner-settings-modal');
const closeSettingsBtn   = document.getElementById('close-tuner-settings');
const infoModal          = document.getElementById('tuner-info-modal');
const closeInfoBtn       = document.getElementById('close-tuner-info');
const refPitchBtn        = document.getElementById('btn-ref-pitch');

// Ref pitch modal
const refPitchModal      = document.getElementById('ref-pitch-modal');
const closeRefPitchModal = document.getElementById('close-ref-pitch-modal');
const refModalVal        = document.getElementById('ref-modal-val');
const refModalInput      = document.getElementById('ref-modal-input');
const refBtnDown         = document.getElementById('ref-btn-down');
const refBtnUp           = document.getElementById('ref-btn-up');

// Tone generator
const toneToggleBtn      = document.getElementById('tone-toggle');
const toneFreqDisplay    = document.getElementById('tone-freq-display');
const toneFreqInput      = document.getElementById('tone-freq-input');
const toneSlider         = document.getElementById('tone-slider');

// Mic error modal
const micErrorModal = document.getElementById('micErrorModal');
const micErrorMsg   = document.getElementById('micErrorMsg');
const micErrorHint  = document.getElementById('micErrorHint');
const micRetryBtn   = document.getElementById('micRetryBtn');

// ── Settings state ────────────────────────
let refA        = 440;
let inTuneCents = 5;

// ── Audio state ───────────────────────────
let audioCtx   = null;
let analyser   = null;
let micStream  = null;
let micSource  = null;   // MediaStreamSource — kept to prevent GC
let listening  = false;
let rafId      = null;

// ── Pitch smoothing buffer ────────────────
const SMOOTH_LEN = 12;
const smoothBuf  = new Array(SMOOTH_LEN).fill(null);
let   smoothIdx  = 0;

// ── 12 chromatic notes ────────────────────
const NOTES = [
  { name:'C',   enh:'',    n:1, m:6, a:1,    b:0,    color:'#7c3aed' },
  { name:'C#',  enh:'Db',  n:2, m:6, a:0.9,  b:0.5,  color:'#6d28d9' },
  { name:'D',   enh:'',    n:2, m:5, a:1,    b:0,    color:'#4338ca' },
  { name:'D#',  enh:'Eb',  n:3, m:5, a:0.9,  b:0.4,  color:'#1d4ed8' },
  { name:'E',   enh:'',    n:2, m:3, a:1,    b:0,    color:'#0369a1' },
  { name:'F',   enh:'',    n:3, m:4, a:1,    b:0,    color:'#0891b2' },
  { name:'F#',  enh:'Gb',  n:4, m:5, a:0.85, b:0.5,  color:'#059669' },
  { name:'G',   enh:'',    n:3, m:2, a:1,    b:0,    color:'#16a34a' },
  { name:'G#',  enh:'Ab',  n:4, m:3, a:0.9,  b:0.4,  color:'#ca8a04' },
  { name:'A',   enh:'',    n:4, m:1, a:1,    b:0,    color:'#ea580c' },
  { name:'A#',  enh:'Bb',  n:5, m:3, a:0.85, b:0.45, color:'#dc2626' },
  { name:'B',   enh:'',    n:5, m:2, a:1,    b:0,    color:'#be185d' },
];

// ── Chladni morph state ───────────────────
let morphNote   = 0;
let morphTarget = 0;
let morphT      = 1.0;
const MORPH_SPEED = 0.06;

let cN = NOTES[0].n, cM = NOTES[0].m, cA = NOTES[0].a, cB = NOTES[0].b;

function lerp(a, b, t) { return a + (b - a) * t; }

// ── Particles ────────────────────────────
const NUM_PARTICLES = 1350;
const particles = [];

function initParticles() {
  particles.length = 0;
  for (let i = 0; i < NUM_PARTICLES; i++) {
    particles.push({ x: Math.random(), y: Math.random(), vx: 0, vy: 0 });
  }
}
initParticles();

function chladniI(x, y, n, m, a, b) {
  return a * Math.cos(n * Math.PI * x) * Math.cos(m * Math.PI * y)
       + b * Math.cos(m * Math.PI * x) * Math.cos(n * Math.PI * y);
}

function chladniGrad(x, y, n, m, a, b) {
  const eps = 0.005;
  const gx = (chladniI(x+eps,y,n,m,a,b) - chladniI(x-eps,y,n,m,a,b)) / (2*eps);
  const gy = (chladniI(x,y+eps,n,m,a,b) - chladniI(x,y-eps,n,m,a,b)) / (2*eps);
  return { gx, gy };
}

let alignFactor = 0;

// ── Canvas resize ────────────────────────
const DPR = window.devicePixelRatio || 1;

function resizeCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const w = Math.round(rect.width  * DPR);
  const h = Math.round(rect.height * DPR);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width  = w;
    canvas.height = h;
  }
}

new ResizeObserver(() => resizeCanvas(chladniCanvas)).observe(chladniCanvas);
new ResizeObserver(() => { resizeCanvas(meterCanvas); drawMeterBg(); }).observe(meterCanvas);

// ── Meter background ──────────────────────
function drawMeterBg() {
  const w = meterCanvas.width;
  const h = meterCanvas.height;
  if (w === 0 || h === 0) return;
  mctx.clearRect(0, 0, w, h);

  mctx.fillStyle = '#334155';
  mctx.fillRect(0, 0, w, h);

  const grad = mctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0,    'rgba(124,58,237,0.6)');
  grad.addColorStop(0.35, 'rgba(124,58,237,0.15)');
  grad.addColorStop(0.5,  'rgba(0,0,0,0)');
  grad.addColorStop(0.65, 'rgba(124,58,237,0.15)');
  grad.addColorStop(1,    'rgba(124,58,237,0.6)');
  mctx.fillStyle = grad;
  mctx.fillRect(0, 0, w, h);

  mctx.strokeStyle = 'rgba(255,255,255,0.25)';
  mctx.lineWidth = 2 * DPR;
  mctx.beginPath();
  mctx.moveTo(w/2, 0);
  mctx.lineTo(w/2, h);
  mctx.stroke();

  const ticks = [-50,-40,-30,-20,-10,0,10,20,30,40,50];
  ticks.forEach(c => {
    const frac = (c + 50) / 100;
    const x = frac * w;
    const isCenter = c === 0;
    mctx.strokeStyle = isCenter ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.18)';
    mctx.lineWidth = (isCenter ? 2 : 1) * DPR;
    mctx.beginPath();
    mctx.moveTo(x, isCenter ? 0 : h * 0.2);
    mctx.lineTo(x, isCenter ? h : h * 0.8);
    mctx.stroke();
  });
}

// ── Particles ────────────────────────────
const BROWNIAN = 0.0008;
const ATTRACT  = 0.05;   // spring constant
const DAMPING  = 0.88;

function stepParticles() {
  const n = cN, m = cM, a = cA, b = cB;
  const align2 = alignFactor * alignFactor;

  for (const p of particles) {
    const ival = chladniI(p.x, p.y, n, m, a, b);
    const absI  = Math.abs(ival);

    if (alignFactor > 0.01) {
      const { gx, gy } = chladniGrad(p.x, p.y, n, m, a, b);
      const mag2 = gx*gx + gy*gy;
      if (mag2 > 1e-8) {
        const imag = 1 / Math.sqrt(mag2);
        // Spring force: multiply by |I| so force → 0 exactly at nodal line.
        // Particles decelerate naturally as they approach I=0 — no overshoot, no oscillation.
        const f    = ATTRACT * align2 * absI;
        const sign = ival >= 0 ? 1 : -1;
        p.vx -= f * sign * gx * imag;
        p.vy -= f * sign * gy * imag;
      }
    }

    // Off-pitch noise: quadratic — zero at perfect tune, graduates smoothly out to ±50¢
    const offAlign   = 1 - alignFactor;
    const offNoise   = BROWNIAN * 15 * offAlign * offAlign;

    // Escape noise: rescues saddle-point-trapped particles; zero at |I|=0 so settled
    // nodal-line particles receive no disturbance at all
    const escapeNoise = align2 * absI * 0.0008;

    p.vx += (Math.random() - 0.5) * (offNoise + escapeNoise);
    p.vy += (Math.random() - 0.5) * (offNoise + escapeNoise);
    p.vx *= DAMPING;
    p.vy *= DAMPING;
    p.x  += p.vx;
    p.y  += p.vy;
    if (p.x < 0) p.x += 1;
    if (p.x > 1) p.x -= 1;
    if (p.y < 0) p.y += 1;
    if (p.y > 1) p.y -= 1;
  }
}

// ── Draw Chladni ──────────────────────────
function interpolateColor(c1, c2, t) {
  const r1=parseInt(c1.slice(1,3),16), g1=parseInt(c1.slice(3,5),16), b1=parseInt(c1.slice(5,7),16);
  const r2=parseInt(c2.slice(1,3),16), g2=parseInt(c2.slice(3,5),16), b2=parseInt(c2.slice(5,7),16);
  const r=Math.round(lerp(r1,r2,t)), g=Math.round(lerp(g1,g2,t)), b=Math.round(lerp(b1,b2,t));
  return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

function drawChladni() {
  resizeCanvas(chladniCanvas);
  const w = chladniCanvas.width;
  const h = chladniCanvas.height;
  if (w === 0 || h === 0) return;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  const col = morphT < 1
    ? interpolateColor(NOTES[morphNote].color, NOTES[morphTarget].color, morphT)
    : NOTES[morphTarget].color;

  const pSize = Math.max(1.6, 2.0 * DPR);
  // baseAlpha: 0.45 scattered (idle) → 1.0 in-tune
  const baseAlpha = 0.45 + alignFactor * 0.55;
  // minAlpha: floor for off-nodal particles collapses toward 0 as we approach tune,
  // so only particles on nodal lines remain visible at perfect pitch
  const minAlpha = 0.12 * (1 - alignFactor * 0.87);

  for (const p of particles) {
    const px = p.x * w;
    const py = p.y * h;
    const ival = Math.abs(chladniI(p.x, p.y, cN, cM, cA, cB));
    const bright = Math.max(0, 1 - ival * 6);
    const sq = bright * bright;
    ctx.globalAlpha = (minAlpha + sq * (1 - minAlpha)) * baseAlpha;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(px, py, pSize, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ── Pitch detection ───────────────────────
function detectPitch(buf, sampleRate) {
  const SIZE = buf.length;
  const MIN_FREQ = 60, MAX_FREQ = 1400;
  const minPeriod = Math.floor(sampleRate / MAX_FREQ);
  const maxPeriod = Math.floor(sampleRate / MIN_FREQ);

  let rms = 0;
  for (let i = 0; i < SIZE; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / SIZE);
  if (rms < 0.012) return null;

  const corr = new Float32Array(maxPeriod);
  for (let lag = minPeriod; lag < maxPeriod; lag++) {
    let sum = 0;
    for (let i = 0; i < SIZE - lag; i++) sum += buf[i] * buf[i + lag];
    corr[lag] = sum;
  }

  let d = minPeriod;
  while (d < maxPeriod - 1 && corr[d] > corr[d+1]) d++;
  let maxCorr = -Infinity, bestLag = -1;
  for (let lag = d; lag < maxPeriod; lag++) {
    if (corr[lag] > maxCorr) { maxCorr = corr[lag]; bestLag = lag; }
  }
  if (bestLag === -1) return null;

  if (bestLag > 0 && bestLag < maxPeriod - 1) {
    const aa = corr[bestLag - 1], bb = corr[bestLag], cc = corr[bestLag + 1];
    const denom = 2*bb - aa - cc;
    if (denom !== 0) bestLag += (cc - aa) / (2 * denom);
  }

  const freq = sampleRate / bestLag;
  return (freq >= MIN_FREQ && freq <= MAX_FREQ) ? freq : null;
}

function smoothedPitch(rawHz) {
  smoothBuf[smoothIdx % SMOOTH_LEN] = rawHz;
  smoothIdx++;
  const valid = smoothBuf.filter(v => v !== null);
  if (valid.length < 2) return rawHz;
  valid.sort((a, b) => a - b);
  return valid[Math.floor(valid.length / 2)];
}

function freqToNoteInfo(hz) {
  if (!hz || hz <= 0) return null;
  const semisFromA4 = 12 * Math.log2(hz / refA);
  const noteIdx = Math.round(semisFromA4);
  const cents = (semisFromA4 - noteIdx) * 100;
  const noteFromC = ((noteIdx % 12) + 12 + 9) % 12;
  return { noteIdx: noteFromC, cents };
}

// ── Update DOM ────────────────────────────
function updateDOM(hz) {
  if (!hz) {
    noteNameEl.textContent   = '—';
    noteEnharmEl.textContent = '';
    centsValueEl.textContent = '— ¢';
    [noteNameEl, pitchDotEl, meterDotEl, centsValueEl, animTile, meterTile]
      .forEach(el => el.classList.remove('in-tune'));
    pitchDotEl.style.left = '50%';
    meterDotEl.style.left = '50%';
    alignFactor = Math.max(0, alignFactor - 0.03);
    return;
  }

  const info = freqToNoteInfo(hz);
  if (!info) return;

  const note   = NOTES[info.noteIdx];
  const cents  = info.cents;
  const inTune = Math.abs(cents) <= inTuneCents;

  noteNameEl.textContent   = note.name;
  noteEnharmEl.textContent = note.enh ? `/ ${note.enh}` : '';
  centsValueEl.textContent = inTune
    ? '✓ In Tune'
    : (cents >= 0 ? `+${cents.toFixed(0)}` : cents.toFixed(0)) + ' ¢';

  [noteNameEl, pitchDotEl, meterDotEl, centsValueEl, animTile, meterTile]
    .forEach(el => el.classList.toggle('in-tune', inTune));

  const frac = Math.max(0, Math.min(1, (cents + 50) / 100));
  pitchDotEl.style.left = `${frac * 100}%`;

  const tw = meterTrackEl.getBoundingClientRect().width;
  meterDotEl.style.left = `${frac * tw}px`;

  if (info.noteIdx !== morphTarget) {
    morphNote   = morphTarget;
    morphTarget = info.noteIdx;
    morphT      = 0;
  }

  // Wider Gaussian: 1.0 at 0¢, ~0.78 at 20¢, ~0.57 at 30¢, ~0.21 at 50¢
  // Gives a gradual 0–50¢ window rather than a sharp 0–10¢ cutoff
  alignFactor = Math.exp(-(cents * cents) / 1600);
}

// ── Loops ─────────────────────────────────
let timeDomBuf = null;

function advanceMorph(speed) {
  if (morphT < 1) {
    morphT = Math.min(1, morphT + speed);
    const src = NOTES[morphNote], tgt = NOTES[morphTarget];
    cN = lerp(src.n, tgt.n, morphT);
    cM = lerp(src.m, tgt.m, morphT);
    cA = lerp(src.a, tgt.a, morphT);
    cB = lerp(src.b, tgt.b, morphT);
  } else {
    const tgt = NOTES[morphTarget];
    cN = tgt.n; cM = tgt.m; cA = tgt.a; cB = tgt.b;
  }
}

function audioLoop() {
  if (!listening) return;
  rafId = requestAnimationFrame(audioLoop);
  advanceMorph(MORPH_SPEED);

  if (analyser) {
    if (!timeDomBuf || timeDomBuf.length !== analyser.fftSize) {
      timeDomBuf = new Float32Array(analyser.fftSize);
    }
    analyser.getFloatTimeDomainData(timeDomBuf);
    const raw = detectPitch(timeDomBuf, audioCtx.sampleRate);
    const hz  = smoothedPitch(raw);
    // Mic pitch takes priority; fall back to tone if silence
    if (hz) {
      updateDOM(hz);
    } else if (toneActive && toneHz > 0) {
      updateDOM(toneHz);
    } else {
      updateDOM(null);
    }
  }

  stepParticles();
  drawChladni();
}

function idleLoop() {
  if (listening) return;
  rafId = requestAnimationFrame(idleLoop);
  advanceMorph(MORPH_SPEED * 0.25);
  // Tone drives the animation when mic is off
  if (toneActive && toneHz > 0) {
    updateDOM(toneHz);
  } else {
    alignFactor *= 0.97;
  }
  stepParticles();
  drawChladni();
}

function startIdleLoop() {
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  idleLoop();
}

// ── Mic ───────────────────────────────────
function showMicError(err) {
  const isAndroid = /android/i.test(navigator.userAgent);
  const denied    = err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
  const hasBridge = typeof window.Android !== 'undefined' &&
                    typeof window.Android.openAppSettings === 'function';
  const errCode   = err ? (err.name || 'unknown') : 'none';
  const errSuffix = `<small style="display:block;margin-top:6px;opacity:0.45;font-size:0.75em;">Error: ${errCode}</small>`;

  micErrorMsg.textContent = 'The tuner needs microphone access to detect pitch.';

  let hintHTML;
  if (isAndroid && denied && hasBridge) {
    hintHTML =
      'Tap <strong>Try Again</strong> — if a permission dialog appears, tap Allow. ' +
      'If no dialog appears, the microphone permission is blocked. Tap ' +
      '<span id="_micSettingsLink" style="color:#4086f6;text-decoration:underline;cursor:pointer;">Open App Settings</span>' +
      ', enable Microphone, then return here and tap Try Again.';
  } else if (isAndroid && denied) {
    hintHTML =
      'Tap "Try Again" — a system dialog should appear asking for microphone permission. ' +
      'If it does not appear, open your device Settings → Apps → Ear Training Lab → Permissions and enable the Microphone.';
  } else if (denied) {
    hintHTML =
      'Microphone access was denied. Click "Try Again" and allow access when your browser asks, ' +
      'or check your browser\'s site permissions and enable the microphone for this app.';
  } else {
    hintHTML =
      'Could not access the microphone. Please check that no other app is using it, then tap "Try Again".';
  }

  micErrorHint.innerHTML = hintHTML + errSuffix;

  if (isAndroid && denied && hasBridge) {
    const link = document.getElementById('_micSettingsLink');
    if (link) link.onclick = () => window.Android.openAppSettings();
  }

  openModal(micErrorModal);

  const prevDiag = document.getElementById('_micDiag');
  if (prevDiag) prevDiag.remove();
  const diagBlock = document.createElement('div');
  diagBlock.id = '_micDiag';
  diagBlock.style.cssText = 'margin-top:12px;padding:8px 10px;background:rgba(0,0,0,0.35);' +
    'border-radius:6px;font-family:monospace;font-size:10px;line-height:1.5;' +
    'color:#bbb;white-space:pre-wrap;word-break:break-all;overflow:auto;max-height:160px;';
  diagBlock.textContent = 'Gathering diagnostics…';
  micErrorModal.querySelector('.modalCard').appendChild(diagBlock);
  gatherDiagnostics(err).then(text => { diagBlock.textContent = text; });
}

async function gatherDiagnostics(err) {
  const lines = [];
  lines.push(`err.name:       ${err ? err.name    : '—'}`);
  lines.push(`err.message:    ${err ? err.message : '—'}`);
  if (err && err.constraint) lines.push(`err.constraint: ${err.constraint}`);
  const ua = navigator.userAgent;
  lines.push(`Android:        ${(ua.match(/Android ([\d.]+)/) || [,'n/a'])[1]}`);
  lines.push(`Chrome/WebView: ${(ua.match(/Chrome\/([\d.]+)/)  || [,'n/a'])[1]}`);
  const bridgeOk = typeof window.Android !== 'undefined';
  lines.push(`Android bridge: ${bridgeOk ? 'present' : 'MISSING'}`);
  if (bridgeOk && typeof window.Android.isMicPermissionGranted === 'function') {
    try {
      lines.push(`OS mic perm:    ${window.Android.isMicPermissionGranted() ? 'GRANTED' : 'DENIED'}`);
    } catch (e) {
      lines.push(`OS mic perm:    error — ${e.message}`);
    }
  }
  if (navigator.permissions) {
    try {
      const s = await navigator.permissions.query({ name: 'microphone' });
      lines.push(`Browser perm:   ${s.state}`);
    } catch (e) {
      lines.push(`Browser perm:   unsupported (${e.name})`);
    }
  } else {
    lines.push(`Browser perm:   Permissions API not available`);
  }
  if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs  = devices.filter(d => d.kind === 'audioinput');
      lines.push(`Audio inputs:   ${inputs.length}`);
      inputs.forEach((d, i) => lines.push(`  [${i}] ${d.label || '(no label)'}`));
    } catch (e) {
      lines.push(`Enum devices:   error — ${e.name}`);
    }
  } else {
    lines.push(`Enum devices:   not available`);
  }
  if (bridgeOk && typeof window.Android.getPermRequestCount === 'function') {
    try { lines.push(`onPermReq calls:    ${window.Android.getPermRequestCount()}`); }
    catch (e) { lines.push(`onPermReq calls:    bridge error`); }
  }
  if (bridgeOk && typeof window.Android.getLastSetModeResult === 'function') {
    try { lines.push(`setMode result:     ${window.Android.getLastSetModeResult()}`); }
    catch (e) { lines.push(`setMode result:     bridge error`); }
  }
  if (bridgeOk && typeof window.Android.testAudioRecord === 'function') {
    try { lines.push(`Kotlin AudioRecord: ${window.Android.testAudioRecord()}`); }
    catch (e) { lines.push(`Kotlin AudioRecord: bridge error`); }
  }
  if (bridgeOk && typeof window.Android.getAudioManagerInfo === 'function') {
    try { lines.push(`AudioManager:       ${window.Android.getAudioManagerInfo()}`); }
    catch (e) { lines.push(`AudioManager:       bridge error`); }
  }
  lines.push(`AudioContext:   ${audioCtx ? audioCtx.state : 'not created'}`);
  const text = lines.join('\n');
  console.log('[MicDiag]\n' + text);
  return text;
}

async function startMic() {
  if (listening) return;

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const e = new Error('getUserMedia is not supported on this device or WebView version.');
      e.name = 'NotSupportedError';
      throw e;
    }

    // Set AudioManager to IN_COMMUNICATION before getUserMedia — required on Android 16.
    if (typeof window.Android !== 'undefined' &&
        typeof window.Android.setAudioModeForRecording === 'function') {
      window.Android.setAudioModeForRecording();
    }
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });

    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    analyser  = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    // Store the source node — an unreferenced MediaStreamSource can be GC'd.
    micSource = audioCtx.createMediaStreamSource(micStream);
    micSource.connect(analyser);

    smoothBuf.fill(null);
    smoothIdx = 0;

    listening = true;
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    audioLoop();

  } catch (err) {
    console.error('[Tuner] startMic failed — name:', err && err.name,
      '| message:', err && err.message);
    startIdleLoop();
    showMicError(err);
  }
}

function stopMic() {
  listening = false;
  if (micStream)  { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
  if (micSource)  { try { micSource.disconnect(); } catch(_) {} micSource = null; }
  analyser = null;
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  updateDOM(null);
  startIdleLoop();
  if (typeof window.Android !== 'undefined' && typeof window.Android.notifyMicStopped === 'function') {
    window.Android.notifyMicStopped();
  }
}

// ── Tone generator ────────────────────────
let toneOsc    = null;
let toneGain   = null;
let toneActive = false;
let toneHz     = 440;

// Logarithmic slider mapping: slider 0–1000 → 0–20000 Hz
function sliderToHz(v) {
  if (v <= 0) return 0;
  return Math.round(Math.pow(20000, v / 1000));
}
function hzToSlider(hz) {
  if (hz <= 0) return 0;
  return Math.round(Math.log(hz) / Math.log(20000) * 1000);
}

function ensureAudioCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

function ensureToneNodes() {
  ensureAudioCtx();
  if (!toneOsc) {
    toneGain = audioCtx.createGain();
    toneGain.gain.value = 0;
    toneGain.connect(audioCtx.destination);

    toneOsc = audioCtx.createOscillator();
    toneOsc.type = 'sine';
    toneOsc.frequency.value = toneHz;
    toneOsc.connect(toneGain);
    toneOsc.start();
  }
}

function setToneHz(hz) {
  toneHz = Math.max(0, Math.min(20000, hz));
  toneFreqDisplay.textContent = toneHz;
  toneSlider.value = hzToSlider(toneHz);
  if (toneOsc) {
    if (toneHz === 0) {
      toneGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.02);
    } else {
      toneOsc.frequency.setTargetAtTime(toneHz, audioCtx.currentTime, 0.02);
      if (toneActive) toneGain.gain.setTargetAtTime(0.25, audioCtx.currentTime, 0.02);
    }
  }
}

function toggleTone() {
  toneActive = !toneActive;
  if (toneActive) {
    ensureToneNodes();
    if (toneHz > 0) toneGain.gain.setTargetAtTime(0.25, audioCtx.currentTime, 0.03);
    toneToggleBtn.textContent = '♪ Tone: ON';
    toneToggleBtn.classList.add('tone-on');
  } else {
    if (toneGain) toneGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.03);
    toneToggleBtn.textContent = '♪ Tone: OFF';
    toneToggleBtn.classList.remove('tone-on');
  }
}

toneToggleBtn.addEventListener('click', toggleTone);

toneSlider.addEventListener('input', () => {
  const hz = sliderToHz(parseInt(toneSlider.value, 10));
  setToneHz(hz);
});

// Drag-to-scrub + click-to-edit on freq display
// Horizontal drag changes Hz by 1 per pixel; a tap with no drag opens the text input.
let _dragActive  = false;
let _dragStartX  = 0;
let _dragStartHz = 0;
let _dragMoved   = false;

function _beginDrag(clientX) {
  _dragActive  = true;
  _dragMoved   = false;
  _dragStartX  = clientX;
  _dragStartHz = toneHz;
  toneFreqDisplay.style.cursor = 'ew-resize';
}

function _moveDrag(clientX) {
  if (!_dragActive) return;
  const delta = Math.round(clientX - _dragStartX);
  if (Math.abs(delta) > 2) _dragMoved = true;
  if (_dragMoved) {
    const next = Math.max(0, Math.min(20000, _dragStartHz + delta));
    setToneHz(next);
  }
}

function _endDrag() {
  if (!_dragActive) return;
  _dragActive = false;
  toneFreqDisplay.style.cursor = '';
  if (!_dragMoved) {
    // Pure tap/click — open text input
    toneFreqInput.value = toneHz;
    toneFreqDisplay.style.display = 'none';
    toneFreqInput.style.display   = 'block';
    toneFreqInput.focus();
    toneFreqInput.select();
  }
}

toneFreqDisplay.addEventListener('mousedown',  e => { e.preventDefault(); _beginDrag(e.clientX); });
window.addEventListener('mousemove', e => { if (_dragActive) _moveDrag(e.clientX); });
window.addEventListener('mouseup',   () => { if (_dragActive) _endDrag(); });

toneFreqDisplay.addEventListener('touchstart', e => { e.preventDefault(); _beginDrag(e.touches[0].clientX); }, { passive: false });
window.addEventListener('touchmove',  e => { if (_dragActive) { e.preventDefault(); _moveDrag(e.touches[0].clientX); } }, { passive: false });
window.addEventListener('touchend',   () => { if (_dragActive) _endDrag(); });

function commitToneInput() {
  const val = parseInt(toneFreqInput.value, 10);
  if (!isNaN(val)) setToneHz(Math.max(0, Math.min(20000, val)));
  toneFreqInput.style.display   = 'none';
  toneFreqDisplay.style.display = '';
}

toneFreqInput.addEventListener('blur',    commitToneInput);
toneFreqInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commitToneInput(); } });

// ── Reference pitch modal ─────────────────
const REF_MIN = 420, REF_MAX = 460;

function updateRefDisplay(val) {
  refModalVal.textContent  = val;
  refModalInput.value      = val;
  refDisplayEl.textContent = val;
}

refPitchBtn.addEventListener('click', () => {
  updateRefDisplay(Math.round(refA));
  openModal(refPitchModal);
});

refBtnDown.addEventListener('click', () => {
  const v = Math.max(REF_MIN, Math.round(refA) - 1);
  refA = v;
  updateRefDisplay(v);
});

refBtnUp.addEventListener('click', () => {
  const v = Math.min(REF_MAX, Math.round(refA) + 1);
  refA = v;
  updateRefDisplay(v);
});

refModalInput.addEventListener('input', () => {
  const v = parseInt(refModalInput.value, 10);
  if (!isNaN(v) && v >= REF_MIN && v <= REF_MAX) {
    refA = v;
    refModalVal.textContent  = v;
    refDisplayEl.textContent = v;
  }
});

closeRefPitchModal.addEventListener('click', () => {
  const v = parseInt(refModalInput.value, 10);
  if (!isNaN(v) && v >= REF_MIN && v <= REF_MAX) {
    refA = v;
    refDisplayEl.textContent = v;
  }
  closeModal(refPitchModal);
});

// ── Settings modal ────────────────────────
function openModal(el)  { el.classList.remove('hidden'); }
function closeModal(el) { el.classList.add('hidden'); }

settingsBtn.addEventListener('click', () => openModal(settingsModal));
closeSettingsBtn.addEventListener('click', () => {
  const newThr = parseInt(threshInput.value, 10);
  if (newThr >= 1 && newThr <= 20) inTuneCents = newThr;
  else threshInput.value = inTuneCents;
  closeModal(settingsModal);
});

infoBtn.addEventListener('click', () => openModal(infoModal));
closeInfoBtn.addEventListener('click', () => closeModal(infoModal));

[settingsModal, infoModal, refPitchModal].forEach(m =>
  m.addEventListener('click', e => { if (e.target === m) closeModal(m); })
);

// ── Nav ───────────────────────────────────
homeBtn.addEventListener('click', () => { stopMic(); window.location.href = '../../index.html'; });

// Release mic when leaving via back button (as well as the home btn above)
window.addEventListener('pagehide', stopMic);

// Mic error modal
micRetryBtn.addEventListener('click', () => {
  closeModal(micErrorModal);
  startMic();
});

// ── Theme ─────────────────────────────────
(function() {
  if (localStorage.getItem('et_theme') === 'light') document.body.classList.add('light-theme');
})();

// ── Init: draw meter, start idle, then start mic on first user gesture ──
// Android WebView requires a user activation (tap/click) before getUserMedia()
// will be granted.  Calling startMic() at module-load time (before any gesture)
// always fails on strict WebView builds.  We instead hook the first interaction.
drawMeterBg();
startIdleLoop();
(function autoStartOnGesture() {
  function onFirstGesture() {
    document.removeEventListener('click',      onFirstGesture, true);
    document.removeEventListener('touchstart', onFirstGesture, true);
    startMic();
  }
  document.addEventListener('click',      onFirstGesture, { capture: true, once: true });
  document.addEventListener('touchstart', onFirstGesture, { capture: true, once: true });
}());

/* =========================================
   audiationnotesscript.js  –  Audiation: Hum The Note
   ========================================= */
'use strict';

// ── Note / Range Data ─────────────────────────────────────────────────────────
const CHROMATIC = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];

// Vocal ranges available in the game.
const VOCAL_RANGES = {
  low:    { label: 'Low',    min: ['G', 2], max: ['A', 3] },
  medium: { label: 'Medium', min: ['C', 3], max: ['C', 4] },
  high:   { label: 'High',   min: ['G', 3], max: ['G', 4] },
};

function noteToSemi(name, octave) {
  return octave * 12 + CHROMATIC.indexOf(name);
}

// A4 = semitone 57 (4*12 + 9) = 440 Hz
function semiToFreq(semi) {
  return 440 * Math.pow(2, (semi - 57) / 12);
}

function buildPool(rangeKey) {
  const { min, max } = VOCAL_RANGES[rangeKey];
  const pool = [];
  for (let s = noteToSemi(...min); s <= noteToSemi(...max); s++) {
    const name   = CHROMATIC[s % 12];
    const octave = Math.floor(s / 12);
    pool.push({ name, octave, freq: semiToFreq(s) });
  }
  return pool;
}

function noteLabel(note) {
  return `${note.name}${note.octave} – ${Math.round(note.freq)}Hz`;
}

// ── DOM refs ──────────────────────────────────────────────────────────────────
const homeBtn           = document.getElementById('homeBtn');
const settingsBtn       = document.getElementById('settingsBtn');
const infoBtn           = document.getElementById('infoBtn');
const beginBtn          = document.getElementById('beginBtn');
const pauseBtn          = document.getElementById('pauseBtn');

const idleHintEl        = document.getElementById('idleHint');
const mainTextEl        = document.getElementById('mainText');
const countdownEl       = document.getElementById('countdownNum');
const feedbackEl        = document.getElementById('feedbackText');

const tunerSection      = document.getElementById('tunerSection');
const tunerCanvas       = document.getElementById('tunerCanvas');
const tunerTargetLbl    = document.getElementById('tunerTargetLabel');
const tunerCentsLbl     = document.getElementById('tunerCentsLabel');

const introModal        = document.getElementById('introModal');
const introHomeBtn      = document.getElementById('introHomeBtn');
const introBeginBtn     = document.getElementById('introBeginBtn');
const introRangeSelect  = document.getElementById('introRangeSelect');
const introSoundSelect  = document.getElementById('introSoundSelect');

const settingsModal       = document.getElementById('settingsModal');
const settingsRangeSelect = document.getElementById('settingsRangeSelect');
const settingsSoundSelect = document.getElementById('settingsSoundSelect');
const settingsApplyBtn    = document.getElementById('settingsApplyBtn');
const settingsCancelBtn   = document.getElementById('settingsCancelBtn');

const infoModal         = document.getElementById('infoModal');
const infoCloseBtn      = document.getElementById('infoCloseBtn');

const leaveModal        = document.getElementById('leaveModal');
const leaveConfirmBtn   = document.getElementById('leaveConfirmBtn');
const leaveCancelBtn    = document.getElementById('leaveCancelBtn');

// ── Phase constants ───────────────────────────────────────────────────────────
const PHASE = {
  IDLE:     'IDLE',
  LISTEN:   'LISTEN',
  PLAYING:  'PLAYING',
  SING:     'SING',
  SINGING:  'SINGING',
  FEEDBACK: 'FEEDBACK',
};

// Timing (ms)
const FD     = 320;   // general fade in / fade out (text, feedback)
const TV     = 650;   // main phrase text visible time
const CD_FD  = 100;   // countdown digit fade in / fade out
const CD_NV  = 300;   // countdown digit visible time
const STEP   = CD_FD + CD_NV + CD_FD;  // 500 ms per digit (0.5 s each)
const SING_DUR = 5000;  // recording window
const FEED_DUR = 4200;  // feedback display total (including fades)
const MAX_NOTE = 4200;  // safety cap on note playback

// ── Game state ────────────────────────────────────────────────────────────────
let phase        = PHASE.IDLE;
let gameActive   = false;
let gamePaused   = false;
let rangeKey     = 'medium';
let soundMode    = 'piano';   // 'piano' | 'tone'
let notePool     = [];
let currentNote  = null;

// ── Session result tracking ───────────────────────────────────────────────────
let sessionCorrect   = 0;
let sessionIncorrect = 0;

// RAF game clock — advances only when !gamePaused (and not in unpausable phases)
let rafId         = null;
let clockMs       = 0;
let clockLastReal = null;
let phaseEntry    = 0;
let phaseInitted  = false;

function phaseT() { return clockMs - phaseEntry; }

function enterPhase(p) {
  phase        = p;
  phaseEntry   = clockMs;
  phaseInitted = false;
}

// Tone playback (Web Audio API oscillator)
let currentToneOsc  = null;
let currentToneGain = null;
let noteEndClockMs  = -1;   // game-clock time when note ended; -1 = still playing

// Pitch collection during singing
let pitchLog = [];  // { hz, t } — t in ms from start of SINGING phase

// ── Audio context & mic ───────────────────────────────────────────────────────
let audioCtx    = null;
let analyser    = null;
let micStream   = null;
let micBuf      = null;
let inputGain   = null;   // pre-analysis amplification stage
let pitchFilter = null;   // BiquadFilterNode bandpass — retuned each round

async function startMic() {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    // Disable all browser audio processing.  AGC, noise-suppression and echo-
    // cancellation distort the harmonic structure of the voice waveform and are
    // the #1 cause of inaccurate pitch readings in Web Audio tuners.
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        autoGainControl:  false,
        noiseSuppression: false,
      },
      video: false,
    });
    analyser  = audioCtx.createAnalyser();
    analyser.fftSize = 4096;          // larger window → better low-frequency resolution
    analyser.smoothingTimeConstant = 0;
    // Boost the raw mic signal before analysis.  The YIN CMNDF is scale-invariant
    // so the gain doesn't affect the pitch reading — it only ensures the RMS gate
    // doesn't reject quieter voices (singing is naturally several times softer than
    // whistling at the raw mic level once browser AGC is disabled).
    inputGain = audioCtx.createGain();
    inputGain.gain.value = 2.0;

    // Bandpass filter centred on the target note, retuned each round.
    // Passes ±50 Hz around the fundamental, rejecting airy high-frequency
    // noise and any stray low-frequency room rumble or subharmonics.
    // Q = freq / bandwidth; bandwidth = 100 Hz (±50 Hz at −3 dB points).
    pitchFilter = audioCtx.createBiquadFilter();
    pitchFilter.type = 'bandpass';
    pitchFilter.frequency.value = 262;   // C4 — overwritten per note
    pitchFilter.Q.value         = 2.62;  // overwritten per note

    audioCtx.createMediaStreamSource(micStream).connect(inputGain);
    inputGain.connect(pitchFilter);
    pitchFilter.connect(analyser);
  } catch (err) {
    console.warn('[SingItBack] Mic unavailable:', err);
  }
}

function stopMic() {
  if (micStream)    { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
  if (pitchFilter)  { try { pitchFilter.disconnect();  } catch(_) {} pitchFilter = null; }
  if (inputGain)    { try { inputGain.disconnect();    } catch(_) {} inputGain   = null; }
  analyser = null;
}

// Retune the bandpass filter to the target note before each singing round.
// BW_HZ sets the total ±50 Hz passband (edit here to widen or narrow).
const FILTER_BW_HZ = 100;   // total bandwidth in Hz (±50 Hz either side)
function updatePitchFilter(freq) {
  if (!pitchFilter) return;
  pitchFilter.frequency.value = freq;
  pitchFilter.Q.value         = freq / FILTER_BW_HZ;
}

// ── Piano sample cache ────────────────────────────────────────────────────────
// Maps "G3", "A#4" etc. → decoded AudioBuffer.  Populated by preloadNotes().
const audioCache = new Map();

// Convert a note name + octave to its mp3 path relative to the HTML file.
function noteToAudioPath(name, octave) {
  const stem = { C:'c', 'C#':'csharp', D:'d', 'D#':'dsharp',
                 E:'e', F:'f', 'F#':'fsharp', G:'g',
                 'G#':'gsharp', A:'a', 'A#':'asharp', B:'b' }[name];
  return `../../audio/${stem}${octave}.mp3`;
}

// Fetch and decode all samples needed for the given note pool.
// Must be called after audioCtx exists (i.e. after startMic).
async function preloadNotes(pool) {
  await Promise.all(pool.map(async note => {
    const key = `${note.name}${note.octave}`;
    if (audioCache.has(key)) return;
    try {
      const res = await fetch(noteToAudioPath(note.name, note.octave));
      const ab  = await res.arrayBuffer();
      const buf = await audioCtx.decodeAudioData(ab);
      audioCache.set(key, buf);
    } catch (e) {
      console.warn('[SingItBack] Could not load sample:', key, e);
    }
  }));
}

// ── Pitch detection (McLeod Pitch Method — NSDF with key-maxima selection) ────
// Reference: McLeod & Wyvill, "A Smarter Way to Find Pitch", ICMC 2005.
//
// NSDF(τ) = 2·Σ x[j]·x[j+τ]  /  (Σ x[j]² + Σ x[j+τ]²)
//
// Values lie in [−1, 1]; 1 = perfectly periodic signal at lag τ.
// Key-maxima selection picks the smallest lag whose NSDF peak exceeds
// K_THRESH × global maximum.  This reliably returns the true fundamental
// rather than a harmonic, and avoids the asymmetric-minimum bias that the
// YIN CMNDF exhibits on breathy or vibrato-heavy singing voice.
//
// Integration window W = 2 × maxLag (~30 ms at 44 100 Hz) is short enough
// to stay within one vibrato half-cycle yet long enough for 2+ full periods
// of the lowest note (65 Hz, T ≈ 678 samples).
//
// The audio graph applies a hardware bandpass filter (updatePitchFilter) before
// the analyser, so buf already contains only the ±50 Hz window around the target
// note by the time it reaches here.  No additional software filtering is needed.
function detectPitch(buf, sampleRate) {
  const MIN_FREQ = 65,  MAX_FREQ = 1200;
  const minLag   = Math.ceil(sampleRate / MAX_FREQ);    // ~37 @ 44 100 Hz
  const maxLag   = Math.floor(sampleRate / MIN_FREQ);   // ~678 @ 44 100 Hz
  const W        = 2 * maxLag;  // 1356 samples; W+maxLag=2034 < 4096 — always in bounds
  const fLen     = W + maxLag;

  // RMS gate
  let rmsSum = 0;
  for (let i = 0; i < W; i++) rmsSum += buf[i] * buf[i];
  if (Math.sqrt(rmsSum / W) < 0.003) return null;

  // Prefix sums of buf[i]² for O(1) window-sum queries
  const sq = new Float64Array(fLen + 1);
  for (let i = 0; i < fLen; i++) sq[i + 1] = sq[i] + buf[i] * buf[i];

  const mL = sq[W];  // Σ buf[j]² for j ∈ [0, W) — constant across all τ

  // Compute NSDF
  const nsdf = new Float32Array(maxLag + 1);
  for (let tau = minLag; tau <= maxLag; tau++) {
    let r = 0;
    for (let j = 0; j < W; j++) r += buf[j] * buf[j + tau];
    const mR    = sq[tau + W] - sq[tau];   // Σ buf[j]² for j ∈ [τ, τ+W)
    const denom = mL + mR;
    nsdf[tau]   = denom > 0 ? (2 * r) / denom : 0;
  }

  // Collect key maxima — the highest NSDF value within each positive-valued run
  const keyMaxima = [];
  let inPos = false, curMax = -Infinity, curMaxLag = minLag;
  for (let tau = minLag; tau <= maxLag; tau++) {
    const v = nsdf[tau];
    if (v > 0) {
      if (!inPos) { inPos = true; curMax = v; curMaxLag = tau; }
      else if (v > curMax) { curMax = v; curMaxLag = tau; }
    } else {
      if (inPos) keyMaxima.push({ lag: curMaxLag, val: curMax });
      inPos = false; curMax = -Infinity;
    }
  }
  if (inPos && curMax > 0) keyMaxima.push({ lag: curMaxLag, val: curMax });
  if (!keyMaxima.length) return null;

  const globalMax = Math.max(...keyMaxima.map(m => m.val));
  if (globalMax < 0.20) return null;   // signal too aperiodic / noisy to trust

  // Smallest lag ≥ K_THRESH × globalMax → fundamental period.
  // 0.80 (vs the stricter 0.86) gives the algorithm more room to select the
  // true fundamental when its NSDF peak is suppressed by residual noise.
  const K_THRESH = 0.80;
  const best = keyMaxima.find(m => m.val >= K_THRESH * globalMax);
  if (!best) return null;
  let bestLag = best.lag;

  // Parabolic interpolation around the NSDF peak for sub-sample accuracy.
  // δ = 0.5·(a − c) / (a − 2b + c);  denominator is negative (concave-down).
  if (bestLag > minLag && bestLag < maxLag) {
    const a = nsdf[bestLag - 1], b = nsdf[bestLag], c = nsdf[bestLag + 1];
    const d = a - 2 * b + c;
    if (d < 0) bestLag += 0.5 * (a - c) / d;
  }

  const freq = sampleRate / bestLag;
  return (freq >= MIN_FREQ && freq <= MAX_FREQ) ? freq : null;
}

// Short ring-buffer median for display smoothing (removes single-frame spikes)
const DISP_BUF_SIZE = 5;
const dispBuf = new Array(DISP_BUF_SIZE).fill(null);
let   dispBufIdx = 0;

function medianHz(rawHz) {
  dispBuf[dispBufIdx % DISP_BUF_SIZE] = rawHz;
  dispBufIdx++;
  const valid = dispBuf.filter(v => v !== null);
  if (!valid.length) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Cents deviation of detectedHz from targetHz
function centsFrom(hz, targetHz) {
  return 1200 * Math.log2(hz / targetHz);
}

// Correct for common harmonic mis-detections.
//
// The NSDF occasionally locks onto a vocal overtone rather than the fundamental.
// The worst offender for the "needle pegs sharp" symptom is the 5th partial:
// for notes below ~E4 (330 Hz) it falls inside the detector's 1600 Hz ceiling, and
// after a simple octave-only snap it lands at +387 ¢ (1.25× the target) — well past
// the dial's ±50 ¢ range, causing a sudden hard-right spike.
//
// Strategy: test a compact set of simple harmonic ratios and return whichever
// candidate is closest to the target.  A correction only fires when it genuinely
// reduces the distance — a singer who is legitimately 387 ¢ sharp would need
// hz × (1/5) = 0.25 × target, which is 2400 ¢ away and far worse, so the reading
// is left untouched.  Frequency-range guards prevent physically nonsensical values.
function harmonicCorrect(hz, targetHz) {
  if (!hz || !targetHz) return hz;
  const ratios = [1/6, 1/5, 1/4, 1/3, 1/2, 1, 2, 3, 4, 5, 6];
  let best     = hz;
  let bestDist = Math.abs(1200 * Math.log2(hz / targetHz));
  for (const r of ratios) {
    const c = hz * r;
    if (c < 55 || c > 2100) continue; // outside any plausible singing range
    const dist = Math.abs(1200 * Math.log2(c / targetHz));
    if (dist < bestDist) { bestDist = dist; best = c; }
  }
  return best;
}

// ── Needle stickiness ────────────────────────────────────────────────────────
// When the needle is near the centre it uses a lower EMA alpha (= more
// smoothing = stickier).  All three characteristics are exposed here so you
// can tune the feel without touching any other code.
const STICKY = {
  // Alpha used when the needle is OUTSIDE the sticky zone (normal speed).
  // Lower = slower needle everywhere.
  baseAlpha:   0.06,

  // Alpha used AT dead centre (maximum stickiness).
  // Must be ≤ baseAlpha.  Lower = stickier at centre.
  stickyAlpha: 0.004,

  // Half-width of the sticky zone in cents.
  // Needle only becomes stickier once it enters ±this value of centre.
  zoneWidth:   75,

  // Exponent controlling how quickly stickiness builds as the needle
  // approaches centre.
  //   1  = linear (stickiness grows evenly across the zone)
  //   2  = quadratic (mild at the edges, sharp increase near centre)
  //   0.5 = square-root (stickiness kicks in quickly at zone boundary)
  gradient:    1.6,
};

// Returns the EMA alpha for the current needle position.
function stickyAlpha(currentCents) {
  const dist = Math.abs(currentCents);
  if (dist >= STICKY.zoneWidth) return STICKY.baseAlpha;
  // t = 1 at centre, 0 at zone edge
  const t = Math.pow(1 - dist / STICKY.zoneWidth, STICKY.gradient);
  return STICKY.baseAlpha + (STICKY.stickyAlpha - STICKY.baseAlpha) * t;
}

// Smoothed display value for the tuner needle (exponential moving average)
let smoothCents = 0;

// Whether a clear pitch is currently being detected.
// Held on for PITCH_HOLD frames after signal drops to avoid flickering.
const PITCH_HOLD    = 6;   // ~100 ms at 60 fps
let pitchDetected   = false;
let pitchHoldFrames = 0;

// ── Feedback logic ────────────────────────────────────────────────────────────
function getFeedback(absCents) {
  if (absCents <= 30) return {
    cls: 'perfect',
    msg: 'Great work!!! 😌 You sang that one perfectly in tune!'
  };
  if (absCents <= 50) return {
    cls: 'good',
    msg: 'Good going! That was between 30 and 50 cents out — close, but you can do better!'
  };
  if (absCents <= 70) return {
    cls: 'okay',
    msg: 'Not bad! That was between 50 and 70 cents out. Give it another go!'
  };
  return {
    cls: 'miss',
    msg: 'Hmmm, that was over 70 cents out — try again, or change the vocal range!'
  };
}

// Score the singing window.
// 1. Trim the first and last 10 % of the window (ignore pitch attack / decay).
// 2. Keep only samples within ±50 ¢ of the target — this naturally excludes
//    silences and any wild mis-detections without needing a separate gate.
// 3. Return the mean pitch of the qualifying samples (in Hz, converted from the
//    mean cents deviation so averaging happens on a perceptually linear scale).
function analyzePitch() {
  const clip     = SING_DUR * 0.10;
  const middle   = pitchLog.filter(s => s.t >= clip && s.t <= SING_DUR - clip);
  const targetHz = currentNote.freq;

  const valid = middle.filter(s => Math.abs(centsFrom(s.hz, targetHz)) <= 50);
  if (valid.length < 3) return null;

  const meanCents = valid.reduce((sum, s) => sum + centsFrom(s.hz, targetHz), 0) / valid.length;
  return targetHz * Math.pow(2, meanCents / 1200);
}

// ── Note playback (piano sample or sine tone) ─────────────────────────────────
function playTone(note, onEnded) {
  stopTone();
  if (!audioCtx) { onEnded(); return; }
  const now = audioCtx.currentTime;

  currentToneGain = audioCtx.createGain();
  currentToneGain.connect(audioCtx.destination);

  if (soundMode === 'piano') {
    // — Piano sample —
    const key    = `${note.name}${note.octave}`;
    const buffer = audioCache.get(key);
    if (!buffer) {
      console.warn('[SingItBack] Sample not cached:', key);
      onEnded(); return;
    }
    currentToneGain.gain.setValueAtTime(0, now);
    currentToneGain.gain.linearRampToValueAtTime(0.8, now + 0.02);

    currentToneOsc = audioCtx.createBufferSource();
    currentToneOsc.buffer = buffer;
    currentToneOsc.connect(currentToneGain);
    currentToneOsc.start(now);

  } else {
    // — Sine tone —
    const attack  = 0.04;
    const sustain = 2.0;
    const release = 0.35;
    const total   = attack + sustain + release;

    currentToneGain.gain.setValueAtTime(0, now);
    currentToneGain.gain.linearRampToValueAtTime(0.38, now + attack);
    currentToneGain.gain.setValueAtTime(0.38, now + attack + sustain);
    currentToneGain.gain.linearRampToValueAtTime(0, now + total);

    currentToneOsc = audioCtx.createOscillator();
    currentToneOsc.type = 'sine';
    currentToneOsc.frequency.value = note.freq;
    currentToneOsc.connect(currentToneGain);
    currentToneOsc.start(now);
    currentToneOsc.stop(now + total + 0.05);
  }

  currentToneOsc.onended = () => {
    currentToneOsc = null; currentToneGain = null;
    onEnded();
  };
}

function stopTone() {
  if (currentToneGain && audioCtx) {
    try {
      currentToneGain.gain.cancelScheduledValues(audioCtx.currentTime);
      currentToneGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.02);
    } catch (_) {}
  }
  if (currentToneOsc) {
    try { currentToneOsc.onended = null; currentToneOsc.stop(); } catch (_) {}
    currentToneOsc = null;
  }
}

// ── RAF game loop ─────────────────────────────────────────────────────────────
function gameLoop(realTime) {
  rafId = requestAnimationFrame(gameLoop);

  // Advance game clock — only when active AND not paused
  // (PLAYING and SINGING cannot be paused, but that's enforced at the UI level;
  //  the clock still ticks normally for those phases)
  if (clockLastReal !== null && gameActive && !gamePaused) {
    clockMs += realTime - clockLastReal;
  }
  clockLastReal = realTime;

  // ── Mic read ──
  let rawHz = null;
  if (analyser) {
    if (!micBuf || micBuf.length !== analyser.fftSize) {
      micBuf = new Float32Array(analyser.fftSize);
    }
    analyser.getFloatTimeDomainData(micBuf);
    rawHz = detectPitch(micBuf, audioCtx.sampleRate);
  }

  // ── Update smoothed tuner value ──
  if (phase === PHASE.SINGING) {
    // Apply octave correction before smoothing so the needle never jumps to a
    // subharmonic (octave below) or overtone — the most common source of erratic
    // "reads flat" behaviour with autocorrelation-style detectors.
    const corrHz      = rawHz !== null ? harmonicCorrect(rawHz, currentNote.freq) : null;
    const smoothedRaw = medianHz(corrHz);
    if (smoothedRaw !== null) {
      const rawCents = Math.max(-300, Math.min(300,
        centsFrom(smoothedRaw, currentNote.freq)));
      // EMA with position-dependent stickiness (see STICKY config above)
      const α = stickyAlpha(smoothCents);
      smoothCents = smoothCents * (1 - α) + rawCents * α;
      // Log octave-corrected Hz for analysis (EMA itself is not logged — it biases median)
      if (corrHz !== null) {
        pitchLog.push({ hz: corrHz, t: phaseT() });
      }
      pitchHoldFrames = PITCH_HOLD;
    } else {
      // No voice: let the hold counter tick down, then hide the needle
      pitchHoldFrames = Math.max(0, pitchHoldFrames - 1);
    }
    pitchDetected = pitchHoldFrames > 0;
  } else {
    // Not in singing window — needle always hidden
    pitchDetected   = false;
    pitchHoldFrames = 0;
  }

  // ── Run phase logic (skip if paused, except unpausable phases) ──
  const canRun = !gamePaused || phase === PHASE.PLAYING || phase === PHASE.SINGING;
  if (gameActive && canRun) {
    switch (phase) {
      case PHASE.LISTEN:   runListenPhase();   break;
      case PHASE.PLAYING:  runPlayingPhase();  break;
      case PHASE.SING:     runSingPhase();     break;
      case PHASE.SINGING:  runSingingPhase();  break;
      case PHASE.FEEDBACK: runFeedbackPhase(); break;
    }
  }

  // ── Draw tuner every frame (even idle) ──
  drawTuner();
}

// ── Helper: compute text opacity for a fade-in → hold → fade-out timeline ────
// Returns 0–1. Timeline: [0 … fd] rise, [fd … fd+vis] plateau, [fd+vis … fd+vis+fd] fall, then 0.
function textOp(t, fadeDur, visDur) {
  if (t < 0)                         return 0;
  if (t < fadeDur)                   return t / fadeDur;
  if (t < fadeDur + visDur)          return 1;
  if (t < fadeDur + visDur + fadeDur) return (fadeDur + visDur + fadeDur - t) / fadeDur;
  return 0;
}

// ── Helper: render the 4→3→2→1 countdown starting at baseT in the phase clock ─
// Returns true when all four numbers have finished.
function runCountdown(t, baseT) {
  const rel = t - baseT;
  if (rel < 0) { setOp(countdownEl, 0); return false; }
  const idx = Math.floor(rel / STEP);
  if (idx >= 4) { setOp(countdownEl, 0); return true; }
  const num    = 4 - idx;
  const stepRel = rel - idx * STEP;
  if (countdownEl.textContent !== String(num)) countdownEl.textContent = num;
  setOp(countdownEl, textOp(stepRel, CD_FD, CD_NV));
  return false;
}

function setOp(el, v) { el.style.opacity = Math.max(0, Math.min(1, v)).toFixed(3); }

// ── Phase: LISTEN (countdown before note plays) ───────────────────────────────
function runListenPhase() {
  const t = phaseT();

  if (!phaseInitted) {
    phaseInitted     = true;
    pitchLog         = [];
    smoothCents      = 0;
    dispBuf.fill(null);
    dispBufIdx       = 0;
    noteEndClockMs   = -1;

    // Pick a random note and tune the bandpass filter to it
    currentNote = notePool[Math.floor(Math.random() * notePool.length)];
    updatePitchFilter(currentNote.freq);

    // Prepare DOM
    feedbackEl.textContent  = '';         // clear previous-round text so it
    feedbackEl.className    = 'feedbackText'; // doesn't expand the container
    mainTextEl.textContent  = 'Listen to the next note in..';
    setOp(mainTextEl, 0);
    setOp(countdownEl, 0);
    setOp(feedbackEl, 0);

    // Update tuner target label (shown even when tuner is inactive)
    tunerTargetLbl.textContent = noteLabel(currentNote);
    updatePauseBtn(false);
  }

  const textEnd = FD + TV + FD;
  setOp(mainTextEl, textOp(t, FD, TV));

  if (t >= textEnd) {
    setOp(mainTextEl, 0);
    if (runCountdown(t, textEnd)) {
      enterPhase(PHASE.PLAYING);
    }
  } else {
    setOp(countdownEl, 0);
  }
}

// ── Phase: PLAYING (note audio plays) ─────────────────────────────────────────
function runPlayingPhase() {
  const t = phaseT();

  if (!phaseInitted) {
    phaseInitted = true;
    mainTextEl.textContent = `Playing ${noteLabel(currentNote)}..`;
    setOp(mainTextEl, 0);
    setOp(countdownEl, 0);
    setOp(feedbackEl, 0);

    noteEndClockMs = -1;
    updatePauseBtn(true); // disable pause during playback

    // Play reference piano sample
    playTone(currentNote, () => {
      if (noteEndClockMs < 0) noteEndClockMs = clockMs;
    });
  }

  // Safety: force-end after MAX_NOTE ms of game clock
  if (noteEndClockMs < 0 && t > MAX_NOTE) noteEndClockMs = clockMs;

  if (noteEndClockMs < 0) {
    // Note still playing — fade text in
    setOp(mainTextEl, Math.min(t / FD, 1));
  } else {
    // Note ended — fade text out, then enter SING countdown
    const sinceEnd = clockMs - noteEndClockMs;
    if (sinceEnd < FD) {
      setOp(mainTextEl, 1 - sinceEnd / FD);
    } else {
      setOp(mainTextEl, 0);
      enterPhase(PHASE.SING);
    }
  }
}

// ── Phase: SING (countdown before singing) ───────────────────────────────────
function runSingPhase() {
  const t = phaseT();

  if (!phaseInitted) {
    phaseInitted           = true;
    mainTextEl.textContent = 'Get ready to sing in..';
    setOp(mainTextEl, 0);
    setOp(countdownEl, 0);
    updatePauseBtn(false); // re-enable pause
  }

  const textEnd = FD + TV + FD;
  setOp(mainTextEl, textOp(t, FD, TV));

  if (t >= textEnd) {
    setOp(mainTextEl, 0);
    if (runCountdown(t, textEnd)) {
      setOp(countdownEl, 0);
      enterPhase(PHASE.SINGING);
    }
  } else {
    setOp(countdownEl, 0);
  }
}

// ── Phase: SINGING (4 s recording window) ────────────────────────────────────
function runSingingPhase() {
  const t = phaseT();

  if (!phaseInitted) {
    phaseInitted    = true;
    pitchLog        = [];
    smoothCents     = 0;
    pitchDetected   = false;
    pitchHoldFrames = 0;
    dispBuf.fill(null);
    dispBufIdx      = 0;

    setOp(mainTextEl, 0);
    setOp(countdownEl, 0);
    setOp(feedbackEl, 0);

    tunerSection.classList.remove('inactive');
    updatePauseBtn(true); // cannot pause during singing
  }

  // Once singing window is over, analyse and show feedback
  if (t >= SING_DUR) {
    tunerSection.classList.add('inactive');
    updatePauseBtn(false);

    const medHz = analyzePitch();
    prepareFeedback(medHz);
    enterPhase(PHASE.FEEDBACK);
  }
}

// ── Phase: FEEDBACK ───────────────────────────────────────────────────────────
function runFeedbackPhase() {
  const t = phaseT();

  if (!phaseInitted) {
    phaseInitted = true;
    updatePauseBtn(false);
  }

  const visTime = FEED_DUR - FD * 2;
  setOp(feedbackEl, textOp(t, FD, visTime));

  if (t >= FEED_DUR) {
    setOp(feedbackEl, 0);
    enterPhase(PHASE.LISTEN);
  }
}

// Set up feedbackEl content before entering FEEDBACK phase
function prepareFeedback(medHz) {
  if (medHz === null) {
    feedbackEl.className     = ‘feedbackText no-voice’;
    feedbackEl.textContent   = "We didn’t hear your voice — try singing louder or check your microphone!";
    sessionIncorrect++;
  } else {
    const deviation = centsFrom(medHz, currentNote.freq);
    const fb        = getFeedback(Math.abs(deviation));
    feedbackEl.className   = `feedbackText ${fb.cls}`;
    feedbackEl.textContent = fb.msg;
    // ≤ 30 ¢ = "perfect" tier → correct; anything wider → incorrect
    if (Math.abs(deviation) <= 30) sessionCorrect++;
    else sessionIncorrect++;
  }
  setOp(feedbackEl, 0);
}

// ── Tuner canvas drawing ──────────────────────────────────────────────────────
const DPR = window.devicePixelRatio || 1;
let tunerCtx = null;

function resizeTunerCanvas() {
  const rect = tunerCanvas.getBoundingClientRect();
  const w    = Math.round(rect.width  * DPR);
  const h    = Math.round(rect.height * DPR);
  if (tunerCanvas.width !== w || tunerCanvas.height !== h) {
    tunerCanvas.width  = w;
    tunerCanvas.height = h;
    tunerCtx = null; // invalidate cached context
  }
}

new ResizeObserver(resizeTunerCanvas).observe(tunerCanvas);

function drawTuner() {
  resizeTunerCanvas();
  if (!tunerCtx) tunerCtx = tunerCanvas.getContext('2d');
  const ctx = tunerCtx;
  const W = tunerCanvas.width;
  const H = tunerCanvas.height;
  if (!W || !H) return;

  ctx.clearRect(0, 0, W, H);

  const active  = (phase === PHASE.SINGING);
  const dCents  = Math.max(-70, Math.min(70, smoothCents));

  // Linear cents → angle mapping.  ±70 ¢ spans the full half-arc.
  const centsToAngle = c => Math.PI * 1.5 + (c / 70) * (Math.PI / 2);

  // ── Geometry ──
  // Center pivot is near the bottom; arc top has clearance for the tick labels.
  const R        = Math.min(W * 0.43, H * 0.80);
  const cx       = W / 2;
  const cy       = R + 32 * DPR;  // ensures arc top is 32px from canvas top

  // ── Arc background ──
  ctx.save();
  ctx.beginPath();
  // Upper semicircle: from π (left/9-o'clock) clockwise through 3π/2 (top) to 2π (right/3-o'clock)
  ctx.arc(cx, cy, R, Math.PI, 0, false);
  ctx.strokeStyle = active ? 'rgba(148,163,184,0.35)' : 'rgba(100,116,139,0.18)';
  ctx.lineWidth   = 4 * DPR;
  ctx.stroke();
  ctx.restore();

  // ── In-tune zone (±30 ¢): filled wedge + highlighted arc ──
  if (active) {
    const zA1 = centsToAngle(-30);
    const zA2 = centsToAngle(30);
    // Filled wedge from pivot out to arc
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, zA1, zA2, false);
    ctx.closePath();
    ctx.fillStyle = 'rgba(34,197,94,0.13)';
    ctx.fill();
    ctx.restore();
    // Highlighted arc edge
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, zA1, zA2, false);
    ctx.strokeStyle = 'rgba(34,197,94,0.55)';
    ctx.lineWidth   = 8 * DPR;
    ctx.stroke();
    ctx.restore();
  }

  // ── Tick marks & labels ──
  // Ticks every 10 cents (-70 to +70); major at 0, ±20, ±40, ±60, ±70.
  const ticks = [-70,-60,-50,-40,-30,-20,-10,0,10,20,30,40,50,60,70];
  ticks.forEach(c => {
    const angle  = centsToAngle(c);
    const isMajor = (c % 20 === 0) || c === 0 || Math.abs(c) === 70;
    const tickLen = (isMajor ? 14 : 8) * DPR;

    // Tick: outer end = arc, inner end = arc - tickLen
    const ox = cx + R * Math.cos(angle);
    const oy = cy + R * Math.sin(angle);
    const ix = cx + (R - tickLen) * Math.cos(angle);
    const iy = cy + (R - tickLen) * Math.sin(angle);

    ctx.save();
    ctx.strokeStyle = active
      ? `rgba(255,255,255,${isMajor ? 0.6 : 0.28})`
      : `rgba(255,255,255,${isMajor ? 0.20 : 0.10})`;
    ctx.lineWidth   = (isMajor ? 2 : 1.5) * DPR;
    ctx.lineCap     = 'round';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ix, iy);
    ctx.stroke();
    ctx.restore();

    // Labels: placed slightly outside the arc (R + 16·DPR) — major ticks only
    if (isMajor) {
      const lr = R + 16 * DPR;
      const lx = cx + lr * Math.cos(angle);
      const ly = cy + lr * Math.sin(angle);
      ctx.save();
      ctx.fillStyle    = active
        ? 'rgba(203,213,225,0.85)'
        : 'rgba(203,213,225,0.28)';
      ctx.font         = `${isMajor ? 11 : 10}px sans-serif`;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c, lx, ly);
      ctx.restore();
    }
  });

  // ── Needle + pivot (only when a clear pitch is detected) ──
  const inTune = active && pitchDetected && Math.abs(dCents) <= 30;

  if (pitchDetected) {
    const angle     = centsToAngle(dCents);
    const nLen      = R * 0.80;
    const nx        = cx + nLen * Math.cos(angle);
    const ny        = cy + nLen * Math.sin(angle);
    const needleCol = inTune ? '#22c55e' : '#4086f6';

    // Needle line
    ctx.save();
    if (inTune) { ctx.shadowColor = 'rgba(34,197,94,0.7)'; ctx.shadowBlur = 12 * DPR; }
    ctx.strokeStyle = needleCol;
    ctx.lineWidth   = 3 * DPR;
    ctx.lineCap     = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(nx, ny);
    ctx.stroke();
    ctx.restore();

    // Centre pivot
    ctx.save();
    if (inTune) { ctx.shadowColor = 'rgba(34,197,94,0.7)'; ctx.shadowBlur = 8 * DPR; }
    ctx.fillStyle = needleCol;
    ctx.beginPath();
    ctx.arc(cx, cy, 6 * DPR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ── Live cents readout ──
  if (active && pitchDetected) {
    const abs   = Math.abs(dCents);
    const sign  = dCents >= 0 ? '+' : '−';
    const label = inTune ? '✓ In tune' : `${sign}${abs.toFixed(0)}¢`;
    tunerCentsLbl.textContent = label;
    tunerCentsLbl.style.color = inTune ? '#22c55e' : 'var(--text-muted)';
  } else {
    tunerCentsLbl.textContent = '—';
    tunerCentsLbl.style.color = '';
  }
}

// ── Button state management ───────────────────────────────────────────────────
function updatePauseBtn(forceDisable) {
  if (forceDisable || !gameActive || phase === PHASE.PLAYING || phase === PHASE.SINGING) {
    pauseBtn.disabled = true;
    if (gamePaused) {
      // If we're somehow paused entering an unpausable phase, force-resume
      gamePaused = false;
    }
    pauseBtn.textContent = 'Pause';
    pauseBtn.classList.remove('paused');
    return;
  }
  pauseBtn.disabled = false;
  pauseBtn.textContent = gamePaused ? 'Resume' : 'Pause';
  pauseBtn.classList.toggle('paused', gamePaused);
}

function setGameActiveUI(active) {
  gameActive = active;
  if (active) {
    beginBtn.textContent = 'End / Restart Game';
    beginBtn.classList.add('game-active');
    beginBtn.classList.remove('pulse');
  } else {
    beginBtn.textContent = 'Begin Game';
    beginBtn.classList.remove('game-active');
    beginBtn.classList.add('pulse');
  }
  updatePauseBtn(false);
}

// ── Start / stop ──────────────────────────────────────────────────────────────
async function startGame(range) {
  rangeKey = range;
  notePool = buildPool(rangeKey);
  if (!notePool.length) return; // safety

  // Reset DOM
  idleHintEl.style.display = 'none';
  mainTextEl.textContent   = '';
  setOp(mainTextEl,  0);
  countdownEl.textContent  = '';
  setOp(countdownEl, 0);
  feedbackEl.textContent   = '';
  feedbackEl.className     = 'feedbackText';
  setOp(feedbackEl,  0);
  tunerSection.classList.add('inactive');
  tunerTargetLbl.textContent = '';
  tunerCentsLbl.textContent  = '—';

  // Start mic (resolves immediately if already running, no-op if unavailable)
  await startMic();

  // Pre-load all piano samples for this range (cached after first load)
  await preloadNotes(notePool);

  // Reset game clock
  clockMs       = 0;
  clockLastReal = null;
  smoothCents     = 0;
  pitchDetected   = false;
  pitchHoldFrames = 0;
  dispBuf.fill(null);
  dispBufIdx      = 0;
  gamePaused      = false;

  // Reset session counters
  sessionCorrect   = 0;
  sessionIncorrect = 0;

  setGameActiveUI(true);
  enterPhase(PHASE.LISTEN);
}

function stopGame() {
  // Save session results before resetting state
  if (gameActive) saveResults();

  // Stop any active tone
  stopTone();
  if (currentToneOsc) { try { currentToneOsc.stop(); } catch(_) {} currentToneOsc = null; }
  currentToneGain = null;

  // Stop mic
  stopMic();

  // Freeze clock
  clockLastReal = null;

  // Reset phase
  phase      = PHASE.IDLE;
  gameActive = false;
  gamePaused = false;

  // Reset DOM
  mainTextEl.textContent   = '';
  setOp(mainTextEl,  0);
  countdownEl.textContent  = '';
  setOp(countdownEl, 0);
  feedbackEl.textContent   = '';
  setOp(feedbackEl,  0);
  tunerSection.classList.add('inactive');
  tunerTargetLbl.textContent = '';
  idleHintEl.style.display   = '';

  setGameActiveUI(false);
}

// ── Results saving ────────────────────────────────────────────────────────────
const LS_KEY = 'et_game_results';

const RANGE_LABELS = {
  low:    'Low (G2–A3)',
  medium: 'Medium (C3–C4)',
  high:   'High (G3–G4)',
};

function saveResults() {
  const total = sessionCorrect + sessionIncorrect;
  if (total === 0) return;
  const accuracy = (sessionCorrect / total) * 100;
  const entry = {
    gameId:    'audiationNotes',
    gameName:  'Audiation: Hum The Note',
    date:      new Date().toISOString(),
    timestamp: Date.now(),
    correct:   sessionCorrect,
    incorrect: sessionIncorrect,
    total,
    accuracy,
    meta:      RANGE_LABELS[rangeKey] || rangeKey,
  };
  try {
    const existing = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
    existing.push(entry);
    localStorage.setItem(LS_KEY, JSON.stringify(existing));
  } catch (e) {
    console.warn('[AudiationNotes] Could not save results:', e);
  }
}

// ── Modal helpers ─────────────────────────────────────────────────────────────
function openModal(el)  { el.classList.remove('hidden'); }
function closeModal(el) { el.classList.add('hidden'); }

// ── Event wiring ──────────────────────────────────────────────────────────────

// Intro
introHomeBtn.addEventListener('click', () => {
  window.location.href = '../../index.html';
});
introBeginBtn.addEventListener('click', () => {
  soundMode = introSoundSelect.value;
  closeModal(introModal);
  startGame(introRangeSelect.value);
});

// Home
homeBtn.addEventListener('click', () => {
  if (gameActive) openModal(leaveModal);
  else window.location.href = '../../index.html';
});

// Leave modal
leaveConfirmBtn.addEventListener('click', () => {
  closeModal(leaveModal);
  stopGame();
  window.location.href = '../../index.html';
});
leaveCancelBtn.addEventListener('click', () => closeModal(leaveModal));

// Begin / End Game
beginBtn.addEventListener('click', () => {
  if (gameActive) {
    stopGame();
    // Re-open intro so player can change range or restart
    requestAnimationFrame(() => openModal(introModal));
  } else {
    openModal(introModal);
  }
});

// Pause / Resume
pauseBtn.addEventListener('click', () => {
  if (!gameActive) return;
  if (phase === PHASE.PLAYING || phase === PHASE.SINGING) return; // enforce no-pause
  gamePaused = !gamePaused;
  updatePauseBtn(false);
});

// Settings
settingsBtn.addEventListener('click', () => {
  settingsRangeSelect.value = rangeKey;
  settingsSoundSelect.value = soundMode;
  openModal(settingsModal);
});
settingsApplyBtn.addEventListener('click', () => {
  const newRange = settingsRangeSelect.value;
  soundMode = settingsSoundSelect.value;
  closeModal(settingsModal);
  stopGame();
  // Small delay to let stop settle before starting
  setTimeout(() => startGame(newRange), 60);
});
settingsCancelBtn.addEventListener('click', () => closeModal(settingsModal));

// Info
infoBtn.addEventListener('click', () => openModal(infoModal));
infoCloseBtn.addEventListener('click', () => closeModal(infoModal));

// Click outside to close modals
[settingsModal, infoModal, leaveModal].forEach(m => {
  m.addEventListener('click', e => { if (e.target === m) closeModal(m); });
});

// ── Init ──────────────────────────────────────────────────────────────────────
(function init() {
  // Honour persisted theme
  if (localStorage.getItem('et_theme') === 'light') {
    document.body.classList.add('light-theme');
  }

  // Start the RAF loop immediately so the tuner canvas is always rendering
  // (even on the idle / intro screen — the dial shows 0-cents grey)
  rafId = requestAnimationFrame(gameLoop);

  // Intro modal is visible by default (no 'hidden' class in HTML)
})();

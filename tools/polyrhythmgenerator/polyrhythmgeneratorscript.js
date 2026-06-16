// =========================================
// polyrhythmgeneratorscript.js
// =========================================

// --- Theme init ---
(function () {
    const saved = localStorage.getItem('et_theme') || 'dark';
    if (saved === 'light') document.body.classList.add('light-theme');
})();

// ─────────────────────────────────────────
// Constants
// ─────────────────────────────────────────

// One cycle = CYCLE_BEATS quarter-notes at the current BPM.
// Rhythm N plays N evenly-spaced beats per cycle.
// At 60 BPM: cycle = 4 s → rhythm 4 fires every 1 s (= BPM pulse).
const CYCLE_BEATS = 4;

// Unique colour per beat-count (index 1–12)
const RHYTHM_COLORS = [
    null,
    '#94a3b8',  //  1 slate
    '#06b6d4',  //  2 cyan
    '#10b981',  //  3 emerald
    '#3b82f6',  //  4 blue
    '#f97316',  //  5 orange
    '#eab308',  //  6 yellow
    '#ec4899',  //  7 pink
    '#8b5cf6',  //  8 violet
    '#ef4444',  //  9 red
    '#14b8a6',  // 10 teal
    '#f59e0b',  // 11 amber
    '#a3e635',  // 12 lime
];

// [downbeat Hz, upbeat Hz] per rhythm (1-indexed)
const RHYTHM_FREQS = [
    null,
    [1047, 880],  //  1
    [988,  784],  //  2
    [880,  659],  //  3  A5 / E5
    [784,  587],  //  4  G5 / D5
    [698,  523],  //  5
    [659,  494],  //  6
    [587,  440],  //  7
    [523,  392],  //  8  C5 / G4
    [494,  370],  //  9
    [440,  330],  // 10  A4 / E4
    [392,  294],  // 11
    [349,  262],  // 12
];

// ─────────────────────────────────────────
// State
// ─────────────────────────────────────────

let isPlaying     = false;
let tempo         = 120;
let audioCtx      = null;
let timerID       = null;
let cycleStartTime = 0;      // audio time when the most recent play started

// Active rhythm set (defaults: 3 and 4)
const activeRhythms = new Set([3, 4]);

// Per-rhythm scheduler state: rhythmState[N] = { nextTime, currentBeat }
const rhythmState  = {};

// Visual event queue: { rhythm, beat, time }
let   visualEvents = [];

// Flash timing maps
const tileFlashData    = {};  // N → { time, isDown }
const vertexFlashTimes = {};  // `${N}_${beat}` → audioCtx time

// ── Sound settings ────────────────────────
// When individual pitches is ON each rhythm uses its own RHYTHM_FREQS pitch.
// The accented downbeat option is locked ON while individual pitches is ON.
let optIndividualPitches = true;
let optAccentedDownbeat  = true;   // only user-controlled when individual pitches is OFF

// Shared pitches used when individual pitches is OFF
const SHARED_DOWN_HZ = 880;
const SHARED_UP_HZ   = 660;

// Deduplication set: prevents multiple rhythms playing the same tone at the same instant.
// Keys are `D_<timeMs>` (downbeat) or `U_<timeMs>` (upbeat when pitches are shared).
const scheduledBeatTimes = new Set();

// ─────────────────────────────────────────
// DOM refs
// ─────────────────────────────────────────

const canvas      = document.getElementById('visuals');
const ctx         = canvas.getContext('2d');
const bpmDisplay  = document.getElementById('bpm-number');
const bpmContainer= document.getElementById('bpm-container');
const polyRatio   = document.getElementById('poly-ratio');
const btnPlay     = document.getElementById('btn-play');
const beatGrid    = document.getElementById('beatGrid');

// Beat tile element map: beatTileEls[N] = div
const beatTileEls = {};

// ─────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────

function hexToRgb(hex) {
    return `${parseInt(hex.slice(1,3),16)}, ${parseInt(hex.slice(3,5),16)}, ${parseInt(hex.slice(5,7),16)}`;
}

function hexToRgba(hex, a) {
    return `rgba(${hexToRgb(hex)}, ${a})`;
}

function cycleDuration() {
    return CYCLE_BEATS * 60 / tempo;
}

// ─────────────────────────────────────────
// Navigation
// ─────────────────────────────────────────

document.getElementById('homeBtn').addEventListener('click', () => {
    if (isPlaying) stopPolyrhythm();
    window.location.href = '../../index.html';
});

// ─────────────────────────────────────────
// Canvas resize
// ─────────────────────────────────────────

function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width  = canvas.clientWidth  * dpr;
    canvas.height = canvas.clientHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
new ResizeObserver(() => requestAnimationFrame(resize)).observe(canvas);
requestAnimationFrame(resize);

// ─────────────────────────────────────────
// Audio engine
// ─────────────────────────────────────────

function initAudio() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
}

function getBeatFrequency(N, beatIdx) {
    if (optIndividualPitches) {
        const [downHz, upHz] = RHYTHM_FREQS[N];
        return beatIdx === 0 ? downHz : upHz;
    }
    // Shared pitch mode
    if (optAccentedDownbeat && beatIdx === 0) return SHARED_DOWN_HZ;
    return SHARED_UP_HZ;
}

function getBeatGain(beatIdx) {
    const scale = 1 / Math.max(1, Math.sqrt(activeRhythms.size));
    const isDown = beatIdx === 0;
    if (optIndividualPitches) {
        // Individual pitches: downbeat always louder
        return (isDown ? 0.55 : 0.28) * scale;
    }
    // Shared pitch mode
    if (optAccentedDownbeat && isDown) return 0.55 * scale;
    return 0.35 * scale;  // uniform when no accent
}

function scheduleRhythmBeat(N, beatIdx, time) {
    // Always queue the visual event
    visualEvents.push({ rhythm: N, beat: beatIdx, time });

    const isDown  = beatIdx === 0;
    const timeKey = Math.round(time * 10000);  // 0.1 ms resolution

    // Deduplication:
    //  • Downbeats: all rhythms fire beat-0 simultaneously — play only once.
    //  • Upbeats when pitches are shared: identical tone, play only once per time slot.
    if (isDown || !optIndividualPitches) {
        const key = `${isDown ? 'D' : 'U'}_${timeKey}`;
        if (scheduledBeatTimes.has(key)) return;
        scheduledBeatTimes.add(key);
    }

    // Synthesise the click tone
    const osc  = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.frequency.value = getBeatFrequency(N, beatIdx);
    gain.gain.setValueAtTime(getBeatGain(beatIdx), time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.06);
    osc.start(time);
    osc.stop(time + 0.06);
}

function scheduler() {
    const lookahead = 0.1;  // seconds ahead to schedule
    const now       = audioCtx.currentTime;
    const dur       = cycleDuration();

    // Purge stale deduplication keys (> 500 ms in the past)
    const cutoff = Math.round((now - 0.5) * 10000);
    for (const key of scheduledBeatTimes) {
        const t = parseInt(key.split('_')[1], 10);
        if (t < cutoff) scheduledBeatTimes.delete(key);
    }

    for (const N of activeRhythms) {
        const rs = rhythmState[N];
        if (!rs) continue;
        const beatInterval = dur / N;

        while (rs.nextTime < now + lookahead) {
            scheduleRhythmBeat(N, rs.currentBeat, rs.nextTime);
            rs.nextTime    += beatInterval;
            rs.currentBeat  = (rs.currentBeat + 1) % N;
        }
    }

    timerID = setTimeout(scheduler, 25);
}

function startPolyrhythm() {
    initAudio();
    const startTime = audioCtx.currentTime + 0.02;
    cycleStartTime  = startTime;
    visualEvents    = [];

    for (const N of activeRhythms) {
        rhythmState[N] = { nextTime: startTime, currentBeat: 0 };
    }

    scheduler();
    btnPlay.textContent = '⏹ Stop';
    btnPlay.classList.add('playing');
    isPlaying = true;
}

function stopPolyrhythm() {
    clearTimeout(timerID);
    timerID = null;
    btnPlay.textContent = '▶ Play';
    btnPlay.classList.remove('playing');
    isPlaying    = false;
    visualEvents = [];
    scheduledBeatTimes.clear();
    // Clear tile filters
    for (const N of activeRhythms) {
        const tile = beatTileEls[N];
        if (tile) tile.style.filter = '';
    }
}

btnPlay.addEventListener('click', () => {
    if (isPlaying) stopPolyrhythm();
    else           startPolyrhythm();
});

// ─────────────────────────────────────────
// Polygon geometry helpers
// ─────────────────────────────────────────

function getVertices(N, cx, cy, R) {
    const verts = [];
    for (let i = 0; i < N; i++) {
        const angle = -Math.PI / 2 + (i / N) * 2 * Math.PI;
        verts.push({ x: cx + R * Math.cos(angle), y: cy + R * Math.sin(angle) });
    }
    return verts;
}

/**
 * Returns the XY position of the moving dot for rhythm N at a given phase (0–1).
 * N=1: orbits the full circumference.
 * N≥2: travels along polygon edges (chords).
 */
function getDotPosition(N, phase, cx, cy, R) {
    if (N === 1) {
        const angle = -Math.PI / 2 + phase * 2 * Math.PI;
        return { x: cx + R * Math.cos(angle), y: cy + R * Math.sin(angle) };
    }
    const verts  = getVertices(N, cx, cy, R);
    const dp     = (phase * N) % N;         // 0 .. N (fractional beat index)
    const seg    = Math.floor(dp) % N;
    const t      = dp - Math.floor(dp);     // 0..1 interpolation within segment
    const v0     = verts[seg];
    const v1     = verts[(seg + 1) % N];
    return {
        x: v0.x + (v1.x - v0.x) * t,
        y: v0.y + (v1.y - v0.y) * t,
    };
}

// ─────────────────────────────────────────
// Draw loop
// ─────────────────────────────────────────

function draw() {
    requestAnimationFrame(draw);

    const dpr = window.devicePixelRatio || 1;
    const cw  = canvas.width  / dpr;
    const ch  = canvas.height / dpr;
    const cx  = cw / 2;
    const cy  = ch / 2;

    ctx.clearRect(0, 0, cw, ch);

    const now  = audioCtx ? audioCtx.currentTime : 0;
    const R    = Math.min(cw, ch) * 0.41;  // polygon radius

    // ── Process queued visual events ──────
    while (visualEvents.length > 0 && visualEvents[0].time <= now + 0.015) {
        const ev = visualEvents.shift();
        tileFlashData[ev.rhythm]                      = { time: ev.time, isDown: ev.beat === 0 };
        vertexFlashTimes[`${ev.rhythm}_${ev.beat}`]   = ev.time;
    }

    // ── Global bar phase (0–1 within current cycle) ──
    const dur   = cycleDuration();
    const phase = isPlaying
        ? ((Math.max(0, now - cycleStartTime)) % dur) / dur
        : 0;

    // ── Reference circle ──────────────────
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth   = 1.5;
    ctx.shadowBlur  = 0;
    ctx.stroke();

    // Sort: draw larger polygons first (they sit behind smaller ones)
    const sorted = [...activeRhythms].sort((a, b) => b - a);

    // ── Pass 1: polygon lines ─────────────
    for (const N of sorted) {
        const color = RHYTHM_COLORS[N];
        const rgb   = hexToRgb(color);

        if (N === 1) continue;  // single point — no edges to draw

        const verts = getVertices(N, cx, cy, R);
        ctx.beginPath();
        ctx.moveTo(verts[0].x, verts[0].y);
        for (let i = 1; i < N; i++) ctx.lineTo(verts[i].x, verts[i].y);
        ctx.closePath();
        ctx.strokeStyle = `rgba(${rgb}, 0.45)`;
        ctx.lineWidth   = 2;
        ctx.shadowBlur  = 0;
        ctx.stroke();
    }

    // ── Pass 2: vertex dots ───────────────
    for (const N of sorted) {
        const color = RHYTHM_COLORS[N];
        const verts = getVertices(N, cx, cy, R);

        for (let i = 0; i < N; i++) {
            const v        = verts[i];
            const key      = `${N}_${i}`;
            const flashAge = now - (vertexFlashTimes[key] ?? -Infinity);
            const flash    = (flashAge >= 0 && flashAge < 1.2)
                              ? Math.exp(-flashAge * 5) : 0;
            const vR       = 4.5 + flash * 7;

            ctx.beginPath();
            ctx.arc(v.x, v.y, vR, 0, Math.PI * 2);
            ctx.fillStyle  = color;
            ctx.shadowBlur = 6 + flash * 20;
            ctx.shadowColor = color;
            ctx.fill();
            ctx.shadowBlur = 0;
        }
    }

    // ── Pass 3: moving dots ───────────────
    for (const N of sorted) {
        const color  = RHYTHM_COLORS[N];
        const dotPos = getDotPosition(N, phase, cx, cy, R);

        // Outer glow
        ctx.beginPath();
        ctx.arc(dotPos.x, dotPos.y, 9, 0, Math.PI * 2);
        ctx.fillStyle   = color;
        ctx.shadowBlur  = 22;
        ctx.shadowColor = color;
        ctx.fill();

        // Inner white core
        ctx.beginPath();
        ctx.arc(dotPos.x, dotPos.y, 4, 0, Math.PI * 2);
        ctx.fillStyle  = '#ffffff';
        ctx.shadowBlur = 0;
        ctx.fill();
    }

    // ── Centre dot ────────────────────────
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle  = 'rgba(255,255,255,0.2)';
    ctx.shadowBlur = 0;
    ctx.fill();

    // ── Beat tile flash (DOM update) ──────
    for (const N of activeRhythms) {
        const tile = beatTileEls[N];
        if (!tile) continue;
        const fd       = tileFlashData[N];
        const flashAge = fd ? (now - fd.time) : Infinity;
        if (flashAge >= 0 && flashAge < 0.5) {
            const intensity = fd.isDown ? 2.2 : 1.4;
            const flash     = Math.exp(-flashAge * 12);
            tile.style.filter = `brightness(${1 + intensity * flash})`;
        } else {
            tile.style.filter = '';
        }
    }
}
requestAnimationFrame(draw);

// ─────────────────────────────────────────
// Beat tile management
// ─────────────────────────────────────────

function setTileActive(N) {
    const tile  = beatTileEls[N];
    const color = RHYTHM_COLORS[N];
    tile.classList.add('beat-tile--active');
    tile.style.color           = color;
    tile.style.borderColor     = color;
    tile.style.backgroundColor = hexToRgba(color, 0.18);
}

function setTileInactive(N) {
    const tile = beatTileEls[N];
    tile.classList.remove('beat-tile--active');
    tile.style.color           = '';
    tile.style.borderColor     = '';
    tile.style.backgroundColor = '';
    tile.style.filter          = '';
}

function buildBeatTiles() {
    beatGrid.innerHTML = '';
    for (let N = 1; N <= 12; N++) {
        const tile    = document.createElement('div');
        tile.className = 'beat-tile';
        tile.dataset.n = N;
        tile.textContent = N;
        tile.addEventListener('click', () => toggleRhythm(N));
        beatGrid.appendChild(tile);
        beatTileEls[N] = tile;

        if (activeRhythms.has(N)) setTileActive(N);
    }
}

function toggleRhythm(N) {
    if (activeRhythms.has(N)) {
        activeRhythms.delete(N);
        delete rhythmState[N];
        delete tileFlashData[N];
        for (let i = 0; i < N; i++) delete vertexFlashTimes[`${N}_${i}`];
        setTileInactive(N);
    } else {
        activeRhythms.add(N);
        if (isPlaying) {
            // Sync new rhythm to the start of the next cycle
            const dur  = cycleDuration();
            const el   = audioCtx.currentTime - cycleStartTime;
            const next = cycleStartTime + (Math.floor(el / dur) + 1) * dur;
            rhythmState[N] = { nextTime: next, currentBeat: 0 };
        }
        setTileActive(N);
    }
    updateRatioDisplay();
}

function updateRatioDisplay() {
    const sorted = [...activeRhythms].sort((a, b) => a - b);
    polyRatio.textContent = sorted.length ? sorted.join('/') : '—';
}

// ─────────────────────────────────────────
// BPM drag / click-to-type
// ─────────────────────────────────────────

let isDragging = false;
let hasDragged = false;
let startY     = 0;
let startTempo = 0;

bpmContainer.addEventListener('pointerdown', (e) => {
    if (document.getElementById('bpm-edit-input')) return;
    isDragging = true;
    hasDragged = false;
    startY     = e.clientY;
    startTempo = tempo;
    bpmContainer.setPointerCapture(e.pointerId);
});

bpmContainer.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const delta = startY - e.clientY;
    if (Math.abs(delta) > 4) hasDragged = true;
    if (!hasDragged) return;
    tempo = Math.max(20, Math.min(300, startTempo + Math.floor(delta / 3.5)));
    bpmDisplay.textContent = tempo;
});

bpmContainer.addEventListener('pointerup', (e) => {
    if (!isDragging) return;
    isDragging = false;
    bpmContainer.releasePointerCapture(e.pointerId);
    if (!hasDragged) enterBpmEditMode();
});

function enterBpmEditMode() {
    const numEl = document.getElementById('bpm-number');
    if (document.getElementById('bpm-edit-input')) return;

    const input    = document.createElement('input');
    input.type      = 'number';
    input.value     = tempo;
    input.min       = 20;
    input.max       = 300;
    input.className = 'poly-bpm-input';
    input.id        = 'bpm-edit-input';

    numEl.style.display = 'none';
    numEl.parentNode.insertBefore(input, numEl);
    input.focus();
    input.select();

    function commit() {
        const v = parseInt(input.value);
        if (v >= 20 && v <= 300) { tempo = v; bpmDisplay.textContent = tempo; }
        input.remove();
        numEl.style.display = '';
    }

    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter')  { e.preventDefault(); input.blur(); }
        if (e.key === 'Escape') { input.remove(); numEl.style.display = ''; }
    });
}

// ─────────────────────────────────────────
// Reset
// ─────────────────────────────────────────

document.getElementById('btn-reset').addEventListener('click', () => {
    if (isPlaying) stopPolyrhythm();
    tempo = 120;
    bpmDisplay.textContent = tempo;
    activeRhythms.clear();
    activeRhythms.add(3);
    activeRhythms.add(4);
    // Clear all flash state
    for (let N = 1; N <= 12; N++) {
        delete tileFlashData[N];
        for (let i = 0; i < N; i++) delete vertexFlashTimes[`${N}_${i}`];
    }
    buildBeatTiles();
    updateRatioDisplay();
});

// ─────────────────────────────────────────
// Settings (inline in beat tile)
// ─────────────────────────────────────────

const togglePitches  = document.getElementById('toggle-pitches');
const toggleAccent   = document.getElementById('toggle-accent');

function applyToggleVisual(btn, isOn) {
    btn.textContent = isOn ? 'ON' : 'OFF';
    btn.classList.toggle('poly-toggle--on',  isOn);
    btn.classList.toggle('poly-toggle--off', !isOn);
}

function updateAccentLock() {
    // Accent toggle is only user-controllable when individual pitches is OFF
    const locked = optIndividualPitches;
    toggleAccent.disabled = locked;
    toggleAccent.classList.toggle('poly-toggle--locked', locked);
}

togglePitches.addEventListener('click', () => {
    optIndividualPitches = !optIndividualPitches;
    applyToggleVisual(togglePitches, optIndividualPitches);

    if (optIndividualPitches) {
        // Force accent back on when switching to individual pitches
        optAccentedDownbeat = true;
        applyToggleVisual(toggleAccent, true);
    }
    updateAccentLock();
    // Clear dedup cache so new pitch rules apply immediately
    scheduledBeatTimes.clear();
});

toggleAccent.addEventListener('click', () => {
    if (optIndividualPitches) return; // locked — shouldn't fire but guard anyway
    optAccentedDownbeat = !optAccentedDownbeat;
    applyToggleVisual(toggleAccent, optAccentedDownbeat);
    scheduledBeatTimes.clear();
});

// ─────────────────────────────────────────
// Boot
// ─────────────────────────────────────────

buildBeatTiles();
updateRatioDisplay();

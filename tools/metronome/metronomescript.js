// =========================================
// metronomescript.js — Metronome Tool
// =========================================

// --- Theme init (matches the rest of the app) ---
(function() {
    const saved = localStorage.getItem('et_theme') || 'dark';
    if (saved === 'light') document.body.classList.add('light-theme');
})();

// --- Core Metronome State ---
let isPlaying = false;
let tempo = 80;

let meter1 = { beats: 4 };
let meter2 = { beats: 4 };
let useMeter2 = false;
let subdivisions = 1;
let swingRatio   = 0;   // 0 = straight; >0 = fraction of beat-pair for the long note

// --- Web Audio Engine Variables ---
let audioCtx = null;
let nextNoteTime = 0.0;
let currentBeatInBar = 0;
let currentSubdivision = 0;
let currentBarIndex = 0;
let timerID = null;

let visualEvents = [];
let activeRings = [];

// --- Color Configuration ---
const COLOR_M1_DOWNBEAT = '#10b981'; // Green
const COLOR_M1_UPBEAT   = '#3b82f6'; // Blue
const COLOR_M1_SUBDIV   = '#3b82f6';

const COLOR_M2_DOWNBEAT = '#f97316'; // Orange
const COLOR_M2_UPBEAT   = '#eab308'; // Yellow
const COLOR_M2_SUBDIV   = '#eab308';

// --- DOM Elements ---
const canvas         = document.getElementById('visuals');
const ctx            = canvas.getContext('2d');
const bpmDisplay   = document.getElementById('bpm-number');
const bpmContainer = document.getElementById('bpm-container');
const btnPlay        = document.getElementById('btn-play');

const inpM1Beats      = document.getElementById('m1-beats');
const inpM2Beats      = document.getElementById('m2-beats');
const selSubdivisions = document.getElementById('subdivisions');
const ctrlBpm         = document.getElementById('ctrl-bpm');

// --- Home navigation ---
document.getElementById('homeBtn').addEventListener('click', () => {
    if (isPlaying) toggleMetronome(); // stop audio before leaving
    window.location.href = '../../index.html';
});

// --- Canvas resize ---
function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width  = canvas.clientWidth  * dpr;
    canvas.height = canvas.clientHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // reset + scale in one call, never accumulates
}
window.addEventListener('resize', resize);
// ResizeObserver catches any size change (padding, layout shift, etc.), not just window resize
new ResizeObserver(() => requestAnimationFrame(resize)).observe(canvas);
requestAnimationFrame(resize); // initial sizing after layout is painted

// --- Audio ---
function initAudio() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
}

function nextNote() {
    const secondsPerBeat = 60.0 / tempo;
    let interval;

    if (swingRatio > 0 && subdivisions > 1) {
        // Swing: pairs of subs alternate long / short
        const pairDur = 2 * secondsPerBeat / subdivisions;
        interval = (currentSubdivision % 2 === 0)
            ? swingRatio       * pairDur   // long note (downswing)
            : (1 - swingRatio) * pairDur;  // short note (upswing)
    } else {
        interval = secondsPerBeat / subdivisions;
    }

    nextNoteTime += interval;
    currentSubdivision++;

    if (currentSubdivision >= subdivisions) {
        currentSubdivision = 0;
        currentBeatInBar++;

        const currentMeter = (useMeter2 && currentBarIndex === 1) ? meter2 : meter1;
        if (currentBeatInBar >= currentMeter.beats) {
            currentBeatInBar = 0;
            if (useMeter2) {
                currentBarIndex = currentBarIndex === 0 ? 1 : 0;
            }
        }
    }
}

function scheduleNote(beatNumber, subDivNumber, time, barIdx) {
    visualEvents.push({ beat: beatNumber, subdiv: subDivNumber, time, bar: barIdx });

    const osc      = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    if (subDivNumber === 0) {
        if (beatNumber === 0) {
            osc.frequency.value = 880.0;
            gainNode.gain.setValueAtTime(0.8, time);
        } else {
            osc.frequency.value = 523.25;
            gainNode.gain.setValueAtTime(0.5, time);
        }
    } else {
        osc.frequency.value = 329.63;
        gainNode.gain.setValueAtTime(0.2, time);
    }

    gainNode.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
    osc.start(time);
    osc.stop(time + 0.04);
}

function scheduler() {
    while (nextNoteTime < audioCtx.currentTime + 0.1) {
        scheduleNote(currentBeatInBar, currentSubdivision, nextNoteTime, currentBarIndex);
        nextNote();
    }
    timerID = setTimeout(scheduler, 25.0);
}

function toggleMetronome() {
    initAudio();
    isPlaying = !isPlaying;

    if (isPlaying) {
        currentBeatInBar   = 0;
        currentSubdivision = 0;
        currentBarIndex    = 0;
        nextNoteTime       = audioCtx.currentTime + 0.02;
        visualEvents       = [];
        activeRings        = [];
        scheduler();
        btnPlay.textContent = '⏹ Stop';
        btnPlay.classList.add('playing');
    } else {
        clearTimeout(timerID);
        btnPlay.textContent = '▶ Play';
        btnPlay.classList.remove('playing');
    }
}

// --- Rendering ---
function hexToRgb(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `${r}, ${g}, ${b}`;
}

let lastWholeBeatNum    = 0;
let lastWholeBeatBarNum = 0;
let lastWholeBeatTime   = 0;

function draw() {
    requestAnimationFrame(draw);
    const cw = canvas.width  / window.devicePixelRatio;
    const ch = canvas.height / window.devicePixelRatio;
    const cx = cw / 2;
    const cy = ch / 2;

    ctx.clearRect(0, 0, cw, ch);

    let currentTime = audioCtx ? audioCtx.currentTime : 0;
    const maxRadius = Math.min(cw, ch) * 0.48;

    // Process visual events
    while (visualEvents.length > 0 && visualEvents[0].time < currentTime + 0.04) {
        const ev = visualEvents.shift();

        let ringColor   = (ev.bar === 0) ? COLOR_M1_SUBDIV : COLOR_M2_SUBDIV;
        let startRadius = maxRadius * 1.0;

        if (ev.subdiv === 0) {
            lastWholeBeatNum    = ev.beat;
            lastWholeBeatBarNum = ev.bar;
            lastWholeBeatTime   = ev.time;

            if (ev.beat === 0) {
                ringColor   = (ev.bar === 0) ? COLOR_M1_DOWNBEAT : COLOR_M2_DOWNBEAT;
                startRadius = maxRadius * 0.9;
            } else {
                ringColor   = (ev.bar === 0) ? COLOR_M1_UPBEAT : COLOR_M2_UPBEAT;
                startRadius = maxRadius * 0.75;
            }
        } else {
            startRadius = maxRadius * 0.55;
        }

        activeRings.push({ spawnTime: ev.time, initialRadius: startRadius, color: ringColor });
    }

    // Draw rings
    activeRings = activeRings.filter(ring => {
        const age = currentTime - ring.spawnTime;
        if (age < 0) return true;

        const lifetime = 0.5;
        if (age >= lifetime) return false;

        const progress      = age / lifetime;
        const intensity     = Math.exp(-progress * 4);
        const currentRadius = ring.initialRadius * (1 - (progress * 0.4));

        if (intensity > 0.01 && currentRadius > 5) {
            const rgb = hexToRgb(ring.color);

            ctx.beginPath();
            ctx.arc(cx, cy, currentRadius, 0, 2 * Math.PI);
            ctx.lineWidth   = 4;
            ctx.strokeStyle = `rgba(${rgb}, ${intensity})`;
            ctx.shadowBlur  = 20 * intensity;
            ctx.shadowColor = ring.color;
            ctx.stroke();

            const grad = ctx.createRadialGradient(cx, cy, Math.max(0, currentRadius - 40), cx, cy, currentRadius);
            grad.addColorStop(0, `rgba(${rgb}, 0)`);
            grad.addColorStop(1, `rgba(${rgb}, ${intensity * 0.25})`);
            ctx.beginPath();
            ctx.arc(cx, cy, currentRadius, 0, 2 * Math.PI);
            ctx.fillStyle  = grad;
            ctx.fill();
            ctx.shadowBlur = 0;
        }
        return true;
    });

    // Centre solid circle with beat number
    // Radius matches the smallest ring at end of its lifetime: maxRadius * 0.55 * (1 - 0.4) ≈ 0.33
    const centerR  = maxRadius * 0.33;
    const beatFill = lastWholeBeatBarNum === 1
        ? (lastWholeBeatNum === 0 ? COLOR_M2_DOWNBEAT : COLOR_M2_UPBEAT)
        : (lastWholeBeatNum === 0 ? COLOR_M1_DOWNBEAT : COLOR_M1_UPBEAT);

    ctx.beginPath();
    ctx.arc(cx, cy, centerR, 0, 2 * Math.PI);
    ctx.fillStyle  = beatFill;
    ctx.shadowBlur = 12;
    ctx.shadowColor = beatFill;
    ctx.fill();
    ctx.shadowBlur = 0;

    const fontSize = Math.max(12, Math.round(centerR * 1.1));
    ctx.font         = `900 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle    = '#ffffff';
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(lastWholeBeatNum + 1), cx, cy);

    // Beat-indicator dots: current beat stays fully lit, all others dim
    for (let i = 0; i < meter1.beats; i++) {
        const el = document.getElementById(`mdot-0-${i}`);
        if (!el) continue;
        el.style.opacity = (lastWholeBeatBarNum === 0 && lastWholeBeatNum === i) ? 1.0 : 0.15;
    }
    if (useMeter2) {
        for (let j = 0; j < meter2.beats; j++) {
            const el = document.getElementById(`mdot-1-${j}`);
            if (!el) continue;
            el.style.opacity = (lastWholeBeatBarNum === 1 && lastWholeBeatNum === j) ? 1.0 : 0.15;
        }
    }
}
requestAnimationFrame(draw);

// --- Beat indicator dots (HTML, single row inside ring area) ---
function updateBeatDots() {
    const strip = document.getElementById('beatDots');
    strip.innerHTML = '';

    const total = meter1.beats + (useMeter2 ? meter2.beats : 0);
    const sz    = total <= 8 ? 16 : total <= 14 ? 12 : 9; // shrink for busy bars

    for (let i = 0; i < meter1.beats; i++) {
        const d = document.createElement('div');
        d.className = `metro-dot ${i === 0 ? 'metro-dot-down1' : 'metro-dot-beat1'}`;
        d.id = `mdot-0-${i}`;
        d.style.width = d.style.height = sz + 'px';
        strip.appendChild(d);
    }

    if (useMeter2) {
        // Thin vertical separator between bars
        const sep = document.createElement('div');
        sep.className = 'metro-dot-sep';
        sep.style.height = sz + 'px';
        strip.appendChild(sep);

        for (let j = 0; j < meter2.beats; j++) {
            const d = document.createElement('div');
            d.className = `metro-dot ${j === 0 ? 'metro-dot-down2' : 'metro-dot-beat2'}`;
            d.id = `mdot-1-${j}`;
            d.style.width = d.style.height = sz + 'px';
            strip.appendChild(d);
        }
    }
}

// --- Controls sync ---
function SyncControlsToData() {
    meter1.beats = parseInt(inpM1Beats.value) || 1;

    const m2Val = parseInt(inpM2Beats.value) || 0;
    useMeter2    = m2Val > 0;
    if (useMeter2) meter2.beats = m2Val;

    const subVal = selSubdivisions.value;
    if (subVal.startsWith('swing-')) {
        const parts = subVal.split('-');
        subdivisions = parseInt(parts[1]);
        swingRatio   = parseFloat(parts[2]);
    } else {
        subdivisions = parseInt(subVal) || 1;
        swingRatio   = 0;
    }
    updateSummaryView();
    updateBeatDots();
}

function updateSummaryView() {
    bpmDisplay.textContent = tempo;
    ctrlBpm.value = tempo;
}

[inpM1Beats, inpM2Beats, selSubdivisions].forEach(el => {
    el.addEventListener('input', SyncControlsToData);
});

ctrlBpm.addEventListener('input', () => {
    const v = parseInt(ctrlBpm.value);
    if (v >= 10 && v <= 300) { tempo = v; bpmDisplay.textContent = tempo; }
});

// --- Drag BPM (click = type, drag = scrub) ---
let isDragging = false;
let hasDragged = false;
let startY     = 0;
let startTempo = 0;

bpmContainer.addEventListener('pointerdown', (e) => {
    // Ignore if the inline edit input is already open
    if (document.getElementById('bpm-edit-input')) return;
    isDragging = true;
    hasDragged = false;
    startY     = e.clientY;
    startTempo = tempo;
    bpmContainer.setPointerCapture(e.pointerId);
});

bpmContainer.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const deltaY = startY - e.clientY;
    if (Math.abs(deltaY) > 4) hasDragged = true;
    if (!hasDragged) return;
    tempo = Math.max(10, Math.min(300, startTempo + Math.floor(deltaY / 3.5)));
    updateSummaryView();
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

    const input = document.createElement('input');
    input.type      = 'number';
    input.value     = tempo;
    input.min       = 10;
    input.max       = 300;
    input.className = 'metro-bpm-input';
    input.id        = 'bpm-edit-input';

    numEl.style.display = 'none';
    numEl.parentNode.insertBefore(input, numEl);
    input.focus();
    input.select();

    function commit() {
        const v = parseInt(input.value);
        if (v >= 10 && v <= 300) { tempo = v; updateSummaryView(); }
        input.remove();
        numEl.style.display = '';
    }

    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter')  { e.preventDefault(); input.blur(); }
        if (e.key === 'Escape') { input.remove(); numEl.style.display = ''; }
    });
}

// --- Tap tempo ---
let tapTimes = [];
document.getElementById('btn-tap').addEventListener('click', () => {
    initAudio();
    const now = audioCtx.currentTime;
    tapTimes.push(now);
    tapTimes = tapTimes.filter(t => now - t < 2.5);

    if (tapTimes.length >= 2) {
        let sum = 0;
        for (let i = 1; i < tapTimes.length; i++) sum += (tapTimes[i] - tapTimes[i - 1]);
        tempo = Math.max(10, Math.min(300, Math.round(60 / (sum / (tapTimes.length - 1)))));
        updateSummaryView();
    }
});

// --- Reset ---
document.getElementById('btn-reset').addEventListener('click', () => {
    tempo                 = 80;
    inpM1Beats.value      = 4;
    inpM2Beats.value      = 0;
    selSubdivisions.value = 1;
    SyncControlsToData();
});

// --- Play/Stop ---
btnPlay.addEventListener('click', toggleMetronome);

// --- Boot ---
SyncControlsToData();

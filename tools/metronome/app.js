// --- Core Metronome State ---
let isPlaying = false;
let tempo =80;

let meter1 = { beats: 4 };
let meter2 = { beats: 4 };
let useMeter2 = false;
let subdivisions = 1;

// --- Web Audio Engine Variables ---
let audioCtx = null;
let nextNoteTime = 0.0;
let currentBeatInBar = 0; 
let currentSubdivision = 0;
let currentBarIndex = 0; 
let timerID = null;

let visualEvents = [];
let activeRings = []; 

// --- Color Configuration Maps ---
const COLOR_M1_DOWNBEAT = '#10b981'; // Green
const COLOR_M1_UPBEAT = '#3b82f6';   // Blue
const COLOR_M1_SUBDIV = '#3b82f6';   // Purple

const COLOR_M2_DOWNBEAT = '#f97316'; // Orange
const COLOR_M2_UPBEAT = '#eab308';   // Yellow
const COLOR_M2_SUBDIV = '#eab308';   // Pink

// --- DOM Elements ---
const canvas = document.getElementById('visuals');
const ctx = canvas.getContext('2d');
const bpmDisplay = document.getElementById('bpm-number');
const summaryDisplay = document.getElementById('summary');
const bpmContainer = document.getElementById('bpm-container');
const btnPlay = document.getElementById('btn-play');

const inpM1Beats = document.getElementById('m1-beats');
const chkEnableM2 = document.getElementById('enable-m2');
const inpM2Beats = document.getElementById('m2-beats');
const selSubdivisions = document.getElementById('subdivisions');
const m2ControlsFrame = document.getElementById('m2-controls');

function resize() {
    canvas.width = canvas.clientWidth * window.devicePixelRatio;
    canvas.height = canvas.clientHeight * window.devicePixelRatio;
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
}
window.addEventListener('resize', resize);
resize();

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
    const secondsPerSubdivision = secondsPerBeat / subdivisions;

    nextNoteTime += secondsPerSubdivision;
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
    visualEvents.push({
        beat: beatNumber,
        subdiv: subDivNumber,
        time: time,
        bar: barIdx
    });

    const osc = audioCtx.createOscillator();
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
        currentBeatInBar = 0;
        currentSubdivision = 0;
        currentBarIndex = 0;
        nextNoteTime = audioCtx.currentTime + 0.02;
        visualEvents = [];
        activeRings = [];
        scheduler();
        btnPlay.textContent = 'Stop';
        btnPlay.classList.add('playing');
    } else {
        clearTimeout(timerID);
        btnPlay.textContent = 'Play';
        btnPlay.classList.remove('playing');
    }
}

function hexToRgb(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `${r}, ${g}, ${b}`;
}

// --- Graphical Rendering Animation Pipeline ---
let lastWholeBeatNum = 0;
let lastWholeBeatBarNum = 0;
let lastWholeBeatTime = 0;

function draw() {
    requestAnimationFrame(draw);
    const cw = canvas.width / window.devicePixelRatio;
    const ch = canvas.height / window.devicePixelRatio;
    const cx = cw / 2;
    const cy = ch / 2;

    ctx.clearRect(0, 0, cw, ch);

    let currentTime = audioCtx ? audioCtx.currentTime : 0;
    const maxRadius = Math.min(cw, ch) * 0.42;

    // Process incoming audio events
    while (visualEvents.length > 0 && visualEvents[0].time < currentTime + 0.04) {
        const ev = visualEvents.shift();
        
        let ringColor = (ev.bar === 0) ? COLOR_M1_SUBDIV : COLOR_M2_SUBDIV;
        let startRadius = maxRadius * 1.0; 

        if (ev.subdiv === 0) {
            lastWholeBeatNum = ev.beat;
            lastWholeBeatBarNum = ev.bar;
            lastWholeBeatTime = ev.time;

            if (ev.beat === 0) {
                ringColor = (ev.bar === 0) ? COLOR_M1_DOWNBEAT : COLOR_M2_DOWNBEAT;
                startRadius = maxRadius * 1.0; 
            } else {
                ringColor = (ev.bar === 0) ? COLOR_M1_UPBEAT : COLOR_M2_UPBEAT;
                startRadius = maxRadius * 0.75; 
            }
        } else {
            startRadius = maxRadius * 0.55; 
        }

        activeRings.push({
            spawnTime: ev.time,
            initialRadius: startRadius,
            color: ringColor
        });
    }

    // 1. Render Active Rings (Shrink & Fade System)
    activeRings = activeRings.filter(ring => {
        const age = currentTime - ring.spawnTime;
        if (age < 0) return true; 

        const lifetime = 0.5;
        if (age >= lifetime) return false; 

        const progress = age / lifetime;
        const intensity = Math.exp(-progress * 4); 
        const currentRadius = ring.initialRadius * (1 - (progress * 0.4));

        if (intensity > 0.01 && currentRadius > 5) {
            const rgb = hexToRgb(ring.color);
            
            ctx.beginPath();
            ctx.arc(cx, cy, currentRadius, 0, 2 * Math.PI);
            ctx.lineWidth = 4;
            ctx.strokeStyle = `rgba(${rgb}, ${intensity})`;
            ctx.shadowBlur = 20 * intensity;
            ctx.shadowColor = ring.color;
            ctx.stroke();

            const grad = ctx.createRadialGradient(cx, cy, Math.max(0, currentRadius - 40), cx, cy, currentRadius);
            grad.addColorStop(0, `rgba(${rgb}, 0)`);
            grad.addColorStop(1, `rgba(${rgb}, ${intensity * 0.25})`);
            
            ctx.beginPath();
            ctx.arc(cx, cy, currentRadius, 0, 2 * Math.PI);
            ctx.fillStyle = grad;
            ctx.fill();
            ctx.shadowBlur = 0; 
        }
        return true;
    });

    // 2. Draw Continuous Multi-Bar Dot Layout Phrase Array
    const dotRadius = 8;
    const spacing = 28;
    const barGap = 20; // Structural physical gap separating Bar 1 dots from Bar 2 dots visually

    let totalDotsCount = meter1.beats;
    if (useMeter2) totalDotsCount += meter2.beats;

    // Calculate layout parameters to center the combined horizontal chain
    let totalRowWidth = (meter1.beats - 1) * spacing;
    if (useMeter2) {
        totalRowWidth += barGap + (meter2.beats - 1) * spacing;
    }
    const startX = cx - totalRowWidth / 2;
    const dotY = cy + maxRadius + 25;

    const timeSinceLastWholeBeat = currentTime - lastWholeBeatTime;

    // Draw Bar 1 Chain Array
    for (let i = 0; i < meter1.beats; i++) {
        const currentDotX = startX + i * spacing;
        ctx.beginPath();
        ctx.arc(currentDotX, dotY, dotRadius, 0, 2 * Math.PI);
        
        let alpha = 0.15;
        let dotColor = (i === 0) ? COLOR_M1_DOWNBEAT : COLOR_M1_UPBEAT;

        // Flash if playhead is strictly running inside Bar 1 at this exact index position
        if (lastWholeBeatBarNum === 0 && lastWholeBeatNum === i && timeSinceLastWholeBeat >= 0 && timeSinceLastWholeBeat < 0.4) {
            alpha = 0.15 + (0.85 * Math.exp(-timeSinceLastWholeBeat * 8));
        }

        ctx.fillStyle = dotColor;
        ctx.globalAlpha = alpha;
        ctx.fill();
        ctx.globalAlpha = 1.0;
    }

    // Draw Bar 2 Chain Array immediately next to Bar 1 if enabled
    if (useMeter2) {
        const bar2StartX = startX + (meter1.beats - 1) * spacing + spacing + barGap;

        for (let j = 0; j < meter2.beats; j++) {
            const currentDotX = bar2StartX + j * spacing;
            ctx.beginPath();
            ctx.arc(currentDotX, dotY, dotRadius, 0, 2 * Math.PI);
            
            let alpha = 0.15;
            let dotColor = (j === 0) ? COLOR_M2_DOWNBEAT : COLOR_M2_UPBEAT;

            // Flash if playhead is strictly running inside Bar 2 at this exact index position
            if (lastWholeBeatBarNum === 1 && lastWholeBeatNum === j && timeSinceLastWholeBeat >= 0 && timeSinceLastWholeBeat < 0.4) {
                alpha = 0.15 + (0.85 * Math.exp(-timeSinceLastWholeBeat * 8));
            }

            ctx.fillStyle = dotColor;
            ctx.globalAlpha = alpha;
            ctx.fill();
            ctx.globalAlpha = 1.0;
        }
    }
}
requestAnimationFrame(draw);

// --- State Change Synchronizer ---
function SyncControlsToData() {
    meter1.beats = parseInt(inpM1Beats.value) || 1;
    
    useMeter2 = chkEnableM2.checked;
    if (useMeter2) {
        m2ControlsFrame.classList.remove('disabled-state');
        inpM2Beats.disabled = false;
        meter2.beats = parseInt(inpM2Beats.value) || 4;
    } else {
        m2ControlsFrame.classList.add('disabled-state');
        inpM2Beats.disabled = true;
    }

    subdivisions = parseInt(selSubdivisions.value) || 1;
    updateSummaryView();
}

function updateSummaryView() {
    bpmDisplay.textContent = tempo;
    let text = `${tempo} BPM | ${meter1.beats} Beat${meter1.beats > 1 ? 's' : ''}`;
    if (useMeter2) text += ` & ${meter2.beats} Beat${meter2.beats > 1 ? 's' : ''}`;
    text += ` | ${subdivisions}x Sub`;
    summaryDisplay.textContent = text;
}

// Event Tracking
[inpM1Beats, chkEnableM2, inpM2Beats, selSubdivisions].forEach(element => {
    element.addEventListener('input', SyncControlsToData);
});

// Drag BPM Controls
let isDragging = false;
let startY = 0;
let startTempo = 0;

bpmContainer.addEventListener('pointerdown', (e) => {
    isDragging = true;
    startY = e.clientY;
    startTempo = tempo;
    bpmContainer.setPointerCapture(e.pointerId);
});

bpmContainer.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const deltaY = startY - e.clientY;
    let newTempo = startTempo + Math.floor(deltaY / 3.5);
    tempo = Math.max(10, Math.min(300, newTempo));
    updateSummaryView();
});

bpmContainer.addEventListener('pointerup', (e) => {
    if (isDragging) {
        isDragging = false;
        bpmContainer.releasePointerCapture(e.pointerId);
    }
});

// Tap Tempo System
let tapTimes = [];
document.getElementById('btn-tap').addEventListener('click', () => {
    initAudio();
    const now = audioCtx.currentTime;
    tapTimes.push(now);
    tapTimes = tapTimes.filter(t => now - t < 2.5);

    if (tapTimes.length >= 2) {
        let sum = 0;
        for (let i = 1; i < tapTimes.length; i++) {
            sum += (tapTimes[i] - tapTimes[i-1]);
        }
        tempo = Math.round(60 / (sum / (tapTimes.length - 1)));
        tempo = Math.max(10, Math.min(300, tempo));
        updateSummaryView();
    }
});

// Master Hard Reset (Original spec constraints)
document.getElementById('btn-reset').addEventListener('click', () => {
    tempo = 80;
    inpM1Beats.value = 1;
    chkEnableM2.checked = false;
    selSubdivisions.value = 1;
    
    SyncControlsToData();
});

btnPlay.addEventListener('click', toggleMetronome);

// Map components on boot
SyncControlsToData();
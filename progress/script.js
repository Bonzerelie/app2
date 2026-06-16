(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // --- Constants & Elements ---
  const LS_KEY_RESULTS = "et_game_results";
  const LS_KEY_THEME = "et_theme";

  // Canonical display names — overrides whatever was stored in old save data
  const GAME_NAME_OVERRIDES = {
    rpdiatonicchords: 'Relative Pitch Game: Diatonic Chords of All Major Scales',
  };

  // Views & Containers
  const overviewSection = $("overviewSection");
  const detailSection = $("detailSection");
  const overviewContainer = $("overviewContainer");
  const detailContent = $("detailContent");
  const emptyState = $("emptyState");

  // Global Overview Stats
  const statGamesPlayed = $("statGamesPlayed");
  const statGlobalAccuracy = $("statGlobalAccuracy");
  const detailGameTitle = $("detailGameTitle");

  // Buttons
  const homeBtn = $("homeBtn");
  const resetDataBtn = $("resetDataBtn");
  const backToOverviewBtn = $("backToOverviewBtn");

  // Modals & Sort Controls
  const sortOverviewBtn = $("sortOverviewBtn");
  const sortDetailBtn = $("sortDetailBtn");
  const sortOverviewModal = $("sortOverviewModal");
  const sortDetailModal = $("sortDetailModal");
  const resetModal = $("resetModal");
  
  const closeSortOverviewBtn = $("closeSortOverviewBtn");
  const closeSortDetailBtn = $("closeSortDetailBtn");
  const cancelResetBtn = $("cancelResetBtn");
  const confirmResetBtn = $("confirmResetBtn");

  // State Data
  let allResults = [];
  let groupedResults = {};
  let currentDetailGameId = null;
  let savedOverviewScrollY = 0;

  // --- Theme Loading ---
  function applyTheme(theme) {
    if (theme === "light") {
      document.body.classList.add("light-theme");
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", "#f1f5f9");
    } else {
      document.body.classList.remove("light-theme");
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", "#0f172a");
    }
  }

  // --- Navigation & Audio ---
  function playUiSound(filename) {
    const snd = new Audio("../audio/" + filename);
    snd.play().catch(e => console.log("Audio block", e));
  }

  homeBtn.addEventListener("click", () => {
    sessionStorage.setItem("et_play_back_sound", "true");
    window.location.href = "../index.html";
  });

  backToOverviewBtn.addEventListener("click", () => {
    playUiSound("back1.mp3");
    currentDetailGameId = null;
    detailSection.classList.add("hidden");
    overviewSection.classList.remove("hidden");
    renderOverview();
    window.scrollTo(0, savedOverviewScrollY);
  });

  // --- Data Loading & Processing ---
  function loadData() {
    try {
      const data = localStorage.getItem(LS_KEY_RESULTS);
      allResults = data ? JSON.parse(data) : [];
    } catch (e) {
      allResults = [];
    }
    
    groupedResults = {};
    allResults.forEach(r => {
      if (!r.gameId) return;
      const gId = r.gameId;
      if (!groupedResults[gId]) {
        groupedResults[gId] = {
          gameId: gId,
          gameName: GAME_NAME_OVERRIDES[gId] || r.gameName || gId,
          attempts: []
        };
      }
      groupedResults[gId].attempts.push(r);
    });

    if (allResults.length === 0) {
      overviewSection.classList.add("hidden");
      detailSection.classList.add("hidden");
      emptyState.classList.remove("hidden");
    } else {
      emptyState.classList.add("hidden");
      renderOverview();
    }
  }

  function formatDate(isoString) {
    const d = new Date(isoString);
    if (isNaN(d)) return "Unknown Date";
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const timePart = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    return `${dd}/${mm}/${yyyy}<br/>${timePart}`;
  }

  // --- Current Score Tier Logic ---
  // Returns thresholds (Red, Amber, Green, Purple) for average percentage
  function getScoreTier(avgAcc) {
    if (avgAcc < 50) return { class: 'tier-1', text: 'Needs Practice', color: '#ef4444' };
    if (avgAcc < 75) return { class: 'tier-2', text: 'Developing', color: '#f59e0b' };
    if (avgAcc <= 90) return { class: 'tier-3', text: 'Proficient', color: '#10b981' };
    return { class: 'tier-4', text: 'Mastery', color: '#a78bfa' };
  }

  // Score word for Keep The Beat (mirrors LIVE_PILL_WORDS + TIERS in keepthebeatscript.js)
  function getKtbScoreWord(avgMs) {
    if (avgMs == null || !Number.isFinite(avgMs)) return "—";
    if (avgMs <= 28)  return "Excellent!";
    if (avgMs <= 60)  return "Good!";
    if (avgMs <= 95)  return "Not bad!";
    if (avgMs <= 135) return "Okay";
    return "Poor";
  }

  // Ms-delay tier (lower ms = better): used for Keep The Beat
  function getMsTier(avgMs) {
    if (avgMs >= 120) return { class: 'tier-1', text: 'Needs Practice', color: '#ef4444' };
    if (avgMs >= 70)  return { class: 'tier-2', text: 'Developing',     color: '#f59e0b' };
    if (avgMs >= 30)  return { class: 'tier-3', text: 'Proficient',     color: '#10b981' };
    return              { class: 'tier-4', text: 'Mastery',         color: '#a78bfa' };
  }

  // Tier for Rushing or Dragging? — based on smallest gap identified
  // ≤15ms = Mastery (levels 18-30 all qualify, levels beyond 15ms are "fun zone")
  function getRodTier(smallestMs) {
    if (smallestMs == null) return { class: 'tier-1', text: 'Needs Practice', color: '#ef4444' };
    if (smallestMs  < 25) return  { class: 'tier-4', text: 'Mastery',        color: '#a78bfa' };
    if (smallestMs  < 50) return  { class: 'tier-3', text: 'Proficient',     color: '#10b981' };
    if (smallestMs <= 75) return  { class: 'tier-2', text: 'Developing',     color: '#f59e0b' };
    return                        { class: 'tier-1', text: 'Needs Practice', color: '#ef4444' };
  }

  // Tier for Rushing or Dragging? Advanced — 10-level game, 5–30ms range
  function getRodAdvTier(ms) {
    if (ms == null) return { text: 'Needs Practice', color: '#ef4444' };
    if (ms <= 12)   return { text: 'Mastery',        color: '#a78bfa' }; // levels 7–10+
    if (ms <= 18)   return { text: 'Proficient',     color: '#10b981' }; // levels 5–6
    if (ms <= 24)   return { text: 'Developing',     color: '#f59e0b' }; // levels 3–4
    return                 { text: 'Needs Practice', color: '#ef4444' }; // levels 1–2
  }

  // Tier for Rushing or Dragging? Beginner — 10-level game, 50–100ms range
  function getRodBeginnerTier(ms) {
    if (ms == null) return { text: 'Needs Practice', color: '#ef4444' };
    if (ms <= 50)   return { text: 'Mastery',        color: '#a78bfa' }; // level 10+
    if (ms <= 67)   return { text: 'Proficient',     color: '#10b981' }; // levels 7–9
    if (ms <= 83)   return { text: 'Developing',     color: '#f59e0b' }; // levels 4–6
    return                 { text: 'Needs Practice', color: '#ef4444' }; // levels 1–3
  }

  // Tier for Rushing or Dragging? Intermediate — 10-level game, 20–50ms range
  function getRodIntermediateTier(ms) {
    if (ms == null) return { text: 'Needs Practice', color: '#ef4444' };
    if (ms <= 20)   return { text: 'Mastery',        color: '#a78bfa' }; // level 10+
    if (ms <= 30)   return { text: 'Proficient',     color: '#10b981' }; // levels 7–9
    if (ms <= 40)   return { text: 'Developing',     color: '#f59e0b' }; // levels 4–6
    return                 { text: 'Needs Practice', color: '#ef4444' }; // levels 1–3
  }

  // Dispatch to the correct rod tier function by variant string
  function getRodTierByVariant(ms, variant) {
    if (variant === 'beginner')     return getRodBeginnerTier(ms);
    if (variant === 'intermediate') return getRodIntermediateTier(ms);
    if (variant === 'advanced')     return getRodAdvTier(ms);
    return getRodTier(ms);
  }

  // Detect which rod game variant saved these attempts
  function detectRodVariant(attempts) {
    const hit = attempts.find(a => a.rodVariant);
    if (hit) return hit.rodVariant;
    // Fallback: old rodAdvanced records predate the rodVariant field
    if (attempts.some(a => a.maxLevel === 10 && a.rodMs != null && a.rodMs <= 30)) return 'advanced';
    return null;
  }

  // --- View 1: Render Overview (Grouped Summaries) ---
  function renderOverview() {
    statGamesPlayed.textContent = allResults.length;
    // Global accuracy: only include non-ms-mode games (ms values can't be averaged with %)
    let totalC = 0, totalA = 0;
    allResults.forEach(r => { if (r.avgErrMs == null) { totalC += r.correct; totalA += r.total; } });
    statGlobalAccuracy.textContent = totalA > 0 ? `${((totalC/totalA)*100).toFixed(1)}%` : "—";

    const sortMethod = document.querySelector('input[name="sort-overview"]:checked').value;
    
    let summaries = Object.values(groupedResults).map(game => {
      const attempts = game.attempts;
      const recentTimestamp = Math.max(...attempts.map(a => a.timestamp));
      let gCorrect = 0, gTotal = 0, bestAcc = 0;

      // Detect ms-mode (Keep The Beat)
      const isMsMode = attempts.some(a => a.avgErrMs != null);
      const msVals = attempts.filter(a => a.avgErrMs != null).map(a => a.avgErrMs);
      const avgMs = msVals.length ? msVals.reduce((s,v)=>s+v,0)/msVals.length : null;
      const bestMs = msVals.length ? Math.min(...msVals) : null;

      // Detect RoD-mode (Rushing or Dragging)
      const isRodMode = !isMsMode && attempts.some(a => a.rodMs != null);
      const rodMsVals = attempts.filter(a => a.rodMs != null).map(a => a.rodMs);
      const avgRodMs  = rodMsVals.length ? rodMsVals.reduce((s,v)=>s+v,0)/rodMsVals.length : null;
      const bestRodMs = rodMsVals.length ? Math.min(...rodMsVals) : null;
      
      attempts.forEach(a => {
        gCorrect += a.correct;
        gTotal += a.total;
        if (a.accuracy > bestAcc) bestAcc = a.accuracy;
      });
      
      const avgAcc = isMsMode ? avgMs : isRodMode ? avgRodMs : (gTotal > 0 ? (gCorrect / gTotal) * 100 : 0);
      const rodVt   = isRodMode ? detectRodVariant(attempts) : null;
      const tierObj = isMsMode  ? getMsTier(avgMs)
                    : isRodMode ? getRodTierByVariant(avgRodMs, rodVt)
                    : getScoreTier(avgAcc);
      
      return {
        ...game,
        totalAttempts: attempts.length,
        avgAcc, avgMs, bestMs,
        isRodMode, avgRodMs, bestRodMs,
        isMsMode,
        bestAcc,
        recentTimestamp,
        tierObj
      };
    });

    summaries.sort((a, b) => {
      if (sortMethod === "recent") return b.recentTimestamp - a.recentTimestamp;
      if (sortMethod === "played") return b.totalAttempts - a.totalAttempts;
      if (sortMethod === "acc") {
        // Convert both to a 0-100 "goodness" so ms and % games sort together meaningfully
        const aG = a.isMsMode ? Math.max(0,(1-(a.avgMs||200)/200)*100)
                   : a.isRodMode ? Math.max(0,(1-(a.avgRodMs||100)/100)*100)
                   : a.avgAcc;
        const bG = b.isMsMode ? Math.max(0,(1-(b.avgMs||200)/200)*100)
                   : b.isRodMode ? Math.max(0,(1-(b.avgRodMs||100)/100)*100)
                   : b.avgAcc;
        return bG - aG;
      }
      return 0;
    });

    overviewContainer.innerHTML = "";
    
    summaries.forEach((s, idx) => {
      const card = document.createElement("div");
      card.className = `summary-card ${s.tierObj.class}`;
      
      // Determine the most recent specific difficulty chunk to show on the sparkline chart
      let latestAttempt = null;
      s.attempts.forEach(a => {
        if (!latestAttempt || a.timestamp > latestAttempt.timestamp) latestAttempt = a;
      });
      
      let latestDiff = "General";
      if (latestAttempt && latestAttempt.meta) {
        if (latestAttempt.meta.includes("Simple")) latestDiff = "Simple";
        else if (latestAttempt.meta.includes("Intermediate")) latestDiff = "Intermediate";
        else if (latestAttempt.meta.includes("Advanced") || latestAttempt.meta.includes("Complex")) latestDiff = "Advanced";
      }

      const miniChartAttempts = s.attempts.filter(a => {
        let d = "General";
        if (a.meta) {
          if (a.meta.includes("Simple")) d = "Simple";
          else if (a.meta.includes("Intermediate")) d = "Intermediate";
          else if (a.meta.includes("Advanced") || a.meta.includes("Complex")) d = "Advanced";
        }
        return d === latestDiff;
      });

      const canvasId = `miniChart_${idx}`;

      card.innerHTML = `
        <div class="result-header" style="border-bottom-color: ${s.tierObj.color}40;">
          <h3 class="result-title">${s.gameName}</h3>
          <div style="color: ${s.tierObj.color}; font-size: 13px; font-weight: 800;">${s.tierObj.text}</div>
        </div>
        
        <div class="mini-chart-wrap" title="Chart showing your attempts in '${latestDiff}'">
           <canvas id="${canvasId}" class="mini-chart"></canvas>
           ${miniChartAttempts.length < 2 ? `<div class="mini-chart-empty">Need 2+ rounds to graph line</div>` : ''}
        </div>

        <div class="result-scores">
          <div class="score-tally">
            <span style="font-size: 20px;">${s.totalAttempts}</span>
            <span style="color: var(--text-muted); font-size: 12px; display: block; text-transform: uppercase;">Attempts</span>
          </div>
          <div class="score-accuracy">
            <span style="font-size: 14px; color: var(--text-main);">Avg: </span>${s.isMsMode ? Math.round(s.avgMs)+"ms" : s.isRodMode ? Math.round(s.avgRodMs)+"ms" : s.avgAcc.toFixed(1)+"%"}
          </div>
        </div>
        <div class="view-details-btn">View Full History & Chart ➔</div>
      `;
      
      card.addEventListener("click", () => {
        playUiSound("select1.mp3");
        openDetailView(s.gameId);
      });
      
      overviewContainer.appendChild(card);
      
      // Draw sparkline asynchronously (allows DOM to lay out card width first)
      if (miniChartAttempts.length >= 2) {
          setTimeout(() => {
              const canvas = document.getElementById(canvasId);
              if (canvas) drawMiniChart(canvas, miniChartAttempts, s.tierObj.color);
          }, 0);
      }
    });
  }

  // --- View 2: Render Details (Specific Game with Sub-Difficulties) ---
  function openDetailView(gameId) {
    savedOverviewScrollY = window.scrollY;
    currentDetailGameId = gameId;
    overviewSection.classList.add("hidden");
    detailSection.classList.remove("hidden");
    renderDetailData();
    window.scrollTo(0, 0);
  }

  function renderDetailData() {
    if (!currentDetailGameId || !groupedResults[currentDetailGameId]) return;
    
    detailContent.innerHTML = ""; 
    const game = groupedResults[currentDetailGameId];
    detailGameTitle.textContent = game.gameName;

    // Separate records by difficulty explicitly parsed via the saved metadata payload
    const groups = {
      "Simple": [],
      "Intermediate": [],
      "Advanced": [],
      "General": []
    };
    
    let hasDiffs = false;
    game.attempts.forEach(a => {
      let diff = "General";
      if (a.meta) {
        if (a.meta.includes("Simple")) diff = "Simple";
        else if (a.meta.includes("Intermediate")) diff = "Intermediate";
        else if (a.meta.includes("Advanced") || a.meta.includes("Complex")) diff = "Advanced";
      }
      if (diff !== "General") hasDiffs = true;
      groups[diff].push(a);
    });

    const sortMethod = document.querySelector('input[name="sort-detail"]:checked').value;

    if (!hasDiffs) {
      renderDifficultyBlock("Overall Progress", groups["General"], sortMethod, true);
    } else {
      const nonEmptyCount = [groups["Simple"], groups["Intermediate"], groups["Advanced"], groups["General"]]
        .filter(g => g.length > 0).length;
      const autoOpen = nonEmptyCount === 1;
      if (groups["Simple"].length > 0)       renderDifficultyBlock("Simple Difficulty",       groups["Simple"],       sortMethod, autoOpen);
      if (groups["Intermediate"].length > 0) renderDifficultyBlock("Intermediate Difficulty", groups["Intermediate"], sortMethod, autoOpen);
      if (groups["Advanced"].length > 0)     renderDifficultyBlock("Advanced Difficulty",     groups["Advanced"],     sortMethod, autoOpen);
      if (groups["General"].length > 0)      renderDifficultyBlock("Other Attempts",          groups["General"],      sortMethod, autoOpen);
    }
  }

  function renderDifficultyBlock(title, attempts, sortMethod, autoOpen = false) {
    const block = document.createElement("div");
    block.style.marginBottom = "40px";

    let gCorrect = 0, gTotal = 0, bestAcc = 0;
    attempts.forEach(a => {
      gCorrect += a.correct; gTotal += a.total;
      if (a.accuracy > bestAcc) bestAcc = a.accuracy;
    });
    const avgAcc = gTotal > 0 ? (gCorrect/gTotal)*100 : 0;
    
    // Detect ms-mode (Keep The Beat sends avgErrMs field)
    const isMsMode = attempts.some(a => a.avgErrMs != null);
    const msValues = attempts.filter(a => a.avgErrMs != null).map(a => a.avgErrMs);
    const avgMs = msValues.length ? msValues.reduce((s,v)=>s+v,0)/msValues.length : 0;
    const bestMs = msValues.length ? Math.min(...msValues) : 0;

    // Detect RoD-mode (Rushing or Dragging sends rodMs field)
    const isRodMode       = !isMsMode && attempts.some(a => a.rodMs != null);
    const rodVariant      = isRodMode ? detectRodVariant(attempts) : null;
    const isRodAdvanced   = rodVariant === 'advanced';
    const isRodBeginner   = rodVariant === 'beginner';
    const isRodIntermediate = rodVariant === 'intermediate';
    const rodMsVals = attempts.filter(a => a.rodMs != null).map(a => a.rodMs);
    const avgRodMs  = rodMsVals.length ? rodMsVals.reduce((s,v)=>s+v,0)/rodMsVals.length : null;
    const bestRodMs = rodMsVals.length ? Math.min(...rodMsVals) : null;

    // Evaluate the block on its localized score tier
    const tierObj = isMsMode          ? getMsTier(avgMs)
                  : isRodBeginner     ? getRodBeginnerTier(avgRodMs)
                  : isRodIntermediate ? getRodIntermediateTier(avgRodMs)
                  : isRodAdvanced     ? getRodAdvTier(avgRodMs)
                  : isRodMode         ? getRodTier(avgRodMs)
                  : getScoreTier(avgAcc);

    const chartId = "chart_" + Math.random().toString(36).substr(2, 9);

    // Build tier legend appropriate to this game type
    const tierDefs = isMsMode ? [
      { color: '#ef4444', label: 'Needs Practice', range: '≥ 120ms' },
      { color: '#f59e0b', label: 'Developing',     range: '70 – 119ms' },
      { color: '#10b981', label: 'Proficient',     range: '30 – 69ms' },
      { color: '#c8d6df', label: 'Mastery',        range: '< 30ms' },
    ] : isRodBeginner ? [
      { color: '#ef4444', label: 'Needs Practice', range: '84 – 100ms (Levels 1–3)' },
      { color: '#f59e0b', label: 'Developing',     range: '68 – 83ms (Levels 4–6)' },
      { color: '#10b981', label: 'Proficient',     range: '51 – 67ms (Levels 7–9)' },
      { color: '#a78bfa', label: 'Mastery',        range: '50ms (Level 10+)' },
    ] : isRodIntermediate ? [
      { color: '#ef4444', label: 'Needs Practice', range: '41 – 50ms (Levels 1–3)' },
      { color: '#f59e0b', label: 'Developing',     range: '31 – 40ms (Levels 4–6)' },
      { color: '#10b981', label: 'Proficient',     range: '21 – 30ms (Levels 7–9)' },
      { color: '#a78bfa', label: 'Mastery',        range: '20ms (Level 10+)' },
    ] : isRodAdvanced ? [
      { color: '#ef4444', label: 'Needs Practice', range: '27 – 30ms (Levels 1–2)' },
      { color: '#f59e0b', label: 'Developing',     range: '21 – 24ms (Levels 3–4)' },
      { color: '#10b981', label: 'Proficient',     range: '15 – 18ms (Levels 5–6)' },
      { color: '#a78bfa', label: 'Mastery',        range: '5 – 12ms (Level 7+)' },
    ] : isRodMode ? [
      { color: '#ef4444', label: 'Needs Practice', range: '> 75ms' },
      { color: '#f59e0b', label: 'Developing',     range: '50 – 75ms' },
      { color: '#10b981', label: 'Proficient',     range: '25 – 49ms' },
      { color: '#c8d6df', label: 'Mastery',        range: '< 25ms' },
    ] : [
      { color: '#ef4444', label: 'Needs Practice', range: '< 50%' },
      { color: '#f59e0b', label: 'Developing',     range: '50 – 74%' },
      { color: '#10b981', label: 'Proficient',     range: '75 – 90%' },
      { color: '#c8d6df', label: 'Mastery',        range: '> 90%' },
    ];
    const tierLegendHtml = tierDefs.map(t =>
      `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:700;color:var(--text-muted);white-space:nowrap;">
        <span style="width:9px;height:9px;border-radius:50%;background:${t.color};flex-shrink:0;display:inline-block;"></span>${t.label}: ${t.range}
      </span>`
    ).join('');

    block.innerHTML = `
      <h3 class="diff-block-title" style="color: ${tierObj.color}; border-bottom: 2px solid ${tierObj.color}40; padding-bottom: 8px; margin-bottom: 16px;">
        ${title} <span style="font-size:14px; opacity:0.8;">— ${tierObj.text}</span>
      </h3>
      
      <section class="stats-overview" style="margin-bottom: 16px;">
        <div class="stat-box" style="border-color: ${tierObj.color}60;">
          <div class="stat-val" style="color: ${tierObj.color};">${attempts.length}</div>
          <div class="stat-label">Attempts</div>
        </div>
        <div class="stat-box" style="border-color: ${tierObj.color}60;">
          <div class="stat-val" style="color: ${tierObj.color};">${isMsMode ? Math.round(bestMs)+"ms" : isRodMode ? (bestRodMs != null ? bestRodMs+"ms" : "—") : bestAcc.toFixed(1)+"%"}</div>
          <div class="stat-label">${isMsMode ? "Best Game Accuracy" : isRodMode ? "Best Game" : "Best Score"}</div>
        </div>
        <div class="stat-box" style="border-color: ${tierObj.color}60;">
          <div class="stat-val" style="color: ${tierObj.color};">${isMsMode ? Math.round(avgMs)+"ms" : isRodMode ? (avgRodMs != null ? Math.round(avgRodMs)+"ms" : "—") : avgAcc.toFixed(1)+"%"}</div>
          <div class="stat-label">${isMsMode ? "Total Average" : isRodMode ? "Average" : "Average"}</div>
        </div>
      </section>

      <div style="display:flex;flex-wrap:wrap;gap:6px 14px;margin-bottom:10px;padding:8px 12px;background:var(--bg-base);border-radius:var(--radius-sm);justify-content:center;">
        ${tierLegendHtml}
      </div>

      <div class="chart-container" style="border-color: ${tierObj.color}60;">
        <div class="chart-title">Accuracy Over Time</div>
        <canvas id="${chartId}" class="progress-chart"></canvas>
        <div class="chart-tooltip hidden"></div>
      </div>

      <button class="history-toggle-btn" style="border-color: ${tierObj.color}50; ${autoOpen ? 'background: var(--bg-elevated);' : ''}">
        ${autoOpen ? 'Hide Attempt History ▲' : 'Show Attempt History ▼'}
      </button>

      <div class="results-list ${autoOpen ? '' : 'hidden'}"></div>
    `;

    detailContent.appendChild(block);

    const canvas = document.getElementById(chartId);
    drawCanvasChart(canvas, attempts, tierObj.color, isMsMode);

    const tooltip = block.querySelector('.chart-tooltip');
    setupChartTooltip(canvas, tooltip);

    // Setup history drop-down toggle
    const toggleBtn = block.querySelector('.history-toggle-btn');
    const listContainer = block.querySelector('.results-list');
    
    toggleBtn.addEventListener('click', () => {
      playUiSound("select1.mp3");
      const isHidden = listContainer.classList.contains('hidden');
      if (isHidden) {
        listContainer.classList.remove('hidden');
        toggleBtn.innerHTML = 'Hide Attempt History ▲';
        toggleBtn.style.background = 'var(--bg-elevated)';
      } else {
        listContainer.classList.add('hidden');
        toggleBtn.innerHTML = 'Show Attempt History ▼';
        toggleBtn.style.background = 'var(--bg-surface)';
      }
    });

    // Apply specific table sorting per section generated
    const sortedAttempts = [...attempts].sort((a, b) => {
      if (sortMethod === "date-desc") return b.timestamp - a.timestamp;
      if (sortMethod === "date-asc") return a.timestamp - b.timestamp;
      if (sortMethod === "acc-desc") return b.accuracy - a.accuracy;
      if (sortMethod === "acc-asc") return a.accuracy - b.accuracy;
      return 0;
    });

    sortedAttempts.forEach(res => {
      const card = document.createElement("div");
      card.className = "result-card";

      const isMsAttempt      = res.avgErrMs    != null;
      const isLevelAttempt   = res.levelReached != null;
      // For RoD: tier from levelMs (ms gap at level reached) > smallestMs > null
      const rodTierMs   = isLevelAttempt ? (res.levelMs != null ? res.levelMs : res.smallestMs) : null;
      // Prefer saved rodVariant; fall back to 'advanced' for old records that predate the field
      const rodAttemptVariant = isLevelAttempt
        ? (res.rodVariant || (res.maxLevel === 10 ? 'advanced' : null))
        : null;
      // Hide "Started From" for all new rod variants and old advanced records
      const isRodAdvAttempt  = rodAttemptVariant != null;
      const attemptTier = rodAttemptVariant ? getRodTierByVariant(rodTierMs, rodAttemptVariant)
                        : isMsAttempt       ? getMsTier(res.avgErrMs)
                        : getScoreTier(res.accuracy);
      card.style.borderLeft = `4px solid ${attemptTier.color}`;

      const metaTag = res.meta ? `<div class="result-meta">${res.meta}</div>` : "";

      let scoresHtml;
      if (isLevelAttempt) {
        scoresHtml = `
        <div class="result-scores" style="flex-wrap:wrap; gap:8px;">
          <div class="score-tally">
            <span style="font-size:18px; font-weight:900;">${res.levelReached} / ${res.maxLevel || 30}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Level Reached</span>
          </div>
          ${!isRodAdvAttempt ? `<div class="score-tally">
            <span style="font-size:18px; font-weight:900;">${res.startLevel || 1}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Started From</span>
          </div>` : ''}
          <div class="score-tally">
            <span style="font-size:18px; font-weight:900;">${res.smallestMs != null ? res.smallestMs + "ms" : "—"}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Smallest Gap</span>
          </div>
          <div class="score-tally">
            <span style="font-size:18px; font-weight:900; color:${attemptTier.color};">${attemptTier.text}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Progress Level</span>
          </div>
        </div>`;
      } else if (isMsAttempt) {
        scoresHtml = `
        <div class="result-scores" style="flex-wrap:wrap; gap:8px;">
          <div class="score-tally">
            <span style="font-size:18px; font-weight:900;">${res.total}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Beats</span>
          </div>
          <div class="score-tally">
            <span style="font-size:18px; font-weight:900;">${Math.round(res.avgErrMs)}ms</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Game AVG</span>
          </div>
          <div class="score-tally">
            <span style="font-size:18px; font-weight:900; color:${attemptTier.color};">${getKtbScoreWord(res.avgErrMs)}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Game Score</span>
          </div>
          <div class="score-tally">
            <span style="font-size:18px; font-weight:900; color:${attemptTier.color};">${attemptTier.text}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Progress Level</span>
          </div>
        </div>`;
      } else if (res.gameId === "completetriad" && res.majorCorrect != null) {
        const majT = res.majorCorrect + res.majorIncorrect;
        const minT = res.minorCorrect  + res.minorIncorrect;
        scoresHtml = `
        <div class="result-scores" style="flex-wrap:wrap; gap:8px;">
          <div class="score-tally">
            <span class="correct">${res.correct}</span> / <span style="font-weight:900;">${res.total}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Total</span>
          </div>
          <div class="score-tally">
            <span class="correct">${res.majorCorrect}</span> / <span style="font-weight:900;">${majT}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Major</span>
          </div>
          <div class="score-tally">
            <span class="correct">${res.minorCorrect}</span> / <span style="font-weight:900;">${minT}</span>
            <span style="color:var(--text-muted);font-size:11px;display:block;text-transform:uppercase;">Minor</span>
          </div>
          <div class="score-accuracy" style="color:${tierObj.color};">${res.accuracy.toFixed(1)}%</div>
        </div>`;
      } else {
        scoresHtml = `
        <div class="result-scores">
          <div class="score-tally">
            <span class="correct">${res.correct}</span> / <span class="incorrect">${res.incorrect}</span>
            <span style="color: var(--text-muted); font-size: 11px; display: block; text-transform: uppercase;">Correct / Incorrect</span>
          </div>
          <div class="score-accuracy" style="color: ${tierObj.color};">${res.accuracy.toFixed(1)}%</div>
        </div>`;
      }

      card.innerHTML = `
        <div class="result-header">
          <h3 class="result-title" style="font-size: 15px;">Attempt</h3>
          <div class="result-date">${formatDate(res.date)}</div>
        </div>
        ${metaTag}
        ${scoresHtml}
      `;
      listContainer.appendChild(card);
    });
  }

  // --- HTML5 Canvas Chart Drawing Logic (Main Detail Page) ---
  function drawCanvasChart(canvas, dataAttempts, userLineColor, isMsMode = false) {
    const ctx = canvas.getContext('2d');
    const chartData = [...dataAttempts].sort((a,b) => a.timestamp - b.timestamp);

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.parentElement.getBoundingClientRect();
    
    const W = rect.width - 32; 
    const H = 200;

    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';

    ctx.clearRect(0, 0, W, H);

    const styleObj = getComputedStyle(document.body);
    const axisColor = styleObj.getPropertyValue('--bg-elevated').trim() || '#334155';
    const pointFill = styleObj.getPropertyValue('--bg-surface').trim() || '#1e293b';
    const textMuted = styleObj.getPropertyValue('--text-muted').trim() || '#cbd5e1';
    const lineColor = userLineColor || '#4086f6';

    if (chartData.length < 2) {
      ctx.fillStyle = textMuted;
      ctx.font = '600 14px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Play at least 2 rounds to see your chart line!', W/2, H/2);
      canvas.chartPoints = [];
      return;
    }

    const padLeft = 52; 
    const padRight = 10;
    const padTop = 15;
    const padBottom = 80;
    
    const drawW = W - padLeft - padRight;
    const drawH = H - padTop - padBottom;

    // --- Draw Axes & Background Grid ---
    ctx.fillStyle = textMuted;
    ctx.font = '700 11px Inter, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    
    const isRodMode       = !isMsMode && chartData.some(d => d.rodMs != null);
    const rodVariant      = isRodMode ? detectRodVariant(chartData) : null;
    const isRodAdvanced   = rodVariant === 'advanced';
    const isRodBeginner   = rodVariant === 'beginner';
    const isRodIntermediate = rodVariant === 'intermediate';

    if (isMsMode) {
      // Y axis: 0ms (top = best) to 150ms (bottom = worst)
      const msMax = 150;
      const yTicks = [0, 50, 100, 150];
      yTicks.forEach(tick => {
        const y = padTop + (tick / msMax) * drawH;
        ctx.fillText(tick + 'ms', padLeft - 6, y);
        ctx.beginPath();
        ctx.strokeStyle = (tick === 0) ? axisColor : styleObj.getPropertyValue('--bg-elevated').trim() + '80';
        ctx.lineWidth = (tick === 0) ? 2 : 1;
        ctx.moveTo(padLeft, y);
        ctx.lineTo(W - padRight, y);
        ctx.stroke();
      });
    } else if (isRodBeginner) {
      // Y axis: 50ms (top = best) to 100ms (bottom = worst) — Beginner
      const msMin = 50, msRange = 50;
      const yTicks = [50, 60, 70, 80, 90, 100];
      yTicks.forEach(tick => {
        const y = padTop + ((tick - msMin) / msRange) * drawH;
        ctx.fillText(tick + 'ms', padLeft - 6, y);
        ctx.beginPath();
        ctx.strokeStyle = (tick === msMin) ? axisColor : styleObj.getPropertyValue('--bg-elevated').trim() + '80';
        ctx.lineWidth = (tick === msMin) ? 2 : 1;
        ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
      });
    } else if (isRodIntermediate) {
      // Y axis: 20ms (top = best) to 50ms (bottom = worst) — Intermediate
      const msMin = 20, msRange = 30;
      const yTicks = [20, 25, 30, 35, 40, 45, 50];
      yTicks.forEach(tick => {
        const y = padTop + ((tick - msMin) / msRange) * drawH;
        ctx.fillText(tick + 'ms', padLeft - 6, y);
        ctx.beginPath();
        ctx.strokeStyle = (tick === msMin) ? axisColor : styleObj.getPropertyValue('--bg-elevated').trim() + '80';
        ctx.lineWidth = (tick === msMin) ? 2 : 1;
        ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
      });
    } else if (isRodAdvanced) {
      // Y axis: 5ms (top = best) to 30ms (bottom = worst) — Rushing or Dragging Advanced
      const msMin = 5, msRange = 25;
      const yTicks = [5, 10, 15, 20, 25, 30];
      yTicks.forEach(tick => {
        const y = padTop + ((tick - msMin) / msRange) * drawH;
        ctx.fillText(tick + 'ms', padLeft - 6, y);
        ctx.beginPath();
        ctx.strokeStyle = (tick === msMin) ? axisColor : styleObj.getPropertyValue('--bg-elevated').trim() + '80';
        ctx.lineWidth = (tick === msMin) ? 2 : 1;
        ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
      });
    } else if (isRodMode) {
      // Y axis: 0ms (top = best) to 100ms (bottom = worst) — original Rushing or Dragging
      const msMax = 100;
      const yTicks = [0, 25, 50, 75, 100];
      yTicks.forEach(tick => {
        const y = padTop + (tick / msMax) * drawH;
        ctx.fillText(tick + 'ms', padLeft - 6, y);
        ctx.beginPath();
        ctx.strokeStyle = (tick === 0) ? axisColor : styleObj.getPropertyValue('--bg-elevated').trim() + '80';
        ctx.lineWidth = (tick === 0) ? 2 : 1;
        ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
      });
    } else {
      const yTicks = [0, 25, 50, 75, 100];
      yTicks.forEach(tick => {
        const y = (H - padBottom) - ((tick / 100) * drawH);
        ctx.fillText(tick + '%', padLeft - 8, y);
        ctx.beginPath();
        ctx.strokeStyle = (tick === 0) ? axisColor : styleObj.getPropertyValue('--bg-elevated').trim() + '80'; 
        ctx.lineWidth = (tick === 0) ? 2 : 1;
        ctx.moveTo(padLeft, y);
        ctx.lineTo(W - padRight, y);
        ctx.stroke();
      });
    }

    // --- Map Data to Coordinates ---
    const localChartPoints = chartData.map((d, i) => {
      const x = padLeft + (i / Math.max(1, chartData.length - 1)) * drawW;
      let y;
      if (isMsMode) {
        const ms = Math.min(d.avgErrMs != null ? d.avgErrMs : (d.accuracy != null ? d.accuracy : 150), 150);
        y = padTop + (ms / 150) * drawH;  // 0ms → top, 150ms → bottom
      } else if (isRodBeginner) {
        const ms = Math.max(50, Math.min(100, d.rodMs != null ? d.rodMs : 100));
        y = padTop + ((ms - 50) / 50) * drawH;  // 50ms → top, 100ms → bottom
      } else if (isRodIntermediate) {
        const ms = Math.max(20, Math.min(50, d.rodMs != null ? d.rodMs : 50));
        y = padTop + ((ms - 20) / 30) * drawH;  // 20ms → top, 50ms → bottom
      } else if (isRodAdvanced) {
        const ms = Math.max(5, Math.min(30, d.rodMs != null ? d.rodMs : 30));
        y = padTop + ((ms - 5) / 25) * drawH;  // 5ms → top, 30ms → bottom
      } else if (isRodMode) {
        const ms = Math.min(d.rodMs != null ? d.rodMs : 100, 100);
        y = padTop + (ms / 100) * drawH;  // 0ms → top, 100ms → bottom
      } else {
        y = (H - padBottom) - ((d.accuracy / 100) * drawH);
      }
      const dateObj = new Date(d.timestamp);
      const dd = String(dateObj.getDate()).padStart(2, '0');
      const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
      const yyyy = dateObj.getFullYear();
      const dateStr = `${dd}/${mm}/${yyyy}`;
      return { x, y, data: d, dateStr, total: d.total || 0 };
    });

    // --- Draw X-Axis Date Labels ---
    ctx.fillStyle = textMuted;
    ctx.font = '600 11px Inter, sans-serif';
    const maxLabels = Math.floor(drawW / 24);
    const skipRate = Math.ceil(localChartPoints.length / Math.max(1, maxLabels)); 
    
    localChartPoints.forEach((p, i) => {
       if (i === 0 || i === localChartPoints.length - 1 || i % skipRate === 0) {
          ctx.save();
          ctx.translate(p.x, H - padBottom + 12); 
          ctx.rotate(Math.PI / 2); 
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(p.dateStr, 0, 0);
          ctx.restore();
       }
    });

    // --- Draw Connecting Line (gradient between tier colours) ---
    for (let i = 1; i < localChartPoints.length; i++) {
      const p0 = localChartPoints[i - 1];
      const p1 = localChartPoints[i];
      const c0 = isMsMode  ? getMsTier(p0.data.avgErrMs != null ? p0.data.avgErrMs : 150).color
                   : isRodMode ? getRodTierByVariant(p0.data.rodMs, rodVariant).color
                   : getScoreTier(p0.data.accuracy).color;
      const c1 = isMsMode  ? getMsTier(p1.data.avgErrMs != null ? p1.data.avgErrMs : 150).color
                   : isRodMode ? getRodTierByVariant(p1.data.rodMs, rodVariant).color
                   : getScoreTier(p1.data.accuracy).color;
      const grad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
      grad.addColorStop(0, c0);
      grad.addColorStop(1, c1);
      ctx.beginPath();
      ctx.strokeStyle = grad;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    // --- Draw Data Dots (coloured by individual attempt tier) ---
    localChartPoints.forEach(p => {
      const dotTier = isMsMode
        ? getMsTier(p.data.avgErrMs != null ? p.data.avgErrMs : 200)
        : isRodMode
        ? getRodTierByVariant(p.data.rodMs, rodVariant)
        : getScoreTier(p.data.accuracy);
      const dotColor = dotTier.color;

      let r;
      if (isMsMode) {
        // Scale: min 4px at ~10 beats, max 14px at ~400+ beats
        r = Math.min(14, 4 + (Math.max(0, p.total - 10) / 40) * 2);
      } else {
        const extraRadius = Math.min(6, (Math.max(0, p.total - 5) / 30) * 6);
        r = 4 + extraRadius;
      }

      ctx.beginPath();
      ctx.fillStyle = dotColor;
      ctx.strokeStyle = 'rgba(255,255,255,0.50)'; /* ← dot outline: colour/opacity */
      ctx.lineWidth = 1;                           /* ← dot outline: width in px   */
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    canvas.chartPoints = localChartPoints;
    canvas._isMsMode = isMsMode;
    canvas._isRodMode = isRodMode;
  }

  // --- HTML5 Canvas Sparkline (Overview Cards) ---
  function drawMiniChart(canvas, dataAttempts, userLineColor) {
    const ctx = canvas.getContext('2d');
    const chartData = [...dataAttempts].sort((a,b) => a.timestamp - b.timestamp);
    
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.parentElement.getBoundingClientRect();
    const W = rect.width;
    const H = rect.height;
    
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    
    if (chartData.length < 2) return;

    const isMsMode      = chartData.some(d => d.avgErrMs != null);
    const rodVariantSpark = !isMsMode ? detectRodVariant(chartData) : null;

    const points = chartData.map((d, i) => {
      const x = (i / (chartData.length - 1)) * W;
      let norm;
      if (isMsMode) {
        norm = 1 - Math.min(d.avgErrMs != null ? d.avgErrMs : 150, 150) / 150;
      } else if (rodVariantSpark === 'advanced') {
        const ms = Math.max(5, Math.min(30, d.rodMs != null ? d.rodMs : 30));
        norm = 1 - (ms - 5) / 25;
      } else if (rodVariantSpark === 'beginner') {
        const ms = Math.max(50, Math.min(100, d.rodMs != null ? d.rodMs : 100));
        norm = 1 - (ms - 50) / 50;
      } else if (rodVariantSpark === 'intermediate') {
        const ms = Math.max(20, Math.min(50, d.rodMs != null ? d.rodMs : 50));
        norm = 1 - (ms - 20) / 30;
      } else {
        norm = d.accuracy / 100;
      }
      // Cap at 10% from top and 10% from bottom so it doesn't touch edges
      const y = (H * 0.1) + ((H * 0.8) - norm * (H * 0.8));
      return { x, y };
    });

    // Area fill
    ctx.beginPath();
    ctx.moveTo(points[0].x, H);
    points.forEach(p => ctx.lineTo(p.x, p.y));
    ctx.lineTo(points[points.length - 1].x, H);
    // Append transparency hex "20" (~12% opacity) to color string
    ctx.fillStyle = userLineColor + '20';
    ctx.fill();

    // Stroke line
    ctx.beginPath();
    ctx.strokeStyle = userLineColor;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.stroke();
  }

  // --- Tooltip Interaction Logic ---
  function setupChartTooltip(canvas, tooltip) {
    function handleChartHover(e) {
      const points = canvas.chartPoints;
      if (!points || !points.length) return;
      
      const rect = canvas.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      
      const x = clientX - rect.left;
      const y = clientY - rect.top;

      let closest = null;
      let minDst = 20; 

      points.forEach(p => {
        const dst = Math.sqrt(Math.pow(p.x - x, 2) + Math.pow(p.y - y, 2));
        if (dst < minDst) {
          minDst = dst;
          closest = p;
        }
      });

      if (closest) {
        const d = closest.data;
        const dateObj = new Date(d.timestamp);
        const timeStr = dateObj.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
        const dateStr = dateObj.toLocaleDateString('en-GB', {month: 'short', day: 'numeric', year: 'numeric'});
        
        tooltip.innerHTML = `
          <div style="font-size: 11px; font-weight: 700; color: var(--text-muted); margin-bottom: 6px; padding-bottom: 4px; border-bottom: 1px solid var(--bg-elevated);">${dateStr} at ${timeStr}</div>
          ${canvas._isMsMode
            ? `<div style="font-weight:900;font-size:14px;margin-bottom:2px;">Avg Delay: <span style="color:var(--text-main);">${d.avgErrMs != null ? d.avgErrMs : "—"}ms</span></div><div style="font-size:13px;font-weight:600;color:var(--text-muted);">Beats: ${d.total}</div>`
            : canvas._isRodMode
            ? `<div style="font-weight:900;font-size:14px;margin-bottom:2px;">Smallest Gap: <span style="color:var(--text-main);">${d.rodMs != null ? d.rodMs+"ms" : "—"}</span></div><div style="font-size:13px;font-weight:600;color:var(--text-muted);">Level ${d.levelReached || "?"} of ${d.maxLevel || 30}</div>`
            : d.gameId === "completetriad" && d.majorCorrect != null
            ? `<div style="font-weight:900;font-size:14px;margin-bottom:2px;">Accuracy: <span style="color:var(--text-main);">${d.accuracy}%</span></div>
               <div style="font-size:13px;font-weight:600;color:var(--text-muted);">Total: ${d.correct}/${d.total}</div>
               <div style="font-size:13px;font-weight:600;color:var(--text-muted);">Major: ${d.majorCorrect}/${d.majorCorrect + d.majorIncorrect}</div>
               <div style="font-size:13px;font-weight:600;color:var(--text-muted);">Minor: ${d.minorCorrect}/${d.minorCorrect + d.minorIncorrect}</div>`
            : `<div style="font-weight:900;font-size:14px;margin-bottom:2px;">Accuracy: <span style="color:var(--text-main);">${d.accuracy}%</span></div><div style="font-size:13px;font-weight:600;color:var(--text-muted);">Score: ${d.correct}/${d.total}</div>`
          }
        `;
        
        tooltip.style.left = (closest.x + 16) + 'px';
        tooltip.style.top = (closest.y + 16) + 'px';
        tooltip.classList.remove("hidden");
      } else {
        tooltip.classList.add("hidden");
      }
    }

    canvas.addEventListener('mousemove', handleChartHover);
    canvas.addEventListener('touchstart', handleChartHover, {passive: true});
    canvas.addEventListener('mouseleave', () => tooltip.classList.add("hidden"));
  }

  // --- Modal Logic ---
  function openModal(modalEl) { modalEl.classList.remove("hidden"); }
  function closeModal(modalEl) { modalEl.classList.add("hidden"); }

  sortOverviewBtn.addEventListener("click", () => { playUiSound("select1.mp3"); openModal(sortOverviewModal); });
  closeSortOverviewBtn.addEventListener("click", () => { 
    playUiSound("back1.mp3"); 
    closeModal(sortOverviewModal); 
    renderOverview();
  });

  sortDetailBtn.addEventListener("click", () => { playUiSound("select1.mp3"); openModal(sortDetailModal); });
  closeSortDetailBtn.addEventListener("click", () => { 
    playUiSound("back1.mp3"); 
    closeModal(sortDetailModal); 
    renderDetailData();
  });

  // --- Reset Data Logic ---
  resetDataBtn.addEventListener("click", () => {
    playUiSound("select1.mp3");
    openModal(resetModal);
  });

  cancelResetBtn.addEventListener("click", () => {
    playUiSound("back1.mp3");
    closeModal(resetModal);
  });

  confirmResetBtn.addEventListener("click", () => {
    playUiSound("select1.mp3");
    localStorage.removeItem(LS_KEY_RESULTS);
    closeModal(resetModal);
    loadData(); 
  });

  window.addEventListener('resize', () => {
    if (!overviewSection.classList.contains("hidden")) {
      renderOverview();
    }
    if (!detailSection.classList.contains("hidden")) {
      renderDetailData();
    }
  });

  // --- Boot App ---
  function init() {
    const savedTheme = localStorage.getItem(LS_KEY_THEME) || "dark";
    applyTheme(savedTheme);
    loadData();
    window.scrollTo(0, 0);
  }

  init();

})();
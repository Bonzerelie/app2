(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // --- Storage Keys ---
  const KEY_HAS_SEEN_WELCOME = "et_session_has_seen_welcome";
  const KEY_USER_NAME = "et_user_name";
  const KEY_THEME = "et_theme";
  const KEY_CATEGORY_COLLAPSED_PREFIX = "et_category_collapsed_";

  // --- DOM Elements ---
  const welcomeHeading = $("welcomeHeading");
  const userNameInput = $("userNameInput");
  const themeToggleBtn = $("themeToggleBtn");
  const metaThemeColor = $("metaThemeColor");

  // Modals & Triggers
  const welcomeModal = $("welcomeModal");
  const settingsModal = $("settingsModal");
  const aboutModal = $("aboutModal");
  const filterModal = $("filterModal");
  const sortModal = $("sortModal");
  
  const welcomeEnterBtn = $("welcomeEnterBtn");
  const settingsBtn = $("settingsBtn");
  const closeSettingsBtn = $("closeSettingsBtn");
  const aboutBtn = $("aboutBtn");
  const closeAboutBtn = $("closeAboutBtn");
  const clearDataBtn = $("clearDataBtn");
  
  const filterBtn = $("filterBtn");
  const sortBtn = $("sortBtn");
  const closeFilterBtn = $("closeFilterBtn");
  const closeSortBtn = $("closeSortBtn");

  // Game Elements Data (Stored in memory on load)
  const gamesGrid = $("gamesGrid");
  let allGameTiles = [];

  // --- Audio Helper ---
  function playHomeSound(filename) {
    const snd = new Audio("audio/" + filename);
    snd.play().catch(e => console.log("Audio autoplay blocked by browser (will work in native app).", e));
  }

  // --- Initialization logic ---
  function initApp() {
    // 1. Check if we just navigated back from a game
    if (sessionStorage.getItem("et_play_back_sound") === "true") {
      sessionStorage.removeItem("et_play_back_sound"); // clear the baton
      playHomeSound("back1.mp3");
    }

    // 2. Store the raw HTML nodes for games before we start manipulating them
    if(gamesGrid) {
      allGameTiles = Array.from(gamesGrid.querySelectorAll('.game-tile'));
      // Play select sound on game tile click before navigating
      allGameTiles.forEach(tile => {
        tile.addEventListener('click', e => {
          e.preventDefault();
          const href = tile.getAttribute('href');
          playHomeSound('select1.mp3');
          setTimeout(() => { window.location.href = href; }, 150);
        });
      });

      // Wrap each tile's visible label text in its own span so it can be
      // laid out as a real flex row alongside the difficulty/achievement
      // bands (injected below), instead of those bands overlaying a
      // padded label.
      allGameTiles.forEach(tile => {
        const label = document.createElement('span');
        label.className = 'tile-label';
        while (tile.firstChild) label.appendChild(tile.firstChild);
        tile.appendChild(label);
      });
    }

    // 3. Apply Theme
    const savedTheme = localStorage.getItem(KEY_THEME) || "dark";
    applyTheme(savedTheme);

    // 4. Apply Name & Greeting
    const savedName = localStorage.getItem(KEY_USER_NAME);
    if (savedName) {
      userNameInput.value = savedName;
      updateGreeting(savedName);
    }

    // 5. Welcome Modal Logic
    if (!sessionStorage.getItem(KEY_HAS_SEEN_WELCOME)) {
      welcomeModal.classList.remove("hidden");
    }

    // 6. Inject score badges onto tiles that have saved results
    injectTileScores();

    // 7. Run initial sort/filter layout for Games
    applyFiltersAndSort();
  }

  // --- Filter & Sort Logic ---
  // --- Helper to convert numerical rating to category string ---
  function getDifficultyCategory(ratingStr) {
    const rating = parseInt(ratingStr, 10) || 1;
    if (rating <= 3) return 'beginner';
    if (rating <= 6) return 'intermediate';
    if (rating <= 9) return 'advanced';
    return 'extra-advanced';
  }

  // --- Filter & Sort Logic ---
  function applyFiltersAndSort() {
    if(!gamesGrid || allGameTiles.length === 0) return;

    // Read current filter states
    const diffFilters = Array.from(document.querySelectorAll('.filter-diff:checked')).map(cb => cb.value);
    const typeFilters = Array.from(document.querySelectorAll('.filter-type:checked')).map(cb => cb.value);
    const sortVal = document.querySelector('input[name="sort-games"]:checked').value;

    // Filter array based on the mapped numerical category
    let filteredGames = allGameTiles.filter(game => {
      const category = getDifficultyCategory(game.dataset.difficulty);
      const t = game.dataset.type;
      return diffFilters.includes(category) && typeFilters.includes(t);
    });

    // Clear grid
    gamesGrid.innerHTML = '';

    if (filteredGames.length === 0) {
      gamesGrid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: var(--text-muted);">No games match the selected filters.</p>';
      return;
    }

    // Sort and Group into UI
    if (sortVal === 'diff-asc') {
      renderGroupedGames(filteredGames, 'difficulty',
        ['beginner', 'intermediate', 'advanced', 'extra-advanced'],
        ['Basic', 'Beginner', 'Intermediate', 'Advanced'],
        'asc');
    } else if (sortVal === 'diff-desc') {
      renderGroupedGames(filteredGames, 'difficulty',
        ['extra-advanced', 'advanced', 'intermediate', 'beginner'],
        ['Advanced', 'Intermediate', 'Beginner', 'Basic'],
        'desc');
    } else if (sortVal === 'rhythm-first') {
      renderGroupedGames(filteredGames, 'type', 
        ['rhythm', 'pitch'], 
        ['Rhythm Games', 'Pitch Games'], 
        'asc');
    } else if (sortVal === 'pitch-first') {
      renderGroupedGames(filteredGames, 'type', 
        ['pitch', 'rhythm'], 
        ['Pitch Games', 'Rhythm Games'], 
        'asc');
    }
  }

  // --- Collapse state helpers (persisted per category, e.g. "beginner", "rhythm") ---
  function isCategoryCollapsed(val) {
    return localStorage.getItem(KEY_CATEGORY_COLLAPSED_PREFIX + val) === "true";
  }

  function setCategoryCollapsed(val, collapsed) {
    localStorage.setItem(KEY_CATEGORY_COLLAPSED_PREFIX + val, collapsed ? "true" : "false");
  }

  function renderGroupedGames(games, dataKey, orderArray, titleArray, sortDirection) {
    orderArray.forEach((val, index) => {
      // Group the games based on mapped difficulty or direct type
      const groupGames = games.filter(g => {
        if (dataKey === 'difficulty') {
          return getDifficultyCategory(g.dataset.difficulty) === val;
        }
        return g.dataset[dataKey] === val;
      });

      // Sort games numerically *within* their groups for a cleaner presentation
      groupGames.sort((a, b) => {
        const ratingA = parseInt(a.dataset.difficulty, 10) || 1;
        const ratingB = parseInt(b.dataset.difficulty, 10) || 1;
        return sortDirection === 'asc' ? ratingA - ratingB : ratingB - ratingA;
      });

      if (groupGames.length > 0) {
        const collapsed = isCategoryCollapsed(val);

        const groupWrap = document.createElement('div');
        groupWrap.className = 'category-group' + (collapsed ? ' collapsed' : '');

        const header = document.createElement('h3');
        header.className = 'category-title';
        header.setAttribute('role', 'button');
        header.setAttribute('tabindex', '0');
        header.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        header.innerHTML = `${titleArray[index]} <span class="category-arrow">${collapsed ? '▶️' : '🔽'}</span>`;

        const tileGrid = document.createElement('div');
        tileGrid.className = 'tile-grid';
        groupGames.forEach(g => tileGrid.appendChild(g));

        const toggleCollapse = () => {
          const nowCollapsed = groupWrap.classList.toggle('collapsed');
          header.querySelector('.category-arrow').textContent = nowCollapsed ? '▶️' : '🔽';
          header.setAttribute('aria-expanded', nowCollapsed ? 'false' : 'true');
          setCategoryCollapsed(val, nowCollapsed);
        };

        header.addEventListener('click', toggleCollapse);
        header.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleCollapse();
          }
        });

        groupWrap.appendChild(header);
        groupWrap.appendChild(tileGrid);
        gamesGrid.appendChild(groupWrap);
      }
    });
  }

  // Trigger update immediately when any checkbox or radio is changed
  document.querySelectorAll('.filter-diff, .filter-type, input[name="sort-games"]').forEach(input => {
    input.addEventListener('change', applyFiltersAndSort);
  });

  // --- Name & Greeting Logic ---
  function updateGreeting(name) {
    if (name && name.trim().length > 0) {
      welcomeHeading.textContent = `Welcome, ${name.trim()}!`;
    } else {
      welcomeHeading.textContent = "Welcome to the Ear Training Lab!";
    }
  }

  userNameInput.addEventListener("input", (e) => {
    const newName = e.target.value;
    localStorage.setItem(KEY_USER_NAME, newName);
    updateGreeting(newName);
  });

  // --- Theme Logic ---
  function applyTheme(theme) {
    if (theme === "light") {
      document.body.classList.add("light-theme");
      themeToggleBtn.textContent = "🌙 Switch to Dark Mode";
      if(metaThemeColor) metaThemeColor.setAttribute("content", "#f1f5f9");
    } else {
      document.body.classList.remove("light-theme");
      themeToggleBtn.textContent = "☀️ Switch to Light Mode";
      if(metaThemeColor) metaThemeColor.setAttribute("content", "#0f172a");
    }
  }

  themeToggleBtn.addEventListener("click", () => {
    const isLight = document.body.classList.contains("light-theme");
    const newTheme = isLight ? "dark" : "light";
    localStorage.setItem(KEY_THEME, newTheme);
    applyTheme(newTheme);
  });

  // --- Clear Data Logic ---
  clearDataBtn.addEventListener("click", () => {
    const confirmClear = window.confirm("Are you sure you want to completely clear your name, settings, and all game progress? This cannot be undone.");
    if (confirmClear) {
      localStorage.clear();
      sessionStorage.clear();
      window.location.reload(); 
    }
  });

  // --- Modal Navigation Controls ---
  welcomeEnterBtn.addEventListener("click", () => {
    welcomeModal.classList.add("hidden");
    sessionStorage.setItem(KEY_HAS_SEEN_WELCOME, "true");
  });

  // Wired up Sounds for Modals
  settingsBtn.addEventListener("click", () => {
    playHomeSound("select1.mp3");
    settingsModal.classList.remove("hidden");
  });
  closeSettingsBtn.addEventListener("click", () => {
    playHomeSound("back1.mp3");
    settingsModal.classList.add("hidden");
  });

  aboutBtn.addEventListener("click", () => {
    playHomeSound("select1.mp3");
    aboutModal.classList.remove("hidden");
  });
  closeAboutBtn.addEventListener("click", () => {
    playHomeSound("back1.mp3");
    aboutModal.classList.add("hidden");
  });

  filterBtn.addEventListener("click", () => {
    playHomeSound("select1.mp3");
    filterModal.classList.remove("hidden");
  });
  closeFilterBtn.addEventListener("click", () => {
    playHomeSound("back1.mp3");
    filterModal.classList.add("hidden");
  });

  sortBtn.addEventListener("click", () => {
    playHomeSound("select1.mp3");
    sortModal.classList.remove("hidden");
  });
  closeSortBtn.addEventListener("click", () => {
    playHomeSound("back1.mp3");
    sortModal.classList.add("hidden");
  });

  // --- Main Tab Navigation Logic ---
  const navButtons = document.querySelectorAll(".tab-btn");
  const contentSections = document.querySelectorAll(".content-section");

  navButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      navButtons.forEach(b => b.classList.remove("active"));
      contentSections.forEach(sec => sec.classList.add("hidden"));
      btn.classList.add("active");
      const targetId = btn.getAttribute("data-target");
      const targetSection = $(targetId);
      if (targetSection) {
        targetSection.classList.remove("hidden");
      }
    });
  });

  // --- Tile Achievement Bands ---
  function getTileTier(attempts) {
    const isMsMode  = attempts.some(a => a.avgErrMs != null);
    const isRodMode = !isMsMode && attempts.some(a => a.rodMs != null || a.levelReached != null);

    if (isMsMode) {
      const avgMs = attempts.reduce((s, a) => s + (a.avgErrMs ?? 200), 0) / attempts.length;
      if (avgMs >= 120) return { color: '#ef4444', text: 'Needs Practice' };
      if (avgMs >= 70)  return { color: '#f59e0b', text: 'Developing' };
      if (avgMs >= 30)  return { color: '#10b981', text: 'Proficient' };
      return               { color: '#a78bfa', text: 'Mastery' };
    }
    if (isRodMode) {
      // Use best level reached relative to max level — raw ms thresholds break across
      // the three games whose ranges are 50–100ms, 20–50ms, and 5–30ms respectively.
      const bestLevel = Math.max(...attempts.map(a => a.levelReached ?? 0));
      const maxLevel  = Math.max(...attempts.map(a => a.maxLevel ?? 10));
      const pct = maxLevel > 0 ? bestLevel / maxLevel : 0;
      if (pct < 0.4)  return { color: '#ef4444', text: 'Needs Practice' };
      if (pct < 0.7)  return { color: '#f59e0b', text: 'Developing' };
      if (pct < 1.0)  return { color: '#10b981', text: 'Proficient' };
      return              { color: '#a78bfa', text: 'Mastery' };
    }
    // Accuracy-based: use average across all attempts
    const total   = attempts.reduce((s, a) => s + (a.total   ?? 0), 0);
    const correct = attempts.reduce((s, a) => s + (a.correct ?? 0), 0);
    const avgAcc  = total > 0 ? (correct / total) * 100 : 0;
    if (avgAcc < 50)  return { color: '#ef4444', text: 'Needs Practice' };
    if (avgAcc < 75)  return { color: '#f59e0b', text: 'Developing' };
    if (avgAcc <= 90) return { color: '#10b981', text: 'Proficient' };
    return                  { color: '#a78bfa', text: 'Mastery' };
  }

  // Level-based gradient theme: each tier fades from a vivid hue into a dark
  // shade, so the card background itself signals difficulty at a glance.
  // gradFrom/gradTo drive the .game-tile background gradient (see global.css);
  // color is the solid chip background for the .tile-difficulty band.
  const DIFFICULTY_BANDS = {
    'beginner':       { color: '#22c55e', shadow: '', text: 'Basic',        gradFrom: '#15803d', gradTo: '#1e293b' }, // forest green -> charcoal
    'intermediate':   { color: '#3b82f6', shadow: '', text: 'Beginner',     gradFrom: '#0d9488', gradTo: '#0f172a' }, // teal -> dark navy
    'advanced':       { color: '#f97316', shadow: '', text: 'Intermediate', gradFrom: '#d97706', gradTo: '#4a1942' }, // amber -> dark plum
    'extra-advanced': { color: '#dc2626', shadow: '', text: 'Advanced',     gradFrom: '#b91c1c', gradTo: '#18181b' }, // crimson -> obsidian
  };

  function injectTileScores() {
    // --- Difficulty bands (all tiles with a data-difficulty) ---
    allGameTiles.forEach(tile => {
      const cat = getDifficultyCategory(tile.dataset.difficulty);
      const def = DIFFICULTY_BANDS[cat];
      if (!def) return;
      // Drive border + shadow via CSS custom property (darker shade for contrast)
      tile.style.setProperty('--tile-diff-color', def.shadow);
      // Drive the card's level-based gradient background (see .game-tile in global.css)
      tile.style.setProperty('--tile-grad-from', def.gradFrom);
      tile.style.setProperty('--tile-grad-to', def.gradTo);
      const band = document.createElement("span");
      band.className = "tile-difficulty";
      band.style.background = def.color;
      band.textContent = def.text;
      tile.appendChild(band);
    });

    // --- Achievement bands (Unplayed / tier label on every tile) ---
    // Run even when there are no results so every tile shows "Unplayed" on first launch.
    let results = [];
    try { results = JSON.parse(localStorage.getItem("et_game_results")) || []; } catch {}

    const byGame = {};
    results.forEach(r => {
      if (!r.gameId) return;
      if (!byGame[r.gameId]) byGame[r.gameId] = [];
      byGame[r.gameId].push(r);
    });

    allGameTiles.forEach(tile => {
      const gameId = tile.dataset.gameId;
      if (!gameId) return;

      // For the Audiation Intervals tile, show the Advanced (Hard) achievement level
      const lookupId = gameId === 'audiationIntervals' ? 'audiationIntervalsHard' : gameId;

      const band = document.createElement("span");
      band.className = "tile-achievement";

      if (byGame[lookupId]) {
        const tier = getTileTier(byGame[lookupId]);
        band.style.background = tier.color;
        band.style.color = "#fff";
        band.textContent = tier.text;
      } else {
        band.classList.add("tile-achievement--unplayed");
        band.style.background = "rgba(160,160,160,0.55)";
        band.style.color = "#111";
        band.style.textShadow = "none";
        band.textContent = "Unplayed";
      }

      tile.appendChild(band);
    });
  }

  // --- Auto-shrink tile text to avoid splitting a word across two lines ---
  // CSS still has word-break/hyphens as a last-resort fallback, but this
  // tries first: if the longest word in a tile's label wouldn't fit on one
  // line at the CSS-driven size, shrink that tile's text (in small steps)
  // until the word fits, never going below a 12pt floor.
  const TILE_TEXT_FLOOR_PX = 12 * (96 / 72); // 12pt -> px
  const TILE_TEXT_STEP_PX = 0.5;
  let _fitCanvas = null;

  function getTileTextElements() {
    return Array.from(document.querySelectorAll('.tile-btn')).map(
      tile => tile.querySelector('.tile-label') || tile
    );
  }

  function longestWordWidth(ctx, words, fontWeight, fontSizePx, fontFamily) {
    ctx.font = `${fontWeight} ${fontSizePx}px ${fontFamily}`;
    let max = 0;
    for (const word of words) {
      const w = ctx.measureText(word).width;
      if (w > max) max = w;
    }
    return max;
  }

  function fitTileLabelsToAvoidWordBreak() {
    if (!_fitCanvas) _fitCanvas = document.createElement('canvas');
    const ctx = _fitCanvas.getContext('2d');

    getTileTextElements().forEach(el => {
      // Reset to the CSS-driven size before measuring.
      el.style.fontSize = '';
      const computed = getComputedStyle(el);
      const cssSizePx = parseFloat(computed.fontSize);
      const fontWeight = computed.fontWeight;
      const fontFamily = computed.fontFamily;

      const paddingL = parseFloat(computed.paddingLeft) || 0;
      const paddingR = parseFloat(computed.paddingRight) || 0;
      // Small safety margin - canvas text measurement and real layout
      // don't always agree to the pixel.
      const availableWidth = el.clientWidth - paddingL - paddingR - 2;
      if (availableWidth <= 0) return;

      const words = (el.textContent || '').trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) return;

      let sizePx = cssSizePx;
      while (
        sizePx > TILE_TEXT_FLOOR_PX &&
        longestWordWidth(ctx, words, fontWeight, sizePx, fontFamily) > availableWidth
      ) {
        sizePx = Math.max(TILE_TEXT_FLOOR_PX, sizePx - TILE_TEXT_STEP_PX);
      }

      if (sizePx < cssSizePx - 0.01) {
        el.style.fontSize = `${sizePx}px`;
      }
    });
  }

  // --- Truncate difficulty/achievement band text instead of letting it wrap ---
  // Bands are white-space: nowrap, so if the label text is too wide for the
  // band at narrow tile widths it would otherwise overflow. Trim characters
  // off the end and append ".." until it fits on one line. The original
  // full text is cached in a data attribute so this can re-run (e.g. on
  // resize) from the untruncated text rather than truncating a truncation.
  function fitBandTextToAvoidOverflow() {
    document.querySelectorAll('.tile-difficulty, .tile-achievement').forEach(el => {
      if (el.dataset.fullText === undefined) {
        el.dataset.fullText = el.textContent;
      }
      const full = el.dataset.fullText;
      el.textContent = full;
      if (el.scrollWidth <= el.clientWidth + 1) return; // fits as-is

      let truncated = full;
      el.textContent = truncated + '..';
      while (truncated.length > 1 && el.scrollWidth > el.clientWidth + 1) {
        truncated = truncated.slice(0, -1);
        el.textContent = truncated + '..';
      }
    });
  }

  let _fitResizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(_fitResizeTimer);
    _fitResizeTimer = setTimeout(() => {
      fitTileLabelsToAvoidWordBreak();
      fitBandTextToAvoidOverflow();
    }, 150);
  });

  // Boot the app configuration
  initApp();
  fitTileLabelsToAvoidWordBreak();
  fitBandTextToAvoidOverflow();

})();
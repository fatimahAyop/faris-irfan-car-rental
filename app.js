/* =====================================================================
   Surah Al-Fatihah Hifz Game Engine
   Modes: learn | puzzle | fill | order | recall
   ===================================================================== */

(() => {
  const DATA = window.FATIHAH_DATA;
  const STORAGE_KEY = "alfatihah_hifz_progress_v1";

  const defaultProgress = () => ({
    ayahStars: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 },
    xp: 0,
    bestStreak: 0,
    studied: {}
  });

  const defaultPrefs = {
    showTranslit: true,
    showTranslation: true,
    sound: true,
    arabicScale: 1
  };

  const state = {
    progress: loadJSON(STORAGE_KEY, defaultProgress()),
    prefs: { ...defaultPrefs, ...loadJSON(STORAGE_KEY + "_prefs", {}) },
    currentMode: null,
    audio: new Audio(),
    audioLoopRemaining: 0,
    playingFullIndex: -1,
    activePlayingAyah: null,
    lastResultMode: null,
    session: null,
    toastTimer: null,
    audioCtx: null
  };

  const MODE_SEQUENCE = ["learn", "puzzle", "fill", "order", "recall"];

  // ---------- Storage & Helpers ----------
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
    } catch { /* ignore */ }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY + "_prefs", JSON.stringify(state.prefs));
    } catch { /* ignore */ }
  }

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function escapeHTML(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  // Unique word pool across Surah Al-Fatihah for distractors
  const ALL_UNIQUE_WORDS = (() => {
    const seen = new Set();
    const list = [];
    DATA.ayat.forEach((ayah) => {
      ayah.words.forEach((w) => {
        if (!seen.has(w.ar)) {
          seen.add(w.ar);
          list.push(w);
        }
      });
    });
    return list;
  })();

  function getDistractors(excludeArabicList, count = 3) {
    const excluded = new Set(excludeArabicList);
    const pool = ALL_UNIQUE_WORDS.filter((w) => !excluded.has(w.ar));
    return shuffle(pool).slice(0, count);
  }

  // ---------- Soft Web Audio Chimes ----------
  function getAudioCtx() {
    if (!state.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) state.audioCtx = new AC();
    }
    return state.audioCtx;
  }

  function playTone(freq, duration = 0.16, type = "sine", gainPeak = 0.08, delay = 0) {
    if (!state.prefs.sound) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function chimeCorrect() {
    playTone(523.25, 0.14, "triangle", 0.07, 0);
    playTone(659.25, 0.22, "triangle", 0.07, 0.08);
  }

  function chimeWrong() {
    playTone(220, 0.18, "sine", 0.06, 0);
  }

  function chimeComplete() {
    playTone(523.25, 0.2, "triangle", 0.08, 0);
    playTone(659.25, 0.2, "triangle", 0.08, 0.1);
    playTone(783.99, 0.28, "triangle", 0.08, 0.2);
    playTone(1046.5, 0.42, "triangle", 0.08, 0.32);
  }

  // ---------- Recitation Audio Player ----------
  function stopRecitation() {
    state.audio.pause();
    state.audio.currentTime = 0;
    state.audioLoopRemaining = 0;
    state.playingFullIndex = -1;
    state.activePlayingAyah = null;
    document.querySelectorAll(".ayah-card.playing").forEach((el) => el.classList.remove("playing"));
  }

  function highlightPlayingAyah(ayahNumber) {
    document.querySelectorAll(".ayah-card").forEach((el) => {
      el.classList.toggle("playing", Number(el.dataset.ayah) === ayahNumber);
    });
  }

  function playAyah(ayahNumber, loops = 1) {
    const ayah = DATA.ayat.find((a) => a.number === ayahNumber);
    if (!ayah) return;
    stopRecitation();
    state.audioLoopRemaining = Math.max(0, loops - 1);
    state.activePlayingAyah = ayahNumber;
    highlightPlayingAyah(ayahNumber);

    const noteEl = document.getElementById("audioNote");
    noteEl.hidden = true;

    state.audio.src = DATA.audioBase + ayah.audioFile;
    state.audio.play().catch(() => {
      noteEl.textContent = "Recitation audio could not play (you may be offline or browser blocked autoplay). All memorization games work fully offline!";
      noteEl.hidden = false;
      state.activePlayingAyah = null;
      highlightPlayingAyah(null);
    });
  }

  function playFullSurah() {
    stopRecitation();
    state.playingFullIndex = 0;
    playFullNext();
  }

  function playFullNext() {
    if (state.playingFullIndex < 0 || state.playingFullIndex >= DATA.ayat.length) {
      stopRecitation();
      return;
    }
    const ayah = DATA.ayat[state.playingFullIndex];
    state.activePlayingAyah = ayah.number;
    highlightPlayingAyah(ayah.number);
    const noteEl = document.getElementById("audioNote");
    noteEl.hidden = true;

    state.audio.src = DATA.audioBase + ayah.audioFile;
    state.audio.play().catch(() => {
      noteEl.textContent = "Recitation audio requires an internet connection. Continue memorizing visually anytime!";
      noteEl.hidden = false;
      stopRecitation();
    });
  }

  state.audio.addEventListener("ended", () => {
    if (state.audioLoopRemaining > 0 && state.activePlayingAyah) {
      state.audioLoopRemaining--;
      state.audio.currentTime = 0;
      state.audio.play().catch(() => stopRecitation());
      return;
    }
    if (state.playingFullIndex >= 0) {
      state.playingFullIndex++;
      playFullNext();
      return;
    }
    state.activePlayingAyah = null;
    highlightPlayingAyah(null);
  });

  // ---------- Views & Prefs ----------
  function showView(viewId) {
    ["homeView", "gameView", "resultView"].forEach((id) => {
      document.getElementById(id).hidden = id !== viewId;
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function applyPrefs() {
    document.body.classList.toggle("hide-translit", !state.prefs.showTranslit);
    document.body.classList.toggle("hide-translation", !state.prefs.showTranslation);
    document.documentElement.style.setProperty("--arabic-scale", state.prefs.arabicScale);

    document.getElementById("toggleTranslit").classList.toggle("active", state.prefs.showTranslit);
    document.getElementById("toggleTranslation").classList.toggle("active", state.prefs.showTranslation);
    document.getElementById("toggleSound").classList.toggle("active", state.prefs.sound);
  }

  function addXP(amount) {
    state.progress.xp += amount;
    saveProgress();
  }

  function awardAyahStar(ayahNumber, stars) {
    const prev = state.progress.ayahStars[ayahNumber] || 0;
    if (stars > prev) {
      state.progress.ayahStars[ayahNumber] = stars;
      saveProgress();
    }
  }

  function updateStreak(newStreak) {
    if (newStreak > state.progress.bestStreak) {
      state.progress.bestStreak = newStreak;
      saveProgress();
    }
  }

  function renderDashboard() {
    const starsArr = Object.values(state.progress.ayahStars);
    const totalStars = starsArr.reduce((s, n) => s + n, 0);
    const masteredCount = starsArr.filter((n) => n >= 2).length;
    const pct = Math.round((totalStars / 21) * 100);

    document.getElementById("headerStars").textContent = totalStars;
    document.getElementById("statStars").textContent = `${totalStars} / 21`;
    document.getElementById("statXP").textContent = state.progress.xp;
    document.getElementById("statStreak").textContent = state.progress.bestStreak;
    document.getElementById("masteryLabel").textContent = `${masteredCount} of 7 Ayat Mastered`;
    document.getElementById("masteryFill").style.width = `${pct}%`;

    document.getElementById("ayahMasteryMap").innerHTML = DATA.ayat
      .map((a) => {
        const st = state.progress.ayahStars[a.number] || 0;
        const starsStr = "★".repeat(st) + "☆".repeat(3 - st);
        return `
          <div class="ayah-dot ${st >= 2 ? "mastered" : ""}" title="Ayah ${a.number}: ${st}/3 stars">
            <span class="num">Ayah ${a.number}</span>
            <span class="stars">${starsStr}</span>
          </div>
        `;
      })
      .join("");
  }

  function spawnConfetti() {
    const layer = document.getElementById("confettiLayer");
    layer.innerHTML = "";
    const colors = ["#1b4d3e", "#b88a2e", "#e2be67", "#2e7d62", "#f0d48a"];
    for (let i = 0; i < 28; i++) {
      const s = document.createElement("span");
      s.className = "spark";
      s.style.left = `${Math.random() * 100}%`;
      s.style.background = colors[i % colors.length];
      s.style.animationDelay = `${Math.random() * 0.45}s`;
      s.style.transform = `rotate(${Math.random() * 360}deg)`;
      layer.appendChild(s);
    }
  }

  function showResults({ mode, accuracy, xpEarned, bestStreak, stars, title, msg }) {
    stopRecitation();
    state.lastResultMode = mode;
    addXP(xpEarned);
    updateStreak(bestStreak);
    chimeComplete();

    document.getElementById("resultStars").textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
    document.getElementById("resultEyebrow").textContent = stars === 3 ? "MashaAllah! Excellent!" : stars === 2 ? "Well Done!" : "Keep Practicing!";
    document.getElementById("resultTitle").textContent = title;
    document.getElementById("resultMsg").textContent = msg;
    document.getElementById("resScore").textContent = `${accuracy}%`;
    document.getElementById("resXP").textContent = `+${xpEarned}`;
    document.getElementById("resStreak").textContent = bestStreak;

    const nextIdx = MODE_SEQUENCE.indexOf(mode) + 1;
    const nextBtn = document.getElementById("resultNextBtn");
    if (nextIdx > 0 && nextIdx < MODE_SEQUENCE.length) {
      nextBtn.hidden = false;
      nextBtn.dataset.nextMode = MODE_SEQUENCE[nextIdx];
    } else {
      nextBtn.hidden = true;
    }

    showView("resultView");
    renderDashboard();
    if (stars >= 2) spawnConfetti();
  }

  // ---------- Start Mode Dispatcher ----------
  function startMode(mode) {
    stopRecitation();
    state.currentMode = mode;
    document.getElementById("audioNote").hidden = true;
    document.getElementById("arenaToolbar").hidden = true;
    document.getElementById("arenaStreakPill").hidden = true;

    if (mode === "learn") initLearnMode();
    else if (mode === "puzzle") initPuzzleMode();
    else if (mode === "fill") initFillMode("easy");
    else if (mode === "order") initOrderMode();
    else if (mode === "recall") initRecallMode();

    showView("gameView");
  }

  // =====================================================================
  // MODE 1: Learn & Listen (Word-by-Word + Repeat Audio)
  // =====================================================================
  function initLearnMode() {
    document.getElementById("arenaTitle").textContent = "Learn & Listen";
    document.getElementById("arenaSubtitle").textContent = "Tap any Arabic word to reveal its meaning, or listen with 3× repetition.";
    document.getElementById("arenaProgressPill").textContent = `${Object.keys(state.progress.studied).length} / 7 Read`;

    const toolbar = document.getElementById("arenaToolbar");
    toolbar.hidden = false;
    toolbar.innerHTML = `
      <button type="button" class="btn btn-primary btn-sm" id="playFullSurahBtn">▶ Play Full Surah</button>
      <button type="button" class="btn btn-outline btn-sm" id="stopAudioBtn">■ Stop Audio</button>
      <button type="button" class="btn btn-gold btn-sm" id="jumpPuzzleBtn">Ready for Puzzle →</button>
    `;

    const card = document.getElementById("arenaCard");
    card.innerHTML = `
      <div class="learn-list">
        ${DATA.ayat
          .map((ayah) => {
            const studied = Boolean(state.progress.studied[ayah.number]);
            return `
              <article class="ayah-card" data-ayah="${ayah.number}">
                <div class="ayah-card-top">
                  <span class="ayah-num-badge">
                    <span class="ayah-num-circle">${ayah.number}</span>
                    Ayah ${ayah.number}
                  </span>
                  <div class="ayah-actions">
                    <button type="button" class="btn btn-outline btn-sm" data-play-ayah="${ayah.number}" data-loops="1">▶ Listen</button>
                    <button type="button" class="btn btn-outline btn-sm" data-play-ayah="${ayah.number}" data-loops="3">↻ 3×</button>
                    <button type="button" class="btn ${studied ? "btn-primary" : "btn-outline"} btn-sm" data-mark-studied="${ayah.number}">
                      ${studied ? "✓ Studied" : "Mark Read"}
                    </button>
                  </div>
                </div>

                <div class="ayah-arabic-display" dir="rtl" lang="ar">
                  ${ayah.words
                    .map(
                      (w, idx) =>
                        `<span class="word-interactive" data-word-ayah="${ayah.number}" data-word-idx="${idx}">${w.ar}</span>`
                    )
                    .join(" ")}
                </div>

                <div class="word-tooltip-bar" id="wordTip-${ayah.number}" hidden></div>

                <p class="translit-text">${escapeHTML(ayah.transliteration)}</p>
                <p class="translation-text">${escapeHTML(ayah.translation)}</p>
                <div class="ayah-tip"><strong>Memorization tip:</strong> ${escapeHTML(ayah.tip)}</div>
              </article>
            `;
          })
          .join("")}
      </div>
    `;

    document.getElementById("playFullSurahBtn").addEventListener("click", playFullSurah);
    document.getElementById("stopAudioBtn").addEventListener("click", stopRecitation);
    document.getElementById("jumpPuzzleBtn").addEventListener("click", () => startMode("puzzle"));

    card.addEventListener("click", (e) => {
      const playBtn = e.target.closest("[data-play-ayah]");
      if (playBtn) {
        playAyah(Number(playBtn.dataset.playAyah), Number(playBtn.dataset.loops));
        return;
      }

      const markBtn = e.target.closest("[data-mark-studied]");
      if (markBtn) {
        const num = Number(markBtn.dataset.markStudied);
        if (!state.progress.studied[num]) {
          state.progress.studied[num] = true;
          awardAyahStar(num, 1);
          addXP(10);
          chimeCorrect();
          markBtn.classList.remove("btn-outline");
          markBtn.classList.add("btn-primary");
          markBtn.textContent = "✓ Studied";
          document.getElementById("arenaProgressPill").textContent = `${Object.keys(state.progress.studied).length} / 7 Read`;
          renderDashboard();
          if (Object.keys(state.progress.studied).length === 7) {
            showToast("MashaAllah! All 7 ayat studied — try the Word Order Puzzle!");
          }
        }
        return;
      }

      const wordEl = e.target.closest("[data-word-idx]");
      if (wordEl) {
        const aNum = Number(wordEl.dataset.wordAyah);
        const wIdx = Number(wordEl.dataset.wordIdx);
        const ayah = DATA.ayat.find((a) => a.number === aNum);
        const w = ayah.words[wIdx];

        const parent = wordEl.closest(".ayah-card");
        parent.querySelectorAll(".word-interactive").forEach((el) => el.classList.remove("selected"));
        wordEl.classList.add("selected");

        const tip = document.getElementById(`wordTip-${aNum}`);
        tip.hidden = false;
        tip.innerHTML = `
          <span class="ar">${w.ar}</span>
          <span><strong>${escapeHTML(w.tr)}</strong> — ${escapeHTML(w.en)}</span>
          <span class="muted">Word ${wIdx + 1} of ${ayah.words.length}</span>
        `;
      }
    });
  }

  // =====================================================================
  // MODE 2: Word Order Puzzle (RTL reconstruction)
  // =====================================================================
  function initPuzzleMode() {
    state.session = {
      index: 0,
      placed: [],
      tiles: [],
      attempts: 0,
      correctPicks: 0,
      streak: 0,
      bestStreak: 0,
      hintsUsed: 0
    };
    document.getElementById("arenaTitle").textContent = "Word Order Puzzle";
    document.getElementById("arenaSubtitle").textContent = "Tap the Arabic words in the correct right-to-left order.";
    document.getElementById("arenaStreakPill").hidden = false;
    loadPuzzleAyah();
  }

  function loadPuzzleAyah() {
    const s = state.session;
    const ayah = DATA.ayat[s.index];
    s.placed = [];
    s.tiles = shuffle(ayah.words.map((w, idx) => ({ id: idx, ar: w.ar, used: false })));
    document.getElementById("arenaProgressPill").textContent = `${s.index + 1} / 7`;
    document.getElementById("arenaStreak").textContent = s.streak;
    renderPuzzle();
  }

  function renderPuzzle(feedback = null, completed = false) {
    const s = state.session;
    const ayah = DATA.ayat[s.index];
    const card = document.getElementById("arenaCard");

    card.innerHTML = `
      <div class="game-prompt-box">
        <span class="ayah-tag">Ayah ${ayah.number} of 7 · ${ayah.words.length} words</span>
        <p class="translation-text">${escapeHTML(ayah.translation)}</p>
        <p class="translit-text muted" style="font-size:0.84rem">${completed ? escapeHTML(ayah.transliteration) : "Listen for a clue or rebuild from memory"}</p>
      </div>

      ${feedback ? `<div class="game-feedback ${feedback.type}">${feedback.text}</div>` : ""}

      <div class="answer-tray ${s.placed.length === 0 ? "empty-hint" : ""}" aria-label="Your answer">
        ${s.placed
          .map(
            (tile, pos) =>
              `<button type="button" class="word-tile placed ${completed ? "correct" : ""}" data-remove-pos="${pos}" ${completed ? "disabled" : ""}>${tile.ar}</button>`
          )
          .join("")}
      </div>

      <div class="word-bank" aria-label="Available words">
        ${s.tiles
          .map(
            (tile, idx) =>
              `<button type="button" class="word-tile ${tile.used ? "used" : ""}" data-pick-tile="${idx}" ${tile.used || completed ? "disabled" : ""}>${tile.ar}</button>`
          )
          .join("")}
      </div>

      <div class="game-actions">
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-outline btn-sm" id="puzzleAudioBtn">▶ Listen</button>
          <button type="button" class="btn btn-outline btn-sm" id="puzzleHintBtn" ${completed ? "disabled" : ""}>💡 Hint</button>
          <button type="button" class="btn btn-outline btn-sm" id="puzzleClearBtn" ${completed || s.placed.length === 0 ? "disabled" : ""}>↺ Reset</button>
        </div>
        ${
          completed
            ? `<button type="button" class="btn btn-primary" id="puzzleNextBtn">${s.index < 6 ? "Next Ayah →" : "Finish Puzzle →"}</button>`
            : `<span class="muted" style="font-size:0.84rem">Progress: ${s.placed.length} / ${ayah.words.length}</span>`
        }
      </div>
    `;

    document.getElementById("puzzleAudioBtn").addEventListener("click", () => playAyah(ayah.number, 1));
    document.getElementById("puzzleClearBtn")?.addEventListener("click", () => {
      s.placed = [];
      s.tiles.forEach((t) => { t.used = false; });
      renderPuzzle();
    });

    document.getElementById("puzzleHintBtn")?.addEventListener("click", () => {
      const nextPos = s.placed.length;
      if (nextPos >= ayah.words.length) return;
      const expectedAr = ayah.words[nextPos].ar;
      const tile = s.tiles.find((t) => !t.used && t.ar === expectedAr);
      if (tile) {
        s.hintsUsed++;
        tile.used = true;
        s.placed.push(tile);
        const done = s.placed.length === ayah.words.length;
        renderPuzzle(
          { type: "info", text: `Hint revealed: next word is “${ayah.words[nextPos].tr}” (${ayah.words[nextPos].en})` },
          done
        );
        if (done) {
          chimeCorrect();
          awardAyahStar(ayah.number, 2);
          playAyah(ayah.number, 1);
        }
      }
    });

    document.getElementById("puzzleNextBtn")?.addEventListener("click", () => {
      s.index++;
      if (s.index >= DATA.ayat.length) {
        const acc = s.attempts ? Math.round((s.correctPicks / s.attempts) * 100) : 100;
        const stars = acc >= 90 && s.hintsUsed <= 2 ? 3 : acc >= 70 ? 2 : 1;
        DATA.ayat.forEach((a) => awardAyahStar(a.number, Math.min(stars, 2)));
        showResults({
          mode: "puzzle",
          accuracy: acc,
          xpEarned: 70 + Math.round(acc / 2),
          bestStreak: s.bestStreak,
          stars,
          title: "All 7 Ayat Rebuilt!",
          msg: "You reconstructed every ayah of Surah Al-Fatihah in the correct Arabic sequence."
        });
      } else {
        loadPuzzleAyah();
      }
    });

    card.querySelectorAll("[data-pick-tile]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tileIdx = Number(btn.dataset.pickTile);
        const tile = s.tiles[tileIdx];
        if (!tile || tile.used) return;
        const nextPos = s.placed.length;
        const expectedAr = ayah.words[nextPos].ar;
        s.attempts++;

        if (tile.ar === expectedAr) {
          s.correctPicks++;
          s.streak++;
          if (s.streak > s.bestStreak) s.bestStreak = s.streak;
          tile.used = true;
          s.placed.push(tile);
          chimeCorrect();
          document.getElementById("arenaStreak").textContent = s.streak;

          const done = s.placed.length === ayah.words.length;
          if (done) {
            awardAyahStar(ayah.number, 2);
            playAyah(ayah.number, 1);
            renderPuzzle({ type: "ok", text: `Excellent! Ayah ${ayah.number} completed.` }, true);
          } else {
            renderPuzzle(null, false);
          }
        } else {
          s.streak = 0;
          chimeWrong();
          document.getElementById("arenaStreak").textContent = 0;
          btn.classList.add("wrong");
          setTimeout(() => btn.classList.remove("wrong"), 320);
          renderPuzzle({ type: "err", text: "Not quite that word yet — try again or tap Hint!" }, false);
        }
      });
    });
  }

  // =====================================================================
  // MODE 3: Fill in the Missing Word
  // =====================================================================
  function initFillMode(difficulty = "easy") {
    state.session = {
      difficulty,
      index: 0,
      blankIndices: [],
      filledMap: {},
      activeBlankPos: 0,
      choices: [],
      attempts: 0,
      correct: 0,
      streak: 0,
      bestStreak: 0
    };
    document.getElementById("arenaTitle").textContent = "Fill in the Missing Word";
    document.getElementById("arenaSubtitle").textContent = "Choose the exact Arabic word that completes each ayah.";
    document.getElementById("arenaStreakPill").hidden = false;

    const toolbar = document.getElementById("arenaToolbar");
    toolbar.hidden = false;
    toolbar.innerHTML = ["easy", "medium", "hard"]
      .map(
        (d) =>
          `<button type="button" class="toolbar-pill ${difficulty === d ? "active" : ""}" data-diff="${d}">
            ${d === "easy" ? "Easy (1 blank)" : d === "medium" ? "Medium (2 blanks)" : "Hard (3 blanks)"}
          </button>`
      )
      .join("");
    toolbar.querySelectorAll("[data-diff]").forEach((btn) => {
      btn.addEventListener("click", () => initFillMode(btn.dataset.diff));
    });

    loadFillAyah();
  }

  function loadFillAyah() {
    const s = state.session;
    const ayah = DATA.ayat[s.index];
    const desired = s.difficulty === "easy" ? 1 : s.difficulty === "medium" ? 2 : 3;
    const count = Math.min(desired, Math.max(1, ayah.words.length - (ayah.words.length > 2 ? 1 : 0)));

    s.blankIndices = shuffle(ayah.words.map((_, i) => i))
      .slice(0, count)
      .sort((a, b) => a - b);
    s.filledMap = {};
    s.activeBlankPos = 0;
    generateFillChoices();

    document.getElementById("arenaProgressPill").textContent = `${s.index + 1} / 7`;
    document.getElementById("arenaStreak").textContent = s.streak;
    renderFill();
  }

  function generateFillChoices() {
    const s = state.session;
    const ayah = DATA.ayat[s.index];
    const targetIdx = s.blankIndices[s.activeBlankPos];
    if (targetIdx === undefined) { s.choices = []; return; }
    const target = ayah.words[targetIdx];
    const distractors = getDistractors([target.ar], 3);
    s.choices = shuffle([target, ...distractors]);
  }

  function renderFill(feedback = null) {
    const s = state.session;
    const ayah = DATA.ayat[s.index];
    const done = s.activeBlankPos >= s.blankIndices.length;
    const activeWordIdx = s.blankIndices[s.activeBlankPos];
    const card = document.getElementById("arenaCard");

    const sentenceHTML = ayah.words
      .map((w, i) => {
        if (!s.blankIndices.includes(i)) return w.ar;
        if (s.filledMap[i]) return `<span class="blank-slot filled">${w.ar}</span>`;
        const isAct = i === activeWordIdx;
        return `<span class="blank-slot ${isAct ? "active-slot" : ""}">${w.ar}</span>`;
      })
      .join(" ");

    card.innerHTML = `
      <div class="game-prompt-box">
        <span class="ayah-tag">Ayah ${ayah.number} of 7</span>
        <p class="translation-text">${escapeHTML(ayah.translation)}</p>
        ${!done && state.prefs.showTranslit ? `<p class="muted" style="font-size:0.84rem;margin:4px 0 0">Meaning clue: <strong>${escapeHTML(ayah.words[activeWordIdx].en)}</strong></p>` : ""}
      </div>

      ${feedback ? `<div class="game-feedback ${feedback.type}">${feedback.text}</div>` : ""}

      <div class="blank-sentence" lang="ar">${sentenceHTML}</div>

      ${
        !done
          ? `<div class="choices-grid">
              ${s.choices
                .map(
                  (w, idx) =>
                    `<button type="button" class="choice-btn" data-fill-choice="${idx}">${w.ar}</button>`
                )
                .join("")}
            </div>`
          : `<p class="translit-text" style="text-align:center;margin-bottom:18px">${escapeHTML(ayah.transliteration)}</p>`
      }

      <div class="game-actions">
        <button type="button" class="btn btn-outline btn-sm" id="fillAudioBtn">▶ Listen to Ayah</button>
        ${
          done
            ? `<button type="button" class="btn btn-primary" id="fillNextBtn">${s.index < 6 ? "Next Ayah →" : "Finish Round →"}</button>`
            : `<span class="muted" style="font-size:0.84rem">Blank ${s.activeBlankPos + 1} of ${s.blankIndices.length}</span>`
        }
      </div>
    `;

    document.getElementById("fillAudioBtn").addEventListener("click", () => playAyah(ayah.number, 1));
    document.getElementById("fillNextBtn")?.addEventListener("click", () => {
      s.index++;
      if (s.index >= DATA.ayat.length) {
        const acc = s.attempts ? Math.round((s.correct / s.attempts) * 100) : 100;
        const stars = acc >= 90 ? 3 : acc >= 70 ? 2 : 1;
        showResults({
          mode: "fill",
          accuracy: acc,
          xpEarned: 60 + Math.round(acc / 2),
          bestStreak: s.bestStreak,
          stars,
          title: "Fill-in-Blank Complete!",
          msg: "Strong precision! Try Hard mode (3 blanks) or move on to arranging all 7 ayat."
        });
      } else {
        loadFillAyah();
      }
    });

    card.querySelectorAll("[data-fill-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const picked = s.choices[Number(btn.dataset.fillChoice)];
        const expected = ayah.words[activeWordIdx];
        s.attempts++;

        if (picked.ar === expected.ar) {
          s.correct++;
          s.streak++;
          if (s.streak > s.bestStreak) s.bestStreak = s.streak;
          s.filledMap[activeWordIdx] = true;
          s.activeBlankPos++;
          chimeCorrect();
          document.getElementById("arenaStreak").textContent = s.streak;

          if (s.activeBlankPos >= s.blankIndices.length) {
            awardAyahStar(ayah.number, 2);
            playAyah(ayah.number, 1);
            renderFill({ type: "ok", text: `MashaAllah! Ayah ${ayah.number} completed.` });
          } else {
            generateFillChoices();
            renderFill({ type: "ok", text: "Correct! Now fill the next blank." });
          }
        } else {
          s.streak = 0;
          chimeWrong();
          document.getElementById("arenaStreak").textContent = 0;
          btn.classList.add("wrong");
          setTimeout(() => btn.classList.remove("wrong"), 320);
        }
      });
    });
  }

  // =====================================================================
  // MODE 4: Arrange the 7 Ayat
  // =====================================================================
  function initOrderMode() {
    state.session = {
      items: shuffle(DATA.ayat.map((a) => a.number)),
      checks: 0,
      checkedMap: null
    };
    document.getElementById("arenaTitle").textContent = "Arrange the 7 Ayat";
    document.getElementById("arenaSubtitle").textContent = "Drag cards or use arrows to place Ayah 1 (top) to Ayah 7 (bottom).";
    document.getElementById("arenaProgressPill").textContent = "7 Ayat";
    renderOrder();
  }

  function renderOrder(feedback = null, allCorrect = false) {
    const s = state.session;
    const card = document.getElementById("arenaCard");

    card.innerHTML = `
      ${feedback ? `<div class="game-feedback ${feedback.type}">${feedback.text}</div>` : ""}

      <div class="order-list" id="orderList">
        ${s.items
          .map((ayahNum, pos) => {
            const ayah = DATA.ayat.find((a) => a.number === ayahNum);
            const status = s.checkedMap ? (ayahNum === pos + 1 ? "correct" : "wrong") : "";
            return `
              <div class="order-item ${status}" draggable="${!allCorrect}" data-pos="${pos}">
                <span class="order-pos">${pos + 1}</span>
                <div>
                  <div class="order-ar" lang="ar">${ayah.arabic}</div>
                  <div class="translation-text" style="font-size:0.82rem;color:var(--muted);text-align:right">${escapeHTML(ayah.translation)}</div>
                </div>
                <div class="order-arrows">
                  <button type="button" class="arrow-btn" data-move="${pos}" data-dir="-1" ${pos === 0 || allCorrect ? "disabled" : ""} aria-label="Move up">▲</button>
                  <button type="button" class="arrow-btn" data-move="${pos}" data-dir="1" ${pos === 6 || allCorrect ? "disabled" : ""} aria-label="Move down">▼</button>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>

      <div class="game-actions">
        <button type="button" class="btn btn-outline btn-sm" id="orderShuffleBtn" ${allCorrect ? "disabled" : ""}>🔀 Shuffle</button>
        ${
          allCorrect
            ? `<button type="button" class="btn btn-primary" id="orderFinishBtn">Claim Stars →</button>`
            : `<button type="button" class="btn btn-primary" id="orderCheckBtn">Check My Order</button>`
        }
      </div>
    `;

    card.querySelectorAll("[data-move]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const pos = Number(btn.dataset.move);
        const dir = Number(btn.dataset.dir);
        const target = pos + dir;
        if (target < 0 || target > 6) return;
        [s.items[pos], s.items[target]] = [s.items[target], s.items[pos]];
        s.checkedMap = null;
        renderOrder();
      });
    });

    // Drag and drop reordering
    let dragPos = null;
    card.querySelectorAll(".order-item").forEach((el) => {
      el.addEventListener("dragstart", () => {
        dragPos = Number(el.dataset.pos);
        el.classList.add("dragging");
      });
      el.addEventListener("dragend", () => el.classList.remove("dragging"));
      el.addEventListener("dragover", (e) => e.preventDefault());
      el.addEventListener("drop", () => {
        const dropPos = Number(el.dataset.pos);
        if (dragPos === null || dragPos === dropPos) return;
        const [moved] = s.items.splice(dragPos, 1);
        s.items.splice(dropPos, 0, moved);
        s.checkedMap = null;
        renderOrder();
      });
    });

    document.getElementById("orderShuffleBtn")?.addEventListener("click", () => {
      s.items = shuffle(s.items);
      s.checkedMap = null;
      renderOrder();
    });

    document.getElementById("orderCheckBtn")?.addEventListener("click", () => {
      s.checks++;
      s.checkedMap = true;
      const correctCount = s.items.filter((num, pos) => num === pos + 1).length;
      if (correctCount === 7) {
        chimeComplete();
        playFullSurah();
        renderOrder({ type: "ok", text: "MashaAllah! All 7 ayat are in the exact order!" }, true);
      } else {
        chimeWrong();
        renderOrder({ type: "err", text: `${correctCount} of 7 ayat are in the right position. Adjust the red cards and check again.` }, false);
      }
    });

    document.getElementById("orderFinishBtn")?.addEventListener("click", () => {
      const stars = s.checks === 1 ? 3 : s.checks === 2 ? 2 : 1;
      const acc = s.checks === 1 ? 100 : Math.max(60, 115 - s.checks * 15);
      showResults({
        mode: "order",
        accuracy: acc,
        xpEarned: 65 + stars * 15,
        bestStreak: 7,
        stars,
        title: "Surah Order Mastered!",
        msg: "You know the full flow of Surah Al-Fatihah from Bismillah to wa lad-dallin."
      });
    });
  }

  // =====================================================================
  // MODE 5: Full Memory Recall Challenge (All 29 words in sequence!)
  // =====================================================================
  function initRecallMode() {
    const flatWords = [];
    DATA.ayat.forEach((ayah) => {
      ayah.words.forEach((w, idx) => {
        flatWords.push({
          ar: w.ar,
          tr: w.tr,
          en: w.en,
          ayahNumber: ayah.number,
          isEnd: idx === ayah.words.length - 1
        });
      });
    });

    state.session = {
      flatWords,
      pos: 0,
      attempts: 0,
      correct: 0,
      streak: 0,
      bestStreak: 0,
      choices: []
    };
    document.getElementById("arenaTitle").textContent = "Full Memory Challenge";
    document.getElementById("arenaSubtitle").textContent = "Recite the entire Surah word by word from memory — 29 words!";
    document.getElementById("arenaStreakPill").hidden = false;
    nextRecallChoices();
    renderRecall();
  }

  function nextRecallChoices() {
    const s = state.session;
    if (s.pos >= s.flatWords.length) { s.choices = []; return; }
    const expected = s.flatWords[s.pos];
    const distractors = getDistractors([expected.ar], 3);
    s.choices = shuffle([expected, ...distractors]);
  }

  function renderRecall(feedback = null) {
    const s = state.session;
    const total = s.flatWords.length;
    const done = s.pos >= total;
    document.getElementById("arenaProgressPill").textContent = `${Math.min(s.pos + 1, total)} / ${total}`;
    document.getElementById("arenaStreak").textContent = s.streak;

    let streamHTML = "";
    for (let i = 0; i < s.pos; i++) {
      const fw = s.flatWords[i];
      streamHTML += `${fw.ar} `;
      if (fw.isEnd) streamHTML += `<span class="recall-ayah-marker">${fw.ayahNumber}</span> `;
    }
    if (!done) streamHTML += `<span class="recall-next-slot" aria-label="Next word"></span>`;

    const currentAyahNum = done ? 7 : s.flatWords[s.pos].ayahNumber;
    const card = document.getElementById("arenaCard");
    card.innerHTML = `
      <div class="game-prompt-box">
        <span class="ayah-tag">${done ? "Surah Complete!" : `Now recalling: Ayah ${currentAyahNum} of 7`}</span>
        ${!done ? `<p class="muted" style="font-size:0.86rem;margin:4px 0 0">Pick the next word to continue Surah Al-Fatihah</p>` : ""}
      </div>

      ${feedback ? `<div class="game-feedback ${feedback.type}">${feedback.text}</div>` : ""}

      <div class="recall-stream" lang="ar">${streamHTML}</div>

      ${
        !done
          ? `<div class="choices-grid">
              ${s.choices
                .map((w, idx) => `<button type="button" class="choice-btn" data-recall-choice="${idx}">${w.ar}</button>`)
                .join("")}
            </div>`
          : `<div style="text-align:center">
              <button type="button" class="btn btn-primary" id="recallFinishBtn">See My Mastery Score →</button>
            </div>`
      }
    `;

    document.getElementById("recallFinishBtn")?.addEventListener("click", () => {
      const acc = s.attempts ? Math.round((s.correct / s.attempts) * 100) : 100;
      const stars = acc >= 92 ? 3 : acc >= 75 ? 2 : 1;
      DATA.ayat.forEach((a) => awardAyahStar(a.number, stars));
      showResults({
        mode: "recall",
        accuracy: acc,
        xpEarned: 100 + acc,
        bestStreak: s.bestStreak,
        stars,
        title: "Surah Al-Fatihah Recited!",
        msg: stars === 3
          ? "SubhanAllah! You earned 3 mastery stars across all 7 ayat!"
          : "Great memorization! Replay to push your accuracy past 92% for 3 gold stars."
      });
    });

    card.querySelectorAll("[data-recall-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const picked = s.choices[Number(btn.dataset.recallChoice)];
        const expected = s.flatWords[s.pos];
        s.attempts++;

        if (picked.ar === expected.ar) {
          s.correct++;
          s.streak++;
          if (s.streak > s.bestStreak) s.bestStreak = s.streak;
          s.pos++;
          chimeCorrect();
          const justFinishedAyah = expected.isEnd;
          if (justFinishedAyah) awardAyahStar(expected.ayahNumber, 2);

          if (s.pos >= total) {
            playFullSurah();
            renderRecall({ type: "ok", text: "Alhamdulillah! You recalled all 29 words of Surah Al-Fatihah!" });
          } else {
            nextRecallChoices();
            renderRecall(
              justFinishedAyah
                ? { type: "ok", text: `Ayah ${expected.ayahNumber} complete! Continue to Ayah ${expected.ayahNumber + 1}.` }
                : null
            );
          }
        } else {
          s.streak = 0;
          chimeWrong();
          document.getElementById("arenaStreak").textContent = 0;
          btn.classList.add("wrong");
          setTimeout(() => btn.classList.remove("wrong"), 320);
        }
      });
    });
  }

  // ---------- Global Events ----------
  function bindEvents() {
    document.getElementById("goHomeBtn").addEventListener("click", () => {
      stopRecitation();
      renderDashboard();
      showView("homeView");
    });

    document.getElementById("backToHomeBtn").addEventListener("click", () => {
      stopRecitation();
      renderDashboard();
      showView("homeView");
    });

    document.getElementById("resultHomeBtn").addEventListener("click", () => {
      stopRecitation();
      renderDashboard();
      showView("homeView");
    });

    document.getElementById("resultRetryBtn").addEventListener("click", () => {
      startMode(state.lastResultMode || "puzzle");
    });

    document.getElementById("resultNextBtn").addEventListener("click", (e) => {
      const next = e.currentTarget.dataset.nextMode;
      if (next) startMode(next);
    });

    document.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => startMode(btn.dataset.mode));
    });

    // Header reading-aid toggles
    document.getElementById("toggleTranslit").addEventListener("click", () => {
      state.prefs.showTranslit = !state.prefs.showTranslit;
      savePrefs();
      applyPrefs();
    });

    document.getElementById("toggleTranslation").addEventListener("click", () => {
      state.prefs.showTranslation = !state.prefs.showTranslation;
      savePrefs();
      applyPrefs();
    });

    document.getElementById("toggleSound").addEventListener("click", () => {
      state.prefs.sound = !state.prefs.sound;
      savePrefs();
      applyPrefs();
      showToast(state.prefs.sound ? "Sound chimes on" : "Sound chimes muted");
    });

    document.getElementById("fontIncBtn").addEventListener("click", () => {
      state.prefs.arabicScale = Math.min(1.4, +(state.prefs.arabicScale + 0.1).toFixed(2));
      savePrefs();
      applyPrefs();
    });

    document.getElementById("fontDecBtn").addEventListener("click", () => {
      state.prefs.arabicScale = Math.max(0.8, +(state.prefs.arabicScale - 0.1).toFixed(2));
      savePrefs();
      applyPrefs();
    });

    document.getElementById("resetProgressBtn").addEventListener("click", () => {
      if (confirm("Reset all earned stars, streaks, and XP?")) {
        state.progress = defaultProgress();
        saveProgress();
        renderDashboard();
        showToast("Progress reset");
      }
    });
  }

  // ---------- Boot ----------
  applyPrefs();
  renderDashboard();
  bindEvents();
})();

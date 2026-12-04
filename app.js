const MAX_GUESSES = 6;
// How much of the source image blends through per wrong guess (0 to 5)
const REVEAL_ALPHAS = [0, 0.14, 0.28, 0.42, 0.56, 1.0];

let celebrities = [];
let todayPuzzle = null;
let todayKey = "";
let activeDropdownIndex = -1;

let obamaImgObj = null;
let sourceImgObj = null;

let gameState = {
    date: "",
    guesses: [],
    status: "playing" // "playing" | "won" | "lost"
};

let stats = {
    played: 0,
    wins: 0,
    currentStreak: 0,
    maxStreak: 0,
    distribution: [0, 0, 0, 0, 0, 0],
    lastCompletedDate: ""
};

// DOM Elements
const puzzleCanvas = document.getElementById("puzzle-canvas");
const ctx = puzzleCanvas.getContext("2d");
const revealGif = document.getElementById("reveal-gif");
const imageFallback = document.getElementById("image-fallback");
const fallbackPath = document.getElementById("fallback-path");
const puzzleNumberEl = document.getElementById("puzzle-number");
const stepIndicatorEl = document.getElementById("step-indicator");
const guessForm = document.getElementById("guess-form");
const guessInput = document.getElementById("guess-input");
const submitBtn = document.getElementById("submit-btn");
const autocompleteList = document.getElementById("autocomplete-list");
const guessListEl = document.getElementById("guess-list");
const resultBanner = document.getElementById("result-banner");
const sourceImage = document.getElementById("source-image");
async function init() {
    loadStats();
    setupEventListeners();
    todayKey = new Date().toLocaleDateString("en-CA");

    if (window.location.protocol === "file:") {
        showError("Run via a local server (e.g. VS Code Live Server or 'python -m http.server') — browsers block JSON fetch on file://");
        return;
    }

    try {
        const [celebRes, schedRes] = await Promise.all([
            fetch("data/celebrities.json"),
            fetch("data/schedule.json")
        ]);

        if (!celebRes.ok || !schedRes.ok) {
            throw new Error(`HTTP error loading JSON (${celebRes.status} / ${schedRes.status})`);
        }

        celebrities = await celebRes.json();
        const schedule = await schedRes.json();

        const availableDates = Object.keys(schedule).sort();
        if (!availableDates.length) {
            throw new Error("data/schedule.json is empty.");
        }

        const activeDate = schedule[todayKey] ? todayKey : availableDates[availableDates.length - 1];
        todayPuzzle = schedule[activeDate];
        todayKey = activeDate;

        loadGameState();
        await preloadPuzzleImages(todayPuzzle.id);
        renderGame();
    } catch (err) {
        console.error("Obamdle init error:", err);
        showError(err.message);
    }
}

function showError(msg) {
    puzzleCanvas.classList.add("hidden");
    revealGif.classList.add("hidden");
    imageFallback.classList.remove("hidden");
    fallbackPath.textContent = msg;
}

function loadImageAnyExt(basePath) {
    const exts = ["webp", "png", "jpg", "jpeg"];
    return new Promise((resolve, reject) => {
        let idx = 0;
        const tryNext = () => {
            if (idx >= exts.length) {
                reject(`${basePath}.[webp/png/jpg]`);
                return;
            }
            const img = new Image();
            const url = `${basePath}.${exts[idx++]}`;
            img.onload = () => resolve({ img, url });
            img.onerror = tryNext;
            img.src = url;
        };
        tryNext();
    });
}

async function preloadPuzzleImages(puzzleId) {
    try {
        const [obamaRes, srcRes] = await Promise.all([
            loadImageAnyExt(`puzzles/${puzzleId}/obamified`),
            loadImageAnyExt(`puzzles/${puzzleId}/source`)
        ]);
        obamaImgObj = obamaRes.img;
        sourceImgObj = srcRes.img;
        puzzleCanvas.width = obamaImgObj.width || 600;
        puzzleCanvas.height = obamaImgObj.height || 600;
    } catch (failedPath) {
        showError(`Missing image: ${failedPath}`);
    }
}

function drawCanvasStage(wrongGuesses) {
    if (!obamaImgObj || !sourceImgObj) return;

    const w = puzzleCanvas.width;
    const h = puzzleCanvas.height;
    const alpha = REVEAL_ALPHAS[Math.min(wrongGuesses, REVEAL_ALPHAS.length - 1)];

    ctx.clearRect(0, 0, w, h);

    // 1. Draw 100% Obamified base
    ctx.globalAlpha = 1;
    ctx.drawImage(obamaImgObj, 0, 0, w, h);

    // 2. Progressively blend in source image on wrong guesses
    if (alpha > 0) {
        ctx.save();
        const pixelScale = Math.max(0.08, alpha * 0.45);
        const tempW = Math.max(1, Math.floor(w * pixelScale));
        const tempH = Math.max(1, Math.floor(h * pixelScale));

        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = alpha;
        ctx.drawImage(sourceImgObj, 0, 0, tempW, tempH);
        ctx.drawImage(puzzleCanvas, 0, 0, tempW, tempH, 0, 0, w, h);
        ctx.restore();
    }
}

function loadStats() {
    const saved = localStorage.getItem("obamdle_stats");
    if (saved) stats = { ...stats, ...JSON.parse(saved) };
}

function saveStats() {
    localStorage.setItem("obamdle_stats", JSON.stringify(stats));
}

function loadGameState() {
    const saved = localStorage.getItem("obamdle_state");
    if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.date === todayKey) {
            gameState = parsed;
            return;
        }
    }
    gameState = { date: todayKey, guesses: [], status: "playing" };
    saveGameState();
}

function saveGameState() {
    localStorage.setItem("obamdle_state", JSON.stringify(gameState));
}

function decodeAnswer(encoded) {
    return atob(encoded);
}

function renderGame() {
    if (!todayPuzzle) return;

    puzzleNumberEl.textContent = `Puzzle #${parseInt(todayPuzzle.id, 10)}`;
    const isPlaying = gameState.status === "playing";

    if (isPlaying) {
        sourceImage.classList.add("hidden");
        const wrongCount = gameState.guesses.length;
        stepIndicatorEl.textContent = `Guesses: ${wrongCount}/${MAX_GUESSES}`;

        if (obamaImgObj && sourceImgObj) {
            imageFallback.classList.add("hidden");
            revealGif.classList.add("hidden");
            puzzleCanvas.classList.remove("hidden");
            drawCanvasStage(wrongCount);
        }
    }  else {
    stepIndicatorEl.textContent = "Conversion Complete";

    imageFallback.classList.add("hidden");
    puzzleCanvas.classList.add("hidden");

    if (gameState.status === "won") {
        sourceImage.src = `puzzles/${todayPuzzle.id}/source.${sourceImgObj.src.split('.').pop()}`;
        sourceImage.classList.remove("hidden");
    } else {
        sourceImage.classList.add("hidden");
    }

    revealGif.classList.remove("hidden");
    revealGif.src = `puzzles/${todayPuzzle.id}/reveal.gif`;

    revealGif.onerror = () => {
        if (sourceImgObj) {
            revealGif.src = sourceImgObj.src;
        } else {
            showError(`Missing reveal GIF: puzzles/${todayPuzzle.id}/reveal.gif`);
        }
    };
}

    // Render 6 guess slots
    guessListEl.innerHTML = "";
    const answer = decodeAnswer(todayPuzzle.answer);

    for (let i = 0; i < MAX_GUESSES; i++) {
        const slot = document.createElement("div");
        slot.className = "guess-slot";
        const guess = gameState.guesses[i];

        if (guess) {
            const isCorrect = guess.toLowerCase() === answer.toLowerCase();
            slot.classList.add(isCorrect ? "correct" : "wrong");
            slot.innerHTML = `<span>${guess}</span><span>${isCorrect ? "✅" : "❌"}</span>`;
        }
        guessListEl.appendChild(slot);
    }

    guessInput.disabled = !isPlaying;
    submitBtn.disabled = !isPlaying;

    if (!isPlaying) {
        showResultBanner(answer);
    }
}

function handleGuessSubmit(e) {
    e.preventDefault();
    if (gameState.status !== "playing") return;

    const rawInput = guessInput.value.trim();
    const matchedCeleb = celebrities.find(
        (c) => c.toLowerCase() === rawInput.toLowerCase()
    );

    if (!matchedCeleb) {
        alert("Please select a valid celebrity from the dropdown list.");
        return;
    }

    if (gameState.guesses.includes(matchedCeleb)) {
        alert("You already guessed that person!");
        return;
    }

    gameState.guesses.push(matchedCeleb);
    guessInput.value = "";
    closeAutocomplete();

    const answer = decodeAnswer(todayPuzzle.answer);
    if (matchedCeleb.toLowerCase() === answer.toLowerCase()) {
        gameState.status = "won";
        recordCompletion(true, gameState.guesses.length);
    } else if (gameState.guesses.length >= MAX_GUESSES) {
        gameState.status = "lost";
        recordCompletion(false, MAX_GUESSES);
    }

    saveGameState();
    renderGame();
}

function recordCompletion(won, guessCount) {
    if (stats.lastCompletedDate === todayKey) return;

    stats.played += 1;
    stats.lastCompletedDate = todayKey;

    if (won) {
        stats.wins += 1;
        stats.currentStreak += 1;
        stats.maxStreak = Math.max(stats.maxStreak, stats.currentStreak);
        stats.distribution[guessCount - 1] += 1;
    } else {
        stats.currentStreak = 0;
    }
    saveStats();
}

function showResultBanner(answer) {
    resultBanner.classList.remove("hidden");
    document.getElementById("result-title").textContent =
        gameState.status === "won" ? "Splendid!" : "Better luck tomorrow!";
    document.getElementById("result-answer").textContent = `Answer: ${answer}`;
}

function generateShareText() {
    const num = parseInt(todayPuzzle.id, 10);
    const score = gameState.status === "won" ? `${gameState.guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
    const grid = Array.from({ length: MAX_GUESSES }, (_, i) => {
        if (i >= gameState.guesses.length) return "⬛";
        if (gameState.status === "won" && i === gameState.guesses.length - 1) return "🟩";
        return "🟥";
    }).join("");

    return `Obamdle #${num} ${score}\n${grid}\n${window.location.origin}`;
}

// Autocomplete Logic
function updateAutocomplete() {
    const query = guessInput.value.trim().toLowerCase();
    autocompleteList.innerHTML = "";
    activeDropdownIndex = -1;

    if (!query) {
        closeAutocomplete();
        return;
    }

    const matches = celebrities
        .filter((name) => name.toLowerCase().includes(query))
        .slice(0, 7);

    if (matches.length === 0) {
        closeAutocomplete();
        return;
    }

    matches.forEach((name) => {
        const li = document.createElement("li");
        li.textContent = name;
        li.addEventListener("click", () => {
            guessInput.value = name;
            closeAutocomplete();
            guessInput.focus();
        });
        autocompleteList.appendChild(li);
    });

    autocompleteList.classList.remove("hidden");
}

function closeAutocomplete() {
    autocompleteList.classList.add("hidden");
    activeDropdownIndex = -1;
}

function setupEventListeners() {
    guessForm.addEventListener("submit", handleGuessSubmit);
    guessInput.addEventListener("input", updateAutocomplete);

    guessInput.addEventListener("keydown", (e) => {
        const items = autocompleteList.querySelectorAll("li");
        if (!items.length) return;

        if (e.key === "ArrowDown") {
            e.preventDefault();
            activeDropdownIndex = (activeDropdownIndex + 1) % items.length;
            highlightItem(items);
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            activeDropdownIndex = (activeDropdownIndex - 1 + items.length) % items.length;
            highlightItem(items);
        } else if (e.key === "Enter" && activeDropdownIndex >= 0) {
            e.preventDefault();
            guessInput.value = items[activeDropdownIndex].textContent;
            closeAutocomplete();
        }
    });

    document.addEventListener("click", (e) => {
        if (!e.target.closest(".autocomplete-wrapper")) closeAutocomplete();
    });

    document.getElementById("share-btn").addEventListener("click", async () => {
        await navigator.clipboard.writeText(generateShareText());
        document.getElementById("copy-confirm").classList.remove("hidden");
    });

    document.getElementById("stats-btn").addEventListener("click", () => {
        renderStatsModal();
        document.getElementById("stats-modal").classList.remove("hidden");
    });

    document.getElementById("help-btn").addEventListener("click", () => {
        document.getElementById("help-modal").classList.remove("hidden");
    });

    document.querySelectorAll(".close-modal").forEach((btn) => {
        btn.addEventListener("click", () => {
            document.getElementById(btn.dataset.close).classList.add("hidden");
        });
    });
}

function highlightItem(items) {
    items.forEach((item, idx) => {
        item.classList.toggle("active", idx === activeDropdownIndex);
    });
}

function renderStatsModal() {
    document.getElementById("stat-played").textContent = stats.played;
    document.getElementById("stat-win-pct").textContent =
        stats.played > 0 ? Math.round((stats.wins / stats.played) * 100) : 0;
    document.getElementById("stat-streak").textContent = stats.currentStreak;
    document.getElementById("stat-max-streak").textContent = stats.maxStreak;

    const chart = document.getElementById("distribution-chart");
    chart.innerHTML = "";
    const maxVal = Math.max(...stats.distribution, 1);

    stats.distribution.forEach((count, i) => {
        const pct = Math.max(8, Math.round((count / maxVal) * 100));
        chart.innerHTML += `
      <div class="dist-row">
        <span>${i + 1}</span>
        <div class="dist-bar" style="width: ${pct}%">${count}</div>
      </div>
    `;
    });
}

init();
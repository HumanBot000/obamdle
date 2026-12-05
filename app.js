const CONFIG = {
    R2_PUBLIC_BASE_URL: "https://pub-f7065900ed094444acf9eeaee6958d58.r2.dev",
    FIRST_PUZZLE_ID: 1,
    CELEBRITIES_URL: "data/celebrities.json"
};

const MAX_GUESSES = 3;

const REVEAL_STAGES = [
    { alpha: 0 },
    { alpha: 0.5, res: 0.05 },
    { alpha: 0.85, res: 0.14 }
];

const STORAGE_KEY = "obamdle_states_v2";
const LATEST_HINT_KEY = "obamdle_latest_hint";

let celebrities = [];
let latestPuzzleId = null;
let currentPuzzle = null;
let currentPuzzleId = null;
let gameState = null;
let obamaImgObj = null;
let sourceImgObj = null;
let activeDropdownIndex = -1;
let toastTimeout = null;
let lastFocused = null;

const metadataCache = new Map();

const $ = (id) => document.getElementById(id);

const canvas = $("puzzle-canvas");
const ctx = canvas.getContext("2d");
const guessInput = $("guess-input");
const submitBtn = $("submit-btn");
const autocompleteList = $("autocomplete-list");

const revealCanvas = document.createElement("canvas");
const revealCtx = revealCanvas.getContext("2d");

/* ---------- helpers ---------- */

function normalizeName(value) {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[.'’]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

function plural(count, word) {
    return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function getPuzzleUrl(id, filename) {
    return `${CONFIG.R2_PUBLIC_BASE_URL.replace(/\/$/, "")}/puzzles/${id}/${filename}`;
}

function decodeAnswer(encoded) {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

function formatDate(value) {
    if (!value) return "";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    return new Intl.DateTimeFormat("en", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Europe/Berlin"
    }).format(date);
}

function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.add("visible");

    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("visible"), 2300);
}

function setInputsEnabled(enabled) {
    guessInput.disabled = !enabled;
    submitBtn.disabled = !enabled;
}

/* ---------- storage ---------- */

function getStoredStates() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    } catch {
        return {};
    }
}

function saveStoredStates(states) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(states));
    } catch {
        showToast("Couldn't save your progress in this browser.");
    }
}

function getPuzzleState(id) {
    return getStoredStates()[id] || {
        guesses: [],
        status: "playing",
        completedAt: null
    };
}

function savePuzzleState() {
    const states = getStoredStates();
    states[currentPuzzleId] = gameState;
    saveStoredStates(states);
}

function getPuzzleStatus(id) {
    const status = getPuzzleState(id).status;
    return status === "won" || status === "lost" ? status : "";
}

/* ---------- celebrities ---------- */

function buildCelebrityIndex(list) {
    const seen = new Set();
    const index = [];

    for (const person of list) {
        const name = typeof person === "string" ? person : person?.name;
        if (!name) continue;

        const norm = normalizeName(name);
        if (seen.has(norm)) continue;

        seen.add(norm);
        index.push({ name, norm });
    }

    return index;
}

async function tryFetchMetadata(id) {
    if (metadataCache.has(id)) return metadataCache.get(id);

    const response = await fetch(getPuzzleUrl(id, "metadata.json"), { cache: "no-cache" });

    if (response.status === 404 || response.status === 403) return null;

    if (!response.ok) {
        throw new Error(`Could not reach the puzzle server (${response.status}).`);
    }

    const metadata = await response.json();
    metadataCache.set(id, metadata);
    return metadata;
}
async function discoverLatestPuzzleId() {
    const first = CONFIG.FIRST_PUZZLE_ID;

    if (!(await tryFetchMetadata(first))) {
        throw new Error("There are no puzzles in the bucket yet.");
    }

    let low = first;

    try {
        const hint = Number(localStorage.getItem(LATEST_HINT_KEY));
        if (Number.isInteger(hint) && hint > low && await tryFetchMetadata(hint)) {
            low = hint;
        }
    } catch { /* ignore storage problems */ }

    let step = 1;

    while (await tryFetchMetadata(low + step)) {
        low += step;
        step *= 2;

        if (step > 1 << 20) throw new Error("Could not determine the latest puzzle.");
    }

    let high = low + step;

    while (high - low > 1) {
        const mid = low + Math.floor((high - low) / 2);

        if (await tryFetchMetadata(mid)) {
            low = mid;
        } else {
            high = mid;
        }
    }

    try {
        localStorage.setItem(LATEST_HINT_KEY, String(low));
    } catch { /* ignore */ }

    return low;
}

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(`Unable to load ${url}`));
        image.src = url;
    });
}

function showLoading() {
    $("image-loading").classList.remove("hidden");
    $("image-fallback").classList.add("hidden");
    canvas.classList.add("hidden");
    $("source-image").classList.add("hidden");
}

function showError(message) {
    $("image-loading").classList.add("hidden");
    canvas.classList.add("hidden");
    $("source-image").classList.add("hidden");
    $("image-fallback").classList.remove("hidden");
    $("fallback-path").textContent = message;
    $("status-line").textContent = "";
    setInputsEnabled(false);
}

async function loadPuzzle(id, updateUrl = true) {
    if (!Number.isInteger(id) ||
        id < CONFIG.FIRST_PUZZLE_ID ||
        id > latestPuzzleId) {
        showToast("That puzzle does not exist.");
        return;
    }

    showLoading();
    setInputsEnabled(false);
    closeAutocomplete();

    try {
        const metadata = await tryFetchMetadata(id);

        if (!metadata) throw new Error(`Puzzle ${id} could not be found.`);

        const [obamified, source] = await Promise.all([
            loadImage(getPuzzleUrl(id, "image.png")),
            loadImage(getPuzzleUrl(id, "source.png"))
        ]);

        currentPuzzleId = id;
        currentPuzzle = metadata;
        obamaImgObj = obamified;
        sourceImgObj = source;
        gameState = getPuzzleState(id);

        if (!Array.isArray(gameState.guesses)) gameState.guesses = [];

        if (!["playing", "won", "lost"].includes(gameState.status)) {
            gameState.status = "playing";
        }

        canvas.width = obamaImgObj.naturalWidth || 512;
        canvas.height = obamaImgObj.naturalHeight || 512;

        if (updateUrl) {
            const url = new URL(window.location.href);

            if (id === latestPuzzleId) {
                url.searchParams.delete("puzzle");
            } else {
                url.searchParams.set("puzzle", id);
            }

            window.history.pushState({ puzzleId: id }, "", url);
        }

        $("image-loading").classList.add("hidden");
        $("image-fallback").classList.add("hidden");

        renderGame();
        renderArchive();
    } catch (error) {
        console.error("Puzzle loading failed:", error);
        showError(error.message);
    }
}

/* ---------- rendering ---------- */

function drawCanvasStage(wrongGuesses) {
    if (!obamaImgObj || !sourceImgObj) return;

    const width = canvas.width;
    const height = canvas.height;
    const stage = REVEAL_STAGES[Math.min(wrongGuesses, REVEAL_STAGES.length - 1)];

    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(obamaImgObj, 0, 0, width, height);

    if (!stage.alpha) return;

    const smallW = Math.max(1, Math.round(width * stage.res));
    const smallH = Math.max(1, Math.round(height * stage.res));

    revealCanvas.width = smallW;
    revealCanvas.height = smallH;
    revealCtx.imageSmoothingEnabled = true;
    revealCtx.drawImage(sourceImgObj, 0, 0, smallW, smallH);

    ctx.save();
    ctx.globalAlpha = stage.alpha;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(revealCanvas, 0, 0, smallW, smallH, 0, 0, width, height);
    ctx.restore();
}

function renderGame() {
    if (!currentPuzzle || !gameState) return;

    const answer = decodeAnswer(currentPuzzle.answer);
    const isPlaying = gameState.status === "playing";
    const wrongGuesses = gameState.guesses.length;

    $("puzzle-number").textContent = `No. ${currentPuzzleId}`;
    $("puzzle-date").textContent = formatDate(currentPuzzle.generation_time);

    if (isPlaying) {
        const left = MAX_GUESSES - wrongGuesses;
        $("status-line").textContent = `${plural(left, "guess")} remaining`;

        $("source-image").classList.add("hidden");
        canvas.classList.remove("hidden");
        drawCanvasStage(wrongGuesses);

        $("result").classList.add("hidden");
    } else {
        $("status-line").textContent = "Puzzle complete";

        canvas.classList.add("hidden");

        const sourceImage = $("source-image");
        sourceImage.src = getPuzzleUrl(currentPuzzleId, "source.png");
        sourceImage.classList.remove("hidden");

        renderResult(answer);
    }

    renderGuessList(answer);
    setInputsEnabled(isPlaying);
}

function renderGuessList(answer) {
    const list = $("guess-list");
    list.replaceChildren();

    for (let i = 0; i < MAX_GUESSES; i++) {
        const guess = gameState.guesses[i];
        const row = document.createElement("li");
        row.className = "guess-row";

        const index = document.createElement("span");
        index.className = "guess-index";
        index.textContent = i + 1;

        const name = document.createElement("span");
        name.className = "guess-name";

        const tag = document.createElement("span");
        tag.className = "guess-tag";

        if (!guess) {
            row.classList.add("empty");
            name.textContent = "—";
        } else {
            const correct = normalizeName(guess) === normalizeName(answer);
            row.classList.add(correct ? "correct" : "wrong");
            name.textContent = guess;
            tag.textContent = correct ? "Correct" : "Not them";
        }

        row.append(index, name, tag);
        list.appendChild(row);
    }
}

function renderResult(answer) {
    const won = gameState.status === "won";

    $("result").classList.remove("hidden");
    $("result-kicker").textContent = won
        ? `Solved in ${plural(gameState.guesses.length, "guess")}. It was`
        : "Out of guesses. It was";
    $("result-answer").textContent = answer;

    const link = $("wikidata-link");

    if (currentPuzzle.wikidata) {
        link.href = currentPuzzle.wikidata;
        link.classList.remove("hidden");
    } else {
        link.classList.add("hidden");
    }
}

/* ---------- guessing ---------- */

function handleGuessSubmit(event) {
    event.preventDefault();

    if (!gameState || gameState.status !== "playing") return;

    const normalized = normalizeName(guessInput.value);
    const matched = celebrities.find(person => person.norm === normalized);

    if (!matched) {
        showToast("Please pick a name from the suggestions.");
        return;
    }

    if (gameState.guesses.some(guess => normalizeName(guess) === matched.norm)) {
        showToast("You already guessed that person.");
        return;
    }

    gameState.guesses.push(matched.name);

    const answer = normalizeName(decodeAnswer(currentPuzzle.answer));

    if (matched.norm === answer) {
        gameState.status = "won";
        gameState.completedAt = new Date().toISOString();
    } else if (gameState.guesses.length >= MAX_GUESSES) {
        gameState.status = "lost";
        gameState.completedAt = new Date().toISOString();
    }

    savePuzzleState();

    guessInput.value = "";
    closeAutocomplete();

    renderGame();
    renderArchive();
}

/* ---------- autocomplete ---------- */

function updateAutocomplete() {
    const query = normalizeName(guessInput.value);

    autocompleteList.replaceChildren();
    activeDropdownIndex = -1;

    if (!query || gameState?.status !== "playing") {
        closeAutocomplete();
        return;
    }

    const guessed = new Set(gameState.guesses.map(normalizeName));

    const matches = celebrities
        .filter(person => person.norm.includes(query) && !guessed.has(person.norm))
        .map(person => ({
            person,
            rank: person.norm.startsWith(query) ? 0 :
                person.norm.includes(` ${query}`) ? 1 : 2
        }))
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 8);

    if (!matches.length) {
        closeAutocomplete();
        return;
    }

    matches.forEach(({ person }) => {
        const item = document.createElement("li");
        item.textContent = person.name;
        item.setAttribute("role", "option");
        item.addEventListener("mousedown", (event) => {
            event.preventDefault();
            guessInput.value = person.name;
            closeAutocomplete();
            guessInput.focus();
        });

        autocompleteList.appendChild(item);
    });

    autocompleteList.classList.remove("hidden");
    guessInput.setAttribute("aria-expanded", "true");
}

function closeAutocomplete() {
    autocompleteList.classList.add("hidden");
    guessInput.setAttribute("aria-expanded", "false");
    activeDropdownIndex = -1;
}

function highlightAutocomplete(items) {
    items.forEach((item, index) => {
        item.classList.toggle("active", index === activeDropdownIndex);
    });

    items[activeDropdownIndex]?.scrollIntoView({ block: "nearest" });
}

/* ---------- statistics ---------- */

function getStatistics() {
    const states = getStoredStates();
    const completed = new Map();

    for (const [id, state] of Object.entries(states)) {
        if (state.status === "won" || state.status === "lost") {
            completed.set(Number(id), state);
        }
    }

    const ids = [...completed.keys()].sort((a, b) => a - b);

    const stats = {
        played: ids.length,
        wins: 0,
        distribution: new Array(MAX_GUESSES).fill(0),
        winGuessTotal: 0,
        currentStreak: 0,
        maxStreak: 0
    };

    let run = 0;
    let previous = null;

    for (const id of ids) {
        const state = completed.get(id);
        const won = state.status === "won";

        if (won) {
            stats.wins++;

            const count = state.guesses.length;
            stats.winGuessTotal += count;

            if (count >= 1 && count <= MAX_GUESSES) stats.distribution[count - 1]++;
        }

        if (won) {
            run = previous !== null && id === previous + 1 && run > 0 ? run + 1 : 1;
            stats.maxStreak = Math.max(stats.maxStreak, run);
        } else {
            run = 0;
        }

        previous = id;
    }

    if (latestPuzzleId !== null) {
        let id = completed.has(latestPuzzleId) ? latestPuzzleId : latestPuzzleId - 1;

        while (completed.get(id)?.status === "won") {
            stats.currentStreak++;
            id--;
        }
    }

    return stats;
}

function renderStatsModal() {
    const stats = getStatistics();

    $("stat-played").textContent = stats.played;
    $("stat-win-pct").textContent = stats.played
        ? `${Math.round(stats.wins / stats.played * 100)}%`
        : "0%";
    $("stat-streak").textContent = stats.currentStreak;
    $("stat-max-streak").textContent = stats.maxStreak;

    $("stat-average").textContent = stats.wins
        ? `Average: ${(stats.winGuessTotal / stats.wins).toFixed(1)} guesses per win.`
        : "";

    const chart = $("distribution-chart");
    chart.replaceChildren();

    const maxValue = Math.max(...stats.distribution, 1);

    stats.distribution.forEach((count, index) => {
        const row = document.createElement("div");
        row.className = "dist-row";

        const label = document.createElement("span");
        label.textContent = index + 1;

        const bar = document.createElement("div");
        bar.className = "dist-bar" + (count ? "" : " zero");
        bar.style.width = `${Math.max(7, count / maxValue * 100)}%`;
        bar.textContent = count;

        row.append(label, bar);
        chart.appendChild(row);
    });
}

/* ---------- sharing ---------- */

function generateShareText() {
    const answer = normalizeName(decodeAnswer(currentPuzzle.answer));
    const won = gameState.status === "won";

    const squares = gameState.guesses.map(guess =>
        normalizeName(guess) === answer ? "🟩" : "🟥"
    );

    while (squares.length < MAX_GUESSES) squares.push("⬛");

    const score = won ? `${gameState.guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
    const shareUrl = new URL(window.location.origin + window.location.pathname);

    if (currentPuzzleId !== latestPuzzleId) {
        shareUrl.searchParams.set("puzzle", currentPuzzleId);
    }

    return `Obamdle No. ${currentPuzzleId} ${score}\n${squares.join("")}\n${shareUrl}`;
}

async function shareResult() {
    const text = generateShareText();

    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        textarea.remove();
    }

    showToast("Result copied to clipboard.");
}

/* ---------- archive ---------- */

function renderArchive() {
    if (latestPuzzleId === null) return;

    const grid = $("archive-grid");
    grid.replaceChildren();

    let completedCount = 0;

    for (let id = latestPuzzleId; id >= CONFIG.FIRST_PUZZLE_ID; id--) {
        const status = getPuzzleStatus(id);
        if (status) completedCount++;

        const tile = document.createElement("button");
        tile.type = "button";
        tile.className = "tile";
        if (status) tile.classList.add(status);
        if (id === currentPuzzleId) tile.classList.add("current");

        tile.textContent = id;
        tile.setAttribute(
            "aria-label",
            `Puzzle ${id}${status === "won" ? ", solved" : status === "lost" ? ", missed" : ""}`
        );

        tile.addEventListener("click", () => {
            closeModal("archive-modal");
            loadPuzzle(id);
        });

        grid.appendChild(tile);
    }

    $("archive-summary").textContent =
        `${completedCount} of ${latestPuzzleId} puzzles completed.`;
}

/* ---------- modals ---------- */

function openModal(id) {
    lastFocused = document.activeElement;
    $(id).classList.remove("hidden");
    $(id).querySelector(".close-modal")?.focus();
}

function closeModal(id) {
    $(id).classList.add("hidden");
    lastFocused?.focus?.();
}

/* ---------- setup ---------- */

function setupEventListeners() {
    $("guess-form").addEventListener("submit", handleGuessSubmit);
    guessInput.addEventListener("input", updateAutocomplete);

    guessInput.addEventListener("keydown", event => {
        const items = [...autocompleteList.querySelectorAll("li")];

        if (event.key === "Escape") {
            closeAutocomplete();
            return;
        }

        if (!items.length) return;

        if (event.key === "ArrowDown") {
            event.preventDefault();
            activeDropdownIndex = (activeDropdownIndex + 1) % items.length;
            highlightAutocomplete(items);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            activeDropdownIndex = (activeDropdownIndex - 1 + items.length) % items.length;
            highlightAutocomplete(items);
        } else if (event.key === "Enter" && activeDropdownIndex >= 0) {
            event.preventDefault();
            guessInput.value = items[activeDropdownIndex].textContent;
            closeAutocomplete();
        }
    });

    document.addEventListener("click", event => {
        if (!event.target.closest(".autocomplete-wrapper")) closeAutocomplete();
    });

    $("share-btn").addEventListener("click", shareResult);

    $("stats-btn").addEventListener("click", () => {
        renderStatsModal();
        openModal("stats-modal");
    });

    $("help-btn").addEventListener("click", () => openModal("help-modal"));

    $("archive-btn").addEventListener("click", () => {
        renderArchive();
        openModal("archive-modal");
    });

    $("more-btn").addEventListener("click", () => {
        renderArchive();
        openModal("archive-modal");
    });

    $("latest-btn").addEventListener("click", () => {
        closeModal("archive-modal");
        loadPuzzle(latestPuzzleId);
    });

    $("retry-btn").addEventListener("click", () => {
        if (latestPuzzleId === null) {
            start();
        } else {
            loadPuzzle(currentPuzzleId ?? latestPuzzleId, false);
        }
    });

    document.querySelectorAll("[data-close]").forEach(element => {
        element.addEventListener("click", () => closeModal(element.dataset.close));
    });

    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;

        document.querySelectorAll(".modal:not(.hidden)").forEach(modal => {
            closeModal(modal.id);
        });
    });

    window.addEventListener("popstate", () => {
        if (latestPuzzleId === null) return;

        const id = Number(new URLSearchParams(window.location.search).get("puzzle"));
        loadPuzzle(Number.isInteger(id) && id > 0 ? id : latestPuzzleId, false);
    });
}

async function start() {
    showLoading();

    try {
        if (!celebrities.length) {
            const response = await fetch(CONFIG.CELEBRITIES_URL);

            if (!response.ok) throw new Error("Could not load the celebrity list.");

            const list = await response.json();

            celebrities = Array.isArray(list) ? buildCelebrityIndex(list) : [];

            if (!celebrities.length) {
                throw new Error("The celebrity list is empty or invalid.");
            }
        }

        latestPuzzleId = await discoverLatestPuzzleId();

        const requestedId = Number(new URLSearchParams(window.location.search).get("puzzle"));

        const initialId =
            Number.isInteger(requestedId) &&
            requestedId >= CONFIG.FIRST_PUZZLE_ID &&
            requestedId <= latestPuzzleId
                ? requestedId
                : latestPuzzleId;

        renderArchive();
        await loadPuzzle(initialId, false);
    } catch (error) {
        console.error("Obamdle initialization failed:", error);
        showError(error.message);
    }
}

function init() {
    $("help-intro").textContent =
        `Identify the famous person hidden in an Obamified portrait. You have ${MAX_GUESSES} guesses.`;

    setupEventListeners();

    if (window.location.protocol === "file:") {
        showError("Please run the site through a local HTTP server.");
        return;
    }

    if (!CONFIG.R2_PUBLIC_BASE_URL.startsWith("https://")) {
        showError("Configure your public R2 URL in app.js first.");
        return;
    }

    start();
}

init();
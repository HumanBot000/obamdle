
const CONFIG = {
    R2_PUBLIC_BASE_URL: "https://pub-f7065900ed094444acf9eeaee6958d58.r2.dev",
    LATEST_PUZZLE_ID: 1,
    FIRST_PUZZLE_ID: 1,
    CELEBRITIES_URL: "data/celebrities.json",
    ARCHIVE_PAGE_SIZE: 20
};

const MAX_GUESSES = 3;
const REVEAL_ALPHAS = [0, 0.14, 0.28, 0.42, 0.56, 1.0];

const STORAGE_KEY = "obamdle_states_v2";

let celebrities = [];
let currentPuzzle = null;
let currentPuzzleId = CONFIG.LATEST_PUZZLE_ID;
let gameState = null;
let obamaImgObj = null;
let sourceImgObj = null;
let activeDropdownIndex = -1;
let archiveOffset = 0;
let archiveLoading = false;
let toastTimeout = null;

const $ = (id) => document.getElementById(id);

const canvas = $("puzzle-canvas");
const ctx = canvas.getContext("2d");
const guessInput = $("guess-input");
const submitBtn = $("submit-btn");
const autocompleteList = $("autocomplete-list");

const revealCanvas = document.createElement("canvas");
const revealCtx = revealCanvas.getContext("2d");

function normalizeName(value) {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[.'’]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

function getCelebrityName(person) {
    return typeof person === "string" ? person : person.name;
}

function getCelebrityNames() {
    return celebrities
        .map(getCelebrityName)
        .filter(Boolean);
}

function getPuzzleUrl(id, filename) {
    return `${CONFIG.R2_PUBLIC_BASE_URL.replace(/\/$/, "")}/puzzles/${id}/${filename}`;
}

function getPuzzleMetadataUrl(id) {
    return getPuzzleUrl(id, "metadata.json");
}

function getStoredStates() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    } catch {
        return {};
    }
}

function saveStoredStates(states) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(states));
}

function getPuzzleState(id) {
    const states = getStoredStates();

    return states[id] || {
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

function decodeAnswer(encoded) {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

function formatDate(value) {
    if (!value) return "Unknown date";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "Unknown date";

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
    toastTimeout = setTimeout(() => {
        toast.classList.remove("visible");
    }, 2300);
}

function showError(message) {
    $("image-loading").classList.add("hidden");
    canvas.classList.add("hidden");
    $("source-image").classList.add("hidden");
    $("image-fallback").classList.remove("hidden");
    $("fallback-path").textContent = message;

    guessInput.disabled = true;
    submitBtn.disabled = true;
}

function showLoading() {
    $("image-loading").classList.remove("hidden");
    $("image-fallback").classList.add("hidden");
    canvas.classList.add("hidden");
    $("source-image").classList.add("hidden");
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

async function fetchPuzzleMetadata(id) {
    const response = await fetch(getPuzzleMetadataUrl(id));

    if (!response.ok) {
        throw new Error(`Puzzle ${id} does not exist (${response.status}).`);
    }

    return response.json();
}

async function loadPuzzle(id, updateUrl = true) {
    if (!Number.isInteger(id) ||
        id < CONFIG.FIRST_PUZZLE_ID ||
        id > CONFIG.LATEST_PUZZLE_ID) {
        showToast("That puzzle does not exist.");
        return;
    }

    showLoading();
    guessInput.disabled = true;
    submitBtn.disabled = true;
    closeAutocomplete();

    try {
        const metadata = await fetchPuzzleMetadata(id);

        const [obamified, source] = await Promise.all([
            loadImage(getPuzzleUrl(id, "image.png")),
            loadImage(getPuzzleUrl(id, "source.png"))
        ]);

        currentPuzzleId = id;
        currentPuzzle = metadata;
        obamaImgObj = obamified;
        sourceImgObj = source;
        gameState = getPuzzleState(id);

        if (!Array.isArray(gameState.guesses)) {
            gameState.guesses = [];
        }

        if (!["playing", "won", "lost"].includes(gameState.status)) {
            gameState.status = "playing";
        }

        canvas.width = obamaImgObj.naturalWidth || 512;
        canvas.height = obamaImgObj.naturalHeight || 512;

        revealCanvas.width = canvas.width;
        revealCanvas.height = canvas.height;

        if (updateUrl) {
            const url = new URL(window.location.href);

            if (id === CONFIG.LATEST_PUZZLE_ID) {
                url.searchParams.delete("puzzle");
            } else {
                url.searchParams.set("puzzle", id);
            }

            window.history.pushState({ puzzleId: id }, "", url);
        }

        renderGame();
        updateArchiveActiveState();

        $("image-loading").classList.add("hidden");
        $("image-fallback").classList.add("hidden");

        guessInput.disabled = gameState.status !== "playing";
        submitBtn.disabled = gameState.status !== "playing";

    } catch (error) {
        console.error("Puzzle loading failed:", error);
        showError(error.message);
    }
}

function drawCanvasStage(wrongGuesses) {
    if (!obamaImgObj || !sourceImgObj) return;

    const width = canvas.width;
    const height = canvas.height;

    const alpha = REVEAL_ALPHAS[
        Math.min(wrongGuesses, REVEAL_ALPHAS.length - 1)
    ];

    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(obamaImgObj, 0, 0, width, height);

    if (alpha <= 0) return;

    const pixelScale = Math.max(0.08, alpha * 0.45);
    const tempWidth = Math.max(1, Math.floor(width * pixelScale));
    const tempHeight = Math.max(1, Math.floor(height * pixelScale));

    revealCtx.clearRect(0, 0, width, height);
    revealCtx.imageSmoothingEnabled = false;
    revealCtx.drawImage(sourceImgObj, 0, 0, tempWidth, tempHeight);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(revealCanvas, 0, 0, width, height);
    ctx.restore();
}

function updateRevealProgress() {
    const wrongGuesses = gameState.guesses.length;
    const alpha = REVEAL_ALPHAS[
        Math.min(wrongGuesses, REVEAL_ALPHAS.length - 1)
    ];

    const percentage = Math.round((1 - alpha) * 100);

    $("progress-fill").style.width = `${100 - percentage}%`;
    $("reveal-percentage").textContent = `${percentage}%`;
}

function renderGame() {
    if (!currentPuzzle || !gameState) return;

    const answer = decodeAnswer(currentPuzzle.answer);
    const isPlaying = gameState.status === "playing";
    const wrongGuesses = gameState.guesses.length;

    $("puzzle-number").textContent = `#${currentPuzzleId}`;
    $("puzzle-date").textContent = formatDate(currentPuzzle.generation_time);
    $("step-indicator").textContent = isPlaying
        ? `${MAX_GUESSES - wrongGuesses} guesses left`
        : "Puzzle completed";

    $("guess-counter").textContent =
        `${wrongGuesses} / ${MAX_GUESSES}`;

    if (isPlaying) {
        $("source-image").classList.add("hidden");
        $("reveal-gif")?.classList.add("hidden");
        canvas.classList.remove("hidden");

        drawCanvasStage(wrongGuesses);
        updateRevealProgress();
    } else {
        canvas.classList.add("hidden");

        const sourceImage = $("source-image");
        sourceImage.src = getPuzzleUrl(currentPuzzleId, "source.png");
        sourceImage.classList.remove("hidden");

        $("progress-fill").style.width = "100%";
        $("reveal-percentage").textContent = "0%";

        renderResult(answer);
    }

    renderGuessList(answer);

    guessInput.disabled = !isPlaying;
    submitBtn.disabled = !isPlaying;

    if (isPlaying) {
        $("result-banner").classList.add("hidden");
    }
}

function renderGuessList(answer) {
    const list = $("guess-list");
    list.replaceChildren();

    for (let i = 0; i < MAX_GUESSES; i++) {
        const guess = gameState.guesses[i];
        const slot = document.createElement("div");

        slot.className = "guess-slot";

        if (!guess) {
            slot.classList.add("empty");
            slot.innerHTML = `<span>Attempt ${i + 1}</span><span>—</span>`;
        } else {
            const correct = normalizeName(guess) === normalizeName(answer);

            slot.classList.add(correct ? "correct" : "wrong");

            const name = document.createElement("span");
            name.textContent = guess;

            const symbol = document.createElement("span");
            symbol.className = "guess-symbol";
            symbol.textContent = correct ? "✓" : "✕";

            slot.append(name, symbol);
        }

        list.appendChild(slot);
    }
}

function renderResult(answer) {
    const won = gameState.status === "won";

    $("result-banner").classList.remove("hidden");
    $("result-icon").textContent = won ? "✓" : "!";
    $("result-title").textContent = won
        ? "You got it!"
        : "Better luck next time.";

    $("result-answer").textContent = `The answer was ${answer}.`;

    const link = $("wikidata-link");

    if (currentPuzzle.wikidata) {
        link.href = currentPuzzle.wikidata;
        link.classList.remove("hidden");
    } else {
        link.classList.add("hidden");
    }
}

function handleGuessSubmit(event) {
    event.preventDefault();

    if (!gameState || gameState.status !== "playing") return;

    const input = guessInput.value.trim();
    const normalized = normalizeName(input);

    const matched = getCelebrityNames().find(
        name => normalizeName(name) === normalized
    );

    if (!matched) {
        showToast("Please select a person from the suggestions.");
        return;
    }

    if (gameState.guesses.some(
        guess => normalizeName(guess) === normalizeName(matched)
    )) {
        showToast("You already guessed that person.");
        return;
    }

    gameState.guesses.push(matched);

    const answer = decodeAnswer(currentPuzzle.answer);

    if (normalizeName(matched) === normalizeName(answer)) {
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

function updateAutocomplete() {
    const query = normalizeName(guessInput.value);

    autocompleteList.replaceChildren();
    activeDropdownIndex = -1;

    if (!query || gameState?.status !== "playing") {
        closeAutocomplete();
        return;
    }

    const matches = getCelebrityNames()
        .filter(name => normalizeName(name).includes(query))
        .slice(0, 8);

    if (!matches.length) {
        closeAutocomplete();
        return;
    }

    matches.forEach(name => {
        const item = document.createElement("li");
        item.textContent = name;

        item.addEventListener("click", () => {
            guessInput.value = name;
            closeAutocomplete();
            guessInput.focus();
        });

        autocompleteList.appendChild(item);
    });

    autocompleteList.classList.remove("hidden");
}

function closeAutocomplete() {
    autocompleteList.classList.add("hidden");
    activeDropdownIndex = -1;
}

function highlightAutocomplete(items) {
    items.forEach((item, index) => {
        item.classList.toggle("active", index === activeDropdownIndex);
    });

    if (items[activeDropdownIndex]) {
        items[activeDropdownIndex].scrollIntoView({
            block: "nearest"
        });
    }
}

function getStatistics() {
    const states = getStoredStates();

    const completed = Object.entries(states)
        .filter(([, state]) => state.status === "won" || state.status === "lost")
        .map(([id, state]) => ({
            id: Number(id),
            state
        }))
        .sort((a, b) => a.id - b.id);

    const stats = {
        played: completed.length,
        wins: completed.filter(item => item.state.status === "won").length,
        distribution: [0, 0, 0, 0, 0, 0],
        currentStreak: 0,
        maxStreak: 0
    };

    for (const item of completed) {
        if (item.state.status === "won") {
            const count = item.state.guesses.length;

            if (count >= 1 && count <= MAX_GUESSES) {
                stats.distribution[count - 1]++;
            }
        }
    }

    let streak = 0;
    let previousId = null;

    for (const item of completed) {
        if (previousId !== null && item.id !== previousId + 1) {
            streak = 0;
        }

        if (item.state.status === "won") {
            streak++;
            stats.maxStreak = Math.max(stats.maxStreak, streak);
        } else {
            streak = 0;
        }

        previousId = item.id;
    }

    const highestCompleted = completed.at(-1);

    if (highestCompleted) {
        let expectedId = highestCompleted.id;

        for (let i = completed.length - 1; i >= 0; i--) {
            const item = completed[i];

            if (item.id !== expectedId || item.state.status !== "won") {
                break;
            }

            stats.currentStreak++;
            expectedId--;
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

    const chart = $("distribution-chart");
    chart.replaceChildren();

    const maxValue = Math.max(...stats.distribution, 1);

    stats.distribution.forEach((count, index) => {
        const row = document.createElement("div");
        row.className = "dist-row";

        const label = document.createElement("span");
        label.textContent = index + 1;

        const bar = document.createElement("div");
        bar.className = "dist-bar";
        bar.style.width = `${Math.max(4, count / maxValue * 100)}%`;
        bar.textContent = count;

        row.append(label, bar);
        chart.appendChild(row);
    });
}

function generateShareText() {
    const answer = decodeAnswer(currentPuzzle.answer);
    const won = gameState.status === "won";

    const squares = gameState.guesses.map(guess =>
        normalizeName(guess) === normalizeName(answer) ? "🟩" : "🟥"
    );

    while (squares.length < MAX_GUESSES) {
        squares.push("⬛");
    }

    const score = won
        ? `${gameState.guesses.length}/${MAX_GUESSES}`
        : `X/${MAX_GUESSES}`;

    const shareUrl = new URL(window.location.origin + window.location.pathname);

    if (currentPuzzleId !== CONFIG.LATEST_PUZZLE_ID) {
        shareUrl.searchParams.set("puzzle", currentPuzzleId);
    }

    return `Obamdle #${currentPuzzleId} ${score}\n${squares.join("")}\n${shareUrl}`;
}

async function shareResult() {
    const text = generateShareText();

    try {
        await navigator.clipboard.writeText(text);
        showToast("Result copied to clipboard.");
    } catch {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        textarea.remove();
        showToast("Result copied to clipboard.");
    }
}

function getPuzzleStatus(id) {
    const state = getPuzzleState(id);

    if (state.status === "won") return "won";
    if (state.status === "lost") return "lost";

    return "";
}

async function loadArchivePage() {
    if (archiveLoading) return;

    archiveLoading = true;

    const list = $("archive-list");
    const startId = CONFIG.LATEST_PUZZLE_ID - archiveOffset;
    const endId = Math.max(
        CONFIG.FIRST_PUZZLE_ID,
        startId - CONFIG.ARCHIVE_PAGE_SIZE + 1
    );

    const ids = [];

    for (let id = startId; id >= endId; id--) {
        if (id !== currentPuzzleId) ids.push(id);
    }

    if (!archiveOffset) {
        list.replaceChildren();
    }

    const results = await Promise.allSettled(
        ids.map(async id => ({
            id,
            metadata: await fetchPuzzleMetadata(id)
        }))
    );

    results.forEach(result => {
        if (result.status !== "fulfilled") return;

        const { id, metadata } = result.value;
        const item = document.createElement("button");

        item.type = "button";
        item.className = "archive-item";
        item.dataset.puzzleId = id;

        const main = document.createElement("span");
        main.className = "archive-item-main";

        const title = document.createElement("strong");
        title.textContent = `Puzzle #${id}`;

        const date = document.createElement("small");
        date.textContent = formatDate(metadata.generation_time);

        main.append(title, date);

        const status = document.createElement("span");
        status.className = `archive-item-status ${getPuzzleStatus(id)}`;
        status.textContent = getPuzzleStatus(id) === "won"
            ? "✓"
            : getPuzzleStatus(id) === "lost"
                ? "✕"
                : "→";

        item.append(main, status);

        item.addEventListener("click", () => {
            loadPuzzle(id);
            closeArchive();
        });

        list.appendChild(item);
    });

    archiveOffset += CONFIG.ARCHIVE_PAGE_SIZE;

    $("archive-count").textContent =
        `${list.children.length} loaded`;

    $("load-more-btn").classList.toggle(
        "hidden",
        endId <= CONFIG.FIRST_PUZZLE_ID
    );

    archiveLoading = false;
    updateArchiveActiveState();
}

function renderArchive() {
    document.querySelectorAll(".archive-item").forEach(item => {
        const id = Number(item.dataset.puzzleId);
        const status = getPuzzleStatus(id);
        const statusElement = item.querySelector(".archive-item-status");

        statusElement.className = `archive-item-status ${status}`;
        statusElement.textContent = status === "won"
            ? "✓"
            : status === "lost"
                ? "✕"
                : "→";
    });
}

function updateArchiveActiveState() {
    document.querySelectorAll(".archive-item").forEach(item => {
        item.classList.toggle(
            "active",
            Number(item.dataset.puzzleId) === currentPuzzleId
        );
    });
}

function openArchive() {
    $("archive-panel").classList.add("open");
}

function closeArchive() {
    $("archive-panel").classList.remove("open");
}

function setupEventListeners() {
    $("guess-form").addEventListener("submit", handleGuessSubmit);
    guessInput.addEventListener("input", updateAutocomplete);

    guessInput.addEventListener("keydown", event => {
        const items = [...autocompleteList.querySelectorAll("li")];

        if (!items.length) return;

        if (event.key === "ArrowDown") {
            event.preventDefault();
            activeDropdownIndex = (activeDropdownIndex + 1) % items.length;
            highlightAutocomplete(items);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            activeDropdownIndex =
                (activeDropdownIndex - 1 + items.length) % items.length;
            highlightAutocomplete(items);
        } else if (event.key === "Enter" && activeDropdownIndex >= 0) {
            event.preventDefault();
            guessInput.value = items[activeDropdownIndex].textContent;
            closeAutocomplete();
        } else if (event.key === "Escape") {
            closeAutocomplete();
        }
    });

    document.addEventListener("click", event => {
        if (!event.target.closest(".autocomplete-wrapper")) {
            closeAutocomplete();
        }
    });

    $("share-btn").addEventListener("click", shareResult);

    $("stats-btn").addEventListener("click", () => {
        renderStatsModal();
        $("stats-modal").classList.remove("hidden");
    });

    $("help-btn").addEventListener("click", () => {
        $("help-modal").classList.remove("hidden");
    });

    $("archive-btn").addEventListener("click", openArchive);
    $("close-archive-btn").addEventListener("click", closeArchive);

    $("today-btn").addEventListener("click", () => {
        loadPuzzle(CONFIG.LATEST_PUZZLE_ID);
        closeArchive();
    });

    $("load-more-btn").addEventListener("click", loadArchivePage);

    $("retry-btn").addEventListener("click", () => {
        loadPuzzle(currentPuzzleId, false);
    });

    document.querySelectorAll("[data-close]").forEach(element => {
        element.addEventListener("click", () => {
            $(element.dataset.close).classList.add("hidden");
        });
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            document.querySelectorAll(".modal").forEach(modal => {
                modal.classList.add("hidden");
            });

            closeArchive();
        }
    });

    window.addEventListener("popstate", () => {
        const params = new URLSearchParams(window.location.search);
        const id = Number(params.get("puzzle"));

        loadPuzzle(
            Number.isInteger(id) && id > 0
                ? id
                : CONFIG.LATEST_PUZZLE_ID,
            false
        );
    });
}

async function init() {
    setupEventListeners();

    if (window.location.protocol === "file:") {
        showError("Please run the site through a local HTTP server.");
        return;
    }

    if (!CONFIG.R2_PUBLIC_BASE_URL.startsWith("https://")) {
        showError("Configure your public R2 URL in app.js first.");
        return;
    }

    try {
        const response = await fetch(CONFIG.CELEBRITIES_URL);

        if (!response.ok) {
            throw new Error("Could not load the celebrity list.");
        }

        celebrities = await response.json();

        if (!Array.isArray(celebrities) || !celebrities.length) {
            throw new Error("The celebrity list is empty or invalid.");
        }

        const params = new URLSearchParams(window.location.search);
        const requestedId = Number(params.get("puzzle"));

        const initialId =
            Number.isInteger(requestedId) &&
            requestedId >= CONFIG.FIRST_PUZZLE_ID &&
            requestedId <= CONFIG.LATEST_PUZZLE_ID
                ? requestedId
                : CONFIG.LATEST_PUZZLE_ID;

        await Promise.all([
            loadPuzzle(initialId, false),
            loadArchivePage()
        ]);

    } catch (error) {
        console.error("Obamdle initialization failed:", error);
        showError(error.message);
    }
}

init();

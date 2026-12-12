// =========================================================
// PRODUCTION MODE:
// - Participants wait in lobby until Admin starts the quiz
// - Zero new logins/intake allowed once Admin starts the quiz
// - Duplicate mobile numbers & retakes blocked
// - Tab switch or window exit = immediate disqualification
// - Refresh keeps the user on the same page (lobby / result / eliminated)
// =========================================================
const TESTING_MODE = false;

const STORAGE_KEY = "gita_quiz_status";
const INTAKE_CLOSED_MSG = "The quiz has already started. No new participants can join.";

let questions = [];
let currentIndex = 0;
let selectedOptionIndex = null;
let score = 0;
let isWaiting = false;
let isQuizActive = false;
let isFinished = false;
let participant = null;
let countdownInterval = null;
let quizStartTimeMs = 0;
let quizEndTimeMs = 0;

// DOM Elements
const loginScreen = document.getElementById("login-screen");
const waitingScreen = document.getElementById("waiting-screen");
const quizScreen = document.getElementById("quiz-screen");
const eliminatedScreen = document.getElementById("eliminated-screen");
const resultScreen = document.getElementById("result-screen");

const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const loginSubmitBtn = document.getElementById("login-submit-btn");
const questionText = document.getElementById("question-text");
const optionsContainer = document.getElementById("options-container");
const questionCounter = document.getElementById("question-counter");
const progressFill = document.getElementById("progress-fill");
const selectionWarning = document.getElementById("selection-warning");
const nextBtn = document.getElementById("next-btn");

// ---------------------------------------------------------
// Session helpers (localStorage)
// ---------------------------------------------------------
function saveSession(data) {
  if (TESTING_MODE) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {}
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch (e) {
    return null;
  }
}

function clearSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {}
}

async function loadQuestions() {
  const response = await fetch("quiz.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Could not load quiz questions.");
  }
  const data = await response.json();
  if (!Array.isArray(data.questions) || data.questions.length === 0) {
    const err = new Error("No questions found in quiz.json.");
    err.userMessage = "No questions found in quiz.json.";
    throw err;
  }
  return data.questions;
}

// ---------------------------------------------------------
// Init: restore session on page load / refresh
// ---------------------------------------------------------
async function init() {
  if (TESTING_MODE) {
    clearSession();
  } else {
    const saved = loadSession();

    if (saved && saved.participant) {
      participant = saved.participant;

      // Refreshed or closed during the quiz -> eliminated (also sync to Firebase)
      if (saved.status === "eliminated") {
        db.ref(`participants/${participant.mobile}`)
          .once("value")
          .then((snap) => {
            if (snap.exists() && snap.val().status === "playing") {
              db.ref(`participants/${participant.mobile}`).update({
                status: "eliminated",
                eliminationReason: saved.reason || "Page was refreshed during the quiz."
              });
            }
          })
          .catch(() => {});
        showEliminatedScreen(saved.reason || "Previous session was disqualified.");
        return;
      }

      // Finished -> stay on result page
      if (saved.status === "completed") {
        showResultScreen(saved.score, saved.total, saved.autoSubmitted);
        return;
      }

      // Was in lobby -> go back to lobby (no re-registration needed)
      if (saved.status === "waiting") {
        try {
          const snap = await db.ref(`participants/${participant.mobile}`).once("value");

          if (snap.exists()) {
            const remote = snap.val();

            // Server already knows this participant finished / was removed from play
            if (remote.status === "eliminated") {
              saveSession({
                status: "eliminated",
                reason: remote.eliminationReason || "Previous session was disqualified.",
                participant
              });
              showEliminatedScreen(remote.eliminationReason || "Previous session was disqualified.");
              return;
            }
            if (remote.status === "completed") {
              const total = remote.totalQuestions || 0;
              saveSession({
                status: "completed",
                score: remote.score || 0,
                total,
                autoSubmitted: false,
                participant
              });
              showResultScreen(remote.score || 0, total, false);
              return;
            }

            questions = await loadQuestions();
            enterWaitingLobby();
            return;
          }

          // Admin deleted / reset this participant -> start fresh
          clearSession();
          participant = null;
        } catch (err) {
          // Keep the saved session so a later refresh can retry
          participant = null;
          loginError.textContent = "Connection problem. Please refresh to rejoin the lobby.";
        }
      }
    }
  }

  // Real-time intake lock (only matters for people still on the login screen)
  db.ref("quizControl/status").on("value", (snapshot) => {
    const status = snapshot.val();
    if (isWaiting || isQuizActive || isFinished) return;

    if (status === "started") {
      loginSubmitBtn.disabled = true;
      loginSubmitBtn.textContent = "Quiz Already Started — Intake Closed";
      loginError.textContent = INTAKE_CLOSED_MSG;
    } else {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      // Only clear our own lock message, not other errors
      if (loginError.textContent === INTAKE_CLOSED_MSG) {
        loginError.textContent = "";
      }
    }
  });
}

// Works even if the script loads after DOMContentLoaded has already fired
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

// ---------------------------------------------------------
// Anti-Cheat: Block Copy, Paste, Cut, Right-Click & Shortcuts
// ---------------------------------------------------------
["copy", "cut", "paste", "contextmenu"].forEach((evt) => {
  document.addEventListener(evt, (e) => e.preventDefault());
});

document.addEventListener("keydown", (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    ["c", "v", "x", "u", "s", "p", "a"].includes(e.key.toLowerCase())
  ) {
    e.preventDefault();
  }
  if (e.key === "F12") e.preventDefault();
});

// Anti-Cheat: Eliminate on Tab Switch or Window Blur
document.addEventListener("visibilitychange", () => {
  if (document.hidden && isQuizActive && !isFinished) {
    eliminateUser("Tab switching or minimizing the browser is strictly prohibited.");
  }
});

window.addEventListener("blur", () => {
  if (isQuizActive && !isFinished) {
    eliminateUser("Window focus lost. Leaving the quiz screen leads to immediate elimination.");
  }
});

// Prevent Browser Back Button
window.addEventListener("popstate", () => {
  if ((isWaiting || isQuizActive) && !isFinished) {
    history.pushState(null, "", location.href);
    if (isQuizActive) {
      eliminateUser("Attempting to navigate back during the quiz is not permitted.");
    }
  }
});

// ---------------------------------------------------------
// Login with Name + Mobile Number (Strictly blocked once Admin starts)
// ---------------------------------------------------------
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";

  const name = document.getElementById("user-name").value.trim();
  const mobile = document.getElementById("user-mobile").value.trim();

  if (!name || !/^[0-9]{10}$/.test(mobile)) {
    loginError.textContent = "Please enter your full name and a valid 10-digit mobile number.";
    return;
  }

  loginSubmitBtn.disabled = true;
  loginSubmitBtn.textContent = "Verifying...";

  try {
    // 1. Block intake if Admin has already started the quiz
    const controlSnap = await db.ref("quizControl/status").once("value");
    if (controlSnap.val() === "started") {
      loginError.textContent = "The quiz has already started! No further logins or intake allowed.";
      loginSubmitBtn.textContent = "Quiz Already Started — Intake Closed";
      return;
    }

    // 2. Block duplicate mobile numbers
    const existingSnap = await db.ref(`participants/${mobile}`).once("value");
    if (existingSnap.exists()) {
      loginError.textContent =
        "Warning: This mobile number is already registered! Duplicate mobile numbers are not allowed.";
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      return;
    }

    // 3. Load questions from quiz.json (kept hidden until Admin starts)
    questions = await loadQuestions();
    participant = { name, mobile };

    // 4. Register participant in Firebase as "waiting"
    await db.ref(`participants/${mobile}`).set({
      name: name,
      mobile: mobile,
      status: "waiting",
      score: 0,
      totalQuestions: questions.length,
      timeTakenMs: 0,
      registeredAt: firebase.database.ServerValue.TIMESTAMP
    });

    // 5. Remember lobby state so a refresh returns here (not to login)
    saveSession({ status: "waiting", participant });

    enterWaitingLobby();
  } catch (err) {
    participant = null;
    loginError.textContent =
      err.userMessage || "Connection error. Please check your internet or Firebase rules.";
    loginSubmitBtn.disabled = false;
    loginSubmitBtn.textContent = "Enter Sacred Lobby";
  }
});

// ---------------------------------------------------------
// Waiting lobby: participant stays here until Admin starts
// ---------------------------------------------------------
function enterWaitingLobby() {
  isWaiting = true;
  history.pushState(null, "", location.href);

  loginScreen.classList.add("hidden");
  quizScreen.classList.add("hidden");
  eliminatedScreen.classList.add("hidden");
  resultScreen.classList.add("hidden");
  waitingScreen.classList.remove("hidden");

  document.getElementById("welcome-heading").textContent = `Welcome, ${participant.name}!`;
  document.getElementById("waiting-details").innerHTML = `
    <strong>Participant Name:</strong> ${participant.name}<br>
    <strong>Registered Mobile:</strong> ${participant.mobile}
  `;

  // Listen in real time for Admin's start approval + endTimeMs
  const controlRef = db.ref("quizControl");
  controlRef.on("value", (snapshot) => {
    const control = snapshot.val();
    if (
      control &&
      control.status === "started" &&
      control.endTimeMs &&
      isWaiting &&
      !isQuizActive &&
      !isFinished
    ) {
      controlRef.off();
      quizEndTimeMs = control.endTimeMs;
      startQuiz();
    }
  });
}

function startQuiz() {
  isWaiting = false;
  isQuizActive = true;
  currentIndex = 0;
  score = 0;
  quizStartTimeMs = Date.now();

  if (Date.now() >= quizEndTimeMs) {
    completeQuiz(0, true);
    return;
  }

  // Lock: if the page is refreshed or closed mid-quiz, user is eliminated on return
  saveSession({
    status: "eliminated",
    reason: "Page was refreshed or closed before completing the assessment.",
    participant
  });

  db.ref(`participants/${participant.mobile}`).update({
    status: "playing",
    startedAt: quizStartTimeMs
  });

  document.getElementById("display-user").textContent = `${participant.name} (${participant.mobile})`;

  waitingScreen.classList.add("hidden");
  quizScreen.classList.remove("hidden");

  startReverseCountdown();
  renderQuestion();
}

function startReverseCountdown() {
  const timerEl = document.getElementById("timer-display");

  function updateClock() {
    const remainingMs = quizEndTimeMs - Date.now();
    if (remainingMs <= 0) {
      timerEl.textContent = "Time Left: 00:00";
      clearInterval(countdownInterval);
      if (isQuizActive && !isFinished) {
        const totalUsedMs = Date.now() - quizStartTimeMs;
        completeQuiz(totalUsedMs, true);
      }
      return;
    }

    const totalSec = Math.ceil(remainingMs / 1000);
    const mins = String(Math.floor(totalSec / 60)).padStart(2, "0");
    const secs = String(totalSec % 60).padStart(2, "0");
    timerEl.textContent = `Time Left: ${mins}:${secs}`;

    if (totalSec <= 30) {
      timerEl.classList.add("timer-urgent");
    }
  }

  updateClock();
  countdownInterval = setInterval(updateClock, 250);
}

function renderQuestion() {
  selectedOptionIndex = null;
  selectionWarning.textContent = "";

  const currentQ = questions[currentIndex];
  const total = questions.length;

  questionCounter.textContent = `Question ${currentIndex + 1} of ${total}`;
  progressFill.style.width = `${((currentIndex + 1) / total) * 100}%`;
  questionText.textContent = currentQ.question;
  nextBtn.textContent = currentIndex === total - 1 ? "Submit Assessment" : "Save & Next";

  optionsContainer.innerHTML = "";
  const letters = ["A", "B", "C", "D"];

  currentQ.options.forEach((optionText, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";
    btn.innerHTML = `
      <span class="option-prefix">${letters[idx] || idx + 1}</span>
      <span>${optionText}</span>
    `;
    btn.addEventListener("click", () => selectOption(idx, btn));
    optionsContainer.appendChild(btn);
  });
}

function selectOption(idx, selectedBtn) {
  selectedOptionIndex = idx;
  selectionWarning.textContent = "";
  document.querySelectorAll(".option-btn").forEach((b) => b.classList.remove("selected"));
  selectedBtn.classList.add("selected");
}

nextBtn.addEventListener("click", () => {
  if (selectedOptionIndex === null) {
    selectionWarning.textContent = "Please select an option before proceeding. You cannot come back.";
    return;
  }

  if (selectedOptionIndex === questions[currentIndex].correctIndex) {
    score++;
  }

  const elapsedMs = Date.now() - quizStartTimeMs;

  db.ref(`participants/${participant.mobile}`).update({
    score: score,
    answeredCount: currentIndex + 1,
    timeTakenMs: elapsedMs,
    lastAnsweredAt: firebase.database.ServerValue.TIMESTAMP
  });

  currentIndex++;

  if (currentIndex < questions.length) {
    renderQuestion();
  } else {
    completeQuiz(elapsedMs, false);
  }
});

// ---------------------------------------------------------
// Elimination
// ---------------------------------------------------------
function eliminateUser(reason) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(countdownInterval);

  const elapsedMs = quizStartTimeMs ? Date.now() - quizStartTimeMs : 0;

  saveSession({
    status: "eliminated",
    reason,
    participant
  });

  if (participant) {
    db.ref(`participants/${participant.mobile}`).update({
      status: "eliminated",
      eliminationReason: reason,
      timeTakenMs: elapsedMs
    });
  }

  showEliminatedScreen(reason);
}

function showEliminatedScreen(reason) {
  loginScreen.classList.add("hidden");
  waitingScreen.classList.add("hidden");
  quizScreen.classList.add("hidden");
  resultScreen.classList.add("hidden");
  eliminatedScreen.classList.remove("hidden");

  document.getElementById("elimination-reason").textContent = reason;
  if (participant) {
    document.getElementById("eliminated-details").innerHTML = `
      <strong>Participant Name:</strong> ${participant.name}<br>
      <strong>Mobile Number:</strong> ${participant.mobile}
    `;
  }
}

// ---------------------------------------------------------
// Completion
// ---------------------------------------------------------
function completeQuiz(finalElapsedMs, autoSubmitted = false) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  isWaiting = false;
  clearInterval(countdownInterval);

  saveSession({
    status: "completed",
    score,
    total: questions.length,
    autoSubmitted,
    participant
  });

  db.ref(`participants/${participant.mobile}`).update({
    status: "completed",
    score: score,
    totalQuestions: questions.length,
    timeTakenMs: finalElapsedMs,
    completedAt: firebase.database.ServerValue.TIMESTAMP
  });

  showResultScreen(score, questions.length, autoSubmitted);
}

function showResultScreen(finalScore, totalQuestions, autoSubmitted = false) {
  loginScreen.classList.add("hidden");
  waitingScreen.classList.add("hidden");
  quizScreen.classList.add("hidden");
  eliminatedScreen.classList.add("hidden");
  resultScreen.classList.remove("hidden");

  if (autoSubmitted) {
    document.getElementById("result-title").textContent = "Time Up — Assessment Submitted";
  }

  document.getElementById("final-score").textContent = `${finalScore} / ${totalQuestions}`;
  if (participant) {
    document.getElementById("result-details").innerHTML = `
      <strong>Participant Name:</strong> ${participant.name}<br>
      <strong>Mobile Number:</strong> ${participant.mobile}
    `;
  }
}

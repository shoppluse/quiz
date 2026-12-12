// =========================================================
// PRODUCTION MODE:
// 1. User logs in and stays in Waiting Lobby until Admin starts
// 2. After Admin starts, no extra players are allowed
// 3. Accidental refresh stays on the exact same page/question
// 4. Fit Screen button locks fullscreen to prevent pull-to-refresh
// 5. Disqualified or completed user can return to Login page (blocked if game started)
// =========================================================
const TESTING_MODE = false;
const SESSION_STATE_KEY = "gita_quiz_session_state";
const COMPLETED_LOCK_KEY = "gita_quiz_completed_lock";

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
const fitScreenBtn = document.getElementById("fit-screen-btn");
const quizFitBtn = document.getElementById("quiz-fit-btn");
const backToLoginBtn = document.getElementById("back-to-login-btn");
const resultBackLoginBtn = document.getElementById("result-back-login-btn");

const questionText = document.getElementById("question-text");
const optionsContainer = document.getElementById("options-container");
const questionCounter = document.getElementById("question-counter");
const progressFill = document.getElementById("progress-fill");
const selectionWarning = document.getElementById("selection-warning");
const nextBtn = document.getElementById("next-btn");

// =========================================================
// FIT SCREEN (FULLSCREEN) HANDLER
// =========================================================
function enterFitScreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement && !document.webkitFullscreenElement) {
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
    }
  }
}

function updateFitButtons(isFull) {
  const label = isFull ? "✓ Screen Fitted" : "⛶ Fit Screen";
  if (fitScreenBtn) fitScreenBtn.textContent = label;
  if (quizFitBtn) quizFitBtn.textContent = label;
}

if (fitScreenBtn) fitScreenBtn.addEventListener("click", enterFitScreen);
if (quizFitBtn) quizFitBtn.addEventListener("click", enterFitScreen);

document.addEventListener("fullscreenchange", () => {
  updateFitButtons(Boolean(document.fullscreenElement));
});

// Save current state so accidental refresh stays on exact same screen/question
function saveSessionState(stateObj) {
  localStorage.setItem(SESSION_STATE_KEY, JSON.stringify(stateObj));
}

function clearSessionState() {
  localStorage.removeItem(SESSION_STATE_KEY);
}

// =========================================================
// RESTORE STATE ON REFRESH & LOCK INTAKE WHEN QUIZ STARTS
// =========================================================
window.addEventListener("DOMContentLoaded", async () => {
  // Clean up any legacy lock key
  localStorage.removeItem("gita_quiz_status");

  // 1. If user already completed the quiz and hasn't clicked "Back to Login", show result card
  if (!TESTING_MODE) {
    const completedRaw = localStorage.getItem(COMPLETED_LOCK_KEY);
    if (completedRaw) {
      try {
        const data = JSON.parse(completedRaw);
        participant = data.participant;
        showResultScreen(data.score, data.total, data.autoSubmitted);
        return;
      } catch (_) {
        localStorage.removeItem(COMPLETED_LOCK_KEY);
      }
    }
  } else {
    localStorage.removeItem(COMPLETED_LOCK_KEY);
    clearSessionState();
  }

  // 2. Check if user accidentally refreshed while Waiting or Playing
  const savedRaw = localStorage.getItem(SESSION_STATE_KEY);
  if (savedRaw) {
    try {
      const saved = JSON.parse(savedRaw);
      if (saved && saved.participant && Array.isArray(saved.questions)) {
        const pSnap = await db.ref(`participants/${saved.participant.mobile}`).once("value");
        const pData = pSnap.val();
        const controlSnap = await db.ref("quizControl").once("value");
        const control = controlSnap.val();

        if (!pData || pData.status === "eliminated") {
          clearSessionState();
        } else if (pData.status === "completed") {
          clearSessionState();
          participant = saved.participant;
          showResultScreen(pData.score || 0, saved.questions.length, false);
          return;
        } else if (saved.status === "waiting") {
          participant = saved.participant;
          questions = saved.questions;
          if (control && control.status === "started" && control.endTimeMs) {
            quizEndTimeMs = control.endTimeMs;
            startQuiz();
          } else {
            enterWaitingLobby();
          }
          return;
        } else if (saved.status === "playing") {
          if (control && control.status === "started" && control.endTimeMs) {
            participant = saved.participant;
            questions = saved.questions;
            currentIndex = saved.currentIndex || 0;
            score = saved.score || 0;
            quizStartTimeMs = saved.quizStartTimeMs || Date.now();
            quizEndTimeMs = control.endTimeMs;

            if (Date.now() >= quizEndTimeMs) {
              completeQuiz(Date.now() - quizStartTimeMs, true);
              return;
            }

            isWaiting = false;
            isQuizActive = true;
            history.pushState(null, "", location.href);

            document.getElementById("display-user").textContent = `${participant.name} (${participant.mobile})`;
            loginScreen.classList.add("hidden");
            waitingScreen.classList.add("hidden");
            quizScreen.classList.remove("hidden");

            startReverseCountdown();
            renderQuestion();
            return;
          } else {
            clearSessionState();
          }
        }
      }
    } catch (_) {
      clearSessionState();
    }
  }

  // 3. Real-time intake lock: once Admin starts the quiz, no extra players allowed
  db.ref("quizControl/status").on("value", (snapshot) => {
    const status = snapshot.val();
    if (status === "started" && !isWaiting && !isQuizActive && !isFinished) {
      loginSubmitBtn.disabled = true;
      loginSubmitBtn.textContent = "Quiz Already Started — Intake Closed";
      loginError.textContent = "The quiz has already began. No new or returning players can join.";
    } else if (status !== "started" && !isWaiting && !isQuizActive && !isFinished) {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      loginError.textContent = "";
    }
  });
});

// =========================================================
// ANTI-CHEAT: BLOCK COPY/PASTE, TAB SWITCH, & BACK BUTTON
// =========================================================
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

// Eliminate on Tab Switch or Minimizing
document.addEventListener("visibilitychange", () => {
  if (document.hidden && isQuizActive && !isFinished) {
    eliminateUser("Tab switching or minimizing the browser is strictly prohibited.");
  }
});

// Eliminate on Window Focus Lost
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

// =========================================================
// LOGIN & WAITING LOBBY
// =========================================================
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";

  enterFitScreen();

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
      loginError.textContent = "The quiz has already began! No extra players are allowed.";
      loginSubmitBtn.textContent = "Quiz Already Started — Intake Closed";
      return;
    }

    // 2. Block duplicate mobile numbers
    const existingSnap = await db.ref(`participants/${mobile}`).once("value");
    if (existingSnap.exists()) {
      loginError.textContent = "Warning: This mobile number is already registered! Duplicate mobile numbers are not allowed.";
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      return;
    }

    // 3. Load questions from quiz.json (kept hidden until Admin starts)
    const response = await fetch("quiz.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load quiz questions.");
    const data = await response.json();

    if (!Array.isArray(data.questions) || data.questions.length === 0) {
      loginError.textContent = "No questions found in quiz.json.";
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      return;
    }

    questions = data.questions;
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

    enterWaitingLobby();
  } catch (err) {
    loginError.textContent = "Connection error. Please check your internet or Firebase rules.";
    loginSubmitBtn.disabled = false;
    loginSubmitBtn.textContent = "Enter Sacred Lobby";
  }
});

// Participant stays on Waiting Page until Admin starts
function enterWaitingLobby() {
  isWaiting = true;
  history.pushState(null, "", location.href);

  saveSessionState({
    status: "waiting",
    participant,
    questions
  });

  loginScreen.classList.add("hidden");
  quizScreen.classList.add("hidden");
  waitingScreen.classList.remove("hidden");

  document.getElementById("welcome-heading").textContent = `Welcome, ${participant.name}!`;
  document.getElementById("waiting-details").innerHTML = `
    <strong>Participant Name:</strong> ${participant.name}<br>
    <strong>Registered Mobile:</strong> ${participant.mobile}
  `;

  // Listen in real time for Admin's start signal + endTimeMs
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

// =========================================================
// ACTIVE QUIZ & QUESTION RENDERING
// =========================================================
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

  saveSessionState({
    status: "playing",
    participant,
    questions,
    currentIndex,
    score,
    quizStartTimeMs,
    quizEndTimeMs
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

  // Persist current question so accidental refresh stays on this exact question
  saveSessionState({
    status: "playing",
    participant,
    questions,
    currentIndex,
    score,
    quizStartTimeMs,
    quizEndTimeMs
  });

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

// =========================================================
// DISQUALIFICATION -> RETURN TO LOGIN PAGE (BLOCKED BY GAME START)
// =========================================================
function eliminateUser(reason) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(countdownInterval);
  clearSessionState();

  const elapsedMs = quizStartTimeMs ? Date.now() - quizStartTimeMs : 0;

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

if (backToLoginBtn) {
  backToLoginBtn.addEventListener("click", () => {
    clearSessionState();
    location.reload();
  });
}

// =========================================================
// COMPLETION -> VIEW SCORE & RETURN TO LOGIN PAGE
// =========================================================
function completeQuiz(finalElapsedMs, autoSubmitted = false) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(countdownInterval);
  clearSessionState();

  if (!TESTING_MODE) {
    localStorage.setItem(
      COMPLETED_LOCK_KEY,
      JSON.stringify({
        score,
        total: questions.length,
        autoSubmitted,
        participant
      })
    );
  }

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

if (resultBackLoginBtn) {
  resultBackLoginBtn.addEventListener("click", () => {
    localStorage.removeItem(COMPLETED_LOCK_KEY);
    clearSessionState();
    location.reload();
  });
}

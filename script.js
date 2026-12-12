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

const SESSION_KEY = "gita_active_session";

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

// Clear any old permanent locks so previous players can play again,
// AND resume on the exact same question if refreshed mid-quiz.
window.addEventListener("DOMContentLoaded", async () => {
  localStorage.removeItem("gita_quiz_status");

  const activeRaw = sessionStorage.getItem(SESSION_KEY);
  if (!activeRaw) return;

  try {
    const saved = JSON.parse(activeRaw);
    if (saved && saved.status === "playing" && saved.participant) {
      const response = await fetch("quiz.json", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      questions = data.questions || [];

      if (questions.length === 0) return;

      participant = saved.participant;
      currentIndex = saved.currentIndex || 0;
      score = saved.score || 0;
      quizStartTimeMs = saved.quizStartTimeMs || Date.now();
      quizEndTimeMs = saved.quizEndTimeMs;

      // If time already expired while refreshing, auto-submit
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
    }
  } catch (_) {
    sessionStorage.removeItem(SESSION_KEY);
  }
});

function saveActiveSession() {
  if (!isQuizActive || isFinished || !participant) return;
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      status: "playing",
      participant,
      currentIndex,
      score,
      quizStartTimeMs,
      quizEndTimeMs
    })
  );
}

// Anti-Cheat: Block Copy, Paste, Cut, Right-Click & Shortcuts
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

// Anti-Cheat: Immediate Disqualification on Tab Switch or Window Blur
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

// Prevent Browser Back Button (cannot go back to previous questions)
window.addEventListener("popstate", () => {
  if ((isWaiting || isQuizActive) && !isFinished) {
    history.pushState(null, "", location.href);
    if (isQuizActive) {
      eliminateUser("Attempting to navigate back during the quiz is not permitted.");
    }
  }
});

// Login with Name + Mobile Number (Previously played players ARE allowed to play again)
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
  loginSubmitBtn.textContent = "Entering...";

  try {
    // Block only if this exact mobile number is currently mid-game in the active session
    const existingSnap = await db.ref(`participants/${mobile}`).once("value");
    if (existingSnap.exists()) {
      const existingData = existingSnap.val();
      if (existingData.status === "playing") {
        loginError.textContent = "This mobile number is currently active in an ongoing quiz session.";
        loginSubmitBtn.disabled = false;
        loginSubmitBtn.textContent = "Enter Sacred Lobby";
        return;
      }
    }

    // Load questions from quiz.json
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
    sessionStorage.removeItem(SESSION_KEY);

    // Register / reset participant entry for this round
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
    loginError.textContent = "Connection error. Please check your internet connection.";
    loginSubmitBtn.disabled = false;
    loginSubmitBtn.textContent = "Enter Sacred Lobby";
  }
});

function enterWaitingLobby() {
  isWaiting = true;
  history.pushState(null, "", location.href);

  loginScreen.classList.add("hidden");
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

  saveActiveSession();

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

  // Persist current question index so a refresh stays right here
  saveActiveSession();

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
    saveActiveSession();
    renderQuestion();
  } else {
    completeQuiz(elapsedMs, false);
  }
});

function eliminateUser(reason) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(countdownInterval);
  sessionStorage.removeItem(SESSION_KEY);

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

function completeQuiz(finalElapsedMs, autoSubmitted = false) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(countdownInterval);
  sessionStorage.removeItem(SESSION_KEY);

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

let questions = [];
let currentIndex = 0;
let selectedOptionIndex = null;
let score = 0;
let isWaiting = false;
let isQuizActive = false;
let isFinished = false;
let participant = null;
let timerInterval = null;
let quizStartTimeMs = 0;

// DOM Elements
const loginScreen = document.getElementById("login-screen");
const waitingScreen = document.getElementById("waiting-screen");
const quizScreen = document.getElementById("quiz-screen");
const eliminatedScreen = document.getElementById("eliminated-screen");
const resultScreen = document.getElementById("result-screen");

const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const questionText = document.getElementById("question-text");
const optionsContainer = document.getElementById("options-container");
const questionCounter = document.getElementById("question-counter");
const progressFill = document.getElementById("progress-fill");
const selectionWarning = document.getElementById("selection-warning");
const nextBtn = document.getElementById("next-btn");

// Restore lock if already eliminated or completed on this device
window.addEventListener("DOMContentLoaded", () => {
  const savedLock = localStorage.getItem("gita_quiz_status");
  if (savedLock) {
    const data = JSON.parse(savedLock);
    participant = data.participant;
    if (data.status === "eliminated") {
      showEliminatedScreen(data.reason || "Previous session was disqualified.");
    } else if (data.status === "completed") {
      showResultScreen(data.score, data.total);
    }
  }
});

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

// Anti-Cheat: Eliminate on Tab Switch or Window Blur (during active quiz)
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

// Registration Submit -> Enter Waiting Lobby
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";

  const name = document.getElementById("user-name").value.trim();
  const mobile = document.getElementById("user-mobile").value.trim();
  const code = document.getElementById("team-code").value.trim().toUpperCase();

  if (!name || mobile.length !== 10) {
    loginError.textContent = "Please enter a valid name and 10-digit mobile number.";
    return;
  }

  if (!TEAM_CODES[code]) {
    loginError.textContent = "Invalid Team Access Code. Please check your assigned code.";
    return;
  }

  try {
    const response = await fetch("quiz.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load quiz questions.");
    const data = await response.json();

    if (!Array.isArray(data.questions) || data.questions.length === 0) {
      loginError.textContent = "No questions found in quiz.json.";
      return;
    }

    questions = data.questions;
    participant = {
      name,
      mobile,
      team: TEAM_CODES[code],
      code
    };

    // Register team in Firebase Realtime Database
    await db.ref(`teams/${code}`).set({
      code: code,
      teamName: TEAM_CODES[code],
      participantName: name,
      mobile: mobile,
      status: "waiting",
      score: 0,
      totalQuestions: questions.length,
      timeTakenMs: 0,
      registeredAt: firebase.database.ServerValue.TIMESTAMP
    });

    enterWaitingLobby();
  } catch (err) {
    loginError.textContent = "Connection error. Check Firebase rules or run via a web server.";
  }
});

function enterWaitingLobby() {
  isWaiting = true;
  history.pushState(null, "", location.href);

  loginScreen.classList.add("hidden");
  waitingScreen.classList.remove("hidden");

  document.getElementById("waiting-details").innerHTML = `
    <strong>Participant:</strong> ${participant.name}<br>
    <strong>Mobile:</strong> ${participant.mobile}<br>
    <strong>Registered Team:</strong> ${participant.team}
  `;

  // Listen in real time for Admin's "start" signal
  const stateRef = db.ref("quizControl/status");
  stateRef.on("value", (snapshot) => {
    const status = snapshot.val();
    if (status === "started" && isWaiting && !isQuizActive && !isFinished) {
      stateRef.off();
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

  localStorage.setItem(
    "gita_quiz_status",
    JSON.stringify({
      status: "eliminated",
      reason: "Page was refreshed or closed before completing the assessment.",
      participant
    })
  );

  db.ref(`teams/${participant.code}`).update({
    status: "playing",
    startedAt: quizStartTimeMs
  });

  document.getElementById("display-user").textContent = participant.name;
  document.getElementById("display-team").textContent = participant.team;

  waitingScreen.classList.add("hidden");
  quizScreen.classList.remove("hidden");

  startTimer();
  renderQuestion();
}

function startTimer() {
  const timerEl = document.getElementById("timer-display");
  timerInterval = setInterval(() => {
    const elapsedSec = Math.floor((Date.now() - quizStartTimeMs) / 1000);
    const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
    const secs = String(elapsedSec % 60).padStart(2, "0");
    timerEl.textContent = `${mins}:${secs}`;
  }, 500);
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

  const isCorrect = selectedOptionIndex === questions[currentIndex].correctIndex;
  if (isCorrect) {
    score++;
  }

  const elapsedMs = Date.now() - quizStartTimeMs;

  // Update live progress to Admin Leaderboard after every question
  db.ref(`teams/${participant.code}`).update({
    score: score,
    answeredCount: currentIndex + 1,
    timeTakenMs: elapsedMs,
    lastAnsweredAt: firebase.database.ServerValue.TIMESTAMP
  });

  currentIndex++;

  if (currentIndex < questions.length) {
    renderQuestion();
  } else {
    completeQuiz(elapsedMs);
  }
});

function eliminateUser(reason) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(timerInterval);

  const elapsedMs = quizStartTimeMs ? Date.now() - quizStartTimeMs : 0;

  localStorage.setItem(
    "gita_quiz_status",
    JSON.stringify({
      status: "eliminated",
      reason,
      participant
    })
  );

  if (participant) {
    db.ref(`teams/${participant.code}`).update({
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
      <strong>Participant:</strong> ${participant.name}<br>
      <strong>Mobile:</strong> ${participant.mobile}<br>
      <strong>Team:</strong> ${participant.team}
    `;
  }
}

function completeQuiz(finalElapsedMs) {
  isFinished = true;
  isQuizActive = false;
  clearInterval(timerInterval);

  localStorage.setItem(
    "gita_quiz_status",
    JSON.stringify({
      status: "completed",
      score,
      total: questions.length,
      participant
    })
  );

  db.ref(`teams/${participant.code}`).update({
    status: "completed",
    score: score,
    totalQuestions: questions.length,
    timeTakenMs: finalElapsedMs,
    completedAt: firebase.database.ServerValue.TIMESTAMP
  });

  showResultScreen(score, questions.length);
}

function showResultScreen(finalScore, totalQuestions) {
  loginScreen.classList.add("hidden");
  waitingScreen.classList.add("hidden");
  quizScreen.classList.add("hidden");
  eliminatedScreen.classList.add("hidden");
  resultScreen.classList.remove("hidden");

  document.getElementById("final-score").textContent = `${finalScore} / ${totalQuestions}`;
  if (participant) {
    document.getElementById("result-details").innerHTML = `
      <strong>Participant:</strong> ${participant.name}<br>
      <strong>Mobile:</strong> ${participant.mobile}<br>
      <strong>Team:</strong> ${participant.team}
    `;
  }
}

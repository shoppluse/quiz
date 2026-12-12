// 30 Separate Team Access Codes (Team size is never displayed anywhere)
const TEAM_CODES = {
  "GITA-T01": "Team A",
  "GITA-T02": "Team B",
  "GITA-T03": "Team C",
  "GITA-T04": "Team D",
  "GITA-T05": "Team E",
  "GITA-T06": "Team F",
  "GITA-T07": "Team G",
  "GITA-T08": "Team H",
  "GITA-T09": "Team I",
  "GITA-T10": "Team J",
  "GITA-T11": "Team K",
  "GITA-T12": "Team L",
  "GITA-T13": "Team M",
  "GITA-T14": "Team N",
  "GITA-T15": "Team O",
  "GITA-T16": "Team P",
  "GITA-T17": "Team Q",
  "GITA-T18": "Team R",
  "GITA-T19": "Team S",
  "GITA-T20": "Team T",
  "GITA-T21": "Team U",
  "GITA-T22": "Team V",
  "GITA-T23": "Team W",
  "GITA-T24": "Team X",
  "GITA-T25": "Team Y",
  "GITA-T26": "Team Z",
  "GITA-T27": "Team AA",
  "GITA-T28": "Team AB",
  "GITA-T29": "Team AC",
  "GITA-T30": "Team AD"
};

let questions = [];
let currentIndex = 0;
let selectedOptionIndex = null;
let score = 0;
let isQuizActive = false;
let isFinished = false;
let participant = null;
let timerInterval = null;
let secondsElapsed = 0;

// DOM Elements
const loginScreen = document.getElementById("login-screen");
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

// 1. Check if user already attempted/eliminated on this browser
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

// 2. Disable Copy, Paste, Cut, Right-Click & Dev Shortcuts
["copy", "cut", "paste", "contextmenu"].forEach((evt) => {
  document.addEventListener(evt, (e) => {
    e.preventDefault();
  });
});

document.addEventListener("keydown", (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    ["c", "v", "x", "u", "s", "p", "a"].includes(e.key.toLowerCase())
  ) {
    e.preventDefault();
  }
  if (e.key === "F12") {
    e.preventDefault();
  }
});

// 3. Anti-Cheat: Detect Tab Switch or Window Blur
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

// 4. Prevent Browser Back Button once quiz starts
window.addEventListener("popstate", () => {
  if (isQuizActive && !isFinished) {
    history.pushState(null, "", location.href);
    eliminateUser("Attempting to navigate back during the quiz is not permitted.");
  }
});

// 5. Handle Login & Load quiz.json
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

    startQuiz();
  } catch (err) {
    loginError.textContent = "Error loading quiz.json. Please run via a local server or web host.";
  }
});

function startQuiz() {
  isQuizActive = true;
  currentIndex = 0;
  score = 0;

  // Lock history state so Back button cannot leave
  history.pushState(null, "", location.href);

  // Mark session as active in localStorage
  localStorage.setItem(
    "gita_quiz_status",
    JSON.stringify({
      status: "eliminated",
      reason: "Page was refreshed or closed before completing the assessment.",
      participant
    })
  );

  document.getElementById("display-user").textContent = participant.name;
  document.getElementById("display-team").textContent = participant.team;

  loginScreen.classList.add("hidden");
  quizScreen.classList.remove("hidden");

  startTimer();
  renderQuestion();
}

function startTimer() {
  const timerEl = document.getElementById("timer-display");
  timerInterval = setInterval(() => {
    secondsElapsed++;
    const mins = String(Math.floor(secondsElapsed / 60)).padStart(2, "0");
    const secs = String(secondsElapsed % 60).padStart(2, "0");
    timerEl.textContent = `${mins}:${secs}`;
  }, 1000);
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

  currentIndex++;

  if (currentIndex < questions.length) {
    renderQuestion();
  } else {
    completeQuiz();
  }
});

function eliminateUser(reason) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(timerInterval);

  localStorage.setItem(
    "gita_quiz_status",
    JSON.stringify({
      status: "eliminated",
      reason,
      participant
    })
  );

  showEliminatedScreen(reason);
}

function showEliminatedScreen(reason) {
  loginScreen.classList.add("hidden");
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

function completeQuiz() {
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

  showResultScreen(score, questions.length);
}

function showResultScreen(finalScore, totalQuestions) {
  loginScreen.classList.add("hidden");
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

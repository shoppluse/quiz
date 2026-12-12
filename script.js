const SECONDS_PER_QUESTION = 12; // Strict 12s per question so Gemini Live cannot read & answer in time

let questions = [];
let currentIndex = 0;
let selectedOptionIndex = null;
let score = 0;
let isWaiting = false;
let isQuizActive = false;
let isFinished = false;
let participant = null;
let countdownInterval = null;
let questionTimerInterval = null;
let questionSecondsLeft = SECONDS_PER_QUESTION;
let quizStartTimeMs = 0;
let quizEndTimeMs = 0;
let fullscreenEnforced = false;

const LOCK_KEY = "gita_quiz_permanent_lock";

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

const questionText = document.getElementById("question-text");
const optionsContainer = document.getElementById("options-container");
const questionCounter = document.getElementById("question-counter");
const progressFill = document.getElementById("progress-fill");
const selectionWarning = document.getElementById("selection-warning");
const nextBtn = document.getElementById("next-btn");

// Shuffle questions & options per player so nearby/shared screens don't match
function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function prepareRandomizedQuestions(rawQuestions) {
  return shuffleArray(rawQuestions).map((q) => {
    const tagged = q.options.map((text, idx) => ({
      text,
      isCorrect: idx === q.correctIndex
    }));
    const shuffledOpts = shuffleArray(tagged);
    return {
      question: q.question,
      options: shuffledOpts.map((o) => o.text),
      correctIndex: shuffledOpts.findIndex((o) => o.isCorrect)
    };
  });
}

// Inject dynamic watermark over question box (deters screen-sharing & OCR)
function applyAntiShareWatermark() {
  let wm = document.getElementById("anti-share-watermark");
  if (!wm) {
    wm = document.createElement("div");
    wm.id = "anti-share-watermark";
    wm.className = "anti-share-watermark";
    const qBox = document.querySelector(".question-box");
    if (qBox) {
      qBox.style.position = "relative";
      qBox.appendChild(wm);
    }
  }
  if (participant) {
    const stamp = `${participant.mobile} • ${participant.name} • `;
    wm.textContent = stamp.repeat(18);
  }
}

// =========================================================
// 1. FIT SCREEN (FULLSCREEN) HANDLER
// =========================================================
function enterFitScreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement && !document.webkitFullscreenElement) {
    if (el.requestFullscreen) {
      el.requestFullscreen().then(() => {
        fullscreenEnforced = true;
        updateFitButtons(true);
      }).catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
      fullscreenEnforced = true;
      updateFitButtons(true);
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
  const isFull = Boolean(document.fullscreenElement);
  updateFitButtons(isFull);

  if (isQuizActive && !isFinished && fullscreenEnforced && !isFull) {
    eliminateUser("Exited Fit Screen mode or opened an overlay during the quiz.");
  }
});

// =========================================================
// 2. ON LOAD: CHECK PERMANENT LOCK & IF QUIZ ALREADY STARTED
// =========================================================
window.addEventListener("DOMContentLoaded", () => {
  const savedLock = localStorage.getItem(LOCK_KEY);
  if (savedLock) {
    const data = JSON.parse(savedLock);
    participant = data.participant;
    if (data.status === "eliminated") {
      showEliminatedScreen(data.reason || "Previous session was disqualified.");
      return;
    } else if (data.status === "completed") {
      showResultScreen(data.score, data.total, data.autoSubmitted);
      return;
    }
  }

  db.ref("quizControl/status").on("value", (snapshot) => {
    const status = snapshot.val();
    if (status === "started" && !isWaiting && !isQuizActive && !isFinished) {
      loginSubmitBtn.disabled = true;
      loginSubmitBtn.textContent = "Quiz Already Started — Login Closed";
      loginError.textContent = "The quiz has already started. New logins and retakes are not allowed.";
    } else if (status !== "started" && !isWaiting && !isQuizActive && !isFinished) {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      loginError.textContent = "";
    }
  });
});

// =========================================================
// 3. STRICT ANTI-CHEAT (NO TAB SWITCH, NO OVERLAYS, NO COPY)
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

document.addEventListener("visibilitychange", () => {
  if (document.hidden && isQuizActive && !isFinished) {
    eliminateUser("Tab switching, minimizing, or background app activity is strictly prohibited.");
  }
});

window.addEventListener("blur", () => {
  if (isQuizActive && !isFinished) {
    eliminateUser("Screen focus lost (floating assistant, overlay, or background tab detected).");
  }
});

window.addEventListener("popstate", () => {
  if ((isWaiting || isQuizActive) && !isFinished) {
    history.pushState(null, "", location.href);
    if (isQuizActive) {
      eliminateUser("Navigating back during the quiz is strictly prohibited.");
    }
  }
});

// =========================================================
// 4. LOGIN VALIDATION (NO LATE LOGIN, NO DUPLICATE MOBILE)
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
    const controlSnap = await db.ref("quizControl/status").once("value");
    if (controlSnap.val() === "started") {
      loginError.textContent = "The quiz has already started! No further logins or retakes are permitted.";
      loginSubmitBtn.textContent = "Quiz Already Started — Login Closed";
      return;
    }

    const existingSnap = await db.ref(`participants/${mobile}`).once("value");
    if (existingSnap.exists()) {
      loginError.textContent =
        "Warning: This mobile number is already registered! Duplicate mobile numbers and retakes are not allowed.";
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      return;
    }

    const response = await fetch("quiz.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load quiz questions.");
    const data = await response.json();

    if (!Array.isArray(data.questions) || data.questions.length === 0) {
      loginError.textContent = "No questions found in quiz.json.";
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Enter Sacred Lobby";
      return;
    }

    questions = prepareRandomizedQuestions(data.questions);
    participant = { name, mobile };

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

  if (document.fullscreenElement) {
    fullscreenEnforced = true;
  }

  if (Date.now() >= quizEndTimeMs) {
    completeQuiz(0, true);
    return;
  }

  localStorage.setItem(
    LOCK_KEY,
    JSON.stringify({
      status: "eliminated",
      reason: "Session interrupted or refreshed after the quiz started. Retakes are not allowed.",
      participant
    })
  );

  db.ref(`participants/${participant.mobile}`).update({
    status: "playing",
    startedAt: quizStartTimeMs
  });

  document.getElementById("display-user").textContent = `${participant.name} (${participant.mobile})`;

  waitingScreen.classList.add("hidden");
  quizScreen.classList.remove("hidden");

  applyAntiShareWatermark();
  startGlobalCountdown();
  renderQuestion();
}

function startGlobalCountdown() {
  const timerEl = document.getElementById("timer-display");

  function updateClock() {
    const remainingMs = quizEndTimeMs - Date.now();
    if (remainingMs <= 0) {
      timerEl.textContent = "Total: 00:00";
      clearInterval(countdownInterval);
      clearInterval(questionTimerInterval);
      if (isQuizActive && !isFinished) {
        completeQuiz(Date.now() - quizStartTimeMs, true);
      }
      return;
    }

    const totalSec = Math.ceil(remainingMs / 1000);
    const mins = String(Math.floor(totalSec / 60)).padStart(2, "0");
    const secs = String(totalSec % 60).padStart(2, "0");
    timerEl.textContent = `Q: ${questionSecondsLeft}s | Total: ${mins}:${secs}`;

    if (questionSecondsLeft <= 4 || totalSec <= 20) {
      timerEl.classList.add("timer-urgent");
    } else {
      timerEl.classList.remove("timer-urgent");
    }
  }

  updateClock();
  countdownInterval = setInterval(updateClock, 250);
}

function startPerQuestionTimer() {
  clearInterval(questionTimerInterval);
  questionSecondsLeft = SECONDS_PER_QUESTION;

  questionTimerInterval = setInterval(() => {
    if (!isQuizActive || isFinished) {
      clearInterval(questionTimerInterval);
      return;
    }

    questionSecondsLeft--;
    if (questionSecondsLeft <= 0) {
      clearInterval(questionTimerInterval);
      advanceToNextQuestion(true);
    }
  }, 1000);
}

function renderQuestion() {
  selectedOptionIndex = null;
  selectionWarning.textContent = "";
  startPerQuestionTimer();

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

function advanceToNextQuestion(timedOut = false) {
  clearInterval(questionTimerInterval);

  if (!timedOut && selectedOptionIndex !== null) {
    if (selectedOptionIndex === questions[currentIndex].correctIndex) {
      score++;
    }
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
}

nextBtn.addEventListener("click", () => {
  if (selectedOptionIndex === null) {
    selectionWarning.textContent = "Please select an option before proceeding. You cannot come back.";
    return;
  }
  advanceToNextQuestion(false);
});

function eliminateUser(reason) {
  if (isFinished) return;
  isFinished = true;
  isQuizActive = false;
  clearInterval(countdownInterval);
  clearInterval(questionTimerInterval);

  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }

  const elapsedMs = quizStartTimeMs ? Date.now() - quizStartTimeMs : 0;

  localStorage.setItem(
    LOCK_KEY,
    JSON.stringify({
      status: "eliminated",
      reason,
      participant
    })
  );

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
  clearInterval(questionTimerInterval);

  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }

  localStorage.setItem(
    LOCK_KEY,
    JSON.stringify({
      status: "completed",
      score,
      total: questions.length,
      autoSubmitted,
      participant
    })
  );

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

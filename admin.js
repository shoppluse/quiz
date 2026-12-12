const ADMIN_PIN = "GITA2026"; // Change your Admin PIN here

const authCard = document.getElementById("admin-auth-card");
const dashboard = document.getElementById("admin-dashboard");
const adminLoginForm = document.getElementById("admin-login-form");
const adminAuthError = document.getElementById("admin-auth-error");

const startQuizBtn = document.getElementById("start-quiz-btn");
const resetQuizBtn = document.getElementById("reset-quiz-btn");
const durationInput = document.getElementById("quiz-duration");
const globalStatusBadge = document.getElementById("quiz-global-status");
const adminCountdownEl = document.getElementById("admin-countdown");
const leaderboardBody = document.getElementById("leaderboard-body");

let adminTimerInterval = null;

adminLoginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const enteredPin = document.getElementById("admin-pin").value.trim();
  if (enteredPin === ADMIN_PIN) {
    authCard.classList.add("hidden");
    dashboard.classList.remove("hidden");
    initAdminListeners();
  } else {
    adminAuthError.textContent = "Incorrect Admin PIN.";
  }
});

function initAdminListeners() {
  // 1. Listen to global quiz status & end time
  db.ref("quizControl").on("value", (snapshot) => {
    const control = snapshot.val() || { status: "waiting" };
    clearInterval(adminTimerInterval);

    if (control.status === "started" && control.endTimeMs) {
      globalStatusBadge.textContent = "Status: LIVE — Quiz In Progress";
      globalStatusBadge.style.background = "#dcfce7";
      globalStatusBadge.style.color = "#15803d";
      startQuizBtn.disabled = true;
      durationInput.disabled = true;
      startQuizBtn.textContent = "Quiz Started";
      adminCountdownEl.classList.remove("hidden");

      adminTimerInterval = setInterval(() => {
        const rem = control.endTimeMs - Date.now();
        if (rem <= 0) {
          adminCountdownEl.textContent = "Time Left: 00:00 (Ended)";
          globalStatusBadge.textContent = "Status: COMPLETED — Final Rankings";
          clearInterval(adminTimerInterval);
          return;
        }
        const totalSec = Math.ceil(rem / 1000);
        const mins = String(Math.floor(totalSec / 60)).padStart(2, "0");
        const secs = String(totalSec % 60).padStart(2, "0");
        adminCountdownEl.textContent = `Time Left: ${mins}:${secs}`;
      }, 500);
    } else {
      globalStatusBadge.textContent = "Status: Waiting in Lobby";
      globalStatusBadge.style.background = "";
      globalStatusBadge.style.color = "";
      startQuizBtn.disabled = false;
      durationInput.disabled = false;
      startQuizBtn.textContent = "Start Quiz Now";
      adminCountdownEl.classList.add("hidden");
    }
  });

  // 2. Listen to all participants & sort by Score (DESC) then Fastest Time (ASC)
  db.ref("participants").on("value", (snapshot) => {
    const usersObj = snapshot.val();
    if (!usersObj) {
      leaderboardBody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align:center; padding: 24px;">Waiting for participants to log in...</td>
        </tr>`;
      return;
    }

    const usersArray = Object.values(usersObj);

    usersArray.sort((a, b) => {
      // Eliminated participants always go to the bottom
      const aElim = a.status === "eliminated" ? 1 : 0;
      const bElim = b.status === "eliminated" ? 1 : 0;
      if (aElim !== bElim) return aElim - bElim;

      // Higher score first
      const scoreDiff = (b.score || 0) - (a.score || 0);
      if (scoreDiff !== 0) return scoreDiff;

      // Tie-breaker: Faster completion time first
      const aTime = a.timeTakenMs && a.timeTakenMs > 0 ? a.timeTakenMs : Number.MAX_SAFE_INTEGER;
      const bTime = b.timeTakenMs && b.timeTakenMs > 0 ? b.timeTakenMs : Number.MAX_SAFE_INTEGER;
      return aTime - bTime;
    });

    renderLeaderboard(usersArray);
  });
}

function formatDuration(ms) {
  if (!ms || ms <= 0) return "—";
  const totalSeconds = Math.floor(ms / 1000);
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  const hundredths = String(Math.floor((ms % 1000) / 10)).padStart(2, "0");
  return `${mins}:${secs}.${hundredths}`;
}

function renderLeaderboard(users) {
  leaderboardBody.innerHTML = "";

  users.forEach((user, index) => {
    const rank = index + 1;
    const statusLabel = (user.status || "waiting").toUpperCase();
    const statusClass = `status-pill status-${user.status || "waiting"}`;

    const tr = document.createElement("tr");

    // Color-coding rules:
    // Top 1 to 12 -> Green
    // 13 to 30 -> Light Brown
    // 31+ or Eliminated -> Red
    if (user.status === "eliminated" || rank > 30) {
      tr.classList.add("rank-red");
    } else if (rank <= 12) {
      tr.classList.add("rank-green");
    } else {
      tr.classList.add("rank-brown");
    }

    tr.innerHTML = `
      <td><strong>#${rank}</strong></td>
      <td><strong>${user.name}</strong></td>
      <td>${user.mobile}</td>
      <td><strong>${user.score || 0} / ${user.totalQuestions || 0}</strong></td>
      <td>${formatDuration(user.timeTakenMs)}</td>
      <td><span class="${statusClass}">${statusLabel}</span></td>
    `;
    leaderboardBody.appendChild(tr);
  });
}

// Start Quiz & Broadcast Exact End Timestamp
startQuizBtn.addEventListener("click", () => {
  const mins = parseInt(durationInput.value, 10);
  if (!mins || mins < 1) {
    alert("Please enter a valid quiz duration in minutes (minimum 1 minute).");
    return;
  }

  const now = Date.now();
  const endTimeMs = now + mins * 60 * 1000;

  db.ref("quizControl").set({
    status: "started",
    durationMinutes: mins,
    startedAt: now,
    endTimeMs: endTimeMs
  });
});

// Reset Quiz Lobby & Clear All Participants
resetQuizBtn.addEventListener("click", () => {
  if (confirm("Are you sure you want to reset the quiz lobby and clear all participant records?")) {
    db.ref("quizControl").set({ status: "waiting" });
    db.ref("participants").remove();
  }
});

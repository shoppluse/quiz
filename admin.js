const ADMIN_PIN = "GITA2026"; // Change your Admin PIN here

const authCard = document.getElementById("admin-auth-card");
const dashboard = document.getElementById("admin-dashboard");
const adminLoginForm = document.getElementById("admin-login-form");
const adminAuthError = document.getElementById("admin-auth-error");

const startQuizBtn = document.getElementById("start-quiz-btn");
const resetQuizBtn = document.getElementById("reset-quiz-btn");
const globalStatusBadge = document.getElementById("quiz-global-status");
const leaderboardBody = document.getElementById("leaderboard-body");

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
  // 1. Listen to global quiz state
  db.ref("quizControl/status").on("value", (snapshot) => {
    const status = snapshot.val() || "waiting";
    if (status === "started") {
      globalStatusBadge.textContent = "Status: LIVE — Quiz In Progress";
      globalStatusBadge.style.background = "#dcfce7";
      globalStatusBadge.style.color = "#15803d";
      startQuizBtn.disabled = true;
      startQuizBtn.textContent = "Quiz Started";
    } else {
      globalStatusBadge.textContent = "Status: Waiting in Lobby";
      globalStatusBadge.style.background = "";
      globalStatusBadge.style.color = "";
      startQuizBtn.disabled = false;
      startQuizBtn.textContent = "Start Quiz Now";
    }
  });

  // 2. Listen to all registered teams & sort by Score (DESC) then Fastest Time (ASC)
  db.ref("teams").on("value", (snapshot) => {
    const teamsObj = snapshot.val();
    if (!teamsObj) {
      leaderboardBody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align:center; padding: 24px;">Waiting for teams to register...</td>
        </tr>`;
      return;
    }

    const teamsArray = Object.values(teamsObj);

    teamsArray.sort((a, b) => {
      const aElim = a.status === "eliminated" ? 1 : 0;
      const bElim = b.status === "eliminated" ? 1 : 0;
      if (aElim !== bElim) return aElim - bElim;

      const scoreDiff = (b.score || 0) - (a.score || 0);
      if (scoreDiff !== 0) return scoreDiff;

      const aTime = a.timeTakenMs && a.timeTakenMs > 0 ? a.timeTakenMs : Number.MAX_SAFE_INTEGER;
      const bTime = b.timeTakenMs && b.timeTakenMs > 0 ? b.timeTakenMs : Number.MAX_SAFE_INTEGER;
      return aTime - bTime;
    });

    renderLeaderboard(teamsArray);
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

function renderLeaderboard(teams) {
  leaderboardBody.innerHTML = "";

  teams.forEach((team, index) => {
    const rank = index + 1;
    const statusLabel = (team.status || "waiting").toUpperCase();
    const statusClass = `status-pill status-${team.status || "waiting"}`;

    const tr = document.createElement("tr");
    if (team.status === "eliminated") tr.classList.add("row-eliminated");

    tr.innerHTML = `
      <td><strong>#${rank}</strong></td>
      <td><strong>${team.teamName}</strong></td>
      <td>${team.participantName}</td>
      <td>${team.mobile}</td>
      <td><strong>${team.score || 0} / ${team.totalQuestions || 0}</strong></td>
      <td>${formatDuration(team.timeTakenMs)}</td>
      <td><span class="${statusClass}">${statusLabel}</span></td>
    `;
    leaderboardBody.appendChild(tr);
  });
}

// Start Quiz for all waiting participants immediately
startQuizBtn.addEventListener("click", () => {
  db.ref("quizControl").set({
    status: "started",
    startedAt: firebase.database.ServerValue.TIMESTAMP
  });
});

// Reset Quiz Lobby & Clear Teams for a fresh round
resetQuizBtn.addEventListener("click", () => {
  if (confirm("Are you sure you want to reset the quiz lobby and clear all team entries?")) {
    db.ref("quizControl").set({ status: "waiting" });
    db.ref("teams").remove();
  }
});

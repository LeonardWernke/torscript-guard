const autoBlockToggle = document.getElementById("autoBlockToggle");
const sessionStatus = document.getElementById("sessionStatus");
const toggleSessionBtn = document.getElementById("toggleSessionBtn");
const resetBtn = document.getElementById("resetBtn");
const warning = document.getElementById("warning");
const siteCard = document.getElementById("siteCard");
const sitePattern = document.getElementById("sitePattern");
const siteStatus = document.getElementById("siteStatus");
const toggleSiteBtn = document.getElementById("toggleSiteBtn");
const reloadTabBtn = document.getElementById("reloadTabBtn");
const reloadNote = document.getElementById("reloadNote");

async function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function renderState(state) {
  autoBlockToggle.checked = Boolean(state.autoBlock);

  if (!state.inIncognitoContext) {
    warning.textContent =
      "Regular window: JavaScript is untouched. Open a Private or Private with Tor window (with Allow in Private enabled in brave://extensions) to manage JS blocking.";
    warning.classList.remove("hidden");
    sessionStatus.textContent = "Regular window (ON)";
    toggleSessionBtn.disabled = true;
    resetBtn.disabled = true;
    siteCard.classList.add("hidden");
    return;
  }

  warning.classList.add("hidden");
  toggleSessionBtn.disabled = false;
  resetBtn.disabled = false;

  if (state.sessionBlocked) {
    sessionStatus.textContent = "Blocked (OFF)";
    toggleSessionBtn.textContent = "Allow Session JS";
  } else {
    sessionStatus.textContent = "Allowed (ON)";
    toggleSessionBtn.textContent = "Block Session JS";
  }

  if (state.hostname) {
    siteCard.classList.remove("hidden");
    sitePattern.textContent = state.hostname;
    siteStatus.textContent = state.siteBlocked ? "Blocked" : "Allowed";
    toggleSiteBtn.textContent = state.siteBlocked ? "Allow This Site" : "Block This Site";
  } else {
    siteCard.classList.add("hidden");
  }
}

async function refresh() {
  const state = await sendMessage({ type: "getState" });
  renderState(state);
}

autoBlockToggle.addEventListener("change", async () => {
  await sendMessage({ type: "setAutoBlock", enabled: autoBlockToggle.checked });
  if (autoBlockToggle.checked) {
    reloadNote.classList.remove("hidden");
  }
  await refresh();
});

toggleSessionBtn.addEventListener("click", async () => {
  await sendMessage({ type: "toggleSession" });
  reloadNote.classList.remove("hidden");
  await refresh();
});

resetBtn.addEventListener("click", async () => {
  await sendMessage({ type: "resetOverrides" });
  reloadNote.classList.remove("hidden");
  await refresh();
});

toggleSiteBtn.addEventListener("click", async () => {
  await sendMessage({ type: "toggleSite" });
  reloadNote.classList.remove("hidden");
  await refresh();
});

reloadTabBtn.addEventListener("click", async () => {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab?.id !== undefined) {
    await chrome.tabs.reload(activeTab.id);
    reloadNote.classList.add("hidden");
  }
});

refresh();

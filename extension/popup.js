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

  if (!state.allowedIncognito) {
    warning.textContent =
      'Enable "Allow in Private" for this extension in brave://extensions so it can control Private and Tor windows.';
    warning.classList.remove("hidden");
  } else {
    warning.classList.add("hidden");
  }

  const controlsReady = state.allowedIncognito && state.hasIncognito;
  toggleSessionBtn.disabled = !controlsReady;
  resetBtn.disabled = !controlsReady;

  if (!state.allowedIncognito) {
    sessionStatus.textContent = "Permission needed";
  } else if (!state.hasIncognito) {
    sessionStatus.textContent = "No Private/Tor window open";
  } else if (state.globalSetting === "block") {
    sessionStatus.textContent = "Blocked (OFF)";
    toggleSessionBtn.textContent = "Allow Session JS";
  } else {
    sessionStatus.textContent = "Allowed (ON)";
    toggleSessionBtn.textContent = "Block Session JS";
  }

  if (state.allowedIncognito && state.inIncognitoTab && state.sitePattern) {
    siteCard.classList.remove("hidden");
    sitePattern.textContent = state.sitePattern;
    const siteBlocked = state.siteSetting === "block";
    siteStatus.textContent = siteBlocked ? "Blocked" : "Allowed";
    toggleSiteBtn.textContent = siteBlocked ? "Allow This Site" : "Block This Site";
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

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

let hasActiveSiteTab = false;

async function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function renderState(state) {
  autoBlockToggle.checked = Boolean(state.autoBlock);

  if (!state.inIncognitoContext) {
    hasActiveSiteTab = false;
    warning.textContent = state.allowedIncognito
      ? "Regular window: JavaScript is untouched. Open a Private or Private with Tor window to manage JS blocking."
      : 'Enable "Allow in Private" for TorScript Guard in brave://extensions so it can run in Private and Tor windows.';
    warning.classList.remove("hidden");
    sessionStatus.textContent = "Regular window (ON)";
    toggleSessionBtn.disabled = true;
    resetBtn.disabled = true;
    resetBtn.textContent = "Reset Site Rules";
    siteCard.classList.add("hidden");
    reloadNote.classList.add("hidden");
    return;
  }

  warning.classList.add("hidden");
  toggleSessionBtn.disabled = false;
  const overrideCount = Number(state.overrideCount) || 0;
  resetBtn.disabled = overrideCount === 0;
  resetBtn.textContent = overrideCount > 0 ? `Reset Site Rules (${overrideCount})` : "Reset Site Rules";

  if (state.sessionBlocked) {
    sessionStatus.textContent = "Blocked (OFF)";
    toggleSessionBtn.textContent = "Allow Session JS";
  } else {
    sessionStatus.textContent = "Allowed (ON)";
    toggleSessionBtn.textContent = "Block Session JS";
  }

  if (state.hostname) {
    hasActiveSiteTab = true;
    siteCard.classList.remove("hidden");
    sitePattern.textContent = state.hostname;
    siteStatus.textContent = state.siteBlocked ? "Blocked" : "Allowed";
    toggleSiteBtn.textContent = state.siteBlocked ? "Allow This Site" : "Block This Site";
  } else {
    hasActiveSiteTab = false;
    siteCard.classList.add("hidden");
  }
}

async function refresh() {
  try {
    const state = await sendMessage({ type: "getState" });
    if (state) {
      renderState(state);
    }
  } catch (err) {
    warning.textContent = `Extension error: ${err?.message || "unable to read state"}`;
    warning.classList.remove("hidden");
  }
}

autoBlockToggle.addEventListener("change", async () => {
  await sendMessage({ type: "setAutoBlock", enabled: autoBlockToggle.checked });
  if (autoBlockToggle.checked && hasActiveSiteTab) {
    reloadNote.classList.remove("hidden");
  }
  await refresh();
});

toggleSessionBtn.addEventListener("click", async () => {
  await sendMessage({ type: "toggleSession" });
  if (hasActiveSiteTab) {
    reloadNote.classList.remove("hidden");
  }
  await refresh();
});

resetBtn.addEventListener("click", async () => {
  await sendMessage({ type: "resetOverrides" });
  if (hasActiveSiteTab) {
    reloadNote.classList.remove("hidden");
  }
  await refresh();
});

toggleSiteBtn.addEventListener("click", async () => {
  await sendMessage({ type: "toggleSite" });
  if (hasActiveSiteTab) {
    reloadNote.classList.remove("hidden");
  }
  await refresh();
});

reloadTabBtn.addEventListener("click", async () => {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab?.id !== undefined) {
    await chrome.tabs.reload(activeTab.id, { bypassCache: true });
    reloadNote.classList.add("hidden");
  }
});

refresh();

const STORAGE_KEYS = {
  AUTO_BLOCK: "autoBlock",
  SESSION_BLOCKED: "sessionBlocked"
};

const PROBE_URL = "https://example.com/";

function isAllowedIncognito() {
  return new Promise((resolve) => {
    chrome.extension.isAllowedIncognitoAccess((allowed) => resolve(Boolean(allowed)));
  });
}

async function getIncognitoWindows() {
  const windows = await chrome.windows.getAll();
  return windows.filter((w) => w.incognito);
}

async function getAutoBlock() {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.AUTO_BLOCK]: true });
  return Boolean(data[STORAGE_KEYS.AUTO_BLOCK]);
}

async function getEffectiveIncognitoSetting(url = PROBE_URL) {
  try {
    const result = await chrome.contentSettings.javascript.get({
      primaryUrl: url,
      incognito: true
    });
    return result?.setting || "allow";
  } catch {
    return null;
  }
}

async function setGlobalIncognitoJs(block) {
  const allowed = await isAllowedIncognito();
  if (!allowed) {
    return { ok: false, reason: "incognito_access_disabled" };
  }

  const incognitoWindows = await getIncognitoWindows();
  if (incognitoWindows.length === 0) {
    return { ok: false, reason: "no_incognito_window" };
  }

  const setting = block ? "block" : "allow";
  await chrome.contentSettings.javascript.set({
    primaryPattern: "<all_urls>",
    setting,
    scope: "incognito_session_only"
  });

  await chrome.storage.local.set({ [STORAGE_KEYS.SESSION_BLOCKED]: block });
  await refreshAllBadges();
  return { ok: true, setting };
}

async function updateBadgeForTab(tab) {
  if (!tab || tab.id === undefined) {
    return;
  }

  if (!tab.incognito) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: "" });
    return;
  }

  const allowed = await isAllowedIncognito();
  if (!allowed) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#d97706" });
    return;
  }

  const probe = tab.url && /^https?:\/\//i.test(tab.url) ? tab.url : PROBE_URL;
  const setting = await getEffectiveIncognitoSetting(probe);
  const blocked = setting === "block";

  await chrome.action.setBadgeText({ tabId: tab.id, text: blocked ? "OFF" : "ON" });
  await chrome.action.setBadgeBackgroundColor({
    tabId: tab.id,
    color: blocked ? "#dc2626" : "#16a34a"
  });
}

async function refreshAllBadges() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => updateBadgeForTab(tab).catch(() => {})));
}

function toOriginPattern(rawUrl) {
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

async function initializeIncognitoIfNeeded() {
  const autoBlock = await getAutoBlock();
  if (!autoBlock) {
    await refreshAllBadges();
    return;
  }

  const incognitoWindows = await getIncognitoWindows();
  if (incognitoWindows.length > 0) {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SESSION_BLOCKED);
    const desiredBlock = stored[STORAGE_KEYS.SESSION_BLOCKED] ?? true;
    await setGlobalIncognitoJs(Boolean(desiredBlock));
  } else {
    await chrome.storage.local.remove(STORAGE_KEYS.SESSION_BLOCKED);
    await refreshAllBadges();
  }
}

chrome.runtime.onInstalled.addListener(() => {
  initializeIncognitoIfNeeded().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  initializeIncognitoIfNeeded().catch(() => {});
});

chrome.windows.onCreated.addListener(async (win) => {
  if (!win.incognito) {
    return;
  }
  const autoBlock = await getAutoBlock();
  if (!autoBlock) {
    await refreshAllBadges();
    return;
  }

  // Only apply auto-block when starting a fresh Private/Tor session so opening a
  // second window does not override an explicit Allow Session JS choice.
  const stored = await chrome.storage.local.get(STORAGE_KEYS.SESSION_BLOCKED);
  if (stored[STORAGE_KEYS.SESSION_BLOCKED] === undefined) {
    await setGlobalIncognitoJs(true);
  } else {
    await refreshAllBadges();
  }
});

chrome.windows.onRemoved.addListener(async () => {
  const incognitoWindows = await getIncognitoWindows();
  if (incognitoWindows.length === 0) {
    await chrome.storage.local.remove(STORAGE_KEYS.SESSION_BLOCKED);
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await updateBadgeForTab(tab);
  } catch {
    // Tab may have closed before query completed.
  }
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === "complete") {
    updateBadgeForTab(tab).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === "getState") {
      const [autoBlock, allowedIncognito, incognitoWindows, activeTabs] = await Promise.all([
        getAutoBlock(),
        isAllowedIncognito(),
        getIncognitoWindows(),
        chrome.tabs.query({ active: true, currentWindow: true })
      ]);

      const activeTab = activeTabs[0] || null;
      const hasIncognito = incognitoWindows.length > 0;
      const globalSetting = hasIncognito && allowedIncognito
        ? await getEffectiveIncognitoSetting(PROBE_URL)
        : null;

      const sitePattern = activeTab?.incognito ? toOriginPattern(activeTab.url) : null;
      const siteSetting = sitePattern && allowedIncognito
        ? await getEffectiveIncognitoSetting(activeTab.url)
        : null;

      return {
        autoBlock,
        allowedIncognito,
        hasIncognito,
        inIncognitoTab: Boolean(activeTab?.incognito),
        globalSetting,
        sitePattern,
        siteSetting
      };
    }

    if (message?.type === "setAutoBlock") {
      const enabled = Boolean(message.enabled);
      await chrome.storage.local.set({ [STORAGE_KEYS.AUTO_BLOCK]: enabled });
      if (enabled) {
        await setGlobalIncognitoJs(true);
      } else {
        await refreshAllBadges();
      }
      return { ok: true };
    }

    if (message?.type === "toggleSession") {
      const current = await getEffectiveIncognitoSetting(PROBE_URL);
      const nextBlock = current !== "block";
      return setGlobalIncognitoJs(nextBlock);
    }

    if (message?.type === "toggleSite") {
      const allowed = await isAllowedIncognito();
      if (!allowed) {
        return { ok: false, reason: "incognito_access_disabled" };
      }

      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const pattern = activeTab?.incognito ? toOriginPattern(activeTab.url) : null;
      if (!pattern) {
        return { ok: false, reason: "invalid_site" };
      }

      const current = await getEffectiveIncognitoSetting(activeTab.url);
      const nextSetting = current === "block" ? "allow" : "block";
      await chrome.contentSettings.javascript.set({
        primaryPattern: pattern,
        setting: nextSetting,
        scope: "incognito_session_only"
      });
      await updateBadgeForTab(activeTab);
      return { ok: true, setting: nextSetting, pattern };
    }

    if (message?.type === "resetOverrides") {
      const allowed = await isAllowedIncognito();
      if (!allowed) {
        return { ok: false, reason: "incognito_access_disabled" };
      }
      const incognitoWindows = await getIncognitoWindows();
      if (incognitoWindows.length === 0) {
        return { ok: false, reason: "no_incognito_window" };
      }
      await chrome.contentSettings.javascript.clear({ scope: "incognito_session_only" });
      const autoBlock = await getAutoBlock();
      if (autoBlock) {
        await setGlobalIncognitoJs(true);
      } else {
        await refreshAllBadges();
      }
      return { ok: true };
    }

    return { ok: false, reason: "unknown_message" };
  })()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, reason: err?.message || "error" }));

  return true;
});

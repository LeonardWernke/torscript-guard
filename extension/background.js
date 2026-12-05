const IN_INCOGNITO = Boolean(chrome.extension?.inIncognitoContext);

const STORAGE_KEYS = {
  AUTO_BLOCK: "autoBlock",
  SESSION_BLOCKED: "sessionBlocked",
  ALLOWED_DOMAINS: "allowedDomains",
  BLOCKED_DOMAINS: "blockedDomains"
};

const RULE_IDS = {
  GLOBAL_BLOCK_SCRIPTS: 1,
  GLOBAL_CSP_NO_JS: 2,
  SITE_BLOCK_SCRIPTS: 3,
  SITE_CSP_NO_JS: 4
};

const ALL_RULE_IDS = Object.values(RULE_IDS);

let syncQueue = Promise.resolve();

function enqueueSync(fn) {
  syncQueue = syncQueue.then(fn, fn);
  return syncQueue;
}

async function getAutoBlock() {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.AUTO_BLOCK]: true });
  return Boolean(data[STORAGE_KEYS.AUTO_BLOCK]);
}

async function getSessionState() {
  const autoBlock = await getAutoBlock();
  if (!IN_INCOGNITO) {
    return {
      inIncognitoContext: false,
      autoBlock,
      sessionBlocked: false,
      allowedDomains: [],
      blockedDomains: []
    };
  }

  const data = await chrome.storage.session.get({
    [STORAGE_KEYS.SESSION_BLOCKED]: null,
    [STORAGE_KEYS.ALLOWED_DOMAINS]: [],
    [STORAGE_KEYS.BLOCKED_DOMAINS]: []
  });

  let sessionBlocked = data[STORAGE_KEYS.SESSION_BLOCKED];
  if (sessionBlocked === null) {
    sessionBlocked = autoBlock;
    await chrome.storage.session.set({ [STORAGE_KEYS.SESSION_BLOCKED]: sessionBlocked });
  }

  return {
    inIncognitoContext: true,
    autoBlock,
    sessionBlocked: Boolean(sessionBlocked),
    allowedDomains: Array.isArray(data[STORAGE_KEYS.ALLOWED_DOMAINS]) ? data[STORAGE_KEYS.ALLOWED_DOMAINS] : [],
    blockedDomains: Array.isArray(data[STORAGE_KEYS.BLOCKED_DOMAINS]) ? data[STORAGE_KEYS.BLOCKED_DOMAINS] : []
  };
}

function buildDnrRules(state) {
  const rules = [];

  if (state.sessionBlocked) {
    const scriptCond = {
      resourceTypes: ["script"]
    };
    const docCond = {
      resourceTypes: ["main_frame", "sub_frame"]
    };
    if (state.allowedDomains.length > 0) {
      scriptCond.excludedInitiatorDomains = state.allowedDomains;
      docCond.excludedRequestDomains = state.allowedDomains;
      docCond.excludedInitiatorDomains = state.allowedDomains;
    }

    rules.push(
      {
        id: RULE_IDS.GLOBAL_BLOCK_SCRIPTS,
        priority: 1,
        action: { type: "block" },
        condition: scriptCond
      },
      {
        id: RULE_IDS.GLOBAL_CSP_NO_JS,
        priority: 1,
        action: {
          type: "modifyHeaders",
          responseHeaders: [
            {
              header: "Content-Security-Policy",
              operation: "append",
              value: "script-src 'none';"
            }
          ]
        },
        condition: docCond
      }
    );
  } else if (state.blockedDomains.length > 0) {
    rules.push(
      {
        id: RULE_IDS.SITE_BLOCK_SCRIPTS,
        priority: 2,
        action: { type: "block" },
        condition: {
          resourceTypes: ["script"],
          initiatorDomains: state.blockedDomains
        }
      },
      {
        id: RULE_IDS.SITE_CSP_NO_JS,
        priority: 2,
        action: {
          type: "modifyHeaders",
          responseHeaders: [
            {
              header: "Content-Security-Policy",
              operation: "append",
              value: "script-src 'none';"
            }
          ]
        },
        condition: {
          resourceTypes: ["main_frame", "sub_frame"],
          requestDomains: state.blockedDomains
        }
      }
    );
  }

  return rules;
}

async function applyContentSettingsBestEffort(state) {
  if (!chrome.contentSettings?.javascript) {
    return;
  }

  try {
    await chrome.contentSettings.javascript.clear({ scope: "incognito_session_only" });
    await chrome.contentSettings.javascript.set({
      primaryPattern: "<all_urls>",
      setting: state.sessionBlocked ? "block" : "allow",
      scope: "incognito_session_only"
    });

    const overrideDomains = state.sessionBlocked ? state.allowedDomains : state.blockedDomains;
    const overrideSetting = state.sessionBlocked ? "allow" : "block";
    for (const domain of overrideDomains) {
      await chrome.contentSettings.javascript.set({
        primaryPattern: `*://${domain}/*`,
        setting: overrideSetting,
        scope: "incognito_session_only"
      });
    }
  } catch {
    // Tor profiles in Brave may isolate contentSettings; DNR rules still enforce JS blocking.
  }
}

async function syncProtection() {
  if (!IN_INCOGNITO) {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ALL_RULE_IDS }).catch(() => {});
    await chrome.action.setBadgeText({ text: "" }).catch(() => {});
    return;
  }

  const state = await getSessionState();
  const addRules = buildDnrRules(state);

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: ALL_RULE_IDS,
    addRules
  });

  await applyContentSettingsBestEffort(state);

  await chrome.action.setBadgeText({ text: state.sessionBlocked ? "OFF" : "ON" });
  await chrome.action.setBadgeBackgroundColor({
    color: state.sessionBlocked ? "#dc2626" : "#16a34a"
  });
}

function extractHostname(rawUrl) {
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isDomainBlocked(hostname, state) {
  if (!hostname) {
    return state.sessionBlocked;
  }
  if (state.sessionBlocked) {
    return !state.allowedDomains.includes(hostname);
  }
  return state.blockedDomains.includes(hostname);
}

chrome.runtime.onInstalled.addListener(() => {
  enqueueSync(syncProtection).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  enqueueSync(syncProtection).catch(() => {});
});

chrome.windows.onCreated.addListener(() => {
  if (IN_INCOGNITO) {
    enqueueSync(syncProtection).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === "getState") {
      const state = await getSessionState();
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const hostname = IN_INCOGNITO ? extractHostname(activeTab?.url) : null;
      const siteBlocked = hostname ? isDomainBlocked(hostname, state) : null;

      return {
        inIncognitoContext: IN_INCOGNITO,
        autoBlock: state.autoBlock,
        sessionBlocked: state.sessionBlocked,
        hostname,
        siteBlocked,
        overrideCount: state.sessionBlocked ? state.allowedDomains.length : state.blockedDomains.length
      };
    }

    if (message?.type === "setAutoBlock") {
      const enabled = Boolean(message.enabled);
      await chrome.storage.local.set({ [STORAGE_KEYS.AUTO_BLOCK]: enabled });
      if (IN_INCOGNITO && enabled) {
        await chrome.storage.session.set({ [STORAGE_KEYS.SESSION_BLOCKED]: true });
        await enqueueSync(syncProtection);
      }
      return { ok: true };
    }

    if (!IN_INCOGNITO) {
      return { ok: false, reason: "regular_window" };
    }

    if (message?.type === "toggleSession") {
      const state = await getSessionState();
      await chrome.storage.session.set({
        [STORAGE_KEYS.SESSION_BLOCKED]: !state.sessionBlocked
      });
      await enqueueSync(syncProtection);
      return { ok: true };
    }

    if (message?.type === "toggleSite") {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const hostname = extractHostname(activeTab?.url);
      if (!hostname) {
        return { ok: false, reason: "invalid_site" };
      }

      const state = await getSessionState();
      if (state.sessionBlocked) {
        const nextAllowed = state.allowedDomains.includes(hostname)
          ? state.allowedDomains.filter((d) => d !== hostname)
          : [...state.allowedDomains, hostname];
        await chrome.storage.session.set({ [STORAGE_KEYS.ALLOWED_DOMAINS]: nextAllowed });
      } else {
        const nextBlocked = state.blockedDomains.includes(hostname)
          ? state.blockedDomains.filter((d) => d !== hostname)
          : [...state.blockedDomains, hostname];
        await chrome.storage.session.set({ [STORAGE_KEYS.BLOCKED_DOMAINS]: nextBlocked });
      }

      await enqueueSync(syncProtection);
      return { ok: true };
    }

    if (message?.type === "resetOverrides") {
      await chrome.storage.session.set({
        [STORAGE_KEYS.ALLOWED_DOMAINS]: [],
        [STORAGE_KEYS.BLOCKED_DOMAINS]: []
      });
      await enqueueSync(syncProtection);
      return { ok: true };
    }

    return { ok: false, reason: "unknown_message" };
  })()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, reason: err?.message || "error" }));

  return true;
});

// Ensure DNR rules are applied as soon as the split incognito/Tor worker spins up.
enqueueSync(syncProtection).catch(() => {});

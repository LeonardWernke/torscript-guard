const IN_INCOGNITO = Boolean(chrome.extension?.inIncognitoContext);

const STORAGE_KEYS = {
  AUTO_BLOCK: "autoBlock",
  CONTEXT_PREFIX: "ctx:"
};

const LEGACY_RULE_IDS = [1, 2, 3, 4];
const RULE_OFFSETS = {
  BLOCK_SCRIPTS: 1,
  MAIN_FRAME_CSP: 2,
  SUB_FRAME_CSP: 3,
  SUB_FRAME_INIT_CSP: 4
};

let syncQueue = Promise.resolve();
let activeContextKey = null;

function enqueueSync(fn) {
  syncQueue = syncQueue.then(fn, fn);
  return syncQueue;
}

function getRuleIdsForBase(ruleBase) {
  return [
    ruleBase + RULE_OFFSETS.BLOCK_SCRIPTS,
    ruleBase + RULE_OFFSETS.MAIN_FRAME_CSP,
    ruleBase + RULE_OFFSETS.SUB_FRAME_CSP,
    ruleBase + RULE_OFFSETS.SUB_FRAME_INIT_CSP
  ];
}

function isValidDnrDomain(domain) {
  return typeof domain === "string" && domain.length > 0 && /^[a-z0-9.-]+$/.test(domain) && !domain.startsWith(".") && !domain.endsWith(".");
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

function domainMatchesList(hostname, list) {
  return list.some((d) => d === hostname || hostname.endsWith(`.${d}`));
}

function isDomainBlocked(hostname, state) {
  if (!hostname) {
    return state.sessionBlocked;
  }
  if (state.sessionBlocked) {
    return !domainMatchesList(hostname, state.allowedDomains);
  }
  return domainMatchesList(hostname, state.blockedDomains);
}

async function getAutoBlock() {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.AUTO_BLOCK]: true });
  return Boolean(data[STORAGE_KEYS.AUTO_BLOCK]);
}

function isAllowedIncognito() {
  return new Promise((resolve) => {
    if (!chrome.extension?.isAllowedIncognitoAccess) {
      resolve(false);
      return;
    }
    chrome.extension.isAllowedIncognitoAccess((allowed) => resolve(Boolean(allowed)));
  });
}

function allocateRuleBase(usedRuleIds) {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const slot = (crypto.getRandomValues(new Uint32Array(1))[0] % 1000000) + 100;
    const candidate = slot * 10;
    const ids = getRuleIdsForBase(candidate);
    if (ids.every((id) => !usedRuleIds.has(id))) {
      return candidate;
    }
  }
  let fallback = 1000;
  while (getRuleIdsForBase(fallback).some((id) => usedRuleIds.has(id))) {
    fallback += 10;
  }
  return fallback;
}

async function loadContextEntry(createIfMissing = true) {
  const autoBlock = await getAutoBlock();
  if (!IN_INCOGNITO) {
    return {
      inIncognitoContext: false,
      autoBlock,
      ctxKey: null,
      ruleBase: null,
      windowIds: [],
      sessionBlocked: false,
      allowedDomains: [],
      blockedDomains: [],
      reloadedTabIds: []
    };
  }

  const [windows, allSession, existingRules] = await Promise.all([
    chrome.windows.getAll(),
    chrome.storage.session.get(null),
    chrome.declarativeNetRequest.getSessionRules()
  ]);

  const currentWindowIds = windows.map((w) => w.id).filter((id) => Number.isInteger(id));
  const currentWindowSet = new Set(currentWindowIds);

  let matchedKey = null;
  let matchedEntry = null;
  const usedRuleIds = new Set(existingRules.map((r) => r.id));

  for (const [key, value] of Object.entries(allSession)) {
    if (!key.startsWith(STORAGE_KEYS.CONTEXT_PREFIX) || !value || typeof value !== "object") {
      continue;
    }
    if (Number.isInteger(value.ruleBase)) {
      for (const id of getRuleIdsForBase(value.ruleBase)) {
        usedRuleIds.add(id);
      }
    }
    const entryWindowIds = Array.isArray(value.windowIds) ? value.windowIds : [];
    const sharesWindow = entryWindowIds.some((id) => currentWindowSet.has(id));
    if (key === activeContextKey || sharesWindow) {
      matchedKey = key;
      matchedEntry = value;
    }
  }

  if (!matchedEntry) {
    if (!createIfMissing || currentWindowIds.length === 0) {
      return null;
    }
    const ruleBase = allocateRuleBase(usedRuleIds);
    matchedKey = `${STORAGE_KEYS.CONTEXT_PREFIX}${ruleBase}`;
    matchedEntry = {
      ruleBase,
      windowIds: currentWindowIds,
      sessionBlocked: autoBlock,
      allowedDomains: [],
      blockedDomains: [],
      reloadedTabIds: []
    };
    await chrome.storage.session.set({ [matchedKey]: matchedEntry });
  } else {
    const prevIds = Array.isArray(matchedEntry.windowIds) ? matchedEntry.windowIds : [];
    const mergedChanged =
      prevIds.length !== currentWindowIds.length ||
      currentWindowIds.some((id, idx) => prevIds[idx] !== id);
    if (mergedChanged) {
      matchedEntry = { ...matchedEntry, windowIds: currentWindowIds };
      await chrome.storage.session.set({ [matchedKey]: matchedEntry });
    }
  }

  activeContextKey = matchedKey;

  return {
    inIncognitoContext: true,
    autoBlock,
    ctxKey: matchedKey,
    ruleBase: matchedEntry.ruleBase,
    windowIds: currentWindowIds,
    sessionBlocked: Boolean(matchedEntry.sessionBlocked),
    allowedDomains: Array.isArray(matchedEntry.allowedDomains) ? matchedEntry.allowedDomains : [],
    blockedDomains: Array.isArray(matchedEntry.blockedDomains) ? matchedEntry.blockedDomains : [],
    reloadedTabIds: Array.isArray(matchedEntry.reloadedTabIds) ? matchedEntry.reloadedTabIds : []
  };
}

async function saveContextPatch(ctxKey, patch) {
  const data = await chrome.storage.session.get(ctxKey);
  const current = data[ctxKey];
  if (!current) {
    return;
  }
  await chrome.storage.session.set({
    [ctxKey]: { ...current, ...patch }
  });
}

function normalizeRuleForCompare(rule) {
  const cond = rule.condition || {};
  const sortList = (arr) => (Array.isArray(arr) ? [...arr].sort((a, b) => (a > b ? 1 : a < b ? -1 : 0)) : undefined);
  return JSON.stringify({
    id: rule.id,
    priority: rule.priority,
    action: rule.action,
    condition: {
      resourceTypes: sortList(cond.resourceTypes),
      tabIds: sortList(cond.tabIds),
      initiatorDomains: sortList(cond.initiatorDomains),
      excludedInitiatorDomains: sortList(cond.excludedInitiatorDomains),
      requestDomains: sortList(cond.requestDomains),
      excludedRequestDomains: sortList(cond.excludedRequestDomains)
    }
  });
}

function areDnrRulesEqual(existingRules, desiredRules) {
  if (existingRules.length !== desiredRules.length) {
    return false;
  }
  const left = existingRules.map(normalizeRuleForCompare).sort();
  const right = desiredRules.map(normalizeRuleForCompare).sort();
  return left.every((val, idx) => val === right[idx]);
}

function buildDnrRules(state, tabIds) {
  if (!tabIds.length || !Number.isInteger(state.ruleBase)) {
    return [];
  }

  const rules = [];
  const cspHeaderAction = {
    type: "modifyHeaders",
    responseHeaders: [
      {
        header: "Content-Security-Policy",
        operation: "append",
        value: "script-src 'none';"
      }
    ]
  };

  if (state.sessionBlocked) {
    const allowed = state.allowedDomains.filter(isValidDnrDomain);
    const scriptCond = {
      resourceTypes: ["script"],
      tabIds
    };
    const mainFrameCond = {
      resourceTypes: ["main_frame"],
      tabIds
    };
    const subFrameCond = {
      resourceTypes: ["sub_frame"],
      tabIds
    };

    if (allowed.length > 0) {
      scriptCond.excludedInitiatorDomains = allowed;
      mainFrameCond.excludedRequestDomains = allowed;
      subFrameCond.excludedRequestDomains = allowed;
      subFrameCond.excludedInitiatorDomains = allowed;
    }

    rules.push(
      {
        id: state.ruleBase + RULE_OFFSETS.BLOCK_SCRIPTS,
        priority: 1,
        action: { type: "block" },
        condition: scriptCond
      },
      {
        id: state.ruleBase + RULE_OFFSETS.MAIN_FRAME_CSP,
        priority: 1,
        action: cspHeaderAction,
        condition: mainFrameCond
      },
      {
        id: state.ruleBase + RULE_OFFSETS.SUB_FRAME_CSP,
        priority: 1,
        action: cspHeaderAction,
        condition: subFrameCond
      }
    );
  } else {
    const blocked = state.blockedDomains.filter(isValidDnrDomain);
    if (blocked.length > 0) {
      rules.push(
        {
          id: state.ruleBase + RULE_OFFSETS.BLOCK_SCRIPTS,
          priority: 2,
          action: { type: "block" },
          condition: {
            resourceTypes: ["script"],
            tabIds,
            initiatorDomains: blocked
          }
        },
        {
          id: state.ruleBase + RULE_OFFSETS.MAIN_FRAME_CSP,
          priority: 2,
          action: cspHeaderAction,
          condition: {
            resourceTypes: ["main_frame"],
            tabIds,
            requestDomains: blocked
          }
        },
        {
          id: state.ruleBase + RULE_OFFSETS.SUB_FRAME_CSP,
          priority: 2,
          action: cspHeaderAction,
          condition: {
            resourceTypes: ["sub_frame"],
            tabIds,
            requestDomains: blocked
          }
        },
        {
          id: state.ruleBase + RULE_OFFSETS.SUB_FRAME_INIT_CSP,
          priority: 2,
          action: cspHeaderAction,
          condition: {
            resourceTypes: ["sub_frame"],
            tabIds,
            initiatorDomains: blocked
          }
        }
      );
    }
  }

  return rules;
}

async function clearLegacyStateBestEffort() {
  // Remove global v1.1.0 DNR rules (which lacked tabIds) and any stale v1.0/v1.1 contentSettings.
  try {
    const existing = await chrome.declarativeNetRequest.getSessionRules();
    const staleIds = existing
      .filter((r) => LEGACY_RULE_IDS.includes(r.id) && !Array.isArray(r.condition?.tabIds))
      .map((r) => r.id);
    if (staleIds.length > 0) {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: staleIds });
    }
  } catch {
    // Ignore DNR cleanup failures.
  }

  try {
    await chrome.contentSettings?.javascript?.clear?.({ scope: "incognito_session_only" });
  } catch {
    // Ignore when no standard incognito window is open or Tor isolates contentSettings.
  }
}

async function updateTabBadges(tabs, state) {
  await Promise.all(
    tabs.map(async (tab) => {
      if (!Number.isInteger(tab.id)) {
        return;
      }
      if (!IN_INCOGNITO) {
        await chrome.action.setBadgeText({ text: "", tabId: tab.id }).catch(() => {});
        return;
      }
      const hostname = extractHostname(tab.pendingUrl || tab.url);
      const blocked = isDomainBlocked(hostname, state);
      await Promise.all([
        chrome.action.setBadgeText({ text: blocked ? "OFF" : "ON", tabId: tab.id }).catch(() => {}),
        chrome.action.setBadgeBackgroundColor({
          color: blocked ? "#dc2626" : "#16a34a",
          tabId: tab.id
        }).catch(() => {})
      ]);
    })
  );
}

async function syncProtection() {
  if (!IN_INCOGNITO) {
    // Never touch DNR rules globally or set a global badge; keep regular tabs clean.
    await clearLegacyStateBestEffort();
    const regTabs = await chrome.tabs.query({});
    await updateTabBadges(regTabs, null);
    return;
  }

  const state = await loadContextEntry(true);
  if (!state) {
    return;
  }

  const [tabs, existingRules] = await Promise.all([
    chrome.tabs.query({}),
    chrome.declarativeNetRequest.getSessionRules()
  ]);

  const tabIds = tabs.map((t) => t.id).filter((id) => Number.isInteger(id) && id > 0);
  const myRuleIds = getRuleIdsForBase(state.ruleBase);
  const myRuleIdSet = new Set(myRuleIds);

  const existingContextRules = existingRules.filter((r) => myRuleIdSet.has(r.id));
  const previouslyCoveredTabs = new Set(
    existingContextRules.flatMap((r) => (Array.isArray(r.condition?.tabIds) ? r.condition.tabIds : []))
  );

  const addRules = buildDnrRules(state, tabIds);
  const rulesChanged = !areDnrRulesEqual(existingContextRules, addRules);

  if (rulesChanged) {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: myRuleIds,
      addRules
    });
  }

  await updateTabBadges(tabs, state);

  const liveTabSet = new Set(tabIds);
  const prunedReloaded = state.reloadedTabIds.filter((id) => liveTabSet.has(id));
  let reloadedChanged = prunedReloaded.length !== state.reloadedTabIds.length;

  // If a brand-new tab started loading a blocked HTTP/HTTPS page before its tabId reached DNR,
  // reload it once now that DNR covers it so the initial navigation cannot leak JS.
  if (addRules.length > 0) {
    const reloadedSet = new Set(prunedReloaded);

    for (const tab of tabs) {
      if (!Number.isInteger(tab.id) || previouslyCoveredTabs.has(tab.id) || reloadedSet.has(tab.id)) {
        continue;
      }
      const hostname = extractHostname(tab.pendingUrl || tab.url);
      if (!hostname || !isDomainBlocked(hostname, state)) {
        continue;
      }
      reloadedSet.add(tab.id);
      reloadedChanged = true;
      chrome.tabs.reload(tab.id, { bypassCache: true }).catch(() => {});
    }

    if (reloadedChanged) {
      await saveContextPatch(state.ctxKey, {
        reloadedTabIds: Array.from(reloadedSet)
      });
    }
  } else if (reloadedChanged) {
    await saveContextPatch(state.ctxKey, { reloadedTabIds: prunedReloaded });
  }
}

async function cleanupClosedWindow(removedWindowId) {
  if (!IN_INCOGNITO) {
    return;
  }

  const [remainingWindows, allSession] = await Promise.all([
    chrome.windows.getAll(),
    chrome.storage.session.get(null)
  ]);

  if (remainingWindows.length > 0) {
    await syncProtection();
    return;
  }

  const keysToRemove = [];
  const ruleIdsToRemove = [];

  for (const [key, value] of Object.entries(allSession)) {
    if (!key.startsWith(STORAGE_KEYS.CONTEXT_PREFIX) || !value || typeof value !== "object") {
      continue;
    }
    const entryWindowIds = Array.isArray(value.windowIds) ? value.windowIds : [];
    if (key === activeContextKey || entryWindowIds.includes(removedWindowId)) {
      keysToRemove.push(key);
      if (Number.isInteger(value.ruleBase)) {
        ruleIdsToRemove.push(...getRuleIdsForBase(value.ruleBase));
      }
    }
  }

  activeContextKey = null;

  if (ruleIdsToRemove.length > 0) {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIdsToRemove }).catch(() => {});
  }
  if (keysToRemove.length > 0) {
    await chrome.storage.session.remove(keysToRemove).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(() => {
  enqueueSync(syncProtection).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  enqueueSync(syncProtection).catch(() => {});
});

if (IN_INCOGNITO) {
  chrome.windows.onCreated.addListener(() => {
    enqueueSync(syncProtection).catch(() => {});
  });

  chrome.windows.onRemoved.addListener((windowId) => {
    enqueueSync(() => cleanupClosedWindow(windowId)).catch(() => {});
  });

  chrome.tabs.onCreated.addListener(() => {
    enqueueSync(syncProtection).catch(() => {});
  });

  chrome.tabs.onRemoved.addListener(() => {
    enqueueSync(syncProtection).catch(() => {});
  });

  chrome.tabs.onReplaced.addListener(() => {
    enqueueSync(syncProtection).catch(() => {});
  });

  chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (changeInfo.url || changeInfo.status === "loading") {
      enqueueSync(syncProtection).catch(() => {});
    }
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === "getState") {
      if (!IN_INCOGNITO) {
        const [autoBlock, allowedIncognito] = await Promise.all([
          getAutoBlock(),
          isAllowedIncognito()
        ]);
        return {
          inIncognitoContext: false,
          allowedIncognito,
          autoBlock,
          sessionBlocked: false,
          hostname: null,
          siteBlocked: null,
          overrideCount: 0
        };
      }

      const state = await loadContextEntry(true);
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const hostname = extractHostname(activeTab?.pendingUrl || activeTab?.url);
      const siteBlocked = hostname ? isDomainBlocked(hostname, state) : null;

      return {
        inIncognitoContext: true,
        allowedIncognito: true,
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
        const state = await loadContextEntry(true);
        if (state) {
          await saveContextPatch(state.ctxKey, { sessionBlocked: true });
          await enqueueSync(syncProtection);
        }
      }
      return { ok: true };
    }

    if (!IN_INCOGNITO) {
      return { ok: false, reason: "regular_window" };
    }

    if (message?.type === "toggleSession") {
      const state = await loadContextEntry(true);
      if (!state) {
        return { ok: false, reason: "no_window" };
      }
      await saveContextPatch(state.ctxKey, { sessionBlocked: !state.sessionBlocked });
      await enqueueSync(syncProtection);
      return { ok: true };
    }

    if (message?.type === "toggleSite") {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const hostname = extractHostname(activeTab?.pendingUrl || activeTab?.url);
      if (!hostname) {
        return { ok: false, reason: "invalid_site" };
      }

      const state = await loadContextEntry(true);
      if (!state) {
        return { ok: false, reason: "no_window" };
      }

      if (state.sessionBlocked) {
        const nextAllowed = domainMatchesList(hostname, state.allowedDomains)
          ? state.allowedDomains.filter((d) => d !== hostname && !hostname.endsWith(`.${d}`))
          : [...state.allowedDomains, hostname];
        await saveContextPatch(state.ctxKey, { allowedDomains: nextAllowed });
      } else {
        const nextBlocked = domainMatchesList(hostname, state.blockedDomains)
          ? state.blockedDomains.filter((d) => d !== hostname && !hostname.endsWith(`.${d}`))
          : [...state.blockedDomains, hostname];
        await saveContextPatch(state.ctxKey, { blockedDomains: nextBlocked });
      }

      await enqueueSync(syncProtection);
      return { ok: true };
    }

    if (message?.type === "resetOverrides") {
      const state = await loadContextEntry(true);
      if (!state) {
        return { ok: false, reason: "no_window" };
      }
      await saveContextPatch(state.ctxKey, {
        allowedDomains: [],
        blockedDomains: []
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

enqueueSync(syncProtection).catch(() => {});

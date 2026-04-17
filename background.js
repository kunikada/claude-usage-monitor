const SETTINGS_DEFAULTS = {
  SLACK_WEBHOOK: "",
  CHECK_INTERVAL_MINUTES: 10,
};

const ALARM_NAME = "claude_usage_monitor_alarm";
const CLAUDE_URL_PATTERNS = ["https://claude.ai/*", "https://*.claude.ai/*"];
const DEBUG = true;

if (DEBUG) console.log("[Claude Monitor][bg] service worker loaded:", new Date().toISOString());

function getSettings() {
  return chrome.storage.sync.get(SETTINGS_DEFAULTS);
}

function normalizeCheckIntervalMinutes(raw) {
  const value = Number(raw.CHECK_INTERVAL_MINUTES);
  if (!Number.isInteger(value) || value <= 0) return SETTINGS_DEFAULTS.CHECK_INTERVAL_MINUTES;
  return value;
}

async function scheduleAlarmFromSettings() {
  const settings = await getSettings();
  const checkIntervalMinutes = normalizeCheckIntervalMinutes(settings);

  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    periodInMinutes: checkIntervalMinutes,
  });
  if (DEBUG) console.log("[Claude Monitor][bg] alarm scheduled:", checkIntervalMinutes, "min");
}

async function ensureAlarmFromSettings() {
  const settings = await getSettings();
  const checkIntervalMinutes = normalizeCheckIntervalMinutes(settings);
  const alarm = await chrome.alarms.get(ALARM_NAME);
  if (!alarm) {
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: checkIntervalMinutes });
    if (DEBUG) console.log("[Claude Monitor][bg] alarm created (missing):", checkIntervalMinutes, "min");
    return;
  }

  const current = Number(alarm.periodInMinutes || 0);
  if (Math.abs(current - checkIntervalMinutes) > 1e-9) {
    await chrome.alarms.clear(ALARM_NAME);
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: checkIntervalMinutes });
    if (DEBUG) console.log("[Claude Monitor][bg] alarm recreated (period changed):", checkIntervalMinutes, "min");
    return;
  }

  if (DEBUG) console.log("[Claude Monitor][bg] alarm already healthy:", current, "min");
}

async function postSlackMessage(text) {
  const { SLACK_WEBHOOK } = await getSettings();

  if (!SLACK_WEBHOOK || !SLACK_WEBHOOK.startsWith("https://hooks.slack.com/services/")) {
    throw new Error("Slack Webhook URL が未設定です");
  }

  const res = await fetch(SLACK_WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

  if (!res.ok) {
    throw new Error(`Slack通知に失敗しました (HTTP ${res.status})`);
  }
}

function pickTargetTab(tabs) {
  if (!tabs.length) return null;
  const activeTab = tabs.find((tab) => tab.active && tab.lastFocusedWindow);
  return activeTab || tabs[0];
}

async function ensureContentScriptReady(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "PING_CLAUDE_MONITOR" });
    return;
  } catch (_err) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"],
    });
  }

  await chrome.tabs.sendMessage(tabId, { type: "PING_CLAUDE_MONITOR" });
}

async function runUsageCheckOnClaudeTab(options = {}) {
  const { mode = "periodic", force = false } = options;

  const tabs = await chrome.tabs.query({ url: CLAUDE_URL_PATTERNS });
  if (DEBUG) console.log("[Claude Monitor][bg] tabs matched:", tabs.map((t) => t.url));

  const target = pickTargetTab(tabs);
  if (!target || typeof target.id !== "number") {
    return { ok: false, error: "Claude.aiのタブを開いてください" };
  }

  if (DEBUG) console.log("[Claude Monitor][bg] target:", target.id, target.url);
  await ensureContentScriptReady(target.id);

  if (mode === "test") {
    const result = await chrome.tabs.sendMessage(target.id, {
      type: "RUN_USAGE_CHECK_AND_NOTIFY_TEST",
    });

    if (!result || !result.ok) {
      return {
        ok: false,
        error:
          result?.error ||
          "Claudeタブから応答がありません。Claude.aiを再読み込みして再試行してください",
      };
    }

    return { ok: true };
  }

  const result = await chrome.tabs.sendMessage(target.id, {
    type: "RUN_USAGE_CHECK",
    force,
  });

  return (
    result || {
      ok: false,
      error: "Claudeタブから応答がありません。Claude.aiを再読み込みして再試行してください",
    }
  );
}

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onInstalled.addListener(() => {
  scheduleAlarmFromSettings().catch((e) => {
    console.error("[Claude Monitor] アラーム初期化失敗:", e);
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarmFromSettings().catch((e) => {
    console.error("[Claude Monitor] アラーム再開失敗:", e);
  });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  if (DEBUG) console.log("[Claude Monitor][bg] alarm fired:", alarm.name, new Date().toISOString());
  runUsageCheckOnClaudeTab({ mode: "periodic" }).catch((e) => {
    console.error("[Claude Monitor] 定期チェック失敗:", e);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;
  if (!tab.url || !/^https:\/\/([^.]+\.)*claude\.ai(?:\/|$)/.test(tab.url)) return;

  ensureContentScriptReady(tabId)
    .then(() => runUsageCheckOnClaudeTab({ mode: "periodic" }))
    .catch((e) => {
      console.error("[Claude Monitor] ページ読込時チェック失敗:", e);
    });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  if (!changes.CHECK_INTERVAL_MINUTES) return;

  ensureAlarmFromSettings().catch((e) => {
    console.error("[Claude Monitor] アラーム更新失敗:", e);
  });
});

// Service worker が再起動しても必ずアラーム存在を補正する
ensureAlarmFromSettings().catch((e) => {
  console.error("[Claude Monitor] アラーム確認失敗:", e);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const type = msg?.type;
  if (DEBUG) console.log("[Claude Monitor][bg] onMessage:", type);

  if (type === "PING_BACKGROUND") {
    sendResponse({ ok: true, ts: Date.now() });
    return;
  }

  if (type === "NOTIFY_SLACK") {
    const text =
      `⚠️ Claude ${msg.label}の使用量が *${msg.utilization}%* に達しました。\n` +
      `リセット時刻: ${msg.resetsAt}`;

    postSlackMessage(text).catch((e) => console.error("[Claude Monitor] Slack通知失敗:", e));
    return;
  }

  if (type === "NOTIFY_SLACK_TEXT") {
    postSlackMessage(msg.text)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => {
        console.error("[Claude Monitor] Slack通知失敗:", e);
        sendResponse({ ok: false, error: e?.message || "Slack通知に失敗しました" });
      });
    return true;
  }

  if (type !== "RUN_CHECK_AND_NOTIFY_NOW") return;

  if (DEBUG) console.log("[Claude Monitor][bg] RUN_CHECK_AND_NOTIFY_NOW start");

  let responded = false;
  const safeSendResponse = (payload) => {
    if (responded) return;
    responded = true;
    if (DEBUG) console.log("[Claude Monitor][bg] RUN_CHECK_AND_NOTIFY_NOW response:", payload);
    sendResponse(payload);
  };

  const timeoutId = setTimeout(() => {
    safeSendResponse({
      ok: false,
      error: "バックグラウンド処理がタイムアウトしました。Claude.aiタブを再読み込みして再試行してください",
    });
  }, 15000);

  (async () => {
    try {
      const result = await runUsageCheckOnClaudeTab({ mode: "test", force: true });
      safeSendResponse(
        result || {
          ok: false,
          error: "使用量チェック結果の取得に失敗しました。Claude.aiタブを再読み込みしてください",
        }
      );
    } catch (e) {
      console.error("[Claude Monitor] 即時チェック失敗:", e);
      safeSendResponse({ ok: false, error: e?.message || "即時チェックに失敗しました" });
    } finally {
      clearTimeout(timeoutId);
    }
  })();

  return true;
});

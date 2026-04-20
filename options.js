const SETTINGS_DEFAULTS = {
  SLACK_WEBHOOK: "",
  ORG_ID: "YOUR_ORG_ID",
  THRESHOLD: 90,
  CHECK_INTERVAL_MINUTES: 10,
  COOLDOWN_MINUTES: 120,
};

const form = document.getElementById("settings-form");
const status = document.getElementById("status");
const testNotifyButton = document.getElementById("testNotifyButton");
const cookieBadge = document.getElementById("cookieBadge");
const loginLink = document.getElementById("loginLink");
const DEBUG = true;

const fields = {
  slackWebhook: document.getElementById("slackWebhook"),
  orgId: document.getElementById("orgId"),
  threshold: document.getElementById("threshold"),
  checkInterval: document.getElementById("checkInterval"),
  cooldown: document.getElementById("cooldown"),
};

function showStatus(message, isError = false) {
  status.textContent = message;
  status.style.color = isError ? "#b91c1c" : "#065f46";
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      resolve(response);
    });
  });
}

async function checkCookieStatus() {
  try {
    const cookies = await chrome.cookies.getAll({ domain: "claude.ai" });
    if (cookies.length > 0) {
      cookieBadge.textContent = "ログイン済み";
      cookieBadge.className = "badge badge--ok";
      loginLink.hidden = true;
    } else {
      cookieBadge.textContent = "未ログイン";
      cookieBadge.className = "badge badge--error";
      loginLink.hidden = false;
    }
  } catch (e) {
    cookieBadge.textContent = "確認失敗";
    cookieBadge.className = "badge badge--error";
    loginLink.hidden = false;
  }
}

async function load() {
  const settings = await chrome.storage.sync.get(SETTINGS_DEFAULTS);

  fields.slackWebhook.value = settings.SLACK_WEBHOOK;
  fields.orgId.value = settings.ORG_ID;
  fields.threshold.value = settings.THRESHOLD;
  fields.checkInterval.value = settings.CHECK_INTERVAL_MINUTES;
  fields.cooldown.value = settings.COOLDOWN_MINUTES;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();

  const slackWebhook = fields.slackWebhook.value.trim();
  if (!slackWebhook.startsWith("https://hooks.slack.com/services/")) {
    showStatus("Slack Webhook URL の形式が不正です", true);
    return;
  }

  const orgId = fields.orgId.value.trim();
  const threshold = Number(fields.threshold.value);
  const checkIntervalMinutes = Number(fields.checkInterval.value);
  const cooldownMinutes = Number(fields.cooldown.value);

  if (!orgId) {
    showStatus("組織ID を入力してください", true);
    return;
  }

  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
    showStatus("しきい値は1〜100の整数で入力してください", true);
    return;
  }

  if (!Number.isInteger(checkIntervalMinutes) || checkIntervalMinutes < 1) {
    showStatus("チェック間隔は1以上の整数で入力してください", true);
    return;
  }

  if (!Number.isInteger(cooldownMinutes) || cooldownMinutes < 0) {
    showStatus("再通知待機時間は0以上の整数で入力してください", true);
    return;
  }

  await chrome.storage.sync.set({
    SLACK_WEBHOOK: slackWebhook,
    ORG_ID: orgId,
    THRESHOLD: threshold,
    CHECK_INTERVAL_MINUTES: checkIntervalMinutes,
    COOLDOWN_MINUTES: cooldownMinutes,
  });

  showStatus("保存しました");
  setTimeout(() => {
    status.textContent = "";
  }, 1500);
});

testNotifyButton.addEventListener("click", async () => {
  testNotifyButton.disabled = true;
  showStatus("Claude使用量を取得して通知しています...");

  try {
    if (DEBUG) console.log("[Claude Monitor][options] PING_BACKGROUND send");
    const ping = await sendRuntimeMessage({ type: "PING_BACKGROUND" });
    if (DEBUG) console.log("[Claude Monitor][options] PING_BACKGROUND response:", ping);

    if (DEBUG) console.log("[Claude Monitor][options] RUN_CHECK_AND_NOTIFY_NOW send");
    const result = await sendRuntimeMessage({ type: "RUN_CHECK_AND_NOTIFY_NOW" });
    if (DEBUG) console.log("[Claude Monitor][options] response:", result);
    if (!result) {
      if (DEBUG) console.error("[Claude Monitor][options] no response from background");
      showStatus(
        "バックグラウンドが空レスポンスを返しました。Service workerログを確認してください",
        true
      );
      return;
    }
    if (!result.ok) {
      showStatus(
        result?.error ||
          chrome.runtime.lastError?.message ||
          "通知に失敗しました（Claude.aiタブとログイン状態を確認してください）",
        true
      );
      return;
    }
    showStatus("通知しました");
  } catch (e) {
    console.error("[Claude Monitor][options] テスト通知失敗:", e);
    showStatus(e?.message || "テスト通知に失敗しました", true);
  } finally {
    testNotifyButton.disabled = false;
  }
});

Promise.all([
  load(),
  checkCookieStatus(),
]).catch((e) => {
  console.error("初期化失敗:", e);
  showStatus("設定の読み込みに失敗しました", true);
});

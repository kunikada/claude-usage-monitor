if (!globalThis.__CLAUDE_USAGE_MONITOR_CONTENT_LOADED__) {
  globalThis.__CLAUDE_USAGE_MONITOR_CONTENT_LOADED__ = true;

  const SETTINGS_DEFAULTS = {
    ORG_ID: "YOUR_ORG_ID",
    THRESHOLD: 90,
    CHECK_INTERVAL_MINUTES: 10,
    COOLDOWN_MINUTES: 120,
  };

  const CHECKS = [
    { key: "five_hour", label: "5時間制限" },
    { key: "seven_day", label: "7日間制限" },
  ];

  let config = {
    ORG_ID: SETTINGS_DEFAULTS.ORG_ID,
    THRESHOLD: SETTINGS_DEFAULTS.THRESHOLD,
    CHECK_INTERVAL_MS: SETTINGS_DEFAULTS.CHECK_INTERVAL_MINUTES * 60 * 1000,
    COOLDOWN_MS: SETTINGS_DEFAULTS.COOLDOWN_MINUTES * 60 * 1000,
  };
  let settingsReadyPromise;

  function normalizeSettings(raw) {
    const threshold = Number(raw.THRESHOLD);
    const checkIntervalMinutes = Number(raw.CHECK_INTERVAL_MINUTES);
    const cooldownMinutes = Number(raw.COOLDOWN_MINUTES);

    return {
      ORG_ID: (raw.ORG_ID || SETTINGS_DEFAULTS.ORG_ID).trim(),
      THRESHOLD: Number.isInteger(threshold)
        ? Math.min(100, Math.max(1, threshold))
        : SETTINGS_DEFAULTS.THRESHOLD,
      CHECK_INTERVAL_MS:
        Number.isInteger(checkIntervalMinutes) && checkIntervalMinutes > 0
          ? checkIntervalMinutes * 60 * 1000
          : SETTINGS_DEFAULTS.CHECK_INTERVAL_MINUTES * 60 * 1000,
      COOLDOWN_MS:
        Number.isInteger(cooldownMinutes) && cooldownMinutes >= 0
          ? cooldownMinutes * 60 * 1000
          : SETTINGS_DEFAULTS.COOLDOWN_MINUTES * 60 * 1000,
    };
  }

  async function loadSettings() {
    const stored = await chrome.storage.sync.get(SETTINGS_DEFAULTS);
    config = normalizeSettings(stored);
  }

  async function ensureSettingsReady() {
    if (!settingsReadyPromise) {
      settingsReadyPromise = loadSettings().catch((e) => {
        settingsReadyPromise = null;
        throw e;
      });
    }
    return settingsReadyPromise;
  }

  function formatTime(isoString) {
    if (!isoString) return "不明";
    return new Date(isoString).toLocaleString("ja-JP", {
      timeZone: "Asia/Tokyo",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  async function fetchUsage() {
    if (!config.ORG_ID || config.ORG_ID === SETTINGS_DEFAULTS.ORG_ID) {
      throw new Error("組織ID が未設定です。設定画面で正しい ORG_ID を保存してください");
    }

    const originCandidates = [location.origin, "https://claude.ai", "https://www.claude.ai"];
    const origins = [...new Set(originCandidates)];
    let lastError;

    for (const origin of origins) {
      try {
        const res = await fetch(`${origin}/api/organizations/${config.ORG_ID}/usage`, {
          credentials: "include",
        });
        if (!res.ok) {
          lastError = new Error(`${origin} で APIエラー (HTTP ${res.status})`);
          continue;
        }
        return res.json();
      } catch (e) {
        lastError = e;
      }
    }

    throw lastError || new Error("Claude使用量APIへのアクセスに失敗しました");
  }

  async function checkUsage(force = false) {
    await ensureSettingsReady();

    const lastCheck = parseInt(localStorage.getItem("claude_monitor_last_check") || "0", 10);
    if (!force && Date.now() - lastCheck < config.CHECK_INTERVAL_MS - 5000) {
      return { ok: true, skipped: true };
    }
    localStorage.setItem("claude_monitor_last_check", Date.now().toString());

    let data;
    try {
      data = await fetchUsage();
    } catch (e) {
      console.warn("[Claude Monitor] API取得失敗:", e);
      return { ok: false, error: e?.message || "Claudeの使用量取得に失敗しました" };
    }

    for (const { key, label } of CHECKS) {
      const item = data[key];
      if (!item || item.utilization < config.THRESHOLD) continue;

      const cooldownKey = `claude_monitor_notified_${key}`;
      const lastNotified = parseInt(localStorage.getItem(cooldownKey) || "0", 10);
      if (Date.now() - lastNotified < config.COOLDOWN_MS) continue;

      localStorage.setItem(cooldownKey, Date.now().toString());

      chrome.runtime.sendMessage({
        type: "NOTIFY_SLACK",
        label,
        utilization: item.utilization,
        resetsAt: formatTime(item.resets_at),
      });
    }

    return { ok: true };
  }

  async function runUsageCheckAndNotifyTest() {
    await ensureSettingsReady();

    let data;
    try {
      data = await fetchUsage();
    } catch (e) {
      console.warn("[Claude Monitor] テスト用API取得失敗:", e);
      return {
        ok: false,
        error:
          e?.message ||
          "Claudeの使用量取得に失敗しました（Claudeログイン状態と組織IDを確認してください）",
      };
    }

    const fiveHour = data.five_hour;
    const sevenDay = data.seven_day;
    const text =
      "🧪 Claude Usage Monitor テスト通知\n" +
      `5時間制限: ${fiveHour?.utilization ?? "不明"}% (リセット: ${formatTime(fiveHour?.resets_at)})\n` +
      `7日間制限: ${sevenDay?.utilization ?? "不明"}% (リセット: ${formatTime(sevenDay?.resets_at)})`;

    const notifyResult = await chrome.runtime.sendMessage({
      type: "NOTIFY_SLACK_TEXT",
      text,
    });
    if (!notifyResult || !notifyResult.ok) {
      return { ok: false, error: notifyResult?.error || "Slack通知に失敗しました" };
    }

    return { ok: true };
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    const targets = ["ORG_ID", "THRESHOLD", "CHECK_INTERVAL_MINUTES", "COOLDOWN_MINUTES"];
    if (!targets.some((key) => changes[key])) return;

    settingsReadyPromise = loadSettings().catch((e) => {
      settingsReadyPromise = null;
      throw e;
    });
    settingsReadyPromise.catch((e) => console.warn("[Claude Monitor] 設定再読込失敗:", e));
  });

  settingsReadyPromise = loadSettings().catch((e) => {
    settingsReadyPromise = null;
    throw e;
  });
  settingsReadyPromise.catch((e) => console.error("[Claude Monitor] 初期化失敗:", e));

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "PING_CLAUDE_MONITOR") {
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === "RUN_USAGE_CHECK") {
      checkUsage(Boolean(msg.force))
        .then((result) => sendResponse(result))
        .catch((e) => {
          console.error("[Claude Monitor] 定期チェック処理失敗:", e);
          sendResponse({ ok: false, error: "usage_check_failed" });
        });
      return true;
    }

    if (msg.type !== "RUN_USAGE_CHECK_AND_NOTIFY_TEST") return;

    runUsageCheckAndNotifyTest()
      .then((result) => sendResponse(result))
      .catch((e) => {
        console.error("[Claude Monitor] テスト通知処理失敗:", e);
        sendResponse({ ok: false, error: "テスト通知処理に失敗しました" });
      });

    return true;
  });
}

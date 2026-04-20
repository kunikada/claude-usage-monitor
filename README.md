# Claude Usage Monitor

Claude.aiの使用量を監視し、しきい値を超えたらSlackに通知するChrome拡張機能。

## 仕組み

バックグラウンド側のアラームで指定間隔ごとにチェックを起動し、Claude.aiタブ内で使用量APIを取得する。
以下の2つの制限を監視し、どちらかがしきい値を超えたらSlackに通知する。

- **5時間制限** (`five_hour`) — 短期の使用量
- **7日間制限** (`seven_day`) — 週次の使用量

同じ項目はクールダウン時間内に再通知しない。

## セットアップ

### 1. Slack Incoming Webhook URLを取得する

1. [Slack API](https://api.slack.com/apps) にアクセス
2. 「Create New App」→「From scratch」
3. 「Incoming Webhooks」を有効化
4. 「Add New Webhook to Workspace」でチャンネルを選択
5. 発行されたURLをコピー（`https://hooks.slack.com/services/...`）

### 2. Chromeに拡張機能を読み込む

1. このリポジトリの「Code → Download ZIP」でZIPをダウンロードして解凍する
2. Chromeで `chrome://extensions/` を開く
3. 右上の「デベロッパーモード」をONにする
4. 「パッケージ化されていない拡張機能を読み込む」をクリック
5. 解凍した `claude-usage-monitor` フォルダを選択

### 3. 設定ページを開いて入力する

1. Chromeツールバーの拡張機能アイコンから **Claude Usage Monitor** をクリック
2. ページ上部の **Claude ログイン状態** が「ログイン済み」になっていることを確認
   - 「未ログイン」の場合は表示されるリンクから claude.ai にログインする
3. 設定ページで以下を入力して保存
   - Slack Incoming Webhook URL
   - Claude 組織ID
   - 通知しきい値 (%)
   - チェック間隔 (分)
   - 再通知までの待機時間 (分)
4. 動作確認したい場合は、Claude.aiタブを開いた状態で
   `今すぐチェックして通知` ボタンを押す

## 設定ページの表示項目

### ログイン状態

設定ページ上部に **Claude ログイン状態** が表示される。

- **ログイン済み** — claude.ai のCookieが確認できた状態。通常通り使用できる
- **未ログイン** — Cookieが見つからない状態。表示されるリンクから claude.ai にログインする

## カスタマイズ項目

- `Slack Incoming Webhook URL`
  - 通知先チャンネル
- `組織ID`
  - Claudeの「設定」→「アカウント」タブに表示される組織ID
- `通知しきい値 (%)`
  - `1〜100`の整数。この値以上で通知
- `チェック間隔 (分)`
  - `1`以上の整数（分）。使用量取得の実行間隔
- `再通知までの待機時間 (分)`
  - `0`以上の整数（分）。同一項目の再通知を抑止する時間（`0`で抑止なし）

## ファイル構成

```
claude-usage-monitor/
├── manifest.json   拡張機能の設定
├── options.html    設定ページ
├── options.css     設定ページのスタイル
├── options.js      設定保存/読込
├── content.js      Claude usage API取得・判定（claude.aiのタブ内で動作）
└── background.js   定期実行制御（alarm）とSlack通知送信
```

## 注意事項

- Claude.aiのタブが開いている間のみ使用量チェックできる
- 複数タブを開いていても、チェックは設定間隔内で1回のみ実行される
- Claude.aiページを開いた直後は、定期チェックを待たずに即時チェックが実行される
- セッションが切れた場合（ログアウトなど）はAPIが失敗するが、エラーは出さず次回チェック時に自動リトライする
- 通知ボタンは、Claude.aiタブが開いていてログイン済みのときに利用できる

# bizfill

DM（ダイレクトメール）の QR コードから、**年配の事業主がスマホですぐ申し込める**申込フローを提供する Node.js ツールです。

会社名を入れる → 所在地の候補から選ぶ → **お店の電話で本人確認** → お名前だけ入力 → 確認 → 利用開始

- **入力は最小限**：DM から来た場合は会社名が入力済み。所在地・法人番号は検索結果から自動入力。担当者名・メール（任意）・プランのみ。
- **本人確認が終わるまで申込を確定できない**：画面だけでなくサーバー側でも `verified` 以外の確定を拒否します。
- **公開APIを差し替え可能**：国税庁 法人番号Web-API / gBizINFO / Google Places（複数を同時に使い、結果を統合）。
- **依存パッケージなし**：Node.js 20 以上だけで動きます。CLI としても、ライブラリとしても使えます。

| 電話確認の案内 | 確認中（画面の番号を電話機で押す） | 確認前は確定不可 | 利用開始 |
|---|---|---|---|
| ![](docs/screenshots/3-verify-guide.png) | ![](docs/screenshots/5-calling.png) | ![](docs/screenshots/4-confirm-locked.png) | ![](docs/screenshots/11-active.png) |

## すぐ試す

```bash
mkdir my-apply && cd my-apply
npx bizfill init          # bizfill.config.mjs / .env.example / prospects.json を作成
npx bizfill start         # http://localhost:3000/?dm=SAKURA01
```

既定はデモ設定です（架空データ・実際の電話はかかりません）。確認中の画面に「デモ用：電話機のボタン」が出るので、表示された4けたを押すと確認済みになります。
`/compare` に、所在地候補の取得方法と本人確認方式を比べる画面があります（担当者向け。`showCompare: false` で非表示）。

## CLI

| コマンド | 内容 |
|---|---|
| `bizfill init [dir] [--force]` | 設定ファイルの雛形を作る |
| `bizfill start [-p 3000] [--host 0.0.0.0]` | 申込サイトを起動 |
| `bizfill check` | 設定の確認（デモ設定が残っていないか等） |
| `bizfill dm-urls --base-url https://apply.example.jp [--json]` | DM印刷用：QR に載せる URL の一覧（CSV） |

共通：`-c, --config <file>`（既定 `./bizfill.config.mjs`）、`-e, --env <file>`（既定 `./.env`）、`--prospects <file>`

## 設定

秘密情報は `.env`（環境変数）に、それ以外は `bizfill.config.mjs` に書きます。

### 会社名検索（環境変数 `COMPANY_PROVIDERS`、カンマ区切り）

| 値 | API | 必要な設定 | 取れる情報 |
|---|---|---|---|
| `houjin` | 国税庁 法人番号システム Web-API | `HOUJIN_APP_ID` | 法人名・登記上の所在地・法人番号 |
| `gbiz` | gBizINFO API | `GBIZ_API_TOKEN`（`GBIZ_BASE_URL`） | 上記＋代表者名など |
| `places` | Google Places API (New) | `GOOGLE_PLACES_API_KEY` | 店舗の所在地・**公開電話番号**（個人店も） |
| `mock` | デモデータ | なし | 架空データ |

推奨は `COMPANY_PROVIDERS=houjin,places`。法人番号または名称＋住所で重複を統合し、電話番号を補います。1つの API が落ちても他の結果は表示します。
`houjin` を使うと、国税庁が求める出典表示が画面のフッターに自動で入ります。

### 店舗電話による本人確認（環境変数 `PHONE_VERIFIER`）

方式：**自動音声で店舗電話に発信し、画面に表示した4けたを電話機のボタンで押してもらう**（逆OTP）。
固定電話で使え、番号を聞き取って覚える必要がなく、留守番電話では完了しません。

| 値 | 必要な設定 |
|---|---|
| `mock` | なし（デモ。実際には発信しない） |
| `twilio` | `TWILIO_ACCOUNT_SID` `TWILIO_AUTH_TOKEN` `TWILIO_FROM_NUMBER` `PUBLIC_BASE_URL` |

- 発信先は **DM送付先リストの番号** か **公開情報（Places）の番号** だけ。利用者は変更できません。
- 公開番号が無い場合のみ利用者が番号を入力でき、電話確認後も `manual_review` となり、担当者の承認（下記 API）まで確定できません。
- 番号の有効時間10分・発信3回まで・誤入力3回で停止（`limits` で変更可）。1回の電話で判定は1回のみ。
- Twilio の Webhook（`/api/webhooks/twilio/gather`）は `X-Twilio-Signature` を検証します。

### bizfill.config.mjs

```js
export default {
  prospects: './prospects.json',          // 配列・JSONパス・(code) => prospect 関数
  branding: { appName: 'かんたんお申し込み', supportPhone: '0120-000-000', primaryColor: '#0b5cad', termsUrl: 'https://example.jp/terms' },
  plans: [{ id: 'standard', label: 'スタンダード', price: '月額 3,980円', default: true }],
  async onEvent(type, application) { /* 社内通知・CRM 連携など */ },
  provisioner: { steps: [...], async start(application, ctx) { /* ctx.step / ctx.complete / ctx.fail */ } },
  store: { get(key) {}, set(key, value, ttlMs) {} },   // 既定はメモリ（再起動で消える）
  basePath: '/apply',
  showCompare: false,
};
```

その他の環境変数：`PORT` `SUPPORT_PHONE` `ADMIN_TOKEN` `BIZFILL_PROSPECTS` `BIZFILL_BASE_PATH` `BIZFILL_TRUST_PROXY` `BIZFILL_SHOW_COMPARE` `BIZFILL_DEMO_STEP_MS`

### DM送付先リスト（prospects.json）

```json
{ "prospects": [
  { "code": "SAKURA01", "companyName": "さくら食堂", "corporateNumber": "1234567890123",
    "postalCode": "1300001", "address": "東京都墨田区…", "phone": "0312345678", "plan": "standard" }
] }
```

QR コードには推測しにくい `code` だけを載せ（`?dm=SAKURA01`）、URL に個人情報は含めません。

## ライブラリとして使う

```js
import express from 'express';
import { createBizfill, createHoujinProvider, createPlacesProvider, createTwilioVerifier } from 'bizfill';

const bizfill = createBizfill({
  basePath: '/apply',
  companyProviders: [
    createHoujinProvider({ appId: process.env.HOUJIN_APP_ID }),
    createPlacesProvider({ apiKey: process.env.GOOGLE_PLACES_API_KEY }),
  ],
  verifier: createTwilioVerifier({ /* ... */ }),
  prospects: async (code) => db.prospects.findByCode(code),
  store: myRedisStore,
  provisioner: myProvisioner,
  onEvent: (type, app) => slack.notify(`${type}: ${app.company.name}`),
});

const app = express();
app.use(bizfill.handler);          // /apply 以外は next() へ
app.listen(3000);
```

独自の会社名検索や電話確認は、次の形のオブジェクトを渡せば差し替えられます（型は `types/index.d.ts`）。

```js
const myProvider = { id: 'crm', label: '自社CRM', async search(q) { return [{ name, address, postalCode, corporateNumber, phone, source: 'crm' }]; } };
const myVerifier = { id: 'connect', label: 'Amazon Connect', async startCall({ to, appId, callToken, companyName }) { /* 発信し、押された番号を service.receiveDigits(appId, callToken, digits) に渡す */ } };
```

## 状態

| 本人確認 | 意味 | 確定 |
|---|---|---|
| `need_phone` / `not_started` | 未確認 | 不可 |
| `calling` | 発信中（画面に番号表示） | 不可 |
| `failed` / `expired` / `call_failed` | やり直し可能 | 不可 |
| `locked` | 回数上限。電話窓口へ | 不可 |
| `manual_review` | 担当者の照合待ち | 不可 |
| `verified` | 確認済み | **可** |

申込：`draft` → `provisioning` → `active`（失敗時 `error`）

## HTTP API

| メソッド | パス | 内容 |
|---|---|---|
| GET | `/api/config` | 画面設定・プラン |
| GET | `/api/dm/:code` | DM送付先の初期表示情報（電話は伏せ字） |
| GET | `/api/companies?q=` | 会社名検索 |
| POST | `/api/applications` | 申込作成 `{ candidateId, dmCode? }` |
| GET / PATCH | `/api/applications/:id` | 取得 / 担当者名・メール・プランの更新 |
| POST | `/api/applications/:id/phone` | 店舗電話の入力（公開番号が無い場合のみ） |
| POST | `/api/applications/:id/verification` | 確認電話の発信 |
| POST | `/api/applications/:id/submit` | 申込確定 `{ agreed: true }`（未確認は 409） |
| POST | `/api/webhooks/twilio/gather` | Twilio から押された番号を受け取る |
| GET | `/api/admin/applications/:id` | 担当者用：取得（`Authorization: Bearer $ADMIN_TOKEN`） |
| POST | `/api/admin/applications/:id/approve` | 担当者用：`manual_review` を承認 |
| POST | `/api/admin/applications/:id/provisioning` | 担当者用：外部ジョブから進捗を通知 `{ type: 'step'|'complete'|'fail', ... }` |

## 本番運用の前に

- `bizfill check` で警告が出ないこと（デモ設定・`ADMIN_TOKEN` 未設定など）。
- `store` を永続化された保存先に差し替える（既定のメモリ保存は再起動で消え、複数台構成では共有されません）。
- 各 API の利用申請と規約の確認（法人番号Web-API のアプリケーションID発行には時間がかかります）。
- 自動音声の発信元番号は、DM に記載した番号と同じにする（受け手が不審に思わないように）。
- HTTPS で公開する（Twilio Webhook のため）。リバースプロキシ配下なら `BIZFILL_TRUST_PROXY=true`。
- 料金・利用規約（雛形の金額はサンプル）。

## 開発・公開

```bash
npm test
npm start                         # デモ設定で起動
```

公開：`package.json` の `version` を上げて `git tag v0.1.0 && git push --tags` → GitHub Actions（`.github/workflows/release.yml`）が npm に公開します（リポジトリの Secrets に `NPM_TOKEN` が必要）。

## ライセンス

MIT

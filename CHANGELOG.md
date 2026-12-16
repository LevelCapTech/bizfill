# Changelog

## 0.1.0

- 初版。会社名検索（国税庁 法人番号Web-API / gBizINFO / Google Places / デモ）、候補選択、
  店舗電話による本人確認（自動音声＋画面の番号を電話機で押す方式・Twilio）、申込確認、
  プロビジョニング状況表示、方式の比較画面。
- CLI：`bizfill init` / `start` / `check` / `dm-urls`
- ライブラリ API：`createBizfill`（Express 等へのマウント・basePath 対応）、保存先・プロビジョナー・イベントの差し替え

#!/usr/bin/env node
// bizfill CLI
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createBizfill, loadConfigFile, loadEnvFile, loadProspects, resolveOptions } from '../src/index.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const HELP = `bizfill ${pkg.version} — DMのQRコードから使える事業主向け申込サイト

使い方:
  bizfill init [dir] [--force]          設定ファイルの雛形を作る（bizfill.config.mjs / .env.example / prospects.json）
  bizfill start [options]               申込サイトを起動する
  bizfill check [options]               設定を確認する（接続先・不足している設定）
  bizfill dm-urls --base-url <URL>      DM印刷用：QRコードに載せるURLの一覧を出す（CSV）

共通オプション:
  -c, --config <file>    設定ファイル（既定: ./bizfill.config.mjs か .js があれば読み込む）
  -e, --env <file>       .env ファイル（既定: ./.env があれば読み込む）
  -p, --port <n>         ポート（start。既定: $PORT または 3000）
      --host <host>      待ち受けアドレス（start）
      --prospects <file> DM送付先リスト（JSON）
      --json             dm-urls を JSON で出力
  -h, --help / -v, --version
`;

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string', short: 'c' }, env: { type: 'string', short: 'e' },
    port: { type: 'string', short: 'p' }, host: { type: 'string' },
    prospects: { type: 'string' }, 'base-url': { type: 'string' }, json: { type: 'boolean' },
    force: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  },
});
const [cmd = 'help', ...rest] = positionals;

async function loadAll() {
  const envFile = v.env ? path.resolve(v.env) : path.resolve('.env');
  if (v.env && !fs.existsSync(envFile)) throw new Error(`.env ファイルが見つかりません: ${envFile}`);
  loadEnvFile(envFile);
  const { config, file } = await loadConfigFile(v.config);
  if (v.prospects) config.prospects = v.prospects;
  return { config: { cwd: file ? path.dirname(file) : process.cwd(), ...config }, file };
}

const commands = {
  async init() {
    const dir = path.resolve(rest[0] || '.');
    fs.mkdirSync(dir, { recursive: true });
    for (const [src, dest] of [['bizfill.config.mjs', 'bizfill.config.mjs'], ['env.example', '.env.example'], ['prospects.json', 'prospects.json']]) {
      const to = path.join(dir, dest);
      if (fs.existsSync(to) && !v.force) { console.log(`  スキップ（既にあります）: ${dest}`); continue; }
      fs.copyFileSync(path.join(ROOT, 'templates', src), to);
      console.log(`  作成: ${dest}`);
    }
    console.log(`\n次の手順:\n  cd ${path.relative(process.cwd(), dir) || '.'}\n  cp .env.example .env   # APIキーなどを設定\n  npx bizfill start`);
  },

  async start() {
    const { config, file } = await loadAll();
    const app = createBizfill(config);
    const port = Number(v.port || process.env.PORT || 3000);
    await app.listen(port, v.host);
    const o = app.options;
    console.log(`bizfill ${pkg.version}`);
    if (file) console.log(`  設定ファイル: ${file}`);
    console.log(`  会社名検索: ${o.providers.map((p) => p.id).join(', ')} / 電話確認: ${o.verifier.id}`);
    if (o.verifier.demo) console.log('  ※デモモード：実際の電話はかかりません');
    console.log(`  申込画面: http://localhost:${port}${o.basePath}/`);
    if (o.showCompare) console.log(`  比較画面: http://localhost:${port}${o.basePath}/compare`);
  },

  async check() {
    const { config, file } = await loadAll();
    const o = resolveOptions(config);
    const warn = [];
    if (o.providers.some((p) => p.id === 'mock')) warn.push('会社名検索にデモデータ（mock）が含まれています');
    if (o.verifier.demo) warn.push('電話確認がデモ（mock）です。本番では PHONE_VERIFIER=twilio を設定してください');
    if (!o.prospects.length && typeof o.prospects !== 'function') warn.push('DM送付先リスト（prospects）がありません。QRコードからの自動入力は使えません');
    if (!o.adminToken) warn.push('ADMIN_TOKEN が未設定です（担当者承認・外部からの進捗通知APIが使えません）');
    console.log(`設定ファイル: ${file || '（なし・環境変数のみ）'}`);
    console.log(`会社名検索: ${o.providers.map((p) => `${p.id}（${p.label}）`).join(', ')}`);
    console.log(`電話確認:   ${o.verifier.id}（${o.verifier.label}）`);
    console.log(`DM送付先:   ${Array.isArray(o.prospects) ? `${o.prospects.length}件` : '関数'}`);
    console.log(`basePath:   ${o.basePath || '/'}`);
    for (const w of warn) console.log(`⚠ ${w}`);
    if (!warn.length) console.log('✓ 本番向けの設定です');
  },

  async 'dm-urls'() {
    const { config } = await loadAll();
    const base = (v['base-url'] || process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
    if (!base) throw new Error('--base-url を指定してください（例: https://apply.example.jp）');
    const list = loadProspects(config.prospects || process.env.BIZFILL_PROSPECTS || 'prospects.json', config.cwd);
    const rows = list.map((p) => ({ code: p.code, companyName: p.companyName, url: `${base}/?dm=${encodeURIComponent(p.code)}` }));
    if (v.json) return console.log(JSON.stringify(rows, null, 2));
    const csv = (s) => (/[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : s);
    console.log('code,companyName,url');
    for (const r of rows) console.log([r.code, r.companyName, r.url].map(csv).join(','));
  },

  help() { console.log(HELP); },
};

if (v.version) { console.log(pkg.version); process.exit(0); }
const run = v.help ? commands.help : commands[cmd];
if (!run) { console.error(`不明なコマンド: ${cmd}\n`); console.log(HELP); process.exit(1); }
run().catch((e) => { console.error(`エラー: ${e.message}`); process.exit(1); });

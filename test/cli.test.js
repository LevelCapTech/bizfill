import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'bizfill.js');
const run = (args, cwd) => execFileSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, COMPANY_PROVIDERS: '', PHONE_VERIFIER: '' } });

test('CLI: init で雛形を作り、check と dm-urls が動く', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bizfill-'));
  run(['init'], dir);
  for (const f of ['bizfill.config.mjs', '.env.example', 'prospects.json']) assert.ok(fs.existsSync(path.join(dir, f)), f);
  assert.match(run(['init'], dir), /スキップ/);
  const check = run(['check'], dir);
  assert.match(check, /bizfill\.config\.mjs/);
  assert.match(check, /DM送付先:\s+3件/);
  const csv = run(['dm-urls', '--base-url', 'https://apply.example.jp/'], dir).trim().split('\n');
  assert.equal(csv[0], 'code,companyName,url');
  assert.equal(csv[1], 'SAKURA01,さくら食堂,https://apply.example.jp/?dm=SAKURA01');
  assert.equal(JSON.parse(run(['dm-urls', '--json', '--base-url', 'https://a.jp'], dir)).length, 3);
});

test('CLI: --version と不明なコマンド', () => {
  assert.match(run(['--version']), /^\d+\.\d+\.\d+/);
  assert.throws(() => run(['nope']));
});

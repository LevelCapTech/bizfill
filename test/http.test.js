import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createBizfill, createSimulatedProvisioner } from '../src/index.js';

const ENV = { COMPANY_PROVIDERS: 'mock', PHONE_VERIFIER: 'mock' };
const prospects = [{ code: 'SAKURA01', companyName: 'さくら食堂', corporateNumber: '9999000000011', phone: '0399990011' }];
let server; let base;
before(async () => {
  server = await createBizfill({ prospects, provisioner: createSimulatedProvisioner({ stepMs: 20 }), adminToken: 'secret', branding: { appName: 'テスト申込' } }, ENV).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = async (method, path, body, headers = {}) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};

test('HTTP: DMコード → 検索 → 確認前の確定は409 → デモ電話で確認 → 確定 → 利用開始', async () => {
  const cfg = (await call('GET', '/api/config')).body;
  assert.equal(cfg.branding.appName, 'テスト申込');
  assert.equal(cfg.verifier.demo, true);
  const dm = await call('GET', '/api/dm/SAKURA01');
  assert.equal(dm.body.phoneMasked, '03-****-0011');

  const s = await call('GET', `/api/companies?q=${encodeURIComponent(dm.body.companyName)}`);
  const cand = s.body.candidates.find((c) => c.corporateNumber === '9999000000011');
  const app = (await call('POST', '/api/applications', { candidateId: cand.id, dmCode: 'SAKURA01' })).body;
  await call('PATCH', `/api/applications/${app.id}`, { contactName: '山田' });

  const blocked = await call('POST', `/api/applications/${app.id}/submit`, { agreed: true });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error, 'not_verified');

  const calling = (await call('POST', `/api/applications/${app.id}/verification`)).body;
  const ok = (await call('POST', `/api/applications/${app.id}/verification/demo-keypad`, { digits: calling.verification.code })).body;
  assert.equal(ok.verification.status, 'verified');

  assert.equal((await call('POST', `/api/applications/${app.id}/submit`, { agreed: true })).status, 200);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await call('GET', `/api/applications/${app.id}`)).body.status, 'active');

  assert.equal((await call('GET', `/api/admin/applications/${app.id}`)).status, 401);
  assert.equal((await call('GET', `/api/admin/applications/${app.id}`, null, { Authorization: 'Bearer secret' })).status, 200);
});

test('HTTP: 静的ファイルとパストラバーサル防止', async () => {
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/compare`)).status, 200);
  assert.notEqual((await fetch(`${base}/..%2fsrc%2fserver.js`)).status, 200);
});

test('HTTP: Twilio Webhook は署名なしを拒否', async () => {
  const res = await fetch(`${base}/api/webhooks/twilio/gather?app=x&t=y`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'Digits=1234' });
  assert.equal(res.status, 403);
});

test('basePath 配下にマウントし、それ以外は next() に回す（Express 風）', async () => {
  const bf = createBizfill({ basePath: '/apply', showCompare: false }, ENV);
  const srv = http.createServer((req, res) => bf.handler(req, res, () => { res.writeHead(200); res.end('other'); }));
  await new Promise((r) => srv.listen(0, r));
  const b = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal(await (await fetch(`${b}/hello`)).text(), 'other');
    const redirect = await fetch(`${b}/apply?dm=X`, { redirect: 'manual' });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get('location'), '/apply/?dm=X');
    assert.equal((await fetch(`${b}/apply/`)).status, 200);
    assert.equal((await fetch(`${b}/apply/api/config`)).status, 200);
    assert.equal((await fetch(`${b}/apply/compare`)).status, 404);
  } finally { srv.close(); }
});

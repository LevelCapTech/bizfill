import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createService, mockProvider, createMockVerifier } from '../src/index.js';

const prospects = [{ code: 'SAKURA01', companyName: 'さくら食堂', corporateNumber: '9999000000011', address: '東京都墨田区吾妻橋9-9-9', phone: '0399990011', plan: 'standard' }];

/** 即時に完了するプロビジョナー（テスト用） */
const instantProvisioner = {
  steps: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }],
  async start(_app, ctx) { await ctx.step('a', 'done'); await ctx.step('b', 'running'); await ctx.complete({ accountId: 'X-1', message: 'ok' }); },
};

function setup(extra = {}) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const verifier = createMockVerifier();
  const events = [];
  const svc = createService({
    providers: [mockProvider], verifier, prospects, now: clock.now, provisioner: instantProvisioner,
    onEvent: (type, app) => events.push([type, app.id]), ...extra,
  });
  return { svc, clock, verifier, events };
}
const token = async (svc, id) => (await svc.getRaw(id)).verification.callToken;
const pick = async (svc, q, pred = () => true) => (await svc.search(q)).candidates.find(pred);
const settle = () => new Promise((r) => setImmediate(r));

test('会社名検索：法人格の有無・全角半角・カナを吸収し、電話番号は伏せて返す', async () => {
  const { svc } = setup();
  const r = await svc.search('ｻｸﾗ食堂');
  assert.ok(r.candidates.length >= 2);
  for (const c of r.candidates) {
    assert.equal(c.phone, undefined);
    if (c.hasPhone) assert.match(c.phoneMasked, /\*\*\*\*-\d{4}$/);
  }
});

test('本人確認前は申込を確定できない', async () => {
  const { svc } = setup();
  const c = await pick(svc, 'さくら食堂', (x) => x.corporateNumber === '9999000000011');
  const app = await svc.createApplication({ candidateId: c.id, dmCode: 'SAKURA01' });
  await svc.updateDetails(app.id, { contactName: '山田 太郎' });
  assert.equal(app.canSubmit, false);
  await assert.rejects(svc.submit(app.id, { agreed: true }), (e) => e.status === 409 && e.code === 'not_verified');
  await svc.startVerification(app.id); // 発信中でも不可
  await assert.rejects(svc.submit(app.id, { agreed: true }), (e) => e.code === 'not_verified');
});

test('DMリストの番号へ発信 → 確認済み → 確定 → プロビジョニング完了、イベント通知', async () => {
  const { svc, verifier, events } = setup();
  const c = await pick(svc, 'さくら食堂', (x) => x.corporateNumber === '9999000000011');
  const app = await svc.createApplication({ candidateId: c.id, dmCode: 'sakura01' });
  assert.equal(app.phoneSource, 'dm_list');
  const v1 = await svc.startVerification(app.id);
  assert.equal(v1.verification.status, 'calling');
  assert.match(v1.verification.code, /^\d{4}$/);
  assert.equal(verifier.calls.at(-1).to, '+81399990011');
  const r = await svc.receiveDigits(app.id, await token(svc, app.id), v1.verification.code);
  assert.equal(r.ok, true);
  assert.equal(r.application.verification.status, 'verified');
  assert.equal(r.application.canSubmit, true);
  await svc.updateDetails(app.id, { contactName: '山田 太郎', plan: 'light' });
  await assert.rejects(svc.submit(app.id, { agreed: false }), (e) => e.code === 'need_agree');
  const s = await svc.submit(app.id, { agreed: true });
  assert.equal(s.status, 'provisioning');
  await settle();
  const done = await svc.get(app.id);
  assert.equal(done.status, 'active');
  assert.equal(done.accountId, 'X-1');
  assert.equal(done.message, 'ok');
  assert.ok(done.provisioning.every((x) => x.status === 'done'));
  await assert.rejects(svc.updateDetails(app.id, { plan: 'standard' }), (e) => e.code === 'already_submitted');
  assert.deepEqual(events.map((e) => e[0]), ['application.created', 'verification.verified', 'application.submitted', 'application.active']);
});

test('プロビジョニング失敗は error 状態になる', async () => {
  const { svc, events } = setup({ provisioner: { steps: [{ key: 'a', label: 'A' }], async start() { throw new Error('boom'); } } });
  const c = await pick(svc, '花よし');
  const app = await svc.createApplication({ candidateId: c.id });
  const v = await svc.startVerification(app.id);
  await svc.receiveDigits(app.id, await token(svc, app.id), v.verification.code);
  await svc.updateDetails(app.id, { contactName: '花' });
  await svc.submit(app.id, { agreed: true });
  await settle();
  const a = await svc.get(app.id);
  assert.equal(a.status, 'error');
  assert.equal(a.message, 'boom');
  assert.equal(events.at(-1)[0], 'application.failed');
});

test('DMと違う会社を選んだ場合はDMの番号を使わない（公開番号を使う）', async () => {
  const { svc } = setup();
  const c = await pick(svc, 'さくら食堂', (x) => x.corporateNumber === '9999000000012');
  const app = await svc.createApplication({ candidateId: c.id, dmCode: 'SAKURA01' });
  assert.equal(app.phoneSource, 'public_listing');
  assert.match(app.phoneMasked, /0012$/);
});

test('prospects に関数も渡せる', async () => {
  const { svc } = setup({ prospects: async (code) => (code === 'Z' ? { code: 'Z', companyName: 'さくら食堂', corporateNumber: '9999000000011', phone: '0311112222' } : undefined) });
  assert.equal((await svc.dmPrefill('Z')).phoneMasked, '03-****-2222');
  assert.equal(await svc.dmPrefill('nope'), null);
});

test('誤入力3回でロック、時間切れは expired', async () => {
  const { svc, clock } = setup();
  const c = await pick(svc, 'みどり理容室');
  const app = await svc.createApplication({ candidateId: c.id });
  const wrong = (code) => (code === '0000' ? '1111' : '0000');
  for (let i = 0; i < 2; i++) {
    const v = await svc.startVerification(app.id);
    assert.equal((await svc.receiveDigits(app.id, await token(svc, app.id), wrong(v.verification.code))).application.verification.status, 'failed');
  }
  const v3 = await svc.startVerification(app.id);
  assert.equal((await svc.receiveDigits(app.id, await token(svc, app.id), wrong(v3.verification.code))).application.verification.status, 'locked');
  await assert.rejects(svc.startVerification(app.id), (e) => e.status === 429);

  const c2 = await pick(svc, '花よし');
  const app2 = await svc.createApplication({ candidateId: c2.id });
  const v = await svc.startVerification(app2.id);
  clock.advance(11 * 60 * 1000);
  assert.equal((await svc.receiveDigits(app2.id, await token(svc, app2.id), v.verification.code)).application.verification.status, 'expired');
});

test('トークン不一致は無視', async () => {
  const { svc } = setup();
  const c = await pick(svc, '花よし');
  const app = await svc.createApplication({ candidateId: c.id });
  const v = await svc.startVerification(app.id);
  assert.equal((await svc.receiveDigits(app.id, 'bogus', v.verification.code)).ok, false);
  assert.equal((await svc.get(app.id)).verification.status, 'calling');
});

test('公開番号が無い会社：利用者入力の番号は電話確認後も担当者承認まで確定不可', async () => {
  const { svc } = setup();
  const c = await pick(svc, '松井工務店', (x) => x.corporateNumber === '9999000000023');
  const app = await svc.createApplication({ candidateId: c.id });
  assert.equal(app.verification.status, 'need_phone');
  await assert.rejects(svc.startVerification(app.id), (e) => e.code === 'need_phone');
  await assert.rejects(svc.setSelfReportedPhone(app.id, '12345'), (e) => e.code === 'bad_phone');
  await svc.setSelfReportedPhone(app.id, '027-999-0000');
  const v = await svc.startVerification(app.id);
  await assert.rejects(svc.setSelfReportedPhone(app.id, '0311112222'), (e) => e.code === 'phone_locked');
  const r = await svc.receiveDigits(app.id, await token(svc, app.id), v.verification.code);
  assert.equal(r.application.verification.status, 'manual_review');
  await svc.updateDetails(app.id, { contactName: '松井' });
  await assert.rejects(svc.submit(app.id, { agreed: true }), (e) => e.code === 'not_verified');
  assert.equal((await svc.approveManually(app.id)).canSubmit, true);
  assert.equal((await svc.submit(app.id, { agreed: true })).status, 'provisioning');
});

test('信頼できる番号がある場合、利用者は確認先の番号を変更できない', async () => {
  const { svc } = setup();
  const c = await pick(svc, '花よし');
  const app = await svc.createApplication({ candidateId: c.id });
  await assert.rejects(svc.setSelfReportedPhone(app.id, '0311112222'), (e) => e.code === 'phone_locked');
});

test('独自の保存先（store）を使える', async () => {
  const m = new Map();
  const store = { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } };
  const { svc } = setup({ store });
  const c = await pick(svc, '花よし');
  const app = await svc.createApplication({ candidateId: c.id });
  assert.ok(m.has(`app:${app.id}`));
  assert.equal(m.get(`app:${app.id}`).phone, '0759990033');
});

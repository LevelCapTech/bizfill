// 申込・本人確認・プロビジョニングのドメインロジック（HTTPに依存しない）
import crypto from 'node:crypto';
import { searchAll } from './providers/company/index.js';
import { maskPhone, normalizeName, normalizePhone, toE164JP } from './normalize.js';
import { createMemoryStore } from './store.js';
import { createSimulatedProvisioner } from './provisioner.js';

export const DEFAULT_PLANS = [
  { id: 'light', label: 'ライト', price: '月額 1,980円（税込・サンプル）', note: 'まずは基本機能だけ' },
  { id: 'standard', label: 'スタンダード', price: '月額 3,980円（税込・サンプル）', note: 'いちばん選ばれています' },
];

const DEFAULT_LIMITS = { codeTtlMs: 10 * 60 * 1000, maxCalls: 3, maxWrong: 3, candidateTtlMs: 30 * 60 * 1000, applicationTtlMs: 30 * 24 * 60 * 60 * 1000 };

export class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

/**
 * @param {object} o
 * @param {Array} o.providers 会社名検索プロバイダー
 * @param {object} o.verifier 電話確認プロバイダー
 * @param {Array|Function} [o.prospects] DM送付先の配列、または (code) => prospect を返す関数
 * @param {object} [o.store] get/set を持つ保存先
 * @param {object} [o.provisioner] プロビジョニング
 * @param {Array} [o.plans] プラン
 * @param {Function} [o.onEvent] (type, application) => void
 * @param {Function} [o.callbackUrl] (appId, callToken) => 電話サービスが押された番号を送り返すURL
 */
export function createService({
  providers, verifier, prospects = [], store, provisioner, plans = DEFAULT_PLANS,
  onEvent, limits = {}, now = () => Date.now(), callbackUrl,
}) {
  if (!providers?.length) throw new Error('providers が空です');
  if (!verifier) throw new Error('verifier がありません');
  const L = { ...DEFAULT_LIMITS, ...limits };
  store ||= createMemoryStore({ now });
  provisioner ||= createSimulatedProvisioner();
  const defaultPlan = plans.find((p) => p.default)?.id || plans.at(-1).id;

  const lookupProspect = typeof prospects === 'function'
    ? async (code) => (code ? prospects(String(code)) : undefined)
    : (() => { const m = new Map(prospects.map((p) => [p.code.toUpperCase(), p])); return async (code) => (code ? m.get(String(code).toUpperCase()) : undefined); })();

  async function emit(type, app) {
    if (!onEvent) return;
    try { await onEvent(type, view(app)); } catch (e) { console.error(`[bizfill] onEvent(${type})`, e); }
  }
  async function load(id) {
    const a = typeof id === 'string' && await store.get(`app:${id}`);
    if (!a) throw new HttpError(404, 'not_found', 'お申し込みが見つかりません。最初からやり直してください。');
    return a;
  }
  const save = (app) => store.set(`app:${app.id}`, app, L.applicationTtlMs);

  /** DM のQRコードから開いたときの初期表示用（電話番号は伏せる） */
  async function dmPrefill(code) {
    const p = await lookupProspect(code);
    if (!p) return null;
    return { code: p.code, companyName: p.companyName, plan: p.plan || null, phoneMasked: maskPhone(p.phone || '') };
  }

  async function search(q) {
    q = String(q || '').trim();
    if (q.length < 2) throw new HttpError(400, 'too_short', '会社名（お店の名前）を2文字以上入れてください。');
    if (q.length > 60) throw new HttpError(400, 'too_long', '会社名が長すぎます。');
    const { candidates: list, errors } = await searchAll(providers, q);
    const out = [];
    for (const c of list) {
      const id = crypto.randomUUID();
      await store.set(`cand:${id}`, c, L.candidateTtlMs);
      out.push({
        id, name: c.name, address: c.address, postalCode: c.postalCode,
        corporateNumber: c.corporateNumber, sources: c.sources,
        hasPhone: Boolean(c.phone), phoneMasked: maskPhone(c.phone || ''),
      });
    }
    return { candidates: out, errors };
  }

  /**
   * 確認電話の発信先を決める。利用者が入力した番号は「信頼できる番号」とみなさない。
   * 1) DM送付先の番号（DMコード一致 かつ 選んだ会社がDM宛先と同じ）
   * 2) 公開情報（Google Places 等）に載っている店舗電話
   * 3) どちらも無ければ利用者入力 → 電話確認後も担当者の承認が必要
   */
  function resolveTrustedPhone(c, prospect) {
    if (prospect?.phone) {
      const addr = (x) => String(x || '').normalize('NFKC').replace(/\s/g, '').slice(0, 8);
      const same = c.corporateNumber && prospect.corporateNumber
        ? c.corporateNumber === prospect.corporateNumber
        : normalizeName(c.name) === normalizeName(prospect.companyName) && addr(c.address) === addr(prospect.address);
      if (same) return { phone: normalizePhone(prospect.phone), source: 'dm_list' };
    }
    if (c.phone) return { phone: normalizePhone(c.phone), source: 'public_listing' };
    return null;
  }

  async function createApplication({ candidateId, dmCode } = {}) {
    const c = typeof candidateId === 'string' && await store.get(`cand:${candidateId}`);
    if (!c) throw new HttpError(400, 'candidate_expired', 'もう一度、会社名で検索してください。');
    const prospect = await lookupProspect(dmCode);
    const trusted = resolveTrustedPhone(c, prospect);
    const app = {
      id: crypto.randomUUID(), createdAt: now(), dmCode: prospect?.code || null,
      company: { name: c.name, address: c.address, postalCode: c.postalCode || '', corporateNumber: c.corporateNumber || null, representative: c.representative || '' },
      contact: { name: '', email: '' },
      plan: plans.some((p) => p.id === prospect?.plan) ? prospect.plan : defaultPlan,
      phone: trusted?.phone || null,
      phoneSource: trusted?.source || null,
      verification: { status: trusted ? 'not_started' : 'need_phone', code: null, callToken: null, expiresAt: null, calls: 0, wrong: 0, verifiedAt: null },
      status: 'draft', submittedAt: null, accountId: null, message: null,
      provisioning: null,
    };
    await save(app);
    await emit('application.created', app);
    return view(app);
  }

  async function setSelfReportedPhone(id, phone) {
    const app = await load(id);
    if (app.phoneSource && app.phoneSource !== 'self_reported') throw new HttpError(409, 'phone_locked', '確認先の電話番号は変更できません。');
    if (app.verification.status !== 'need_phone' && app.verification.status !== 'not_started') throw new HttpError(409, 'phone_locked', '確認先の電話番号は変更できません。');
    if (!toE164JP(phone)) throw new HttpError(400, 'bad_phone', 'お店の電話番号を、市外局番から入れてください。');
    app.phone = normalizePhone(phone);
    app.phoneSource = 'self_reported';
    app.verification.status = 'not_started';
    await save(app);
    return view(app);
  }

  async function startVerification(id) {
    const app = await load(id);
    const v = app.verification;
    if (app.status !== 'draft') throw new HttpError(409, 'already_submitted', 'すでにお申し込み済みです。');
    if (!app.phone) throw new HttpError(409, 'need_phone', '確認先の電話番号がありません。');
    if (['verified', 'manual_review'].includes(v.status)) return view(app);
    if (v.status === 'locked' || v.calls >= L.maxCalls) {
      v.status = 'locked'; await save(app);
      throw new HttpError(429, 'locked', '確認の回数が上限に達しました。お手数ですがお電話でお問い合わせください。');
    }
    v.code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    v.callToken = crypto.randomBytes(16).toString('hex');
    v.expiresAt = now() + L.codeTtlMs;
    v.calls += 1;
    v.status = 'calling';
    await save(app);
    try {
      await verifier.startCall({
        to: toE164JP(app.phone), appId: app.id, callToken: v.callToken, companyName: app.company.name,
        callbackUrl: callbackUrl?.(app.id, v.callToken),
      });
    } catch (e) {
      v.status = 'call_failed';
      await save(app);
      console.error('[bizfill] call failed', e.message);
    }
    return view(app);
  }

  /** 電話機で押された番号を受け取る（Twilio Webhook / デモ用キーパッド） */
  async function receiveDigits(id, callToken, digits) {
    const app = await load(id);
    const v = app.verification;
    if (v.status !== 'calling' || !v.callToken || callToken !== v.callToken) return { ok: false, application: view(app) };
    v.callToken = null; // 1回の電話で判定は1回だけ
    if (now() > v.expiresAt) { v.status = 'expired'; await save(app); return { ok: false, application: view(app) }; }
    const ok = typeof digits === 'string' && digits.length === v.code.length
      && crypto.timingSafeEqual(Buffer.from(digits), Buffer.from(v.code));
    if (ok) {
      v.status = app.phoneSource === 'self_reported' ? 'manual_review' : 'verified';
      v.verifiedAt = v.status === 'verified' ? now() : null;
      v.code = null;
    } else {
      v.wrong += 1;
      v.status = v.wrong >= L.maxWrong ? 'locked' : 'failed';
    }
    await save(app);
    if (ok) await emit(v.status === 'verified' ? 'verification.verified' : 'verification.manual_review', app);
    return { ok, application: view(app) };
  }

  /** デモ用：現在の電話に対して番号を押したことにする */
  async function demoKeypad(id, digits) {
    if (!verifier.demo) throw new HttpError(404, 'not_found', 'not found');
    const app = await load(id);
    return (await receiveDigits(id, app.verification.callToken, String(digits || ''))).application;
  }

  /** 担当者が公開情報等で番号を照合し承認（利用者入力番号のケース） */
  async function approveManually(id) {
    const app = await load(id);
    if (app.verification.status !== 'manual_review') throw new HttpError(409, 'not_in_review', '審査待ちではありません。');
    app.verification.status = 'verified';
    app.verification.verifiedAt = now();
    await save(app);
    await emit('verification.verified', app);
    return view(app);
  }

  async function updateDetails(id, { contactName, email, plan } = {}) {
    const app = await load(id);
    if (app.status !== 'draft') throw new HttpError(409, 'already_submitted', 'お申し込み後は変更できません。');
    if (contactName !== undefined) app.contact.name = String(contactName).trim().slice(0, 40);
    if (email !== undefined) {
      const e = String(email).normalize('NFKC').trim();
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new HttpError(400, 'bad_email', 'メールアドレスの形をご確認ください。（空欄でもかまいません）');
      app.contact.email = e;
    }
    if (plan !== undefined) {
      if (!plans.some((p) => p.id === plan)) throw new HttpError(400, 'bad_plan', 'プランを選んでください。');
      app.plan = plan;
    }
    await save(app);
    return view(app);
  }

  async function submit(id, { agreed } = {}) {
    const app = await load(id);
    if (app.status !== 'draft') return view(app);
    // ★本人確認が完了していなければ、どんな経路でも確定させない
    if (app.verification.status !== 'verified') throw new HttpError(409, 'not_verified', 'お店の電話での確認が終わっていないため、お申し込みを確定できません。');
    if (!app.contact.name) throw new HttpError(400, 'need_name', 'ご担当者さまのお名前を入れてください。');
    if (agreed !== true) throw new HttpError(400, 'need_agree', '利用規約への同意が必要です。');
    app.status = 'provisioning';
    app.submittedAt = now();
    app.accountId = 'AC-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    app.provisioning = provisioner.steps.map((s) => ({ key: s.key, label: s.label, status: 'waiting' }));
    await save(app);
    await emit('application.submitted', app);
    provisioner.start(view(app), provisioningContext(app.id)).catch((e) => reportProvisioning(app.id, { type: 'fail', message: e.message }));
    return view(app);
  }

  const provisioningContext = (id) => ({
    step: (key, status) => reportProvisioning(id, { type: 'step', key, status }),
    complete: (r = {}) => reportProvisioning(id, { type: 'complete', ...r }),
    fail: (message) => reportProvisioning(id, { type: 'fail', message }),
  });

  /** プロビジョニング状況の更新（外部ジョブ基盤からの通知にも使う） */
  async function reportProvisioning(id, ev) {
    const app = await load(id);
    if (app.status !== 'provisioning') return view(app);
    if (ev.type === 'step') {
      const s = app.provisioning.find((x) => x.key === ev.key);
      if (!s) throw new HttpError(400, 'bad_step', `unknown step: ${ev.key}`);
      s.status = ev.status;
    } else if (ev.type === 'complete') {
      app.provisioning.forEach((s) => { s.status = 'done'; });
      app.status = 'active';
      if (ev.accountId) app.accountId = ev.accountId;
      if (ev.message) app.message = ev.message;
    } else if (ev.type === 'fail') {
      app.status = 'error';
      app.message = ev.message || null;
      const running = app.provisioning.find((s) => s.status === 'running');
      if (running) running.status = 'error';
    }
    await save(app);
    if (ev.type === 'complete') await emit('application.active', app);
    if (ev.type === 'fail') await emit('application.failed', app);
    return view(app);
  }

  /** 画面に返す形（全桁の電話番号・コールトークンは返さない） */
  function view(app) {
    const v = app.verification;
    const showCode = v.status === 'calling';
    return {
      id: app.id,
      dmCode: app.dmCode,
      company: app.company,
      contact: app.contact,
      plan: app.plan,
      phoneMasked: app.phone ? maskPhone(app.phone) : '',
      phoneSource: app.phoneSource,
      verification: {
        status: v.status,
        code: showCode ? v.code : null,
        expiresAt: showCode ? v.expiresAt : null,
        callsLeft: Math.max(0, L.maxCalls - v.calls),
        verifiedAt: v.verifiedAt,
      },
      canSubmit: app.status === 'draft' && v.status === 'verified',
      status: app.status,
      submittedAt: app.submittedAt,
      accountId: app.accountId,
      message: app.message,
      provisioning: app.provisioning,
    };
  }

  return {
    plans, dmPrefill, search, createApplication, setSelfReportedPhone, startVerification,
    receiveDigits, demoKeypad, approveManually, updateDetails, submit, reportProvisioning,
    get: async (id) => view(await load(id)),
    /** 内部状態（テスト・管理用。電話番号の全桁を含むので画面に返さないこと） */
    getRaw: load,
  };
}

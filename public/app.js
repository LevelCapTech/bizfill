// 申込フロー（画面遷移は #hash で管理し、ブラウザの「戻る」でも迷わないようにする）
const $ = (s) => document.querySelector(s);
// 同じドメインで複数設置しても混ざらないよう、設置パスごとに保存
const STORE_KEY = `bizfill.appId:${location.pathname.replace(/[^/]*$/, '')}`;
const state = { config: null, dm: null, candidates: [], app: null, poll: null, timer: null, pad: '' };

const STEP_OF = { start: 1, candidates: 1, verify: 2, details: 3, confirm: 4, provision: 5 };
const STEP_TEXT = ['', '会社をさがす', 'お店の電話で確認', 'お名前などの入力', '内容の確認', 'ご利用開始'];
const V_LABEL = {
  need_phone: ['電話確認：まだ', 'ng'], not_started: ['電話確認：まだ', 'ng'], calling: ['電話確認：確認中', 'wait'],
  call_failed: ['電話確認：まだ', 'ng'], failed: ['電話確認：まだ', 'ng'], expired: ['電話確認：まだ', 'ng'],
  locked: ['電話確認：停止中', 'ng'], manual_review: ['電話確認：担当者確認中', 'wait'], verified: ['電話確認：済み ✓', 'ok'],
};

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.message || '通信できませんでした。電波の良いところでもう一度お試しください。'); e.code = data.error; e.status = res.status; throw e; }
  return data;
}
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === 'class' ? (n.className = v) : k.startsWith('on') ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v);
  for (const k of kids) n.append(k);
  return n;
};
const showError = (sel, msg) => { const n = $(sel); n.textContent = msg; n.hidden = !msg; };
const go = (screen) => { if (location.hash !== `#${screen}`) location.hash = screen; else render(); };
function setApp(app) { state.app = app; if (app) localStorage.setItem(STORE_KEY, app.id); renderBadge(); }

// ---------- 画面描画 ----------
function render() {
  let screen = location.hash.slice(1) || 'start';
  const a = state.app;
  // ガード：順番を飛ばしたり、確定後に戻ったりしないようにする
  if (a && a.status !== 'draft') screen = 'provision';
  else if (['verify', 'details', 'confirm', 'provision'].includes(screen) && !a) screen = 'start';
  else if (screen === 'candidates' && !state.candidates.length) screen = 'start';
  else if (screen === 'details' && !['verified', 'manual_review'].includes(a.verification.status)) screen = 'verify';
  else if (screen === 'provision') screen = 'confirm';
  if (location.hash.slice(1) !== screen) history.replaceState(null, '', `#${screen}`);

  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== `s-${screen}`; });
  const step = STEP_OF[screen];
  document.querySelectorAll('#progress li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.className = n < step ? 'done' : n === step ? 'current' : '';
  });
  $('#progressText').textContent = `ステップ ${step} / 5　${STEP_TEXT[step]}`;
  stopPolling();
  ({ start: renderStart, candidates: renderCandidates, verify: renderVerify, details: renderDetails, confirm: renderConfirm, provision: renderProvision })[screen]();
  window.scrollTo(0, 0);
  $('#main').focus({ preventScroll: true });
}

function renderBadge() {
  const b = $('#verifyBadge');
  if (!state.app) { b.hidden = true; return; }
  const [t, c] = V_LABEL[state.app.verification.status] || ['', ''];
  b.textContent = t; b.className = `badge ${c}`; b.hidden = false;
}

function renderStart() {
  if (state.dm) { $('#dmWelcome').hidden = false; $('#dmName').textContent = state.dm.companyName; if (!$('#q').value) $('#q').value = state.dm.companyName; }
}

function renderCandidates() {
  const list = $('#candidateList'); list.replaceChildren();
  $('#candidateHint').textContent = `${state.candidates.length}件 見つかりました。住所をご確認ください。`;
  for (const c of state.candidates) {
    list.append(el('li', {}, el('button', { type: 'button', onclick: () => chooseCandidate(c) },
      el('span', { class: 'cand-name' }, c.name),
      el('span', { class: 'cand-addr' }, `${c.postalCode ? fmtPostal(c.postalCode) + ' ' : ''}${c.address}`),
      el('span', { class: 'cand-meta' }, c.corporateNumber ? `法人番号 ${c.corporateNumber}` : '個人のお店'),
      el('span', { class: 'cand-choose' }, 'これを選ぶ ›'))));
  }
}

function renderVerify() {
  const a = state.app; const v = a.verification;
  $('#vCompany').textContent = a.company.name;
  $('#vAddress').textContent = a.company.address;
  $('#vNeedPhone').hidden = v.status !== 'need_phone';
  $('#vPhone').textContent = a.phoneMasked;
  const idle = ['not_started', 'call_failed', 'failed', 'expired'].includes(v.status);
  $('#vGuide').hidden = !idle;
  $('#vCalling').hidden = v.status !== 'calling';
  $('#callsLeft').textContent = `残り ${v.callsLeft} 回 お電話できます`;
  $('#callBtn').textContent = v.status === 'not_started' ? '電話をかけてもらう' : 'もう一度 電話をかけてもらう';

  const r = $('#vResult'); r.replaceChildren(); r.hidden = true;
  const box = (cls, title, ...body) => { r.append(el('div', { class: `status-box ${cls}` }, el('p', { class: 'status-title' }, title), ...body)); r.hidden = false; };
  if (v.status === 'verified') {
    box('ok', '✓ 確認できました', el('p', {}, 'ありがとうございます。次へお進みください。'));
    r.append(el('button', { class: 'btn primary', type: 'button', onclick: () => go('details') }, '次へ（お名前の入力）'));
  } else if (v.status === 'manual_review') {
    box('wait', '担当者が確認しています', el('p', {}, '電話での確認は終わりました。担当者が電話番号を確かめたあと、お申し込みを確定できるようになります（通常1営業日以内にご連絡します）。'));
    r.append(el('button', { class: 'btn secondary', type: 'button', onclick: () => go('details') }, '先にお名前などを入力しておく'));
  } else if (v.status === 'failed') box('ng', '番号が一致しませんでした', el('p', {}, '画面の番号をもう一度ご確認のうえ、下のボタンからやり直してください。'));
  else if (v.status === 'expired') box('ng', '時間切れになりました', el('p', {}, 'もう一度お電話しますので、下のボタンを押してください。'));
  else if (v.status === 'call_failed') box('ng', 'お電話をかけられませんでした', el('p', {}, '少し時間をおいて、もう一度お試しください。'));
  else if (v.status === 'locked') box('ng', '確認を止めています', el('p', {}, '確認の回数が上限に達しました。お手数ですが、下の番号までお電話ください。'));

  if (v.status === 'calling') {
    $('#vCode').textContent = v.code;
    $('#recallBtn').hidden = v.callsLeft === 0;
    startCountdown(v.expiresAt);
    $('#demoPad').hidden = !state.config.verifier.demo;
    state.pad = ''; $('#padDisplay').textContent = '';
    startPolling();
  }
}

function renderDetails() {
  const a = state.app;
  $('#dCompany').textContent = a.company.name;
  $('#dAddress').textContent = a.company.address;
  const badge = document.querySelector('#s-details .badge');
  badge.textContent = a.verification.status === 'verified' ? '電話確認ずみ' : '担当者確認中';
  badge.className = `badge small ${a.verification.status === 'verified' ? 'ok' : 'wait'}`;
  if (!$('#contactName').value) $('#contactName').value = a.contact.name;
  if (!$('#email').value) $('#email').value = a.contact.email;
  const pl = $('#planList'); pl.replaceChildren();
  for (const p of state.config.plans) {
    const input = el('input', { type: 'radio', name: 'plan', value: p.id });
    input.checked = p.id === a.plan;
    pl.append(el('label', { class: 'plan' }, input, el('span', {}, el('span', { class: 'plan-name' }, p.label), p.price, el('small', {}, p.note))));
  }
}

function renderConfirm() {
  const a = state.app;
  const plan = state.config.plans.find((p) => p.id === a.plan);
  const rows = [
    ['会社名・お店の名前', a.company.name],
    ['所在地', `${a.company.postalCode ? fmtPostal(a.company.postalCode) + ' ' : ''}${a.company.address}`],
    ['法人番号', a.company.corporateNumber || '（個人のお店）'],
    ['電話での確認', `${a.phoneMasked}　${V_LABEL[a.verification.status][0].replace('電話確認：', '')}`],
    ['ご担当者さま', a.contact.name || '（未入力）'],
    ['メールアドレス', a.contact.email || 'なし（郵送でご案内）'],
    ['プラン', plan ? `${plan.label}　${plan.price}` : ''],
  ];
  $('#review').replaceChildren(...rows.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));
  $('#lockBox').hidden = a.canSubmit;
  if (a.verification.status === 'manual_review') {
    $('#lockBox').querySelector('p:nth-child(2)').textContent = '担当者が電話番号を確認しています。確認が終わると、お申し込みできるようになります。';
    $('#lockBox').querySelector('button').hidden = true;
    startPolling();
  }
  updateSubmit();
}
function updateSubmit() { $('#submitBtn').disabled = !(state.app?.canSubmit && $('#agree').checked && state.app.contact.name); }

function renderProvision() {
  const a = state.app;
  $('#pSteps').replaceChildren(...(a.provisioning || []).map((s, i) => el('li', { class: s.status },
    el('span', { class: 'ico', 'aria-hidden': 'true' }, s.status === 'done' ? '✓' : s.status === 'error' ? '!' : String(i + 1)),
    el('span', {}, s.label, s.status === 'running' ? '…' : ''),
    el('span', { class: 'sr-only' }, { done: '（完了）', running: '（処理中）', error: '（停止）' }[s.status] || '（待機中）'))));
  const done = a.status === 'active';
  const failed = a.status === 'error';
  $('#pTitle').textContent = done ? 'ご利用を開始できます' : failed ? '準備が止まっています' : '準備をしています';
  $('#pLead').textContent = failed
    ? '申し訳ありません。担当者から折り返しご連絡します。お急ぎの場合は下の番号までお電話ください。'
    : 'このままお待ちください。画面を閉じても準備は進みます。';
  $('#pLead').hidden = done;
  $('#pDone').hidden = !done;
  $('#pAccount').textContent = a.accountId || '';
  $('#pNext').textContent = a.message || (a.contact.email
    ? `${a.contact.email} あてに、ログインの方法をお送りしました。`
    : 'ご利用方法の書類を、お店の住所あてに郵送します（2〜3日でお届けします）。');
  if (!done && !failed) startPolling();
}

// ---------- 操作 ----------
$('#searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('#searchError', '');
  const btn = e.submitter; btn.disabled = true; btn.textContent = 'さがしています…';
  try {
    const r = await api(`api/companies?q=${encodeURIComponent($('#q').value)}`);
    state.candidates = r.candidates;
    if (!r.candidates.length) showError('#searchError', r.errors.length ? '検索サービスにつながりませんでした。少し時間をおいてお試しください。' : '見つかりませんでした。お店の名前や、ひらがな・カタカナを変えてお試しください。');
    else go('candidates');
  } catch (err) { showError('#searchError', err.message); }
  finally { btn.disabled = false; btn.textContent = 'さがす'; }
});

async function chooseCandidate(c) {
  try {
    setApp(await api('api/applications', { method: 'POST', body: { candidateId: c.id, dmCode: state.dm?.code } }));
    go('verify');
  } catch (err) {
    alert(err.message);
    if (err.code === 'candidate_expired') go('start');
  }
}

$('#selfPhoneBtn').addEventListener('click', async () => {
  try { setApp(await api(`api/applications/${state.app.id}/phone`, { method: 'POST', body: { phone: $('#selfPhone').value } })); render(); }
  catch (err) { alert(err.message); }
});

async function startCall() {
  try { setApp(await api(`api/applications/${state.app.id}/verification`, { method: 'POST' })); }
  catch (err) { if (err.code === 'locked') await refresh(); else alert(err.message); }
  render();
}
$('#callBtn').addEventListener('click', startCall);
$('#recallBtn').addEventListener('click', startCall);

// デモ用キーパッド（実運用では利用者の電話機で押す）
for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '']) {
  $('#keypad').append(k ? el('button', { type: 'button', onclick: () => pressKey(k) }, k) : el('span'));
}
async function pressKey(k) {
  state.pad += k; $('#padDisplay').textContent = state.pad;
  if (state.pad.length < 4) return;
  const digits = state.pad; state.pad = '';
  try { setApp(await api(`api/applications/${state.app.id}/verification/demo-keypad`, { method: 'POST', body: { digits } })); render(); }
  catch (err) { alert(err.message); }
}

$('#detailsForm').addEventListener('submit', async (e) => {
  e.preventDefault(); showError('#detailsError', '');
  try {
    setApp(await api(`api/applications/${state.app.id}`, { method: 'PATCH', body: {
      contactName: $('#contactName').value, email: $('#email').value,
      plan: document.querySelector('input[name=plan]:checked')?.value,
    } }));
    go('confirm');
  } catch (err) { showError('#detailsError', err.message); }
});

$('#agree').addEventListener('change', updateSubmit);
$('#termsLink').addEventListener('click', (e) => { if (e.currentTarget.dataset.external) return; e.preventDefault(); $('#terms').hidden = !$('#terms').hidden; });
$('#submitBtn').addEventListener('click', async () => {
  showError('#submitError', '');
  $('#submitBtn').disabled = true;
  try { setApp(await api(`api/applications/${state.app.id}/submit`, { method: 'POST', body: { agreed: $('#agree').checked } })); go('provision'); }
  catch (err) { showError('#submitError', err.message); await refresh(); render(); }
});
document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));

// ---------- 状態の自動更新 ----------
async function refresh() {
  if (!state.app) return;
  try { setApp(await api(`api/applications/${state.app.id}`)); } catch { /* 通信断は次回に再試行 */ }
}
function startPolling() {
  stopPolling();
  const before = JSON.stringify([state.app.verification.status, state.app.status, state.app.provisioning?.map((s) => s.status)]);
  state.poll = setInterval(async () => {
    await refresh();
    const now = JSON.stringify([state.app.verification.status, state.app.status, state.app.provisioning?.map((s) => s.status)]);
    if (now !== before) render();
  }, 2000);
}
function stopPolling() { clearInterval(state.poll); clearInterval(state.timer); }
function startCountdown(expiresAt) {
  const tick = () => {
    const s = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
    $('#vTimer').textContent = `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒`;
  };
  tick(); state.timer = setInterval(tick, 1000);
}
const fmtPostal = (p) => (/^\d{7}$/.test(p) ? `〒${p.slice(0, 3)}-${p.slice(3)}` : p);

function applyBranding(cfg) {
  const b = cfg.branding || {};
  if (b.appName) { document.title = b.appName; $('.brand').textContent = b.appName; }
  if (b.primaryColor) document.documentElement.style.setProperty('--primary', b.primaryColor);
  const tel = b.supportPhone || cfg.supportPhone;
  if (tel) { $('#supportPhone').textContent = tel; $('#supportTel').href = `tel:${tel.replace(/[^0-9+]/g, '')}`; }
  else $('#supportTel').hidden = true;
  if (b.termsUrl) { $('#termsLink').href = b.termsUrl; $('#termsLink').target = '_blank'; $('#termsLink').rel = 'noopener'; $('#termsLink').dataset.external = '1'; }
  if (b.termsText) $('#terms').textContent = b.termsText;
  $('#compareLink').hidden = !cfg.showCompare;
  $('#attributions').replaceChildren(...(b.attributions || []).map((t) => el('p', {}, t)));
}

// ---------- 起動 ----------
(async function init() {
  state.config = await api('api/config');
  applyBranding(state.config);
  const dm = new URLSearchParams(location.search).get('dm');
  if (dm) {
    try { state.dm = await api(`api/dm/${encodeURIComponent(dm)}`); } catch { /* 不明なコードでも通常の申込は可能 */ }
  }
  const saved = localStorage.getItem(STORE_KEY);
  if (saved) {
    try { state.app = await api(`api/applications/${saved}`); } catch { localStorage.removeItem(STORE_KEY); }
    if (state.app && state.app.status === 'draft' && !location.hash) location.hash = state.app.verification.status === 'verified' ? 'details' : 'verify';
  }
  renderBadge();
  window.addEventListener('hashchange', render);
  render();
})();

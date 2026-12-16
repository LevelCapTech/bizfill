// 比較データ（点数は 1〜5 の相対評価。料金・期間は目安）
const CRITERIA = [
  { id: 'ease', label: '年配の方の使いやすさ', w: 5 },
  { id: 'trust', label: '確実性・なりすまし耐性', w: 5 },
  { id: 'cover', label: 'カバー範囲（個人店を含む）', w: 3 },
  { id: 'cost', label: 'コストの低さ', w: 3 },
  { id: 'speed', label: '即時性・導入の早さ', w: 2 },
];

const A = [
  { name: '自社DM送付リスト照合', how: 'QRのコード → 送付先データ（会社名・住所・電話）', pros: '入力ほぼゼロ。電話番号も自社保有で信頼できる', cons: 'DM送付先のみ。リストの鮮度に依存', fee: '無料（既存データ）', s: { ease: 5, trust: 5, cover: 2, cost: 5, speed: 5 } },
  { name: '国税庁 法人番号 Web-API', how: '名称の部分一致検索 → 登記上の本店所在地', pros: '公式・無料・全法人を網羅・日次更新', cons: '個人事業主は対象外。電話番号なし。本店≠店舗の場合あり。アプリID発行に数週間', fee: '無料（要申請）', s: { ease: 4, trust: 4, cover: 3, cost: 5, speed: 3 } },
  { name: 'gBizINFO API', how: '法人名検索 → 所在地＋代表者名など', pros: '無料。代表者名など補足情報がある', cons: '個人事業主は対象外。電話番号なし。項目の欠損あり', fee: '無料（要トークン申請）', s: { ease: 4, trust: 4, cover: 3, cost: 5, speed: 3 } },
  { name: 'Google Places API (New)', how: 'テキスト検索 → 店舗住所＋公開電話番号', pros: '個人店・屋号に強い。店舗電話が取れる', cons: '従量課金。掲載情報の正確性は店舗次第。結果の保存に規約上の制限', fee: '従量課金（電話番号は上位の料金区分）', s: { ease: 5, trust: 3, cover: 5, cost: 2, speed: 5 } },
  { name: '民間企業データベース', how: '信用調査会社などのDBをAPI/CSVで照合', pros: '電話番号・業種なども揃う', cons: '契約・費用が大きい。導入に時間', fee: '有償契約', s: { ease: 4, trust: 4, cover: 4, cost: 1, speed: 2 } },
  { name: '郵便番号→住所補完のみ', how: '利用者が郵便番号を入力し、住所を補完', pros: '無料で簡単', cons: '会社の特定にはならない。入力が増える', fee: '無料', s: { ease: 2, trust: 1, cover: 5, cost: 5, speed: 5 } },
];

const B = [
  { name: '自動音声発信＋画面の番号を電話機で押す（逆OTP）', how: '店舗電話へ自動発信 → 画面の4けたをプッシュ入力', pros: '固定電話OK。聞き取って覚える必要なし。留守電では完了しない。画面と電話の両方を持つ人だけが完了', cons: '電話APIの契約・発信元番号の用意が必要', fee: '1通話 数円〜数十円程度', s: { ease: 4, trust: 5, cover: 5, cost: 4, speed: 5 } },
  { name: '自動音声でコードを読み上げ → Webに入力', how: '店舗電話へ自動発信し、番号を読み上げる', pros: '一般的で実装例が多い', cons: '聞き取り・メモが負担。留守電に録音されると第三者が知りうる', fee: '1通話 数円〜数十円程度', s: { ease: 2, trust: 4, cover: 5, cost: 4, speed: 5 } },
  { name: 'SMS認証', how: 'SMSでコード送信', pros: '最も一般的。安価', cons: '固定電話の店舗電話では基本的に使えない。携帯は店舗との結び付きが弱い', fee: '1通 数円〜十数円', s: { ease: 3, trust: 2, cover: 1, cost: 5, speed: 5 } },
  { name: '店舗電話から指定番号へ発信（着信認証）', how: '利用者がフリーダイヤル等へ電話し、発信者番号で照合', pros: '利用者は電話をかけるだけ', cons: '発信者番号は偽装されうる。非通知設定だと失敗（186が必要）', fee: '着信料（フリーダイヤルの場合）', s: { ease: 4, trust: 2, cover: 4, cost: 3, speed: 5 } },
  { name: 'オペレーターの折り返し電話', how: '担当者が公開番号に電話して確認', pros: '最も丁寧で安心感がある。例外対応に強い', cons: '人件費。営業時間内のみ。即時に完了しない', fee: '人件費（1件 数百円〜）', s: { ease: 5, trust: 5, cover: 5, cost: 1, speed: 1 } },
  { name: '確認コード入りはがきの郵送', how: '所在地あてに郵送し、コードを入力', pros: '所在地の実在確認になる', cons: '数日かかる。紛失・入力の手間', fee: '1通 百数十円＋作業費', s: { ease: 2, trust: 4, cover: 5, cost: 2, speed: 1 } },
];

const weights = Object.fromEntries(CRITERIA.map((c) => [c.id, c.w]));
const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); Object.assign(n, attrs); n.append(...kids); return n; };
const dots = (n) => '●'.repeat(n) + '○'.repeat(5 - n);

function total(item) {
  const sumW = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  return Math.round((CRITERIA.reduce((acc, c) => acc + item.s[c.id] * weights[c.id], 0) / (sumW * 5)) * 100);
}

function table(items) {
  const ranked = items.map((it) => ({ ...it, t: total(it) })).sort((a, b) => b.t - a.t);
  const head = el('tr', {}, ...['方式', '総合（100点）', ...CRITERIA.map((c) => c.label), '仕組み', '良い点', '注意点', '費用の目安'].map((h) => el('th', { textContent: h })));
  const rows = ranked.map((it, i) => el('tr', { className: i === 0 ? 'rank1' : '' },
    el('td', { className: 'method', textContent: it.name }),
    el('td', { className: 'total', textContent: String(it.t) }),
    ...CRITERIA.map((c) => el('td', { className: 'score', title: `${it.s[c.id]} / 5` }, el('span', { className: 'dots', textContent: dots(it.s[c.id]) }))),
    el('td', { className: 'wide-cell', textContent: it.how }),
    el('td', { className: 'wide-cell', textContent: it.pros }),
    el('td', { className: 'wide-cell', textContent: it.cons }),
    el('td', { textContent: it.fee })));
  return el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows));
}

function render() {
  document.getElementById('tableA').replaceChildren(table(A));
  document.getElementById('tableB').replaceChildren(table(B));
}

const wbox = document.getElementById('weights');
for (const c of CRITERIA) {
  const out = el('output', { textContent: String(c.w) });
  const input = el('input', { type: 'range', min: 0, max: 5, step: 1, value: c.w });
  input.addEventListener('input', () => { weights[c.id] = Number(input.value); out.textContent = input.value; render(); });
  wbox.append(el('label', {}, el('span', {}, `${c.label}：`, out), input));
}
render();

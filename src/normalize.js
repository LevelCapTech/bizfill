// 会社名・電話番号の表記ゆれ吸収
const LEGAL_FORMS = [
  '株式会社', '有限会社', '合同会社', '合資会社', '合名会社', '一般社団法人', '一般財団法人',
  '(株)', '(有)', '(同)', '㈱', '㈲',
];

export function normalizeName(s = '') {
  let t = String(s).normalize('NFKC').replace(/\s+/g, '');
  for (const f of LEGAL_FORMS) t = t.split(f.normalize('NFKC')).join('');
  // カタカナ→ひらがな（「サクラ」でも「さくら」でも見つかるように）
  t = t.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  return t.toLowerCase();
}

export function normalizePhone(s = '') {
  return String(s).normalize('NFKC').replace(/[^0-9]/g, '');
}

/** 03-1234-5678 → 03-****-5678（画面表示用。全桁は返さない） */
export function maskPhone(s = '') {
  const d = normalizePhone(s);
  if (d.length < 6) return '';
  const head = d.length === 10 && /^0[36]/.test(d) ? 2 : 3; // 03/06 は市外局番2桁
  return `${d.slice(0, head)}-****-${d.slice(-4)}`;
}

/** 日本の固定電話/携帯を E.164 に（Twilio 発信用） */
export function toE164JP(s = '') {
  const d = normalizePhone(s);
  if (!/^0\d{9,10}$/.test(d)) return null;
  return `+81${d.slice(1)}`;
}

export function formatPostal(s = '') {
  const d = normalizePhone(s);
  return d.length === 7 ? `〒${d.slice(0, 3)}-${d.slice(3)}` : '';
}

import { mockProvider } from './mock.js';
import { createHoujinProvider } from './houjin.js';
import { createGbizProvider } from './gbiz.js';
import { createPlacesProvider } from './places.js';
import { normalizeName, normalizePhone } from '../../normalize.js';

export function buildCompanyProviders(env = process.env) {
  const ids = (env.COMPANY_PROVIDERS || 'mock').split(',').map((s) => s.trim()).filter(Boolean);
  return ids.map((id) => {
    switch (id) {
      case 'mock': return mockProvider;
      case 'houjin': return createHoujinProvider({ appId: env.HOUJIN_APP_ID });
      case 'gbiz': return createGbizProvider({ token: env.GBIZ_API_TOKEN, baseUrl: env.GBIZ_BASE_URL });
      case 'places': return createPlacesProvider({ apiKey: env.GOOGLE_PLACES_API_KEY });
      default: throw new Error(`未知の COMPANY_PROVIDERS: ${id}`);
    }
  });
}

/**
 * 複数APIの結果を統合。法人番号 or（名称+住所先頭）で重複排除し、
 * 法人番号系（登記住所）と Places 系（電話番号）の情報を補完し合う。
 */
export async function searchAll(providers, q) {
  const settled = await Promise.allSettled(providers.map((p) => p.search(q)));
  const errors = [];
  const list = [];
  const byCorp = new Map(); // 法人番号 → 候補
  const byNameAddr = new Map(); // 名称＋住所 → 候補[]
  const add = (entry) => {
    const k = nameAddrKey(entry);
    byNameAddr.set(k, [...(byNameAddr.get(k) || []), entry]);
    if (entry.corporateNumber) byCorp.set(entry.corporateNumber, entry);
  };
  settled.forEach((r, i) => {
    if (r.status === 'rejected') { errors.push({ provider: providers[i].id, message: r.reason.message }); return; }
    for (const c of r.value) {
      // 両方に法人番号があれば法人番号で照合。どちらかに無ければ（Places など）名称＋住所で照合
      let prev = c.corporateNumber ? byCorp.get(c.corporateNumber) : undefined;
      if (!prev) {
        prev = (byNameAddr.get(nameAddrKey(c)) || [])
          .find((e) => !e.corporateNumber || !c.corporateNumber || e.corporateNumber === c.corporateNumber);
      }
      if (!prev) { const e = { ...c, sources: [c.source] }; list.push(e); add(e); continue; }
      const hadCorp = prev.corporateNumber;
      for (const k of Object.keys(c)) if (!prev[k] && c[k]) prev[k] = c[k];
      if (!prev.sources.includes(c.source)) prev.sources.push(c.source);
      if (!hadCorp && prev.corporateNumber) byCorp.set(prev.corporateNumber, prev);
    }
  });
  const out = list.map((c) => ({ ...c, phone: c.phone ? normalizePhone(c.phone) : null }));
  // 入力に近い名前を上に
  const n = normalizeName(q);
  out.sort((a, b) => score(b, n) - score(a, n));
  return { candidates: out.slice(0, 10), errors };
}

/** 名称（法人格・表記ゆれを除く）＋住所の先頭（都道府県〜市区町村程度）で同じ会社かを判定するキー */
function nameAddrKey(c) {
  const addr = String(c.address || '').normalize('NFKC').replace(/\s/g, '').replace(/^日本、?/, '').replace(/^〒?\d{3}-?\d{4}/, '');
  return `${normalizeName(c.name)}|${addr.slice(0, 8)}`;
}

function score(c, n) {
  const name = normalizeName(c.name);
  return (name === n ? 3 : name.startsWith(n) ? 2 : 1) + (c.phone ? 0.5 : 0);
}

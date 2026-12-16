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
  const merged = new Map();
  settled.forEach((r, i) => {
    if (r.status === 'rejected') { errors.push({ provider: providers[i].id, message: r.reason.message }); return; }
    for (const c of r.value) {
      const key = c.corporateNumber || `${normalizeName(c.name)}|${c.address.normalize('NFKC').slice(0, 8)}`;
      const prev = merged.get(key);
      if (!prev) { merged.set(key, { ...c, sources: [c.source] }); continue; }
      for (const k of Object.keys(c)) if (!prev[k] && c[k]) prev[k] = c[k];
      if (!prev.sources.includes(c.source)) prev.sources.push(c.source);
    }
  });
  const list = [...merged.values()].map((c) => ({ ...c, phone: c.phone ? normalizePhone(c.phone) : null }));
  // 入力に近い名前を上に
  const n = normalizeName(q);
  list.sort((a, b) => score(b, n) - score(a, n));
  return { candidates: list.slice(0, 10), errors };
}

function score(c, n) {
  const name = normalizeName(c.name);
  return (name === n ? 3 : name.startsWith(n) ? 2 : 1) + (c.phone ? 0.5 : 0);
}

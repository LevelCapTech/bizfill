// 設定の解決：明示したオプション ＞ 設定ファイル ＞ 環境変数 ＞ 既定値
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCompanyProviders } from './providers/company/index.js';
import { buildVerifier } from './providers/verify/index.js';
import { createSimulatedProvisioner } from './provisioner.js';

export const HOUJIN_ATTRIBUTION = 'このサービスは、国税庁法人番号システムのWeb-API機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない。';

export const CONFIG_FILES = ['bizfill.config.mjs', 'bizfill.config.js'];

/** 設定ファイル（ESM, default export）を読み込む。無ければ {} */
export async function loadConfigFile(file, cwd = process.cwd()) {
  const candidates = file ? [path.resolve(cwd, file)] : CONFIG_FILES.map((f) => path.join(cwd, f));
  for (const f of candidates) {
    if (fs.existsSync(f)) {
      const mod = await import(pathToFileURL(f).href);
      const cfg = typeof mod.default === 'function' ? await mod.default() : mod.default;
      return { config: cfg || {}, file: f };
    }
    if (file) throw new Error(`設定ファイルが見つかりません: ${f}`);
  }
  return { config: {}, file: null };
}

/** prospects に文字列（JSONファイルのパス）が来たら読み込む */
export function loadProspects(src, cwd = process.cwd()) {
  if (!src) return [];
  if (typeof src !== 'string') return src;
  const json = JSON.parse(fs.readFileSync(path.resolve(cwd, src), 'utf8'));
  return Array.isArray(json) ? json : json.prospects || [];
}

export function resolveOptions(opts = {}, env = process.env) {
  const providers = opts.companyProviders || buildCompanyProviders(env);
  const verifier = opts.verifier || buildVerifier(env);
  const usesHoujin = providers.some((p) => p.id === 'houjin');
  const branding = {
    appName: 'かんたんお申し込み',
    supportPhone: env.SUPPORT_PHONE || '0120-000-000',
    primaryColor: '#0b5cad',
    termsUrl: null,
    termsText: '（サンプル）本サービスの利用規約がここに入ります。',
    ...(opts.branding || {}),
  };
  branding.attributions = [...(branding.attributions || []), ...(usesHoujin ? [HOUJIN_ATTRIBUTION] : [])];
  const basePath = `/${String(opts.basePath ?? env.BIZFILL_BASE_PATH ?? '/').replace(/^\/+|\/+$/g, '')}`.replace(/^\/$/, '');
  return {
    ...opts,
    providers,
    verifier,
    prospects: loadProspects(opts.prospects ?? env.BIZFILL_PROSPECTS, opts.cwd),
    provisioner: opts.provisioner || createSimulatedProvisioner({ stepMs: Number(env.BIZFILL_DEMO_STEP_MS || 2500) }),
    branding,
    basePath,
    publicBaseUrl: opts.publicBaseUrl ?? env.PUBLIC_BASE_URL ?? '',
    adminToken: opts.adminToken ?? env.ADMIN_TOKEN ?? '',
    showCompare: opts.showCompare ?? env.BIZFILL_SHOW_COMPARE !== 'false',
    trustProxy: opts.trustProxy ?? env.BIZFILL_TRUST_PROXY === 'true',
  };
}

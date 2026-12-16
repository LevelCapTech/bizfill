// HTTP ハンドラー（依存パッケージなし）。単体起動・Express等へのマウントの両方に対応
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildResultTwiml, validateTwilioSignature } from './providers/verify/twilio.js';
import { createService, HttpError } from './service.js';
import { resolveOptions } from './config.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const ID = '([0-9a-f-]{36})';

/**
 * bizfill を組み立てる。
 * @returns {{ handler: Function, service: object, options: object, listen: Function }}
 */
export function createBizfill(userOptions = {}, env = process.env) {
  const o = resolveOptions(userOptions, env);
  // Webhook の公開URL（basePath 込み）。発信時の Gather 先と署名検証で同じものを使う
  const publicBase = (o.publicBaseUrl || o.verifier.publicBaseUrl || '').replace(/\/$/, '');
  const WEBHOOK_PATH = '/api/webhooks/twilio/gather';
  const callbackUrl = (appId, callToken) => `${publicBase}${o.basePath}${WEBHOOK_PATH}?app=${encodeURIComponent(appId)}&t=${encodeURIComponent(callToken)}`;
  const service = createService({ callbackUrl,
    providers: o.providers, verifier: o.verifier, prospects: o.prospects, store: o.store,
    provisioner: o.provisioner, plans: o.plans, onEvent: o.onEvent, limits: o.limits, now: o.now,
  });
  const hits = new Map();

  const clientIp = (req) => (o.trustProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress;
  function rateLimit(req, key, limit, windowMs = 60_000) {
    if (o.rateLimit === false) return;
    const k = `${key}:${clientIp(req)}`; const t = Date.now();
    const arr = (hits.get(k) || []).filter((x) => x > t - windowMs);
    arr.push(t); hits.set(k, arr);
    if (hits.size > 10_000) for (const [hk, hv] of hits) if (!hv.some((x) => x > t - windowMs)) hits.delete(hk);
    if (arr.length > limit) throw new HttpError(429, 'rate_limited', '少し時間をおいてから、もう一度お試しください。');
  }
  function requireAdmin(req) {
    if (!o.adminToken || req.headers.authorization !== `Bearer ${o.adminToken}`) throw new HttpError(401, 'unauthorized', 'unauthorized');
  }

  async function readBody(req) {
    if (req.body && typeof req.body === 'object') return req.body; // Express 等で解析済み
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > 32_768) throw new HttpError(413, 'too_large', 'too large'); chunks.push(c); }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) return {};
    if ((req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
    try { return JSON.parse(raw); } catch { throw new HttpError(400, 'bad_json', 'bad json'); }
  }

  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const publicConfig = () => ({
    companyProviders: o.providers.map((p) => ({ id: p.id, label: p.label })),
    verifier: { id: o.verifier.id, label: o.verifier.label, demo: Boolean(o.verifier.demo) },
    plans: service.plans,
    branding: o.branding,
    showCompare: o.showCompare,
    // 互換用
    supportPhone: o.branding.supportPhone,
  });

  const routes = [
    ['GET', /^\/api\/config$/, () => publicConfig()],
    ['GET', /^\/api\/dm\/([A-Za-z0-9_-]{1,64})$/, async (req, [code]) => {
      rateLimit(req, 'dm', 30);
      const p = await service.dmPrefill(code);
      if (!p) throw new HttpError(404, 'dm_not_found', 'DMのコードが見つかりませんでした。');
      return p;
    }],
    ['GET', /^\/api\/companies$/, (req, _m, url) => { rateLimit(req, 'search', 20); return service.search(url.searchParams.get('q')); }],
    ['POST', /^\/api\/applications$/, async (req) => { rateLimit(req, 'create', 10); return service.createApplication(await readBody(req)); }],
    ['GET', new RegExp(`^/api/applications/${ID}$`), (_req, [id]) => service.get(id)],
    ['PATCH', new RegExp(`^/api/applications/${ID}$`), async (req, [id]) => service.updateDetails(id, await readBody(req))],
    ['POST', new RegExp(`^/api/applications/${ID}/phone$`), async (req, [id]) => service.setSelfReportedPhone(id, (await readBody(req)).phone)],
    ['POST', new RegExp(`^/api/applications/${ID}/verification$`), async (req, [id]) => { rateLimit(req, 'call', 5); return service.startVerification(id); }],
    ['POST', new RegExp(`^/api/applications/${ID}/verification/demo-keypad$`), async (req, [id]) => service.demoKeypad(id, (await readBody(req)).digits)],
    ['POST', new RegExp(`^/api/applications/${ID}/submit$`), async (req, [id]) => service.submit(id, await readBody(req))],
    ['GET', new RegExp(`^/api/admin/applications/${ID}$`), async (req, [id]) => { requireAdmin(req); return service.get(id); }],
    ['POST', new RegExp(`^/api/admin/applications/${ID}/approve$`), async (req, [id]) => { requireAdmin(req); return service.approveManually(id); }],
    ['POST', new RegExp(`^/api/admin/applications/${ID}/provisioning$`), async (req, [id]) => { requireAdmin(req); return service.reportProvisioning(id, await readBody(req)); }],
  ];

  async function handleTwilioGather(req, res, url, pathname) {
    const params = await readBody(req);
    const fullUrl = `${publicBase}${o.basePath}${pathname}${url.search}`;
    if (!o.verifier.authToken || !validateTwilioSignature(o.verifier.authToken, fullUrl, params, req.headers['x-twilio-signature'])) {
      res.writeHead(403); return res.end();
    }
    let ok = false;
    try { ok = (await service.receiveDigits(url.searchParams.get('app'), url.searchParams.get('t'), String(params.Digits || ''))).ok; } catch { ok = false; }
    res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
    res.end(buildResultTwiml(ok));
  }

  function serveStatic(req, res, pathname) {
    let p = decodeURIComponent(pathname);
    if (p === '/') p = '/index.html';
    if (!path.extname(p)) p += '.html';
    if (!o.showCompare && /^\/compare\./.test(p)) p = '/__none__';
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('ページが見つかりません'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  }

  /** (req, res, next?) — next があれば basePath 外のリクエストを次へ回す */
  async function handler(req, res, next) {
    const url = new URL(req.originalUrl || req.url, 'http://localhost');
    let pathname = url.pathname;
    if (o.basePath) {
      if (pathname === o.basePath) { res.writeHead(301, { Location: `${o.basePath}/${url.search}` }); return res.end(); }
      if (!pathname.startsWith(`${o.basePath}/`)) {
        if (next) return next();
        res.writeHead(404); return res.end();
      }
      pathname = pathname.slice(o.basePath.length);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    try {
      if (req.method === 'POST' && pathname === WEBHOOK_PATH) return await handleTwilioGather(req, res, url, pathname);
      if (pathname.startsWith('/api/')) {
        for (const [method, re, fn] of routes) {
          const m = pathname.match(re);
          if (m && req.method === method) return json(res, 200, await fn(req, m.slice(1), url));
        }
        throw new HttpError(404, 'not_found', 'not found');
      }
      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
      res.writeHead(405); res.end();
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: e.code, message: e.message });
      console.error('[bizfill]', e);
      json(res, 500, { error: 'internal', message: '申し訳ありません。時間をおいてもう一度お試しください。' });
    }
  }

  return {
    handler,
    service,
    options: o,
    /** 単体のHTTPサーバーとして起動 */
    listen(port = 3000, host) {
      const server = http.createServer(handler);
      return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
    },
  };
}

/** 互換用：http.Server を返す */
export function createServer(options, env) {
  return http.createServer(createBizfill(options, env).handler);
}

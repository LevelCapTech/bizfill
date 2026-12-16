import type { IncomingMessage, ServerResponse, Server } from 'node:http';

export interface CompanyCandidate {
  corporateNumber: string | null;
  name: string;
  kana?: string;
  postalCode: string;
  address: string;
  phone: string | null;
  representative?: string;
  placeId?: string;
  source: string;
}

/** 会社名検索プロバイダー */
export interface CompanyProvider {
  id: string;
  label: string;
  search(query: string): Promise<CompanyCandidate[]>;
}

/** 店舗電話の確認プロバイダー */
export interface PhoneVerifier {
  id: string;
  label: string;
  /** true のとき画面にデモ用キーパッドを出す（本番では false） */
  demo?: boolean;
  authToken?: string;
  publicBaseUrl?: string;
  /** callbackUrl: 押された番号を送り返す先（basePath 込み）。createBizfill 経由では常に渡される */
  startCall(args: { to: string; appId: string; callToken: string; companyName: string; callbackUrl?: string }): Promise<{ callId: string }>;
}

/** DM送付先（QRコードの ?dm=code に対応） */
export interface Prospect {
  code: string;
  companyName: string;
  corporateNumber?: string | null;
  postalCode?: string;
  address?: string;
  /** 自社が保持している店舗電話。確認電話の発信先として信頼される */
  phone?: string;
  plan?: string;
}

export interface Plan { id: string; label: string; price?: string; note?: string; default?: boolean }

export interface Store {
  get(key: string): Promise<any> | any;
  set(key: string, value: any, ttlMs?: number): Promise<void> | void;
}

export type VerificationStatus = 'need_phone' | 'not_started' | 'calling' | 'call_failed' | 'failed' | 'expired' | 'locked' | 'manual_review' | 'verified';
export type ApplicationStatus = 'draft' | 'provisioning' | 'active' | 'error';
export type StepStatus = 'waiting' | 'running' | 'done' | 'error';

export interface Application {
  id: string;
  dmCode: string | null;
  company: { name: string; address: string; postalCode: string; corporateNumber: string | null; representative: string };
  contact: { name: string; email: string };
  plan: string;
  phoneMasked: string;
  phoneSource: 'dm_list' | 'public_listing' | 'self_reported' | null;
  verification: { status: VerificationStatus; code: string | null; expiresAt: number | null; callsLeft: number; verifiedAt: number | null };
  canSubmit: boolean;
  status: ApplicationStatus;
  submittedAt: number | null;
  accountId: string | null;
  message: string | null;
  provisioning: { key: string; label: string; status: StepStatus }[] | null;
}

export interface ProvisioningContext {
  step(key: string, status: StepStatus): Promise<Application>;
  complete(result?: { accountId?: string; message?: string }): Promise<Application>;
  fail(message: string): Promise<Application>;
}

export interface Provisioner {
  steps: { key: string; label: string }[];
  start(application: Application, ctx: ProvisioningContext): Promise<void>;
}

export type BizfillEvent = 'application.created' | 'verification.verified' | 'verification.manual_review' | 'application.submitted' | 'application.active' | 'application.failed';

export interface Branding {
  appName?: string;
  supportPhone?: string;
  primaryColor?: string;
  termsUrl?: string | null;
  termsText?: string;
  /** フッターに出す出典表示（法人番号APIを使うと自動追加） */
  attributions?: string[];
}

export interface Limits { codeTtlMs?: number; maxCalls?: number; maxWrong?: number; candidateTtlMs?: number; applicationTtlMs?: number }

export interface BizfillOptions {
  /** 省略時は環境変数 COMPANY_PROVIDERS から組み立て */
  companyProviders?: CompanyProvider[];
  /** 省略時は環境変数 PHONE_VERIFIER から組み立て */
  verifier?: PhoneVerifier;
  /** 配列・JSONファイルのパス・検索関数 */
  prospects?: Prospect[] | string | ((code: string) => Prospect | undefined | Promise<Prospect | undefined>);
  store?: Store;
  provisioner?: Provisioner;
  plans?: Plan[];
  onEvent?: (type: BizfillEvent, application: Application) => void | Promise<void>;
  branding?: Branding;
  /** 例: '/apply'。Express等のサブパスにマウントするとき */
  basePath?: string;
  /** Twilio Webhook の署名検証に使う公開URL */
  publicBaseUrl?: string;
  /** 担当者API（承認・進捗通知）の Bearer トークン */
  adminToken?: string;
  showCompare?: boolean;
  trustProxy?: boolean;
  rateLimit?: boolean;
  limits?: Limits;
  cwd?: string;
}

export interface Bizfill {
  handler(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void>;
  service: BizfillService;
  options: Required<Pick<BizfillOptions, 'branding' | 'basePath'>> & BizfillOptions & { providers: CompanyProvider[]; verifier: PhoneVerifier };
  listen(port?: number, host?: string): Promise<Server>;
}

export interface BizfillService {
  plans: Plan[];
  dmPrefill(code: string): Promise<{ code: string; companyName: string; plan: string | null; phoneMasked: string } | null>;
  search(q: string): Promise<{ candidates: (Omit<CompanyCandidate, 'phone' | 'source'> & { id: string; sources: string[]; hasPhone: boolean; phoneMasked: string })[]; errors: { provider: string; message: string }[] }>;
  createApplication(args: { candidateId: string; dmCode?: string }): Promise<Application>;
  setSelfReportedPhone(id: string, phone: string): Promise<Application>;
  startVerification(id: string): Promise<Application>;
  receiveDigits(id: string, callToken: string, digits: string): Promise<{ ok: boolean; application: Application }>;
  demoKeypad(id: string, digits: string): Promise<Application>;
  approveManually(id: string): Promise<Application>;
  updateDetails(id: string, details: { contactName?: string; email?: string; plan?: string }): Promise<Application>;
  submit(id: string, args: { agreed: boolean }): Promise<Application>;
  reportProvisioning(id: string, ev: { type: 'step'; key: string; status: StepStatus } | { type: 'complete'; accountId?: string; message?: string } | { type: 'fail'; message?: string }): Promise<Application>;
  get(id: string): Promise<Application>;
}

export function createBizfill(options?: BizfillOptions, env?: NodeJS.ProcessEnv): Bizfill;
export function createServer(options?: BizfillOptions, env?: NodeJS.ProcessEnv): Server;
export function createService(options: { providers: CompanyProvider[]; verifier: PhoneVerifier; prospects?: BizfillOptions['prospects']; store?: Store; provisioner?: Provisioner; plans?: Plan[]; onEvent?: BizfillOptions['onEvent']; limits?: Limits; now?: () => number; callbackUrl?: (appId: string, callToken: string) => string }): BizfillService;
export function createMemoryStore(options?: { now?: () => number }): Store;
export function createSimulatedProvisioner(options?: { steps?: { key: string; label: string }[]; stepMs?: number }): Provisioner;
export const DEFAULT_STEPS: { key: string; label: string }[];
export const DEFAULT_PLANS: Plan[];
export const HOUJIN_ATTRIBUTION: string;

export const mockProvider: CompanyProvider;
export function createHoujinProvider(o: { appId: string; fetchImpl?: typeof fetch }): CompanyProvider;
export function createGbizProvider(o: { token: string; baseUrl?: string; fetchImpl?: typeof fetch }): CompanyProvider;
export function createPlacesProvider(o: { apiKey: string; fetchImpl?: typeof fetch }): CompanyProvider;
export function buildCompanyProviders(env?: NodeJS.ProcessEnv): CompanyProvider[];
export function searchAll(providers: CompanyProvider[], q: string): Promise<{ candidates: (CompanyCandidate & { sources: string[] })[]; errors: { provider: string; message: string }[] }>;
export function parseHoujinXml(xml: string): CompanyCandidate[];
export function parseGbiz(json: unknown): CompanyCandidate[];
export function parsePlaces(json: unknown): CompanyCandidate[];

export function createMockVerifier(): PhoneVerifier & { calls: { callId: string; to: string; appId: string }[] };
export function createTwilioVerifier(o: { accountSid: string; authToken: string; from: string; publicBaseUrl: string; fetchImpl?: typeof fetch }): PhoneVerifier;
export function buildVerifier(env?: NodeJS.ProcessEnv): PhoneVerifier;
export function validateTwilioSignature(authToken: string, url: string, params: Record<string, string>, signature: string | undefined): boolean;
export function buildGatherTwiml(actionUrl: string, companyName: string): string;
export function buildResultTwiml(ok: boolean): string;

export function normalizeName(s?: string): string;
export function normalizePhone(s?: string): string;
export function maskPhone(s?: string): string;
export function toE164JP(s?: string): string | null;
export function formatPostal(s?: string): string;
export function loadEnvFile(file: string): void;
export function loadConfigFile(file?: string, cwd?: string): Promise<{ config: BizfillOptions; file: string | null }>;
export function loadProspects(src: BizfillOptions['prospects'], cwd?: string): Prospect[] | ((code: string) => any);
export function resolveOptions(options?: BizfillOptions, env?: NodeJS.ProcessEnv): any;
export class HttpError extends Error { status: number; code: string; constructor(status: number, code: string, message: string) }

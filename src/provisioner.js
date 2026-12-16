// プロビジョニング（申込確定後の利用開始処理）
// インターフェース：{ steps: [{key,label}], start(app, ctx) }
//   ctx.step(key, 'running'|'done')、ctx.complete({ accountId?, message? })、ctx.fail(message)
// 外部のジョブ基盤で処理する場合は start で投入し、完了時に service.reportProvisioning(...) を呼ぶ。
export const DEFAULT_STEPS = [
  { key: 'accepted', label: 'お申し込みを受け付けました' },
  { key: 'contract', label: 'ご契約を登録しています' },
  { key: 'account', label: 'アカウントを作成しています' },
  { key: 'setup', label: 'お店の情報を設定しています' },
  { key: 'ready', label: 'ご利用開始の準備ができました' },
];

/** デモ用：一定間隔で各ステップを完了させる */
export function createSimulatedProvisioner({ steps = DEFAULT_STEPS, stepMs = 2500 } = {}) {
  return {
    steps,
    async start(app, ctx) {
      let i = 0;
      const next = async () => {
        try {
          await ctx.step(steps[i].key, 'done');
          i += 1;
          if (i >= steps.length) return ctx.complete({});
          await ctx.step(steps[i].key, 'running');
          setTimeout(next, stepMs).unref?.();
        } catch (e) { console.error('[bizfill] provisioning', e); }
      };
      await ctx.step(steps[0].key, 'running');
      setTimeout(next, Math.min(stepMs, 300)).unref?.();
    },
  };
}

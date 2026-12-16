// bizfill の設定ファイル（npx bizfill start で自動的に読み込まれます）
// APIキーなどの秘密情報は .env に書き、このファイルには書かないでください。

/** @type {import('bizfill').BizfillOptions} */
export default {
  // DM送付先リスト（QRコードの ?dm=コード → 会社名・所在地・店舗電話）
  // 配列・JSONファイルのパス・(code) => prospect を返す関数のどれでも指定できます。
  prospects: './prospects.json',

  // 画面の名前・色・問い合わせ電話
  branding: {
    appName: 'かんたんお申し込み',
    supportPhone: '0120-000-000',
    primaryColor: '#0b5cad',
    // termsUrl: 'https://example.jp/terms',
  },

  // プラン（default: true のものが初期選択）
  plans: [
    { id: 'light', label: 'ライト', price: '月額 1,980円（税込）', note: 'まずは基本機能だけ' },
    { id: 'standard', label: 'スタンダード', price: '月額 3,980円（税込）', note: 'いちばん選ばれています', default: true },
  ],

  // 申込の各段階で呼ばれます（社内通知・CRM連携など）
  async onEvent(type, application) {
    // type: application.created / verification.verified / verification.manual_review /
    //       application.submitted / application.active / application.failed
    console.log(`[event] ${type}`, application.id, application.company.name);
  },

  // 申込確定後の利用開始処理。省略するとデモ用の擬似処理になります。
  // provisioner: {
  //   steps: [{ key: 'accepted', label: 'お申し込みを受け付けました' }, { key: 'account', label: 'アカウントを作成しています' }],
  //   async start(application, ctx) {
  //     await ctx.step('accepted', 'done');
  //     await ctx.step('account', 'running');
  //     const account = await createAccountInYourSystem(application);
  //     await ctx.complete({ accountId: account.id, message: 'ログイン方法をメールでお送りしました。' });
  //   },
  // },
};

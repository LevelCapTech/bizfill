// Twilio Programmable Voice による自動音声発信（店舗の固定電話あて）
// 画面に表示した4桁を、電話機のボタンで押してもらう（逆OTP方式）。
import crypto from 'node:crypto';

const escapeXml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

export function buildGatherTwiml(actionUrl, companyName) {
  const say = (t) => `<Say language="ja-JP" voice="Polly.Mizuki">${escapeXml(t)}</Say>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response>`
    + `<Gather input="dtmf" numDigits="4" timeout="20" action="${escapeXml(actionUrl)}" method="POST">`
    + say(`こちらは、お申し込みの確認のお電話です。${companyName}さまの、お申し込み画面に表示されている、4けたの番号を、電話のボタンで押してください。`)
    + say('もう一度申し上げます。画面の、4けたの番号を、押してください。')
    + `</Gather>`
    + say('番号が確認できませんでした。お手数ですが、画面から、もう一度お試しください。')
    + `</Response>`;
}

export function buildResultTwiml(ok) {
  const t = ok ? '確認できました。ありがとうございます。画面にお戻りください。' : '番号が一致しませんでした。画面から、もう一度お試しください。';
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="ja-JP" voice="Polly.Mizuki">${t}</Say></Response>`;
}

/** X-Twilio-Signature 検証 */
export function validateTwilioSignature(authToken, url, params, signature) {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(expected); const b = Buffer.from(signature || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createTwilioVerifier({ accountSid, authToken, from, publicBaseUrl, fetchImpl = fetch }) {
  for (const [k, v] of Object.entries({ TWILIO_ACCOUNT_SID: accountSid, TWILIO_AUTH_TOKEN: authToken, TWILIO_FROM_NUMBER: from, PUBLIC_BASE_URL: publicBaseUrl })) {
    if (!v) throw new Error(`${k} が未設定です`);
  }
  return {
    id: 'twilio',
    label: '自動音声発信（Twilio）',
    demo: false,
    authToken,
    publicBaseUrl,
    /** basePath なしで使う場合の既定。createBizfill 経由では callbackUrl（basePath 込み）が渡される */
    gatherUrl(appId, callToken) {
      return `${publicBaseUrl.replace(/\/$/, '')}/api/webhooks/twilio/gather?app=${encodeURIComponent(appId)}&t=${encodeURIComponent(callToken)}`;
    },
    async startCall({ to, appId, callToken, companyName, callbackUrl }) {
      const body = new URLSearchParams({
        To: to, From: from,
        Twiml: buildGatherTwiml(callbackUrl || this.gatherUrl(appId, callToken), companyName),
        Timeout: '30', MachineDetection: 'Enable',
      });
      const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls.json`, {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`Twilio ${res.status}: ${await res.text()}`);
      const json = await res.json();
      return { callId: json.sid };
    },
  };
}

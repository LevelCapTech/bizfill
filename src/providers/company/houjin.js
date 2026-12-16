// 国税庁 法人番号システム Web-API（Ver.4）
// https://www.houjin-bangou.nta.go.jp/webapi/
// - 要アプリケーションID（無料・発行に数週間）
// - 法人の「登記上の本店所在地」が取れる。電話番号・個人事業主は対象外
const ENDPOINT = 'https://api.houjin-bangou.nta.go.jp/4/name';

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? m[1].trim() : '';
}

/** type=12（XML / Unicode）のレスポンスを候補配列に変換 */
export function parseHoujinXml(xml) {
  const blocks = xml.match(/<corporation>[\s\S]*?<\/corporation>/g) || [];
  return blocks
    .filter((b) => !tag(b, 'closeDate')) // 閉鎖法人は除外
    .map((b) => ({
      corporateNumber: tag(b, 'corporateNumber'),
      name: tag(b, 'name'),
      kana: tag(b, 'furigana'),
      postalCode: tag(b, 'postCode'),
      address: `${tag(b, 'prefectureName')}${tag(b, 'cityName')}${tag(b, 'streetNumber')}`,
      phone: null,
      source: 'houjin',
    }));
}

export function createHoujinProvider({ appId, fetchImpl = fetch }) {
  if (!appId) throw new Error('HOUJIN_APP_ID が未設定です');
  return {
    id: 'houjin',
    label: '国税庁 法人番号公表サイト',
    async search(q) {
      const url = new URL(ENDPOINT);
      url.search = new URLSearchParams({
        id: appId, name: q, type: '12', mode: '2', target: '1', kind: '03', close: '0',
      }).toString();
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`houjin API ${res.status}`);
      return parseHoujinXml(await res.text()).slice(0, 20);
    },
  };
}

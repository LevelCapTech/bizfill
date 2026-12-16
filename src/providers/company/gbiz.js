// gBizINFO（経済産業省）REST API
// https://info.gbiz.go.jp/api/index.html
// - 要APIトークン（利用申請）。法人番号データ＋代表者名など補足情報あり
export function parseGbiz(json) {
  const list = json['hojin-infos'] || json.hojinInfos || [];
  return list.map((h) => ({
    corporateNumber: h.corporate_number || h.corporateNumber || null,
    name: h.name,
    kana: h.kana || '',
    postalCode: h.postal_code || h.postalCode || '',
    address: h.location || '',
    representative: h.representative_name || h.representativeName || '',
    phone: null,
    source: 'gbiz',
  }));
}

export function createGbizProvider({ token, baseUrl, fetchImpl = fetch }) {
  if (!token) throw new Error('GBIZ_API_TOKEN が未設定です');
  return {
    id: 'gbiz',
    label: 'gBizINFO',
    async search(q) {
      const url = new URL(baseUrl || 'https://info.gbiz.go.jp/hojin/v1/hojin');
      url.searchParams.set('name', q);
      url.searchParams.set('exist_flg', 'true');
      url.searchParams.set('limit', '20');
      const res = await fetchImpl(url, {
        headers: { 'X-hojinInfo-api-token': token, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`gBizINFO API ${res.status}`);
      return parseGbiz(await res.json());
    },
  };
}

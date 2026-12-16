// Google Places API (New) Text Search
// https://developers.google.com/maps/documentation/places/web-service/text-search
// - 店舗（屋号）の所在地＋公開電話番号が取れる。個人事業主の店舗にも強い
// - 従量課金。利用規約上、結果の長期保存に制限があるため照合用途に限定
export function parsePlaces(json) {
  return (json.places || []).map((p) => ({
    corporateNumber: null,
    placeId: p.id,
    name: p.displayName?.text || '',
    kana: '',
    postalCode: '',
    address: (p.formattedAddress || '').replace(/^日本、?\s*/, '').replace(/^〒\d{3}-\d{4}\s*/, ''),
    phone: p.nationalPhoneNumber || null,
    source: 'places',
  }));
}

export function createPlacesProvider({ apiKey, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('GOOGLE_PLACES_API_KEY が未設定です');
  return {
    id: 'places',
    label: 'Google Places',
    async search(q) {
      const res = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber',
        },
        body: JSON.stringify({ textQuery: q, languageCode: 'ja', regionCode: 'JP', pageSize: 10 }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`Places API ${res.status}`);
      return parsePlaces(await res.json());
    },
  };
}

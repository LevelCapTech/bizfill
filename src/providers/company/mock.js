// デモ用の架空データ（実在しない会社・番号）
import { normalizeName } from '../../normalize.js';

const DATA = [
  { corporateNumber: '9999000000011', name: 'さくら食堂', kana: 'サクラショクドウ', postalCode: '1300001', address: '東京都墨田区吾妻橋9-9-9', phone: '0399990011' },
  { corporateNumber: '9999000000012', name: '株式会社さくら食堂', kana: 'サクラショクドウ', postalCode: '8100001', address: '福岡県福岡市中央区天神9-9-9', phone: '0929990012' },
  { corporateNumber: '9999000000013', name: '有限会社さくら商店', kana: 'サクラショウテン', postalCode: '9800001', address: '宮城県仙台市青葉区中央9-9-9', phone: '0229990013' },
  { corporateNumber: '9999000000022', name: '有限会社松井工務店', kana: 'マツイコウムテン', postalCode: '4600002', address: '愛知県名古屋市中区丸の内9-9-9', phone: '0529990022' },
  { corporateNumber: '9999000000023', name: '松井工務店株式会社', kana: 'マツイコウムテン', postalCode: '3700001', address: '群馬県高崎市高松町9-9', phone: null },
  { corporateNumber: null, name: '花よし', kana: 'ハナヨシ', postalCode: '6040000', address: '京都府京都市中京区9-9', phone: '0759990033' },
  { corporateNumber: '9999000000044', name: '株式会社みどり理容室', kana: 'ミドリリヨウシツ', postalCode: '5300001', address: '大阪府大阪市北区梅田9-9-9', phone: '0699990044' },
];

export const mockProvider = {
  id: 'mock',
  label: 'デモデータ',
  async search(q) {
    const n = normalizeName(q);
    if (!n) return [];
    return DATA.filter((d) => normalizeName(d.name).includes(n) || normalizeName(d.kana).includes(n))
      .map((d) => ({ ...d, source: 'mock' }));
  },
};

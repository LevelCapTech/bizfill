import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHoujinXml, createHoujinProvider } from '../src/providers/company/houjin.js';
import { parseGbiz } from '../src/providers/company/gbiz.js';
import { parsePlaces } from '../src/providers/company/places.js';
import { searchAll } from '../src/providers/company/index.js';
import { validateTwilioSignature, buildGatherTwiml } from '../src/providers/verify/twilio.js';
import { maskPhone, toE164JP, normalizeName } from '../src/normalize.js';
import crypto from 'node:crypto';

const HOUJIN_XML = `<?xml version="1.0" encoding="UTF-8"?><corporations><lastUpdateDate>2026-12-14</lastUpdateDate><count>2</count>
<corporation><sequenceNumber>1</sequenceNumber><corporateNumber>9999000000011</corporateNumber><name>株式会社テスト食堂</name><prefectureName>東京都</prefectureName><cityName>墨田区</cityName><streetNumber>吾妻橋９－９</streetNumber><postCode>1300001</postCode><closeDate></closeDate><furigana>テストショクドウ</furigana></corporation>
<corporation><sequenceNumber>2</sequenceNumber><corporateNumber>9999000000099</corporateNumber><name>テスト食堂有限会社</name><prefectureName>大阪府</prefectureName><cityName>北区</cityName><streetNumber>1</streetNumber><postCode>5300001</postCode><closeDate>2020-01-01</closeDate></corporation>
</corporations>`;

test('法人番号API: XMLを候補に変換し、閉鎖法人は除外', () => {
  const r = parseHoujinXml(HOUJIN_XML);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0], { corporateNumber: '9999000000011', name: '株式会社テスト食堂', kana: 'テストショクドウ', postalCode: '1300001', address: '東京都墨田区吾妻橋９－９', phone: null, source: 'houjin' });
});

test('法人番号API: 正しいクエリで呼び出す', async () => {
  let called;
  const p = createHoujinProvider({ appId: 'APPID', fetchImpl: async (url) => { called = new URL(url); return new Response(HOUJIN_XML); } });
  await p.search('テスト食堂');
  assert.equal(called.origin + called.pathname, 'https://api.houjin-bangou.nta.go.jp/4/name');
  assert.equal(called.searchParams.get('id'), 'APPID');
  assert.equal(called.searchParams.get('name'), 'テスト食堂');
  assert.equal(called.searchParams.get('type'), '12');
  assert.equal(called.searchParams.get('mode'), '2');
});

test('gBizINFO / Places のレスポンス変換', () => {
  assert.equal(parseGbiz({ 'hojin-infos': [{ corporate_number: '1', name: 'A', location: '東京都', postal_code: '1000001', representative_name: '山田' }] })[0].representative, '山田');
  const p = parsePlaces({ places: [{ id: 'x', displayName: { text: '花よし' }, formattedAddress: '日本、〒604-0000 京都府京都市中京区9-9', nationalPhoneNumber: '075-999-0033' }] })[0];
  assert.equal(p.address, '京都府京都市中京区9-9');
  assert.equal(p.phone, '075-999-0033');
});

test('複数APIの統合：法人番号で重複排除し、電話番号を補完。片方が失敗しても結果を返す', async () => {
  const a = { id: 'houjin', search: async () => [{ corporateNumber: '1', name: '株式会社A', address: '東京都千代田区1', postalCode: '1000001', phone: null, source: 'houjin' }] };
  // Places は法人番号を返さない（parsePlaces は corporateNumber: null）。名称＋住所で照合されること
  const b = { id: 'places', search: async () => parsePlaces({ places: [{ id: 'p1', displayName: { text: 'A' }, formattedAddress: '日本、〒100-0001 東京都千代田区1-1', nationalPhoneNumber: '03-0000-0000' }] }) };
  const bad = { id: 'gbiz', search: async () => { throw new Error('down'); } };
  const r = await searchAll([a, b, bad], 'A');
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].phone, '0300000000');
  assert.deepEqual(r.candidates[0].sources, ['houjin', 'places']);
  assert.equal(r.errors[0].provider, 'gbiz');
  assert.equal(r.candidates[0].corporateNumber, '1');
});

test('複数APIの統合：Places が先に来ても法人番号側と統合／法人番号が違えば別の会社', async () => {
  const places = { id: 'places', search: async () => [{ corporateNumber: null, name: 'さくら食堂', address: '東京都墨田区吾妻橋9-9', postalCode: '', phone: '0399990011', source: 'places' }] };
  const houjin = { id: 'houjin', search: async () => [
    { corporateNumber: '11', name: '株式会社さくら食堂', address: '東京都墨田区吾妻橋9-9-9', postalCode: '1300001', phone: null, source: 'houjin' },
    { corporateNumber: '22', name: 'さくら食堂株式会社', address: '東京都墨田区吾妻橋9-9-9', postalCode: '1300001', phone: null, source: 'houjin' },
  ] };
  const r = await searchAll([places, houjin], 'さくら食堂');
  assert.equal(r.candidates.length, 2);
  const merged = r.candidates.find((c) => c.corporateNumber === '11');
  assert.equal(merged.phone, '0399990011');
  assert.deepEqual(merged.sources, ['places', 'houjin']);
  assert.equal(r.candidates.find((c) => c.corporateNumber === '22').phone, null);
});

test('Twilio 署名検証と TwiML', () => {
  const token = 'secret'; const url = 'https://ex.jp/api/webhooks/twilio/gather?app=1&t=2';
  const params = { Digits: '1234', CallSid: 'CA1' };
  const sig = crypto.createHmac('sha1', token).update(url + 'CallSidCA1Digits1234').digest('base64');
  assert.equal(validateTwilioSignature(token, url, params, sig), true);
  assert.equal(validateTwilioSignature(token, url, { ...params, Digits: '0000' }, sig), false);
  const xml = buildGatherTwiml(url, 'A&B');
  assert.match(xml, /numDigits="4"/);
  assert.match(xml, /app=1&amp;t=2/);
  assert.match(xml, /A&amp;B/);
});

test('正規化ユーティリティ', () => {
  assert.equal(maskPhone('03-9999-0011'), '03-****-0011');
  assert.equal(maskPhone('0759990033'), '075-****-0033');
  assert.equal(toE164JP('075-999-0033'), '+81759990033');
  assert.equal(toE164JP('12345'), null);
  assert.equal(normalizeName('（株）さくら　食堂'), normalizeName('さくら食堂'));
});

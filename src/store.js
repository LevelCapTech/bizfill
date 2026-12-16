// 保存先のインターフェース：get(key) / set(key, value, ttlMs?)（どちらも Promise 可）
// 既定はメモリ。複数台構成や再起動対策には Redis や DB 実装に差し替える。
export function createMemoryStore({ now = () => Date.now() } = {}) {
  const m = new Map();
  return {
    async get(key) {
      const e = m.get(key);
      if (!e) return undefined;
      if (e.expires && e.expires < now()) { m.delete(key); return undefined; }
      return structuredClone(e.value);
    },
    async set(key, value, ttlMs) {
      m.set(key, { value: structuredClone(value), expires: ttlMs ? now() + ttlMs : 0 });
    },
  };
}

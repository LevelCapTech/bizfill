// デモ用：実際には発信しない。画面の「デモ：電話で番号を押した」で入力を模擬する
export function createMockVerifier() {
  const calls = [];
  return {
    id: 'mock',
    label: 'デモ（実発信なし）',
    demo: true,
    calls,
    async startCall({ to, appId }) {
      const callId = `mock-${Date.now()}`;
      calls.push({ callId, to, appId });
      return { callId };
    },
  };
}

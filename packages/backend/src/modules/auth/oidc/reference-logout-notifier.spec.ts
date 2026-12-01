import { Logger } from '@nestjs/common';
import { ReferenceLogoutNotifier } from './reference-logout-notifier';

/**
 * d1282: Rete のログアウトで reference の自前 JWT（sp_access_token）を失効させる通知。
 * 送り先 URL・ヘッダ・ボディが契約どおりであることと、失敗系（非 2xx / 到達不能 / タイムアウト /
 * credential 未設定）で **throw しない**（止めない側・operational-policy §3）ことを固定する。
 * 併せて token / sub がログへ漏れないこと（§2）を固定する。
 */
describe('ReferenceLogoutNotifier (d1282)', () => {
  let notifier: ReferenceLogoutNotifier;
  const realFetch = globalThis.fetch;
  let warnSpy: jest.SpyInstance;

  function setToken(value: string | undefined) {
    if (value === undefined) delete process.env.INTEGRATION_SERVICE_TOKEN;
    else process.env.INTEGRATION_SERVICE_TOKEN = value;
  }

  beforeEach(() => {
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    delete process.env.REFERENCE_INTEGRATION_API_URL;
    notifier = new ReferenceLogoutNotifier();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.REFERENCE_INTEGRATION_API_URL;
    setToken(undefined);
    warnSpy.mockRestore();
  });

  it('credential 未設定は送信せず縮退する（throw しない・fail-closed）', async () => {
    const fetchSpy = jest.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    setToken(undefined);

    await expect(notifier.notify('acc-1')).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('契約どおりの URL・メソッド・ヘッダ・ボディで POST する', async () => {
    const fetchSpy = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { revoked: 1 } }),
    }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    setToken('service-token-value');
    process.env.REFERENCE_INTEGRATION_API_URL = 'http://localhost:3001/api/v1';

    await notifier.notify('acc-1');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    // 既定ポートの重複・二重スラッシュを作らない（base の末尾スラッシュは落とす）。
    expect(url).toBe('http://localhost:3001/api/v1/integration/auth/session-revocations');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      'x-service-token': 'service-token-value',
    });
    expect(init.body).toBe(JSON.stringify({ sub: 'acc-1' }));
    expect(init.signal).toBeDefined();
  });

  it('REFERENCE_INTEGRATION_API_URL 未設定なら既定の localhost:3001 へ送る', async () => {
    const fetchSpy = jest.fn(async () => ({ ok: true, status: 200 }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    setToken('service-token-value');

    await notifier.notify('acc-1');

    expect((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe(
      'http://localhost:3001/api/v1/integration/auth/session-revocations',
    );
  });

  it('base URL の末尾スラッシュが二重スラッシュを作らない', async () => {
    const fetchSpy = jest.fn(async () => ({ ok: true, status: 200 }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    setToken('service-token-value');
    process.env.REFERENCE_INTEGRATION_API_URL = 'http://ref.example.com/api/v1/';

    await notifier.notify('acc-1');

    expect((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe(
      'http://ref.example.com/api/v1/integration/auth/session-revocations',
    );
  });

  it.each([400, 401, 500])(
    '非 2xx（HTTP %i）は warn のみで throw しない（ログアウトを止めない）',
    async (status) => {
      globalThis.fetch = (async () => ({
        ok: false,
        status,
        json: async () => ({ error: 'ng' }),
      })) as unknown as typeof fetch;
      setToken('service-token-value');

      await expect(notifier.notify('acc-1')).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      // 応答本文・token はログへ出さない（§2）。
      const logged = warnSpy.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain(`HTTP ${status}`);
      expect(logged).not.toContain('service-token-value');
      expect(logged).not.toContain('acc-1');
    },
  );

  it('到達不能（fetch が reject）は warn のみで throw しない', async () => {
    globalThis.fetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    setToken('service-token-value');

    await expect(notifier.notify('acc-1')).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('タイムアウト（abort で fetch が reject）も warn のみで throw しない', async () => {
    globalThis.fetch = (async () => {
      throw new DOMException('This operation was aborted', 'AbortError');
    }) as unknown as typeof fetch;
    setToken('service-token-value');

    await expect(notifier.notify('acc-1')).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  // d1354: タイムアウトは「3 秒で abort する」ことが要件。fetch が reject する形だけを見ていると、
  // setTimeout を外して無限に待つ実装に戻しても緑のままだった（応答前に await するため、
  // ログアウト操作が reference の応答待ちで固まる）。
  it('3 秒で abort する（応答が返らない reference で待ち続けない・d1354）', async () => {
    jest.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      globalThis.fetch = ((_url: string, init: RequestInit) => {
        signal = init.signal ?? undefined;
        // 応答を返さない（abort されるまで待ち続ける）。
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () =>
            reject(new DOMException('This operation was aborted', 'AbortError')),
          );
        });
      }) as unknown as typeof fetch;
      setToken('service-token-value');

      const pending = notifier.notify('acc-1');
      // 3 秒ちょうどではまだ abort しない（余裕を見て 2.9 秒で確かめる）。
      await jest.advanceTimersByTimeAsync(2900);
      expect(signal?.aborted).toBe(false);

      await jest.advanceTimersByTimeAsync(100);
      expect(signal?.aborted).toBe(true);
      await expect(pending).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('成功したら timer を片付ける（プロセスを 3 秒引き延ばさない・d1354）', async () => {
    jest.useFakeTimers();
    try {
      globalThis.fetch = (async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;
      setToken('service-token-value');

      await notifier.notify('acc-1');
      // 片付けていないと、応答後も timer が残り、テストの終了や CLI の終了を遅らせる。
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('失敗しても token / sub をログに出さない（§2）', async () => {
    globalThis.fetch = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;
    setToken('service-token-value');

    await notifier.notify('acc-1');

    const logged = warnSpy.mock.calls.map((call) => String(call[0])).join('\n');
    expect(logged).not.toContain('service-token-value');
    expect(logged).not.toContain('acc-1');
  });

  it('成功時は warn を出さない（正常系でノイズにしない）', async () => {
    globalThis.fetch = (async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;
    setToken('service-token-value');

    await notifier.notify('acc-1');

    expect(warnSpy).not.toHaveBeenCalled();
  });
});

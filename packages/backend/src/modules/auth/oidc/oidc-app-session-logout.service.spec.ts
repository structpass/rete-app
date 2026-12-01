import { Logger } from '@nestjs/common';
import type { KoaContextWithOIDC, Provider } from 'oidc-provider';
import { OidcAppSessionLogoutService } from './oidc-app-session-logout.service';

/**
 * d1282: RP 起点の SSO ログアウト（end_session）で Rete 自身のアプリセッション（connect.sid）も
 * 破棄する。固定するのは ①ログアウトを確定した時だけ破棄すること（取り消しでは残す）
 * ②失敗しても throw しないこと（provider の 303 応答を壊さない・operational-policy §3）
 * ③cookie を express-session と同じ属性（path / httpOnly / sameSite / secure）で落とすこと。
 */
describe('OidcAppSessionLogoutService (d1282)', () => {
  type Handler = (ctx: KoaContextWithOIDC) => void;

  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  /** provider を差し替え、onModuleInit で登録されたハンドラを取り出す。 */
  const buildService = () => {
    const handlers: Handler[] = [];
    const on = jest.fn((event: string, handler: Handler) => {
      if (event === 'end_session.success') handlers.push(handler);
      return provider;
    });
    const provider = { on } as unknown as Provider;
    const service = new OidcAppSessionLogoutService(provider);
    service.onModuleInit();
    return { service, on, handlers };
  };

  /** end_session 完了時の ctx（req は express の Request として扱われる）。 */
  const makeCtx = (
    logout: unknown = 'yes',
    destroy: jest.Mock = jest.fn((cb?: (err?: unknown) => void) => cb?.()),
    session: unknown = { destroy },
  ) =>
    ({
      oidc: { params: logout === undefined ? {} : { logout } },
      req: session === null ? {} : { session },
      cookies: { set: jest.fn() },
    }) as unknown as KoaContextWithOIDC;

  it('end_session.success のハンドラを登録すること', () => {
    const { on, handlers } = buildService();
    expect(on).toHaveBeenCalledWith('end_session.success', expect.any(Function));
    expect(handlers).toHaveLength(1);
  });

  it('ログアウト確定時はアプリセッションを破棄し、cookie を落とすこと', () => {
    const { handlers } = buildService();
    const destroy = jest.fn((cb?: (err?: unknown) => void) => cb?.());
    const ctx = makeCtx('yes', destroy);

    handlers[0](ctx);

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(ctx.cookies.set as jest.Mock).toHaveBeenCalledWith(
      'connect.sid',
      null,
      expect.objectContaining({
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        signed: false,
        secure: false,
      }),
    );
  });

  it('「ログアウトしない」を選んだ時は何もしないこと', () => {
    const { handlers } = buildService();
    const destroy = jest.fn();
    const ctx = makeCtx(null, destroy);

    handlers[0](ctx);

    expect(destroy).not.toHaveBeenCalled();
    expect(ctx.cookies.set as jest.Mock).not.toHaveBeenCalled();
  });

  it('store の破棄がエラーでも throw せず cookie は落とすこと', () => {
    const { service } = buildService();
    const destroy = jest.fn((cb?: (err?: unknown) => void) => cb?.(new Error('store down')));
    const ctx = makeCtx('yes', destroy);

    expect(() => service.endAppSession(ctx)).not.toThrow();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(ctx.cookies.set as jest.Mock).toHaveBeenCalledTimes(1);
  });

  it('destroy が同期例外でも throw しないこと', () => {
    const { service } = buildService();
    const destroy = jest.fn(() => {
      throw new Error('boom');
    });

    expect(() => service.endAppSession(makeCtx('yes', destroy))).not.toThrow();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('アプリセッションが無くても cookie は落とすこと', () => {
    const { service } = buildService();
    const ctx = makeCtx('yes', jest.fn(), null);

    expect(service.endAppSession(ctx)).toBe(true);
    expect(ctx.cookies.set as jest.Mock).toHaveBeenCalledTimes(1);
  });

  it('本番では secure 付きで cookie を落とすこと', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { service } = buildService();
      const ctx = makeCtx();
      service.endAppSession(ctx);
      expect(ctx.cookies.set as jest.Mock).toHaveBeenCalledWith(
        'connect.sid',
        null,
        expect.objectContaining({ secure: true }),
      );
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});

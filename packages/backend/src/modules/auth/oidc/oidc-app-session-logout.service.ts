import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectOidcProvider } from 'nest-oidc-provider';
import type { KoaContextWithOIDC, Provider } from 'oidc-provider';
import type { Request } from 'express';

/**
 * Rete 自身のアプリセッション cookie 名（express-session の既定名。main.ts で名前を変えていない）。
 */
const APP_SESSION_COOKIE = 'connect.sid';

/**
 * SSO のログアウト（end_session）が完了した時、Rete 自身のアプリセッション（connect.sid）も破棄する。
 *
 * なぜ必要か: end_session は oidc-provider の SSO セッション（`_session`）だけを終わらせ、
 * express-session のアプリセッションは残す。そのため Reference / 報告管理からログアウトした後に
 * Rete を開くと、認証済みのまま素通りしてログイン画面が出ない（実測: end_session → 3000/login →
 * 3010/login?uid → 3000/home）。認証境界に触れるため事前許可を得て実装した（d1305 の許可）。
 *
 * 契機: provider の `end_session.success`（oidc-provider が確認 POST を終えた直後・303 応答の直前に
 * 発火する）。ただし「ログアウトしない」を選んだ時も同じイベントが発火するため、`logout`
 * パラメータが真の時だけ破棄する（利用者が取り消した選択を無効にしない）。
 *
 * best-effort: 破棄に失敗しても throw しない（ログだけ残す）。応答（303 の戻り先）は provider が
 * すでに決めており、ここで throw するとログアウト自体が失敗する。アプリセッションが消えれば、
 * ブラウザに cookie が残っていても新しい空セッションとして扱われる（saveUninitialized=false）。
 */
@Injectable()
export class OidcAppSessionLogoutService implements OnModuleInit {
  private readonly logger = new Logger(OidcAppSessionLogoutService.name);

  constructor(@InjectOidcProvider() private readonly provider: Provider) {}

  onModuleInit(): void {
    this.provider.on('end_session.success', (ctx) => this.endAppSession(ctx));
  }

  /**
   * アプリセッションを破棄し、cookie を落とす。
   *
   * @returns 破棄したか（ログアウトの取り消し・対象外の時は false）
   */
  endAppSession(ctx: KoaContextWithOIDC): boolean {
    // ログアウトを確定した時だけ。取り消し（logout 無し）ではアプリセッションを残す。
    if (!ctx.oidc?.params?.logout) return false;

    const req = ctx.req as unknown as Request;
    try {
      // express-session の destroy は store の行を消す（cookie は消さないので下で落とす）。
      req.session?.destroy((err) => {
        if (err) this.logWarn('app session destroy failed on end_session', err);
      });
    } catch (err) {
      this.logWarn('app session destroy failed on end_session', err);
    }
    this.clearCookie(ctx);
    return true;
  }

  /** ブラウザ側の connect.sid を失効させる（express-session と同じ属性で上書きする）。 */
  private clearCookie(ctx: KoaContextWithOIDC): void {
    try {
      ctx.cookies.set(APP_SESSION_COOKIE, null, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        // provider の Koa は keys を持つため既定では署名される。ここは削除用の空値なので署名しない。
        signed: false,
        overwrite: true,
      });
    } catch (err) {
      this.logWarn('app session cookie clear failed on end_session', err);
    }
  }

  /** 失敗の痕跡を残す（cookie の値は出さない・operational-policy §2）。 */
  private logWarn(message: string, err: unknown): void {
    this.logger.warn(`${message}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

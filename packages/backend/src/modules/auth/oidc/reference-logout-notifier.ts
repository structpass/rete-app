import { Injectable, Logger } from '@nestjs/common';

const DEFAULT_API_BASE = 'http://localhost:3001/api/v1';
const REQUEST_TIMEOUT_MS = 3000;

/**
 * Rete のログアウトで reference（struct-pass-reference）の自前 JWT（`sp_access_token`・最長 1 日）を
 * 失効させる通知を送る（d1282）。
 *
 * なぜ必要か: Rete が ID / 認証の正本で、reference はその入場券（sp_access_token）を自前で発行する。
 * Rete のログアウトだけでは reference 側の入場券が期限まで生き残り、「ログアウトしたのに reference を
 * 開き直すとログイン画面を経ずに入れる」状態が最長 1 日続く。Rete のログアウト時に reference の受口へ
 * 「この利用者の入場券を失効させろ」と通知し、`sub`（= Rete Account.id = OIDC sub = reference User.oidcSub）
 * 単位で sessionVersion を進めさせる。
 *
 * 設計上の線引き（`reference-integration` の ReferenceObjectTypesRepository と同じ作法）:
 * - 通信の詳細（共有 credential・タイムアウト・縮退）は本層に閉じる（architecture-invariants §Repository 分離）。
 * - 共有 credential（`INTEGRATION_SERVICE_TOKEN`）を `x-service-token` ヘッダで送る（サービス認証）。
 * - タイムアウトは 3 秒。呼び出し側は応答前にこれを待つ（最大 3 秒）ので、ログアウト操作の体感を壊さない上限。
 * - 失敗・タイムアウト・credential 未設定は「止めない側」（operational-policy §3）: throw しない・`warn` で
 *   痕跡のみ。reference 側の受口が落ちていてもログアウト自体は必ず成功させる（入場券は期限で自然失効する）。
 * - token / レスポンス本文 / `sub` はログに出さない（operational-policy §2）。状態コードと定型文だけ残す。
 */
@Injectable()
export class ReferenceLogoutNotifier {
  private readonly logger = new Logger(ReferenceLogoutNotifier.name);

  /**
   * reference へ `sub` の入場券失効を通知する（best-effort・throw しない）。
   *
   * @param sub Rete の Account.id（OIDC sub・reference の User.oidcSub と同値）
   */
  async notify(sub: string): Promise<void> {
    const token = process.env.INTEGRATION_SERVICE_TOKEN;
    // credential 未設定は縮退（うっかり開放しない・呼び出す側に渡す資格情報が無いため）。
    if (!token) {
      this.logger.warn(
        'INTEGRATION_SERVICE_TOKEN 未設定のため reference の入場券失効通知を縮退（ログアウトは継続）',
      );
      return;
    }
    const base = process.env.REFERENCE_INTEGRATION_API_URL ?? DEFAULT_API_BASE;
    const url = `${base.replace(/\/$/, '')}/integration/auth/session-revocations`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-service-token': token,
        },
        body: JSON.stringify({ sub }),
        signal: controller.signal,
      });
      if (!res.ok) {
        // 応答本文はそのまま出さない（token / 内部情報の漏えい経路を作らない・§2）。
        this.logger.warn(
          `reference の入場券失効通知が HTTP ${res.status} のため縮退（ログアウトは継続）`,
        );
      }
    } catch {
      // 到達不能・タイムアウト（abort）・送信失敗はすべて縮退（ログアウトを止めない）。
      this.logger.warn('reference の入場券失効通知に失敗したため縮退（ログアウトは継続）');
    } finally {
      clearTimeout(timer);
    }
  }
}

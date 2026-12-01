/**
 * 公開リポに平文で載っている既定の資格情報（ADR 0098）。
 *
 * 公開リポ（github.com/structpass/rete-app）には評価用 fixture として seed の既定パスワードが
 * 平文で載っていた（ADR 0061）。**bootstrap admin の既定値**をそのまま受け入れると、clone した
 * 誰でも同じ値で管理者に入れる。よって管理者の既定値は開発起動でも受け付けない（seed もログインも）。
 *
 * デモ連携アカウントの共通値（`PUBLISHED_DEFAULT_DEMO_PASSWORD`）は ADR 0061 が「評価用 fixture として
 * 残す」と決めたもの。ここでは管理者の既定値と区別し、デモ側の既定は従来どおり dev で許す
 * （全文置換で両方消すと、e2e の固定入力とデモ手順まで巻き添えになる）。
 *
 * この module を単一ソースとして、次の 3 か所が同じ判定を使う:
 *  - `prisma/seed.ts` … 管理者の値を決めずに（または既定値のまま）seed するのを止める
 *  - `modules/auth/auth.service.ts` … 既に既定値で作られた DB でも、管理者はその値でログインできない
 *  - `prisma/set-password.ts` … 既存 DB の管理者パスワードを決め直す復旧経路
 */

/** bootstrap admin（`admin@rete.local`）の既定パスワード。公開リポに平文で載っている。 */
export const PUBLISHED_DEFAULT_ADMIN_PASSWORD = 'ReteAdmin1234!';

/** seed のデモ連携アカウント共通パスワード（ADR 0061 が残すと決めた評価用 fixture）。 */
export const PUBLISHED_DEFAULT_DEMO_PASSWORD = 'ReteDemo1234!';

/** 値が公開既定値のいずれかそのものか（パスワードは 1 文字も変えない＝前後の空白を削っても一致にしない）。 */
export function isPublishedDefaultPassword(value: string): boolean {
  return value === PUBLISHED_DEFAULT_ADMIN_PASSWORD || value === PUBLISHED_DEFAULT_DEMO_PASSWORD;
}

/** 値が bootstrap admin の公開既定値そのものか（ログイン・seed で拒む対象）。 */
export function isPublishedDefaultAdminPassword(value: string): boolean {
  return value === PUBLISHED_DEFAULT_ADMIN_PASSWORD;
}

/** 値を決め直す時の生成例（seed の失敗メッセージ・復旧 CLI・ログで同じ文言を使う）。 */
export const NEW_PASSWORD_EXAMPLE =
  "node -e \"console.log(require('node:crypto').randomBytes(18).toString('base64url')+'!')\"";

/**
 * seed が受け取った管理者パスワード（`SEED_ADMIN_PASSWORD`）の検査。
 * 問題があれば理由（1 文）を返し、問題が無ければ null を返す（throw しない＝呼び出し側が全問題をまとめて出せる）。
 *
 * - 未設定・空白のみは不可（既定値へ黙って落ちない）
 * - 公開既定値は不可（明示されても受け付けない＝「自分で決めた値」ではないため）。管理者向けの値・
 *   デモ共通値のどちらも拒む——ログイン側が role=ADMIN に対して両方を拒むので、seed だけ通すと
 *   「seed は成功するが入れない管理者」という自己締め出しを作ってしまう（同じ表で揃える）。
 */
export function adminPasswordProblem(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') {
    return (
      'SEED_ADMIN_PASSWORD is required. Set a password you chose yourself — the published ' +
      `default no longer works for administrators (example: ${NEW_PASSWORD_EXAMPLE}).`
    );
  }
  if (isPublishedDefaultPassword(value)) {
    return (
      'SEED_ADMIN_PASSWORD must not be a published default password (either the administrator ' +
      'one or the demo one — administrators cannot sign in with them). ' +
      `Set a value you chose yourself (example: ${NEW_PASSWORD_EXAMPLE}).`
    );
  }
  return null;
}

/**
 * seed のデモ共通パスワード（`SEED_DEMO_PASSWORD`）の検査。dev / test は未設定・既定値のままでよい
 * （ADR 0061 の評価用 fixture）。production だけ、未設定と公開既定値を拒む（従来の安全弁を維持）。
 */
export function demoPasswordProblem(
  value: string | undefined,
  nodeEnv: string | undefined,
): string | null {
  if (nodeEnv !== 'production') return null;
  if (value === undefined || value.trim() === '') {
    return 'SEED_DEMO_PASSWORD must be set in production. Refusing to seed demo accounts with the public default password.';
  }
  if (value === PUBLISHED_DEFAULT_DEMO_PASSWORD) {
    return 'SEED_DEMO_PASSWORD must not be the published default password in production.';
  }
  return null;
}

/**
 * seed の入口。両方の問題を集めて 1 回で投げ、通った値は string として返す
 * （seed 側で `string | undefined` を持ち回さない＝型の穴と実行時の穴を同じ場所で閉じる）。
 */
export function requireSeedPasswords(
  adminPassword: string | undefined,
  demoPassword: string | undefined,
): { adminPassword: string; demoPassword: string } {
  const problems = [
    adminPasswordProblem(adminPassword),
    demoPasswordProblem(demoPassword, process.env.NODE_ENV),
  ].filter((problem): problem is string => problem !== null);
  if (problems.length > 0) {
    throw new Error(
      'Refusing to seed: ' +
        problems.join(' / ') +
        '. This database may already hold the published default password — ' +
        'choose a new one with `pnpm --filter @rete/backend set-password -- <admin email>`.',
    );
  }
  return { adminPassword: adminPassword as string, demoPassword: demoPassword as string };
}

/**
 * 既存 DB の管理者パスワードを決め直す CLI（ADR 0098・d1414）。
 *
 * 経緯: 公開リポの既定パスワードは seed が配らなくなり、認証の入口でも拒むようになった。
 * しかし既に既定値で作られた DB（clone 済みの環境・過去に seed した開発 DB）は、そのままでは
 * 管理者が入れない。DB を捨てずに済ませる復旧経路をここに 1 本だけ置く。
 *
 * 使い方（値は引数でなく環境変数で渡す＝シェル履歴・プロセス一覧に残さない）:
 *   $env:NEW_ADMIN_PASSWORD = "<自分で決めた値>"
 *   pnpm --filter @rete/backend set-password -- admin@rete.local
 *
 * - 対象は email か account id。role が ADMIN のアカウントだけを受け付ける
 *   （一般利用者のパスワード変更は設定画面の本人操作が本線。ここは締め出しの復旧だけ）。
 * - 公開既定値（admin の値・デモ共通値のどちらも）・未設定は拒む。対象は管理者なので、
 *   一般利用者の fixture として残しているデモ共通値も管理者には配れない（seed と同じ扱い）。
 * - 変更後は failedLoginAttempts / lockedUntil も解除する（既定値で試行を重ねてロック済みの
 *   アカウントを、新しい値でそのまま使えるようにする）。
 */
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import {
  NEW_PASSWORD_EXAMPLE,
  isPublishedDefaultPassword,
} from '../src/common/security/published-default-credentials';

async function main() {
  const target = process.argv[2];
  if (!target) {
    console.error(
      'usage: pnpm --filter @rete/backend set-password -- <email または account id>' +
        '（新しい値は環境変数 NEW_ADMIN_PASSWORD で渡す）',
    );
    process.exit(1);
  }
  const nextPassword = process.env.NEW_ADMIN_PASSWORD;
  if (!nextPassword || nextPassword.trim() === '' || isPublishedDefaultPassword(nextPassword)) {
    console.error(
      'NEW_ADMIN_PASSWORD に自分で決めた値を入れてください（公開リポの既定値・未設定は不可）。' +
        `生成例: ${NEW_PASSWORD_EXAMPLE}`,
    );
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const account = await prisma.account.findFirst({
      where: { OR: [{ id: target }, { email: target }] },
      select: { id: true, email: true, role: true },
    });
    if (!account) {
      console.error(`対象アカウントが見つかりません: ${target}`);
      process.exit(1);
    }
    if (account.role !== 'ADMIN') {
      console.error(
        `対象は管理者ではありません（role=${account.role}）: ${account.email}。` +
          '一般利用者のパスワード変更は設定画面の本人操作で行ってください。',
      );
      process.exit(1);
    }

    await prisma.account.update({
      where: { id: account.id },
      data: {
        passwordHash: await hash(nextPassword),
        mustChangePassword: false,
        credentialsChangedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    console.log(`管理者パスワードを変更しました: ${account.email} (role=${account.role})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

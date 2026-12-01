// d1414（ADR 0098）: 公開既定パスワードの判定の単体検証。
//
// 見ていること:
//  - 管理者の既定値（seed とログインで拒む対象）と、デモ共通値（ADR 0061 が残す fixture）を取り違えない
//  - 「ほぼ同じ値」（前後の空白・大小文字・記号抜き）を既定値として扱わない（1 文字も変えない）
//  - seed の検査が、未設定・空白のみ・既定値をすべて理由付きで弾く
import {
  PUBLISHED_DEFAULT_ADMIN_PASSWORD,
  PUBLISHED_DEFAULT_DEMO_PASSWORD,
  adminPasswordProblem,
  demoPasswordProblem,
  isPublishedDefaultAdminPassword,
  isPublishedDefaultPassword,
} from './published-default-credentials';

describe('published-default-credentials（d1414）', () => {
  describe('isPublishedDefaultPassword', () => {
    it('管理者の既定値とデモ共通値は公開既定値として扱う', () => {
      expect(isPublishedDefaultPassword(PUBLISHED_DEFAULT_ADMIN_PASSWORD)).toBe(true);
      expect(isPublishedDefaultPassword(PUBLISHED_DEFAULT_DEMO_PASSWORD)).toBe(true);
    });

    it('前後の空白・大小文字違い・記号抜きは既定値として扱わない（1 文字も変えない）', () => {
      expect(isPublishedDefaultPassword(` ${PUBLISHED_DEFAULT_ADMIN_PASSWORD}`)).toBe(false);
      expect(isPublishedDefaultPassword(PUBLISHED_DEFAULT_ADMIN_PASSWORD.toLowerCase())).toBe(
        false,
      );
      expect(isPublishedDefaultPassword('ReteAdmin1234')).toBe(false);
      expect(isPublishedDefaultPassword('')).toBe(false);
    });
  });

  describe('isPublishedDefaultAdminPassword', () => {
    it('管理者の既定値だけを真にする（デモ共通値は管理者の既定値ではない）', () => {
      expect(isPublishedDefaultAdminPassword(PUBLISHED_DEFAULT_ADMIN_PASSWORD)).toBe(true);
      expect(isPublishedDefaultAdminPassword(PUBLISHED_DEFAULT_DEMO_PASSWORD)).toBe(false);
    });
  });

  describe('adminPasswordProblem', () => {
    it('未設定は理由を返す（既定値へ黙って落ちない）', () => {
      expect(adminPasswordProblem(undefined)).toContain('SEED_ADMIN_PASSWORD is required');
      expect(adminPasswordProblem('')).toContain('SEED_ADMIN_PASSWORD is required');
      expect(adminPasswordProblem('   ')).toContain('SEED_ADMIN_PASSWORD is required');
    });

    it('公開既定値は理由を返す（明示されても受け付けない）', () => {
      const problem = adminPasswordProblem(PUBLISHED_DEFAULT_ADMIN_PASSWORD);
      expect(problem).toContain('must not be a published default password');
      // 直し方が分かるよう、生成例を文言に含める。
      expect(problem).toContain('randomBytes');
    });

    it('デモ共通値も管理者には配れない（ログイン側が role=ADMIN で拒むため）', () => {
      expect(adminPasswordProblem(PUBLISHED_DEFAULT_DEMO_PASSWORD)).toContain(
        'must not be a published default password',
      );
    });

    it('自分で決めた値は通す', () => {
      expect(adminPasswordProblem('my-own-admin-secret-2026')).toBeNull();
    });
  });

  describe('demoPasswordProblem', () => {
    it('dev / test は未設定・既定値でも通す（ADR 0061 の評価用 fixture を残す）', () => {
      expect(demoPasswordProblem(undefined, 'development')).toBeNull();
      expect(demoPasswordProblem(PUBLISHED_DEFAULT_DEMO_PASSWORD, 'test')).toBeNull();
    });

    it('production は未設定・公開既定値を拒む（従来の安全弁を維持）', () => {
      expect(demoPasswordProblem(undefined, 'production')).toContain(
        'SEED_DEMO_PASSWORD must be set in production',
      );
      expect(demoPasswordProblem(PUBLISHED_DEFAULT_DEMO_PASSWORD, 'production')).toContain(
        'must not be the published default password in production',
      );
    });

    it('production でも自分で決めた値は通す', () => {
      expect(demoPasswordProblem('my-own-demo-secret-2026', 'production')).toBeNull();
    });
  });
});

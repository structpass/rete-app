// d1414（ADR 0098）: 公開リポに載っている既定の管理者パスワードが、また「使える既定値」として
// 戻ってこないようにする機械の検査。
//
// 背景: 既定値を消しても、次の 3 つの形で静かに戻る。
//   1. seed が `?? 'ReteAdmin1234!'` のような既定値へ落ちる（未設定で既定値の DB ができる）
//   2. e2e の feature に値が直書きされる（環境変数で受ける規律が崩れ、値がリポジトリへ戻る）
//   3. 認証の入口から既定値の判定が外れる（seed を通らない既存 DB を塞げなくなる）
// 文章（ADR・コメント）で守る前提は過去に破られているので、機械で見る。
//
// install 前に走る（Node 標準モジュールのみ）。値そのものは published-default-credentials.ts が
// 唯一の置き場で、この検査は「そこ以外に増えていないこと」を見る。

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..');

/** 既定値の唯一の置き場（ここだけが literal を持つ）。 */
const CANONICAL_FILE = join(
  'packages',
  'backend',
  'src',
  'common',
  'security',
  'published-default-credentials.ts',
);

/** bootstrap admin の公開既定値。**この検査の中だけ**で literal を持つ（比較のため）。 */
const ADMIN_DEFAULT_LITERAL = ['ReteAdmin', '1234!'].join('');

const SEED_FILE = join('packages', 'backend', 'prisma', 'seed.ts');
const AUTH_SERVICE_FILE = join('packages', 'backend', 'src', 'modules', 'auth', 'auth.service.ts');
const E2E_FEATURES_DIR = join('e2e', 'features');

function read(relPath) {
  return readFileSync(join(REPO_ROOT, relPath), 'utf8');
}

test('既定値の置き場（published-default-credentials.ts）が実在する（探索が壊れない fail-closed）', () => {
  assert.ok(
    existsSync(join(REPO_ROOT, CANONICAL_FILE)),
    `${CANONICAL_FILE} が見つかりません。既定値の判定の置き場が動いたか削除されています。`,
  );
});

test('既定値の literal は置き場 1 か所だけ（seed / 認証 / e2e へ写さない）', () => {
  assert.ok(read(CANONICAL_FILE).includes(ADMIN_DEFAULT_LITERAL), '置き場に既定値が無い');

  for (const relPath of [SEED_FILE, AUTH_SERVICE_FILE]) {
    assert.ok(
      !read(relPath).includes(ADMIN_DEFAULT_LITERAL),
      `${relPath} に既定値の literal が戻っています。判定は published-default-credentials.ts を使うこと。`,
    );
  }
});

test('e2e の feature に管理者の既定パスワードを書かない（環境変数で受ける）', () => {
  const dir = join(REPO_ROOT, E2E_FEATURES_DIR);
  assert.ok(existsSync(dir), 'e2e/features が見つかりません');
  const offenders = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.feature')) continue;
    const full = join(dir, entry.name);
    if (readFileSync(full, 'utf8').includes(ADMIN_DEFAULT_LITERAL)) {
      offenders.push(relative(REPO_ROOT, full).split(sep).join('/'));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `feature に既定パスワードが直書きされています（{{adminPassword}} を使う）: ${offenders.join(', ')}`,
  );
});

test('seed は既定値へ落ちない（SEED_ADMIN_PASSWORD に ?? の fallback を置かない）', () => {
  const seed = read(SEED_FILE);
  assert.ok(
    !/SEED_ADMIN_PASSWORD\s*\?\?/.test(seed),
    'seed が SEED_ADMIN_PASSWORD 未設定で既定値へ落ちる形に戻っています（ADR 0098）。',
  );
  assert.ok(
    seed.includes('process.env.SEED_ADMIN_PASSWORD'),
    'seed が SEED_ADMIN_PASSWORD を読んでいません。',
  );
});

test('管理者のログインは既定値の判定を通る（seed を通らない既存 DB も塞ぐ）', () => {
  const service = read(AUTH_SERVICE_FILE);
  assert.ok(
    service.includes('isPublishedDefaultPassword') && /role === Role\.ADMIN/.test(service),
    'auth.service.ts から「管理者 × 公開既定値」の判定が外れています（ADR 0098）。',
  );
});

test('seed は ADMIN のアカウントにデモ共通値（公開既定値）を配らない', () => {
  const seed = read(SEED_FILE);
  assert.ok(
    seed.includes('role === Role.ADMIN ? adminPasswordHash : demoPasswordHash'),
    'seed が ADMIN のアカウントへデモ共通値（公開既定値）を配る形に戻っています（ADR 0098）。',
  );
});

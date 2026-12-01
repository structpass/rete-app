#!/usr/bin/env node
// d1356: 作業ツリーと配布物の「除外ルール」と実体の食い違いを固定する。
//
// なぜ必要か: 除外は 3 か所（.gitignore / .dockerignore / scripts/publish/targets/*.json）に
// 分かれていて、片方だけ直すと静かに食い違う。実測（2026-11-18）では次の 3 つが起きていた。
//   1. .gitignore が `.ui-evidence/` を除外しているのに、証跡 22 ファイルが追跡されていた
//      （git ls-files -ci --exclude-standard が 24 件。残り 2 件は .env.example の除外漏れ）
//   2. .dockerignore が証跡を除外しておらず、build context に 152.9MB が入っていた
//   3. next-env.d.ts が dev 用の .next/dev を指したまま取り込まれ、d704 の決定を巻き戻していた
//
// ここでは「追跡されているのに無視されているファイルが無いこと」「Docker の build context に
// 証跡・一時物が入らないこと」「next-env.d.ts が build 出力を指すこと」を機械で固定する。
// 依存インストール前でも動くこと（Node 標準＋git CLI のみ）を他の scripts/*.test.mjs から引き継ぐ。

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { globMatch } from './check-e2e-type-check-scope.mjs';

const root = process.env.RETE_ROOT
  ? path.resolve(process.env.RETE_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const hasGit = () =>
  spawnSync('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' })
    .status === 0;

/** 公開スナップショットの展開先か（git 管理外であることが正しい文脈）。 */
const isPublication = () => !existsSync(path.join(root, 'scripts', 'publish'));

/**
 * `.gitignore` の規則で「無視されるのに追跡されている」ファイルを返す。
 * git が使えない時は例外にする（skip で緑にしない・d1356 の独立レビュー指摘）。
 * 公開スナップショット（scripts/publish/ が無い）だけは、そもそも git 管理外なので null を返す。
 */
function trackedButIgnored() {
  if (!hasGit()) {
    if (isPublication()) return null;
    throw new Error(
      'git の作業ツリーなのに git を実行できません（追跡状態を確かめられないまま緑にしない・GIT_DIR 等を確認）',
    );
  }
  const result = spawnSync('git', ['-C', root, 'ls-files', '-ci', '--exclude-standard'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(
      `git ls-files が失敗しました（status=${result.status}）: ${(result.stderr || '').slice(0, 200)}`,
    );
  }
  return result.stdout.split('\n').filter(Boolean);
}

test('無視対象なのに追跡されているファイルが無い（除外ルールと実体の食い違い・d1356）', (t) => {
  const files = trackedButIgnored();
  if (files === null) {
    t.skip(
      '公開スナップショット（scripts/publish/ が無い・git 管理外）のため、追跡状態は確かめられない',
    );
    return;
  }
  // `.env.example` も含めて 0 件を要求する。以前は「見本は例外」として除外していたが、
  // それだと例外の書き順が壊れて見本が無視される状態を、緑のまま見逃した（独立レビューの実測）。
  const unexpected = files.slice().sort();
  assert.deepEqual(
    unexpected,
    [],
    '.gitignore が無視しているファイルが追跡されています（除外ルールと実体が食い違う・d1356）:\n' +
      `${unexpected.join('\n')}\n` +
      '追跡を外す（git rm --cached）か、除外規則を直してください' +
      '（`.env.example` を見本として追跡するなら !packages/**/.env.example を「後ろ」に置く）',
  );
});

test('.gitignore の .env 見本の例外は、除外規則より後ろに書かれている（順序で効かなくなるのを防ぐ・d1356）', () => {
  const lines = readFileSync(path.join(root, '.gitignore'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());
  // `packages/**/.env.*` は見本（.env.example）まで巻き込むため、例外が要る。
  const excludeAt = lines.indexOf('packages/**/.env.*');
  assert.ok(
    excludeAt >= 0,
    '.gitignore から packages/**/.env.* の除外が消えています（実値の控えが追跡されうる）',
  );
  const includeAt = lines.findIndex((line) => /^!packages\/\*\*\/\.env\.example$/.test(line));
  assert.ok(
    includeAt >= 0,
    '.gitignore に !packages/**/.env.example がありません＝見本が無視されます（d965 の除外規則が広すぎる）',
  );
  // .gitignore は後勝ち。除外より前に書くと例外が効かない（書いてあるのに効かない状態を作らない）。
  assert.ok(
    includeAt > excludeAt,
    `!packages/**/.env.example（${includeAt + 1} 行目）が packages/**/.env.*（${excludeAt + 1} 行目）より` +
      '前にあるため効きません（.gitignore は後勝ち）。除外の後ろへ移してください',
  );
});

/** `.dockerignore` の規則で、そのパスが build context に入るか。 */
function inDockerContext(file) {
  const ignore = readFileSync(path.join(root, '.dockerignore'), 'utf8');
  let excluded = false;
  for (const raw of ignore
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))) {
    const include = raw.startsWith('!');
    const pattern = raw.replace(/^!/, '').replace(/^\/+|\/+$/g, '');
    const parts = file.split('/');
    const candidates = parts.map((_, index) => parts.slice(0, index + 1).join('/'));
    if (candidates.some((candidate) => globMatch(pattern, candidate))) excluded = !include;
  }
  return !excluded;
}

test('Docker の build context に、証跡と一時物を入れない（d1356）', () => {
  // 実測: .ui-evidence は 1307 ファイル・152.9MB。build context へ入れる理由が無い。
  for (const file of [
    '.ui-evidence/d935/rich-text-head.png',
    '.ui-evidence/d1298/select-open.png',
    'dev-ui-verify/shot.png',
  ]) {
    assert.equal(
      inDockerContext(file),
      false,
      `Docker の build context に証跡が入ります: ${file}（.dockerignore へ .ui-evidence/ を追加してください）`,
    );
  }
  // アプリのコードと、build に要る設定・ワークフローは巻き添えで外していないこと。
  for (const file of [
    'packages/backend/src/main.ts',
    'packages/frontend/src/app/page.tsx',
    '.github/workflows/test.yml',
    'pnpm-lock.yaml',
  ]) {
    assert.equal(
      inDockerContext(file),
      true,
      `Docker の build context から必要なファイルが外れています: ${file}`,
    );
  }
});

test('next-env.d.ts は build 出力を指す（dev 用キャッシュを指す形へ戻さない・d704）', () => {
  const file = path.join(root, 'packages/frontend/next-env.d.ts');
  assert.ok(existsSync(file), 'packages/frontend/next-env.d.ts がありません');
  const text = readFileSync(file, 'utf8');
  const imports = [...text.matchAll(/^import\s+['"]([^'"]+)['"];$/gm)].map((match) => match[1]);
  assert.ok(
    imports.length > 0,
    'next-env.d.ts に型参照の import がありません（生成物の形が変わった疑い）',
  );
  for (const specifier of imports) {
    assert.ok(
      specifier.startsWith('./.next/'),
      `next-env.d.ts が .next/ 以外を指しています: ${specifier}（dev の .next/dev を指すと、追跡外の生成物を参照します）`,
    );
    assert.ok(
      !specifier.startsWith('./.next/dev/'),
      `next-env.d.ts が dev 用キャッシュを指しています: ${specifier}（.next は追跡外・d704 の決定を巻き戻しています）`,
    );
  }
});

test('next-env.d.ts は追跡されている（生成物でも追跡する・d704）', (t) => {
  if (!hasGit()) {
    // 公開スナップショットは git 管理外なので、追跡の有無は確かめられない（社内では赤にする）。
    if (isPublication()) {
      t.skip('公開スナップショット（git 管理外）のため、追跡状態は確かめられない');
      return;
    }
    assert.fail(
      'git の作業ツリーなのに git を実行できません（追跡状態を確かめられないまま緑にしない・GIT_DIR 等を確認）',
    );
  }
  const tracked = execFileSync('git', ['-C', root, 'ls-files', 'packages/frontend/next-env.d.ts'], {
    encoding: 'utf8',
  }).trim();
  assert.equal(
    tracked,
    'packages/frontend/next-env.d.ts',
    'next-env.d.ts が追跡されていません（.gitignore の packages/frontend/AGENTS.md 付近の規則を確認）',
  );
});

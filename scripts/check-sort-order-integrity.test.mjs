#!/usr/bin/env node
// d1357: 採番（sort_order）と索引の判断が、削除や同時書き込みの下でも崩れないことを固定する。
//
// なぜ必要か: 採番が「件数（count）」だったため、物理削除を挟むと同じ番号が既存行と重なった
// （実測: 開発 DB の spaces で中間の 1 行を消してから作ると sort_order が 2 行に現れた）。
// 加えて、採番範囲内の一意性を DB 側で担保していなかったので、復元（archived → 有効）でも衝突しうる。
// ここでは「採番は最大値 + 1」「DB 側にアーカイブ行を含む一意索引がある」
// 「kind の索引がある」を、ソースと migration の形から機械で確かめる。
//
// 依存インストール前でも動くこと（Node 標準のみ）を他の scripts/*.test.mjs から引き継ぐ。

import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = process.env.RETE_ROOT
  ? path.resolve(process.env.RETE_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const REPOSITORIES = [
  'packages/backend/src/modules/organizations/repositories/organizations.repository.ts',
  'packages/backend/src/modules/projects/repositories/projects.repository.ts',
  'packages/backend/src/modules/spaces/repositories/spaces.repository.ts',
];

test('採番は「同じ範囲の最大値 + 1」で行う（件数だと削除で番号が重なる・d1357）', () => {
  for (const file of REPOSITORIES) {
    const source = read(file);
    // count() を次の番号にしない（物理削除を数えないため、既存行と同じ番号が振られる）。
    assert.doesNotMatch(
      source,
      /const sortOrder = await tx\.\w+\.count\(/,
      `${file} が件数で採番しています（削除を挟むと同じ番号が振られます・d1357）`,
    );
    assert.match(
      source,
      /nextSortOrder\(/,
      `${file} が共通の採番（最大値 + 1）を使っていません（d1357）`,
    );
  }
});

/** 追加した migration の SQL を返す（名前で固定する）。 */
const MIGRATION =
  'packages/backend/prisma/migrations/20261119100000_sort_order_unique_and_kind_index/migration.sql';

test('採番範囲の一意索引はアーカイブ行も対象にする（d1357）', () => {
  const file = path.join(root, MIGRATION);
  if (!existsSync(file)) {
    assert.fail(
      `採番の一意索引を足す migration がありません（${MIGRATION}）＝件数採番の衝突を DB 側で止められません`,
    );
  }
  const sql = read(MIGRATION);
  // 対象ごとにアーカイブ行を含む一意索引を張る。
  const expected = [
    ['organizations', /CREATE UNIQUE INDEX[\s\S]*?ON "organizations"\("sort_order"\);/],
    ['projects', /CREATE UNIQUE INDEX[\s\S]*?ON "projects"\("organization_id", "sort_order"\);/],
    [
      'spaces(CHANNEL)',
      /CREATE UNIQUE INDEX[\s\S]*?ON "spaces"\("project_id", "sort_order"\)[\s\S]*?WHERE "kind" = 'CHANNEL';/,
    ],
    [
      'spaces(GROUP)',
      /CREATE UNIQUE INDEX[\s\S]*?ON "spaces"\("sort_order"\)[\s\S]*?WHERE "kind" = 'GROUP';/,
    ],
  ];
  for (const [label, pattern] of expected) {
    assert.match(
      sql,
      pattern,
      `${label} のアーカイブ行を含む一意索引が migration にありません（d1357）`,
    );
  }
});

test('kind で絞る一覧・採番のための索引がある（全件走査にしない・d1357）', () => {
  const sql = existsSync(path.join(root, MIGRATION)) ? read(MIGRATION) : '';
  const schema = read('packages/backend/prisma/schema.prisma');
  const hasKindIndex =
    /CREATE INDEX[^;]*ON "spaces"\("kind", "sort_order"\)/.test(sql) ||
    /@@index\(\[kind, sortOrder\]\)/.test(schema);
  assert.ok(
    hasKindIndex,
    'spaces の kind 索引がありません（kind で絞る一覧・採番が全件走査になります・' +
      '実測: 1714 行で Seq Scan・Rows Removed by Filter 1711）',
  );
});

test('concurrent 作成（同時書き込み）は Serializable tx の中で採番する（d1357）', () => {
  for (const file of REPOSITORIES) {
    const source = read(file);
    // 採番と作成が同じ tx に閉じていること（外で採番すると、間に別の作成が入って同じ番号になる）。
    assert.match(
      source,
      /runInSerializableTransaction\(/,
      `${file} が Serializable tx を使っていません（同時作成で番号が重複します・d1357）`,
    );
  }
});

test('採番の共通実装は 1 か所だけ（各 repository へ写しを持たない・d1357）', () => {
  const helper = read('packages/backend/src/common/services/container.helper.ts');
  assert.match(
    helper,
    /export async function nextSortOrder\(/,
    '共通の採番関数がありません（d1357）',
  );
  // `_max` を使う（count ではない）。
  assert.match(helper, /_max: \{ sortOrder: true \}/, '共通の採番が最大値を見ていません（d1357）');
  // 実装の写しが各 repository に増えていないこと。
  for (const file of REPOSITORIES) {
    const source = read(file);
    assert.doesNotMatch(
      source,
      /_max: \{ sortOrder: true \}/,
      `${file} が採番を自前で書いています（共通関数へ寄せてください・d1357）`,
    );
  }
});

test('既存の重複整理から一意索引の作成まで同じ書込みロックで守る（d1357）', () => {
  assert.match(
    read(MIGRATION),
    /BEGIN;\s*[^]*?LOCK TABLE "organizations", "projects", "spaces" IN SHARE ROW EXCLUSIVE MODE;[^]*?UPDATE "organizations"[^]*?UPDATE "projects"[^]*?UPDATE "spaces"[^]*?CREATE UNIQUE INDEX[^]*?COMMIT;/,
  );
});

test('索引を足す時のロック判断（CONCURRENTLY の要否）が、schema か migration に残っている（d1357）', () => {
  // 適用済み migration は書き換えない（checksum が変わる）。判断は schema 側のコメントへ残す。
  const schema = read('packages/backend/prisma/schema.prisma');
  // reactions の author 索引（d1262 で追加）に、非 CONCURRENTLY を選んだ理由が書かれていること。
  assert.match(
    schema,
    /CONCURRENTLY[\s\S]{0,400}?d1357|d1357[\s\S]{0,200}?CONCURRENTLY/,
    'reactions の author 索引に、CONCURRENTLY を使わない判断の記録がありません（§13.1 の閾値と ' +
      'Prisma が migration を 1 トランザクションで実行するため書けない点を残してください・d1357）',
  );
  // 迷いが戻らないよう、判断の正本（operational-policy §13.1）へ結び付いていること。
  assert.match(
    schema,
    /§13\.1/,
    '索引のロック判断が operational-policy §13.1 を参照していません（d1357）',
  );
});

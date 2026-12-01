-- d1357: 採番（sort_order）の一意性と、kind 索引を足す。
--
-- 背景（実測・2026-11-18 の開発 DB）:
--   - `organizations` は 2629 行で、次の番号が count=2629 に対して max+1=2637 まで開いていた。
--     採番が「件数」だったため、物理削除を挟むと同じ番号が既存行と重なる（再現済み: `spaces` で
--     中間の 1 行を消してから作ると同じ sort_order が 2 行に現れた）。
--   - `spaces` は kind 単独の索引が無く、kind で絞る一覧・採番が Seq Scan（1714 行・Rows Removed
--     by Filter 1711）になっていた。
--   - GROUP にはアーカイブ済みと有効の行で同じ番号があった。各範囲の番号を状態に関係なく一意にし、
--     復元時は従来どおり番号を維持する。
--
-- Space は CHANNEL / GROUP だけに制約を掛ける（Prisma で表現できない部分索引）。
--
-- 索引は小テーブル（数千行）なので非 CONCURRENTLY で足す。数万行を超える環境では
-- operational-policy.md §13.1 の手順（out-of-band 適用 + migrate resolve）へ切り替える。
-- 既適用の reactions 索引 (20261111070000) も同方針。点検時は開発DBで71行だった。
-- 適用済みファイルのチェックサムを変えないため、判断根拠をここに追記する。
BEGIN;

-- 重複の解消から索引の作成まで書込みを止め、途中で旧採番が重複を作り直さないようにする。
LOCK TABLE "organizations", "projects", "spaces" IN SHARE ROW EXCLUSIVE MODE;

-- アーカイブ行も含めて重複を解消する。親の復元で子を一括復元しても一意索引に抵触しない。
-- 重複がある範囲だけを、既存の一覧と同じ (sort_order, id) 順で詰め直す。
WITH ranked AS (
  SELECT "id", (row_number() OVER (ORDER BY "sort_order", "id") - 1)::integer AS next_order,
         count(*) OVER (PARTITION BY "sort_order") > 1 AS duplicate_order
  FROM "organizations"
)
UPDATE "organizations" AS target
SET "sort_order" = ranked.next_order
FROM ranked
WHERE target."id" = ranked."id" AND target."sort_order" <> ranked.next_order
  AND EXISTS (SELECT 1 FROM ranked WHERE duplicate_order);

WITH ranked AS (
  SELECT "id", "organization_id",
         (row_number() OVER (PARTITION BY "organization_id" ORDER BY "sort_order", "id") - 1)::integer AS next_order,
         count(*) OVER (PARTITION BY "organization_id", "sort_order") > 1 AS duplicate_order
  FROM "projects"
), affected AS (
  SELECT DISTINCT "organization_id" FROM ranked WHERE duplicate_order
)
UPDATE "projects" AS target
SET "sort_order" = ranked.next_order
FROM ranked JOIN affected USING ("organization_id")
WHERE target."id" = ranked."id" AND target."sort_order" <> ranked.next_order;

WITH ranked AS (
  SELECT "id", "kind", "project_id",
         (row_number() OVER (PARTITION BY "kind", "project_id" ORDER BY "sort_order", "id") - 1)::integer AS next_order,
         count(*) OVER (PARTITION BY "kind", "project_id", "sort_order") > 1 AS duplicate_order
  FROM "spaces"
  WHERE "kind" IN ('CHANNEL', 'GROUP')
), affected AS (
  SELECT DISTINCT "kind", "project_id" FROM ranked WHERE duplicate_order
)
UPDATE "spaces" AS target
SET "sort_order" = ranked.next_order
FROM ranked JOIN affected
  ON ranked."kind" = affected."kind" AND ranked."project_id" IS NOT DISTINCT FROM affected."project_id"
WHERE target."id" = ranked."id" AND target."sort_order" <> ranked.next_order;

CREATE INDEX IF NOT EXISTS "spaces_kind_sort_order_idx" ON "spaces"("kind", "sort_order");

CREATE UNIQUE INDEX "organizations_sort_order_unique" ON "organizations"("sort_order");
DROP INDEX "organizations_sort_order_idx";

CREATE UNIQUE INDEX "projects_organization_sort_order_unique" ON "projects"("organization_id", "sort_order");
DROP INDEX "projects_organization_id_sort_order_idx";

CREATE UNIQUE INDEX "spaces_channel_sort_order_unique"
  ON "spaces"("project_id", "sort_order")
  WHERE "kind" = 'CHANNEL';

CREATE UNIQUE INDEX "spaces_group_sort_order_unique"
  ON "spaces"("sort_order")
  WHERE "kind" = 'GROUP';

COMMIT;

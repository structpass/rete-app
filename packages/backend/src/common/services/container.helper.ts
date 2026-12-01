/**
 * Archivable + sortable container エンティティ（Organization / Project / Space）の共通ユーティリティ。
 * Organization と Project は構造が 80%超同一のため、2 モジュール目（Project）着手前に本ヘルパーを抽出する
 * （ADR 0037 §5 / architecture-invariants §3 コピペ回避）。
 *
 * base-list.helper は list 専用（categoryId 等 Task 固有ロジック漏れがある）のため、
 * archivable container 専用として本ファイルに分離する（base-list と役割が異なる）。
 */
import type { Prisma } from '@prisma/client';

/**
 * archive トグルの DB 更新値を生成する純粋関数。
 * archived=true → archivedAt=現在時刻（アーカイブ） / false → archivedAt=null（復元）。
 */
export function buildArchiveUpdate(archived: boolean): { archivedAt: Date | null } {
  return { archivedAt: archived ? new Date() : null };
}

/**
 * 新規行の `sortOrder` を「同じ範囲の最大値 + 1」で採番する（d1357）。
 *
 * **なぜ count をやめたか**: 以前は `count()` を次の番号にしていた。件数は「削除された行」を
 * 数えないため、途中の行が物理削除されると**既存行と同じ番号**が振られる。実測（開発 DB・
 * 2026-11-18）: `spaces` で中間の 1 行を削除してから作成すると、同じ `sort_order` が 2 行に
 * 現れた。`organizations` は 2629 行中 1470 行が「count 方式の番号」と一致せず、次の番号は
 * count=2629 に対して max+1=2637 まで開いていた（過去の削除のぶん）。
 *
 * 範囲は呼び出し側が `where` で渡す（Organization は全体、Project は組織内、Space は kind ごと・
 * CHANNEL はプロジェクト内）。`_max` は 0 件なら null なので、その時は 0 を次の番号にする。
 *
 * 同時実行は呼び出し側の Serializable tx が守る（同じ範囲を並行作成しても同じ max を読み、
 * SSI が片方を abort する）。DB の一意索引はアーカイブ行も含むので、復元時に番号を変えずに済む。
 */
export async function nextSortOrder(
  model: {
    aggregate: (args: {
      where: Record<string, unknown>;
      _max: { sortOrder: true };
    }) => Promise<{ _max: { sortOrder: number | null } }>;
  },
  where: Record<string, unknown>,
): Promise<number> {
  const result = await model.aggregate({ where, _max: { sortOrder: true } });
  return (result._max.sortOrder ?? -1) + 1;
}

/**
 * CHANNEL 種別 Space の cascade archive/restore 共通ヘルパー（§3 コピペ回避）。
 * Organization と Project の両 Repository の $transaction コールバック内から呼ぶ（同一 tx）。
 * tx は Prisma TransactionClient（$transaction コールバックの型）を直接使用。
 * @prisma/client は外部パッケージのため循環 import は発生しない。
 */
export async function cascadeArchiveSpacesByProjectIds(
  tx: Prisma.TransactionClient,
  projectIds: string[],
  archived: boolean,
): Promise<void> {
  if (projectIds.length === 0) return;
  await tx.space.updateMany({
    where: { projectId: { in: projectIds }, kind: 'CHANNEL' },
    data: buildArchiveUpdate(archived),
  });
}

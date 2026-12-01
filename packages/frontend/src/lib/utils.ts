import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * ISO 8601 文字列（または null）を `YYYY/MM/DD` 形式に整形する。
 * 日付だけを出す所（タスクの期日・通知の公開日時・招待日／有効期限 等）は本関数を使う。
 * 時刻まで意味を持つタイムスタンプ（作成/更新日時・履歴行・スレッド日時）は formatDateTime を使う。
 *
 * 不正値・欠損は '—' で表示する。画面ごとに別実装を作らず、日付の整形はこの 1 か所で揃える。
 */
export function formatDate(date: string | null | undefined): string {
  if (!date) return '—';
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}/${m[2]}/${m[3]}`;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}/${mo}/${day}`;
}

/**
 * ISO 8601 文字列（または null）を `YYYY/MM/DD HH:mm`（分まで・ローカル時刻）に整形する。
 * 時刻まで意味を持つタイムスタンプ（作成/更新日時・履歴行・スレッド日時）用。日付のみ表示は formatDate を使う。
 *
 * 使い分け: 分までで足りる所はこちら。**秒まで意味を持つ監査ログ系（操作ログ画面など
 * 「いつ起きたか」を秒単位で追う画面）は formatDateTimeWithSeconds を使う**。
 * 秒付き整形の置き場も本ファイル 1 か所に限る（画面ファイル側へ自前実装しない）。
 */
export function formatDateTime(date: string | null | undefined): string {
  if (!date) return '—';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${mo}/${day} ${hh}:${mi}`;
}

/**
 * Date を `YYYY-MM-DD`（閲覧者のローカル時刻の年月日）に組み立てる。input[type=date] の値・期間の判定用。
 *
 * `toISOString().slice(0, 10)` は UTC の年月日になるため、日付をまたぐ時刻帯（例: JST の朝 8 時前）で
 * 1 日ずれる。画面の壁時計（getFullYear/getMonth/getDate）で組む。画面ファイル側へ自前実装しない
 * （カレンダーの日付キーのように UTC 基準で日付を持つ別概念は calendar-dates.ts が担う）。
 */
export function toLocalYmd(date: Date): string {
  const p = (n: number) => `${n}`.padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/**
 * ISO 8601 文字列（または null）を `YYYY/MM/DD HH:mm:ss`（秒まで・ローカル時刻）に整形する。
 * 秒が意味を持つ監査ログ系（操作ログ画面）用。秒精度はその画面の意図した仕様で、
 * 分までの formatDateTime へ寄せると機能後退になるため統合しない。
 *
 * 秒あり/なしをフラグ 1 本の関数へ畳まないのは、呼び出し側で `formatDateTime(x, true)` の
 * 真偽値の意味が読めなくなるため。不正値・未指定は formatDateTime と揃えて '—' を返す。
 */
export function formatDateTimeWithSeconds(date: string | null | undefined): string {
  if (!date) return '—';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

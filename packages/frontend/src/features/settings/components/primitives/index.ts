// 設定タブ 6 画面で共有するプリミティブ群（architecture-invariants §6: 同型ページの共有化）。
// ページ見出しは全画面共通の PageTitle（mdl-0028）。設定タブ内の import 慣習に合わせ barrel から再輸出する。
// 例外: FormButton は状態取得失敗の復帰導線（再試行 / 再読み込み）でも使うため、files-shell も barrel から取る（v2-225）。
export { PageTitle } from '@/components/shared/page-title';
// PageTabs は現時点で本番呼出しが無い「将来の共通部品」（正本=モデルタブ ui-components.ts）。
// ここを外すと page-tabs.tsx が孤立ファイルになるため、意図を残して公開面に置いたままにする（d1355）。
export { PageTabs } from './page-tabs';
// d1355: Avatar / InactiveText の再輸出は参照 0 件だった（Avatar は Desk の desk-avatar が実体、
// InactiveText は MemberCell の内部でのみ使う）。公開面を実際に使う名前だけに保つ。
// d1355: ActionButton / ListActionRow は './filter-bar'（中身が再輸出だけの通過層）を挟まず、
// 実体（components/shared/list-actions.tsx・d1273 で移動）から直接再輸出する。
// 通過層は「どこが正本か」を読み手に迷わせるだけで、間に何も持っていなかった。
export { ActionButton, ListActionRow } from '@/components/shared/list-actions';
export { TableCard, RowEditButton, RowDeleteButton, Pagination } from './table';
export { StatusBadge, MemberCell } from './badges';
export {
  FormCard,
  FormActions,
  FormButton,
  FormLabel,
  OverlayCancelButton,
  ToggleSwitch,
} from './form';

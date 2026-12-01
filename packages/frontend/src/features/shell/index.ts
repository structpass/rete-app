// 外部（app ルート）が使うのは AppShell のみ。タブ/お気に入り定義・resolveTabs は
// feature 内（app-shell / app-header / spec）から直接 import する（barrel に出さない）。
export { AppShell } from './components/app-shell';
// ★トグル（HM-1-4）は各タブ（files / desk）が現在コンテキストを★化するために横断利用する。
export { FavoriteToggle, type FavoriteTarget } from './components/favorite-toggle';
// d1355: useFavoritesContext / useOptionalFavoritesContext の再輸出は参照 0 件だった
// （使う側は './hooks/favorites-context' から直接 import している）。barrel の公開面を
// 実際に使われている名前だけに保つ。

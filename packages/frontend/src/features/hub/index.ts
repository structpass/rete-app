// Hub の旧 UI（カードリンク集）は掲示板ダッシュボード（features/dashboard + features/shell）へ移行済み。
// menu API（fetchHubMenu）は共通シェルの「システム」タブ（reference 連携）解決に再利用する。
// d1355: HubMenu の再輸出は参照 0 件だった（使う側は './lib/api' から直接 import している）。
export { fetchHubMenu, type HubMenuItem } from './lib/api';

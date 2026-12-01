// hom-0077: 共通シェル（AppShell・タグ管理オーバーレイ）は app/hub/layout.tsx が保持する。
// 外部（app ルート）は DashboardView を直接 import する（旧 HubView は廃止）。
// 通知未読カウント共有 state（HM-3・ADR 0029）。Provider はシェル（AppShell）が mount し、
// バッジ（AppSidebar）が hook で参照する。
export {
  AnnouncementUnreadProvider,
  useAnnouncementUnread,
} from './hooks/announcement-unread-context';
// お知らせタグマスタの board/faq 共有インスタンス（hom-0074）。Provider はシェル（AppShell）が mount する。
// d1355: useAnnouncementTagMasterContext の再輸出は参照 0 件だった（使う側は './hooks/...' から直接 import）。
export { AnnouncementTagMasterProvider } from './hooks/announcement-tag-master-context';

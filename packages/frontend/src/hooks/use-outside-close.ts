'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { useEscapeConsume } from './use-escape-consume';

/**
 * 浮遊 popover の「外側 click / Esc で閉じる」共通ロジック。
 *
 * 開いている間だけ document の click（または pointerdown）を監視し、`refs` のいずれの内側でもない
 * 所で操作されたら onClose を呼ぶ。Esc はローカル消費フック（useEscapeConsume）で受ける。
 * フィルタ・日付選択・Desk の各種メニューなど、document の click / pointerdown で外側を判定する
 * 浮遊 UI はこの 1 実装を共有する（mousedown で閉じる共通 Select は別実装）。
 *
 * 複数 ref 対応: トリガーと portal 描画 popup が別 DOM になる浮遊 UI は、`refs` に 2 つ渡して
 * どちらも「内側」として扱う。
 *
 * Esc 閉じは useEscapeConsume へ委譲: stopPropagation + isComposing ガード付きのローカル消費で、
 * 「popover だけ閉じるつもりがオーバーレイごと閉じる」二重閉じと、IME 変換取消の Esc での誤閉じを
 * 防ぐ。本 hook は outside-click 監視のみを自前で持つ。
 *
 * focus 復帰のガード: 別ウィンドウへフォーカスが移った後、自ウィンドウへ戻った際に document.body への
 * click が synthesize される既知の経路では、focus 移動由来とみなして早期 return する（popup が意図せず
 * 閉じる回帰を防ぐ）。ページ内の別要素（button 等）は body 直下ではないので contains 判定で従来通り閉じる。
 *
 * トレードオフ: `eventType: 'pointerdown'` を選ぶと上記 focus 復帰ガードは適用外になる（synthesize
 * されるのは click だけで pointerdown には対応するイベントが無く、body 直押しでも閉じる）。pointerdown を
 * 選ぶ側は「押した瞬間に閉じる」即応性を取り、フォーカス復帰時の誤閉じリスクを受け入れる契約になる。
 * ガードの on/off スイッチは設けない（それを要する呼び出し元が無く、選択肢を増やすと誤用面だけが増えるため）。
 */
export function useOutsideClose({
  active,
  refs,
  onClose,
  eventType = 'click',
}: {
  /** popover 開閉状態。true の間だけ listener を attach。 */
  active: boolean;
  /** 「内側」とみなす DOM の ref 配列。target がこれらのいずれか contains なら閉じない。 */
  refs: RefObject<HTMLElement | null>[];
  /** 外側 click / Esc を検知した時に呼ぶコールバック。 */
  onClose: () => void;
  /**
   * 外側判定に使う document イベント。既定 `click`（離した瞬間）。`pointerdown` は押した瞬間に
   * 閉じるメニュー向けで、その場合 focus 復帰ガードは適用外（上記トレードオフ参照）。
   * 引数名は `event`（グローバル `window.event`）との shadow を避けて `eventType`。
   */
  eventType?: 'click' | 'pointerdown';
}): void {
  // Esc はローカル消費フックへ委譲: stopPropagation で上位の一括クローズへの伝播を遮断し、
  // IME 変換中（isComposing）の Esc も無視する。
  useEscapeConsume(onClose, { enabled: active });

  // onClose / refs の最新参照を ref で保持（latest-ref パターン・use-escape-consume と同型）。
  // 呼び出し元はいずれも inline arrow と inline 配列を渡すため、これらを deps に入れると
  // 親の再レンダーごとに listener の解除・再登録が走る。deps は active のみにして churn を止める。
  const onCloseRef = useRef(onClose);
  const refsRef = useRef(refs);
  useEffect(() => {
    onCloseRef.current = onClose;
    refsRef.current = refs;
  });

  useEffect(() => {
    if (!active) return;
    const onDocEvent = (e: Event) => {
      const t = e.target as Node;
      // focus 移動由来の synthesize click を除外（詳細は hook 先頭のコメント）。
      // synthesize は click 固有の経路なので pointerdown 購読時は素通しする（body 直押しでも閉じる）。
      if (eventType === 'click' && (t === document.body || t === document.documentElement)) return;
      const inside = refsRef.current.some((r) => r.current && r.current.contains(t));
      if (!inside) onCloseRef.current();
    };
    document.addEventListener(eventType, onDocEvent);
    return () => {
      document.removeEventListener(eventType, onDocEvent);
    };
  }, [active, eventType]);
}

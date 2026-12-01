import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../select';
import { OverlayDialog } from '../overlay-dialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.querySelectorAll('[role="alertdialog"]').forEach((el) => el.remove());
});

/** Esc を押し、stopPropagation が呼ばれたかを見られる素のイベントを返す。 */
function pressEscapeOnBody() {
  const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  const stopSpy = vi.spyOn(e, 'stopPropagation');
  // document のリスナーは React の外なので、状態更新を act で包む。
  act(() => {
    document.body.dispatchEvent(e);
  });
  return { e, stopSpy };
}

/**
 * 候補を開く関数。トリガは onClick で開く（mousedown ではない）。
 * 実機では Esc はフォーカス中の要素から document へ伝播するので、body から dispatch すれば
 * capture 段（document）→ bubble 段の順に同じ経路を通る。
 */
function SelectProbe({ onParentEscape }: { onParentEscape?: () => void }) {
  const [value, setValue] = useState('a');
  return (
    <div
      onKeyDown={(e) => {
        if (e.key === 'Escape') onParentEscape?.();
      }}
    >
      <Select value={value} onValueChange={setValue}>
        <SelectTrigger aria-label="担当者">
          <SelectValue placeholder="選択" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">Alice</SelectItem>
          <SelectItem value="b">Bob</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

describe('Select の Esc（d1298）', () => {
  it('候補を開いた状態の Esc は共通の消費フック経由で stopPropagation される', () => {
    render(<SelectProbe />);
    fireEvent.click(screen.getByRole('button', { name: '担当者' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    const { stopSpy } = pressEscapeOnBody();

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(stopSpy).toHaveBeenCalled();
  });

  it('閉じている時の Esc は消費しない（他の画面の Esc を奪わない）', () => {
    render(<SelectProbe />);
    const { stopSpy } = pressEscapeOnBody();
    expect(stopSpy).not.toHaveBeenCalled();
  });

  it('IME 変換中の Esc（isComposing）では閉じない', () => {
    render(<SelectProbe />);
    fireEvent.click(screen.getByRole('button', { name: '担当者' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    const composing = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      isComposing: true,
    } as KeyboardEventInit);
    act(() => {
      document.body.dispatchEvent(composing);
    });

    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('OverlayDialog の中で開いた候補は、親の編集画面を閉じずに候補だけを閉じる', () => {
    const onCloseParent = vi.fn();
    function Parent() {
      const [open, setOpen] = useState(true);
      const [value, setValue] = useState('a');
      return (
        <OverlayDialog
          open={open}
          onClose={() => {
            onCloseParent();
            setOpen(false);
          }}
          ariaLabel="編集"
        >
          <Select value={value} onValueChange={setValue}>
            <SelectTrigger aria-label="ロール">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="a">MEMBER</SelectItem>
            </SelectContent>
          </Select>
        </OverlayDialog>
      );
    }
    render(<Parent />);
    // Esc は実際にフォーカスがある要素から伝播する。トリガへフォーカスしてから押す。
    const trigger = screen.getByRole('button', { name: 'ロール' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: 'Escape', bubbles: true });

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onCloseParent).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

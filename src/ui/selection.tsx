import {useEffect, useRef, useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Icon} from '@astryxdesign/core/Icon';
import {ChatBubbleLeftRightIcon, ChatBubbleBottomCenterTextIcon} from '@heroicons/react/24/outline';
import {QUOTE, getState, useChat, codeRef, runKey, setDraft, startSide} from '../store';
import type {Ref} from '../types';

const elementOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement) ?? null;

/** 選択範囲を文字にする。KaTeX の部分は、見た目の文字ではなく元の TeX に戻す。 */
function selectionText(range: Range): string {
  const r = range.cloneRange();
  const startMath = elementOf(r.startContainer)?.closest('.katex');
  const endMath = elementOf(r.endContainer)?.closest('.katex');
  if (startMath) r.setStartBefore(startMath);
  if (endMath) r.setEndAfter(endMath);
  const holder = document.createElement('div');
  holder.append(r.cloneContents());
  holder.querySelectorAll('.katex').forEach(el => {
    const tex = el.querySelector('annotation')?.textContent ?? el.textContent ?? '';
    const block = !!el.closest('.math-scroll');
    el.replaceWith(block ? `\n$$${tex}$$\n` : `$${tex}$`);
  });
  holder.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,tr,[data-line]').forEach(el => el.append('\n'));
  return (holder.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

interface Pop {
  x: number;
  y: number;
  ref: Ref;
}

/** 本文やコードを選択すると出る「サイドで聞く / 引用」ボタン。 */
export function SelectionMenu({codeLines}: {codeLines: React.RefObject<string[]>}) {
  const chat = useChat();
  const [pop, setPop] = useState<Pop | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const read = () => {
      const sel = getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return setPop(null);
      const range = sel.getRangeAt(0);
      const source = elementOf(range.commonAncestorContainer)?.closest<HTMLElement>('[data-quote]');
      if (!source) return setPop(null);
      const rect = range.getBoundingClientRect();
      const box = source.closest('.source-scroll, .astryx-chat-layout')?.getBoundingClientRect();
      if (box && (rect.bottom < box.top || rect.top > box.bottom)) return setPop(null);
      let ref: Ref;
      if (source.dataset.quote === 'code') {
        const line = (n: Node) => Number(elementOf(n)?.closest<HTMLElement>('[data-line]')?.dataset.line);
        const start = line(range.startContainer);
        const end = line(range.endContainer) || start;
        const current = getState().chats.find(c => c.id === chat.id);
        if (!start || !current?.activeFile) return setPop(null);
        ref = codeRef(current, current.activeFile, start, end, codeLines.current ?? []);
      } else {
        const text = selectionText(range);
        if (text.length < 2) return setPop(null);
        ref = {label: QUOTE, text: text.slice(0, 4000)};
      }
      setPop({
        x: Math.min(Math.max(rect.left + rect.width / 2, 150), innerWidth - 150),
        y: rect.top > 56 ? rect.top - 44 : Math.min(rect.bottom + 8, innerHeight - 48),
        ref,
      });
    };
    const up = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setTimeout(read);
    };
    // 回答の自動スクロール中も選択を保てるよう、隠さずに追従させる
    const follow = () => {
      if (getSelection()?.isCollapsed === false) read();
    };
    document.addEventListener('mouseup', up);
    document.addEventListener('keyup', up);
    document.addEventListener('scroll', follow, true);
    return () => {
      document.removeEventListener('mouseup', up);
      document.removeEventListener('keyup', up);
      document.removeEventListener('scroll', follow, true);
    };
  }, [chat.id, codeLines]);

  if (!pop) return null;
  const finish = () => {
    getSelection()?.removeAllRanges();
    setPop(null);
  };
  return (
    <div ref={root} className="selection-menu" style={{left: pop.x, top: pop.y}}>
      <Button
        size="sm"
        variant="primary"
        label="Ask in side chat"
        icon={<Icon icon={ChatBubbleLeftRightIcon} size="sm" />}
        onClick={() => {
          startSide(chat.id, [pop.ref], pop.ref.label === QUOTE ? pop.ref.text : pop.ref.label);
          finish();
        }}
      />
      <Button
        size="sm"
        variant="ghost"
        label="Quote in main"
        icon={<Icon icon={ChatBubbleBottomCenterTextIcon} size="sm" />}
        onClick={() => {
          const key = runKey(chat.id, null);
          setDraft(key, [...(getState().drafts[key] ?? []), pop.ref]);
          finish();
        }}
      />
    </div>
  );
}

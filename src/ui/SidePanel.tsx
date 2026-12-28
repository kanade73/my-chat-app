import {Button} from '@astryxdesign/core/Button';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {Toolbar} from '@astryxdesign/core/Toolbar';
import {VStack} from '@astryxdesign/core/VStack';
import {ChatBubbleLeftRightIcon, PlusIcon, TrashIcon} from '@heroicons/react/24/outline';
import {closeSide, getState, runKey, send, set, startSide, updateChat, updateSide, useStore} from '../store';
import type {Chat} from '../types';
import {Composer} from './Composer';
import {Thread} from './Thread';

const PROMPTS: {label: string; text: string}[] = [
  {label: 'Simplify', text: 'Explain this in simple terms, assuming little background.'},
  {label: 'Example', text: 'Explain this with one small numeric example.'},
  {label: 'Derive step by step', text: 'Show the derivation line by line without skipping, with a reason for each step.'},
  {label: 'As math', text: 'Write this as mathematics, starting from the definitions of the symbols.'},
  {label: 'As code', text: 'Show what this looks like in code, with a short example.'},
];

export function SidePanel({chat, files}: {chat: Chat; files: string[]}) {
  const side = chat.sides.find(s => s.id === chat.activeSide) ?? null;
  const refs = useStore(s => (side ? s.drafts[runKey(chat.id, side.id)] : undefined));
  const close = () => set({panels: {...getState().panels, side: false}});
  return (
    <VStack height="100%" className="pane">
      <Toolbar
        label="Side chat actions"
        size="sm"
        dividers={['bottom']}
        startContent={
          <HStack gap={2} vAlign="center" className="pane-title">
            <Icon icon={ChatBubbleLeftRightIcon} size="sm" color="secondary" />
            {chat.sides.length ? (
              <Selector
                size="sm"
                variant="ghost"
                label="Select side chat"
                isLabelHidden
                options={chat.sides.map(s => ({value: s.id, label: s.title}))}
                value={side?.id}
                onChange={v => updateChat(chat.id, {activeSide: v})}
              />
            ) : (
              'Side chat'
            )}
          </HStack>
        }
        endContent={
          <>
            {side && !!chat.messages.length && (
              <Switch
                label="Fork main context"
                labelTooltip="Sends the main chat up to the point where this side chat started. Nothing is written back to main."
                value={side.useMain}
                onChange={useMain => updateSide(chat.id, side.id, {useMain})}
              />
            )}
            <IconButton
              variant="ghost"
              label="New side chat"
              tooltip="New side chat"
              icon={<Icon icon={PlusIcon} size="sm" />}
              onClick={() => startSide(chat.id)}
            />
            {side && (
              <IconButton
                variant="ghost"
                label="Delete this side chat"
                tooltip="Delete this side chat"
                icon={<Icon icon={TrashIcon} size="sm" />}
                onClick={() => closeSide(chat.id, side.id)}
              />
            )}
            <IconButton variant="ghost" label="Close side chat" icon={<Icon icon="close" size="sm" />} onClick={close} />
          </>
        }
      />
      {side ? (
        <Thread
          chat={chat}
          side={side}
          composer={<Composer key={side.id} chat={chat} side={side} files={files} />}
          emptyState={
            <VStack gap={3} padding={4} className="side-empty">
              <EmptyState
                isCompact
                title={refs?.length ? 'Ask about the quote' : 'Ask without touching main'}
                description="Nothing here is added to the main chat."
              />
              <HStack gap={1} wrap="wrap" hAlign="center">
                {(refs?.length ? PROMPTS : PROMPTS.slice(0, chat.messages.length ? 3 : 0)).map(p => (
                  <Button
                    key={p.label}
                    size="sm"
                    variant="secondary"
                    label={p.label}
                    onClick={() => {
                      const key = runKey(chat.id, side.id);
                      const quoted = getState().drafts[key] ?? [];
                      set({drafts: {...getState().drafts, [key]: []}});
                      void send(chat.id, side.id, p.text, quoted, chat.opts);
                    }}
                  />
                ))}
              </HStack>
            </VStack>
          }
        />
      ) : (
        <VStack vAlign="center" height="100%" padding={4}>
          <EmptyState
            title="Side chat"
            description="Select text, a formula or code and press “Ask in side chat” to branch off without interrupting main."
            actions={<Button label="Start" onClick={() => startSide(chat.id)} />}
          />
        </VStack>
      )}
    </VStack>
  );
}

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppShell} from '@astryxdesign/core/AppShell';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Heading} from '@astryxdesign/core/Heading';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {Theme} from '@astryxdesign/core/theme';
import {IconButton} from '@astryxdesign/core/IconButton';
import {ResizeHandle, useResizable} from '@astryxdesign/core/Resizable';
import {Text} from '@astryxdesign/core/Text';
import {ToggleButton} from '@astryxdesign/core/ToggleButton';
import {Toolbar} from '@astryxdesign/core/Toolbar';
import {VStack} from '@astryxdesign/core/VStack';
import {ChatBubbleLeftRightIcon, CodeBracketIcon, FolderOpenIcon, PencilSquareIcon} from '@heroicons/react/24/outline';
import {api} from './api';
import {QUOTE, createChat, getState, notify, openFile, openRoot, refreshStatus, send, set, startSide, toggleNav, useChat, useStore} from './store';
import type {Chat} from './types';
import {CodePane} from './ui/CodePane';
import {Composer} from './ui/Composer';
import {FolderPicker} from './ui/FolderPicker';
import {SKINS, skinOf} from './themes';
import {RichContext} from './ui/rich';
import {SelectionMenu} from './ui/selection';
import {Settings} from './ui/Settings';
import {Sidebar} from './ui/Sidebar';
import {SidePanel} from './ui/SidePanel';
import {Thread} from './ui/Thread';

declare global {
  interface Window {
    pickFolder?: () => Promise<string | null>;
    setAppIcon?: (skin: string) => void;
    /** デスクトップアプリのメニューから呼ばれる */
    appMenu?: {newChat: () => void; openFolder: () => void; toggleSidebar: () => void; openSettings: () => void};
  }
}

const PROMPTS = [
  'Explain the overall structure and the main flow of this repository',
  'Derive the core computation mathematically, following the implementation',
  'Which files should I read first, and in what order?',
];

function Welcome({chat, onPickFolder}: {chat: Chat; onPickFolder: () => void}) {
  const roots = useStore(s => s.recentRoots).filter(r => r !== chat.root).slice(0, 5);
  const name = chat.root.slice(chat.root.lastIndexOf('/') + 1);
  return (
    <VStack gap={5} padding={4} hAlign="center" className="welcome">
      <VStack gap={1} hAlign="center">
        <Heading level={1}>{chat.root ? `Ask about ${name}` : 'Ask anything'}</Heading>
        <Text color="secondary">
          {chat.root ? 'The model finds and reads the files it needs' : 'Or choose a folder to have the model read its code'}
        </Text>
      </VStack>
      {chat.root ? (
        <VStack gap={2} width="100%" maxWidth={520}>
          {PROMPTS.map(p => (
            <Button key={p} width="100%" variant="secondary" label={p} onClick={() => send(chat.id, null, p, [], chat.opts)} />
          ))}
        </VStack>
      ) : (
        <Button variant="secondary" label="Choose folder" icon={<Icon icon={FolderOpenIcon} size="sm" />} onClick={onPickFolder} />
      )}
      {!!roots.length && (
        <VStack gap={1} hAlign="center">
          <Text type="supporting" color="secondary">
            Recent folders
          </Text>
          <HStack gap={1} wrap="wrap" hAlign="center">
            {roots.map(r => (
              <Button
                key={r}
                size="sm"
                variant="ghost"
                label={r.slice(r.lastIndexOf('/') + 1)}
                tooltip={r}
                icon={<Icon icon={FolderOpenIcon} size="sm" />}
                onClick={() => openRoot(r)}
              />
            ))}
          </HStack>
        </VStack>
      )}
      <Text type="supporting" color="secondary">
        ! for effort=high{chat.root ? ' · @ for files' : ''} · / for commands
      </Text>
    </VStack>
  );
}

function ServerBanner() {
  const status = useStore(s => s.status);
  const [checked, setChecked] = useState(false);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    const tick = () => void refreshStatus().then(() => setChecked(true));
    tick();
    const timer = setInterval(tick, 5000);
    return () => clearInterval(timer);
  }, []);
  if (!checked || status?.healthy) return null;
  if (!status)
    return <Banner container="section" status="error" title="Cannot reach the glimmer-chat backend" description="Restart the app, or check that pnpm start is running." />;
  return (
    <Banner
      container="section"
      status="warning"
      title="glimmer server is not running"
      description={`Starting it wires about 17 GB for the model. Wired now: ${status.wiredGiB ?? '?'} GB. Check that nothing else heavy, such as the Claude Desktop VM, is running.`}
      endContent={
        <Button
          label={starting ? 'Starting' : 'Start glimmer'}
          isLoading={starting}
          onClick={() => {
            setStarting(true);
            api.start().then(refreshStatus, notify).finally(() => setStarting(false));
          }}
        />
      }
    />
  );
}

export function App() {
  const chat = useChat();
  const panels = useStore(s => s.panels);
  const mode = useStore(s => s.mode);
  const side = useStore(s => SKINS[skinOf(s.skin)].side);
  const toast = useStore(s => s.toast);
  const [picking, setPicking] = useState(false);
  const [settings, setSettings] = useState(false);
  const pick = () => {
    // デスクトップアプリでは macOS 標準のフォルダ選択を使う
    if (window.pickFolder) void window.pickFolder().then(path => path && openRoot(path));
    else setPicking(true);
  };
  window.appMenu = {newChat: () => createChat(), openFolder: pick, toggleSidebar: toggleNav, openSettings: () => setSettings(true)};
  const [files, setFiles] = useState<string[]>([]);
  const codeLines = useRef<string[]>([]);
  const right = useResizable({defaultSize: Math.round((innerWidth - 232) * 0.54), minSize: 340, maxSize: '60%', autoSaveId: 'glimmer-right-width'});
  const lower = useResizable({defaultSize: 380, minSize: 200, maxSize: 900, direction: 'vertical', autoSaveId: 'glimmer-lower'});

  useEffect(() => {
    setFiles([]);
    if (!chat.root) return;
    let alive = true;
    api.tree(chat.root).then(r => alive && setFiles(r.files), notify);
    return () => {
      alive = false;
    };
  }, [chat.root]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return;
      if (e.key === 'b') toggleNav();
      else if (e.key === ',') setSettings(true);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => set({toast: null}), 7000);
    return () => clearTimeout(timer);
  }, [toast]);

  const resolve = useCallback(
    (name: string) => {
      const hits = files.filter(f => f === name || f.endsWith(`/${name}`));
      return hits.length === 1 || hits[0] === name ? `${chat.root}/${hits[0]}` : null;
    },
    [chat.root, files],
  );
  const mainRich = useMemo(
    () => ({
      resolve,
      open: openFile,
      askMath: (tex: string) => startSide(getState().activeId, [{label: QUOTE, text: `$$${tex}$$`}], 'About a formula'),
    }),
    [resolve],
  );
  const navOpen = panels.nav !== false;
  const showCode = panels.code && !!chat.root;
  const showRight = showCode || panels.side;
  const toggle = (name: 'code' | 'side') => set({panels: {...panels, [name]: !panels[name]}});

  return (
    <AppShell sideNav={<Sidebar onOpenSettings={() => setSettings(true)} />} hiddenRegions={navOpen ? [] : ['sideNav']} banner={<ServerBanner />}>
      <HStack height="100%" className="area">
        <VStack className="main-column">
          <Toolbar
            label="Chat actions"
            size="sm"
            startContent={
              <HStack gap={1} vAlign="center">
                <IconButton
                  variant="ghost"
                  label={navOpen ? 'Hide sidebar' : 'Show sidebar'}
                  tooltip={`${navOpen ? 'Hide' : 'Show'} sidebar (⌘B)`}
                  icon={
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
                      <path d="M9 4.5v15" />
                    </svg>
                  }
                  onClick={toggleNav}
                />
                {!navOpen && (
                  <IconButton
                    variant="ghost"
                    label="New chat"
                    tooltip="New chat"
                    icon={<Icon icon={PencilSquareIcon} size="sm" />}
                    onClick={() => createChat()}
                  />
                )}
                <div className="chat-title">
                  <Text weight="semibold" maxLines={1}>
                    {chat.title}
                  </Text>
                </div>
              </HStack>
            }
            endContent={
              <>
                {chat.root && (
                  <ToggleButton
                    label="Code"
                    icon={<Icon icon={CodeBracketIcon} size="sm" />}
                    isPressed={panels.code}
                    onPressedChange={() => toggle('code')}
                  />
                )}
                <ToggleButton
                  label="Side chat"
                  icon={<Icon icon={ChatBubbleLeftRightIcon} size="sm" />}
                  isPressed={panels.side}
                  onPressedChange={() => toggle('side')}
                />
              </>
            }
          />
          <RichContext value={mainRich}>
            <Thread
              chat={chat}
              side={null}
              composer={<Composer key={chat.id} chat={chat} side={null} files={files} onPickFolder={pick} />}
              emptyState={<Welcome chat={chat} onPickFolder={pick} />}
            />
          </RichContext>
        </VStack>
        {showRight && (
          <>
            <ResizeHandle resizable={right.props} isReversed hasDivider pillPlacement="start" label="Resize right pane" />
            <VStack className="right-column" style={{width: right.size}}>
              {showCode && (
                <div className="right-top">
                  <CodePane chat={chat} files={files} codeLines={codeLines} onPickFolder={pick} />
                </div>
              )}
              {showCode && panels.side && (
                <ResizeHandle direction="vertical" resizable={lower.props} isReversed hasDivider label="Resize side chat" />
              )}
              {panels.side && (
                <div className="right-bottom" style={showCode ? {height: lower.size} : {flex: 1}}>
                  <Theme theme={side} mode={mode}>
                    <RichContext value={mainRich}>
                      <div className="side-surface">
                        <SidePanel chat={chat} files={files} />
                      </div>
                    </RichContext>
                  </Theme>
                </div>
              )}
            </VStack>
          </>
        )}
      </HStack>
      <SelectionMenu codeLines={codeLines} />
      {settings && <Settings onClose={() => setSettings(false)} />}
      {picking && <FolderPicker start={chat.root || getState().recentRoots[0] || '~/dev'} onClose={() => setPicking(false)} />}
      {toast && (
        <div className="toast">
          <Banner status="error" title={toast} isDismissable onDismiss={() => set({toast: null})} elevation="med" />
        </div>
      )}
    </AppShell>
  );
}

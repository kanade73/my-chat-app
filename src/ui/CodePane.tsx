import {useEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {CodeBlock} from '@astryxdesign/core/CodeBlock';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Selector} from '@astryxdesign/core/Selector';
import {Tab, TabList} from '@astryxdesign/core/TabList';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {ToggleButton} from '@astryxdesign/core/ToggleButton';
import {Toolbar} from '@astryxdesign/core/Toolbar';
import {TreeList, type TreeListItemData} from '@astryxdesign/core/TreeList';
import {VStack} from '@astryxdesign/core/VStack';
import {ListBulletIcon, PlusIcon} from '@heroicons/react/24/outline';
import {api} from '../api';
import {attach, getState, notify, openFile, set, updateChat, useStore} from '../store';
import {FolderMenu} from './FolderMenu';
import type {Chat, FileData} from '../types';

const LANGS: Record<string, string> = {
  py: 'python', pyi: 'python', ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript',
  rs: 'rust', go: 'go', swift: 'swift', c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', metal: 'cpp', cs: 'csharp',
  java: 'java', kt: 'kotlin', sh: 'bash', bash: 'bash', zsh: 'bash', json: 'json', yaml: 'yaml', yml: 'yaml', sql: 'sql',
  html: 'html', css: 'css', md: 'markdown',
};
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** 相対パスの一覧を木にする。フォルダが先、名前順。 */
function buildTree(files: string[], active: string, onOpen: (rel: string) => void): TreeListItemData[] {
  interface Dir {
    dirs: Map<string, Dir>;
    files: string[];
  }
  const root: Dir = {dirs: new Map(), files: []};
  for (const f of files) {
    const parts = f.split('/');
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, {dirs: new Map(), files: []});
      dir = dir.dirs.get(part)!;
    }
    dir.files.push(f);
  }
  const walk = (dir: Dir, prefix: string): TreeListItemData[] => [
    ...[...dir.dirs].map(([name, child]) => ({
      id: `${prefix}${name}/`,
      label: name,
      isExpanded: active.startsWith(`${prefix}${name}/`) || (prefix === '' && root.dirs.size === 1),
      children: walk(child, `${prefix}${name}/`),
    })),
    ...dir.files.map(f => ({
      id: f,
      label: base(f),
      isSelected: f === active,
      onClick: () => onOpen(f),
    })),
  ];
  return walk(root, '');
}

export function CodePane({chat, files, codeLines, onPickFolder}: {
  chat: Chat;
  files: string[];
  codeLines: RefObject<string[]>;
  onPickFolder: () => void;
}) {
  const jump = useStore(s => s.jump);
  const [showTree, setShowTree] = useState(true);
  const [filter, setFilter] = useState('');
  const [file, setFile] = useState<FileData | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const path = chat.activeFile;
  const rel = (p: string) => (p.startsWith(`${chat.root}/`) ? p.slice(chat.root.length + 1) : p);

  useEffect(() => {
    if (!path) return setFile(null);
    let alive = true;
    api.file(chat.root, rel(path)).then(
      f => {
        if (!alive) return;
        codeLines.current = f.text.split('\n');
        setFile(f);
      },
      e => {
        if (!alive) return;
        setFile(null);
        notify(e);
      },
    );
    return () => {
      alive = false;
    };
  }, [chat.root, path, codeLines]);

  const target = jump && file && jump.path === file.path ? jump : null;
  useEffect(() => {
    if (!file) return;
    if (!target) {
      body.current?.scrollTo({top: 0});
      return;
    }
    const line = body.current?.querySelector(`[data-line="${Math.min(target.start, file.lines)}"]`);
    line?.scrollIntoView({block: 'center'});
  }, [file, target]);

  const active = path ? rel(path) : '';
  const tree = useMemo(
    () => buildTree(files, active, f => openFile(`${chat.root}/${f}`)),
    [files, active, chat.root],
  );
  const hits = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? files.filter(f => f.toLowerCase().includes(q)).slice(0, 200) : null;
  }, [files, filter]);
  const highlight = useMemo(() => {
    if (!target) return undefined;
    const end = Math.min(target.end, file!.lines);
    return Array.from({length: Math.max(1, end - target.start + 1)}, (_, i) => target.start + i);
  }, [target, file]);

  return (
    <VStack height="100%" className="pane">
      <Toolbar
        label="Code actions"
        size="sm"
        dividers={['bottom']}
        startContent={
          <HStack gap={1} vAlign="center" className="pane-title">
            <ToggleButton
              label="File tree"
              isIconOnly
              icon={<Icon icon={ListBulletIcon} size="sm" />}
              isPressed={showTree}
              onPressedChange={setShowTree}
            />
            <FolderMenu chat={chat} placement="below" onPickFolder={onPickFolder} />
          </HStack>
        }
        endContent={
          <>
            {!!file?.symbols.length && (
              <Selector
                key={file.path}
                size="sm"
                variant="ghost"
                label="Go to symbol"
                isLabelHidden
                placeholder="Symbols"
                hasSearch
                searchPlaceholder="Find function or class"
                options={file.symbols.map(s => ({value: `${s.start}-${s.end}`, label: s.name, description: `${s.kind} · L${s.start}`}))}
                onChange={v => {
                  const [s, e] = (v ?? '0-0').split('-').map(Number);
                  if (s) openFile(file.path, s, e);
                }}
              />
            )}
            {path && (
              <Button
                variant="ghost"
                label="Attach"
                tooltip="Always include this file in the next message"
                icon={<Icon icon={PlusIcon} size="sm" />}
                onClick={() => attach(chat.id, rel(path)).catch(notify)}
              />
            )}
            <IconButton
              variant="ghost"
              label="Close code"
              icon={<Icon icon="close" size="sm" />}
              onClick={() => set({panels: {...getState().panels, code: false}})}
            />
          </>
        }
      />
      <HStack className="pane-body">
        {showTree && (
          <VStack className="tree" gap={2} padding={2}>
            <TextInput
              size="sm"
              label="Filter files"
              isLabelHidden
              placeholder="Filter files"
              startIcon="search"
              hasClear
              value={filter}
              onChange={setFilter}
            />
            <div className="tree-scroll">
              {hits ? (
                <TreeList
                  aria-label="Filter results"
                  density="compact"
                  variant="noGuides"
                  items={hits.map(f => ({
                    id: f,
                    label: f,
                    isSelected: f === active,
                    onClick: () => openFile(`${chat.root}/${f}`),
                  }))}
                />
              ) : (
                <TreeList key={chat.root} aria-label="File tree" density="compact" items={tree} />
              )}
              {!files.length && (
                <Text type="supporting" color="secondary">
                  No readable source files
                </Text>
              )}
            </div>
          </VStack>
        )}
        <VStack className="source">
          {chat.openFiles.length > 0 && (
            <TabList
              size="sm"
              hasDivider
              edge="bleed"
              value={path ?? ''}
              onChange={p => {
                set({jump: null});
                updateChat(chat.id, {activeFile: p});
              }}>
              {chat.openFiles.map(p => (
                <Tab
                  key={p}
                  value={p}
                  label={base(p)}
                />
              ))}
            </TabList>
          )}
          <div
            ref={body}
            className="source-scroll"
            data-quote="code">
            {file ? (
              <CodeBlock
                key={file.path}
                code={file.text}
                language={LANGS[file.path.split('.').pop()!.toLowerCase()] ?? 'plaintext'}
                hasLineNumbers
                hasLanguageLabel={false}
                hasCopyButton={false}
                container="section"
                size="sm"
                width="100%"
                highlightLines={highlight}
              />
            ) : (
              <VStack padding={4}>
                <EmptyState isCompact title="Select a file" description="Drag over lines to ask about them." />
              </VStack>
            )}
          </div>
        </VStack>
      </HStack>
    </VStack>
  );
}

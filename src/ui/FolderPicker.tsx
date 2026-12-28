import {useEffect, useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {List, ListItem} from '@astryxdesign/core/List';
import {StackItem} from '@astryxdesign/core/Layout';
import {TextInput} from '@astryxdesign/core/TextInput';
import {VStack} from '@astryxdesign/core/VStack';
import {ArrowUpIcon, FolderIcon} from '@heroicons/react/24/outline';
import {api} from '../api';
import {openRoot} from '../store';

export function FolderPicker({start, onClose}: {start: string; onClose: () => void}) {
  const [typed, setTyped] = useState(start);
  const [here, setHere] = useState<{path: string; parent: string; dirs: string[]} | null>(null);
  const [error, setError] = useState('');
  const go = (path: string) =>
    api.browse(path).then(
      r => {
        setHere(r);
        setTyped(r.path);
        setError('');
      },
      e => setError(e.message),
    );
  useEffect(() => {
    void go(start);
  }, []);
  const choose = () => {
    if (!here) return;
    openRoot(here.path);
    onClose();
  };
  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} width={560}>
      <Layout
        header={<DialogHeader title="Choose a folder" hasDivider onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={2}>
              <HStack gap={1} vAlign="end">
                <IconButton
                  label="Parent folder"
                  variant="ghost"
                  icon={<Icon icon={ArrowUpIcon} size="sm" />}
                  isDisabled={!here}
                  onClick={() => here && go(here.parent)}
                />
                <StackItem size="fill">
                  <TextInput
                    label="Path"
                    isLabelHidden
                    value={typed}
                    onChange={setTyped}
                    onEnter={() => go(typed)}
                    status={error ? {type: 'error', message: error} : undefined}
                  />
                </StackItem>
              </HStack>
              <div className="folder-list">
                <List density="compact">
                  {(here?.dirs ?? []).map(d => (
                    <ListItem
                      key={d}
                      label={d}
                      startContent={<Icon icon={FolderIcon} size="sm" color="secondary" />}
                      onClick={() => go(`${here!.path === '/' ? '' : here!.path}/${d}`)}
                    />
                  ))}
                </List>
              </div>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <HStack gap={2} hAlign="end">
              <Button variant="ghost" label="Cancel" onClick={onClose} />
              <Button variant="primary" label="Open this folder" isDisabled={!here} onClick={choose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

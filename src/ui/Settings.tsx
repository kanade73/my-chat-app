import type {ReactNode} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Divider} from '@astryxdesign/core/Divider';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {Layout, LayoutContent} from '@astryxdesign/core/Layout';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Slider} from '@astryxdesign/core/Slider';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {ComputerDesktopIcon, MoonIcon, SunIcon, SwatchIcon} from '@heroicons/react/24/outline';
import {CODE_FONTS, CODE_SIZE, DEFAULT_READING, LEADINGS, TEXT_SIZE, type CodeFont, type Leading} from '../reading';
import {DEFAULT_COMPACT_AT, set, setReading, useStore} from '../store';
import {SKINS, skinOf} from '../themes';
import {Rich} from './rich';

const MODES = {
  system: {label: 'System', icon: ComputerDesktopIcon},
  light: {label: 'Light', icon: SunIcon},
  dark: {label: 'Dark', icon: MoonIcon},
};

const SAMPLE = [
  '損失 $L = -\\frac{1}{N}\\sum_n \\log y_{n,t_n}$ の勾配は `backward` で計算します。The gradient is averaged over the batch.',
  '```python\ndx = (self.y - self.t) / batch_size  # 平均\nreturn dx\n```',
].join('\n\n');

function Row({label, children}: {label: string; children: ReactNode}) {
  return (
    <HStack gap={4} vAlign="center" hAlign="between">
      <Text>{label}</Text>
      {children}
    </HStack>
  );
}

/** 選んだ瞬間に反映され、保存される。 */
export function Settings({onClose}: {onClose: () => void}) {
  const skin = useStore(s => skinOf(s.skin));
  const mode = useStore(s => s.mode);
  const compactAt = useStore(s => s.compactAt ?? DEFAULT_COMPACT_AT);
  const saved = useStore(s => s.reading);
  const reading = {...DEFAULT_READING, ...saved};
  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} width={520}>
      <Layout
        header={<DialogHeader title="Settings" hasDivider onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Row label="Theme">
                <SegmentedControl label="Theme" value={skin} onChange={v => set({skin: v})}>
                  {Object.entries(SKINS).map(([name, s]) => (
                    <SegmentedControlItem
                      key={name}
                      value={name}
                      label={s.label}
                      icon={s.icon ? <img src={s.icon} alt="" className="skin-icon" /> : <Icon icon={SwatchIcon} size="sm" />}
                    />
                  ))}
                </SegmentedControl>
              </Row>
              <Row label="Appearance">
                <SegmentedControl label="Appearance" value={mode} onChange={v => set({mode: v as keyof typeof MODES})}>
                  {Object.entries(MODES).map(([value, m]) => (
                    <SegmentedControlItem key={value} value={value} label={m.label} icon={<Icon icon={m.icon} size="sm" />} />
                  ))}
                </SegmentedControl>
              </Row>
              <Row label="Auto-compact at">
                <SegmentedControl label="Auto-compact at" value={String(compactAt)} onChange={v => set({compactAt: Number(v)})}>
                  <SegmentedControlItem value="0" label="Off" />
                  <SegmentedControlItem value="0.4" label="40%" />
                  <SegmentedControlItem value="0.55" label="55%" />
                  <SegmentedControlItem value="0.7" label="70%" />
                </SegmentedControl>
              </Row>
              <Divider />
              <Row label="Text size">
                <Slider
                  label="Text size"
                  isLabelHidden
                  width={240}
                  {...TEXT_SIZE}
                  value={reading.textSize}
                  valueDisplay="text"
                  formatValue={v => `${v} px`}
                  onChange={(v: number) => setReading({textSize: v})}
                />
              </Row>
              <Row label="Line spacing">
                <SegmentedControl label="Line spacing" value={reading.leading} onChange={v => setReading({leading: v as Leading})}>
                  {Object.entries(LEADINGS).map(([value, l]) => (
                    <SegmentedControlItem key={value} value={value} label={l.label} />
                  ))}
                </SegmentedControl>
              </Row>
              <Row label="Code size">
                <Slider
                  label="Code size"
                  isLabelHidden
                  width={240}
                  {...CODE_SIZE}
                  value={reading.codeSize}
                  valueDisplay="text"
                  formatValue={v => `${v} px`}
                  onChange={(v: number) => setReading({codeSize: v})}
                />
              </Row>
              <Row label="Code font">
                <SegmentedControl label="Code font" value={reading.codeFont} onChange={v => setReading({codeFont: v as CodeFont})}>
                  {Object.entries(CODE_FONTS).map(([value, f]) => (
                    <SegmentedControlItem key={value} value={value} label={f.label} />
                  ))}
                </SegmentedControl>
              </Row>
              <div className="reading reading-preview">
                <Rich text={SAMPLE} isStreaming={false} />
              </div>
              <HStack hAlign="end">
                <Button size="sm" variant="ghost" label="Reset text settings" isDisabled={!saved} onClick={() => set({reading: undefined})} />
              </HStack>
            </VStack>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}

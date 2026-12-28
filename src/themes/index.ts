import {themes} from '../astryx-themes';
import {yuki} from './yuki';

/**
 * Settings で選べる配色。足すとき・外すときは、ここの 1 行と `<名前>.ts`・`<名前>.svg`・`desktop/icons/<名前>.icns` を揃える。
 * 保存済みの選択が無くなった場合は DEFAULT_SKIN になる。
 */
export const SKINS = {
  yuki: {label: 'Yuki', ...yuki},
  neutral: {label: 'Neutral', icon: null, main: themes.neutral, side: themes.neutral},
};
export type SkinName = keyof typeof SKINS;
export const DEFAULT_SKIN: SkinName = 'yuki';
export const skinOf = (name: string | undefined) => (name && name in SKINS ? (name as SkinName) : DEFAULT_SKIN);

/** Settings で変えられる、文章とコードの読みやすさ。 */
export type Reading = {textSize: number; leading: Leading; codeSize: number; codeFont: CodeFont};
export type Leading = 'default' | 'relaxed' | 'loose';
export type CodeFont = keyof typeof CODE_FONTS;

export const LEADINGS: Record<Leading, {label: string; value: number}> = {
  default: {label: 'Default', value: 1.43},
  relaxed: {label: 'Relaxed', value: 1.65},
  loose: {label: 'Loose', value: 1.85},
};

const FALLBACK = 'ui-monospace, Menlo, monospace';
export const CODE_FONTS = {
  sf: {label: 'SF Mono', family: `ui-monospace, "SF Mono", ${FALLBACK}`},
  menlo: {label: 'Menlo', family: `Menlo, ${FALLBACK}`},
  jetbrains: {label: 'JetBrains Mono', family: `"JetBrains Mono", "JetBrainsMonoNL Nerd Font", "JetBrainsMonoNL NF", ${FALLBACK}`},
};

export const TEXT_SIZE = {min: 12, max: 20};
export const CODE_SIZE = {min: 10, max: 18};
export const DEFAULT_READING: Reading = {textSize: 14, leading: 'default', codeSize: 13, codeFont: 'sf'};

/** 実際の割り当ては app.css の `.reading` にある。 */
export function applyReading(r: Reading) {
  const {style} = document.documentElement;
  style.setProperty('--reading-size', `${r.textSize}px`);
  style.setProperty('--reading-leading', String((LEADINGS[r.leading] ?? LEADINGS.default).value));
  style.setProperty('--reading-code-size', `${r.codeSize}px`);
  style.setProperty('--reading-code-font', (CODE_FONTS[r.codeFont] ?? CODE_FONTS.sf).family);
}

import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral';

type Pair = [light: string, dark: string];
type Palette = Record<
  | 'bg' | 'sidebar' | 'surface' | 'border' | 'text' | 'textMuted' | 'selected' | 'accent' | 'onAccent' | 'inlineCodeBg' | 'codeBg'
  | 'sideBg' | 'sideAccent' | 'onSideAccent' | 'ok' | 'danger'
  | 'syntaxKeyword' | 'syntaxString' | 'syntaxFunction' | 'syntaxNumber' | 'syntaxComment',
  Pair
>;

const mix = (a: Pair, percent: number, b: Pair) =>
  a.map((c, i) => `color-mix(in srgb, ${c} ${percent}%, ${b[i]})`) as Pair;

/** 配色を Astryx のトークンに割り当てる。サイドチャットの中だけ、背景とアクセントが side の色になる。 */
export function skin(name: string, icon: string, p: Palette) {
  const paint = (id: string, bg: Pair, accent: Pair, onAccent: Pair) =>
    defineTheme({
      name: id,
      extends: neutralTheme,
      tokens: {
        '--color-background-body': p.sidebar,
        '--color-background-surface': bg,
        '--color-background-card': p.surface,
        '--color-background-popover': p.surface,
        '--color-background-muted': p.selected,
        '--color-neutral': p.selected,
        '--color-border': p.border,
        '--color-border-emphasized': mix(p.border, 75, p.textMuted),
        '--color-border-control': mix(p.border, 50, p.textMuted),
        '--color-track': p.border,
        '--color-skeleton': p.border,
        '--color-text-primary': p.text,
        '--color-text-secondary': p.textMuted,
        '--color-icon-primary': p.text,
        '--color-icon-secondary': p.textMuted,
        '--color-accent': accent,
        '--color-accent-muted': p.selected,
        '--color-on-accent': onAccent,
        '--color-text-accent': accent,
        '--color-icon-accent': accent,
        '--color-success': p.ok,
        '--color-text-success': p.ok,
        '--color-error': p.danger,
        '--color-text-error': p.danger,
        '--color-syntax-background': p.codeBg,
        '--color-syntax-keyword': p.syntaxKeyword,
        '--color-syntax-type': p.syntaxKeyword,
        '--color-syntax-string': p.syntaxString,
        '--color-syntax-function': p.syntaxFunction,
        '--color-syntax-property': p.syntaxFunction,
        '--color-syntax-attribute': p.syntaxFunction,
        '--color-syntax-number': p.syntaxNumber,
        '--color-syntax-constant': p.syntaxNumber,
        '--color-syntax-tag': p.syntaxKeyword,
        '--color-syntax-comment': p.syntaxComment,
        '--color-syntax-variable': p.text,
        '--color-syntax-operator': p.textMuted,
        '--color-syntax-punctuation': p.textMuted,
      },
      components: {
        code: {base: {backgroundColor: `light-dark(${p.inlineCodeBg.join(', ')})`}},
        'toggle-button': {'isPressed:true': {backgroundColor: 'var(--color-accent-muted)'}},
      },
    });
  return {
    icon,
    main: paint(name, p.bg, p.accent, p.onAccent),
    side: paint(`${name}-side`, p.sideBg, p.sideAccent, p.onSideAccent),
  };
}

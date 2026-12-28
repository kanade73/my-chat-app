import {Fragment, createContext, useContext, useMemo} from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {Code} from '@astryxdesign/core/Code';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Link} from '@astryxdesign/core/Link';
import {Markdown} from '@astryxdesign/core/Markdown';
import {ChatBubbleLeftRightIcon} from '@heroicons/react/24/outline';

interface RichActions {
  /** `file.py:10-20` のような引用が開けるときだけパスを返す */
  resolve: (file: string) => string | null;
  open: (path: string, start: number, end: number) => void;
  askMath?: (tex: string) => void;
}

export const RichContext = createContext<RichActions>({resolve: () => null, open: () => {}});

function MathView({value, display}: {value: string; display: 'inline' | 'block'}) {
  const {askMath} = useContext(RichContext);
  const html = useMemo(
    () => katex.renderToString(value, {displayMode: display === 'block', throwOnError: false, strict: false}),
    [value, display],
  );
  if (display === 'inline') return <span dangerouslySetInnerHTML={{__html: html}} />;
  return (
    <span className="math-block">
      <span className="math-scroll" dangerouslySetInnerHTML={{__html: html}} />
      {askMath && (
        <span className="math-action">
          <IconButton
            size="sm"
            variant="ghost"
            label="Ask about this formula in side chat"
            tooltip="Ask about this formula in side chat"
            icon={<Icon icon={ChatBubbleLeftRightIcon} size="sm" />}
            onClick={() => askMath(value)}
          />
        </span>
      )}
    </span>
  );
}

const RANGE = String.raw`L?\d+(?:\s*[-–]\s*L?\d+)?`;
const CITE = new RegExp(`^(.+?):(${RANGE}(?:\\s*,\\s*${RANGE})*)$`);

/** `file.py:18,39-43` のように行が複数あるときは、それぞれを別のリンクにする。 */
function InlineCode({children}: {children: string}) {
  const {resolve, open} = useContext(RichContext);
  const match = CITE.exec(children);
  const path = match && resolve(match[1]);
  if (!match || !path) return <Code>{children}</Code>;
  return match[2].split(/\s*,\s*/).map((range, i) => {
    const [start, end = start] = range.split(/[-–]/).map(x => Number(x.replace(/\D/g, '')));
    return (
      <Fragment key={i}>
        {i > 0 && ', '}
        <Link
          href="#"
          className="cite"
          onClick={e => {
            e.preventDefault();
            open(path, start, end);
          }}>
          <Code>{i ? range : `${match[1]}:${range}`}</Code>
        </Link>
      </Fragment>
    );
  });
}

/** 外部の画像は読み込まない。読んだコードを URL に載せて送り出す手口に使えるため、代わりに URL を文字で見せる。 */
function BlockedImage({src, alt}: {src: string; alt: string}) {
  return <Code>{`[image not loaded: ${[alt, src].filter(Boolean).join(' ')}]`}</Code>;
}

const components = {math: MathView, inlineCode: InlineCode, image: BlockedImage};

/**
 * glimmer は $ と $$ を使うが、念のため \( \) と \[ \] も読めるようにする。
 * コードブロックとインラインコードの中は触らない。
 */
export function normalizeMath(text: string) {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => ['', '$$', tex.trim(), '$$', ''].join('\n'))
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => `$${tex.trim()}$`),
    )
    .join('');
}

export function Rich({text, isStreaming, compact}: {text: string; isStreaming: boolean; compact?: boolean}) {
  const source = useMemo(() => normalizeMath(text), [text]);
  return (
    <Markdown
      isStreaming={isStreaming}
      density={compact ? 'compact' : 'default'}
      headingLevelStart={3}
      contentWidth="100%"
      components={components}>
      {source}
    </Markdown>
  );
}

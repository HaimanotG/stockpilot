import type { ReactNode } from 'react';

/**
 * Telegram renders a small HTML subset in messages (`parse_mode: 'HTML'`).
 * The thread stores exactly what was sent to Telegram, so the console has to
 * render that same subset instead of showing the tags as text.
 *
 * This parses the markup into React nodes rather than using
 * `dangerouslySetInnerHTML`, so no tag outside the Telegram subset can reach
 * the DOM.
 */

type Tag = 'b' | 'i' | 'u' | 's' | 'code' | 'pre' | 'a';

const TAGS: Record<string, Tag | 'br'> = {
  b: 'b',
  strong: 'b',
  i: 'i',
  em: 'i',
  u: 'u',
  ins: 'u',
  s: 's',
  strike: 's',
  del: 's',
  code: 'code',
  pre: 'pre',
  a: 'a',
  br: 'br',
};

interface TextNode {
  type: 'text';
  text: string;
}

interface ElementNode {
  type: 'element';
  tag: Tag;
  href?: string;
  children: TreeNode[];
}

type TreeNode = TextNode | ElementNode;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

function fromCodePoint(value: number): string {
  if (!Number.isFinite(value) || value < 0 || value > 0x10ffff) return '';
  return String.fromCodePoint(value);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits: string) => fromCodePoint(Number(digits)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match);
}

/** Only link schemes that cannot execute script belong in an `href`. */
function safeHref(attrs: string): string | undefined {
  const match = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
  const href = decodeEntities(match?.[1] ?? match?.[2] ?? '').trim();
  if (/^(https?:|mailto:|tg:)/i.test(href)) return href;
  return undefined;
}

function parse(source: string): TreeNode[] {
  const root: TreeNode[] = [];
  const stack: Array<{ tag: Tag; href?: string; children: TreeNode[] }> = [];
  const target = () => (stack.length > 0 ? stack[stack.length - 1].children : root);
  const pattern = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s[^<>]*?)?)>/g;
  let last = 0;
  let match: RegExpExecArray | null;

  function closeTo(index: number) {
    while (stack.length > index) {
      const open = stack.pop()!;
      target().push({
        type: 'element',
        tag: open.tag,
        href: open.href,
        children: open.children,
      });
    }
  }

  while ((match = pattern.exec(source)) !== null) {
    if (match.index > last) {
      target().push({ type: 'text', text: decodeEntities(source.slice(last, match.index)) });
    }
    last = pattern.lastIndex;

    const closing = match[1] === '/';
    const tag = TAGS[match[2].toLowerCase()];
    if (!tag) {
      // Not Telegram markup: show it literally, never drop the text.
      target().push({ type: 'text', text: decodeEntities(match[0]) });
      continue;
    }

    if (tag === 'br') {
      if (!closing) target().push({ type: 'text', text: '\n' });
      continue;
    }

    if (!closing) {
      stack.push({ tag, href: tag === 'a' ? safeHref(match[3]) : undefined, children: [] });
      continue;
    }

    // Close the nearest matching open tag; anything left above it is
    // malformed nesting and gets closed as well.
    const index = stack.map((open) => open.tag).lastIndexOf(tag);
    if (index === -1) {
      target().push({ type: 'text', text: decodeEntities(match[0]) });
      continue;
    }
    closeTo(index);
  }

  if (last < source.length) {
    target().push({ type: 'text', text: decodeEntities(source.slice(last)) });
  }
  closeTo(0);

  return root;
}

function render(nodes: TreeNode[], prefix = ''): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}${index}`;
    if (node.type === 'text') return node.text;

    const children = render(node.children, `${key}-`);
    switch (node.tag) {
      case 'b':
        return (
          <strong key={key} className="font-semibold text-paper">
            {children}
          </strong>
        );
      case 'i':
        return (
          <em key={key} className="italic">
            {children}
          </em>
        );
      case 'u':
        return <u key={key}>{children}</u>;
      case 's':
        return <s key={key}>{children}</s>;
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[0.92em] text-paper"
          >
            {children}
          </code>
        );
      case 'pre':
        return (
          <pre
            key={key}
            className="my-1 overflow-x-auto rounded-lg border border-line-soft bg-white/[0.03] p-2 font-mono text-[0.92em] text-paper"
          >
            {children}
          </pre>
        );
      case 'a':
        if (!node.href) return <span key={key}>{children}</span>;
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noreferrer noopener"
            className="text-signal underline decoration-signal/40 underline-offset-2 hover:decoration-signal"
          >
            {children}
          </a>
        );
      default:
        return <span key={key}>{children}</span>;
    }
  });
}

export function TelegramText({ text }: { text: string }) {
  return <>{render(parse(text))}</>;
}

import type { ReactNode } from 'react';

function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${index}`} className="font-medium text-paper">
          {token.slice(2, -2)}
        </strong>,
      );
    } else {
      nodes.push(
        <code key={`${keyPrefix}-c-${index}`} className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[0.92em] text-paper">
          {token.slice(1, -1)}
        </code>,
      );
    }
    last = match.index + token.length;
    index += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function Markdown({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let key = 0;

  function flushList() {
    if (list.length === 0) return;
    blocks.push(
      <ul key={`list-${key++}`} className="my-2 space-y-1.5 pl-1">
        {list.map((item, index) => (
          <li key={index} className="flex gap-2 text-[12px] leading-relaxed text-muted">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-signal/70" />
            <span>{inline(item, `li-${key}-${index}`)}</span>
          </li>
        ))}
      </ul>,
    );
    list = [];
  }

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith('- ')) {
      list.push(line.slice(2));
      continue;
    }
    flushList();

    if (!line.trim()) continue;
    if (line.startsWith('## ')) {
      blocks.push(
        <h4 key={`h-${key++}`} className="mt-5 mb-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-faint">
          {line.slice(3)}
        </h4>,
      );
    } else if (line.startsWith('# ')) {
      blocks.push(
        <h3 key={`h-${key++}`} className="mt-1 mb-2 text-[15px] font-medium text-paper">
          {line.slice(2)}
        </h3>,
      );
    } else {
      blocks.push(
        <p key={`p-${key++}`} className="my-1.5 text-[12px] leading-relaxed text-muted">
          {inline(line, `p-${key}`)}
        </p>,
      );
    }
  }
  flushList();

  return <div>{blocks}</div>;
}

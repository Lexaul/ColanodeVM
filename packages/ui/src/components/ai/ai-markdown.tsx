import { Fragment, ReactNode } from 'react';

interface AiMarkdownProps {
  content: string;
}

type BlockNode =
  | { kind: 'code'; language: string; code: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'blockquote'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'paragraph'; lines: string[] };

const INLINE_PATTERN = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;

const renderInline = (text: string, keyPrefix: string): ReactNode[] => {
  const parts = text.split(INLINE_PATTERN);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={key} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
};

const parseBlocks = (content: string): BlockNode[] => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      i++;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) {
        i++;
      }
      blocks.push({ kind: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1]!.length,
        text: headingMatch[2]!.trim(),
      });
      i++;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ kind: 'blockquote', lines: quoteLines });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const next = lines[i]!.trim();
      if (
        next.length === 0 ||
        next.startsWith('```') ||
        /^(#{1,4})\s+/.test(next) ||
        next.startsWith('>') ||
        /^[-*]\s+/.test(next) ||
        /^\d+\.\s+/.test(next)
      ) {
        break;
      }
      paragraphLines.push(lines[i]!);
      i++;
    }
    blocks.push({ kind: 'paragraph', lines: paragraphLines });
  }

  return blocks;
};

/**
 * Pure React Markdown renderer with no HTML injection.
 * Safely escapes raw HTML and script tags by rendering them as plain text nodes.
 */
export const AiMarkdown = ({ content }: AiMarkdownProps) => {
  const blocks = parseBlocks(content);

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-foreground break-words">
      {blocks.map((block, blockIdx) => {
        const key = `b-${blockIdx}`;
        switch (block.kind) {
          case 'code':
            return (
              <pre
                key={key}
                className="overflow-x-auto rounded-md border border-border bg-muted p-3 font-mono text-xs leading-relaxed"
              >
                <code data-language={block.language || undefined}>
                  {block.code}
                </code>
              </pre>
            );
          case 'heading': {
            const cls =
              block.level === 1
                ? 'text-base font-semibold tracking-tight'
                : block.level === 2
                  ? 'text-[15px] font-semibold tracking-tight'
                  : 'text-sm font-semibold';
            if (block.level === 1) {
              return (
                <h3 key={key} className={cls}>
                  {renderInline(block.text, key)}
                </h3>
              );
            }
            if (block.level === 2) {
              return (
                <h4 key={key} className={cls}>
                  {renderInline(block.text, key)}
                </h4>
              );
            }
            return (
              <h5 key={key} className={cls}>
                {renderInline(block.text, key)}
              </h5>
            );
          }
          case 'blockquote':
            return (
              <blockquote
                key={key}
                className="border-l-2 border-border pl-3 text-muted-foreground italic space-y-1"
              >
                {block.lines.map((line, idx) => (
                  <p key={`${key}-q-${idx}`}>
                    {renderInline(line, `${key}-q-${idx}`)}
                  </p>
                ))}
              </blockquote>
            );
          case 'ul':
            return (
              <ul key={key} className="list-disc pl-5 space-y-1">
                {block.items.map((item, idx) => (
                  <li key={`${key}-li-${idx}`}>
                    {renderInline(item, `${key}-li-${idx}`)}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={key} className="list-decimal pl-5 space-y-1">
                {block.items.map((item, idx) => (
                  <li key={`${key}-oi-${idx}`}>
                    {renderInline(item, `${key}-oi-${idx}`)}
                  </li>
                ))}
              </ol>
            );
          case 'paragraph':
            return (
              <p key={key} className="whitespace-pre-wrap">
                {block.lines.map((line, idx) => (
                  <Fragment key={`${key}-p-${idx}`}>
                    {idx > 0 && <br />}
                    {renderInline(line, `${key}-p-${idx}`)}
                  </Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
};

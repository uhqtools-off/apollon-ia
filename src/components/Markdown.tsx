import { isValidElement, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChatCodeBlock } from './CodeViewer';

function textFromChildren(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(textFromChildren).join('');
  return '';
}

function extractLanguage(className?: string): string {
  const match = /language-([^\s]+)/.exec(className ?? '');
  return match?.[1] ?? 'text';
}

export function Markdown({ content }: { content: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Un bloc délimité par ``` est toujours enveloppé dans <pre>, même s'il
          // tient sur une seule ligne sans langage : on le rend donc ici.
          pre: ({ children }) => {
            const child = Array.isArray(children) ? children[0] : children;
            if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
              const text = textFromChildren(child.props.children).replace(/\n$/, '');
              return (
                <ChatCodeBlock code={text} language={extractLanguage(child.props.className)} />
              );
            }
            return <pre>{children}</pre>;
          },
          code: ({ className, children }) => {
            const isBlock = /language-/.test(className ?? '');
            return <code className={isBlock ? className : 'md__inline'}>{children}</code>;
          },
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="md__table-wrap">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

import { Highlight, type PrismTheme } from 'prism-react-renderer';
import { CopyButton } from './ui';

const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  javascript: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  ts: 'typescript',
  typescript: 'typescript',
  tsx: 'tsx',
  py: 'python',
  python: 'python',
  python3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  bash: 'bash',
  console: 'bash',
  terminal: 'bash',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  markup: 'markup',
  yml: 'yaml',
  yaml: 'yaml',
  md: 'markdown',
  markdown: 'markdown',
  json: 'json',
  jsonc: 'json',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  go: 'go',
  golang: 'go',
  rs: 'rust',
  rust: 'rust',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  cs: 'csharp',
  csharp: 'csharp',
  php: 'php',
  rb: 'ruby',
  ruby: 'ruby',
  swift: 'swift',
  kt: 'kotlin',
  kotlin: 'kotlin',
  diff: 'diff',
  patch: 'diff',
  graphql: 'graphql',
  gql: 'graphql',
  dockerfile: 'bash',
  docker: 'bash',
  makefile: 'makefile',
  text: 'text',
  txt: 'text',
  plaintext: 'text',
  plain: 'text',
};

const PRISM_SUPPORTED = new Set([
  'markup',
  'bash',
  'clike',
  'c',
  'cpp',
  'css',
  'javascript',
  'jsx',
  'diff',
  'go',
  'graphql',
  'json',
  'markdown',
  'makefile',
  'python',
  'scss',
  'sql',
  'tsx',
  'typescript',
  'yaml',
]);

const apollonTheme: PrismTheme = {
  plain: { color: '#EDE7DC', backgroundColor: 'transparent' },
  styles: [
    {
      types: ['comment', 'prolog', 'doctype', 'cdata'],
      style: { color: '#675F57', fontStyle: 'italic' },
    },
    { types: ['punctuation'], style: { color: '#8C857B' } },
    {
      types: ['property', 'tag', 'constant', 'symbol', 'deleted'],
      style: { color: '#FF8E63' },
    },
    { types: ['boolean', 'number'], style: { color: '#FFD27D' } },
    {
      types: ['selector', 'attr-name', 'string', 'char', 'builtin', 'inserted'],
      style: { color: '#C2DB9F' },
    },
    { types: ['operator', 'entity', 'url', 'variable'], style: { color: '#D9D1C4' } },
    { types: ['atrule', 'attr-value', 'keyword'], style: { color: '#FFB25C' } },
    { types: ['function', 'class-name'], style: { color: '#8EC7FF' } },
    { types: ['regex', 'important'], style: { color: '#FF7E6B' } },
  ],
};

function normalizeLanguage(raw: string): string {
  const key = raw.trim().toLowerCase().split(/[:\s]/)[0] ?? '';
  return LANGUAGE_ALIASES[key] ?? (key || 'text');
}

function resolvePrismLanguage(language: string): string | null {
  const normalized = normalizeLanguage(language);
  return PRISM_SUPPORTED.has(normalized) ? normalized : null;
}

export function ChatCodeBlock({ code, language }: { code: string; language: string }) {
  const normalized = normalizeLanguage(language);
  const prismLanguage = resolvePrismLanguage(normalized);
  const cleaned = code.replace(/\n$/, '');

  return (
    <div className="chat-code">
      <div className="chat-code__head">
        <span className="chat-code__lang">{normalized === 'text' ? 'code' : normalized}</span>
        <CopyButton text={cleaned} label="Copier" copiedLabel="Copié" compact />
      </div>
      <div className="chat-code__body">
        {prismLanguage ? (
          <Highlight theme={apollonTheme} code={cleaned} language={prismLanguage}>
            {({ className, style, tokens, getLineProps, getTokenProps }) => (
              <pre
                className={`chat-code__pre ${className}`}
                style={{ ...style, backgroundColor: 'transparent' }}
              >
                {tokens.map((line, index) => (
                  <div {...getLineProps({ line })} key={index}>
                    {line.map((token, tokenIndex) => (
                      <span {...getTokenProps({ token })} key={tokenIndex} />
                    ))}
                    {line.length === 0 ? '\u00a0' : null}
                  </div>
                ))}
              </pre>
            )}
          </Highlight>
        ) : (
          <pre className="chat-code__pre chat-code__pre--plain">{cleaned}</pre>
        )}
      </div>
    </div>
  );
}

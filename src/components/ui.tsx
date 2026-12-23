import { useEffect, useRef, useState } from 'react';
import { copyText } from '../lib/clipboard';

type IconProps = {
  size?: number;
  className?: string;
};

function svgProps(size: number) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
}

export function ArrowUpRightIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  );
}

export function ArrowUpIcon({ size = 18, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}

export function CopyIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2.2" />
      <path d="M5 15V6.2A2.2 2.2 0 0 1 7.2 4H15" />
    </svg>
  );
}

export function CheckIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="m5 12.6 4.2 4.2L19 7" />
    </svg>
  );
}

export function RefreshIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="M20 11a8 8 0 0 0-14.6-3.2M4 4.5v3.8h3.8M4 13a8 8 0 0 0 14.6 3.2M20 19.5v-3.8h-3.8" />
    </svg>
  );
}

export function StopIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <rect x="7" y="7" width="10" height="10" rx="2.2" fill="currentColor" />
    </svg>
  );
}

export function PlusIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function CloseIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function ImageIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
      <circle cx="9" cy="9.6" r="1.5" />
      <path d="m5 17 4.6-4.4 3.2 3 2.4-2.2L20 17.5" />
    </svg>
  );
}

export function SlidersIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="17" cy="17" r="2" />
    </svg>
  );
}

export function DownloadIcon({ size = 15, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 14, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function KeyIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...svgProps(size)} className={className}>
      <circle cx="8" cy="15" r="4" />
      <path d="m11 12 8.5-8.5M16 7l2.6 2.6M18.8 4.2l2.2 2.2" />
    </svg>
  );
}

export function CopyButton({
  text,
  label = 'Copier',
  copiedLabel = 'Copié',
  className = '',
  compact = false,
  iconOnly = false,
  disabled = false,
  ariaLabel,
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  compact?: boolean;
  iconOnly?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const handleCopy = async () => {
    if (disabled) return;
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button
      type="button"
      className={`copy-btn ${compact ? 'copy-btn--compact' : ''} ${copied ? 'is-copied' : ''} ${className}`.trim()}
      onClick={handleCopy}
      disabled={disabled}
      aria-label={ariaLabel ?? (copied ? copiedLabel : label)}
      title={copied ? copiedLabel : label}
    >
      {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      {!iconOnly && <span>{copied ? copiedLabel : label}</span>}
    </button>
  );
}

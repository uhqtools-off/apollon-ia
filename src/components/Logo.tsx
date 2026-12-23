import { useId } from 'react';

export function LogoMark({ size = 30 }: { size?: number }) {
  const rawId = useId();
  const id = `sun-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="logo-mark"
    >
      <defs>
        <linearGradient id={id} x1="6" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFE8BD" />
          <stop offset="0.55" stopColor="#FFB454" />
          <stop offset="1" stopColor="#FF7B45" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="10.4" stroke={`url(#${id})`} strokeOpacity="0.28" strokeWidth="1" />
      <circle cx="16" cy="16" r="6.3" fill={`url(#${id})`} />
      <g stroke={`url(#${id})`} strokeWidth="1.7" strokeLinecap="round">
        <path d="M16 2.8v2.6M16 26.6v2.6M2.8 16h2.6M26.6 16h2.6M6.7 6.7l1.9 1.9M23.4 23.4l1.9 1.9M25.3 6.7l-1.9 1.9M8.6 23.4l-1.9 1.9" />
      </g>
    </svg>
  );
}

import React, { useState } from 'react';

interface SchoolLogoProps {
  src?: string;
  alt?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP = {
  sm: 'w-8 h-8',
  md: 'w-11 h-11',
  lg: 'w-16 h-16',
  xl: 'w-20 h-20',
};

export function SchoolLogo({
  src,
  alt = 'Logo SMAS Kristen Amahai',
  size = 'md',
  className = '',
}: SchoolLogoProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${SIZE_MAP[size]} rounded-lg bg-[#0B1F3A] border border-[#C69214] flex items-center justify-center shrink-0 ${className}`}
        aria-label={alt}
      >
        <svg viewBox="0 0 40 40" className="w-3/4 h-3/4" fill="none">
          <path
            d="M20 4L33 9V19C33 27.5 27.2 33.8 20 36C12.8 33.8 7 27.5 7 19V9L20 4Z"
            stroke="#C69214"
            strokeWidth="2"
            fill="#132C4E"
          />
          <path d="M20 11V25M15 16H25" stroke="#D9A932" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${SIZE_MAP[size]} object-contain rounded-lg bg-white p-0.5 border border-slate-200 shrink-0 ${className}`}
    />
  );
}

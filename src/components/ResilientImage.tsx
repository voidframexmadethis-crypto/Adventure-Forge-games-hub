import {useState} from 'react';
import {Gamepad2} from 'lucide-react';
import {resolveMediaUrl} from '../lib/localStudioStore.ts';

interface ResilientImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  priority?: boolean;
}

export function ResilientImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  priority = false,
}: ResilientImageProps) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = resolveMediaUrl(src);

  if (!resolvedSrc || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0F141B] via-[#131922] to-[#0A0D12] text-zinc-400 p-6 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <div className="w-11 h-11 rounded-2xl border border-amber-400/25 bg-amber-400/10 flex items-center justify-center mb-3">
          <Gamepad2 className="w-5 h-5 text-amber-300" />
        </div>
        {fallbackTitle ? (
          <span className="font-display text-sm font-semibold text-zinc-200 tracking-tight">
            {fallbackTitle}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading={priority ? 'eager' : 'lazy'}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

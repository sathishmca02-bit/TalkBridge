import { Phone } from 'lucide-react';

interface AcousticOrbProps {
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  audioLevel?: number;
  onClick?: () => void;
  ariaLabel?: string;
}

export function AcousticOrb({
  size = 'lg',
  active = false,
  audioLevel = 0,
  onClick,
  ariaLabel,
}: AcousticOrbProps) {
  const dims =
    size === 'sm'
      ? 'w-16 h-16'
      : size === 'md'
        ? 'w-24 h-24 sm:w-28 sm:h-28'
        : 'w-32 h-32 sm:w-40 sm:h-40';

  const iconDims =
    size === 'sm' ? 'w-6 h-6' : size === 'md' ? 'w-8 h-8' : 'w-10 h-10 sm:w-12 sm:h-12';

  const clampedLevel = Math.max(0, Math.min(1, audioLevel));
  const scale = active ? 1 + clampedLevel * 0.14 : 1;

  const content = (
    <div
      className={`relative ${dims} flex items-center justify-center select-none`}
      style={{
        transform: `scale(${scale.toFixed(3)})`,
        transition: 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* Outer luminous sapphire halo */}
      <span
        aria-hidden="true"
        className={`absolute -inset-4 rounded-full blur-2xl pointer-events-none transition-opacity duration-300 ${
          active ? 'opacity-90' : 'opacity-65'
        }`}
        style={{
          background:
            'radial-gradient(circle, rgba(14, 165, 233, 0.55) 0%, rgba(0, 102, 255, 0.32) 48%, transparent 72%)',
        }}
      />

      {/* Concentric outer glass ring */}
      <span
        aria-hidden="true"
        className={`absolute -inset-1.5 rounded-full border border-sky-400/25 pointer-events-none ${
          active ? 'tb-orb-pulse' : ''
        }`}
      />

      {/* Swirling 3D sapphire acoustic sphere */}
      <span
        aria-hidden="true"
        className="relative w-full h-full rounded-full overflow-hidden border border-sky-300/40 shadow-[0_0_45px_rgba(0,119,255,0.55),inset_0_4px_18px_rgba(125,211,252,0.55),inset_0_-12px_28px_rgba(3,18,54,0.92)]"
        style={{
          background:
            'radial-gradient(circle at 32% 28%, #38bdf8 0%, #0284c7 28%, #0052cc 58%, #04163d 100%)',
        }}
      >
        {/* Rotating internal light wave */}
        <svg
          viewBox="0 0 200 200"
          className="absolute inset-0 w-full h-full opacity-75 tb-orb-spin"
        >
          <defs>
            <linearGradient id="orbWaveA" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.85" />
              <stop offset="50%" stopColor="#0ea5e9" stopOpacity="0.15" />
              <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.65" />
            </linearGradient>
          </defs>
          <ellipse
            cx="100"
            cy="100"
            rx="78"
            ry="52"
            transform="rotate(-24 100 100)"
            fill="none"
            stroke="url(#orbWaveA)"
            strokeWidth="6"
          />
          <ellipse
            cx="100"
            cy="100"
            rx="68"
            ry="42"
            transform="rotate(36 100 100)"
            fill="none"
            stroke="#bae6fd"
            strokeOpacity="0.45"
            strokeWidth="3.5"
          />
          <circle
            cx="68"
            cy="64"
            r="26"
            fill="#e0f2fe"
            fillOpacity="0.18"
          />
        </svg>

        {/* Center crisp white phone handset */}
        <span className="relative z-10 w-full h-full flex items-center justify-center">
          <Phone
            className={`${iconDims} text-white fill-white/95 drop-shadow-[0_2px_10px_rgba(255,255,255,0.45)]`}
          />
        </span>
      </span>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel || 'Start live call translator'}
        className="group relative inline-flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-4 focus-visible:ring-offset-[#040d21] cursor-pointer active:scale-95 transition-transform"
      >
        {content}
      </button>
    );
  }

  return content;
}

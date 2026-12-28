import React from 'react';

export type MascotMood = 'idle' | 'happy' | 'thinking' | 'celebrate' | 'focus';

interface PulsoAvatarProps {
  mood?: MascotMood;
  size?: number;
}

/**
 * Original MedAtlas mascot: Pulso (小脈)
 * A friendly medical-atlas owl-heart companion with an ECG crest & stethoscope ribbon.
 * 100% original inline SVG — zero external assets, honors prefers-reduced-motion.
 */
export const PulsoAvatar: React.FC<PulsoAvatarProps> = ({ mood = 'idle', size = 44 }) => {
  const accent =
    mood === 'celebrate'
      ? '#f59e0b'
      : mood === 'happy'
        ? '#10b981'
        : mood === 'thinking'
          ? '#0284c7'
          : '#116466';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={`ma2-mascot-svg mood-${mood}`}
      role="img"
      aria-label="MedAtlas 原創學習夥伴 小脈 Pulso"
    >
      {/* Subtle aura badge */}
      <circle cx="32" cy="34" r="26" fill={accent} opacity="0.14" />
      {/* Owl/Heart body */}
      <path
        d="M32 54 C18 46 11 36 11 25 C11 16 18 11 25 11 C28 11 31 13 32 16 C33 13 36 11 39 11 C46 11 53 16 53 25 C53 36 46 46 32 54 Z"
        fill="#116466"
        stroke="#0f172a"
        strokeWidth="2"
        strokeOpacity="0.18"
      />
      {/* Belly shield */}
      <ellipse cx="32" cy="39" rx="13" ry="10" fill="#ecfeff" opacity="0.92" />
      {/* ECG pulse line on belly */}
      <polyline
        points="21,40 26,40 28.5,33 31.5,45 34.5,36 37,40 43,40"
        fill="none"
        stroke={accent}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Eyes */}
      <circle cx="24.5" cy="24" r="5" fill="#ffffff" />
      <circle cx="39.5" cy="24" r="5" fill="#ffffff" />
      <circle cx="25" cy="24" r="2.5" fill="#0f172a" className="ma2-mascot-eye" />
      <circle cx="40" cy="24" r="2.5" fill="#0f172a" className="ma2-mascot-eye" />
      {/* Sparkles on celebrate */}
      {mood === 'celebrate' && (
        <>
          <circle cx="10" cy="14" r="3" fill="#f59e0b" />
          <circle cx="54" cy="12" r="2.6" fill="#10b981" />
          <circle cx="56" cy="28" r="2" fill="#38bdf8" />
        </>
      )}
      {/* Tiny stethoscope smile */}
      <path
        d={
          mood === 'thinking'
            ? 'M28 30 Q32 29 36 30'
            : mood === 'celebrate' || mood === 'happy'
              ? 'M27 29 Q32 34 37 29'
              : 'M28.5 30 Q32 32.5 35.5 30'
        }
        fill="none"
        stroke="#fef08a"
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* Stethoscope collar arc */}
      <path
        d="M19 32 Q32 38 45 32"
        fill="none"
        stroke="#5eead4"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  );
};

interface StudyBuddyBannerProps {
  message: string;
  mood?: MascotMood;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}

export const StudyBuddyBanner: React.FC<StudyBuddyBannerProps> = ({
  message,
  mood = 'idle',
  actionLabel,
  onAction,
  onDismiss,
}) => (
  <aside
    className="ma2-mascot-bar"
    id="medatlas-study-buddy"
    aria-label="MedAtlas 學習助手 小脈 Pulso"
  >
    <PulsoAvatar mood={mood} size={42} />
    <div className="ma2-mascot-text">
      <strong>小脈 Pulso</strong>｜{message}
    </div>
    {actionLabel && onAction && (
      <button type="button" className="btn btn-sm btn-primary" onClick={onAction}>
        {actionLabel}
      </button>
    )}
    <button
      type="button"
      className="btn btn-sm"
      onClick={onDismiss}
      aria-label="隱藏小脈提示"
    >
      隱藏
    </button>
  </aside>
);

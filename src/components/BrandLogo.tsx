import { useState } from 'react';

interface BrandLogoProps {
  logoPath?: string;
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Renders the official IT Solution & Service logo cleanly without distorting or clipping.
 */
export function BrandLogo({
  logoPath = '/assets/aistudio/WhatsApp_Image_2026-12-02_at_12.57.57_f07b4e84.jpeg',
  size = 'md',
}: BrandLogoProps) {
  const [failed, setFailed] = useState(false);

  const boxClass =
    size === 'sm'
      ? 'w-9 h-9 rounded-lg'
      : size === 'lg'
      ? 'w-14 h-14 rounded-xl'
      : 'w-11 h-11 rounded-lg';

  if (failed) {
    return (
      <div
        className={`${boxClass} bg-[#F5F2E8] border border-[#B8AD89]/40 flex items-center justify-center shrink-0 text-[#111827] font-display font-bold text-sm`}
      >
        ITSS
      </div>
    );
  }

  return (
    <div
      className={`${boxClass} bg-white border border-white/15 overflow-hidden shrink-0 flex items-center justify-center shadow-xs p-0.5`}
    >
      <img
        src={logoPath}
        alt="IT Solution & Service Official Logo"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}

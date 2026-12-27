import { FLOWER_CONFIGS, clamp } from '../game/wishRules';
import type { NearbyWishProjection } from './WishfieldCanvas';

interface WishBubbleProps {
  projection: NearbyWishProjection | null;
}

export function WishBubble({ projection }: WishBubbleProps) {
  if (!projection) return null;

  const { wish, screenX, screenY } = projection;
  const cfg = FLOWER_CONFIGS[wish.flowerType];
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

  // Clamp cleanly inside safe viewport edges so text is never cut off
  const halfWidth = Math.min(164, vw * 0.42);
  const clampedX = clamp(screenX, halfWidth + 14, vw - halfWidth - 14);
  const clampedY = clamp(screenY, 120, vh - 120);

  return (
    <div
      data-testid="wish-bubble"
      className="fixed z-20 pointer-events-none"
      style={{
        left: `${clampedX}px`,
        top: `${clampedY}px`,
        transform: 'translate(-50%, -100%)',
        width: 'min(300px, 84vw)',
      }}
    >
      <div className="parchment-bubble px-4 py-3 text-left relative">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span
            className="font-pixel text-[10px] tracking-wide"
            style={{ color: '#5c4178' }}
          >
            {cfg.name}
          </span>
          <span
            className="text-[11px] font-medium"
            style={{ color: '#7a5d3b' }}
          >
            {wish.authorName ? wish.authorName : 'Anonymous'}
          </span>
        </div>
        <p className="font-parchment text-sm leading-relaxed text-[#261e34] break-words">
          “{wish.wishText}”
        </p>
        {/* Little parchment tail pointing down toward the bloom */}
        <div
          aria-hidden="true"
          className="absolute left-1/2 -bottom-[9px] w-3.5 h-3.5 -translate-x-1/2 rotate-45"
          style={{
            backgroundColor: '#f6eed9',
            borderRight: '2px solid #9e7b47',
            borderBottom: '2px solid #9e7b47',
          }}
        />
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  FLOWER_CONFIGS,
  FLOWER_TYPES,
  type FlowerType,
  MAX_NAME_LENGTH,
  MAX_SUBMISSIONS_PER_VISITOR,
  MAX_WISH_LENGTH,
  validateWishInput,
} from '../game/wishRules';
import { FlowerPreviewCanvas } from './FlowerPreviewCard';
import { soundEngine } from '../game/soundEngine';

interface FlowerPickerModalProps {
  open: boolean;
  remainingQuota: number;
  submitting: boolean;
  externalError: string | null;
  onClose: () => void;
  onSubmit: (flowerType: FlowerType, wishText: string, authorName: string) => void;
}

export function FlowerPickerModal({
  open,
  remainingQuota,
  submitting,
  externalError,
  onClose,
  onSubmit,
}: FlowerPickerModalProps) {
  const [selectedFlower, setSelectedFlower] = useState<FlowerType>('moon_lily');
  const [wishText, setWishText] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLocalError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeError = localError || externalError;
  const quotaOut = remainingQuota <= 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (quotaOut) {
      setLocalError(
        `You have already planted ${MAX_SUBMISSIONS_PER_VISITOR} wishes in this meadow.`,
      );
      return;
    }
    const checked = validateWishInput(selectedFlower, wishText, authorName);
    if (!checked.ok || !checked.flowerType || !checked.wishText) {
      setLocalError(checked.error || 'Please review your wish and try again.');
      return;
    }
    setLocalError(null);
    onSubmit(checked.flowerType, checked.wishText, checked.authorName ?? '');
    setWishText('');
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-6"
      style={{ backgroundColor: 'rgba(8, 10, 26, 0.72)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="plant-dialog-title"
        className="pixel-panel w-full max-w-3xl max-h-[92vh] overflow-y-auto p-5 sm:p-7 text-[#f5efe6]"
      >
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2
              id="plant-dialog-title"
              className="font-pixel text-lg sm:text-xl tracking-wide text-[#ffe499]"
            >
              Plant a Wish for 2027
            </h2>
            <p className="text-sm text-[#cfc4e8] mt-1">
              Choose a flower to carry your wish in the meadow
              <span aria-hidden="true"> · </span>
              <span className="tabular-nums text-[#ffe499]">
                {remainingQuota} left for you
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flower picker"
            className="pixel-btn-ghost w-10 h-10 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* 5 rotating 3D voxel flower cards */}
          <fieldset>
            <legend className="sr-only">Choose a flower</legend>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {FLOWER_TYPES.map((type) => {
                const cfg = FLOWER_CONFIGS[type];
                const isSelected = selectedFlower === type;
                return (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedFlower(type);
                      setLocalError(null);
                      soundEngine.playSelectBlip();
                    }}
                    className={`flex flex-col items-center p-2.5 text-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#28245a] border-2 border-[#f4c45d] text-[#fff6df]'
                        : 'bg-[#14183a] border-2 border-[#39366a] text-[#d5cbe8] hover:border-[#b794f4]'
                    }`}
                  >
                    <FlowerPreviewCanvas flowerType={type} selected={isSelected} />
                    <span className="font-pixel text-[11px] leading-tight mt-1.5">
                      {cfg.name}
                    </span>
                    <span className="text-[11px] leading-snug text-[#bfb4db] mt-1 line-clamp-2">
                      {cfg.tagline}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Wish input */}
          <div>
            <div className="flex items-baseline justify-between gap-2 mb-1.5">
              <label
                htmlFor="wish-textarea"
                className="font-pixel text-xs text-[#ffe499]"
              >
                Your New Year 2027 Wish
              </label>
              <span className="text-xs tabular-nums text-[#b8add1]">
                {wishText.length}/{MAX_WISH_LENGTH}
              </span>
            </div>
            <textarea
              id="wish-textarea"
              rows={3}
              maxLength={MAX_WISH_LENGTH}
              value={wishText}
              onChange={(e) => {
                setWishText(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder="May 2027 bring calm mornings, brave beginnings, and kind company..."
              className="w-full p-3 text-base bg-[#0d1129] border-2 border-[#4d4785] text-[#f5efe6] placeholder-[#776ea0] focus:outline-none focus:border-[#f4c45d] resize-none"
              autoFocus
            />
          </div>

          {/* Optional author name */}
          <div>
            <div className="flex items-baseline justify-between gap-2 mb-1.5">
              <label
                htmlFor="wish-author-input"
                className="font-pixel text-xs text-[#d6c8f5]"
              >
                Your Name (optional)
              </label>
              <span className="text-xs tabular-nums text-[#b8add1]">
                {authorName.length}/{MAX_NAME_LENGTH}
              </span>
            </div>
            <input
              id="wish-author-input"
              type="text"
              maxLength={MAX_NAME_LENGTH}
              value={authorName}
              onChange={(e) => {
                setAuthorName(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder="Leave blank to wish quietly"
              className="w-full px-3 py-2.5 text-sm bg-[#0d1129] border-2 border-[#4d4785] text-[#f5efe6] placeholder-[#776ea0] focus:outline-none focus:border-[#b794f4]"
            />
          </div>

          {activeError && (
            <p
              role="alert"
              className="text-sm px-3 py-2 border-2 border-[#f472b6] bg-[#3b1530] text-[#ffe4f1]"
            >
              {activeError}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="pixel-btn-ghost font-pixel text-xs px-5 py-2.5 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || quotaOut}
              className="pixel-btn-gold font-pixel text-xs px-6 py-2.5 cursor-pointer"
            >
              {submitting ? 'Planting...' : 'Plant Wish'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Flower2, Sparkles, Volume2, VolumeX } from 'lucide-react';
import {
  FLOWER_CONFIGS,
  type FlowerType,
  MAX_SUBMISSIONS_PER_VISITOR,
  type WishRecord,
  canPlaceFlowerAt,
  checkVisitorQuota,
  getPlantPosition,
  makeVisitorId,
  mergeWishesWithStarters,
} from './game/wishRules';
import {
  saveWishToFirestore,
  subscribeToWishes,
  testConnection,
} from './lib/firebase';
import { soundEngine } from './game/soundEngine';
import {
  FORTUNE_MESSAGES,
  type MeadowInteractable,
} from './game/interactions';
import {
  WishfieldCanvas,
  type NearbyWishProjection,
  type WishfieldCanvasHandle,
} from './components/WishfieldCanvas';
import { FlowerPickerModal } from './components/FlowerPickerModal';
import { WishBubble } from './components/WishBubble';
import { TouchJoystick } from './components/TouchJoystick';
import { ErrorBoundary } from './components/ErrorBoundary';

const STORAGE_VISITOR_KEY = 'wishfield_visitor_id_v1';
const STORAGE_LOCAL_WISHES_KEY = 'wishfield_local_wishes_v1';

function getOrCreateVisitorId(): string {
  try {
    const existing = window.localStorage.getItem(STORAGE_VISITOR_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) return existing;
    const created = makeVisitorId();
    window.localStorage.setItem(STORAGE_VISITOR_KEY, created);
    return created;
  } catch {
    return makeVisitorId();
  }
}

function loadLocalWishes(): WishRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_LOCAL_WISHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalWishes(list: WishRecord[]): void {
  try {
    window.localStorage.setItem(STORAGE_LOCAL_WISHES_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // ignore storage quota failures
  }
}

type AppScreenState = 'title' | 'playing';

function WishfieldApp() {
  const canvasRef = useRef<WishfieldCanvasHandle | null>(null);

  const [screenState, setScreenState] = useState<AppScreenState>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('autostart') === '1'
        ? 'playing'
        : 'title';
    }
    return 'title';
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  const [visitorId] = useState<string>(() => getOrCreateVisitorId());
  const [remoteWishes, setRemoteWishes] = useState<WishRecord[]>([]);
  const [localPendingWishes, setLocalPendingWishes] = useState<WishRecord[]>(() =>
    loadLocalWishes(),
  );
  const [newlyPlantedIds, setNewlyPlantedIds] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [nearbyWish, setNearbyWish] = useState<NearbyWishProjection | null>(null);
  const [nearbyInteractable, setNearbyInteractable] = useState<MeadowInteractable | null>(null);
  const [isResting, setIsResting] = useState(false);
  const [cutsceneWish, setCutsceneWish] = useState<{
    flowerName: string;
    wishText: string;
    authorName: string;
    glowHex: string;
  } | null>(null);
  const [isTouchDevice, setIsTouchDevice] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Mirror screen state to body dataset for accessibility & verification
  useEffect(() => {
    document.body.dataset.state = screenState;
  }, [screenState]);

  useEffect(() => {
    const mq = window.matchMedia?.('(pointer: coarse)');
    const check = () => setIsTouchDevice(Boolean(mq?.matches || window.innerWidth < 768));
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Boot Firebase connectivity check & live wishes subscription
  useEffect(() => {
    let active = true;
    void testConnection();
    const unsub = subscribeToWishes(
      (docs) => {
        if (!active) return;
        setRemoteWishes(docs);
        // Remove local pending wishes that have been confirmed in Firestore
        const remoteIds = new Set(docs.map((d) => d.id));
        setLocalPendingWishes((prev) => {
          const next = prev.filter((p) => !remoteIds.has(p.id));
          if (next.length !== prev.length) saveLocalWishes(next);
          return next;
        });
      },
      () => {
        if (!active) return;
        showToast('Showing saved meadow blooms while connecting.');
      },
    );
    return () => {
      active = false;
      unsub();
    };
  }, [showToast]);

  const allWishes = useMemo(
    () => mergeWishesWithStarters(remoteWishes, localPendingWishes),
    [remoteWishes, localPendingWishes],
  );

  const mySubmittedCount = useMemo(() => {
    const seen = new Set<string>();
    for (const w of allWishes) {
      if (!w.isStarter && w.visitorId === visitorId) seen.add(w.id);
    }
    return seen.size;
  }, [allWishes, visitorId]);

  const remainingQuota = Math.max(0, MAX_SUBMISSIONS_PER_VISITOR - mySubmittedCount);

  const handleStart = useCallback(() => {
    soundEngine.unlock();
    soundEngine.playSelectBlip();
    setScreenState('playing');
    document.body.dataset.state = 'playing';
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, []);

  const handleOpenPicker = useCallback(() => {
    if (screenState !== 'playing') return;
    soundEngine.unlock();
    const pose = canvasRef.current?.getMagePose();
    if (pose) {
      const spot = getPlantPosition(pose.x, pose.z, pose.facing, 1.55);
      const spacing = canPlaceFlowerAt(spot.x, spot.z, allWishes);
      if (!spacing.ok) {
        showToast(spacing.reason || 'Step to an open patch of meadow to plant.');
        return;
      }
    }
    const quota = checkVisitorQuota(visitorId, mySubmittedCount);
    if (!quota.ok) {
      showToast(quota.reason || 'Wish limit reached for this visitor.');
      return;
    }
    setPickerError(null);
    setPickerOpen(true);
    soundEngine.playSelectBlip();
  }, [screenState, allWishes, visitorId, mySubmittedCount, showToast]);

  const handleToggleMute = useCallback(() => {
    soundEngine.unlock();
    const next = soundEngine.toggleMute();
    setMuted(next);
  }, []);

  const fortuneIdxRef = useRef(0);
  const handleInteract = useCallback(() => {
    if (screenState !== 'playing' || pickerOpen || cutsceneWish) return;
    soundEngine.unlock();
    if (isResting) {
      canvasRef.current?.exitRest();
      return;
    }
    const item = canvasRef.current?.triggerInteract();
    if (!item) return;
    if (item.kind === 'well') {
      const msg = FORTUNE_MESSAGES[fortuneIdxRef.current % FORTUNE_MESSAGES.length];
      fortuneIdxRef.current += 1;
      showToast(msg);
    } else if (item.kind === 'pier') {
      showToast('Your frost stone skips across the twilight mirror.');
    } else if (item.kind === 'shrine') {
      showToast('The shrine bell echoes softly across Wishfield.');
    } else if (item.kind === 'crystal') {
      showToast(`${item.label} hums with warm starlight.`);
    } else if (item.kind === 'lantern') {
      showToast('The stone lantern burns a little brighter.');
    } else if (item.kind === 'bench') {
      showToast('Resting under the twilight sky…');
    }
  }, [screenState, pickerOpen, cutsceneWish, isResting, showToast]);

  // Keyboard shortcuts: Enter/Space on title, E to plant, M to mute
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (screenState === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleStart();
        }
        return;
      }

      if (e.code === 'KeyM') {
        handleToggleMute();
        return;
      }

      if (cutsceneWish) {
        if (e.code === 'Escape' || e.code === 'Space') {
          e.preventDefault();
          canvasRef.current?.skipCutscene();
        }
        return;
      }

      if (e.code === 'KeyE' && !pickerOpen) {
        e.preventDefault();
        handleOpenPicker();
        return;
      }

      if (e.code === 'KeyF' && !pickerOpen) {
        e.preventDefault();
        handleInteract();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [screenState, pickerOpen, cutsceneWish, handleStart, handleOpenPicker, handleInteract, handleToggleMute]);

  const handlePlantSubmit = async (
    flowerType: FlowerType,
    wishText: string,
    authorName: string,
  ) => {
    const pose = canvasRef.current?.getMagePose() ?? { x: 0, z: 1.5, facing: Math.PI };
    const spot = getPlantPosition(pose.x, pose.z, pose.facing, 1.55);
    const spacing = canPlaceFlowerAt(spot.x, spot.z, allWishes);
    if (!spacing.ok) {
      setPickerError(spacing.reason || 'Another bloom rests here — step slightly aside.');
      return;
    }

    const quota = checkVisitorQuota(visitorId, mySubmittedCount);
    if (!quota.ok) {
      setPickerError(quota.reason || 'You have planted the maximum wishes.');
      return;
    }

    const id = `wish_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const optimistic: WishRecord = {
      id,
      flowerType,
      wishText,
      authorName,
      x: spot.x,
      z: spot.z,
      visitorId,
      createdAtMs: Date.now(),
    };

    setSubmitting(true);
    setPickerError(null);

    // Trigger voxel-by-voxel growth immediately and cast mage spell
    setNewlyPlantedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setLocalPendingWishes((prev) => {
      const next = [optimistic, ...prev];
      saveLocalWishes(next);
      return next;
    });
    setPickerOpen(false);

    const cfg = FLOWER_CONFIGS[flowerType];
    setCutsceneWish({
      flowerName: cfg.name,
      wishText,
      authorName,
      glowHex: cfg.glowHex,
    });
    canvasRef.current?.triggerSpellCast(spot.x, spot.z, cfg.glowHex);
    soundEngine.playSpellCutscene();

    try {
      await saveWishToFirestore({
        id,
        flowerType,
        wishText,
        authorName,
        x: spot.x,
        z: spot.z,
        visitorId,
      });
    } catch {
      showToast('Wish saved on this device while the field reconnects.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoystickVector = useCallback((vx: number, vz: number) => {
    canvasRef.current?.setJoystickVector(vx, vz);
  }, []);

  const canvasMode = pickerOpen ? 'modal' : screenState;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0e122b]">
      {/* Isolated 3D WebGL canvas */}
      {!webglFailed ? (
        <WishfieldCanvas
          ref={canvasRef}
          mode={canvasMode}
          wishes={allWishes}
          newlyPlantedIds={newlyPlantedIds}
          onNearbyWishChange={setNearbyWish}
          onNearbyInteractableChange={setNearbyInteractable}
          onRestChange={setIsResting}
          onCutsceneComplete={() => {
            setCutsceneWish((prev) => {
              if (prev) showToast(`${prev.flowerName} bloomed with your 2027 wish.`);
              return null;
            });
          }}
          onWebglError={() => setWebglFailed(true)}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-[#14183a] p-6 text-center">
          <div className="pixel-panel max-w-md p-6 space-y-3">
            <h1 className="font-pixel text-lg text-[#ffe499]">Wishfield</h1>
            <p className="text-sm text-[#d4c9eb]">
              Your browser could not start WebGL. Please enable hardware acceleration to explore the 3D meadow.
            </p>
          </div>
        </div>
      )}

      {/* Floating parchment bubble when walking near any flower */}
      {screenState === 'playing' && !pickerOpen && !cutsceneWish && (
        <WishBubble projection={nearbyWish} />
      )}

      {/* Majestic Spell-Casting Cutscene Letterbox Bars */}
      {cutsceneWish && (
        <div className="fixed inset-0 z-40 pointer-events-none flex flex-col justify-between">
          <div className="w-full h-14 sm:h-16 bg-[#080a19]/95 border-b border-[#e8b954]/55 flex items-center justify-center px-6">
            <span
              className="font-pixel text-xs sm:text-sm tracking-[0.18em] uppercase"
              style={{ color: cutsceneWish.glowHex }}
            >
              Casting · {cutsceneWish.flowerName}
            </span>
          </div>
          <div className="w-full h-20 sm:h-24 bg-[#080a19]/95 border-t border-[#e8b954]/55 flex items-center justify-between gap-4 px-5 sm:px-8 pointer-events-auto">
            <div className="min-w-0 flex-1 text-center sm:text-left">
              <p className="text-sm sm:text-base text-[#f5eedc] italic truncate">
                “{cutsceneWish.wishText}”
              </p>
              {cutsceneWish.authorName && (
                <p className="text-xs text-[#c7b8e8] mt-0.5">— {cutsceneWish.authorName}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => canvasRef.current?.skipCutscene()}
              className="pixel-btn-ghost font-pixel text-[10px] sm:text-xs px-3.5 py-2 cursor-pointer shrink-0"
            >
              Skip
            </button>
          </div>
        </div>
      )}

      {/* Title Screen Overlay */}
      {screenState === 'title' && (
        <div className="fixed inset-0 z-30 flex flex-col items-center justify-between py-12 px-6 pointer-events-none">
          <div className="flex flex-col items-center text-center mt-4 sm:mt-8">
            {/* Custom inline SVG pixel-fantasy title crest */}
            <svg
              viewBox="0 0 360 92"
              className="w-[300px] sm:w-[390px] h-auto drop-shadow-[0_8px_22px_rgba(6,8,24,0.85)]"
              role="img"
              aria-label="Wishfield"
            >
              {/* Small voxel star above wordmark */}
              <rect x="174" y="2" width="12" height="12" fill="#ffe499" />
              <rect x="166" y="6" width="6" height="4" fill="#b794f4" />
              <rect x="188" y="6" width="6" height="4" fill="#b794f4" />
              <text
                x="180"
                y="62"
                textAnchor="middle"
                fill="#ffe9b0"
                stroke="#14132b"
                strokeWidth="7"
                paintOrder="stroke fill"
                style={{
                  fontFamily: "'Silkscreen', monospace",
                  fontSize: '42px',
                  fontWeight: 700,
                  letterSpacing: '2px',
                }}
              >
                WISHFIELD
              </text>
              <line x1="78" y1="78" x2="146" y2="78" stroke="#b794f4" strokeWidth="2" opacity="0.8" />
              <rect x="176" y="74" width="8" height="8" fill="#f4c45d" transform="rotate(45 180 78)" />
              <line x1="214" y1="78" x2="282" y2="78" stroke="#b794f4" strokeWidth="2" opacity="0.8" />
            </svg>
            <p className="text-base sm:text-lg text-[#ece4ff] mt-2 drop-shadow-[0_2px_10px_rgba(8,10,28,0.9)]">
              Plant a glowing flower and leave a New Year 2027 wish
            </p>
          </div>

          <div className="flex flex-col items-center gap-5 pointer-events-auto mb-2">
            <button
              type="button"
              data-start="true"
              onClick={handleStart}
              className="pixel-btn-gold font-pixel text-sm sm:text-base px-9 py-3.5 cursor-pointer"
            >
              Enter Meadow
            </button>
            <p className="text-xs sm:text-sm text-[#e0d8f5]/90 drop-shadow-[0_2px_6px_rgba(6,8,24,0.95)] tracking-wide">
              WASD Move · Click to Walk · E Plant · Scroll Zoom
            </p>
          </div>
        </div>
      )}

      {/* Active Meadow HUD (clean perimeter corners, >=85% unobstructed center) */}
      {screenState === 'playing' && !cutsceneWish && (
        <div className="fixed inset-0 z-20 pointer-events-none">
          {/* Responsive top bar row: never overlaps on 390px mobile */}
          <div className="absolute top-3 inset-x-3 sm:top-5 sm:inset-x-5 flex items-center justify-between gap-2">
            <div className="pixel-panel-lilac px-3 py-2 sm:px-4 flex items-center gap-2 sm:gap-3 pointer-events-auto min-w-0">
              <span className="font-pixel text-xs sm:text-sm text-[#ffe499] whitespace-nowrap shrink-0">
                Wishfield
              </span>
              <span aria-hidden="true" className="text-[#8e82b8] shrink-0">
                ·
              </span>
              <span
                data-testid="wish-counter"
                className="text-xs sm:text-sm text-[#f2ecff] tabular-nums whitespace-nowrap"
              >
                {allWishes.length} {allWishes.length === 1 ? 'wish' : 'wishes'}
                <span className="hidden sm:inline"> blooming</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto shrink-0">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  canvasRef.current?.resetCameraView();
                }}
                aria-label="Reset camera view"
                title="Reset camera"
                className="pixel-btn-ghost w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <Compass className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleToggleMute();
                }}
                aria-label={muted ? 'Unmute ambient audio' : 'Mute ambient audio'}
                aria-pressed={muted}
                title={muted ? 'Unmute [M]' : 'Mute [M]'}
                className="pixel-btn-ghost w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Gentle transient toast feedback */}
          {toast && (
            <div
              role="status"
              aria-live="polite"
              className="fixed top-20 left-1/2 -translate-x-1/2 z-30 pixel-panel px-4 py-2 text-sm text-[#fff4d4] whitespace-nowrap max-w-[92vw] truncate"
            >
              {toast}
            </div>
          )}

          {/* Bottom controls: desktop compact center Plant CTA + hint, mobile joystick + Plant */}
          {isTouchDevice ? (
            <div className="absolute bottom-5 inset-x-5 flex items-end justify-between pointer-events-none">
              <div className="pointer-events-auto">
                <TouchJoystick onVectorChange={handleJoystickVector} />
              </div>
              <div className="flex flex-col items-end gap-2 pointer-events-auto">
                {(isResting || nearbyInteractable) && (
                  <button
                    type="button"
                    data-testid="interact-btn"
                    onClick={handleInteract}
                    className="pixel-btn-ghost font-pixel text-[11px] px-4 py-2.5 flex items-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#ffe499]" />
                    <span>{isResting ? 'Stand Up' : nearbyInteractable?.actionLabel}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenPicker}
                  className="pixel-btn-gold font-pixel text-xs px-5 py-3.5 flex items-center gap-2 cursor-pointer"
                >
                  <Flower2 className="w-4 h-4" />
                  <span>Plant</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
              {(isResting || nearbyInteractable) && (
                <button
                  type="button"
                  data-testid="interact-btn"
                  onClick={handleInteract}
                  className="pointer-events-auto pixel-btn-ghost font-pixel text-[11px] px-5 py-2 flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#ffe499]" />
                  <span>
                    {isResting ? 'Stand Up [F]' : `${nearbyInteractable?.actionLabel} [F]`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenPicker}
                className="pointer-events-auto pixel-btn-gold font-pixel text-xs px-7 py-3 flex items-center gap-2.5 cursor-pointer whitespace-nowrap"
              >
                <Flower2 className="w-4 h-4" />
                <span>Plant Wish [E]</span>
              </button>
              <span className="text-xs text-[#e3dcf5]/85 drop-shadow-[0_2px_6px_rgba(6,8,24,0.95)] whitespace-nowrap">
                WASD / Click · Shift Glide · E Plant · F Interact · Scroll Zoom
              </span>
            </div>
          )}
        </div>
      )}

      {/* Flower Picker & Wish Composer Modal */}
      <FlowerPickerModal
        open={pickerOpen}
        remainingQuota={remainingQuota}
        submitting={submitting}
        externalError={pickerError}
        onClose={() => setPickerOpen(false)}
        onSubmit={handlePlantSubmit}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WishfieldApp />
    </ErrorBoundary>
  );
}

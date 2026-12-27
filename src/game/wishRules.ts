export type FlowerType =
  | 'moon_lily'
  | 'ember_rose'
  | 'sunbloom'
  | 'sakura_sprite'
  | 'starbell';

export interface FlowerConfig {
  id: FlowerType;
  name: string;
  tagline: string;
  primaryHex: string;
  accentHex: string;
  glowHex: string;
  stemHex: string;
  particleType: 'glow' | 'spark' | 'pollen' | 'petal' | 'twinkle';
  tracksMage?: boolean;
}

export const FLOWER_TYPES: readonly FlowerType[] = [
  'moon_lily',
  'ember_rose',
  'sunbloom',
  'sakura_sprite',
  'starbell',
] as const;

export const FLOWER_CONFIGS: Record<FlowerType, FlowerConfig> = {
  moon_lily: {
    id: 'moon_lily',
    name: 'Moon Lily',
    tagline: 'White & pale blue, softly glowing',
    primaryHex: '#eaf5ff',
    accentHex: '#93c5fd',
    glowHex: '#bae6fd',
    stemHex: '#2f8a7c',
    particleType: 'glow',
  },
  ember_rose: {
    id: 'ember_rose',
    name: 'Ember Rose',
    tagline: 'Crimson bloom with rising sparks',
    primaryHex: '#dc264c',
    accentHex: '#fb923c',
    glowHex: '#ff6b4a',
    stemHex: '#2b5f4f',
    particleType: 'spark',
  },
  sunbloom: {
    id: 'sunbloom',
    name: 'Sunbloom',
    tagline: 'Golden bloom that turns toward you',
    primaryHex: '#f5c242',
    accentHex: '#ffe58f',
    glowHex: '#ffd166',
    stemHex: '#3c8d67',
    particleType: 'pollen',
    tracksMage: true,
  },
  sakura_sprite: {
    id: 'sakura_sprite',
    name: 'Sakura Sprite',
    tagline: 'Pink blossoms with falling petals',
    primaryHex: '#f9a8d4',
    accentHex: '#ffe4f1',
    glowHex: '#fbcfe8',
    stemHex: '#6b4752',
    particleType: 'petal',
  },
  starbell: {
    id: 'starbell',
    name: 'Starbell',
    tagline: 'Violet chimes that twinkle in dusk',
    primaryHex: '#b794f4',
    accentHex: '#fde68a',
    glowHex: '#d8b4fe',
    stemHex: '#3b7f7c',
    particleType: 'twinkle',
  },
};

export interface WishRecord {
  id: string;
  flowerType: FlowerType;
  wishText: string;
  authorName: string;
  x: number;
  z: number;
  visitorId: string;
  createdAtMs: number;
  /** True for local ambient starter blooms shown when the meadow is fresh */
  isStarter?: boolean;
}

export const MAX_WISH_LENGTH = 150;
export const MAX_NAME_LENGTH = 32;
export const MIN_FLOWER_GAP = 1.9;
export const MAX_SUBMISSIONS_PER_VISITOR = 5;
export const WORLD_HALF_EXTENT = 20;
export const MEADOW_GRID_RADIUS = 24;
export const VOXEL_STEP_HEIGHT = 0.42;
export const VISITOR_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;

// Curated starter blooms so the meadow feels warm and alive even before visitors add more
export const STARTER_WISHES: WishRecord[] = [
  {
    id: 'starter-moon-lily',
    flowerType: 'moon_lily',
    wishText: 'May 2027 bring quiet mornings, steady courage, and gentle rest.',
    authorName: 'Meadow Keeper',
    x: -5.2,
    z: -3.6,
    visitorId: 'starter_seed_001',
    createdAtMs: 1735689600000,
    isStarter: true,
  },
  {
    id: 'starter-sakura-sprite',
    flowerType: 'sakura_sprite',
    wishText: 'Here is to blooming slowly and keeping good friends close.',
    authorName: 'Aoi',
    x: 5.8,
    z: -4.2,
    visitorId: 'starter_seed_002',
    createdAtMs: 1735689601000,
    isStarter: true,
  },
  {
    id: 'starter-sunbloom',
    flowerType: 'sunbloom',
    wishText: 'Wishing everyone warmth, laughter, and projects that finish cleanly.',
    authorName: 'Sol',
    x: 4.5,
    z: 4.6,
    visitorId: 'starter_seed_003',
    createdAtMs: 1735689602000,
    isStarter: true,
  },
  {
    id: 'starter-ember-rose',
    flowerType: 'ember_rose',
    wishText: 'May this year light a fearless spark for something brand new.',
    authorName: 'Vesper',
    x: -6.4,
    z: 4.8,
    visitorId: 'starter_seed_004',
    createdAtMs: 1735689603000,
    isStarter: true,
  },
  {
    id: 'starter-starbell',
    flowerType: 'starbell',
    wishText: 'Peace for the world, wonder under the night sky, and kind surprises.',
    authorName: 'Lyra',
    x: 0.4,
    z: -7.8,
    visitorId: 'starter_seed_005',
    createdAtMs: 1735689604000,
    isStarter: true,
  },
];

// Lightweight profanity / abuse filter (case-insensitive word boundaries)
const BLOCKED_TERMS: readonly string[] = [
  'fuck',
  'fucking',
  'fucker',
  'shit',
  'bullshit',
  'bitch',
  'asshole',
  'bastard',
  'cunt',
  'dickhead',
  'nigger',
  'nigga',
  'faggot',
  'retard',
  'kys',
  'kill yourself',
  'rape',
  'nazi',
  'slut',
  'whore',
];

export function sanitizeText(raw: string): string {
  // Strip control characters and collapse excess whitespace
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeForFilter(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@]/g, 'a')
    .replace(/[0]/g, 'o')
    .replace(/[1!]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[4]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function containsAbusiveText(raw: string): boolean {
  const normalized = normalizeForFilter(raw);
  if (!normalized) return false;
  for (const term of BLOCKED_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`, 'i');
    if (pattern.test(normalized)) {
      return true;
    }
  }
  return false;
}

export interface WishValidationResult {
  ok: boolean;
  error?: string;
  flowerType?: FlowerType;
  wishText?: string;
  authorName?: string;
}

export function validateWishInput(
  flowerType: string,
  rawWish: string,
  rawAuthor: string,
): WishValidationResult {
  if (!FLOWER_TYPES.includes(flowerType as FlowerType)) {
    return { ok: false, error: 'Please choose one of the five flowers.' };
  }

  const wishText = sanitizeText(rawWish);
  if (!wishText) {
    return { ok: false, error: 'Write a short New Year 2027 wish first.' };
  }
  if (wishText.length > MAX_WISH_LENGTH) {
    return {
      ok: false,
      error: `Wishes must be ${MAX_WISH_LENGTH} characters or fewer.`,
    };
  }
  if (containsAbusiveText(wishText)) {
    return {
      ok: false,
      error: 'Please keep wishes kind and respectful for everyone visiting.',
    };
  }

  const authorName = sanitizeText(rawAuthor);
  if (authorName.length > MAX_NAME_LENGTH) {
    return {
      ok: false,
      error: `Names must be ${MAX_NAME_LENGTH} characters or fewer.`,
    };
  }
  if (authorName && containsAbusiveText(authorName)) {
    return {
      ok: false,
      error: 'Please choose a kind display name.',
    };
  }

  return {
    ok: true,
    flowerType: flowerType as FlowerType,
    wishText,
    authorName,
  };
}

export interface PlacementCheckResult {
  ok: boolean;
  reason?: string;
}

export const POND_CENTER = { x: -10.8, z: -2.2 } as const;
export const POND_RADIUS = 3.7;

export function isPointInPond(x: number, z: number, padding: number = 0): boolean {
  const dx = (x - POND_CENTER.x) / (POND_RADIUS + padding);
  const dz = (z - POND_CENTER.z) / (POND_RADIUS * 0.84 + padding);
  return dx * dx + dz * dz < 1;
}

export function canPlaceFlowerAt(
  x: number,
  z: number,
  existing: readonly { x: number; z: number }[],
  minGap: number = MIN_FLOWER_GAP,
): PlacementCheckResult {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    Math.abs(x) > WORLD_HALF_EXTENT ||
    Math.abs(z) > WORLD_HALF_EXTENT
  ) {
    return {
      ok: false,
      reason: 'Step closer to the center of the meadow to plant.',
    };
  }

  if (isPointInPond(x, z, 0.55)) {
    return {
      ok: false,
      reason: 'Step onto the snowy bank — flowers bloom best beside the mirror pond.',
    };
  }

  for (const flower of existing) {
    const dx = x - flower.x;
    const dz = z - flower.z;
    if (dx * dx + dz * dz < minGap * minGap) {
      return {
        ok: false,
        reason: 'Another bloom rests here — step slightly aside to plant.',
      };
    }
  }

  return { ok: true };
}

export function checkVisitorQuota(
  visitorId: string,
  submittedCount: number,
  maxAllowed: number = MAX_SUBMISSIONS_PER_VISITOR,
): PlacementCheckResult {
  if (!VISITOR_ID_REGEX.test(visitorId)) {
    return { ok: false, reason: 'Could not verify visitor session.' };
  }
  if (submittedCount >= maxAllowed) {
    return {
      ok: false,
      reason: `You have already planted ${maxAllowed} wishes in this meadow.`,
    };
  }
  return { ok: true };
}

export function getPlantPosition(
  mageX: number,
  mageZ: number,
  facingAngle: number,
  distance: number = 1.6,
): { x: number; z: number } {
  const rawX = mageX + Math.sin(facingAngle) * distance;
  const rawZ = mageZ + Math.cos(facingAngle) * distance;
  const x = Math.round(clamp(rawX, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT) * 100) / 100;
  const z = Math.round(clamp(rawZ, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT) * 100) / 100;
  return { x, z };
}

export function findNearestFlower(
  x: number,
  z: number,
  flowers: readonly WishRecord[],
  radius: number = 3.2,
): WishRecord | null {
  let nearest: WishRecord | null = null;
  let bestDistSq = radius * radius;
  for (const flower of flowers) {
    const dx = flower.x - x;
    const dz = flower.z - z;
    const distSq = dx * dx + dz * dz;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      nearest = flower;
    }
  }
  return nearest;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Deterministic stepped voxel terrain elevation at world coordinates (x, z).
 * Central meadow is gently flat so walking, spawning, and planting feel airy.
 */
export function groundStepAt(x: number, z: number): number {
  const gx = Math.round(x);
  const gz = Math.round(z);
  const dist = Math.hypot(gx, gz);
  if (dist < 4.5) return 0;
  if (isPointInPond(gx, gz, 1.35)) return 0;

  const waveA = Math.sin(gx * 0.17 + 0.4) * Math.cos(gz * 0.15 - 0.3);
  const waveB = Math.sin((gx + gz) * 0.11) * 0.55;
  const bowl = Math.max(0, (dist - 10) * 0.095);
  const raw = waveA * 0.85 + waveB + bowl;

  if (raw < 0.55) return 0;
  if (raw < 1.35) return 1;
  if (raw < 2.15) return 2;
  return 3;
}

export function groundHeightAt(x: number, z: number): number {
  return groundStepAt(x, z) * VOXEL_STEP_HEIGHT;
}

export function makeVisitorId(): string {
  const random = Math.random().toString(36).slice(2, 12);
  const stamp = Date.now().toString(36);
  return `wf_${stamp}_${random}`;
}

export function mergeWishesWithStarters(
  remote: readonly WishRecord[],
  localPending: readonly WishRecord[] = [],
): WishRecord[] {
  const byId = new Map<string, WishRecord>();
  // Always keep starter blooms gently framing the meadow if fewer than 3 remote wishes exist,
  // or keep them alongside remote wishes so links remain cozy and full.
  for (const s of STARTER_WISHES) {
    byId.set(s.id, s);
  }
  for (const r of remote) {
    byId.set(r.id, r);
  }
  for (const p of localPending) {
    if (!byId.has(p.id)) {
      byId.set(p.id, p);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

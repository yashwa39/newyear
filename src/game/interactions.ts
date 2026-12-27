export type InteractableKind =
  | 'well'
  | 'shrine'
  | 'pier'
  | 'crystal'
  | 'lantern'
  | 'bench';

export interface MeadowInteractable {
  id: string;
  kind: InteractableKind;
  index: number;
  label: string;
  actionLabel: string;
  x: number;
  z: number;
  radius: number;
}

export const FORTUNE_MESSAGES: readonly string[] = [
  'The well reflects a quiet triumph waiting early in 2027.',
  'Good company and calm mornings drift toward you this year.',
  'A small seed you plant soon will grow brighter than expected.',
  'Trust your curiosity — the winding path opens to wonder.',
  'Warm lantern light follows wherever you offer kindness.',
];

export const CRYSTAL_ANCHORS: readonly {
  x: number;
  z: number;
  color: string;
  accent: string;
  name: string;
}[] = [
  { x: -16.2, z: -12.5, color: '#b794f4', accent: '#f3e8ff', name: 'Amethyst Spire' },
  { x: 16.5, z: -11.8, color: '#7dd3fc', accent: '#e0f2fe', name: 'Frost Spire' },
  { x: -15.5, z: 13.0, color: '#f4c45d', accent: '#fff4cf', name: 'Dawn Spire' },
  { x: 15.8, z: 12.2, color: '#d8b4fe', accent: '#fae8ff', name: 'Dusk Spire' },
];

export const LANTERN_COORDS: readonly [number, number][] = [
  [-4.4, 6.6],
  [4.4, 6.4],
  [-3.4, -9.8],
  [3.4, -9.8],
  [-8.6, 2.6],
  [-14.2, -5.2],
];

export const MEADOW_INTERACTABLES: readonly MeadowInteractable[] = [
  {
    id: 'star-well',
    kind: 'well',
    index: 0,
    label: 'Star Well',
    actionLabel: 'Toss Star Coin',
    x: 10.2,
    z: -3.4,
    radius: 3.1,
  },
  {
    id: 'shrine-arch',
    kind: 'shrine',
    index: 0,
    label: 'Shrine Arch',
    actionLabel: 'Ring Shrine Bell',
    x: 0,
    z: -13.2,
    radius: 4.1,
  },
  {
    id: 'pond-pier',
    kind: 'pier',
    index: 0,
    label: 'Mirror Pier',
    actionLabel: 'Skip Frost Stone',
    x: -7.1,
    z: -2.0,
    radius: 3.0,
  },
  {
    id: 'stone-bench',
    kind: 'bench',
    index: 0,
    label: 'Stone Bench',
    actionLabel: 'Rest & Gaze',
    x: 9.4,
    z: 2.4,
    radius: 2.6,
  },
  ...CRYSTAL_ANCHORS.map((c, idx) => ({
    id: `crystal-${idx}`,
    kind: 'crystal' as const,
    index: idx,
    label: c.name,
    actionLabel: 'Resonate Crystal',
    x: c.x,
    z: c.z,
    radius: 3.5,
  })),
  ...LANTERN_COORDS.map(([x, z], idx) => ({
    id: `lantern-${idx}`,
    kind: 'lantern' as const,
    index: idx,
    label: 'Stone Lantern',
    actionLabel: 'Brighten Flame',
    x,
    z,
    radius: 2.3,
  })),
];

export function findNearestInteractable(
  x: number,
  z: number,
  list: readonly MeadowInteractable[] = MEADOW_INTERACTABLES,
): MeadowInteractable | null {
  let best: MeadowInteractable | null = null;
  let bestDistSq = Infinity;
  for (const item of list) {
    const dx = item.x - x;
    const dz = item.z - z;
    const dSq = dx * dx + dz * dz;
    if (dSq <= item.radius * item.radius && dSq < bestDistSq) {
      bestDistSq = dSq;
      best = item;
    }
  }
  return best;
}

import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  Timestamp,
  collection,
  doc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  FLOWER_TYPES,
  type FlowerType,
  type WishRecord,
  WORLD_HALF_EXTENT,
} from '../game/wishRules';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): FirestoreErrorInfo {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.toLowerCase().includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // A permission-denied response confirms Firestore server is reachable
    return true;
  }
}

export function subscribeToWishes(
  onUpdate: (wishes: WishRecord[]) => void,
  onError?: (info: FirestoreErrorInfo) => void,
): () => void {
  const path = 'wishes';
  const liveQuery = query(
    collection(db, path),
    where('flowerType', 'in', [...FLOWER_TYPES]),
    limit(150),
  );

  return onSnapshot(
    liveQuery,
    (snapshot) => {
      const records: WishRecord[] = [];
      snapshot.forEach((snap) => {
        const data = snap.data();
        const flowerType = String(data.flowerType) as FlowerType;
        if (!FLOWER_TYPES.includes(flowerType)) return;
        const createdAtVal = data.createdAt;
        const createdAtMs =
          createdAtVal instanceof Timestamp
            ? createdAtVal.toMillis()
            : typeof createdAtVal === 'number'
              ? createdAtVal
              : Date.now();
        records.push({
          id: snap.id,
          flowerType,
          wishText: String(data.wishText ?? '').slice(0, 150),
          authorName: String(data.authorName ?? '').slice(0, 32),
          x: Math.max(-WORLD_HALF_EXTENT, Math.min(WORLD_HALF_EXTENT, Number(data.x) || 0)),
          z: Math.max(-WORLD_HALF_EXTENT, Math.min(WORLD_HALF_EXTENT, Number(data.z) || 0)),
          visitorId: String(data.visitorId ?? ''),
          createdAtMs,
        });
      });
      records.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onUpdate(records);
    },
    (error) => {
      const info = handleFirestoreError(error, OperationType.LIST, path);
      onError?.(info);
    },
  );
}

export interface SaveWishInput {
  id: string;
  flowerType: FlowerType;
  wishText: string;
  authorName: string;
  x: number;
  z: number;
  visitorId: string;
}

export async function saveWishToFirestore(input: SaveWishInput): Promise<void> {
  const path = `wishes/${input.id}`;
  const payload = {
    flowerType: input.flowerType,
    wishText: input.wishText.slice(0, 150),
    authorName: input.authorName.slice(0, 32),
    x: Math.max(-WORLD_HALF_EXTENT, Math.min(WORLD_HALF_EXTENT, Number(input.x.toFixed(2)))),
    z: Math.max(-WORLD_HALF_EXTENT, Math.min(WORLD_HALF_EXTENT, Number(input.z.toFixed(2)))),
    visitorId: input.visitorId,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'wishes', input.id), payload);
  } catch (error) {
    const info = handleFirestoreError(error, OperationType.CREATE, path);
    throw new Error(JSON.stringify(info));
  }
}

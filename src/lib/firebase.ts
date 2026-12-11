import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  sendPasswordResetEmail,
  sendEmailVerification,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  Firestore,
  doc,
  getDoc,
  getDocFromCache,
  setDoc,
  onSnapshot,
  getDocFromServer,
  collection,
  getDocs,
  writeBatch,
  query,
  where,
  limit,
  getCountFromServer,
  QueryConstraint,
} from 'firebase/firestore';
import {
  getStorage,
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
  deleteObject,
  listAll,
} from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  ERPState,
  ERPSharedData,
  extractSharedERPData,
  QueuedEntityDeletion,
  getQueuedCloudEntityDeletions,
  removeQueuedCloudEntityDeletions,
} from './storage';
import { Sale, Purchase } from '../types';

// Initialize Firebase App
const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// CRITICAL: Initialize Firestore with the provisioned database ID + auto long-polling fallback for proxied/iframe networks
let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    { experimentalAutoDetectLongPolling: true },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}
export const db = dbInstance;
export const auth = getAuth(app);
export const storage = getStorage(app, firebaseConfig.storageBucket);

export const FIREBASE_ADMIN_UID = 'wepPnaRsYuW3kHDuNBTQdjMZLNj1';
export const FIREBASE_ADMIN_EMAIL = 'jnoufe@gmail.com';

export function isFirebaseAdminAccount(params: {
  uid?: string | null;
  email?: string | null;
  userId?: string | null;
}): boolean {
  if (params.uid && params.uid.trim() === FIREBASE_ADMIN_UID) return true;
  if (params.userId && params.userId.trim() === 'usr-firebase-admin') return true;
  if (params.email && params.email.trim().toLowerCase() === FIREBASE_ADMIN_EMAIL) return true;
  return false;
}

export function isCurrentFirebaseRootAdmin(): boolean {
  const user = auth.currentUser;
  if (!user) return false;
  if (user.uid === FIREBASE_ADMIN_UID) return true;
  return Boolean(user.emailVerified && user.email?.trim().toLowerCase() === FIREBASE_ADMIN_EMAIL);
}

// Operation types for error diagnosis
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

export function isTransientOfflineFirestoreError(error: unknown): boolean {
  const code = typeof (error as any)?.code === 'string' ? (error as any).code : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('could not reach cloud firestore backend') ||
    msg.includes('network error')
  );
}

// Universal Firestore error handler
export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return errInfo;
}

// Connection test helper as specified in skill guidelines
export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.log('Firebase Firestore connection verified successfully.');
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase Firestore: the client is currently offline or connecting.');
    } else {
      console.log('Firebase test document accessed or ready.');
    }
    return true;
  }
}

// Run connection test on boot
testConnection().catch(() => {});

// Cloud State Document Constants
const CLOUD_MASTER_DOC_ID = 'master_erp_state';
const CLOUD_STATE_COLLECTION = 'erp_state';
const USER_ACCESS_COLLECTION = 'user_access';
const INLINE_PAYLOAD_MAX_BYTES = 750000;
const CHUNK_SIZE_BYTES = 600000;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export interface CloudUserAccessProfile {
  uid: string;
  userId: string;
  businessId: string;
  email?: string;
  roleId: string;
  permissions: string[];
  locationIds: string[];
  isActive: boolean;
  updatedAt?: string;
}

export interface CloudStateLoadResult {
  status: 'found' | 'missing' | 'error';
  data: ERPSharedData | null;
  updatedAt?: string;
  accessProfile?: CloudUserAccessProfile | null;
  accessError?: string;
  isOffline?: boolean;
}

function stripUndefinedFields<T extends Record<string, any>>(obj: T): T {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

function pickAllowedFields(obj: Record<string, any>, allowedKeys: readonly string[]): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of allowedKeys) {
    if (obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out;
}

function safeNonNegNum(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function safeFiniteNum(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeIdOrFallback(val: unknown, fallback: string): string {
  const s = typeof val === 'string' ? val.trim() : '';
  return VALID_ID_REGEX.test(s) ? s : fallback;
}

function sanitizeLocationIdOrFallback(val: unknown, fallback: string): string {
  const s = typeof val === 'string' ? val.trim() : '';
  return VALID_ID_REGEX.test(s) && s !== 'all' ? s : fallback;
}

function sanitizeOptId(val: unknown): string | undefined {
  const s = typeof val === 'string' ? val.trim() : '';
  return VALID_ID_REGEX.test(s) ? s : undefined;
}

function sanitizeUsersForCloud<T extends Record<string, any>>(users: T[] = []): T[] {
  return users.map((u) => {
    if (!u || typeof u !== 'object') return u;
    const { passwordHash: _hash, password: _plain, ...rest } = u as any;
    return stripUndefinedFields({
      ...rest,
      locationIds: Array.isArray(rest.locationIds)
        ? rest.locationIds.filter((id: unknown) => typeof id === 'string' && VALID_ID_REGEX.test(id))
        : [],
      hasPassword: Boolean(u.hasPassword || _hash),
    }) as T;
  });
}

function extractTenantSharedData(shared: ERPSharedData, businessId: string): ERPSharedData {
  return {
    businesses: (shared.businesses || []).filter((b) => b.id === businessId),
    locations: (shared.locations || []).filter((l) => l.businessId === businessId),
    roles: (shared.roles || []).filter((r) => !r.businessId || r.businessId === businessId),
    users: sanitizeUsersForCloud((shared.users || []).filter((u) => u.businessId === businessId)),
    categories: (shared.categories || []).filter((c) => c.businessId === businessId),
    subCategories: (shared.subCategories || []).filter((sc) => !sc.businessId || sc.businessId === businessId),
    brands: (shared.brands || []).filter((b) => b.businessId === businessId),
    units: (shared.units || []).filter((u) => u.businessId === businessId),
    variationTemplates: (shared.variationTemplates || []).filter((vt) => vt.businessId === businessId),
    contacts: (shared.contacts || []).filter((c) => c.businessId === businessId),
    products: (shared.products || []).filter((p) => p.businessId === businessId),
    purchases: (shared.purchases || []).filter((p) => p.businessId === businessId),
    sales: (shared.sales || []).filter((s) => s.businessId === businessId),
    expenseCategories: (shared.expenseCategories || []).filter((ec) => ec.businessId === businessId),
    expenses: (shared.expenses || []).filter((e) => e.businessId === businessId),
    stockAdjustments: (shared.stockAdjustments || []).filter((a) => a.businessId === businessId),
    stockTransfers: (shared.stockTransfers || []).filter((t) => t.businessId === businessId),
    stockInventories: (shared.stockInventories || []).filter((i) => i.businessId === businessId),
    registerLogs: (shared.registerLogs || []).filter((r) => r.businessId === businessId),
    barcodeSettings: (shared.barcodeSettings || []).filter((bs) => bs.businessId === businessId),
  };
}

const USER_ACCESS_CACHE_TTL_MS = 60_000;
let cachedAccessProfile: CloudUserAccessProfile | null = null;
let cachedAccessProfileUid: string | null = null;
let cachedAccessProfileFetchedAt = 0;
let inFlightAccessProfileUid: string | null = null;
let inFlightAccessProfilePromise: Promise<CloudUserAccessProfile | null> | null = null;

export function invalidateUserAccessProfileCache(uid?: string): void {
  if (!uid || uid === cachedAccessProfileUid) {
    cachedAccessProfile = null;
    cachedAccessProfileUid = null;
    cachedAccessProfileFetchedAt = 0;
  }
  if (!uid || uid === inFlightAccessProfileUid) {
    inFlightAccessProfileUid = null;
    inFlightAccessProfilePromise = null;
  }
}

/**
 * Fetch the authenticated user's authoritative RBAC / multi-tenant access profile from /user_access/{uid}
 * Uses a short-lived in-memory cache + in-flight deduplication so routine writes skip redundant getDoc roundtrips.
 */
export async function fetchCurrentUserAccessProfile(options?: {
  forceRefresh?: boolean;
}): Promise<CloudUserAccessProfile | null> {
  try {
    await auth.authStateReady().catch(() => {});
    const currentUser = auth.currentUser;
    if (!currentUser) {
      invalidateUserAccessProfileCache();
      return null;
    }

    const uid = currentUser.uid;
    const now = Date.now();
    if (
      !options?.forceRefresh &&
      cachedAccessProfileUid === uid &&
      now - cachedAccessProfileFetchedAt < USER_ACCESS_CACHE_TTL_MS
    ) {
      return cachedAccessProfile;
    }

    if (!options?.forceRefresh && inFlightAccessProfilePromise && inFlightAccessProfileUid === uid) {
      return await inFlightAccessProfilePromise;
    }

    const fetchPromise = (async (): Promise<CloudUserAccessProfile | null> => {
      try {
        const accessRef = doc(db, USER_ACCESS_COLLECTION, uid);
        const snap = await getDoc(accessRef);
        const profile = snap.exists() ? (snap.data() as CloudUserAccessProfile) : null;
        if (auth.currentUser?.uid === uid) {
          cachedAccessProfile = profile;
          cachedAccessProfileUid = uid;
          cachedAccessProfileFetchedAt = Date.now();
        }
        return profile;
      } catch {
        return cachedAccessProfileUid === uid ? cachedAccessProfile : null;
      } finally {
        if (inFlightAccessProfileUid === uid) {
          inFlightAccessProfileUid = null;
          inFlightAccessProfilePromise = null;
        }
      }
    })();

    inFlightAccessProfileUid = uid;
    inFlightAccessProfilePromise = fetchPromise;
    return await fetchPromise;
  } catch {
    return null;
  }
}

function buildUserAccessDirectoryDigest(usersToSync: any[], roles: any[]): string {
  const rolePermMap = new Map<string, string>();
  for (const r of roles || []) {
    if (!r?.id) continue;
    const perms = Array.isArray(r.permissions) ? [...r.permissions].sort().join(',') : '';
    rolePermMap.set(r.id, perms);
  }
  return usersToSync
    .map((u) => {
      const locs = Array.isArray(u.locationIds) ? [...u.locationIds].sort().join(',') : '';
      const perms = rolePermMap.get(u.roleId) || '';
      return `${u.firebaseUid}|${u.id}|${u.businessId || 'biz-1'}|${u.email || ''}|${u.roleId}|${perms}|${locs}|${u.isActive !== false ? '1' : '0'}`;
    })
    .sort()
    .join(';');
}

/**
 * Synchronize /user_access/{firebaseUid} directory entries so Firestore rules can enforce
 * server-side businessId, locationIds, and RBAC permissions for all Firebase users.
 */
export async function syncUserAccessDirectory(
  shared: ERPSharedData,
  targetBusinessId?: string,
  options?: { force?: boolean }
): Promise<void> {
  if (!auth.currentUser) return;
  const currentUid = auth.currentUser.uid;
  const isRoot = isCurrentFirebaseRootAdmin();

  const usersToSync = (shared.users || []).filter((u) => {
    if (!u || !u.firebaseUid || !VALID_ID_REGEX.test(u.firebaseUid)) return false;
    if (targetBusinessId && u.businessId !== targetBusinessId) return false;
    // Non-root tenant admins cannot modify their own /user_access entry (anti-self-escalation)
    if (!isRoot && u.firebaseUid === currentUid) return false;
    return true;
  });

  if (usersToSync.length === 0) return;

  const digestKey = `${currentUid}:${targetBusinessId || '*'}`;
  const digest = buildUserAccessDirectoryDigest(usersToSync, shared.roles || []);
  if (!options?.force && lastSyncedUserAccessDigestByKey.get(digestKey) === digest) {
    return;
  }

  const nowIso = new Date().toISOString();
  const batchSize = 400;
  const batchCommits: Promise<void>[] = [];
  for (let i = 0; i < usersToSync.length; i += batchSize) {
    const batch = writeBatch(db);
    const chunk = usersToSync.slice(i, i + batchSize);
    for (const u of chunk) {
      const role = (shared.roles || []).find((r) => r.id === u.roleId);
      const permissions = Array.isArray(role?.permissions) ? role!.permissions : [];
      const accessDoc: CloudUserAccessProfile = {
        uid: u.firebaseUid!,
        userId: u.id,
        businessId: u.businessId || 'biz-1',
        email: u.email,
        roleId: u.roleId,
        permissions,
        locationIds: Array.isArray(u.locationIds) ? u.locationIds : [],
        isActive: u.isActive !== false,
        updatedAt: nowIso,
      };
      batch.set(doc(db, USER_ACCESS_COLLECTION, u.firebaseUid!), accessDoc, { merge: true });
    }
    batchCommits.push(batch.commit());
  }
  await Promise.all(batchCommits);
  lastSyncedUserAccessDigestByKey.set(digestKey, digest);
}

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function getUtf8ByteLength(str: string): number {
  if (utf8Encoder) {
    return utf8Encoder.encode(str).length;
  }
  return str.length * 3;
}

function splitStringByUtf8Bytes(str: string, maxBytes: number): string[] {
  if (!str) return [];
  if (getUtf8ByteLength(str) <= maxBytes) return [str];

  const chunks: string[] = [];
  let start = 0;
  while (start < str.length) {
    // Conservative lower-bound character step (worst-case 4 UTF-8 bytes per UTF-16 char)
    let end = Math.min(str.length, start + Math.max(1, Math.floor(maxBytes / 3)));
    // Grow in steps while still safely below maxBytes
    while (end < str.length && getUtf8ByteLength(str.slice(start, end)) <= maxBytes) {
      const nextStep = Math.min(str.length, end + 50000);
      if (getUtf8ByteLength(str.slice(start, nextStep)) <= maxBytes) {
        end = nextStep;
      } else {
        break;
      }
    }
    // Binary search exact boundary between end and Math.min(str.length, end + 50000)
    let lo = end;
    let hi = Math.min(str.length, end + 50000);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (getUtf8ByteLength(str.slice(start, mid)) <= maxBytes) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    end = lo;
    // Shrink if even the initial estimate exceeded maxBytes (e.g. pure 4-byte emoji payload)
    while (end > start + 1 && getUtf8ByteLength(str.slice(start, end)) > maxBytes) {
      end = Math.max(start + 1, Math.floor((start + end) / 2));
    }
    // Avoid splitting a UTF-16 surrogate pair
    if (end < str.length && end > start) {
      const code = str.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        end -= 1;
      }
    }
    if (end <= start) {
      end = start + 1;
    }
    chunks.push(str.slice(start, end));
    start = end;
  }
  return chunks;
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number
): Promise<T[]> {
  if (tasks.length === 0) return [];
  const results: T[] = new Array(tasks.length);
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency), tasks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < tasks.length) {
        const idx = nextIdx++;
        results[idx] = await tasks[idx]();
      }
    })
  );
  return results;
}

const knownChunkCountByDocId = new Map<string, number>();

async function writeERPStatePayloadDoc(
  targetDocId: string,
  businessId: string,
  payloadStr: string,
  updatedAt: string
): Promise<void> {
  const headerRef = doc(db, CLOUD_STATE_COLLECTION, targetDocId);
  const prevChunkCount = knownChunkCountByDocId.get(targetDocId);

  if (getUtf8ByteLength(payloadStr) <= INLINE_PAYLOAD_MAX_BYTES) {
    await setDoc(
      headerRef,
      {
        id: targetDocId,
        businessId,
        updatedAt,
        payload: payloadStr,
        chunkCount: 0,
      },
      { merge: true }
    );
    knownChunkCountByDocId.set(targetDocId, 0);
    // Clean up old chunks only if this document was previously chunked
    if (prevChunkCount && prevChunkCount > 0) {
      try {
        const existingChunksSnap = await getDocs(collection(db, CLOUD_STATE_COLLECTION, targetDocId, 'chunks'));
        const staleRefs = existingChunksSnap.docs.map((d) => d.ref);
        for (let i = 0; i < staleRefs.length; i += 400) {
          const delBatch = writeBatch(db);
          staleRefs.slice(i, i + 400).forEach((ref) => delBatch.delete(ref));
          await delBatch.commit();
        }
      } catch {
        // Non-fatal chunk cleanup failure
      }
    }
    return;
  }

  // Split large payloads (e.g., 10,000+ products) into UTF-8 byte-bounded subcollection chunks
  const chunks = splitStringByUtf8Bytes(payloadStr, CHUNK_SIZE_BYTES);

  // Write chunks in small batches (4 chunks ~2.4MB max per batch) with bounded concurrency
  const chunkBatchSize = 4;
  const chunkTasks: Array<() => Promise<void>> = [];
  for (let i = 0; i < chunks.length; i += chunkBatchSize) {
    const startIdx = i;
    chunkTasks.push(async () => {
      const batch = writeBatch(db);
      for (let j = startIdx; j < Math.min(startIdx + chunkBatchSize, chunks.length); j++) {
        const chunkId = `chunk_${j}`;
        const chunkRef = doc(db, CLOUD_STATE_COLLECTION, targetDocId, 'chunks', chunkId);
        batch.set(chunkRef, {
          id: chunkId,
          stateId: targetDocId,
          businessId,
          index: j,
          data: chunks[j],
          updatedAt,
        });
      }
      await batch.commit();
    });
  }
  await runWithConcurrency(chunkTasks, 3);

  await setDoc(
    headerRef,
    {
      id: targetDocId,
      businessId,
      updatedAt,
      payload: '',
      chunkCount: chunks.length,
    },
    { merge: true }
  );
  knownChunkCountByDocId.set(targetDocId, chunks.length);

  // Best-effort cleanup of stale trailing chunks only when chunkCount shrunk or was unknown
  if (prevChunkCount === undefined || prevChunkCount > chunks.length) {
    try {
      const existingChunksSnap = await getDocs(collection(db, CLOUD_STATE_COLLECTION, targetDocId, 'chunks'));
      const staleRefs = existingChunksSnap.docs
        .filter((d) => {
          const idx = Number(d.data()?.index);
          return Number.isFinite(idx) && idx >= chunks.length;
        })
        .map((d) => d.ref);
      for (let i = 0; i < staleRefs.length; i += 400) {
        const delBatch = writeBatch(db);
        staleRefs.slice(i, i + 400).forEach((ref) => delBatch.delete(ref));
        await delBatch.commit();
      }
    } catch {
      // Non-fatal chunk cleanup failure
    }
  }
}

async function readERPStatePayloadDoc(
  targetDocId: string,
  docData: Record<string, any>
): Promise<ERPSharedData | null> {
  const chunkCount = typeof docData.chunkCount === 'number' ? docData.chunkCount : 0;
  knownChunkCountByDocId.set(targetDocId, chunkCount);
  if (chunkCount > 0) {
    const chunksSnap = await getDocs(collection(db, CLOUD_STATE_COLLECTION, targetDocId, 'chunks'));
    const chunkMap = new Map<number, string>();
    chunksSnap.docs.forEach((d) => {
      const dData = d.data();
      if (typeof dData?.index === 'number' && typeof dData?.data === 'string') {
        chunkMap.set(dData.index, dData.data);
      }
    });
    const orderedParts: string[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const part = chunkMap.get(i);
      if (typeof part !== 'string') {
        throw new Error(`Missing ERP state chunk ${i}/${chunkCount} for ${targetDocId}`);
      }
      orderedParts.push(part);
    }
    const assembled = orderedParts.join('');
    return JSON.parse(assembled) as ERPSharedData;
  }

  if (typeof docData.payload === 'string' && docData.payload.length > 0) {
    return JSON.parse(docData.payload) as ERPSharedData;
  }

  return null;
}

export async function flushQueuedEntityDeletionsToFirestore(options?: {
  isRoot?: boolean;
  accessProfile?: CloudUserAccessProfile | null;
}): Promise<void> {
  if (!auth.currentUser) return;
  const queued = getQueuedCloudEntityDeletions();
  if (queued.length === 0) return;

  const isRoot = options?.isRoot ?? isCurrentFirebaseRootAdmin();

  let accessProfile = options?.accessProfile;
  if (!isRoot && accessProfile === undefined) {
    accessProfile = await fetchCurrentUserAccessProfile();
  }
  if (!isRoot && (!accessProfile || !accessProfile.isActive)) return;

  const perms = new Set(accessProfile?.permissions || []);
  const canDeleteCollection = (colName: string): boolean => {
    if (isRoot) return true;
    switch (colName) {
      case 'businesses':
        return false; // Only root/platform admin can delete businesses in rules
      case 'locations':
        return perms.has('manage_locations');
      case 'users':
        return perms.has('manage_users');
      case 'roles':
        return perms.has('manage_roles');
      case 'contacts':
        return perms.has('manage_contacts') && (perms.has('manage_businesses') || perms.has('manage_settings'));
      case 'products':
      case 'categories':
      case 'sub_categories':
      case 'brands':
      case 'units':
      case 'variation_templates':
        return perms.has('manage_products');
      case 'purchases':
        return perms.has('manage_purchases');
      case 'sales':
        return perms.has('manage_sales') && (perms.has('manage_businesses') || perms.has('manage_settings'));
      case 'expenses':
      case 'expense_categories':
        return perms.has('manage_expenses');
      case 'stock_adjustments':
      case 'stock_transfers':
      case 'stock_inventories':
        return perms.has('adjust_stock');
      case 'register_logs':
        return perms.has('manage_businesses');
      case 'barcode_settings':
        return perms.has('manage_products') || perms.has('print_barcodes') || perms.has('manage_settings');
      default:
        return false;
    }
  };

  const allowedEntries = queued.filter(
    (entry) => VALID_ID_REGEX.test(entry.id) && canDeleteCollection(entry.collection)
  );
  if (allowedEntries.length === 0) return;

  const processed: QueuedEntityDeletion[] = [];
  const batchSize = 400;
  for (let i = 0; i < allowedEntries.length; i += batchSize) {
    const chunk = allowedEntries.slice(i, i + batchSize);
    const batch = writeBatch(db);
    chunk.forEach((entry) => {
      batch.delete(doc(db, entry.collection, entry.id));
    });
    try {
      await batch.commit();
      processed.push(...chunk);
    } catch {
      // Fallback per-document delete so one unauthorized/missing doc doesn't block valid deletes
      for (const entry of chunk) {
        try {
          const singleBatch = writeBatch(db);
          singleBatch.delete(doc(db, entry.collection, entry.id));
          await singleBatch.commit();
          processed.push(entry);
        } catch {
          // Drop non-deletable legacy/unowned entries or retry later
          processed.push(entry);
        }
      }
    }
  }

  if (processed.length > 0) {
    removeQueuedCloudEntityDeletions(processed);
  }
}

const recentCloudWriteTimestamps = new Set<string>();
const lastMirroredTenantUpdatedAtByBiz = new Map<string, string>();
let lastSyncedUid: string | null = null;
let lastSyncedMasterPayload: string | null = null;
const lastSyncedTenantPayloadByBiz = new Map<string, string>();
const lastSyncedUserAccessDigestByKey = new Map<string, string>();

export function resetCloudSyncWriteCaches(): void {
  lastSyncedUid = null;
  lastSyncedMasterPayload = null;
  lastSyncedTenantPayloadByBiz.clear();
  lastSyncedUserAccessDigestByKey.clear();
  knownChunkCountByDocId.clear();
  lastMirroredTenantUpdatedAtByBiz.clear();
  invalidateUserAccessProfileCache();
}

function ensureSyncCacheMatchesUid(uid: string | null): void {
  if (uid !== lastSyncedUid) {
    lastSyncedUid = uid;
    lastSyncedMasterPayload = null;
    lastSyncedTenantPayloadByBiz.clear();
    lastSyncedUserAccessDigestByKey.clear();
  }
}

function recordOwnCloudWriteTimestamp(updatedAt: string, mirroredBizIds: string[] = []): void {
  if (!updatedAt) return;
  recentCloudWriteTimestamps.add(updatedAt);
  if (recentCloudWriteTimestamps.size > 40) {
    const oldest = recentCloudWriteTimestamps.values().next().value;
    if (oldest !== undefined) recentCloudWriteTimestamps.delete(oldest);
  }
  for (const bizId of mirroredBizIds) {
    lastMirroredTenantUpdatedAtByBiz.set(bizId, updatedAt);
  }
}

export function reconcileTenantCollectionsIntoMaster(
  base: ERPSharedData,
  incoming: ERPSharedData,
  options?: {
    blockedDeletions?: QueuedEntityDeletion[];
    extraDeletedSaleIds?: Iterable<string>;
    extraDeletedPurchaseIds?: Iterable<string>;
    updateExistingCollections?: Set<string>;
  }
): { next: ERPSharedData; changed: boolean } {
  const queued = options?.blockedDeletions ?? getQueuedCloudEntityDeletions();
  const blockedByCollection = new Map<string, Set<string>>();
  for (const q of queued) {
    if (!q?.collection || !q?.id) continue;
    let set = blockedByCollection.get(q.collection);
    if (!set) {
      set = new Set<string>();
      blockedByCollection.set(q.collection, set);
    }
    set.add(q.id);
  }
  if (options?.extraDeletedSaleIds) {
    let set = blockedByCollection.get('sales');
    if (!set) {
      set = new Set<string>();
      blockedByCollection.set('sales', set);
    }
    for (const id of options.extraDeletedSaleIds) set.add(id);
  }
  if (options?.extraDeletedPurchaseIds) {
    let set = blockedByCollection.get('purchases');
    if (!set) {
      set = new Set<string>();
      blockedByCollection.set('purchases', set);
    }
    for (const id of options.extraDeletedPurchaseIds) set.add(id);
  }

  let changed = false;

  const mergeArray = <T extends { id: string }>(
    baseArr: T[] | undefined,
    incArr: T[] | undefined,
    collectionName: string,
    placement: 'prepend' | 'append',
    sortFn?: (a: T, b: T) => number
  ): T[] => {
    const baseList = Array.isArray(baseArr) ? [...baseArr] : [];
    const incList = Array.isArray(incArr) ? incArr : [];
    if (incList.length === 0) return baseList;

    const blocked = blockedByCollection.get(collectionName);
    const allowUpdateExisting = options?.updateExistingCollections?.has(collectionName) ?? false;
    const indexById = new Map<string, number>();
    baseList.forEach((item, idx) => {
      if (item?.id) indexById.set(item.id, idx);
    });

    const additions: T[] = [];
    let localChanged = false;
    for (const item of incList) {
      if (!item?.id) continue;
      if (blocked?.has(item.id)) continue;
      const existingIdx = indexById.get(item.id);
      if (existingIdx === undefined) {
        additions.push(item);
        indexById.set(item.id, -1);
        localChanged = true;
      } else if (
        allowUpdateExisting &&
        existingIdx >= 0 &&
        JSON.stringify(baseList[existingIdx]) !== JSON.stringify(item)
      ) {
        baseList[existingIdx] = item;
        localChanged = true;
      }
    }

    if (!localChanged) return baseList;
    changed = true;
    const combined =
      placement === 'prepend' ? [...additions, ...baseList] : [...baseList, ...additions];
    if (sortFn) {
      combined.sort(sortFn);
    }
    return combined;
  };

  const next: ERPSharedData = {
    ...base,
    categories: mergeArray(base.categories, incoming.categories, 'categories', 'append'),
    subCategories: mergeArray(base.subCategories, incoming.subCategories, 'sub_categories', 'append'),
    brands: mergeArray(base.brands, incoming.brands, 'brands', 'append'),
    units: mergeArray(base.units, incoming.units, 'units', 'append'),
    variationTemplates: mergeArray(
      base.variationTemplates,
      incoming.variationTemplates,
      'variation_templates',
      'append'
    ),
    contacts: mergeArray(base.contacts, incoming.contacts, 'contacts', 'append'),
    products: mergeArray(base.products, incoming.products, 'products', 'append'),
    purchases: mergeArray(
      base.purchases,
      incoming.purchases,
      'purchases',
      'prepend',
      (a, b) => (b.purchaseDate || '').localeCompare(a.purchaseDate || '')
    ),
    sales: mergeArray(
      base.sales,
      incoming.sales,
      'sales',
      'prepend',
      (a, b) => (b.saleDate || '').localeCompare(a.saleDate || '')
    ),
    expenseCategories: mergeArray(
      base.expenseCategories,
      incoming.expenseCategories,
      'expense_categories',
      'append'
    ),
    expenses: mergeArray(base.expenses, incoming.expenses, 'expenses', 'prepend'),
    stockAdjustments: mergeArray(
      base.stockAdjustments,
      incoming.stockAdjustments,
      'stock_adjustments',
      'prepend'
    ),
    stockTransfers: mergeArray(
      base.stockTransfers,
      incoming.stockTransfers,
      'stock_transfers',
      'prepend'
    ),
    stockInventories: mergeArray(
      base.stockInventories,
      incoming.stockInventories,
      'stock_inventories',
      'prepend'
    ),
    registerLogs: mergeArray(base.registerLogs, incoming.registerLogs, 'register_logs', 'prepend'),
    barcodeSettings: mergeArray(
      base.barcodeSettings,
      incoming.barcodeSettings,
      'barcode_settings',
      'append'
    ),
  };

  return { next, changed };
}

async function saveERPStateToCloudInternal(
  state: ERPState | ERPSharedData,
  explicitUpdatedAt?: string,
  options?: { businessId?: string; force?: boolean }
): Promise<{ ok: boolean; skippedDueToSize?: boolean; error?: string }> {
  let targetDocId = CLOUD_MASTER_DOC_ID;
  let path = `${CLOUD_STATE_COLLECTION}/${CLOUD_MASTER_DOC_ID}`;

  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      return { ok: false, error: 'Authentification Firebase requise.' };
    }

    ensureSyncCacheMatchesUid(auth.currentUser.uid);
    const isRoot = isCurrentFirebaseRootAdmin();
    const forceWrite = Boolean(options?.force);

    const rawShared: ERPSharedData =
      'isAuthenticated' in state ? extractSharedERPData(state as ERPState) : (state as ERPSharedData);
    let sanitizedShared: ERPSharedData = {
      ...rawShared,
      users: sanitizeUsersForCloud(rawShared.users || []),
    };

    const resolvedBusinessId =
      options?.businessId ||
      ('currentBusinessId' in state ? (state as ERPState).currentBusinessId : undefined) ||
      sanitizedShared.businesses?.[0]?.id ||
      'biz-1';

    const updatedAt = explicitUpdatedAt || new Date().toISOString();

    if (!isRoot) {
      const accessProfile = await fetchCurrentUserAccessProfile();
      if (!accessProfile || !accessProfile.isActive) {
        return { ok: false, error: 'Profil d’accès Firestore introuvable ou inactif.' };
      }
      targetDocId = accessProfile.businessId || resolvedBusinessId;
      path = `${CLOUD_STATE_COLLECTION}/${targetDocId}`;
      recordOwnCloudWriteTimestamp(updatedAt, [targetDocId]);
      const tenantData = extractTenantSharedData(sanitizedShared, targetDocId);
      const payload = JSON.stringify(tenantData);

      const tasks: Promise<void>[] = [];
      if (forceWrite || lastSyncedTenantPayloadByBiz.get(targetDocId) !== payload) {
        tasks.push(
          writeERPStatePayloadDoc(targetDocId, targetDocId, payload, updatedAt).then(() => {
            lastSyncedTenantPayloadByBiz.set(targetDocId, payload);
          })
        );
      }
      if (
        accessProfile.permissions.includes('manage_users') &&
        accessProfile.permissions.includes('manage_roles')
      ) {
        tasks.push(
          syncUserAccessDirectory(sanitizedShared, targetDocId, { force: forceWrite }).catch(() => {})
        );
      }
      tasks.push(
        flushQueuedEntityDeletionsToFirestore({ isRoot: false, accessProfile }).catch(() => {})
      );
      await Promise.all(tasks);
      return { ok: true };
    }

    // Root Admin: check concurrent non-root writes across businesses in parallel instead of sequentially
    const queuedDeletions = getQueuedCloudEntityDeletions();
    const businessesToInspect = (sanitizedShared.businesses || [])
      .slice(0, 10)
      .filter((biz) => Boolean(biz?.id && VALID_ID_REGEX.test(biz.id)));

    const tenantChecks = await Promise.all(
      businessesToInspect.map(async (biz) => {
        try {
          const tenantSnap = await getDoc(doc(db, CLOUD_STATE_COLLECTION, biz.id));
          if (!tenantSnap.exists()) return null;
          const tenantMeta = tenantSnap.data();
          const tenantUpdatedAt =
            typeof tenantMeta?.updatedAt === 'string' ? tenantMeta.updatedAt : '';
          if (
            !tenantMeta ||
            (tenantUpdatedAt &&
              (recentCloudWriteTimestamps.has(tenantUpdatedAt) ||
                lastMirroredTenantUpdatedAtByBiz.get(biz.id) === tenantUpdatedAt))
          ) {
            return null;
          }
          const tenantParsed = await readERPStatePayloadDoc(biz.id, tenantMeta);
          return { bizId: biz.id, tenantUpdatedAt, tenantParsed };
        } catch {
          return null;
        }
      })
    );

    for (const check of tenantChecks) {
      if (!check || !check.tenantParsed) continue;
      const reconciled = reconcileTenantCollectionsIntoMaster(sanitizedShared, check.tenantParsed, {
        blockedDeletions: queuedDeletions,
      });
      if (reconciled.changed) {
        sanitizedShared = reconciled.next;
      }
      if (check.tenantUpdatedAt) {
        lastMirroredTenantUpdatedAtByBiz.set(check.bizId, check.tenantUpdatedAt);
      }
    }

    const mirroredBizIds = (sanitizedShared.businesses || [])
      .map((b) => b?.id)
      .filter((id): id is string => Boolean(id));
    recordOwnCloudWriteTimestamp(updatedAt, mirroredBizIds);

    const masterPayload = JSON.stringify(sanitizedShared);
    const shouldWriteMaster = forceWrite || lastSyncedMasterPayload !== masterPayload;

    const writeTasks: Promise<void>[] = [];
    if (shouldWriteMaster) {
      writeTasks.push(
        writeERPStatePayloadDoc(CLOUD_MASTER_DOC_ID, resolvedBusinessId, masterPayload, updatedAt).then(
          () => {
            lastSyncedMasterPayload = masterPayload;
          }
        )
      );
    }

    // Parallel tenant isolation mirrors (skip businesses whose tenant payload hasn't changed!)
    for (const biz of sanitizedShared.businesses || []) {
      if (!biz?.id) continue;
      const tenantPayload = JSON.stringify(extractTenantSharedData(sanitizedShared, biz.id));
      if (forceWrite || lastSyncedTenantPayloadByBiz.get(biz.id) !== tenantPayload) {
        const bizId = biz.id;
        writeTasks.push(
          writeERPStatePayloadDoc(bizId, bizId, tenantPayload, updatedAt)
            .then(() => {
              lastSyncedTenantPayloadByBiz.set(bizId, tenantPayload);
            })
            .catch(() => {})
        );
      }
    }

    // Only write user_access docs if users/roles access directory changed (or force)
    writeTasks.push(
      syncUserAccessDirectory(sanitizedShared, undefined, { force: forceWrite }).catch(() => {})
    );
    writeTasks.push(
      flushQueuedEntityDeletionsToFirestore({ isRoot: true }).catch(() => {})
    );

    await Promise.all(writeTasks);
    return { ok: true };
  } catch (err: any) {
    if ((err as any)?.code === 'permission-denied') {
      invalidateUserAccessProfileCache();
    }
    if (auth.currentUser) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    return { ok: false, error: err?.message || 'Échec de la sauvegarde dans erp_state' };
  }
}

/**
 * Save ERP Shared Data to Firebase Firestore.
 * - Root admin persists `master_erp_state` (inline or chunked), mirrors active tenant `erp_state/{businessId}`, and updates `user_access`.
 * - Non-root verified users persist ONLY their isolated tenant document `erp_state/{businessId}`.
 */
let cloudStateWriteQueue: Promise<any> = Promise.resolve();

export async function saveERPStateToCloud(
  state: ERPState | ERPSharedData,
  explicitUpdatedAt?: string,
  options?: { businessId?: string; force?: boolean }
): Promise<boolean> {
  const queuedTask = cloudStateWriteQueue.then(() =>
    saveERPStateToCloudInternal(state, explicitUpdatedAt, options)
  );
  cloudStateWriteQueue = queuedTask.catch(() => ({ ok: false }));
  const res = await queuedTask;
  return res.ok;
}

/**
 * Load ERP Shared Data from Firebase Firestore with tenant scoping & status metadata
 */
export async function loadERPStateFromCloudDetailed(
  preferredBusinessId?: string
): Promise<CloudStateLoadResult> {
  let targetDocId = CLOUD_MASTER_DOC_ID;
  let path = `${CLOUD_STATE_COLLECTION}/${CLOUD_MASTER_DOC_ID}`;

  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      return { status: 'error', data: null };
    }

    ensureSyncCacheMatchesUid(auth.currentUser.uid);
    const isRoot = isCurrentFirebaseRootAdmin();
    let accessProfile: CloudUserAccessProfile | null = null;

    if (!isRoot) {
      accessProfile = await fetchCurrentUserAccessProfile({ forceRefresh: true });
      if (!accessProfile || !accessProfile.isActive) {
        return {
          status: 'missing',
          data: null,
          accessProfile,
          accessError:
            "Profil d'accès cloud (/user_access) introuvable ou inactif. Demandez à l'administrateur de synchroniser votre compte.",
        };
      }
      targetDocId = accessProfile.businessId || preferredBusinessId || 'biz-1';
      path = `${CLOUD_STATE_COLLECTION}/${targetDocId}`;
    }

    const getDocWithOfflineRetry = async (docRef: ReturnType<typeof doc>) => {
      const delays = [500, 1000];
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          return await getDoc(docRef);
        } catch (err) {
          if (!isTransientOfflineFirestoreError(err)) {
            throw err;
          }
          if (attempt < delays.length && (typeof navigator === 'undefined' || navigator.onLine)) {
            await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
            continue;
          }
          try {
            return await getDocFromCache(docRef);
          } catch {
            throw err;
          }
        }
      }
      return await getDoc(docRef);
    };

    const snap = await getDocWithOfflineRetry(doc(db, CLOUD_STATE_COLLECTION, targetDocId));
    if (snap.exists()) {
      const data = snap.data();
      if (data) {
        let parsed = await readERPStatePayloadDoc(targetDocId, data);
        if (parsed) {
          const masterUpdatedAt = typeof data.updatedAt === 'string' ? data.updatedAt : undefined;

          // Root Admin: reconcile any newer records saved in isolated tenant docs (`erp_state/{bizId}`) in parallel
          if (isRoot && Array.isArray(parsed.businesses) && parsed.businesses.length > 0) {
            const masterMs = masterUpdatedAt ? Date.parse(masterUpdatedAt) : 0;
            const queuedDeletions = getQueuedCloudEntityDeletions();
            const businessesToCheck = parsed.businesses
              .slice(0, 10)
              .filter((biz) => Boolean(biz?.id && VALID_ID_REGEX.test(biz.id)));

            const tenantResults = await Promise.all(
              businessesToCheck.map(async (biz) => {
                try {
                  const tenantSnap = await getDoc(doc(db, CLOUD_STATE_COLLECTION, biz.id));
                  if (!tenantSnap.exists()) return null;
                  const tenantMeta = tenantSnap.data();
                  if (!tenantMeta) return null;
                  const tenantUpdatedAt =
                    typeof tenantMeta.updatedAt === 'string' ? tenantMeta.updatedAt : '';
                  if (tenantUpdatedAt) {
                    lastMirroredTenantUpdatedAtByBiz.set(biz.id, tenantUpdatedAt);
                  }
                  const tenantMs = tenantUpdatedAt ? Date.parse(tenantUpdatedAt) : 0;
                  if (masterMs && tenantMs && tenantMs <= masterMs) return null;

                  const tenantParsed = await readERPStatePayloadDoc(biz.id, tenantMeta);
                  return tenantParsed ? { tenantParsed } : null;
                } catch {
                  return null;
                }
              })
            );

            for (const tr of tenantResults) {
              if (!tr?.tenantParsed) continue;
              const reconciled = reconcileTenantCollectionsIntoMaster(parsed, tr.tenantParsed, {
                blockedDeletions: queuedDeletions,
                updateExistingCollections: new Set([
                  'sales',
                  'purchases',
                  'register_logs',
                  'stock_inventories',
                ]),
              });
              if (reconciled.changed) {
                parsed = reconciled.next;
              }
            }
          }

          return {
            status: 'found',
            data: parsed,
            updatedAt: masterUpdatedAt,
            accessProfile,
          };
        }
      }
      return { status: 'missing', data: null, accessProfile };
    }
    return { status: 'missing', data: null, accessProfile };
  } catch (err) {
    const offline = isTransientOfflineFirestoreError(err) || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (offline) {
      console.warn(`Firestore offline while reading ${path}:`, err instanceof Error ? err.message : err);
      return { status: 'error', data: null, isOffline: true };
    }
    if (auth.currentUser) {
      handleFirestoreError(err, OperationType.GET, path);
    }
    return { status: 'error', data: null };
  }
}

/**
 * Load ERP Shared Data from Firebase Firestore
 */
export async function loadERPStateFromCloud(preferredBusinessId?: string): Promise<ERPSharedData | null> {
  const result = await loadERPStateFromCloudDetailed(preferredBusinessId);
  return result.data;
}

/**
 * Real-time subscription to cloud ERP updates (scoped to master_erp_state for root admin or erp_state/{businessId} for tenant members)
 */
export function subscribeToERPStateCloud(
  onUpdate: (data: ERPSharedData, updatedAt?: string) => void,
  onError?: (err: any) => void,
  preferredBusinessId?: string,
  options?: { forceTenantDoc?: boolean }
): () => void {
  if (!auth.currentUser) {
    return () => {};
  }

  const isRoot = isCurrentFirebaseRootAdmin();
  const useTenantDoc = Boolean(options?.forceTenantDoc || !isRoot);
  if (useTenantDoc && !preferredBusinessId) {
    return () => {};
  }

  const targetDocId = useTenantDoc ? preferredBusinessId! : CLOUD_MASTER_DOC_ID;
  const docRef = doc(db, CLOUD_STATE_COLLECTION, targetDocId);
  const path = `${CLOUD_STATE_COLLECTION}/${targetDocId}`;
  let snapshotSeq = 0;

  const unsubscribe = onSnapshot(
    docRef,
    (snapshot) => {
      // Ignore local optimistic write echoes while our own state update is being committed
      if (snapshot.metadata.hasPendingWrites) return;
      if (snapshot.exists()) {
        const currentSeq = ++snapshotSeq;
        const data = snapshot.data();
        if (!data) return;
        void readERPStatePayloadDoc(targetDocId, data)
          .then((parsed) => {
            if (currentSeq !== snapshotSeq || !parsed) return;
            onUpdate(
              parsed,
              typeof data.updatedAt === 'string' ? data.updatedAt : undefined
            );
          })
          .catch((parseErr) => {
            console.error('Failed to load/parse incoming cloud ERP state:', parseErr);
          });
      }
    },
    (error) => {
      if (isTransientOfflineFirestoreError(error)) {
        console.warn(`Firestore listener offline on ${path}:`, error?.message || error);
      } else if (auth.currentUser) {
        handleFirestoreError(error, OperationType.GET, path);
      }
      if (onError) onError(error);
    }
  );

  return unsubscribe;
}

const VALID_SALE_PAYMENT_METHODS = new Set([
  'cash',
  'card',
  'mobile_money',
  'bank_transfer',
  'check',
]);

export function sanitizeSaleForFirestore(
  s: Sale,
  fallbackBusinessId = 'biz-1',
  fallbackLocationId = 'loc-1'
): Record<string, any> {
  const cleanItems = Array.isArray(s.items)
    ? s.items
        .filter((it) => it && typeof it === 'object')
        .slice(0, 500)
        .map((it) =>
          stripUndefinedFields({
            productId: sanitizeIdOrFallback(it.productId, 'prd-1'),
            variationId: sanitizeOptId(it.variationId),
            productName: String(it.productName || 'Article').slice(0, 250),
            unitPrice: safeNonNegNum(it.unitPrice),
            quantity: safeNonNegNum(it.quantity, 1),
            taxAmount: safeNonNegNum(it.taxAmount),
            discountAmount: safeNonNegNum(it.discountAmount),
            subtotal: safeNonNegNum(it.subtotal),
          })
        )
    : [];

  const status =
    s.status === 'final' || s.status === 'draft' || s.status === 'quotation'
      ? s.status
      : 'final';
  const paymentStatus =
    s.paymentStatus === 'paid' || s.paymentStatus === 'due' || s.paymentStatus === 'partial'
      ? s.paymentStatus
      : status === 'final'
      ? 'paid'
      : 'due';
  const paymentMethod = VALID_SALE_PAYMENT_METHODS.has(s.paymentMethod)
    ? s.paymentMethod
    : 'cash';

  const safeId = sanitizeIdOrFallback(s.id, `sal-${Date.now()}`);
  const safeInvoiceNo = (String(s.invoiceNo || '').trim() || safeId).slice(0, 128);

  return stripUndefinedFields(
    pickAllowedFields(
      {
        id: safeId,
        businessId: sanitizeIdOrFallback(s.businessId, fallbackBusinessId),
        locationId: sanitizeLocationIdOrFallback(s.locationId, fallbackLocationId),
        customerId: sanitizeIdOrFallback(s.customerId, 'cnt-walkin'),
        userId: sanitizeOptId(s.userId),
        invoiceNo: safeInvoiceNo,
        saleDate: String(s.saleDate || new Date().toISOString().split('T')[0]).slice(0, 64),
        status,
        paymentStatus,
        paymentMethod,
        items: cleanItems,
        discountAmount: safeNonNegNum(s.discountAmount),
        taxAmount: safeNonNegNum(s.taxAmount),
        totalAmount: safeNonNegNum(s.totalAmount),
        paidAmount: safeNonNegNum(s.paidAmount),
        dueAmount: safeNonNegNum(s.dueAmount),
        notes: s.notes !== undefined && s.notes !== null ? String(s.notes).slice(0, 2000) : undefined,
        isExpress: typeof s.isExpress === 'boolean' ? s.isExpress : undefined,
      },
      [
        'id',
        'businessId',
        'locationId',
        'customerId',
        'userId',
        'invoiceNo',
        'saleDate',
        'status',
        'paymentStatus',
        'paymentMethod',
        'items',
        'discountAmount',
        'taxAmount',
        'totalAmount',
        'paidAmount',
        'dueAmount',
        'notes',
        'isExpress',
      ]
    )
  );
}

/**
 * Persist a single sale/quotation directly to Firestore `/sales/{saleId}` so it syncs
 * immediately across cashiers and administrators.
 */
export async function saveSaleDocToFirestore(
  sale: Sale,
  fallbackBusinessId?: string,
  fallbackLocationId?: string
): Promise<{ ok: boolean; error?: string }> {
  const saleId = typeof sale?.id === 'string' ? sale.id.trim() : '';
  if (!VALID_ID_REGEX.test(saleId)) {
    return { ok: false, error: 'Identifiant de vente invalide.' };
  }
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      return { ok: false, error: 'Authentification Firebase requise.' };
    }
    const isRoot = isCurrentFirebaseRootAdmin();
    let effectiveBizId = fallbackBusinessId || sale.businessId || 'biz-1';
    if (!isRoot) {
      const accessProfile = await fetchCurrentUserAccessProfile();
      if (!accessProfile || !accessProfile.isActive) {
        return {
          ok: false,
          error: "Profil d'accès Firestore (/user_access) introuvable ou inactif.",
        };
      }
      effectiveBizId = accessProfile.businessId || effectiveBizId;
    }

    const cleanSale = sanitizeSaleForFirestore(
      { ...sale, businessId: isRoot ? sale.businessId || effectiveBizId : effectiveBizId },
      effectiveBizId,
      fallbackLocationId || sale.locationId || 'loc-1'
    );
    await setDoc(doc(db, 'sales', saleId), cleanSale);
    return { ok: true };
  } catch (err: any) {
    if ((err as any)?.code === 'permission-denied') {
      invalidateUserAccessProfileCache();
    }
    if (auth.currentUser) {
      handleFirestoreError(err, OperationType.WRITE, `sales/${saleId}`);
    }
    return { ok: false, error: err?.message || 'Échec sauvegarde /sales' };
  }
}

/**
 * Batch-persist imported sales/quotations directly to Firestore `/sales`
 */
export async function saveMultipleSaleDocsToFirestore(
  sales: Sale[],
  fallbackBusinessId?: string,
  fallbackLocationId?: string
): Promise<{ ok: boolean; error?: string }> {
  const validSales = (sales || []).filter((s) => s?.id && VALID_ID_REGEX.test(s.id));
  if (validSales.length === 0) return { ok: true };
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      return { ok: false, error: 'Authentification Firebase requise.' };
    }
    const isRoot = isCurrentFirebaseRootAdmin();
    let forcedBizId: string | undefined;
    if (!isRoot) {
      const accessProfile = await fetchCurrentUserAccessProfile();
      if (!accessProfile || !accessProfile.isActive) {
        return { ok: false, error: "Profil d'accès Firestore introuvable ou inactif." };
      }
      forcedBizId = accessProfile.businessId;
    }

    const batchSize = 400;
    const batchTasks: Array<() => Promise<void>> = [];
    for (let i = 0; i < validSales.length; i += batchSize) {
      const chunk = validSales.slice(i, i + batchSize);
      batchTasks.push(async () => {
        const batch = writeBatch(db);
        for (const s of chunk) {
          const effBiz = forcedBizId || s.businessId || fallbackBusinessId || 'biz-1';
          const cleanSale = sanitizeSaleForFirestore(
            { ...s, businessId: effBiz },
            effBiz,
            fallbackLocationId || s.locationId || 'loc-1'
          );
          batch.set(doc(db, 'sales', s.id), cleanSale);
        }
        await batch.commit();
      });
    }
    await runWithConcurrency(batchTasks, 4);
    return { ok: true };
  } catch (err: any) {
    if ((err as any)?.code === 'permission-denied') {
      invalidateUserAccessProfileCache();
    }
    if (auth.currentUser) {
      handleFirestoreError(err, OperationType.WRITE, 'sales');
    }
    return { ok: false, error: err?.message || 'Échec import /sales' };
  }
}

export interface SalesCloudSnapshotUpdate {
  sales: Sale[];
  removedIds: string[];
  isInitial: boolean;
}

/**
 * Real-time subscription to `/sales` collection scoped by role, tenant `businessId`, and `locationIds`
 * so sales & quotations created by any user appear immediately in Historique des Ventes.
 */
export function subscribeToSalesCloud(options: {
  onUpdate: (update: SalesCloudSnapshotUpdate) => void;
  onError?: (err: any) => void;
  businessId?: string;
  locationIds?: string[];
  canReadSales?: boolean;
}): () => void {
  if (!auth.currentUser) return () => {};

  const isRoot = isCurrentFirebaseRootAdmin();
  if (!isRoot && (!options.canReadSales || !options.businessId)) {
    return () => {};
  }

  let salesQuery;
  if (isRoot) {
    salesQuery = query(collection(db, 'sales'), limit(500));
  } else {
    const constraints: QueryConstraint[] = [
      where('businessId', '==', options.businessId!),
    ];
    const restrictedLocs =
      Array.isArray(options.locationIds) &&
      options.locationIds.length > 0 &&
      !options.locationIds.includes('all')
        ? options.locationIds.slice(0, 10)
        : null;
    if (restrictedLocs && restrictedLocs.length === 1) {
      constraints.push(where('locationId', '==', restrictedLocs[0]));
    } else if (restrictedLocs && restrictedLocs.length > 1) {
      constraints.push(where('locationId', 'in', restrictedLocs));
    }
    constraints.push(limit(500));
    salesQuery = query(collection(db, 'sales'), ...constraints);
  }

  let isFirstSnapshot = true;

  const unsubscribe = onSnapshot(
    salesQuery,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const sales: Sale[] = snapshot.docs
        .map((d) => d.data() as Sale)
        .filter((s) => Boolean(s && typeof s.id === 'string' && typeof s.businessId === 'string'));
      const removedIds = isFirstSnapshot
        ? []
        : snapshot
            .docChanges()
            .filter((change) => change.type === 'removed')
            .map((change) => change.doc.id);

      const wasInitial = isFirstSnapshot;
      isFirstSnapshot = false;
      options.onUpdate({ sales, removedIds, isInitial: wasInitial });
    },
    (error) => {
      if (isTransientOfflineFirestoreError(error)) {
        console.warn('Firestore /sales listener offline:', error?.message || error);
      } else if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'sales');
      }
      options.onError?.(error);
    }
  );

  return unsubscribe;
}

export function sanitizePurchaseForFirestore(
  p: Purchase,
  fallbackBusinessId = 'biz-1',
  fallbackLocationId = 'loc-1'
): Record<string, any> {
  const cleanItems = Array.isArray(p.items)
    ? p.items
        .filter((it) => it && typeof it === 'object')
        .slice(0, 500)
        .map((it) =>
          stripUndefinedFields({
            productId: sanitizeIdOrFallback(it.productId, 'prd-1'),
            variationId: sanitizeOptId(it.variationId),
            productName: String(it.productName || 'Article').slice(0, 250),
            unitPrice: safeNonNegNum(it.unitPrice),
            quantity: safeNonNegNum(it.quantity, 1),
            subtotal: safeNonNegNum(it.subtotal),
          })
        )
    : [];

  const status =
    p.status === 'received' || p.status === 'pending' || p.status === 'ordered'
      ? p.status
      : 'received';
  const paymentStatus =
    p.paymentStatus === 'paid' || p.paymentStatus === 'due' || p.paymentStatus === 'partial'
      ? p.paymentStatus
      : 'paid';
  const defaultDate = new Date().toISOString().split('T')[0];
  const safeId = sanitizeIdOrFallback(p.id, `pur-${Date.now()}`);
  const safeReferenceNo = (String(p.referenceNo || '').trim() || safeId).slice(0, 128);

  return stripUndefinedFields(
    pickAllowedFields(
      {
        id: safeId,
        businessId: sanitizeIdOrFallback(p.businessId, fallbackBusinessId),
        locationId: sanitizeLocationIdOrFallback(p.locationId, fallbackLocationId),
        supplierId: sanitizeIdOrFallback(p.supplierId, 'cnt-2'),
        referenceNo: safeReferenceNo,
        purchaseDate: String(p.purchaseDate || defaultDate).slice(0, 64),
        paymentDueDate: String(p.paymentDueDate || p.purchaseDate || defaultDate).slice(0, 64),
        status,
        paymentStatus,
        items: cleanItems,
        discountAmount: safeNonNegNum(p.discountAmount),
        taxAmount: safeNonNegNum(p.taxAmount),
        totalAmount: safeNonNegNum(p.totalAmount),
        paidAmount: safeNonNegNum(p.paidAmount),
        dueAmount: safeNonNegNum(p.dueAmount),
        notes: p.notes !== undefined && p.notes !== null ? String(p.notes).slice(0, 2000) : undefined,
      },
      [
        'id',
        'businessId',
        'locationId',
        'supplierId',
        'referenceNo',
        'purchaseDate',
        'paymentDueDate',
        'status',
        'paymentStatus',
        'items',
        'discountAmount',
        'taxAmount',
        'totalAmount',
        'paidAmount',
        'dueAmount',
        'notes',
      ]
    )
  );
}

/**
 * Persist a single purchase directly to Firestore `/purchases/{purchaseId}` so it syncs
 * immediately across authorized users and administrators.
 */
export async function savePurchaseDocToFirestore(
  purchase: Purchase,
  fallbackBusinessId?: string,
  fallbackLocationId?: string
): Promise<{ ok: boolean; error?: string }> {
  const purchaseId = typeof purchase?.id === 'string' ? purchase.id.trim() : '';
  if (!VALID_ID_REGEX.test(purchaseId)) {
    return { ok: false, error: "Identifiant d'achat invalide." };
  }
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      return { ok: false, error: 'Authentification Firebase requise.' };
    }
    const isRoot = isCurrentFirebaseRootAdmin();
    let effectiveBizId = fallbackBusinessId || purchase.businessId || 'biz-1';
    if (!isRoot) {
      const accessProfile = await fetchCurrentUserAccessProfile();
      if (!accessProfile || !accessProfile.isActive) {
        return {
          ok: false,
          error: "Profil d'accès Firestore (/user_access) introuvable ou inactif.",
        };
      }
      effectiveBizId = accessProfile.businessId || effectiveBizId;
    }

    const cleanPurchase = sanitizePurchaseForFirestore(
      { ...purchase, businessId: isRoot ? purchase.businessId || effectiveBizId : effectiveBizId },
      effectiveBizId,
      fallbackLocationId || purchase.locationId || 'loc-1'
    );
    await setDoc(doc(db, 'purchases', purchaseId), cleanPurchase);
    return { ok: true };
  } catch (err: any) {
    if ((err as any)?.code === 'permission-denied') {
      invalidateUserAccessProfileCache();
    }
    if (auth.currentUser) {
      handleFirestoreError(err, OperationType.WRITE, `purchases/${purchaseId}`);
    }
    return { ok: false, error: err?.message || 'Échec sauvegarde /purchases' };
  }
}

/**
 * Batch-persist imported purchases directly to Firestore `/purchases`
 */
export async function saveMultiplePurchaseDocsToFirestore(
  purchases: Purchase[],
  fallbackBusinessId?: string,
  fallbackLocationId?: string
): Promise<{ ok: boolean; error?: string }> {
  const validPurchases = (purchases || []).filter((p) => p?.id && VALID_ID_REGEX.test(p.id));
  if (validPurchases.length === 0) return { ok: true };
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      return { ok: false, error: 'Authentification Firebase requise.' };
    }
    const isRoot = isCurrentFirebaseRootAdmin();
    let forcedBizId: string | undefined;
    if (!isRoot) {
      const accessProfile = await fetchCurrentUserAccessProfile();
      if (!accessProfile || !accessProfile.isActive) {
        return { ok: false, error: "Profil d'accès Firestore introuvable ou inactif." };
      }
      forcedBizId = accessProfile.businessId;
    }

    const batchSize = 400;
    const batchTasks: Array<() => Promise<void>> = [];
    for (let i = 0; i < validPurchases.length; i += batchSize) {
      const chunk = validPurchases.slice(i, i + batchSize);
      batchTasks.push(async () => {
        const batch = writeBatch(db);
        for (const p of chunk) {
          const effBiz = forcedBizId || p.businessId || fallbackBusinessId || 'biz-1';
          const cleanPurchase = sanitizePurchaseForFirestore(
            { ...p, businessId: effBiz },
            effBiz,
            fallbackLocationId || p.locationId || 'loc-1'
          );
          batch.set(doc(db, 'purchases', p.id), cleanPurchase);
        }
        await batch.commit();
      });
    }
    await runWithConcurrency(batchTasks, 4);
    return { ok: true };
  } catch (err: any) {
    if ((err as any)?.code === 'permission-denied') {
      invalidateUserAccessProfileCache();
    }
    if (auth.currentUser) {
      handleFirestoreError(err, OperationType.WRITE, 'purchases');
    }
    return { ok: false, error: err?.message || 'Échec import /purchases' };
  }
}

export interface PurchasesCloudSnapshotUpdate {
  purchases: Purchase[];
  removedIds: string[];
  isInitial: boolean;
}

/**
 * Real-time subscription to `/purchases` collection scoped by role, tenant `businessId`, and `locationIds`
 * so purchases & stock supplies created by any user appear immediately in Achats & Approvisionnements.
 */
export function subscribeToPurchasesCloud(options: {
  onUpdate: (update: PurchasesCloudSnapshotUpdate) => void;
  onError?: (err: any) => void;
  businessId?: string;
  locationIds?: string[];
  canReadPurchases?: boolean;
}): () => void {
  if (!auth.currentUser) return () => {};

  const isRoot = isCurrentFirebaseRootAdmin();
  if (!isRoot && (!options.canReadPurchases || !options.businessId)) {
    return () => {};
  }

  let purchasesQuery;
  if (isRoot) {
    purchasesQuery = query(collection(db, 'purchases'), limit(500));
  } else {
    const constraints: QueryConstraint[] = [
      where('businessId', '==', options.businessId!),
    ];
    const restrictedLocs =
      Array.isArray(options.locationIds) &&
      options.locationIds.length > 0 &&
      !options.locationIds.includes('all')
        ? options.locationIds.slice(0, 10)
        : null;
    if (restrictedLocs && restrictedLocs.length === 1) {
      constraints.push(where('locationId', '==', restrictedLocs[0]));
    } else if (restrictedLocs && restrictedLocs.length > 1) {
      constraints.push(where('locationId', 'in', restrictedLocs));
    }
    constraints.push(limit(500));
    purchasesQuery = query(collection(db, 'purchases'), ...constraints);
  }

  let isFirstSnapshot = true;

  const unsubscribe = onSnapshot(
    purchasesQuery,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const purchases: Purchase[] = snapshot.docs
        .map((d) => d.data() as Purchase)
        .filter((p) => Boolean(p && typeof p.id === 'string' && typeof p.businessId === 'string'));
      const removedIds = isFirstSnapshot
        ? []
        : snapshot
            .docChanges()
            .filter((change) => change.type === 'removed')
            .map((change) => change.doc.id);

      const wasInitial = isFirstSnapshot;
      isFirstSnapshot = false;
      options.onUpdate({ purchases, removedIds, isInitial: wasInitial });
    },
    (error) => {
      if (isTransientOfflineFirestoreError(error)) {
        console.warn('Firestore /purchases listener offline:', error?.message || error);
      } else if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'purchases');
      }
      options.onError?.(error);
    }
  );

  return unsubscribe;
}

/* =========================================================================
   GRANULAR FIRESTORE COLLECTIONS SYNC & DIAGNOSTICS FOR ALL ENTITIES
   ========================================================================= */

export interface FirestoreEntityStats {
  collectionName: string;
  label: string;
  localCount: number;
  cloudCount: number;
  status: 'synced' | 'pending' | 'syncing' | 'error';
}

/**
 * Synchronize ERP entities to both state doc and individual Firestore collections
 * while strictly respecting multi-tenant businessId, store, and RBAC scoping.
 */
export async function syncAllEntitiesToFirestore(
  state: ERPState,
  onProgress?: (msg: string) => void
): Promise<{ success: boolean; syncedEntities: number; error?: string }> {
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      throw new Error('Authentification Firebase requise pour synchroniser Firestore.');
    }

    const isRoot = isCurrentFirebaseRootAdmin();

    let accessProfile: CloudUserAccessProfile | null = null;
    if (!isRoot) {
      accessProfile = await fetchCurrentUserAccessProfile();
      if (!accessProfile || !accessProfile.isActive) {
        throw new Error(
          'Profil d’accès Firestore (/user_access) introuvable ou inactif. Demandez à l’administrateur principal de synchroniser votre compte.'
        );
      }
    }

    const activeBizId =
      (!isRoot && accessProfile?.businessId) ||
      state.currentBusinessId ||
      state.businesses?.[0]?.id ||
      'biz-1';

    const allowedPerms = new Set(accessProfile?.permissions || []);
    const canSync = (requiredPerms: string[]): boolean =>
      isRoot || requiredPerms.some((p) => allowedPerms.has(p));

    const allowedLocIds =
      !isRoot &&
      accessProfile &&
      Array.isArray(accessProfile.locationIds) &&
      accessProfile.locationIds.length > 0 &&
      !accessProfile.locationIds.includes('all')
        ? new Set(accessProfile.locationIds)
        : null;

    const canSyncLoc = (locationId?: string): boolean =>
      !allowedLocIds || Boolean(locationId && allowedLocIds.has(locationId));

    const totalSyncedRef = { count: 0 };

    const filterByTenant = <T extends { businessId?: string; id?: string }>(items: T[] = []): T[] => {
      if (isRoot) return items;
      return items.filter((item) => (item.businessId ?? item.id) === activeBizId);
    };

    const collectionTasks: Array<() => Promise<void>> = [];

    const syncCollection = async (
      collectionName: string,
      items: Record<string, any>[],
      label: string,
      syncOpts?: {
        reconcileDeletes?: boolean;
        tenantField?: 'id' | 'businessId';
        locationScoped?: boolean;
        canDeleteDoc?: (docData: Record<string, any>) => boolean;
      }
    ) => {
      const validItems = items.filter((item) => item && typeof item.id === 'string' && VALID_ID_REGEX.test(item.id));
      const validIdSet = new Set(validItems.map((it) => it.id));

      if (validItems.length === 0 && syncOpts?.reconcileDeletes === false) {
        return;
      }

      if (validItems.length > 0 && onProgress) {
        onProgress(`Synchronisation de la collection ${label} (${validItems.length} éléments)...`);
      }

      const batchSize = 400;

      // Prepare batch writes and optional delete-reconciliation scan concurrently
      const writePromise = (async () => {
        const batchTasks: Array<() => Promise<void>> = [];
        for (let i = 0; i < validItems.length; i += batchSize) {
          const chunk = validItems.slice(i, i + batchSize);
          batchTasks.push(async () => {
            const batch = writeBatch(db);
            chunk.forEach((item) => {
              const cleanItem = stripUndefinedFields(item);
              const docRef = doc(db, collectionName, item.id);
              batch.set(docRef, cleanItem);
            });
            try {
              await batch.commit();
            } catch (batchErr: any) {
              if (chunk.length > 1) {
                let firstFailure: { id: string; err: any } | null = null;
                for (const item of chunk) {
                  const cleanItem = stripUndefinedFields(item);
                  try {
                    await setDoc(doc(db, collectionName, item.id), cleanItem);
                  } catch (docErr: any) {
                    if (!firstFailure) {
                      firstFailure = { id: item.id, err: docErr };
                    }
                    handleFirestoreError(docErr, OperationType.WRITE, `${collectionName}/${item.id}`);
                  }
                }
                if (firstFailure) {
                  const msg =
                    firstFailure.err instanceof Error
                      ? firstFailure.err.message
                      : String(firstFailure.err);
                  throw new Error(`${msg} (collection /${collectionName}, document /${firstFailure.id})`);
                }
              } else {
                const targetId = chunk[0]?.id;
                handleFirestoreError(
                  batchErr,
                  OperationType.WRITE,
                  targetId ? `${collectionName}/${targetId}` : collectionName
                );
                const msg = batchErr instanceof Error ? batchErr.message : String(batchErr);
                throw new Error(
                  targetId
                    ? `${msg} (collection /${collectionName}, document /${targetId})`
                    : `${msg} (collection /${collectionName})`
                );
              }
            }
          });
        }
        await runWithConcurrency(batchTasks, 4);
      })();

      const reconcilePromise =
        syncOpts?.reconcileDeletes !== false
          ? (async () => {
              try {
                const colRef = collection(db, collectionName);
                let existingSnap;
                if (isRoot) {
                  existingSnap = await getDocs(colRef);
                } else {
                  const tenantField = syncOpts?.tenantField || 'businessId';
                  const constraints: QueryConstraint[] = [where(tenantField, '==', activeBizId)];
                  if (syncOpts?.locationScoped && allowedLocIds && allowedLocIds.size > 0) {
                    const locList = Array.from(allowedLocIds).slice(0, 10);
                    const locField = collectionName === 'locations' ? 'id' : 'locationId';
                    constraints.push(
                      locList.length === 1 ? where(locField, '==', locList[0]) : where(locField, 'in', locList)
                    );
                  }
                  existingSnap = await getDocs(query(colRef, ...constraints));
                }

                const staleIds = existingSnap.docs
                  .filter((d) => {
                    if (validIdSet.has(d.id)) return false;
                    if (syncOpts?.canDeleteDoc && !syncOpts.canDeleteDoc(d.data())) return false;
                    return true;
                  })
                  .map((d) => d.id);

                if (staleIds.length > 0) {
                  if (onProgress) {
                    onProgress(`Suppression de ${staleIds.length} document(s) obsolète(s) dans ${label}...`);
                  }
                  const delTasks: Array<() => Promise<void>> = [];
                  for (let i = 0; i < staleIds.length; i += batchSize) {
                    const delSlice = staleIds.slice(i, i + batchSize);
                    delTasks.push(async () => {
                      const delBatch = writeBatch(db);
                      delSlice.forEach((staleId) => {
                        delBatch.delete(doc(db, collectionName, staleId));
                      });
                      await delBatch.commit();
                    });
                  }
                  await runWithConcurrency(delTasks, 4);
                }
              } catch (delErr) {
                console.warn(`Reconciliation delete warning on /${collectionName}:`, delErr);
              }
            })()
          : Promise.resolve();

      await Promise.all([writePromise, reconcilePromise]);
      totalSyncedRef.count += validItems.length;
    };

    const queueSyncCollection = (
      collectionName: string,
      items: Record<string, any>[],
      label: string,
      syncOpts?: {
        reconcileDeletes?: boolean;
        tenantField?: 'id' | 'businessId';
        locationScoped?: boolean;
        canDeleteDoc?: (docData: Record<string, any>) => boolean;
      }
    ) => {
      collectionTasks.push(() => syncCollection(collectionName, items, label, syncOpts));
    };

    if (onProgress) onProgress("Synchronisation de l'état ERP et des collections Firestore...");
    const masterSavePromise = saveERPStateToCloudInternal(state, undefined, {
      businessId: activeBizId,
      force: true,
    });

    const defaultUnitId =
      state.units.find((u) => u.businessId === activeBizId)?.id || state.units[0]?.id || 'unit-1';
    const defaultLocId =
      (allowedLocIds
        ? state.locations.find((l) => l.businessId === activeBizId && allowedLocIds.has(l.id))?.id
        : undefined) ||
      state.locations.find((l) => l.businessId === activeBizId)?.id ||
      state.locations[0]?.id ||
      'loc-1';
    const defaultSupplierId =
      state.contacts.find(
        (c) => c.businessId === activeBizId && (c.type === 'supplier' || c.type === 'both')
      )?.id || 'cnt-2';

    if (canSync(['manage_businesses'])) {
      const rawBusinesses = isRoot
        ? state.businesses
        : state.businesses.filter((b) => b.id === activeBizId);
      const syncableBusinesses = rawBusinesses.map((b) =>
        pickAllowedFields(
          {
            ...b,
            name: String(b.name || 'Entreprise').slice(0, 200),
            currencySymbol: String(b.currencySymbol || 'FCFA').slice(0, 16),
            currencyCode: String(b.currencyCode || 'XOF').slice(0, 16),
            defaultProfitMargin:
              b.defaultProfitMargin !== undefined ? safeNonNegNum(b.defaultProfitMargin) : undefined,
          },
          [
            'id', 'name', 'logo', 'currencySymbol', 'currencyCode', 'currency',
            'timezone', 'financialYearStartMonth', 'defaultProfitMargin',
            'taxNumber', 'phone', 'email', 'address', 'skuPrefix', 'createdAt',
          ]
        )
      );
      queueSyncCollection('businesses', syncableBusinesses, 'Entreprises', {
        tenantField: 'id',
        reconcileDeletes: isRoot,
      });
    }

    if (canSync(['manage_locations'])) {
      const syncableLocations = filterByTenant(state.locations)
        .filter((l) => canSyncLoc(l.id))
        .map((l) =>
          pickAllowedFields(
            {
              ...l,
              businessId: sanitizeIdOrFallback(l.businessId, activeBizId),
              name: String(l.name || 'Magasin').slice(0, 200),
              code: l.code !== undefined && l.code !== null ? String(l.code).slice(0, 64) : undefined,
            },
            [
              'id', 'businessId', 'name', 'code', 'address', 'city',
              'country', 'phone', 'email', 'invoiceLayout', 'isDefault',
            ]
          )
        );
      queueSyncCollection('locations', syncableLocations, 'Magasins & Emplacements', {
        locationScoped: true,
      });
    }

    if (canSync(['manage_users'])) {
      const canAssignAdminRole = isRoot || canSync(['manage_roles']);
      const syncableUsers = sanitizeUsersForCloud(filterByTenant(state.users))
        .filter((u: any) => {
          if (isRoot) return true;
          if (
            u.id === 'usr-firebase-admin' ||
            isFirebaseAdminAccount({ uid: u.firebaseUid, email: u.email, userId: u.id })
          ) {
            return false;
          }
          if (!canAssignAdminRole && u.roleId === 'role-admin') {
            return false;
          }
          return true;
        })
        .map((u: any) => {
          const isActiveVal = u.isActive !== false;
          return pickAllowedFields(
            {
              ...u,
              businessId: sanitizeIdOrFallback(u.businessId, activeBizId),
              name: String(u.name || u.email || 'Utilisateur').trim().slice(0, 200) || 'Utilisateur',
              email: String(u.email || 'user@gebaco.local').trim().slice(0, 254) || 'user@gebaco.local',
              roleId: sanitizeIdOrFallback(u.roleId, 'role-cashier'),
              firebaseUid: sanitizeOptId(u.firebaseUid),
              hasPassword: Boolean(u.hasPassword),
              passwordUpdatedAt:
                typeof u.passwordUpdatedAt === 'string' && u.passwordUpdatedAt.trim()
                  ? u.passwordUpdatedAt.trim().slice(0, 64)
                  : undefined,
              locationIds: Array.isArray(u.locationIds)
                ? u.locationIds
                    .filter((id: unknown) => typeof id === 'string' && VALID_ID_REGEX.test(id))
                    .slice(0, 100)
                : [],
              phone:
                u.phone !== undefined && u.phone !== null && String(u.phone).trim() !== ''
                  ? String(u.phone).trim().slice(0, 40)
                  : undefined,
              isActive: isActiveVal,
              status:
                u.status === 'active' || u.status === 'inactive'
                  ? u.status
                  : isActiveVal
                  ? 'active'
                  : 'inactive',
              avatar:
                typeof u.avatar === 'string' && u.avatar.length <= 900000 ? u.avatar : undefined,
              twoFactorEnabled: Boolean(u.twoFactorEnabled),
            },
            [
              'id', 'businessId', 'name', 'email', 'firebaseUid',
              'hasPassword', 'passwordUpdatedAt', 'roleId', 'locationIds',
              'phone', 'isActive', 'status', 'avatar', 'twoFactorEnabled',
            ]
          );
        });
      queueSyncCollection('users', syncableUsers, 'Utilisateurs', {
        canDeleteDoc: (docData) =>
          (!docData?.firebaseUid || docData.firebaseUid !== auth.currentUser?.uid) &&
          docData?.id !== 'usr-firebase-admin' &&
          docData?.firebaseUid !== FIREBASE_ADMIN_UID &&
          (canAssignAdminRole || docData?.roleId !== 'role-admin'),
      });
    }

    if (canSync(['manage_roles'])) {
      const rawRoles = isRoot
        ? state.roles
        : (state.roles || []).filter((r) => r.businessId === activeBizId && !r.isPredefined);
      const syncableRoles = rawRoles.map((r) =>
        pickAllowedFields(
          {
            ...r,
            businessId: sanitizeOptId(r.businessId),
            name: String(r.name || 'Rôle').slice(0, 120),
            permissions: Array.isArray(r.permissions) ? r.permissions : [],
          },
          ['id', 'businessId', 'name', 'isPredefined', 'description', 'permissions']
        )
      );
      queueSyncCollection('roles', syncableRoles, 'Rôles & Permissions', {
        canDeleteDoc: (docData) => isRoot || docData?.isPredefined !== true,
      });
    }

    if (canSync(['manage_contacts'])) {
      const syncableContacts = filterByTenant(state.contacts).map((c) =>
        pickAllowedFields(
          {
            ...c,
            businessId: sanitizeIdOrFallback(c.businessId, activeBizId),
            name: String(c.name || 'Contact').slice(0, 200),
            phone: c.phone !== undefined && c.phone !== null ? String(c.phone).slice(0, 40) : '',
            creditLimit: c.creditLimit !== undefined ? safeNonNegNum(c.creditLimit) : undefined,
            paymentTermsDays:
              c.paymentTermsDays !== undefined ? safeNonNegNum(c.paymentTermsDays) : undefined,
            currentBalance:
              c.currentBalance !== undefined ? safeFiniteNum(c.currentBalance) : undefined,
          },
          [
            'id', 'businessId', 'type', 'name', 'companyName', 'email', 'phone',
            'address', 'taxNumber', 'creditLimit', 'paymentTermsDays',
            'currentBalance', 'isDefaultWalkIn',
          ]
        )
      );
      queueSyncCollection('contacts', syncableContacts, 'Contacts & Clients', {
        reconcileDeletes: isRoot || canSync(['manage_businesses', 'manage_settings']),
      });
    }

    if (canSync(['manage_products'])) {
      const syncableProducts = filterByTenant(state.products).map((p) =>
        pickAllowedFields(
          {
            ...p,
            businessId: sanitizeIdOrFallback(p.businessId, activeBizId),
            name: String(p.name || p.sku || 'Produit').slice(0, 250),
            sku: String(p.sku || p.id).slice(0, 128),
            barcode:
              p.barcode !== undefined && p.barcode !== null && String(p.barcode).trim() !== ''
                ? String(p.barcode).slice(0, 128)
                : undefined,
            brandId: sanitizeOptId(p.brandId),
            categoryId: sanitizeOptId(p.categoryId),
            subCategoryId: sanitizeOptId(p.subCategoryId),
            unitId: sanitizeIdOrFallback(p.unitId, defaultUnitId),
            variationTemplateId: sanitizeOptId(p.variationTemplateId),
            alertQuantity:
              p.alertQuantity !== undefined ? safeNonNegNum(p.alertQuantity) : undefined,
            taxRate:
              p.taxRate !== undefined
                ? Math.min(100, Math.max(0, safeNonNegNum(p.taxRate)))
                : undefined,
            purchasePrice:
              p.purchasePrice !== undefined ? safeNonNegNum(p.purchasePrice) : undefined,
            profitMargin:
              p.profitMargin !== undefined
                ? Math.max(-100, safeFiniteNum(p.profitMargin))
                : undefined,
            sellingPrice: safeNonNegNum(p.sellingPrice, 0),
          },
          [
            'id', 'businessId', 'name', 'type', 'sku', 'barcode', 'brandId',
            'categoryId', 'subCategoryId', 'unitId', 'image', 'description',
            'alertQuantity', 'taxRate', 'purchasePrice', 'profitMargin',
            'sellingPrice', 'locationStock', 'variations', 'variationTemplateId',
          ]
        )
      );
      queueSyncCollection('products', syncableProducts, 'Catalogue Produits');

      const syncableCategories = filterByTenant(state.categories).map((c) =>
        pickAllowedFields(
          {
            ...c,
            businessId: sanitizeIdOrFallback(c.businessId, activeBizId),
            name: String(c.name || 'Catégorie').slice(0, 200),
            code: c.code !== undefined && c.code !== null ? String(c.code).slice(0, 64) : undefined,
          },
          ['id', 'businessId', 'name', 'description', 'code', 'shortName', 'allowDecimal']
        )
      );
      queueSyncCollection('categories', syncableCategories, 'Catégories');

      const syncableSubCategories = (state.subCategories || [])
        .filter((sc) => isRoot || !sc.businessId || sc.businessId === activeBizId)
        .map((sc) =>
          pickAllowedFields(
            {
              ...sc,
              businessId: sanitizeIdOrFallback(sc.businessId, activeBizId),
              categoryId: sanitizeIdOrFallback(sc.categoryId, 'cat-1'),
              name: String(sc.name || 'Sous-catégorie').slice(0, 200),
              code: sc.code !== undefined && sc.code !== null ? String(sc.code).slice(0, 64) : undefined,
            },
            ['id', 'businessId', 'categoryId', 'name', 'code']
          )
        );
      queueSyncCollection('sub_categories', syncableSubCategories, 'Sous-Catégories');

      const syncableBrands = filterByTenant(state.brands).map((b) =>
        pickAllowedFields(
          {
            ...b,
            businessId: sanitizeIdOrFallback(b.businessId, activeBizId),
            name: String(b.name || 'Marque').slice(0, 200),
          },
          ['id', 'businessId', 'name', 'description', 'code', 'shortName', 'allowDecimal']
        )
      );
      queueSyncCollection('brands', syncableBrands, 'Marques');

      const syncableUnits = filterByTenant(state.units).map((u) =>
        pickAllowedFields(
          {
            ...u,
            businessId: sanitizeIdOrFallback(u.businessId, activeBizId),
            name: String(u.name || 'Pièce').slice(0, 200),
            shortName: u.shortName !== undefined ? String(u.shortName).slice(0, 32) : undefined,
          },
          ['id', 'businessId', 'name', 'description', 'code', 'shortName', 'allowDecimal']
        )
      );
      queueSyncCollection('units', syncableUnits, 'Unités de mesure');

      const syncableTemplates = filterByTenant(state.variationTemplates || []).map((vt) =>
        pickAllowedFields(
          {
            ...vt,
            businessId: sanitizeIdOrFallback(vt.businessId, activeBizId),
            name: String(vt.name || 'Variante').slice(0, 200),
            values: Array.isArray(vt.values)
              ? vt.values.map((v) => String(v || '').trim()).filter(Boolean).slice(0, 100)
              : [],
          },
          ['id', 'businessId', 'name', 'values']
        )
      );
      queueSyncCollection('variation_templates', syncableTemplates, 'Modèles de Variantes');
    }

    if (canSync(['manage_purchases'])) {
      const syncablePurchases = filterByTenant(state.purchases)
        .filter((p) => canSyncLoc(p.locationId))
        .map((p) =>
          sanitizePurchaseForFirestore(
            {
              ...p,
              supplierId: p.supplierId || defaultSupplierId,
            },
            activeBizId,
            defaultLocId
          )
        );
      queueSyncCollection('purchases', syncablePurchases, 'Achats & Commandes Fournisseurs', {
        locationScoped: true,
        reconcileDeletes: isRoot || canSync(['manage_businesses', 'manage_settings']),
      });
    }

    if (canSync(['manage_sales'])) {
      const syncableSales = filterByTenant(state.sales)
        .filter((s) => canSyncLoc(s.locationId))
        .map((s) => sanitizeSaleForFirestore(s, activeBizId, defaultLocId));
      queueSyncCollection('sales', syncableSales, 'Ventes & Factures POS', {
        locationScoped: true,
        reconcileDeletes: isRoot || canSync(['manage_businesses', 'manage_settings']),
      });
    }

    if (canSync(['manage_expenses'])) {
      const syncableExpenses = filterByTenant(state.expenses)
        .filter((e) => canSyncLoc(e.locationId))
        .map((e) =>
          pickAllowedFields(
            {
              ...e,
              businessId: sanitizeIdOrFallback(e.businessId, activeBizId),
              locationId: sanitizeIdOrFallback(e.locationId, defaultLocId),
              categoryId: sanitizeIdOrFallback(e.categoryId, 'exp-cat-1'),
              referenceNo: String(e.referenceNo || e.id).slice(0, 128),
              amount: safeNonNegNum(e.amount),
            },
            [
              'id', 'businessId', 'locationId', 'categoryId', 'referenceNo',
              'expenseDate', 'amount', 'paymentMethod', 'note', 'attachmentUrl',
            ]
          )
        );
      queueSyncCollection('expenses', syncableExpenses, 'Dépenses', {
        locationScoped: true,
      });

      const syncableExpCats = filterByTenant(state.expenseCategories).map((ec) =>
        pickAllowedFields(
          {
            ...ec,
            businessId: sanitizeIdOrFallback(ec.businessId, activeBizId),
            name: String(ec.name || 'Catégorie').slice(0, 200),
            code: ec.code !== undefined && ec.code !== null ? String(ec.code).slice(0, 64) : undefined,
          },
          ['id', 'businessId', 'name', 'description', 'code', 'shortName', 'allowDecimal']
        )
      );
      queueSyncCollection('expense_categories', syncableExpCats, 'Catégories de Dépenses');
    }

    if (canSync(['adjust_stock'])) {
      const syncableAdj = filterByTenant(state.stockAdjustments)
        .filter((a) => canSyncLoc(a.locationId))
        .map((a) =>
          pickAllowedFields(
            {
              ...a,
              businessId: sanitizeIdOrFallback(a.businessId, activeBizId),
              locationId: sanitizeIdOrFallback(a.locationId, defaultLocId),
              referenceNo: String(a.referenceNo || a.id).slice(0, 128),
              productId: sanitizeIdOrFallback(a.productId, 'prd-1'),
              variationId: sanitizeOptId(a.variationId),
              quantity: safeNonNegNum(a.quantity),
              userId: sanitizeOptId(a.userId),
              externalReference: a.externalReference ? String(a.externalReference).slice(0, 128) : undefined,
            },
            [
              'id', 'businessId', 'locationId', 'referenceNo', 'date',
              'type', 'productId', 'variationId', 'quantity', 'reason',
              'userId', 'externalReference',
            ]
          )
        );
      queueSyncCollection('stock_adjustments', syncableAdj, 'Ajustements de stock', {
        locationScoped: true,
      });

      const syncableTrf = filterByTenant(state.stockTransfers || [])
        .filter((t) => canSyncLoc(t.fromLocationId) && t.fromLocationId !== t.toLocationId)
        .map((t) =>
          pickAllowedFields(
            {
              ...t,
              businessId: sanitizeIdOrFallback(t.businessId, activeBizId),
              referenceNo: String(t.referenceNo || t.id).slice(0, 128),
              fromLocationId: sanitizeIdOrFallback(t.fromLocationId, defaultLocId),
              toLocationId: sanitizeIdOrFallback(t.toLocationId, defaultLocId),
              productId: sanitizeIdOrFallback(t.productId, 'prd-1'),
              variationId: sanitizeOptId(t.variationId),
              quantity: safeNonNegNum(t.quantity),
            },
            [
              'id', 'businessId', 'referenceNo', 'date', 'fromLocationId',
              'toLocationId', 'productId', 'variationId', 'quantity', 'status', 'notes', 'createdBy',
            ]
          )
        );
      queueSyncCollection('stock_transfers', syncableTrf, 'Transferts inter-magasins');

      const syncableInv = filterByTenant(state.stockInventories || [])
        .filter((inv) => canSyncLoc(inv.locationId))
        .map((inv) =>
          pickAllowedFields(
            {
              ...inv,
              businessId: sanitizeIdOrFallback(inv.businessId, activeBizId),
              locationId: sanitizeIdOrFallback(inv.locationId, defaultLocId),
              referenceNo: String(inv.referenceNo || inv.id).slice(0, 128),
              title: String(inv.title || inv.referenceNo || 'Inventaire').slice(0, 250),
              totalTheoreticalQty:
                inv.totalTheoreticalQty !== undefined ? safeNonNegNum(inv.totalTheoreticalQty) : undefined,
              totalPhysicalQty:
                inv.totalPhysicalQty !== undefined ? safeNonNegNum(inv.totalPhysicalQty) : undefined,
              totalVarianceQty:
                inv.totalVarianceQty !== undefined ? safeFiniteNum(inv.totalVarianceQty) : undefined,
              totalVarianceCost:
                inv.totalVarianceCost !== undefined ? safeFiniteNum(inv.totalVarianceCost) : undefined,
              accuracyRate:
                inv.accuracyRate !== undefined
                  ? Math.min(100, Math.max(0, safeNonNegNum(inv.accuracyRate)))
                  : undefined,
            },
            [
              'id', 'businessId', 'locationId', 'referenceNo', 'title', 'type',
              'categoryIds', 'status', 'startDate', 'completedDate', 'countedBy',
              'supervisedBy', 'notes', 'isBlindCount', 'items',
              'totalTheoreticalQty', 'totalPhysicalQty', 'totalVarianceQty',
              'totalVarianceCost', 'accuracyRate',
            ]
          )
        );
      queueSyncCollection('stock_inventories', syncableInv, 'Inventaires physiques', {
        locationScoped: true,
      });
    }

    if (canSync(['manage_settings', 'view_reports', 'manage_businesses'])) {
      const syncableLogs = filterByTenant(state.registerLogs || [])
        .filter((r) => canSyncLoc(r.locationId))
        .map((r) =>
          pickAllowedFields(
            {
              ...r,
              businessId: sanitizeIdOrFallback(r.businessId, activeBizId),
              locationId: sanitizeIdOrFallback(r.locationId, defaultLocId),
              userId: sanitizeIdOrFallback(r.userId, state.currentUserId || 'usr-1'),
              openedAt: String(r.openedAt || new Date().toISOString()).slice(0, 64),
              initialCash: safeNonNegNum(r.initialCash),
              totalCashSales: safeNonNegNum(r.totalCashSales),
              totalCardSales: safeNonNegNum(r.totalCardSales),
              totalMobileSales: safeNonNegNum(r.totalMobileSales),
              totalExpenses: safeNonNegNum(r.totalExpenses),
              closingCashCalculated: safeNonNegNum(r.closingCashCalculated),
              closingCashActual:
                r.closingCashActual !== undefined ? safeNonNegNum(r.closingCashActual) : undefined,
            },
            [
              'id', 'businessId', 'locationId', 'userId', 'openedAt', 'closedAt',
              'initialCash', 'totalCashSales', 'totalCardSales', 'totalMobileSales',
              'totalExpenses', 'closingCashCalculated', 'closingCashActual', 'notes', 'status',
            ]
          )
        );
      queueSyncCollection('register_logs', syncableLogs, 'Sessions de caisse', {
        locationScoped: true,
        reconcileDeletes: isRoot || canSync(['manage_businesses']),
      });
    }

    if (canSync(['manage_products', 'print_barcodes', 'manage_settings'])) {
      const syncableBarcode = filterByTenant(state.barcodeSettings || []).map((bs) =>
        pickAllowedFields(
          {
            ...bs,
            businessId: sanitizeIdOrFallback(bs.businessId, activeBizId),
            name: String(bs.name || 'Modèle étiquette').slice(0, 120),
          },
          [
            'id', 'businessId', 'name', 'paperWidthMm', 'paperHeightMm',
            'labelsPerRow', 'showProductName', 'showPrice', 'showSku', 'showBusinessName',
          ]
        )
      );
      queueSyncCollection('barcode_settings', syncableBarcode, 'Paramètres Codes-Barres');
    }

    const [masterSaveRes] = await Promise.all([
      masterSavePromise,
      runWithConcurrency(collectionTasks, 6),
    ]);
    if (!masterSaveRes.ok && !masterSaveRes.skippedDueToSize) {
      throw new Error(masterSaveRes.error || "Échec de la synchronisation de l'état maître");
    }

    if (onProgress) onProgress('Synchronisation complète réussie !');
    return { success: true, syncedEntities: totalSyncedRef.count };
  } catch (err: any) {
    handleFirestoreError(err, OperationType.WRITE, 'batch_sync');
    return { success: false, syncedEntities: 0, error: err.message || 'Erreur inconnue' };
  }
}

/**
 * Fetch cloud stats for all collections using tenant & store filters compatible with hardened firestore.rules
 */
export async function getFirestoreCollectionsStats(state: ERPState): Promise<FirestoreEntityStats[]> {
  const isRoot = isCurrentFirebaseRootAdmin();
  let accessProfile: CloudUserAccessProfile | null = null;
  if (!isRoot && auth.currentUser) {
    accessProfile = await fetchCurrentUserAccessProfile();
  }

  const activeBizId =
    (!isRoot && accessProfile?.businessId) ||
    state.currentBusinessId ||
    state.businesses?.[0]?.id ||
    'biz-1';
  const activeUser = (state.users || []).find((u) => u.id === state.currentUserId);
  const rawLocIds =
    !isRoot && accessProfile?.locationIds?.length
      ? accessProfile.locationIds
      : activeUser?.locationIds;
  const restrictedLocations =
    !isRoot &&
    Array.isArray(rawLocIds) &&
    rawLocIds.length > 0 &&
    !rawLocIds.includes('all')
      ? rawLocIds.slice(0, 10)
      : null;

  const allowedPerms = new Set(accessProfile?.permissions || []);
  const canRead = (requiredPerms?: string[]): boolean => {
    if (isRoot) return true;
    if (!requiredPerms || requiredPerms.length === 0) return Boolean(accessProfile?.isActive);
    return requiredPerms.some((p) => allowedPerms.has(p));
  };

  const countTenant = <T extends { businessId?: string; id?: string }>(items: T[] = []): number => {
    if (isRoot) return items.length;
    return items.filter((item) => (item.businessId ?? item.id) === activeBizId).length;
  };

  const collectionsToInspect: {
    name: string;
    label: string;
    local: number;
    tenantField?: 'id' | 'businessId';
    locationScoped?: boolean;
    requiredPerms?: string[];
  }[] = [
    { name: 'businesses', label: 'Entreprises', local: isRoot ? state.businesses.length : countTenant(state.businesses), tenantField: 'id' },
    { name: 'locations', label: 'Magasins & Dépôts', local: countTenant(state.locations), tenantField: 'businessId', locationScoped: true },
    { name: 'users', label: 'Utilisateurs & Accès', local: countTenant(state.users), tenantField: 'businessId', requiredPerms: ['manage_users'] },
    { name: 'roles', label: 'Rôles & Sécurité', local: isRoot ? state.roles.length : state.roles.filter((r) => r.businessId === activeBizId).length, tenantField: 'businessId' },
    { name: 'contacts', label: 'Clients & Fournisseurs', local: countTenant(state.contacts), tenantField: 'businessId', requiredPerms: ['view_contacts', 'manage_contacts', 'access_pos', 'view_sales', 'manage_sales', 'view_purchases', 'manage_purchases'] },
    { name: 'products', label: 'Produits & Stocks', local: countTenant(state.products), tenantField: 'businessId', requiredPerms: ['view_products', 'manage_products', 'access_pos'] },
    { name: 'categories', label: 'Catégories Articles', local: countTenant(state.categories), tenantField: 'businessId', requiredPerms: ['view_products', 'manage_products', 'access_pos'] },
    { name: 'sub_categories', label: 'Sous-Catégories', local: countTenant(state.subCategories || []), tenantField: 'businessId', requiredPerms: ['view_products', 'manage_products', 'access_pos'] },
    { name: 'brands', label: 'Marques', local: countTenant(state.brands), tenantField: 'businessId', requiredPerms: ['view_products', 'manage_products', 'access_pos'] },
    { name: 'units', label: 'Unités de mesure', local: countTenant(state.units), tenantField: 'businessId', requiredPerms: ['view_products', 'manage_products', 'access_pos'] },
    { name: 'variation_templates', label: 'Modèles de Variantes', local: countTenant(state.variationTemplates || []), tenantField: 'businessId', requiredPerms: ['view_products', 'manage_products', 'access_pos'] },
    { name: 'purchases', label: 'Achats & Réceptions', local: countTenant(state.purchases), tenantField: 'businessId', locationScoped: true, requiredPerms: ['view_purchases', 'manage_purchases'] },
    { name: 'sales', label: 'Ventes & Tickets POS', local: countTenant(state.sales), tenantField: 'businessId', locationScoped: true, requiredPerms: ['view_sales', 'manage_sales', 'access_pos'] },
    { name: 'expenses', label: 'Dépenses & Charges', local: countTenant(state.expenses), tenantField: 'businessId', locationScoped: true, requiredPerms: ['view_expenses', 'manage_expenses'] },
    { name: 'expense_categories', label: 'Catégories Dépenses', local: countTenant(state.expenseCategories), tenantField: 'businessId', requiredPerms: ['view_expenses', 'manage_expenses'] },
    { name: 'stock_adjustments', label: 'Ajustements & Pertes', local: countTenant(state.stockAdjustments), tenantField: 'businessId', locationScoped: true, requiredPerms: ['view_products', 'adjust_stock'] },
    { name: 'stock_transfers', label: 'Transferts Inter-Magasins', local: countTenant(state.stockTransfers || []), tenantField: 'businessId', requiredPerms: ['view_products', 'adjust_stock'] },
    { name: 'stock_inventories', label: 'Inventaires Physiques', local: countTenant(state.stockInventories || []), tenantField: 'businessId', locationScoped: true, requiredPerms: ['view_products', 'adjust_stock'] },
    { name: 'register_logs', label: 'Sessions de Caisse', local: countTenant(state.registerLogs || []), tenantField: 'businessId', locationScoped: true, requiredPerms: ['access_pos', 'view_reports', 'manage_settings'] },
    { name: 'barcode_settings', label: 'Paramètres Codes-Barres', local: countTenant(state.barcodeSettings || []), tenantField: 'businessId', requiredPerms: ['view_products', 'manage_products', 'print_barcodes'] },
  ];

  const readableItems = collectionsToInspect.filter((item) => canRead(item.requiredPerms));

  const stats = await Promise.all(
    readableItems.map(async (item): Promise<FirestoreEntityStats> => {
      try {
        const colRef = collection(db, item.name);
        let targetQuery;

        if (isRoot) {
          targetQuery = colRef;
        } else {
          const constraints: QueryConstraint[] = [
            where(item.tenantField || 'businessId', '==', activeBizId),
          ];
          if (item.locationScoped && restrictedLocations && restrictedLocations.length > 0) {
            const locField = item.name === 'locations' ? 'id' : 'locationId';
            if (restrictedLocations.length === 1) {
              constraints.push(where(locField, '==', restrictedLocations[0]));
            } else {
              constraints.push(where(locField, 'in', restrictedLocations));
            }
          }
          targetQuery = query(colRef, ...constraints);
        }

        let count: number;
        try {
          const aggSnap = await getCountFromServer(targetQuery);
          count = aggSnap.data().count;
        } catch {
          const snap = await getDocs(targetQuery);
          count = snap.size;
        }

        return {
          collectionName: item.name,
          label: item.label,
          localCount: item.local,
          cloudCount: count,
          status: count === item.local ? 'synced' : 'pending',
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, item.name);
        return {
          collectionName: item.name,
          label: item.label,
          localCount: item.local,
          cloudCount: 0,
          status: 'error',
        };
      }
    })
  );

  return stats;
}

/* =========================================================================
   FIREBASE STORAGE (Upload / Download / Management)
   ========================================================================= */

/**
 * Upload a file (Image, PDF, Document, Excel) to Firebase Storage with size & MIME validation
 * Returns the public download URL.
 */
export async function uploadFileToFirebaseStorage(
  file: File | Blob,
  destinationPath: string
): Promise<string> {
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      throw new Error('Authentification Firebase requise pour téléverser un fichier.');
    }
    if (!isCurrentFirebaseRootAdmin() && !auth.currentUser.emailVerified) {
      throw new Error('Adresse email non vérifiée : téléversement bloqué.');
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      throw new Error('La taille du fichier doit être comprise entre 1 octet et 10 Mo.');
    }
    if (file.type && !ALLOWED_UPLOAD_MIME_TYPES.has(file.type)) {
      throw new Error(`Type de fichier non autorisé (${file.type}).`);
    }

    const sanitizedPath = destinationPath.replace(/^\/+/, '').replace(/\.\.+/g, '_');
    const fileRef = storageRef(storage, sanitizedPath);
    const snapshot = await uploadBytes(fileRef, file);
    const downloadURL = await getDownloadURL(snapshot.ref);
    return downloadURL;
  } catch (error) {
    console.error('Firebase Storage Upload Error:', error);
    throw error;
  }
}

/**
 * Delete a file from Firebase Storage
 */
export async function deleteFileFromFirebaseStorage(filePath: string): Promise<boolean> {
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) return false;
    const fileRef = storageRef(storage, filePath);
    await deleteObject(fileRef);
    return true;
  } catch (error) {
    console.error('Firebase Storage Delete Error:', error);
    return false;
  }
}

/**
 * List files in a Firebase Storage directory
 */
export async function listFilesInFirebaseStorage(
  folderPath: string
): Promise<{ name: string; fullPath: string; url: string }[]> {
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) return [];
    const folderRef = storageRef(storage, folderPath);
    const res = await listAll(folderRef);
    const itemsWithUrls = await Promise.all(
      res.items.map(async (item) => {
        const url = await getDownloadURL(item);
        return {
          name: item.name,
          fullPath: item.fullPath,
          url,
        };
      })
    );
    return itemsWithUrls;
  } catch (error) {
    console.error('Firebase Storage List Error:', error);
    return [];
  }
}

/* =========================================================================
   FIREBASE AUTHENTICATION (Email & Password + Google Sign-In)
   ========================================================================= */

let activeAuthEpoch = 0;

export function beginFirebaseAuthAction(): number {
  activeAuthEpoch += 1;
  resetCloudSyncWriteCaches();
  return activeAuthEpoch;
}

export function getFirebaseAuthEpoch(): number {
  return activeAuthEpoch;
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogle() {
  beginFirebaseAuthAction();
  return signInWithPopup(auth, googleProvider);
}

/**
 * Provision a Firebase Auth Email/Password user on a secondary app instance
 * so the currently signed-in administrator session is not replaced.
 */
export async function provisionFirebaseUserWithPassword(
  email: string,
  password: string
): Promise<{ ok: boolean; uid?: string; reason?: string }> {
  const SECONDARY_APP_NAME = 'user-provisioning-app';
  const trimmedEmail = email.trim();
  try {
    const existingSecondary = getApps().find((a) => a.name === SECONDARY_APP_NAME);
    const secondaryApp = existingSecondary || initializeApp(firebaseConfig, SECONDARY_APP_NAME);
    const secondaryAuth = getAuth(secondaryApp);
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, trimmedEmail, password);
      const uid = cred.user.uid;
      await sendEmailVerification(cred.user).catch(() => {});
      await firebaseSignOut(secondaryAuth);
      return { ok: true, uid };
    } catch (innerErr: any) {
      const code = innerErr?.code || 'unknown';
      if (code === 'auth/email-already-in-use') {
        try {
          const existingCred = await signInWithEmailAndPassword(secondaryAuth, trimmedEmail, password);
          const uid = existingCred.user.uid;
          await firebaseSignOut(secondaryAuth);
          return { ok: true, uid };
        } catch {
          return { ok: false, reason: code };
        }
      }
      return { ok: false, reason: code };
    }
  } catch (error: any) {
    const code = error?.code || 'unknown';
    return { ok: false, reason: code };
  }
}

export {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  firebaseSignOut,
  sendPasswordResetEmail,
  onAuthStateChanged,
};
export type { FirebaseUser };


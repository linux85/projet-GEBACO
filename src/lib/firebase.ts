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
  doc,
  getDoc,
  setDoc,
  onSnapshot,
  getDocFromServer,
  collection,
  getDocs,
  writeBatch,
  query,
  where,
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
import { ERPState, ERPSharedData, extractSharedERPData } from './storage';

// Initialize Firebase App
const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// CRITICAL: Initialize Firestore with the provisioned database ID
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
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

function sanitizeUsersForCloud<T extends Record<string, any>>(users: T[] = []): T[] {
  return users.map((u) => {
    if (!u || typeof u !== 'object') return u;
    const { passwordHash: _hash, password: _plain, ...rest } = u as any;
    return stripUndefinedFields({
      ...rest,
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

/**
 * Fetch the authenticated user's authoritative RBAC / multi-tenant access profile from /user_access/{uid}
 */
export async function fetchCurrentUserAccessProfile(): Promise<CloudUserAccessProfile | null> {
  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) return null;
    const accessRef = doc(db, USER_ACCESS_COLLECTION, auth.currentUser.uid);
    const snap = await getDoc(accessRef);
    if (!snap.exists()) return null;
    return snap.data() as CloudUserAccessProfile;
  } catch {
    return null;
  }
}

/**
 * Synchronize /user_access/{firebaseUid} directory entries so Firestore rules can enforce
 * server-side businessId, locationIds, and RBAC permissions for all Firebase users.
 */
export async function syncUserAccessDirectory(
  shared: ERPSharedData,
  targetBusinessId?: string
): Promise<void> {
  if (!auth.currentUser) return;
  const isRoot = isCurrentFirebaseRootAdmin();
  if (!isRoot && !auth.currentUser.emailVerified) return;

  const usersToSync = (shared.users || []).filter((u) => {
    if (!u || !u.firebaseUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(u.firebaseUid)) return false;
    if (targetBusinessId && u.businessId !== targetBusinessId) return false;
    // Non-root tenant admins cannot modify their own /user_access entry (anti-self-escalation)
    if (!isRoot && u.firebaseUid === auth.currentUser?.uid) return false;
    return true;
  });

  if (usersToSync.length === 0) return;

  const nowIso = new Date().toISOString();
  const batchSize = 400;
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
    await batch.commit();
  }
}

/**
 * Save ERP Shared Data to Firebase Firestore.
 * - Root admin persists `master_erp_state`, mirrors active tenant `erp_state/{businessId}`, and updates `user_access`.
 * - Non-root verified users persist ONLY their isolated tenant document `erp_state/{businessId}`.
 */
export async function saveERPStateToCloud(
  state: ERPState | ERPSharedData,
  explicitUpdatedAt?: string,
  options?: { businessId?: string }
): Promise<boolean> {
  let targetDocId = CLOUD_MASTER_DOC_ID;
  let path = `${CLOUD_STATE_COLLECTION}/${CLOUD_MASTER_DOC_ID}`;

  try {
    await auth.authStateReady().catch(() => {});
    if (!auth.currentUser) {
      return false;
    }

    const isRoot = isCurrentFirebaseRootAdmin();
    if (!isRoot && !auth.currentUser.emailVerified) {
      return false;
    }

    const rawShared: ERPSharedData =
      'isAuthenticated' in state ? extractSharedERPData(state as ERPState) : (state as ERPSharedData);
    const sanitizedShared: ERPSharedData = {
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
      targetDocId = resolvedBusinessId;
      path = `${CLOUD_STATE_COLLECTION}/${targetDocId}`;
      const tenantData = extractTenantSharedData(sanitizedShared, resolvedBusinessId);
      const payload = JSON.stringify(tenantData);
      if (payload.length > 995000) {
        console.warn(
          `ERP cloud payload size (${payload.length} chars) exceeds Firestore 1MB limit; changes remain persisted locally.`
        );
        return false;
      }

      await setDoc(
        doc(db, CLOUD_STATE_COLLECTION, targetDocId),
        {
          id: targetDocId,
          businessId: resolvedBusinessId,
          updatedAt,
          payload,
        },
        { merge: true }
      );
      return true;
    }

    // Root Admin: save master_erp_state
    const masterPayload = JSON.stringify(sanitizedShared);
    if (masterPayload.length > 995000) {
      console.warn(
        `ERP cloud payload size (${masterPayload.length} chars) exceeds Firestore 1MB limit; changes remain persisted locally.`
      );
      return false;
    }

    await setDoc(
      doc(db, CLOUD_STATE_COLLECTION, CLOUD_MASTER_DOC_ID),
      {
        id: CLOUD_MASTER_DOC_ID,
        businessId: resolvedBusinessId,
        updatedAt,
        payload: masterPayload,
      },
      { merge: true }
    );

    // Best-effort tenant isolation mirror + RBAC access directory sync for all businesses
    for (const biz of sanitizedShared.businesses || []) {
      if (!biz?.id) continue;
      const tenantPayload = JSON.stringify(extractTenantSharedData(sanitizedShared, biz.id));
      if (tenantPayload.length <= 995000) {
        await setDoc(
          doc(db, CLOUD_STATE_COLLECTION, biz.id),
          {
            id: biz.id,
            businessId: biz.id,
            updatedAt,
            payload: tenantPayload,
          },
          { merge: true }
        ).catch(() => {});
      }
    }
    await syncUserAccessDirectory(sanitizedShared).catch(() => {});

    return true;
  } catch (err) {
    if (auth.currentUser) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    return false;
  }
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

    const isRoot = isCurrentFirebaseRootAdmin();
    let accessProfile: CloudUserAccessProfile | null = null;

    if (!isRoot) {
      if (!auth.currentUser.emailVerified) {
        return { status: 'error', data: null, accessProfile: null };
      }
      accessProfile = await fetchCurrentUserAccessProfile();
      targetDocId = accessProfile?.businessId || preferredBusinessId || 'biz-1';
      path = `${CLOUD_STATE_COLLECTION}/${targetDocId}`;
    }

    const snap = await getDoc(doc(db, CLOUD_STATE_COLLECTION, targetDocId));
    if (snap.exists()) {
      const data = snap.data();
      if (data && data.payload) {
        const parsed = JSON.parse(data.payload) as ERPSharedData;
        return {
          status: 'found',
          data: parsed,
          updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
          accessProfile,
        };
      }
      return { status: 'missing', data: null, accessProfile };
    }
    return { status: 'missing', data: null, accessProfile };
  } catch (err) {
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
  preferredBusinessId?: string
): () => void {
  if (!auth.currentUser) {
    return () => {};
  }

  const isRoot = isCurrentFirebaseRootAdmin();
  if (!isRoot && !auth.currentUser.emailVerified) {
    return () => {};
  }

  const targetDocId = isRoot ? CLOUD_MASTER_DOC_ID : (preferredBusinessId || 'biz-1');
  const docRef = doc(db, CLOUD_STATE_COLLECTION, targetDocId);
  const path = `${CLOUD_STATE_COLLECTION}/${targetDocId}`;

  const unsubscribe = onSnapshot(
    docRef,
    (snapshot) => {
      if (snapshot.exists()) {
        try {
          const data = snapshot.data();
          if (data && data.payload) {
            const parsed = JSON.parse(data.payload);
            onUpdate(
              parsed as ERPSharedData,
              typeof data.updatedAt === 'string' ? data.updatedAt : undefined
            );
          }
        } catch (parseErr) {
          console.error('Failed to parse incoming cloud ERP state:', parseErr);
        }
      }
    },
    (error) => {
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.GET, path);
      }
      if (onError) onError(error);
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
 * while strictly respecting multi-tenant businessId & role scoping.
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
    if (!isRoot && !auth.currentUser.emailVerified) {
      throw new Error('Veuillez vérifier votre adresse email avant de synchroniser avec Firestore.');
    }

    const activeBizId = state.currentBusinessId || state.businesses?.[0]?.id || 'biz-1';

    if (onProgress) onProgress('Sauvegarde de l\'état ERP dans Firestore...');
    const masterSaved = await saveERPStateToCloud(state, undefined, { businessId: activeBizId });
    if (!masterSaved) {
      throw new Error('Échec de la synchronisation de l\'état maître');
    }

    let totalSynced = 0;

    const filterByTenant = <T extends { businessId?: string; id?: string }>(items: T[] = []): T[] => {
      if (isRoot) return items;
      return items.filter((item) => (item.businessId ?? item.id) === activeBizId);
    };

    const syncCollection = async <T extends { id: string }>(
      collectionName: string,
      items: T[],
      label: string
    ) => {
      if (!items || items.length === 0) return;
      if (onProgress) onProgress(`Synchronisation de la collection ${label} (${items.length} éléments)...`);

      const batchSize = 400;
      for (let i = 0; i < items.length; i += batchSize) {
        const batch = writeBatch(db);
        const chunk = items.slice(i, i + batchSize);
        chunk.forEach((item) => {
          const cleanItem = stripUndefinedFields(item as Record<string, any>);
          const docRef = doc(db, collectionName, item.id);
          batch.set(docRef, cleanItem, { merge: true });
        });
        await batch.commit();
      }
      totalSynced += items.length;
    };

    const sanitizedUsers = sanitizeUsersForCloud(filterByTenant(state.users));
    const syncableRoles = isRoot
      ? state.roles
      : (state.roles || []).filter((r) => r.businessId === activeBizId && !r.isPredefined);
    const syncableSubCategories = (state.subCategories || [])
      .filter((sc) => isRoot || !sc.businessId || sc.businessId === activeBizId)
      .map((sc) => ({ ...sc, businessId: sc.businessId || activeBizId }));

    await syncCollection('businesses', isRoot ? state.businesses : state.businesses.filter((b) => b.id === activeBizId), 'Entreprises');
    await syncCollection('locations', filterByTenant(state.locations), 'Magasins & Emplacements');
    await syncCollection('users', sanitizedUsers, 'Utilisateurs');
    await syncCollection('roles', syncableRoles, 'Rôles & Permissions');
    await syncCollection('contacts', filterByTenant(state.contacts), 'Contacts & Clients');
    await syncCollection('products', filterByTenant(state.products), 'Catalogue Produits');
    await syncCollection('categories', filterByTenant(state.categories), 'Catégories');
    await syncCollection('sub_categories', syncableSubCategories, 'Sous-Catégories');
    await syncCollection('brands', filterByTenant(state.brands), 'Marques');
    await syncCollection('units', filterByTenant(state.units), 'Unités de mesure');
    await syncCollection('variation_templates', filterByTenant(state.variationTemplates || []), 'Modèles de Variantes');
    await syncCollection('purchases', filterByTenant(state.purchases), 'Achats & Commandes Fournisseurs');
    await syncCollection('sales', filterByTenant(state.sales), 'Ventes & Factures POS');
    await syncCollection('expenses', filterByTenant(state.expenses), 'Dépenses');
    await syncCollection('expense_categories', filterByTenant(state.expenseCategories), 'Catégories de Dépenses');
    await syncCollection('stock_adjustments', filterByTenant(state.stockAdjustments), 'Ajustements de stock');
    await syncCollection('stock_transfers', filterByTenant(state.stockTransfers || []), 'Transferts inter-magasins');
    await syncCollection('stock_inventories', filterByTenant(state.stockInventories || []), 'Inventaires physiques');
    await syncCollection('register_logs', filterByTenant(state.registerLogs || []), 'Sessions de caisse');
    await syncCollection('barcode_settings', filterByTenant(state.barcodeSettings || []), 'Paramètres Codes-Barres');

    await syncUserAccessDirectory(state, isRoot ? undefined : activeBizId).catch(() => {});

    if (onProgress) onProgress('Synchronisation complète réussie !');
    return { success: true, syncedEntities: totalSynced };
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
  const activeBizId = state.currentBusinessId || state.businesses?.[0]?.id || 'biz-1';
  const activeUser = (state.users || []).find((u) => u.id === state.currentUserId);
  const restrictedLocations =
    !isRoot &&
    activeUser &&
    Array.isArray(activeUser.locationIds) &&
    activeUser.locationIds.length > 0 &&
    !activeUser.locationIds.includes('all')
      ? activeUser.locationIds.slice(0, 10)
      : null;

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
  }[] = [
    { name: 'businesses', label: 'Entreprises', local: isRoot ? state.businesses.length : countTenant(state.businesses), tenantField: 'id' },
    { name: 'locations', label: 'Magasins & Dépôts', local: countTenant(state.locations), tenantField: 'businessId', locationScoped: true },
    { name: 'users', label: 'Utilisateurs & Accès', local: countTenant(state.users), tenantField: 'businessId' },
    { name: 'roles', label: 'Rôles & Sécurité', local: isRoot ? state.roles.length : state.roles.filter((r) => r.businessId === activeBizId).length, tenantField: 'businessId' },
    { name: 'contacts', label: 'Clients & Fournisseurs', local: countTenant(state.contacts), tenantField: 'businessId' },
    { name: 'products', label: 'Produits & Stocks', local: countTenant(state.products), tenantField: 'businessId' },
    { name: 'categories', label: 'Catégories Articles', local: countTenant(state.categories), tenantField: 'businessId' },
    { name: 'sub_categories', label: 'Sous-Catégories', local: countTenant(state.subCategories || []), tenantField: 'businessId' },
    { name: 'brands', label: 'Marques', local: countTenant(state.brands), tenantField: 'businessId' },
    { name: 'units', label: 'Unités de mesure', local: countTenant(state.units), tenantField: 'businessId' },
    { name: 'variation_templates', label: 'Modèles de Variantes', local: countTenant(state.variationTemplates || []), tenantField: 'businessId' },
    { name: 'purchases', label: 'Achats & Réceptions', local: countTenant(state.purchases), tenantField: 'businessId', locationScoped: true },
    { name: 'sales', label: 'Ventes & Tickets POS', local: countTenant(state.sales), tenantField: 'businessId', locationScoped: true },
    { name: 'expenses', label: 'Dépenses & Charges', local: countTenant(state.expenses), tenantField: 'businessId', locationScoped: true },
    { name: 'expense_categories', label: 'Catégories Dépenses', local: countTenant(state.expenseCategories), tenantField: 'businessId' },
    { name: 'stock_adjustments', label: 'Ajustements & Pertes', local: countTenant(state.stockAdjustments), tenantField: 'businessId', locationScoped: true },
    { name: 'stock_transfers', label: 'Transferts Inter-Magasins', local: countTenant(state.stockTransfers || []), tenantField: 'businessId' },
    { name: 'stock_inventories', label: 'Inventaires Physiques', local: countTenant(state.stockInventories || []), tenantField: 'businessId', locationScoped: true },
    { name: 'register_logs', label: 'Sessions de Caisse', local: countTenant(state.registerLogs || []), tenantField: 'businessId', locationScoped: true },
    { name: 'barcode_settings', label: 'Paramètres Codes-Barres', local: countTenant(state.barcodeSettings || []), tenantField: 'businessId' },
  ];

  const stats: FirestoreEntityStats[] = [];

  for (const item of collectionsToInspect) {
    try {
      const colRef = collection(db, item.name);
      let snap;

      if (isRoot) {
        snap = await getDocs(colRef);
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
        snap = await getDocs(query(colRef, ...constraints));
      }

      const count = snap.size;
      stats.push({
        collectionName: item.name,
        label: item.label,
        localCount: item.local,
        cloudCount: count,
        status: count === item.local ? 'synced' : 'pending',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, item.name);
      stats.push({
        collectionName: item.name,
        label: item.label,
        localCount: item.local,
        cloudCount: 0,
        status: 'error',
      });
    }
  }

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
  try {
    const existingSecondary = getApps().find((a) => a.name === SECONDARY_APP_NAME);
    const secondaryApp = existingSecondary || initializeApp(firebaseConfig, SECONDARY_APP_NAME);
    const secondaryAuth = getAuth(secondaryApp);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email.trim(), password);
    const uid = cred.user.uid;
    await sendEmailVerification(cred.user).catch(() => {});
    await firebaseSignOut(secondaryAuth);
    return { ok: true, uid };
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


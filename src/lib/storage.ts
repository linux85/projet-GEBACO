import {
  Business,
  BusinessLocation,
  Role,
  User,
  Category,
  SubCategory,
  Brand,
  Unit,
  VariationTemplate,
  Contact,
  Product,
  Purchase,
  Sale,
  ExpenseCategory,
  Expense,
  StockAdjustment,
  StockTransfer,
  StockInventory,
  RegisterLog,
  BarcodeSetting,
  PaymentDueAlert,
  LowStockAlert,
} from '../types';

import {
  initialRoles,
  initialBusinesses,
  initialLocations,
  initialUsers,
  initialCategories,
  initialSubCategories,
  initialBrands,
  initialUnits,
  initialVariationTemplates,
  initialContacts,
  initialProducts,
  initialPurchases,
  initialSales,
  initialExpenseCategories,
  initialExpenses,
  initialAdjustments,
  initialTransfers,
  initialStockInventories,
  initialRegisterLogs,
  initialBarcodeSettings,
} from '../data/initialData';

const STORAGE_KEY = 'erp_app_state_v1';
const SESSION_STORAGE_KEY = 'erp_client_session_v1';
const SYNC_META_KEY = 'erp_sync_meta_v1';
const IDB_OVERFLOW_KEY = 'erp_idb_overflow_v1';
const DELETED_QUEUE_KEY = 'erp_pending_deletions_v1';

const IDB_NAME = 'gebaco_erp_persistence_v1';
const IDB_STORE = 'kv';
const IDB_STATE_KEY = 'erp_app_state_v1';

export interface ERPSyncMetadata {
  hasPendingCloudSync: boolean;
  lastLocalMutationAt?: string;
  lastCloudSyncedAt?: string;
}

export interface QueuedEntityDeletion {
  collection: string;
  id: string;
}

let inMemorySyncMeta: ERPSyncMetadata | null = null;

function persistSyncMetadata(meta: ERPSyncMetadata): void {
  inMemorySyncMeta = { ...meta };
  const serialized = JSON.stringify(meta);
  try {
    localStorage.setItem(SYNC_META_KEY, serialized);
  } catch {
    // Free large serialized state snapshot from localStorage (full copy is already in IndexedDB)
    // so sync metadata is never lost under 5MB quota pressure.
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.setItem(IDB_OVERFLOW_KEY, '1');
      localStorage.setItem(SYNC_META_KEY, serialized);
    } catch {
      // inMemorySyncMeta still preserves authoritative metadata for this session
    }
  }
}

export function getSyncMetadata(): ERPSyncMetadata {
  let storedMeta: ERPSyncMetadata | null = null;
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        storedMeta = {
          hasPendingCloudSync: Boolean(parsed.hasPendingCloudSync),
          lastLocalMutationAt:
            typeof parsed.lastLocalMutationAt === 'string' ? parsed.lastLocalMutationAt : undefined,
          lastCloudSyncedAt:
            typeof parsed.lastCloudSyncedAt === 'string' ? parsed.lastCloudSyncedAt : undefined,
        };
      }
    }
  } catch {
    // Ignore localStorage parse failures
  }

  if (inMemorySyncMeta && storedMeta) {
    const memMutationMs = inMemorySyncMeta.lastLocalMutationAt
      ? Date.parse(inMemorySyncMeta.lastLocalMutationAt)
      : 0;
    const storedMutationMs = storedMeta.lastLocalMutationAt
      ? Date.parse(storedMeta.lastLocalMutationAt)
      : 0;
    if (memMutationMs > storedMutationMs) {
      return { ...inMemorySyncMeta };
    }
    if (inMemorySyncMeta.hasPendingCloudSync && !storedMeta.hasPendingCloudSync && memMutationMs === storedMutationMs) {
      return { ...inMemorySyncMeta };
    }
    return storedMeta;
  }

  return storedMeta || inMemorySyncMeta || { hasPendingCloudSync: false };
}

export function markLocalDataModified(timestamp: string = new Date().toISOString()): void {
  const current = getSyncMetadata();
  persistSyncMetadata({
    ...current,
    hasPendingCloudSync: true,
    lastLocalMutationAt: timestamp,
  });
}

export function markCloudSyncCompleted(cloudUpdatedAt?: string, syncedMutationAt?: string): void {
  const current = getSyncMetadata();
  let keepPending = false;
  if (syncedMutationAt && current.lastLocalMutationAt) {
    const latestLocalMs = Date.parse(current.lastLocalMutationAt);
    const syncedMs = Date.parse(syncedMutationAt);
    if (Number.isFinite(latestLocalMs) && Number.isFinite(syncedMs) && latestLocalMs > syncedMs) {
      keepPending = true;
    }
  }
  persistSyncMetadata({
    ...current,
    hasPendingCloudSync: keepPending,
    lastCloudSyncedAt: cloudUpdatedAt || new Date().toISOString(),
  });
}

export function clearSyncMetadata(): void {
  inMemorySyncMeta = { hasPendingCloudSync: false };
  try {
    localStorage.removeItem(SYNC_META_KEY);
  } catch {
    // Ignore
  }
}

export function hasIDBOverflowMarker(): boolean {
  try {
    return localStorage.getItem(IDB_OVERFLOW_KEY) === '1';
  } catch {
    return false;
  }
}

export function getQueuedCloudEntityDeletions(): QueuedEntityDeletion[] {
  try {
    const raw = localStorage.getItem(DELETED_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is QueuedEntityDeletion =>
        Boolean(x && typeof x.collection === 'string' && typeof x.id === 'string')
    );
  } catch {
    return [];
  }
}

export function queueCloudEntityDeletions(entries: QueuedEntityDeletion[]): void {
  if (!entries || entries.length === 0) return;
  try {
    const current = getQueuedCloudEntityDeletions();
    const map = new Map<string, QueuedEntityDeletion>();
    for (const item of current) {
      map.set(`${item.collection}:${item.id}`, item);
    }
    for (const item of entries) {
      if (item && item.collection && item.id) {
        map.set(`${item.collection}:${item.id}`, item);
      }
    }
    const merged = Array.from(map.values()).slice(-5000);
    localStorage.setItem(DELETED_QUEUE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore quota errors
  }
}

export function removeQueuedCloudEntityDeletions(entries: QueuedEntityDeletion[]): void {
  if (!entries || entries.length === 0) return;
  try {
    const toRemove = new Set(entries.map((e) => `${e.collection}:${e.id}`));
    const remaining = getQueuedCloudEntityDeletions().filter(
      (e) => !toRemove.has(`${e.collection}:${e.id}`)
    );
    if (remaining.length === 0) {
      localStorage.removeItem(DELETED_QUEUE_KEY);
    } else {
      localStorage.setItem(DELETED_QUEUE_KEY, JSON.stringify(remaining));
    }
  } catch {
    // Ignore
  }
}

export function clearQueuedCloudEntityDeletions(): void {
  try {
    localStorage.removeItem(DELETED_QUEUE_KEY);
  } catch {
    // Ignore
  }
}

/* =========================================================================
   INDEXEDDB HIGH-CAPACITY LOCAL STORAGE MIRROR (NO 5MB QUOTA LOSS)
   ========================================================================= */

interface IDBStoredPayload {
  state: ERPState;
  savedAt: number;
}

let idbWriteQueue: Promise<void> = Promise.resolve();

function openERPIndexedDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function enqueueIDBWrite(payload: IDBStoredPayload): Promise<void> {
  idbWriteQueue = idbWriteQueue
    .then(async () => {
      const db = await openERPIndexedDB();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          store.put(payload, IDB_STATE_KEY);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            resolve();
          };
        } catch {
          try {
            db.close();
          } catch {}
          resolve();
        }
      });
    })
    .catch(() => {});
  return idbWriteQueue;
}

export async function loadERPStateFromIndexedDB(): Promise<{ state: ERPState; savedAt: number } | null> {
  // Ensure any in-flight write in this session resolves first
  await idbWriteQueue.catch(() => {});
  const db = await openERPIndexedDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_STATE_KEY);
      req.onsuccess = () => {
        db.close();
        const res = req.result;
        if (res && typeof res === 'object' && res.state && typeof res.state === 'object') {
          const session = getClientSession();
          resolve({
            state: normalizeERPState(res.state, session),
            savedAt: typeof res.savedAt === 'number' ? res.savedAt : 0,
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve(null);
    }
  });
}

export async function clearERPStateFromIndexedDB(): Promise<void> {
  idbWriteQueue = idbWriteQueue
    .then(async () => {
      const db = await openERPIndexedDB();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(IDB_STATE_KEY);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          try {
            db.close();
          } catch {}
          resolve();
        }
      });
    })
    .catch(() => {});
  return idbWriteQueue;
}

export interface ERPClientSession {
  currentBusinessId: string;
  currentLocationId: string; // 'all' or locationId
  currentUserId: string;
  isAuthenticated: boolean;
  language: 'fr' | 'en';
}

export interface ERPState {
  businesses: Business[];
  locations: BusinessLocation[];
  roles: Role[];
  users: User[];
  categories: Category[];
  subCategories: SubCategory[];
  brands: Brand[];
  units: Unit[];
  variationTemplates: VariationTemplate[];
  contacts: Contact[];
  products: Product[];
  purchases: Purchase[];
  sales: Sale[];
  expenseCategories: ExpenseCategory[];
  expenses: Expense[];
  stockAdjustments: StockAdjustment[];
  stockTransfers: StockTransfer[];
  stockInventories: StockInventory[];
  registerLogs: RegisterLog[];
  barcodeSettings: BarcodeSetting[];
  currentBusinessId: string;
  currentLocationId: string; // 'all' or locationId
  currentUserId: string;
  isAuthenticated: boolean;
  language: 'fr' | 'en';
}

export type ERPSharedData = Omit<
  ERPState,
  'currentBusinessId' | 'currentLocationId' | 'currentUserId' | 'isAuthenticated' | 'language'
>;

/**
 * Get client local session (device-specific authentication & active user)
 */
export function getClientSession(): ERPClientSession {
  try {
    const saved = localStorage.getItem(SESSION_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed.isAuthenticated === 'boolean') {
        return {
          currentBusinessId: parsed.currentBusinessId || 'biz-1',
          currentLocationId: parsed.currentLocationId || 'loc-1',
          currentUserId: parsed.currentUserId || 'usr-1',
          isAuthenticated: parsed.isAuthenticated,
          language: parsed.language || 'fr',
        };
      }
    }
  } catch (err) {
    console.error('Failed to load client session from localStorage:', err);
  }

  return {
    currentBusinessId: 'biz-1',
    currentLocationId: 'loc-1',
    currentUserId: 'usr-1',
    isAuthenticated: false,
    language: 'fr',
  };
}

/**
 * Save client local session (device-specific)
 */
export function saveClientSession(session: Partial<ERPClientSession>) {
  try {
    const current = getClientSession();
    const updated: ERPClientSession = {
      ...current,
      ...session,
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(updated));
  } catch (err) {
    console.error('Failed to save client session to localStorage:', err);
  }
}

/**
 * Extract only shared database entities from ERPState
 */
export function extractSharedERPData(state: ERPState): ERPSharedData {
  return {
    businesses: state.businesses,
    locations: state.locations,
    roles: state.roles,
    users: state.users,
    categories: state.categories,
    subCategories: state.subCategories || [],
    brands: state.brands,
    units: state.units,
    variationTemplates: state.variationTemplates,
    contacts: state.contacts,
    products: state.products,
    purchases: state.purchases,
    sales: state.sales,
    expenseCategories: state.expenseCategories,
    expenses: state.expenses,
    stockAdjustments: state.stockAdjustments,
    stockTransfers: state.stockTransfers || [],
    stockInventories: state.stockInventories || [],
    registerLogs: state.registerLogs || [],
    barcodeSettings: state.barcodeSettings || [],
  };
}

export function normalizeERPState(raw: any, sessionOverrides?: Partial<ERPClientSession>): ERPState {
  const session = getClientSession();
  const rawObj = raw && typeof raw === 'object' ? raw : {};

  const businesses =
    Array.isArray(rawObj.businesses) && rawObj.businesses.length > 0
      ? rawObj.businesses
      : initialBusinesses;

  const rawUsers =
    Array.isArray(rawObj.users) && rawObj.users.length > 0
      ? [...rawObj.users]
      : [...initialUsers];

  const users = rawUsers.map((u: any) => {
    if (!u || typeof u !== 'object') return u;
    const { password: _legacyPlaintext, passwordHash, ...sanitized } = u;
    const isAdminByUid = sanitized.firebaseUid === 'wepPnaRsYuW3kHDuNBTQdjMZLNj1';
    return {
      ...sanitized,
      roleId: isAdminByUid ? 'role-admin' : sanitized.roleId,
      isActive: isAdminByUid ? true : sanitized.isActive,
      hasPassword: Boolean(passwordHash || sanitized.hasPassword),
    };
  });

  if (
    !users.some(
      (u: any) =>
        u &&
        (u.firebaseUid === 'wepPnaRsYuW3kHDuNBTQdjMZLNj1' ||
          u.email?.toLowerCase() === 'jnoufe@gmail.com' ||
          u.id === 'usr-firebase-admin')
    )
  ) {
    users.unshift({
      id: 'usr-firebase-admin',
      businessId: businesses[0]?.id || 'biz-1',
      name: 'Administrateur Firebase',
      email: 'jnoufe@gmail.com',
      roleId: 'role-admin',
      locationIds: [],
      phone: '+225 07 00 00 00 00',
      isActive: true,
      twoFactorEnabled: false,
    });
  }

  const roles =
    Array.isArray(rawObj.roles) && rawObj.roles.length > 0
      ? rawObj.roles
      : initialRoles;

  const currentBusinessId =
    sessionOverrides?.currentBusinessId ||
    rawObj.currentBusinessId ||
    session.currentBusinessId ||
    businesses[0]?.id ||
    'biz-1';

  const currentUserId =
    sessionOverrides?.currentUserId ||
    rawObj.currentUserId ||
    session.currentUserId ||
    users[0]?.id ||
    'usr-1';

  const currentLocationId =
    sessionOverrides?.currentLocationId ||
    rawObj.currentLocationId ||
    session.currentLocationId ||
    'loc-1';

  const isAuthenticated =
    typeof sessionOverrides?.isAuthenticated === 'boolean'
      ? sessionOverrides.isAuthenticated
      : typeof rawObj.isAuthenticated === 'boolean'
      ? rawObj.isAuthenticated
      : session.isAuthenticated;

  const language =
    sessionOverrides?.language ||
    rawObj.language ||
    session.language ||
    'fr';

  return {
    businesses,
    locations: Array.isArray(rawObj.locations) ? rawObj.locations : initialLocations,
    roles,
    users,
    categories: Array.isArray(rawObj.categories) ? rawObj.categories : initialCategories,
    subCategories: Array.isArray(rawObj.subCategories) ? rawObj.subCategories : initialSubCategories,
    brands: Array.isArray(rawObj.brands) ? rawObj.brands : initialBrands,
    units: Array.isArray(rawObj.units) ? rawObj.units : initialUnits,
    variationTemplates: Array.isArray(rawObj.variationTemplates) ? rawObj.variationTemplates : initialVariationTemplates,
    contacts: Array.isArray(rawObj.contacts) ? rawObj.contacts : initialContacts,
    products: Array.isArray(rawObj.products) ? rawObj.products : initialProducts,
    purchases: Array.isArray(rawObj.purchases) ? rawObj.purchases : initialPurchases,
    sales: Array.isArray(rawObj.sales) ? rawObj.sales : initialSales,
    expenseCategories: Array.isArray(rawObj.expenseCategories) ? rawObj.expenseCategories : initialExpenseCategories,
    expenses: Array.isArray(rawObj.expenses) ? rawObj.expenses : initialExpenses,
    stockAdjustments: Array.isArray(rawObj.stockAdjustments) ? rawObj.stockAdjustments : initialAdjustments,
    stockTransfers: Array.isArray(rawObj.stockTransfers) ? rawObj.stockTransfers : initialTransfers,
    stockInventories: Array.isArray(rawObj.stockInventories) ? rawObj.stockInventories : initialStockInventories,
    registerLogs: Array.isArray(rawObj.registerLogs) ? rawObj.registerLogs : initialRegisterLogs,
    barcodeSettings: Array.isArray(rawObj.barcodeSettings) ? rawObj.barcodeSettings : initialBarcodeSettings,
    currentBusinessId,
    currentLocationId,
    currentUserId,
    isAuthenticated,
    language,
  };
}

export function getInitialERPState(): ERPState {
  const session = getClientSession();

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        return normalizeERPState(parsed, session);
      }
    }
  } catch (err) {
    console.error('Failed to load ERP state from localStorage:', err);
  }

  return normalizeERPState({}, session);
}

export function saveERPState(state: ERPState) {
  saveClientSession({
    currentBusinessId: state.currentBusinessId,
    currentLocationId: state.currentLocationId,
    currentUserId: state.currentUserId,
    isAuthenticated: state.isAuthenticated,
    language: state.language,
  });

  const sanitizedState: ERPState = {
    ...state,
    users: (state.users || []).map((u) => {
      if (!u || typeof u !== 'object') return u;
      const { passwordHash, ...rest } = u;
      return {
        ...rest,
        hasPassword: Boolean(passwordHash || u.hasPassword),
      };
    }),
  };

  // Always persist lossless copy to IndexedDB (supports 10,000+ products cleanly)
  void enqueueIDBWrite({
    state: sanitizedState,
    savedAt: Date.now(),
  });

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizedState));
    localStorage.removeItem(IDB_OVERFLOW_KEY);
  } catch (err) {
    // Critical: do NOT leave stale old sample data in localStorage when quota is exceeded;
    // mark IndexedDB as authoritative overflow store so reload hydrates cleanly from IDB.
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.setItem(IDB_OVERFLOW_KEY, '1');
    } catch {
      // Ignore secondary storage errors
    }
    console.warn('localStorage quota exceeded; full state persisted in IndexedDB.', err);
  }
}

export function resetERPState(): ERPState {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(SESSION_STORAGE_KEY);
    localStorage.removeItem(IDB_OVERFLOW_KEY);
  } catch {
    // Ignore
  }
  clearSyncMetadata();
  clearQueuedCloudEntityDeletions();
  void clearERPStateFromIndexedDB();
  const fresh = getInitialERPState();
  saveERPState(fresh);
  return fresh;
}

// Compute alerts helper
export function computeAlerts(state: ERPState, businessId: string, locationId: string): {
  paymentAlerts: PaymentDueAlert[];
  lowStockAlerts: LowStockAlert[];
} {
  const paymentAlerts: PaymentDueAlert[] = [];
  const lowStockAlerts: LowStockAlert[] = [];

  if (!state) return { paymentAlerts, lowStockAlerts };

  const now = new Date();
  const purchases = (state.purchases || []).filter((p) => {
    if (!p) return false;
    if (p.businessId !== businessId) return false;
    if (locationId !== 'all' && p.locationId !== locationId) return false;
    return p.paymentStatus !== 'paid' && (p.dueAmount || 0) > 0;
  });

  purchases.forEach((p) => {
    if (!p.paymentDueDate) return;
    const dueDate = new Date(p.paymentDueDate);
    if (isNaN(dueDate.getTime())) return;
    const diffTime = dueDate.getTime() - now.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays <= 7) {
      const supplier = (state.contacts || []).find((c) => c.id === p.supplierId);
      const loc = (state.locations || []).find((l) => l.id === p.locationId);
      paymentAlerts.push({
        id: `alert-pur-${p.id}`,
        type: 'purchase_due',
        referenceNo: p.referenceNo || 'N/A',
        contactName: supplier ? supplier.name : 'Fournisseur Inconnu',
        dueDate: p.paymentDueDate,
        daysRemaining: diffDays,
        amountDue: p.dueAmount || 0,
        locationName: loc ? loc.name : 'Tous emplacements',
      });
    }
  });

  // 2. Customer payment due alerts (for customers with balance)
  const customers = (state.contacts || []).filter((c) => c && c.businessId === businessId && (c.currentBalance || 0) > 0);
  customers.forEach((c) => {
    // Find customer sales with due amounts
    const customerSales = (state.sales || []).filter((s) => s && s.businessId === businessId && s.customerId === c.id && (s.dueAmount || 0) > 0);
    customerSales.forEach((s) => {
      if (!s.saleDate) return;
      const saleDate = new Date(s.saleDate);
      if (isNaN(saleDate.getTime())) return;
      const dueDate = new Date(saleDate);
      dueDate.setDate(dueDate.getDate() + (c.paymentTermsDays || 30));
      const diffTime = dueDate.getTime() - now.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays <= 7) {
        const loc = (state.locations || []).find((l) => l.id === s.locationId);
        paymentAlerts.push({
          id: `alert-cust-${s.id}`,
          type: 'customer_due',
          referenceNo: s.invoiceNo || 'N/A',
          contactName: c.name,
          dueDate: dueDate.toISOString().split('T')[0],
          daysRemaining: diffDays,
          amountDue: s.dueAmount || 0,
          locationName: loc ? loc.name : 'Tous emplacements',
        });
      }
    });
  });

  // 3. Low stock alerts per location
  const products = (state.products || []).filter((p) => p && p.businessId === businessId);
  products.forEach((p) => {
    if (!p.locationStock) return;
    const checkLocations = locationId === 'all'
      ? (state.locations || []).filter((l) => l.businessId === businessId)
      : (state.locations || []).filter((l) => l.id === locationId);

    checkLocations.forEach((loc) => {
      const qty = p.locationStock[loc.id] ?? 0;
      if (qty <= (p.alertQuantity ?? 0)) {
        lowStockAlerts.push({
          productId: p.id,
          productName: p.name,
          sku: p.sku,
          currentStock: qty,
          alertQuantity: p.alertQuantity ?? 0,
          locationName: loc.name,
        });
      }
    });
  });

  return { paymentAlerts, lowStockAlerts };
}

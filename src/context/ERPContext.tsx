import React, { createContext, useContext, useState, useEffect, useRef, useMemo } from 'react';
import {
  ERPState,
  getInitialERPState,
  saveERPState,
  resetERPState,
  computeAlerts,
  normalizeERPState,
  extractSharedERPData,
  getSyncMetadata,
  markLocalDataModified,
  markCloudSyncCompleted,
  loadERPStateFromIndexedDB,
  hasIDBOverflowMarker,
  queueCloudEntityDeletions,
  getQueuedCloudEntityDeletions,
  QueuedEntityDeletion,
} from '../lib/storage';
import {
  saveERPStateToCloud,
  loadERPStateFromCloudDetailed,
  subscribeToERPStateCloud,
  saveSaleDocToFirestore,
  saveMultipleSaleDocsToFirestore,
  subscribeToSalesCloud,
  SalesCloudSnapshotUpdate,
  savePurchaseDocToFirestore,
  saveMultiplePurchaseDocsToFirestore,
  subscribeToPurchasesCloud,
  PurchasesCloudSnapshotUpdate,
  reconcileTenantCollectionsIntoMaster,
  syncUserAccessDirectory,
  fetchCurrentUserAccessProfile,
  CloudUserAccessProfile,
  auth,
  beginFirebaseAuthAction,
  getFirebaseAuthEpoch,
  firebaseSignOut,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  FIREBASE_ADMIN_UID,
  FIREBASE_ADMIN_EMAIL,
  isFirebaseAdminAccount,
  isCurrentFirebaseRootAdmin,
  isTransientOfflineFirestoreError,
  isFirestoreQuotaCooldownActive,
  clearFirestoreQuotaCooldown,
  subscribeToFirestoreQuotaCooldown,
  getFirestoreQuotaErrorMessage,
  FIRESTORE_QUOTA_USER_MESSAGE,
} from '../lib/firebase';
import {
  checkServerSession,
  createServerSession,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_WARNING_LEAD_MS,
  INACTIVITY_LOGOUT_MESSAGE,
  loginWithPasswordOnServer,
  revokeServerSession,
  subscribeSessionExpired,
  switchUserOnServer,
  syncDirectoryOnServer,
} from '../lib/sessionClient';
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
  StockInventoryItem,
  RegisterLog,
  BarcodeSetting,
  PaymentDueAlert,
  LowStockAlert,
} from '../types';

interface ERPContextType {
  state: ERPState;
  currentBusiness: Business;
  currentLocation: BusinessLocation | null;
  currentUser: User;
  currentRole: Role;
  paymentAlerts: PaymentDueAlert[];
  lowStockAlerts: LowStockAlert[];
  isOffline: boolean;
  cloudSyncStatus: 'synced' | 'syncing' | 'offline' | 'error';
  cloudSyncError: string | null;
  lastCloudSyncTime: Date | null;
  forceCloudSync: () => Promise<boolean>;
  isFirebaseAdmin: boolean;
  logoutReason: string | null;
  clearLogoutReason: () => void;
  idleTimeoutMs: number;
  warningLeadMs: number;
  
  // Business & Location Actions
  setBusinessId: (id: string) => void;
  setLocationId: (id: string) => void;
  setUserId: (id: string) => void;
  setLanguage: (lang: 'fr' | 'en') => void;
  addBusiness: (business: Omit<Business, 'id' | 'createdAt'>) => void;
  updateBusiness: (business: Business) => void;
  deleteBusiness: (id: string) => void;
  addLocation: (location: Omit<BusinessLocation, 'id'>) => void;
  updateLocation: (location: BusinessLocation) => void;
  deleteLocation: (id: string) => void;

  // User & Role Actions
  addUser: (user: Omit<User, 'id'> & { id?: string }) => User;
  updateUser: (user: User) => void;
  deleteUser: (id: string) => void;
  addRole: (role: Omit<Role, 'id' | 'isPredefined'>) => void;
  updateRole: (role: Role) => void;
  deleteRole: (id: string) => void;

  // Contacts
  addContact: (contact: Omit<Contact, 'id' | 'currentBalance'>) => void;
  updateContact: (contact: Contact) => void;
  deleteContact: (id: string) => void;

  // Catalog
  addProduct: (product: Omit<Product, 'id'>) => void;
  bulkImportProducts: (
    items: {
      name: string;
      sku: string;
      barcode?: string;
      categoryName?: string;
      brandName?: string;
      unitShortName?: string;
      purchasePrice: number;
      profitMargin: number;
      sellingPrice: number;
      taxRate: number;
      stockQuantity: number;
      hasStockValue?: boolean;
      alertQuantity: number;
      description?: string;
    }[],
    options: {
      targetLocationId: string;
      duplicateStrategy: 'update' | 'skip' | 'create_unique';
      stockUpdateMode?: 'replace' | 'add';
    }
  ) => {
    inserted: number;
    updated: number;
    skipped: number;
    categoriesCreated: number;
    brandsCreated: number;
    unitsCreated: number;
    totalUnitsImported: number;
  };
  bulkAddGeneratedProducts: (params: {
    products: Product[];
    newCategories?: Category[];
    newSubCategories?: SubCategory[];
    newBrands?: Brand[];
    newUnits?: Unit[];
    replaceExistingGenerated?: boolean;
  }) => { addedCount: number; removedCount: number; totalBusinessProducts: number };
  clearGeneratedTestProducts: () => number;
  updateProduct: (product: Product) => void;
  deleteProduct: (id: string) => void;
  deleteProducts: (ids: string[]) => void;
  addCategory: (category: Omit<Category, 'id'>) => void;
  updateCategory: (category: Category) => void;
  deleteCategory: (id: string) => void;
  addSubCategory: (subCategory: Omit<SubCategory, 'id'>) => void;
  updateSubCategory: (subCategory: SubCategory) => void;
  deleteSubCategory: (id: string) => void;
  addBrand: (brand: Omit<Brand, 'id'>) => void;
  updateBrand: (brand: Brand) => void;
  deleteBrand: (id: string) => void;
  addUnit: (unit: Omit<Unit, 'id'>) => void;
  updateUnit: (unit: Unit) => void;
  deleteUnit: (id: string) => void;
  addVariationTemplate: (template: Omit<VariationTemplate, 'id'>) => void;
  updateVariationTemplate: (template: VariationTemplate) => void;
  deleteVariationTemplate: (id: string) => void;

  // Operations
  recordPurchase: (purchase: Omit<Purchase, 'id'>) => void;
  updatePurchase: (purchase: Purchase) => void;
  deletePurchase: (id: string) => void;
  bulkImportPurchases: (
    orders: {
      referenceNo: string;
      purchaseDate: string;
      paymentDueDate: string;
      supplierName: string;
      locationId: string;
      status: Purchase['status'];
      discountAmount: number;
      taxAmount: number;
      paidAmount?: number;
      notes?: string;
      items: {
        productSku: string;
        productName: string;
        quantity: number;
        unitPrice: number;
      }[];
    }[],
    options: {
      duplicateStrategy: 'skip' | 'create_unique' | 'overwrite';
      autoCreateMissingProducts: boolean;
      updateProductPurchasePrice: boolean;
    }
  ) => {
    created: number;
    updated: number;
    skipped: number;
    itemsImported: number;
    productsCreated: number;
    suppliersCreated: number;
    totalAmount: number;
  };
  recordSale: (sale: Omit<Sale, 'id'>) => void;
  bulkImportSales: (
    documents: {
      invoiceNo: string;
      status: Sale['status'];
      saleDate: string;
      locationId: string;
      customerId: string;
      userId: string;
      paymentMethod: Sale['paymentMethod'];
      paidAmount?: number;
      notes?: string;
      items: {
        productId: string;
        variationId?: string;
        productName: string;
        quantity: number;
        unitPrice: number;
        discountAmount: number;
        taxRate?: number;
      }[];
    }[],
    options: {
      duplicateStrategy: 'skip' | 'create_unique';
    }
  ) => {
    created: number;
    skipped: number;
    itemsImported: number;
    salesCount: number;
    quotationsCount: number;
    stockMovementsCreated: number;
    totalAmount: number;
    errors: string[];
  };
  updateSale: (sale: Sale) => void;
  deleteSale: (id: string) => void;
  updateSaleStatus: (saleId: string, status: Sale['status'], paymentStatus: Sale['paymentStatus']) => void;
  recordExpense: (expense: Omit<Expense, 'id'>) => void;
  updateExpense: (expense: Expense) => void;
  deleteExpense: (id: string) => void;
  addExpenseCategory: (cat: Omit<ExpenseCategory, 'id'>) => void;
  deleteExpenseCategory: (id: string) => void;
  recordStockAdjustment: (adj: Omit<StockAdjustment, 'id'>) => void;
  updateStockAdjustment: (adj: StockAdjustment) => void;
  deleteStockAdjustment: (id: string) => void;
  recordStockTransfer: (transfer: Omit<StockTransfer, 'id'>) => void;
  updateStockTransfer: (transfer: StockTransfer) => void;
  deleteStockTransfer: (id: string) => void;
  
  // Stock Physical Inventory
  createStockInventory: (inventory: Omit<StockInventory, 'id'>) => StockInventory;
  updateStockInventory: (inventory: StockInventory) => void;
  reconcileStockInventory: (inventoryId: string) => void;
  cancelStockInventory: (inventoryId: string) => void;
  deleteStockInventory: (id: string) => void;
  
  // Cash Register
  openRegister: (initialCash: number) => void;
  closeRegister: (actualCash: number, notes?: string) => void;

  // Authentication & Session
  loginWithFirebaseUser: (profile: {
    email: string;
    displayName?: string | null;
    photoURL?: string | null;
    firebaseIdToken?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  authenticateUserWithEmailPassword: (
    email: string,
    password: string
  ) => Promise<{ success: boolean; error?: string }>;
  logout: (reasonMessage?: string) => void;

  // System
  resetAllData: () => void;
  exportDatabase: () => void;
  importDatabase: (jsonString: string) => boolean;
  hasPermission: (perm: Role['permissions'][number]) => boolean;
}

const ERPContext = createContext<ERPContextType | undefined>(undefined);

export const ERPProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<ERPState>(getInitialERPState);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'synced' | 'syncing' | 'offline' | 'error'>(
    navigator.onLine ? 'synced' : 'offline'
  );
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [lastCloudSyncTime, setLastCloudSyncTime] = useState<Date | null>(null);
  const [logoutReason, setLogoutReason] = useState<string | null>(null);
  const [idleTimeoutMs, setIdleTimeoutMs] = useState<number>(DEFAULT_IDLE_TIMEOUT_MS);
  const [warningLeadMs, setWarningLeadMs] = useState<number>(DEFAULT_WARNING_LEAD_MS);
  const [firebaseAuthUid, setFirebaseAuthUid] = useState<string | null>(() => auth.currentUser?.uid || null);
  const stateRef = useRef<ERPState>(state);
  stateRef.current = state;
  const lastSharedSliceRefs = useRef<ReturnType<typeof extractSharedERPData>>(extractSharedERPData(state));
  const lastSavedSharedJsonRef = useRef<string>(JSON.stringify(lastSharedSliceRefs.current));
  const pendingCloudSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCloudSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCloudSaveAttemptsRef = useRef<number>(0);
  const isCloudSaveInFlightRef = useRef<boolean>(false);
  const localMutationSeqRef = useRef<number>(0);
  const syncedMutationSeqRef = useRef<number>(0);
  const ownWriteUpdatedAtSetRef = useRef<Set<string>>(new Set());
  const latestOwnWriteMsRef = useRef<number>(0);
  const masterUpdatedAtRef = useRef<string | null>(null);
  const pendingLogoutFlushRef = useRef<Promise<void> | null>(null);
  const cloudSnapshotUnsubRef = useRef<(() => void) | null>(null);
  const cloudSalesByIdRef = useRef<Map<string, Sale>>(new Map());
  const deletedSaleIdsRef = useRef<Set<string>>(new Set());
  const cloudPurchasesByIdRef = useRef<Map<string, Purchase>>(new Map());
  const deletedPurchaseIdsRef = useRef<Set<string>>(new Set());
  const isInitialCloudLoadDone = useRef(false);
  const suppressedSharedJsonSetRef = useRef<Set<string>>(new Set());
  const hasUserMutatedRef = useRef(false);
  const idbHydrationPromiseRef = useRef<Promise<void> | null>(null);

  const recordOwnCloudWrite = (iso: string) => {
    if (!iso) return;
    ownWriteUpdatedAtSetRef.current.add(iso);
    if (ownWriteUpdatedAtSetRef.current.size > 40) {
      const oldest = ownWriteUpdatedAtSetRef.current.values().next().value;
      if (oldest !== undefined) ownWriteUpdatedAtSetRef.current.delete(oldest);
    }
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) {
      latestOwnWriteMsRef.current = Math.max(latestOwnWriteMsRef.current, ms);
    }
  };

  const registerSuppressedState = (nextState: ERPState) => {
    const sharedJson = JSON.stringify(extractSharedERPData(nextState));
    suppressedSharedJsonSetRef.current.add(sharedJson);
    if (suppressedSharedJsonSetRef.current.size > 25) {
      const oldest = suppressedSharedJsonSetRef.current.values().next().value;
      if (oldest !== undefined) suppressedSharedJsonSetRef.current.delete(oldest);
    }
  };

  const markLocalMutationNow = () => {
    hasUserMutatedRef.current = true;
    localMutationSeqRef.current += 1;
    markLocalDataModified();
  };

  const hasUnsyncedLocalMutations = (): boolean =>
    localMutationSeqRef.current > syncedMutationSeqRef.current ||
    isCloudSaveInFlightRef.current ||
    pendingCloudSaveTimerRef.current !== null ||
    retryCloudSaveTimerRef.current !== null ||
    getSyncMetadata().hasPendingCloudSync;

  const clearLogoutReason = () => setLogoutReason(null);

  // Hydrate lossless IndexedDB copy on mount (crucial when localStorage 5MB quota is exceeded)
  useEffect(() => {
    let cancelled = false;
    let hadLocalStorageState = false;
    try {
      hadLocalStorageState = Boolean(localStorage.getItem('erp_app_state_v1'));
    } catch {
      hadLocalStorageState = false;
    }

    const promise = (async () => {
      try {
        const idbResult = await loadERPStateFromIndexedDB();
        if (
          cancelled ||
          !idbResult ||
          !idbResult.state ||
          hasUserMutatedRef.current
        ) {
          return;
        }
        const shouldHydrateFromIDB =
          hasIDBOverflowMarker() || !hadLocalStorageState;
        if (!shouldHydrateFromIDB) return;

        setState((prev) => {
          if (hasUserMutatedRef.current) return prev;
          const hydrated = normalizeERPState({
            ...idbResult.state,
            isAuthenticated: prev.isAuthenticated,
            currentUserId: prev.currentUserId || idbResult.state.currentUserId,
            currentBusinessId:
              prev.currentBusinessId || idbResult.state.currentBusinessId,
            currentLocationId:
              prev.currentLocationId || idbResult.state.currentLocationId,
            language: prev.language || idbResult.state.language,
          });
          registerSuppressedState(hydrated);
          stateRef.current = hydrated;
          lastSavedSharedJsonRef.current = JSON.stringify(
            extractSharedERPData(hydrated)
          );
          return hydrated;
        });
      } catch {
        // Ignore IndexedDB hydration errors
      }
    })();

    idbHydrationPromiseRef.current = promise;
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureRoleInList = (
    roles: Role[],
    roleId: string | undefined,
    permissions: string[] | undefined,
    businessId: string
  ): Role[] => {
    if (!roleId) return roles;
    const safePerms = Array.isArray(permissions)
      ? (permissions.filter((p): p is Role['permissions'][number] => typeof p === 'string'))
      : [];
    const existing = roles.find((r) => r && r.id === roleId);
    if (!existing) {
      if (roleId === 'role-admin') return roles;
      return [
        ...roles,
        {
          id: roleId,
          businessId,
          name:
            roleId === 'role-cashier'
              ? 'Caissier / Vendeur'
              : roleId === 'role-stock'
              ? 'Responsable Stock'
              : `Rôle (${roleId})`,
          isPredefined: roleId === 'role-cashier' || roleId === 'role-admin',
          description: 'Rôle synchronisé',
          permissions: safePerms,
        },
      ];
    }
    if (!existing.isPredefined && permissions && permissions.length > 0 && existing.permissions.length === 0) {
      return roles.map((r) => (r.id === roleId ? { ...r, permissions: safePerms } : r));
    }
    return roles;
  };

  const syncServerDirectorySnapshot = (snapshotState: ERPState, pruneBusinessUsers = false) => {
    const bizId = snapshotState.currentBusinessId || snapshotState.businesses[0]?.id || 'biz-1';
    const tenantRoles = (snapshotState.roles || [])
      .filter((r) => r && (r.isPredefined || !r.businessId || r.businessId === bizId))
      .map((r) => ({
        id: r.id,
        businessId: r.businessId,
        name: r.name,
        isPredefined: r.isPredefined,
        permissions: r.permissions,
      }));
    const tenantUsers = (snapshotState.users || [])
      .filter((u) => u && (u.businessId === bizId || isFirebaseAdminAccount({ uid: u.firebaseUid, email: u.email, userId: u.id })))
      .map((u) => ({
        id: u.id,
        businessId: u.businessId,
        name: u.name,
        email: u.email,
        firebaseUid: u.firebaseUid,
        roleId: u.roleId,
        locationIds: u.locationIds || [],
        isActive: u.isActive !== false,
      }));
    void syncDirectoryOnServer({
      businessId: bizId,
      roles: tenantRoles,
      users: tenantUsers,
      pruneBusinessUsers,
    });
  };

  // Track Firebase Authentication user UID changes and automatically recognize the Firebase Admin UID
  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (fbUser) => {
      const uid = fbUser?.uid || null;
      setFirebaseAuthUid(uid);

      if (uid === FIREBASE_ADMIN_UID) {
        const fbEmail = fbUser?.email?.trim().toLowerCase();
        setState((prev) => {
          if (!prev.isAuthenticated) return prev;
          const activeUser = prev.users.find((u) => u && u.id === prev.currentUserId);
          // Respect intentional user-switching by administrator to another non-admin user in Header
          if (
            activeUser &&
            activeUser.id !== 'usr-firebase-admin' &&
            activeUser.firebaseUid !== FIREBASE_ADMIN_UID &&
            activeUser.email?.trim().toLowerCase() !== FIREBASE_ADMIN_EMAIL
          ) {
            return prev;
          }
          if (
            activeUser &&
            activeUser.firebaseUid === FIREBASE_ADMIN_UID &&
            activeUser.roleId === 'role-admin' &&
            activeUser.isActive !== false
          ) {
            return prev;
          }
          const matchingUser =
            prev.users.find(
              (u) =>
                u &&
                (u.firebaseUid === FIREBASE_ADMIN_UID ||
                  (fbEmail && u.email?.trim().toLowerCase() === fbEmail))
            ) || activeUser;

          if (!matchingUser) return prev;
          const nextUsers = prev.users.map((u) =>
            u && u.id === matchingUser.id
              ? {
                  ...u,
                  firebaseUid: FIREBASE_ADMIN_UID,
                  roleId: 'role-admin',
                  isActive: true,
                }
              : u
          );
          const next: ERPState = {
            ...prev,
            users: nextUsers,
            currentUserId: matchingUser.id,
          };
          registerSuppressedState(next);
          saveERPState(next);
          return next;
        });
      }
    });
    return unsubscribeAuth;
  }, []);

  // Initialize Cloud Sync with Firestore once Firebase Auth is ready
  useEffect(() => {
    let unsubscribeSnapshot: (() => void) | null = null;
    let unsubscribeSalesSnapshot: (() => void) | null = null;
    let unsubscribePurchasesSnapshot: (() => void) | null = null;
    let cancelled = false;

    // Reset initial cloud-load gate whenever Firebase auth user changes so login never races ahead and overwrites cloud
    isInitialCloudLoadDone.current = false;

    const getBlockedDeletedSaleIds = (): Set<string> => {
      const blocked = new Set<string>(deletedSaleIdsRef.current);
      for (const q of getQueuedCloudEntityDeletions()) {
        if (q.collection === 'sales') {
          blocked.add(q.id);
        }
      }
      return blocked;
    };

    const getBlockedDeletedPurchaseIds = (): Set<string> => {
      const blocked = new Set<string>(deletedPurchaseIdsRef.current);
      for (const q of getQueuedCloudEntityDeletions()) {
        if (q.collection === 'purchases') {
          blocked.add(q.id);
        }
      }
      return blocked;
    };

    const mergeLiveCloudSalesIntoState = (update: SalesCloudSnapshotUpdate) => {
      const blockedDeleted = getBlockedDeletedSaleIds();
      const canApplyRemovals = !hasUnsyncedLocalMutations();
      const removedSet = new Set<string>();

      for (const removedId of update.removedIds || []) {
        if (canApplyRemovals && cloudSalesByIdRef.current.has(removedId)) {
          removedSet.add(removedId);
          cloudSalesByIdRef.current.delete(removedId);
        }
      }

      for (const s of update.sales || []) {
        if (s?.id && !blockedDeleted.has(s.id)) {
          cloudSalesByIdRef.current.set(s.id, s);
        }
      }

      if (cloudSalesByIdRef.current.size === 0 && removedSet.size === 0) return;

      setState((prev) => {
        const unsynced = hasUnsyncedLocalMutations();
        const nextMap = new Map<string, Sale>();
        for (const existing of prev.sales || []) {
          if (existing?.id && !removedSet.has(existing.id) && !blockedDeleted.has(existing.id)) {
            nextMap.set(existing.id, existing);
          }
        }
        let changed = removedSet.size > 0 && nextMap.size !== (prev.sales || []).length;
        for (const [id, cloudSale] of cloudSalesByIdRef.current.entries()) {
          if (blockedDeleted.has(id)) continue;
          const prevSale = nextMap.get(id);
          if (!prevSale) {
            nextMap.set(id, cloudSale);
            changed = true;
          } else if (!unsynced && JSON.stringify(prevSale) !== JSON.stringify(cloudSale)) {
            nextMap.set(id, cloudSale);
            changed = true;
          }
        }
        if (!changed) {
          return prev;
        }
        const mergedSales = Array.from(nextMap.values()).sort((a, b) =>
          (b.saleDate || '').localeCompare(a.saleDate || '')
        );
        const next = normalizeERPState({ ...prev, sales: mergedSales });
        registerSuppressedState(next);
        saveERPState(next);
        return next;
      });
    };

    const mergeLiveCloudPurchasesIntoState = (update: PurchasesCloudSnapshotUpdate) => {
      const blockedDeleted = getBlockedDeletedPurchaseIds();
      const canApplyRemovals = !hasUnsyncedLocalMutations();
      const removedSet = new Set<string>();

      for (const removedId of update.removedIds || []) {
        if (canApplyRemovals && cloudPurchasesByIdRef.current.has(removedId)) {
          removedSet.add(removedId);
          cloudPurchasesByIdRef.current.delete(removedId);
        }
      }

      for (const p of update.purchases || []) {
        if (p?.id && !blockedDeleted.has(p.id)) {
          cloudPurchasesByIdRef.current.set(p.id, p);
        }
      }

      if (cloudPurchasesByIdRef.current.size === 0 && removedSet.size === 0) return;

      setState((prev) => {
        const unsynced = hasUnsyncedLocalMutations();
        const nextMap = new Map<string, Purchase>();
        for (const existing of prev.purchases || []) {
          if (existing?.id && !removedSet.has(existing.id) && !blockedDeleted.has(existing.id)) {
            nextMap.set(existing.id, existing);
          }
        }
        let changed = removedSet.size > 0 && nextMap.size !== (prev.purchases || []).length;
        for (const [id, cloudPurchase] of cloudPurchasesByIdRef.current.entries()) {
          if (blockedDeleted.has(id)) continue;
          const prevPurchase = nextMap.get(id);
          if (!prevPurchase) {
            nextMap.set(id, cloudPurchase);
            changed = true;
          } else if (!unsynced && JSON.stringify(prevPurchase) !== JSON.stringify(cloudPurchase)) {
            nextMap.set(id, cloudPurchase);
            changed = true;
          }
        }
        if (!changed) {
          return prev;
        }
        const mergedPurchases = Array.from(nextMap.values()).sort((a, b) =>
          (b.purchaseDate || '').localeCompare(a.purchaseDate || '')
        );
        const next = normalizeERPState({ ...prev, purchases: mergedPurchases });
        registerSuppressedState(next);
        saveERPState(next);
        return next;
      });
    };

    async function initCloudSync() {
      if (!navigator.onLine) {
        setCloudSyncStatus('offline');
        return;
      }

      await auth.authStateReady().catch(() => {});
      if (idbHydrationPromiseRef.current) {
        await idbHydrationPromiseRef.current.catch(() => {});
      }
      if (cancelled) return;

      // Firestore rules require an active authenticated Firebase client session (auth.currentUser)
      if (!firebaseAuthUid || !auth.currentUser || auth.currentUser.uid !== firebaseAuthUid) {
        if (stateRef.current.isAuthenticated) {
          setCloudSyncStatus('error');
          setCloudSyncError(
            "Mode local uniquement : ce compte n'est pas authentifié sur Firebase Cloud. Les ventes créées ici ne seront pas visibles sur les autres postes."
          );
        }
        return;
      }

      const isRootAccount = isFirebaseAdminAccount({
        uid: auth.currentUser.uid,
        email: auth.currentUser.email,
      });

      let resolvedBizId = stateRef.current.currentBusinessId || 'biz-1';
      let activeAccessProfile: CloudUserAccessProfile | null = null;

      const mergeCloudDataIntoState = (
        cloudData: ReturnType<typeof extractSharedERPData>,
        accessProfile: CloudUserAccessProfile | null
      ) => {
        if (hasUnsyncedLocalMutations()) {
          return;
        }
        setState((prev) => {
          if (hasUnsyncedLocalMutations()) {
            return prev;
          }
          const prevActiveUser = prev.users.find((u) => u && u.id === prev.currentUserId);
          const cloudUsers = Array.isArray(cloudData.users) ? [...cloudData.users] : [];
          const activeFbUid = (!isRootAccount && (accessProfile?.uid || auth.currentUser?.uid)) || undefined;
          const activeEmail =
            (!isRootAccount && (accessProfile?.email || auth.currentUser?.email)?.trim().toLowerCase()) ||
            prevActiveUser?.email?.trim().toLowerCase();

          let matchedCloudUser =
            cloudUsers.find((u) => u && u.id === prev.currentUserId) ||
            (activeFbUid ? cloudUsers.find((u) => u && u.firebaseUid === activeFbUid) : undefined) ||
            (activeEmail
              ? cloudUsers.find((u) => u && u.email?.trim().toLowerCase() === activeEmail)
              : undefined);

          if (!matchedCloudUser && prevActiveUser) {
            cloudUsers.push(prevActiveUser);
            matchedCloudUser = prevActiveUser;
          }

          const validUserId = matchedCloudUser?.id || prev.currentUserId;

          const pinnedBizId =
            !isRootAccount && accessProfile?.businessId
              ? accessProfile.businessId
              : prev.currentBusinessId;
          const bizStillExists = cloudData.businesses?.some((b) => b.id === pinnedBizId);
          const validBizId = bizStillExists
            ? pinnedBizId
            : cloudData.businesses?.[0]?.id || pinnedBizId;

          let validLocId = prev.currentLocationId;
          if (
            !isRootAccount &&
            accessProfile &&
            Array.isArray(accessProfile.locationIds) &&
            accessProfile.locationIds.length > 0 &&
            !accessProfile.locationIds.includes('all') &&
            !accessProfile.locationIds.includes(validLocId)
          ) {
            validLocId = accessProfile.locationIds[0];
          } else if (
            !isRootAccount &&
            matchedCloudUser &&
            Array.isArray(matchedCloudUser.locationIds) &&
            matchedCloudUser.locationIds.length > 0 &&
            !matchedCloudUser.locationIds.includes('all') &&
            !matchedCloudUser.locationIds.includes(validLocId)
          ) {
            validLocId = matchedCloudUser.locationIds[0];
          }

          const syncedUsers =
            !isRootAccount && accessProfile
              ? cloudUsers.map((u) =>
                  u &&
                  (u.id === validUserId ||
                    (accessProfile.uid && u.firebaseUid === accessProfile.uid))
                    ? {
                        ...u,
                        businessId: accessProfile.businessId || u.businessId,
                        roleId: accessProfile.roleId || u.roleId,
                        locationIds: accessProfile.locationIds || u.locationIds,
                        isActive: accessProfile.isActive,
                      }
                    : u
                )
              : cloudUsers;

          const syncedRoles = ensureRoleInList(
            Array.isArray(cloudData.roles) && cloudData.roles.length > 0
              ? cloudData.roles
              : prev.roles,
            !isRootAccount ? accessProfile?.roleId || matchedCloudUser?.roleId : undefined,
            !isRootAccount ? accessProfile?.permissions : undefined,
            validBizId
          );

          // Preserve live /sales and /purchases records fetched via real-time listeners so erp_state never reverts/hides them
          const blockedDeleted = getBlockedDeletedSaleIds();
          const salesById = new Map<string, Sale>();
          for (const s of cloudData.sales || []) {
            if (s?.id && !blockedDeleted.has(s.id)) {
              salesById.set(s.id, s);
            }
          }
          for (const [id, liveSale] of cloudSalesByIdRef.current.entries()) {
            if (!blockedDeleted.has(id)) {
              salesById.set(id, liveSale);
            }
          }
          const combinedSales = Array.from(salesById.values()).sort((a, b) =>
            (b.saleDate || '').localeCompare(a.saleDate || '')
          );

          const blockedDeletedPurchases = getBlockedDeletedPurchaseIds();
          const purchasesById = new Map<string, Purchase>();
          for (const p of cloudData.purchases || []) {
            if (p?.id && !blockedDeletedPurchases.has(p.id)) {
              purchasesById.set(p.id, p);
            }
          }
          for (const [id, livePurchase] of cloudPurchasesByIdRef.current.entries()) {
            if (!blockedDeletedPurchases.has(id)) {
              purchasesById.set(id, livePurchase);
            }
          }
          const combinedPurchases = Array.from(purchasesById.values()).sort((a, b) =>
            (b.purchaseDate || '').localeCompare(a.purchaseDate || '')
          );

          const merged = normalizeERPState(
            {
              ...prev,
              ...cloudData,
              sales: combinedSales,
              purchases: combinedPurchases,
              roles: syncedRoles,
              users: syncedUsers,
            },
            {
              currentUserId: validUserId,
              currentBusinessId: validBizId,
              currentLocationId: validLocId,
              isAuthenticated: prev.isAuthenticated,
              language: prev.language,
            }
          );
          registerSuppressedState(merged);
          saveERPState(merged);
          return merged;
        });
      };

      try {
        setCloudSyncStatus('syncing');
        const cloudResult = await loadERPStateFromCloudDetailed(stateRef.current.currentBusinessId);
        if (cancelled) return;

        activeAccessProfile = cloudResult.accessProfile || null;

        if (!isRootAccount && activeAccessProfile && activeAccessProfile.isActive === false) {
          logout('Votre compte a été désactivé par un administrateur.');
          return;
        }

        if (!isRootAccount && cloudResult.accessError) {
          setCloudSyncStatus('error');
          setCloudSyncError(cloudResult.accessError);
          return;
        }

        if (!isRootAccount && activeAccessProfile?.businessId) {
          resolvedBizId = activeAccessProfile.businessId;
        }

        if (
          cloudResult.status === 'found' &&
          cloudResult.data &&
          cloudResult.data.businesses &&
          cloudResult.data.businesses.length > 0
        ) {
          if (cloudResult.updatedAt) {
            masterUpdatedAtRef.current = cloudResult.updatedAt;
          }
          const syncMeta = getSyncMetadata();
          const hasPendingLocalChanges =
            localMutationSeqRef.current > syncedMutationSeqRef.current ||
            syncMeta.hasPendingCloudSync;

          if (hasPendingLocalChanges) {
            // Preserve all unsynced local recordings AND merge any non-conflicting records created by teammates in cloud
            const reconciled = reconcileTenantCollectionsIntoMaster(
              extractSharedERPData(stateRef.current),
              cloudResult.data,
              {
                extraDeletedSaleIds: deletedSaleIdsRef.current,
                extraDeletedPurchaseIds: deletedPurchaseIdsRef.current,
              }
            );
            let stateToUpload = stateRef.current;
            if (reconciled.changed) {
              const mergedPending = normalizeERPState(
                {
                  ...stateRef.current,
                  ...reconciled.next,
                },
                {
                  currentUserId: stateRef.current.currentUserId,
                  currentBusinessId: stateRef.current.currentBusinessId,
                  currentLocationId: stateRef.current.currentLocationId,
                  isAuthenticated: stateRef.current.isAuthenticated,
                  language: stateRef.current.language,
                }
              );
              stateToUpload = mergedPending;
              stateRef.current = mergedPending;
              saveERPState(mergedPending);
              setState((prev) => {
                const next = normalizeERPState(
                  {
                    ...prev,
                    ...reconciled.next,
                  },
                  {
                    currentUserId: prev.currentUserId,
                    currentBusinessId: prev.currentBusinessId,
                    currentLocationId: prev.currentLocationId,
                    isAuthenticated: prev.isAuthenticated,
                    language: prev.language,
                  }
                );
                registerSuppressedState(next);
                saveERPState(next);
                return next;
              });
            }

            if (isFirestoreQuotaCooldownActive()) {
              if (!cancelled) {
                setCloudSyncStatus('error');
                setCloudSyncError(FIRESTORE_QUOTA_USER_MESSAGE);
              }
            } else {
              const targetSeq = localMutationSeqRef.current;
              const nowIso = new Date().toISOString();
              const syncedMutationAt = syncMeta.lastLocalMutationAt || nowIso;
              isCloudSaveInFlightRef.current = true;
              recordOwnCloudWrite(nowIso);
              let saved = false;
              try {
                saved = await saveERPStateToCloud(stateToUpload, nowIso, {
                  businessId: resolvedBizId,
                });
              } finally {
                isCloudSaveInFlightRef.current = false;
              }
              if (!cancelled) {
                if (saved) {
                  syncedMutationSeqRef.current = Math.max(syncedMutationSeqRef.current, targetSeq);
                  markCloudSyncCompleted(nowIso, syncedMutationAt);
                  retryCloudSaveAttemptsRef.current = 0;
                  setLastCloudSyncTime(new Date());
                  setCloudSyncStatus('synced');
                  setCloudSyncError(null);
                } else {
                  setCloudSyncStatus('error');
                  setCloudSyncError(
                    getFirestoreQuotaErrorMessage() || "Échec de synchronisation vers Firebase Cloud."
                  );
                }
              }
            }
          } else {
            mergeCloudDataIntoState(cloudResult.data, activeAccessProfile);
            markCloudSyncCompleted(cloudResult.updatedAt);
            setLastCloudSyncTime(new Date());
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
            if (isRootAccount) {
              syncServerDirectorySnapshot(stateRef.current);
            }
          }
        } else if (cloudResult.status === 'missing') {
          const canBootstrapCloud =
            isRootAccount ||
            Boolean(
              activeAccessProfile &&
                (activeAccessProfile.permissions.includes('manage_settings') ||
                  activeAccessProfile.permissions.includes('manage_businesses'))
            );
          if (canBootstrapCloud) {
            if (isFirestoreQuotaCooldownActive()) {
              if (!cancelled) {
                setCloudSyncStatus('error');
                setCloudSyncError(FIRESTORE_QUOTA_USER_MESSAGE);
              }
            } else {
              const targetSeq = localMutationSeqRef.current;
              const nowIso = new Date().toISOString();
              const syncedMutationAt = getSyncMetadata().lastLocalMutationAt || nowIso;
              isCloudSaveInFlightRef.current = true;
              recordOwnCloudWrite(nowIso);
              let saved = false;
              try {
                saved = await saveERPStateToCloud(stateRef.current, nowIso, {
                  businessId: resolvedBizId,
                });
              } finally {
                isCloudSaveInFlightRef.current = false;
              }
              if (!cancelled) {
                if (saved) {
                  syncedMutationSeqRef.current = Math.max(syncedMutationSeqRef.current, targetSeq);
                  markCloudSyncCompleted(nowIso, syncedMutationAt);
                  retryCloudSaveAttemptsRef.current = 0;
                  setLastCloudSyncTime(new Date());
                  setCloudSyncStatus('synced');
                  setCloudSyncError(null);
                } else {
                  setCloudSyncStatus('error');
                  setCloudSyncError(
                    getFirestoreQuotaErrorMessage() || "Échec de synchronisation vers Firebase Cloud."
                  );
                }
              }
            }
          } else if (!cancelled) {
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
          }
        } else {
          // Read failed (offline or permission): never overwrite Firestore with local state
          if (!cancelled) {
            if (cloudResult.isOffline || !navigator.onLine) {
              setCloudSyncStatus('offline');
              setCloudSyncError(null);
            } else {
              setCloudSyncStatus('error');
              setCloudSyncError("Impossible de lire les données cloud Firestore (vérifiez les permissions).");
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          if (isTransientOfflineFirestoreError(err) || !navigator.onLine) {
            setCloudSyncStatus('offline');
            setCloudSyncError(null);
          } else {
            console.error('Error initializing cloud sync with Firestore:', err);
            setCloudSyncStatus('error');
            setCloudSyncError("Erreur de connexion avec Firebase Firestore.");
          }
        }
      } finally {
        if (!cancelled) {
          isInitialCloudLoadDone.current = true;
          if (
            (localMutationSeqRef.current > syncedMutationSeqRef.current ||
              getSyncMetadata().hasPendingCloudSync) &&
            stateRef.current.isAuthenticated &&
            auth.currentUser &&
            navigator.onLine &&
            !isFirestoreQuotaCooldownActive()
          ) {
            scheduleCloudSaveRef.current(50);
          }
        }
      }

      if (cancelled || !auth.currentUser) return;

      // Real-time listener for multi-device / multi-tab live sync of erp_state
      unsubscribeSnapshot = subscribeToERPStateCloud(
        (incomingData, incomingUpdatedAt) => {
          if (incomingUpdatedAt) {
            masterUpdatedAtRef.current = incomingUpdatedAt;
          }
          if (incomingData && incomingData.businesses && incomingData.businesses.length > 0) {
            if (hasUnsyncedLocalMutations()) {
              return;
            }
            if (
              incomingUpdatedAt &&
              ownWriteUpdatedAtSetRef.current.has(incomingUpdatedAt)
            ) {
              return;
            }
            const incomingMs = incomingUpdatedAt ? Date.parse(incomingUpdatedAt) : 0;
            if (
              incomingMs > 0 &&
              latestOwnWriteMsRef.current > 0 &&
              incomingMs < latestOwnWriteMsRef.current
            ) {
              return;
            }
            const syncMeta = getSyncMetadata();
            const localMutationMs = syncMeta.lastLocalMutationAt
              ? Date.parse(syncMeta.lastLocalMutationAt)
              : 0;
            if (
              localMutationMs > 0 &&
              (!incomingMs || localMutationMs > incomingMs)
            ) {
              return;
            }

            mergeCloudDataIntoState(incomingData, activeAccessProfile);
            markCloudSyncCompleted(incomingUpdatedAt);
            setLastCloudSyncTime(new Date());
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
          }
        },
        (err) => {
          if (cancelled) return;
          if (isTransientOfflineFirestoreError(err) || !navigator.onLine) {
            setCloudSyncStatus('offline');
          } else {
            setCloudSyncStatus('error');
          }
        },
        resolvedBizId
      );
      cloudSnapshotUnsubRef.current = unsubscribeSnapshot;

      // Real-time listener on /sales collection so sales & quotations created by any user sync immediately
      const canReadSalesCollection =
        isRootAccount ||
        Boolean(
          activeAccessProfile?.isActive &&
            activeAccessProfile.permissions.some(
              (p) => p === 'view_sales' || p === 'manage_sales' || p === 'access_pos'
            )
        );
      unsubscribeSalesSnapshot = subscribeToSalesCloud({
        businessId: resolvedBizId,
        locationIds: activeAccessProfile?.locationIds,
        canReadSales: canReadSalesCollection,
        onUpdate: (salesUpdate) => {
          mergeLiveCloudSalesIntoState(salesUpdate);
        },
      });

      // Real-time listener on /purchases collection so purchases & stock supplies created by any user sync immediately
      const canReadPurchasesCollection =
        isRootAccount ||
        Boolean(
          activeAccessProfile?.isActive &&
            activeAccessProfile.permissions.some(
              (p) => p === 'view_purchases' || p === 'manage_purchases'
            )
        );
      unsubscribePurchasesSnapshot = subscribeToPurchasesCloud({
        businessId: resolvedBizId,
        locationIds: activeAccessProfile?.locationIds,
        canReadPurchases: canReadPurchasesCollection,
        onUpdate: (purchasesUpdate) => {
          mergeLiveCloudPurchasesIntoState(purchasesUpdate);
        },
      });
    }

    initCloudSync();

    return () => {
      cancelled = true;
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
        if (cloudSnapshotUnsubRef.current === unsubscribeSnapshot) {
          cloudSnapshotUnsubRef.current = null;
        }
      }
      if (unsubscribeSalesSnapshot) {
        unsubscribeSalesSnapshot();
      }
      if (unsubscribePurchasesSnapshot) {
        unsubscribePurchasesSnapshot();
      }
    };
  }, [firebaseAuthUid]);

  // Root Admin: listen to active tenant `erp_state/{currentBusinessId}` so sales/purchases saved by users on tenant docs merge seamlessly
  useEffect(() => {
    if (!firebaseAuthUid || !auth.currentUser || !state.isAuthenticated || !state.currentBusinessId) {
      return;
    }
    const isRootAccount = isFirebaseAdminAccount({
      uid: auth.currentUser.uid,
      email: auth.currentUser.email,
    });
    if (!isRootAccount) return;

    const bizId = state.currentBusinessId;
    const unsubscribeTenant = subscribeToERPStateCloud(
      (tenantData, tenantUpdatedAt) => {
        if (!tenantData) return;
        if (
          tenantUpdatedAt &&
          ownWriteUpdatedAtSetRef.current.has(tenantUpdatedAt)
        ) {
          return;
        }
        const tenantMs = tenantUpdatedAt ? Date.parse(tenantUpdatedAt) : 0;
        if (
          tenantMs > 0 &&
          latestOwnWriteMsRef.current > 0 &&
          tenantMs < latestOwnWriteMsRef.current
        ) {
          return;
        }
        const masterMs = masterUpdatedAtRef.current ? Date.parse(masterUpdatedAtRef.current) : 0;
        if (masterMs && tenantMs && tenantMs <= masterMs) {
          return;
        }
        if (hasUnsyncedLocalMutations()) return;

        setState((prev) => {
          if (hasUnsyncedLocalMutations()) return prev;
          const prevShared = extractSharedERPData(prev);
          const reconciled = reconcileTenantCollectionsIntoMaster(prevShared, tenantData, {
            extraDeletedSaleIds: deletedSaleIdsRef.current,
            extraDeletedPurchaseIds: deletedPurchaseIdsRef.current,
            updateExistingCollections: new Set([
              'sales',
              'purchases',
              'register_logs',
              'stock_inventories',
            ]),
          });
          if (!reconciled.changed) {
            return prev;
          }
          const prevSaleIds = new Set((prev.sales || []).map((s) => s.id));
          reconciled.next.sales.forEach((s) => {
            if (s?.id && !prevSaleIds.has(s.id)) {
              cloudSalesByIdRef.current.set(s.id, s);
            }
          });
          const prevPurchaseIds = new Set((prev.purchases || []).map((p) => p.id));
          reconciled.next.purchases.forEach((p) => {
            if (p?.id && !prevPurchaseIds.has(p.id)) {
              cloudPurchasesByIdRef.current.set(p.id, p);
            }
          });
          const next = normalizeERPState({
            ...prev,
            ...reconciled.next,
          });
          registerSuppressedState(next);
          saveERPState(next);
          return next;
        });
      },
      undefined,
      bizId,
      { forceTenantDoc: true }
    );

    return unsubscribeTenant;
  }, [firebaseAuthUid, state.isAuthenticated, state.currentBusinessId]);

  const flushCloudSave = async (): Promise<boolean> => {
    if (pendingCloudSaveTimerRef.current) {
      clearTimeout(pendingCloudSaveTimerRef.current);
      pendingCloudSaveTimerRef.current = null;
    }
    if (retryCloudSaveTimerRef.current) {
      clearTimeout(retryCloudSaveTimerRef.current);
      retryCloudSaveTimerRef.current = null;
    }

    const latestState = stateRef.current;
    if (!latestState.isAuthenticated || !auth.currentUser) {
      return false;
    }
    if (!navigator.onLine) {
      setCloudSyncStatus('offline');
      return false;
    }
    if (isFirestoreQuotaCooldownActive()) {
      setCloudSyncStatus('error');
      setCloudSyncError(FIRESTORE_QUOTA_USER_MESSAGE);
      return false;
    }

    setCloudSyncStatus('syncing');
    const targetSeq = localMutationSeqRef.current;
    const nowIso = new Date().toISOString();
    const syncedMutationAt = getSyncMetadata().lastLocalMutationAt || nowIso;

    isCloudSaveInFlightRef.current = true;
    recordOwnCloudWrite(nowIso);
    let success = false;
    try {
      success = await saveERPStateToCloud(latestState, nowIso, {
        businessId: latestState.currentBusinessId,
      });
    } catch {
      success = false;
    } finally {
      isCloudSaveInFlightRef.current = false;
    }

    if (success) {
      syncedMutationSeqRef.current = Math.max(syncedMutationSeqRef.current, targetSeq);
      markCloudSyncCompleted(nowIso, syncedMutationAt);
      retryCloudSaveAttemptsRef.current = 0;

      // If more local mutations arrived while this save was in flight, flush them promptly
      if (
        localMutationSeqRef.current > syncedMutationSeqRef.current ||
        getSyncMetadata().hasPendingCloudSync
      ) {
        scheduleCloudSave(250);
      } else {
        setLastCloudSyncTime(new Date());
        setCloudSyncStatus('synced');
        setCloudSyncError(null);
      }
      return true;
    }

    setCloudSyncStatus('error');
    const quotaMsg = getFirestoreQuotaErrorMessage();
    if (quotaMsg) {
      setCloudSyncError(quotaMsg);
      return false;
    }

    setCloudSyncError(
      "Échec de synchronisation avec Firebase Cloud. Vérifiez votre connexion ou votre profil d'accès."
    );
    if (
      stateRef.current.isAuthenticated &&
      auth.currentUser &&
      navigator.onLine &&
      !isFirestoreQuotaCooldownActive() &&
      retryCloudSaveAttemptsRef.current < 5
    ) {
      const delayMs = 4000 * Math.pow(2, retryCloudSaveAttemptsRef.current);
      retryCloudSaveAttemptsRef.current += 1;
      retryCloudSaveTimerRef.current = setTimeout(() => {
        retryCloudSaveTimerRef.current = null;
        void flushCloudSave();
      }, delayMs);
    }
    return false;
  };

  const scheduleCloudSave = (delayMs = 3000) => {
    if (isFirestoreQuotaCooldownActive()) {
      setCloudSyncStatus('error');
      setCloudSyncError(FIRESTORE_QUOTA_USER_MESSAGE);
      return;
    }
    if (pendingCloudSaveTimerRef.current) {
      clearTimeout(pendingCloudSaveTimerRef.current);
      pendingCloudSaveTimerRef.current = null;
    }
    if (retryCloudSaveTimerRef.current) {
      clearTimeout(retryCloudSaveTimerRef.current);
      retryCloudSaveTimerRef.current = null;
    }
    setCloudSyncStatus('syncing');
    pendingCloudSaveTimerRef.current = setTimeout(() => {
      pendingCloudSaveTimerRef.current = null;
      void flushCloudSave();
    }, delayMs);
  };

  const scheduleCloudSaveRef = useRef(scheduleCloudSave);
  scheduleCloudSaveRef.current = scheduleCloudSave;

  // Clean up any pending cloud timers on unmount & react immediately when Firestore quota circuit-breaker trips
  useEffect(() => {
    const unsubscribeQuota = subscribeToFirestoreQuotaCooldown((active) => {
      if (active) {
        if (pendingCloudSaveTimerRef.current) {
          clearTimeout(pendingCloudSaveTimerRef.current);
          pendingCloudSaveTimerRef.current = null;
        }
        if (retryCloudSaveTimerRef.current) {
          clearTimeout(retryCloudSaveTimerRef.current);
          retryCloudSaveTimerRef.current = null;
        }
        setCloudSyncStatus('error');
        setCloudSyncError(FIRESTORE_QUOTA_USER_MESSAGE);
      }
    });
    return () => {
      unsubscribeQuota();
      if (pendingCloudSaveTimerRef.current) {
        clearTimeout(pendingCloudSaveTimerRef.current);
        pendingCloudSaveTimerRef.current = null;
      }
      if (retryCloudSaveTimerRef.current) {
        clearTimeout(retryCloudSaveTimerRef.current);
        retryCloudSaveTimerRef.current = null;
      }
    };
  }, []);

  // Save locally immediately and schedule serialized debounced sync to Firebase Firestore
  useEffect(() => {
    saveERPState(state);

    const prevSlices = lastSharedSliceRefs.current;
    const anySharedRefChanged =
      state.businesses !== prevSlices.businesses ||
      state.locations !== prevSlices.locations ||
      state.roles !== prevSlices.roles ||
      state.users !== prevSlices.users ||
      state.categories !== prevSlices.categories ||
      (state.subCategories || []) !== prevSlices.subCategories ||
      state.brands !== prevSlices.brands ||
      state.units !== prevSlices.units ||
      state.variationTemplates !== prevSlices.variationTemplates ||
      state.contacts !== prevSlices.contacts ||
      state.products !== prevSlices.products ||
      state.purchases !== prevSlices.purchases ||
      state.sales !== prevSlices.sales ||
      state.expenseCategories !== prevSlices.expenseCategories ||
      state.expenses !== prevSlices.expenses ||
      state.stockAdjustments !== prevSlices.stockAdjustments ||
      (state.stockTransfers || []) !== prevSlices.stockTransfers ||
      (state.stockInventories || []) !== prevSlices.stockInventories ||
      (state.registerLogs || []) !== prevSlices.registerLogs ||
      (state.barcodeSettings || []) !== prevSlices.barcodeSettings;

    let sharedChanged = false;
    if (anySharedRefChanged) {
      const nextSlices = extractSharedERPData(state);
      lastSharedSliceRefs.current = nextSlices;
      const currentSharedJson = JSON.stringify(nextSlices);
      sharedChanged = currentSharedJson !== lastSavedSharedJsonRef.current;
      lastSavedSharedJsonRef.current = currentSharedJson;

      if (suppressedSharedJsonSetRef.current.has(currentSharedJson)) {
        suppressedSharedJsonSetRef.current.delete(currentSharedJson);
        if (
          isInitialCloudLoadDone.current &&
          state.isAuthenticated &&
          auth.currentUser &&
          navigator.onLine &&
          !isFirestoreQuotaCooldownActive() &&
          (localMutationSeqRef.current > syncedMutationSeqRef.current ||
            getSyncMetadata().hasPendingCloudSync) &&
          !isCloudSaveInFlightRef.current &&
          pendingCloudSaveTimerRef.current === null
        ) {
          scheduleCloudSave(3000);
        }
        return;
      }
    }

    if (sharedChanged && state.isAuthenticated) {
      hasUserMutatedRef.current = true;
      localMutationSeqRef.current += 1;
      markLocalDataModified();
    }

    if (!isInitialCloudLoadDone.current) return;

    if (!state.isAuthenticated || !auth.currentUser) {
      if (state.isAuthenticated && sharedChanged) {
        setCloudSyncStatus('error');
        setCloudSyncError(
          "Mode local uniquement : aucune session Firebase Cloud active pour ce compte."
        );
      }
      return;
    }

    if (!navigator.onLine) {
      setCloudSyncStatus('offline');
      return;
    }

    const hasPending =
      sharedChanged ||
      localMutationSeqRef.current > syncedMutationSeqRef.current ||
      getSyncMetadata().hasPendingCloudSync;

    if (!hasPending) {
      return;
    }

    if (isFirestoreQuotaCooldownActive()) {
      setCloudSyncStatus('error');
      setCloudSyncError(FIRESTORE_QUOTA_USER_MESSAGE);
      return;
    }

    scheduleCloudSave(3000);
  }, [state]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      if (isFirestoreQuotaCooldownActive()) return;
      const current = stateRef.current;
      if (
        !current.isAuthenticated ||
        !auth.currentUser ||
        !(
          localMutationSeqRef.current > syncedMutationSeqRef.current ||
          getSyncMetadata().hasPendingCloudSync
        )
      ) {
        return;
      }
      retryCloudSaveAttemptsRef.current = 0;
      void flushCloudSave();
    };
    const handleOffline = () => {
      setIsOffline(true);
      setCloudSyncStatus('offline');
    };
    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        const current = stateRef.current;
        saveERPState(current);
        if (
          current.isAuthenticated &&
          auth.currentUser &&
          navigator.onLine &&
          !isFirestoreQuotaCooldownActive() &&
          (pendingCloudSaveTimerRef.current !== null ||
            localMutationSeqRef.current > syncedMutationSeqRef.current ||
            getSyncMetadata().hasPendingCloudSync)
        ) {
          void flushCloudSave();
        }
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    window.addEventListener('pagehide', handleVisibilityOrHide);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
      window.removeEventListener('pagehide', handleVisibilityOrHide);
    };
  }, []);

  // Force manual cloud sync
  const forceCloudSync = async (): Promise<boolean> => {
    await clearFirestoreQuotaCooldown();
    retryCloudSaveAttemptsRef.current = 0;
    return flushCloudSave();
  };

  // Active Business, Location, User with resilient fallbacks
  const currentBusiness: Business =
    (state.businesses && state.businesses.find((b) => b && b.id === state.currentBusinessId)) ||
    (state.businesses && state.businesses[0]) || {
      id: 'biz-1',
      name: 'Entreprise Principale',
      currency: 'XOF',
      currencyCode: 'XOF',
      currencySymbol: 'FCFA',
      timezone: 'Africa/Abidjan',
      financialYearStartMonth: 1,
      taxNumber: 'CI-ABJ-01',
      phone: '+225 07 00 00 00',
      email: 'contact@commerce.ci',
      address: 'Abidjan, Côte d’Ivoire',
      defaultProfitMargin: 25,
      skuPrefix: 'ART',
      createdAt: new Date().toISOString(),
    };

  const currentLocation =
    !state.currentLocationId || state.currentLocationId === 'all'
      ? null
      : (state.locations || []).find((l) => l && l.id === state.currentLocationId) || null;

  const matchedCurrentUser =
    state.users && state.users.find((u) => u && u.id === state.currentUserId);
  const currentUser: User =
    matchedCurrentUser ||
    (!state.isAuthenticated && state.users && state.users[0]) || {
      id: state.currentUserId || 'usr-restricted',
      name: 'Utilisateur',
      email: '',
      businessId: currentBusiness.id,
      roleId: 'role-restricted',
      locationIds: [],
      isActive: !state.isAuthenticated,
      status: state.isAuthenticated ? ('inactive' as const) : ('active' as const),
      phone: '',
    };

  // Evaluate Firebase Admin strictly against the currently active user profile (respects Header user switching)
  const isFirebaseAdmin = Boolean(
    currentUser?.firebaseUid === FIREBASE_ADMIN_UID ||
    currentUser?.id === 'usr-firebase-admin' ||
    currentUser?.email?.trim().toLowerCase() === FIREBASE_ADMIN_EMAIL
  );

  const matchedRole = state.roles && state.roles.find((r) => r && r.id === currentUser.roleId);
  const currentRole: Role =
    matchedRole ||
    (isFirebaseAdmin
      ? {
          id: 'role-admin',
          name: 'Administrateur',
          isPredefined: true,
          description: 'Accès complet à toutes les fonctionnalités',
          permissions: [
            'manage_businesses',
            'manage_locations',
            'manage_users',
            'manage_roles',
            'view_contacts',
            'manage_contacts',
            'view_products',
            'manage_products',
            'view_purchases',
            'manage_purchases',
            'access_pos',
            'view_sales',
            'manage_sales',
            'view_expenses',
            'manage_expenses',
            'view_reports',
            'adjust_stock',
            'print_barcodes',
            'manage_settings',
          ] as Role['permissions'],
        }
      : {
          id: currentUser?.roleId || 'role-restricted',
          name: 'Accès Restreint',
          isPredefined: true,
          description: 'Rôle restreint par défaut',
          permissions: [],
        });

  const { paymentAlerts, lowStockAlerts } = useMemo(
    () =>
      computeAlerts(
        state,
        currentBusiness?.id || 'biz-1',
        state.currentLocationId || 'all'
      ),
    [
      state.purchases,
      state.sales,
      state.contacts,
      state.products,
      state.locations,
      currentBusiness?.id,
      state.currentLocationId,
    ]
  );

  const hasPermission = (perm: Role['permissions'][number]) => {
    if (isFirebaseAdmin) return true;
    if (currentUser?.isActive === false) return false;
    if (!currentRole || !Array.isArray(currentRole.permissions)) return false;
    return currentRole.permissions.includes(perm);
  };

  // State mutators (local client session & shared entities)
  const setBusinessId = (id: string) => {
    if (
      !isFirebaseAdmin &&
      currentUser?.businessId &&
      id !== currentUser.businessId &&
      !hasPermission('manage_businesses')
    ) {
      return;
    }
    setState((prev) => {
      const next = { ...prev, currentBusinessId: id };
      saveERPState(next);
      return next;
    });
  };

  const setLocationId = (id: string) => {
    if (
      !isFirebaseAdmin &&
      Array.isArray(currentUser?.locationIds) &&
      currentUser.locationIds.length > 0 &&
      !currentUser.locationIds.includes('all') &&
      (id === 'all' || !currentUser.locationIds.includes(id))
    ) {
      return;
    }
    setState((prev) => {
      const next = { ...prev, currentLocationId: id };
      saveERPState(next);
      return next;
    });
  };

  const resolveLocationForUser = (targetUser: User | undefined, fallbackLocationId: string): string => {
    if (
      targetUser &&
      Array.isArray(targetUser.locationIds) &&
      targetUser.locationIds.length > 0 &&
      !targetUser.locationIds.includes('all')
    ) {
      return targetUser.locationIds[0];
    }
    return fallbackLocationId || 'all';
  };

  const setUserId = (id: string) => {
    if (!hasPermission('manage_users')) return;
    const candidateUser = stateRef.current.users.find((u) => u.id === id);
    if (
      isFirebaseAdminAccount({
        uid: candidateUser?.firebaseUid,
        email: candidateUser?.email,
        userId: id,
      }) &&
      !isCurrentFirebaseRootAdmin()
    ) {
      return;
    }
    void (async () => {
      let res = await switchUserOnServer(id);
      if (!res.ok && res.status === 404) {
        const snapshot = stateRef.current;
        const bizId = snapshot.currentBusinessId || snapshot.businesses[0]?.id || 'biz-1';
        const synced = await syncDirectoryOnServer({
          businessId: bizId,
          roles: snapshot.roles.map((r) => ({
            id: r.id,
            businessId: r.businessId,
            name: r.name,
            isPredefined: r.isPredefined,
            permissions: r.permissions,
          })),
          users: snapshot.users.map((u) => ({
            id: u.id,
            businessId: u.businessId,
            name: u.name,
            email: u.email,
            firebaseUid: u.firebaseUid,
            roleId: u.roleId,
            locationIds: u.locationIds || [],
            isActive: u.isActive !== false,
          })),
        });
        if (synced) {
          res = await switchUserOnServer(id);
        }
      }
      if (res.ok || res.offline || res.apiUnavailable) {
        if (res.ok) {
          setIdleTimeoutMs(res.idleTimeoutMs);
          setWarningLeadMs(res.warningLeadMs);
        }
        setState((prev) => {
          const targetUser = prev.users.find((u) => u.id === id);
          const next = {
            ...prev,
            currentUserId: id,
            currentBusinessId: targetUser ? targetUser.businessId : prev.currentBusinessId,
            currentLocationId: targetUser
              ? resolveLocationForUser(targetUser, 'all')
              : prev.currentLocationId,
          };
          registerSuppressedState(next);
          saveERPState(next);
          return next;
        });
      }
    })();
  };

  const loginWithFirebaseUser = async (profile: {
    uid?: string;
    email: string;
    displayName?: string | null;
    photoURL?: string | null;
    firebaseIdToken?: string;
  }): Promise<{ success: boolean; error?: string }> => {
    if (pendingLogoutFlushRef.current) {
      await pendingLogoutFlushRef.current.catch(() => {});
    }
    const normalizedEmail = profile.email.trim().toLowerCase();
    const idToken =
      profile.firebaseIdToken || (await auth.currentUser?.getIdToken().catch(() => undefined));

    if (!idToken) {
      return {
        success: false,
        error: 'Échec de vérification du jeton d’authentification Firebase.',
      };
    }

    const sessionRes = await createServerSession({ firebaseIdToken: idToken });
    if (!sessionRes.ok && !sessionRes.offline && !sessionRes.apiUnavailable) {
      return {
        success: false,
        error:
          sessionRes.message ||
          'Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.',
      };
    }

    if (sessionRes.ok) {
      setIdleTimeoutMs(sessionRes.idleTimeoutMs);
      setWarningLeadMs(sessionRes.warningLeadMs);
    }

    setLogoutReason(null);

    const resolvedUid = profile.uid || auth.currentUser?.uid || sessionRes.firebaseUid;
    if (auth.currentUser?.uid) {
      setFirebaseAuthUid(auth.currentUser.uid);
    }

    const accessProfile = auth.currentUser
      ? await fetchCurrentUserAccessProfile().catch(() => null)
      : null;

    const isAdminAccount = isFirebaseAdminAccount({
      uid: resolvedUid,
      email: normalizedEmail,
      userId: accessProfile?.userId || sessionRes.userId,
    });

    if (!isAdminAccount && accessProfile && accessProfile.isActive === false) {
      await firebaseSignOut(auth).catch(() => {});
      void revokeServerSession();
      return {
        success: false,
        error: 'Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.',
      };
    }

    const existing = state.users.find(
      (u) =>
        u &&
        ((resolvedUid && u.firebaseUid === resolvedUid) ||
          (sessionRes.userId && u.id === sessionRes.userId) ||
          u.email?.trim().toLowerCase() === normalizedEmail)
    );

    if (
      existing &&
      existing.isActive === false &&
      !isAdminAccount &&
      accessProfile?.isActive !== true
    ) {
      return {
        success: false,
        error: 'Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.',
      };
    }

    const resolvedRoleId = isAdminAccount
      ? 'role-admin'
      : accessProfile?.roleId || sessionRes.roleId || existing?.roleId || 'role-cashier';
    const resolvedPermissions =
      accessProfile?.permissions && accessProfile.permissions.length > 0
        ? accessProfile.permissions
        : sessionRes.permissions;
    const resolvedLocationIds = isAdminAccount
      ? ['all']
      : accessProfile?.locationIds || sessionRes.locationIds || existing?.locationIds || [];

    setState((prev) => {
      const targetUser = prev.users.find(
        (u) =>
          u &&
          ((resolvedUid && u.firebaseUid === resolvedUid) ||
            (sessionRes.userId && u.id === sessionRes.userId) ||
            u.email?.trim().toLowerCase() === normalizedEmail)
      );

      const resolvedBizId = isAdminAccount
        ? prev.businesses.some((b) => b.id === prev.currentBusinessId)
          ? prev.currentBusinessId
          : prev.businesses[0]?.id || 'biz-1'
        : accessProfile?.businessId ||
          sessionRes.businessId ||
          targetUser?.businessId ||
          prev.businesses[0]?.id ||
          'biz-1';

      const nextRoles = ensureRoleInList(
        prev.roles,
        resolvedRoleId,
        resolvedPermissions,
        resolvedBizId
      );

      if (targetUser) {
        const updatedTarget: User = {
          ...targetUser,
          name: profile.displayName?.trim() || sessionRes.name || targetUser.name,
          firebaseUid: resolvedUid || targetUser.firebaseUid,
          avatar: profile.photoURL || targetUser.avatar,
          businessId: isAdminAccount ? targetUser.businessId : resolvedBizId,
          roleId: resolvedRoleId,
          isActive: isAdminAccount
            ? true
            : accessProfile
            ? accessProfile.isActive
            : targetUser.isActive,
          locationIds: resolvedLocationIds,
        };
        const updatedUsers = prev.users.map((u) => (u.id === targetUser.id ? updatedTarget : u));
        const next: ERPState = {
          ...prev,
          roles: nextRoles,
          users: updatedUsers,
          currentUserId: updatedTarget.id,
          currentBusinessId: resolvedBizId,
          currentLocationId: resolveLocationForUser(updatedTarget, prev.currentLocationId),
          isAuthenticated: true,
        };
        registerSuppressedState(next);
        saveERPState(next);
        return next;
      }

      const defaultAdminIdTaken = prev.users.some(
        (u) => u && u.id === 'usr-firebase-admin' && u.email?.trim().toLowerCase() !== normalizedEmail
      );
      const resolvedUserId =
        accessProfile?.userId ||
        sessionRes.userId ||
        (isAdminAccount
          ? defaultAdminIdTaken
            ? `usr-firebase-${resolvedUid || Date.now()}`
            : 'usr-firebase-admin'
          : `usr-${resolvedUid || Date.now()}`);

      const newUser: User = {
        id: resolvedUserId,
        businessId: resolvedBizId,
        name:
          profile.displayName?.trim() ||
          sessionRes.name ||
          (isAdminAccount ? 'Administrateur Firebase' : profile.email.split('@')[0] || 'Utilisateur'),
        email: profile.email.trim(),
        firebaseUid: resolvedUid,
        roleId: resolvedRoleId,
        locationIds: resolvedLocationIds,
        phone: '',
        isActive: true,
        status: 'active',
        avatar: profile.photoURL || undefined,
      };

      const next: ERPState = {
        ...prev,
        roles: nextRoles,
        users: [...prev.users, newUser],
        currentUserId: newUser.id,
        currentBusinessId: newUser.businessId,
        currentLocationId: resolveLocationForUser(newUser, prev.currentLocationId),
        isAuthenticated: true,
      };
      registerSuppressedState(next);
      saveERPState(next);
      return next;
    });

    if (isAdminAccount) {
      syncServerDirectorySnapshot(stateRef.current);
    }

    return { success: true };
  };

  const authenticateUserWithEmailPassword = async (
    emailInput: string,
    passwordInput: string
  ): Promise<{ success: boolean; error?: string }> => {
    if (pendingLogoutFlushRef.current) {
      await pendingLogoutFlushRef.current.catch(() => {});
    }
    const trimmedEmail = emailInput.trim();
    const normalizedEmail = trimmedEmail.toLowerCase();

    // Verify credentials on server (rate-limited, scrypt/PBKDF2, uniform anti-enumeration errors)
    const serverAuth = await loginWithPasswordOnServer(trimmedEmail, passwordInput);

    if (serverAuth.ok && serverAuth.userId) {
      setLogoutReason(null);
      setIdleTimeoutMs(serverAuth.idleTimeoutMs);
      setWarningLeadMs(serverAuth.warningLeadMs);

      if (auth.currentUser && auth.currentUser.email?.toLowerCase() !== normalizedEmail) {
        await firebaseSignOut(auth).catch(() => {});
      }

      // Also ensure client Firebase SDK session is active so Firestore rules authorize the signed-in user
      let resolvedFbUid = auth.currentUser?.uid || serverAuth.firebaseUid;
      if (!auth.currentUser || auth.currentUser.email?.toLowerCase() !== normalizedEmail) {
        try {
          const fbCred = await signInWithEmailAndPassword(auth, trimmedEmail, passwordInput);
          resolvedFbUid = fbCred.user.uid;
        } catch {
          // Local server-only account without Firebase Auth record
        }
      }
      if (auth.currentUser?.uid) {
        setFirebaseAuthUid(auth.currentUser.uid);
      }

      const accessProfile = auth.currentUser
        ? await fetchCurrentUserAccessProfile().catch(() => null)
        : null;

      const isAdminAccount = isFirebaseAdminAccount({
        uid: resolvedFbUid,
        email: normalizedEmail,
        userId: accessProfile?.userId || serverAuth.userId,
      });

      if (!isAdminAccount && accessProfile && accessProfile.isActive === false) {
        await firebaseSignOut(auth).catch(() => {});
        void revokeServerSession();
        return {
          success: false,
          error: 'Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.',
        };
      }

      const resolvedRoleId = isAdminAccount
        ? 'role-admin'
        : accessProfile?.roleId || serverAuth.roleId || 'role-cashier';
      const resolvedPermissions =
        accessProfile?.permissions && accessProfile.permissions.length > 0
          ? accessProfile.permissions
          : serverAuth.permissions;
      const resolvedLocationIds = isAdminAccount
        ? ['all']
        : accessProfile?.locationIds || serverAuth.locationIds;

      setState((prev) => {
        const matched = prev.users.find(
          (u) =>
            u &&
            ((resolvedFbUid && u.firebaseUid === resolvedFbUid) ||
              u.id === serverAuth.userId ||
              u.email?.trim().toLowerCase() === normalizedEmail)
        );

        const resolvedBizId = isAdminAccount
          ? prev.businesses.some((b) => b.id === prev.currentBusinessId)
            ? prev.currentBusinessId
            : prev.businesses[0]?.id || 'biz-1'
          : accessProfile?.businessId ||
            serverAuth.businessId ||
            matched?.businessId ||
            prev.businesses[0]?.id ||
            'biz-1';

        const nextRoles = ensureRoleInList(
          prev.roles,
          resolvedRoleId,
          resolvedPermissions,
          resolvedBizId
        );

        if (matched) {
          const updatedMatched: User = {
            ...matched,
            name: serverAuth.name || matched.name,
            firebaseUid: resolvedFbUid || matched.firebaseUid,
            businessId: isAdminAccount ? matched.businessId : resolvedBizId,
            roleId: resolvedRoleId,
            locationIds: resolvedLocationIds || matched.locationIds,
            isActive: isAdminAccount
              ? true
              : accessProfile
              ? accessProfile.isActive
              : true,
          };
          const nextUsers = prev.users.map((u) => (u.id === matched.id ? updatedMatched : u));
          const next: ERPState = {
            ...prev,
            roles: nextRoles,
            users: nextUsers,
            currentUserId: updatedMatched.id,
            currentBusinessId: resolvedBizId,
            currentLocationId: resolveLocationForUser(updatedMatched, prev.currentLocationId),
            isAuthenticated: true,
          };
          registerSuppressedState(next);
          saveERPState(next);
          return next;
        }

        const newUser: User = {
          id: accessProfile?.userId || serverAuth.userId!,
          businessId: resolvedBizId,
          name:
            serverAuth.name ||
            (isAdminAccount ? 'Administrateur Firebase' : trimmedEmail.split('@')[0] || 'Utilisateur'),
          email: trimmedEmail,
          firebaseUid: resolvedFbUid,
          roleId: resolvedRoleId,
          locationIds: resolvedLocationIds || [],
          isActive: true,
          status: 'active',
        };
        const next: ERPState = {
          ...prev,
          roles: nextRoles,
          users: [...prev.users, newUser],
          currentUserId: newUser.id,
          currentBusinessId: newUser.businessId,
          currentLocationId: resolveLocationForUser(newUser, prev.currentLocationId),
          isAuthenticated: true,
        };
        registerSuppressedState(next);
        saveERPState(next);
        return next;
      });

      if (isAdminAccount) {
        syncServerDirectorySnapshot(stateRef.current);
      }

      return { success: true };
    }

    if (!serverAuth.offline && !serverAuth.apiUnavailable) {
      if (serverAuth.status === 429) {
        return {
          success: false,
          error:
            serverAuth.message ||
            'Trop de tentatives infructueuses. Veuillez patienter avant de réessayer.',
        };
      }

      return {
        success: false,
        error: 'Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.',
      };
    }

    // Fallback via Firebase Auth SDK when backend API is unavailable (e.g., static hosting like Hostinger) or offline
    try {
      const credential = await signInWithEmailAndPassword(auth, trimmedEmail, passwordInput);
      const firebaseIdToken = await credential.user.getIdToken();
      return loginWithFirebaseUser({
        uid: credential.user.uid,
        email: credential.user.email || trimmedEmail,
        displayName: credential.user.displayName,
        photoURL: credential.user.photoURL,
        firebaseIdToken,
      });
    } catch (error: any) {
      const code = error?.code || '';
      switch (code) {
        case 'auth/too-many-requests':
          return {
            success: false,
            error: 'Trop de tentatives infructueuses. Veuillez patienter avant de réessayer.',
          };
        case 'auth/unauthorized-domain':
          return {
            success: false,
            error:
              'Ce domaine n’est pas autorisé dans Firebase Authentication (ajoutez ce domaine dans Firebase Console > Authentication > Paramètres > Domaines autorisés).',
          };
        case 'auth/operation-not-allowed':
          return {
            success: false,
            error:
              'La connexion Email/Mot de passe n’est pas activée dans votre console Firebase Authentication.',
          };
        case 'auth/network-request-failed':
          return {
            success: false,
            error: 'Erreur réseau. Vérifiez votre connexion internet et réessayez.',
          };
        default:
          return {
            success: false,
            error: 'Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.',
          };
      }
    }
  };

  const logout = (reasonMessage?: string) => {
    const hadPendingTimer = Boolean(pendingCloudSaveTimerRef.current || retryCloudSaveTimerRef.current);
    if (pendingCloudSaveTimerRef.current) {
      clearTimeout(pendingCloudSaveTimerRef.current);
      pendingCloudSaveTimerRef.current = null;
    }
    if (retryCloudSaveTimerRef.current) {
      clearTimeout(retryCloudSaveTimerRef.current);
      retryCloudSaveTimerRef.current = null;
    }

    const snapshotToFlush = stateRef.current;
    saveERPState({
      ...snapshotToFlush,
      isAuthenticated: false,
    });

    void revokeServerSession();
    cloudSalesByIdRef.current.clear();
    deletedSaleIdsRef.current.clear();
    cloudPurchasesByIdRef.current.clear();
    deletedPurchaseIdsRef.current.clear();
    masterUpdatedAtRef.current = null;
    setCloudSyncError(null);
    setLogoutReason(
      typeof reasonMessage === 'string' && reasonMessage.trim().length > 0 ? reasonMessage : null
    );
    setState((prev) => {
      const next: ERPState = {
        ...prev,
        isAuthenticated: false,
      };
      saveERPState(next);
      return next;
    });

    const targetSeqAtLogout = localMutationSeqRef.current;
    const logoutEpoch = beginFirebaseAuthAction();
    const flushAndSignOut = async () => {
      try {
        if (
          auth.currentUser &&
          navigator.onLine &&
          (hadPendingTimer ||
            targetSeqAtLogout > syncedMutationSeqRef.current ||
            getSyncMetadata().hasPendingCloudSync)
        ) {
          const nowIso = new Date().toISOString();
          const syncedMutationAt = getSyncMetadata().lastLocalMutationAt || nowIso;
          isCloudSaveInFlightRef.current = true;
          recordOwnCloudWrite(nowIso);
          let ok = false;
          try {
            ok = await saveERPStateToCloud(snapshotToFlush, nowIso, {
              businessId: snapshotToFlush.currentBusinessId,
            });
          } finally {
            isCloudSaveInFlightRef.current = false;
          }
          if (ok) {
            syncedMutationSeqRef.current = Math.max(syncedMutationSeqRef.current, targetSeqAtLogout);
            markCloudSyncCompleted(nowIso, syncedMutationAt);
          }
        }
      } catch {
        // Pending flag stays in localStorage so next login pushes local changes
      } finally {
        if (getFirebaseAuthEpoch() === logoutEpoch) {
          if (cloudSnapshotUnsubRef.current) {
            cloudSnapshotUnsubRef.current();
            cloudSnapshotUnsubRef.current = null;
          }
          setFirebaseAuthUid(null);
          try {
            await firebaseSignOut(auth);
          } catch {}
        }
      }
    };

    const flushPromise = flushAndSignOut().finally(() => {
      if (pendingLogoutFlushRef.current === flushPromise) {
        pendingLogoutFlushRef.current = null;
      }
    });
    pendingLogoutFlushRef.current = flushPromise;
  };

  // Listen for 401 SESSION_EXPIRED responses from any authenticated fetch call
  useEffect(() => {
    const unsubscribe = subscribeSessionExpired((message) => {
      logout(message || INACTIVITY_LOGOUT_MESSAGE);
    });
    return unsubscribe;
  }, []);

  // Validate existing server session on initial mount when local state indicates authenticated
  useEffect(() => {
    if (!state.isAuthenticated) return;
    let cancelled = false;

    void checkServerSession().then(async (res) => {
      if (cancelled) return;
      if (res.authenticated) {
        setIdleTimeoutMs(res.idleTimeoutMs);
        setWarningLeadMs(res.warningLeadMs);
        const isServerFbAdmin = isFirebaseAdminAccount({
          uid: res.firebaseUid,
          email: res.email,
          userId: res.userId,
        });
        // Align client active user & role strictly with server-verified session identity
        if (res.userId) {
          setState((prev) => {
            const matched = prev.users.find(
              (u) =>
                u &&
                (u.id === res.userId ||
                  (res.email && u.email?.trim().toLowerCase() === res.email.trim().toLowerCase()))
            );
            const resolvedRoleId = isServerFbAdmin
              ? 'role-admin'
              : res.roleId || matched?.roleId || 'role-cashier';
            const resolvedBizId = isServerFbAdmin
              ? matched?.businessId || res.businessId || prev.currentBusinessId
              : res.businessId || matched?.businessId || prev.currentBusinessId;
            const resolvedLocations = isServerFbAdmin
              ? ['all']
              : res.locationIds || matched?.locationIds || [];

            const nextRoles = ensureRoleInList(
              prev.roles,
              resolvedRoleId,
              res.permissions,
              resolvedBizId
            );

            if (!matched) {
              const createdUser: User = {
                id: res.userId!,
                businessId: resolvedBizId,
                name: res.name || (res.email ? res.email.split('@')[0] : 'Utilisateur'),
                email: res.email || '',
                firebaseUid: res.firebaseUid,
                roleId: resolvedRoleId,
                locationIds: resolvedLocations,
                isActive: true,
                status: 'active',
              };
              const next: ERPState = {
                ...prev,
                roles: nextRoles,
                users: [...prev.users, createdUser],
                currentUserId: createdUser.id,
                currentBusinessId: resolvedBizId,
                currentLocationId: resolveLocationForUser(createdUser, prev.currentLocationId),
              };
              registerSuppressedState(next);
              saveERPState(next);
              return next;
            }

            const needsSync =
              prev.currentUserId !== matched.id ||
              matched.roleId !== resolvedRoleId ||
              (!isServerFbAdmin && res.businessId && matched.businessId !== res.businessId) ||
              (res.firebaseUid && matched.firebaseUid !== res.firebaseUid) ||
              nextRoles !== prev.roles;

            if (!needsSync) return prev;

            const nextUsers = prev.users.map((u) =>
              u.id === matched.id
                ? {
                    ...u,
                    businessId: resolvedBizId,
                    roleId: resolvedRoleId,
                    locationIds: resolvedLocations,
                    firebaseUid: res.firebaseUid || u.firebaseUid,
                    isActive: true,
                  }
                : u
            );
            const next: ERPState = {
              ...prev,
              roles: nextRoles,
              users: nextUsers,
              currentUserId: matched.id,
              currentBusinessId: resolvedBizId,
              currentLocationId: resolveLocationForUser(
                { ...matched, locationIds: resolvedLocations },
                prev.currentLocationId
              ),
            };
            registerSuppressedState(next);
            saveERPState(next);
            return next;
          });
        }
        return;
      }
      if (res.offline || res.apiUnavailable) {
        return;
      }
      if (res.code === 'SESSION_EXPIRED') {
        logout(res.message || INACTIVITY_LOGOUT_MESSAGE);
        return;
      }
      if (res.code === 'UNAUTHENTICATED' || res.code === 'SESSION_REVOKED') {
        if (res.code === 'UNAUTHENTICATED') {
          await auth.authStateReady().catch(() => {});
          if (cancelled) return;
          if (auth.currentUser) {
            const refreshedToken = await auth.currentUser.getIdToken().catch(() => null);
            if (cancelled) return;
            if (refreshedToken) {
              const recreated = await createServerSession({ firebaseIdToken: refreshedToken });
              if (cancelled) return;
              if (recreated.ok || recreated.offline || recreated.apiUnavailable) {
                if (recreated.ok) {
                  setIdleTimeoutMs(recreated.idleTimeoutMs);
                  setWarningLeadMs(recreated.warningLeadMs);
                }
                return;
              }
            }
          }
        }
        logout();
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const setLanguage = (lang: 'fr' | 'en') => {
    setState((prev) => {
      const next = { ...prev, language: lang };
      saveERPState(next);
      return next;
    });
  };

  const addBusiness = (biz: Omit<Business, 'id' | 'createdAt'>) => {
    if (!hasPermission('manage_businesses')) return;
    markLocalMutationNow();
    const newBiz: Business = {
      ...biz,
      id: `biz-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    // Also create default walk-in customer and default location for new business
    const defaultLoc: BusinessLocation = {
      id: `loc-${Date.now()}`,
      businessId: newBiz.id,
      name: 'Siège Principal',
      code: 'LOC-01',
      address: 'Adresse du siège',
      city: 'Ville',
      country: 'Pays',
      phone: '+225 00000000',
      email: `contact@${newBiz.name.toLowerCase().replace(/\s+/g, '')}.com`,
      invoiceLayout: {
        headerText: `${newBiz.name.toUpperCase()} - Facture Officielle`,
        footerText: 'Merci pour votre achat !',
        showLogo: true,
        invoicePrefix: 'FAC-',
        quotationPrefix: 'DEV-',
        primaryColor: '#1e40af',
        showTaxDetails: true,
        termsAndConditions: 'Paiement selon les conditions convenues.',
      },
    };
    const defaultWalkIn: Contact = {
      id: `cnt-walkin-${newBiz.id}`,
      businessId: newBiz.id,
      type: 'customer',
      name: 'Client de Passage',
      companyName: 'Particulier',
      phone: '+225 00000000',
      paymentTermsDays: 0,
      currentBalance: 0,
      isDefaultWalkIn: true,
    };

    setState((prev) => ({
      ...prev,
      businesses: [...prev.businesses, newBiz],
      locations: [...prev.locations, defaultLoc],
      contacts: [...prev.contacts, defaultWalkIn],
      currentBusinessId: newBiz.id,
      currentLocationId: defaultLoc.id,
    }));
  };

  const updateBusiness = (business: Business) => {
    if (!hasPermission('manage_businesses')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      businesses: prev.businesses.map((b) => (b.id === business.id ? business : b)),
    }));
  };

  const deleteBusiness = (businessId: string) => {
    if (!hasPermission('manage_businesses')) return;
    const current = stateRef.current;
    if (current.businesses.length <= 1) return;
    markLocalMutationNow();

    const deletions: QueuedEntityDeletion[] = [{ collection: 'businesses', id: businessId }];
    const collect = (col: string, items: { id: string; businessId?: string }[] = []) => {
      items.forEach((it) => {
        if (it?.businessId === businessId && it.id) {
          deletions.push({ collection: col, id: it.id });
        }
      });
    };
    collect('locations', current.locations);
    collect('roles', current.roles);
    collect('contacts', current.contacts);
    collect('products', current.products);
    collect('categories', current.categories);
    collect('sub_categories', current.subCategories);
    collect('brands', current.brands);
    collect('units', current.units);
    collect('variation_templates', current.variationTemplates);
    collect('purchases', current.purchases);
    collect('sales', current.sales);
    collect('expenses', current.expenses);
    collect('expense_categories', current.expenseCategories);
    collect('stock_adjustments', current.stockAdjustments);
    collect('stock_transfers', current.stockTransfers);
    collect('stock_inventories', current.stockInventories);
    collect('register_logs', current.registerLogs);
    collect('barcode_settings', current.barcodeSettings);
    queueCloudEntityDeletions(deletions);

    setState((prev) => {
      if (prev.businesses.length <= 1) return prev;
      const remainingBusinesses = prev.businesses.filter((b) => b.id !== businessId);
      const remainingLocations = prev.locations.filter((l) => l.businessId !== businessId);
      const nextBizId =
        prev.currentBusinessId === businessId
          ? remainingBusinesses[0]?.id || prev.currentBusinessId
          : prev.currentBusinessId;
      const nextLocId =
        prev.currentBusinessId === businessId
          ? remainingLocations.find((l) => l.businessId === nextBizId)?.id || 'all'
          : prev.currentLocationId;
      return {
        ...prev,
        businesses: remainingBusinesses,
        locations: remainingLocations,
        roles: prev.roles.filter((r) => r.businessId !== businessId),
        users: prev.users.filter((u) => u.businessId !== businessId || u.id === prev.currentUserId || u.firebaseUid === FIREBASE_ADMIN_UID),
        contacts: prev.contacts.filter((c) => c.businessId !== businessId),
        products: prev.products.filter((p) => p.businessId !== businessId),
        categories: prev.categories.filter((c) => c.businessId !== businessId),
        subCategories: (prev.subCategories || []).filter((sc) => sc.businessId !== businessId),
        brands: prev.brands.filter((b) => b.businessId !== businessId),
        units: prev.units.filter((u) => u.businessId !== businessId),
        variationTemplates: (prev.variationTemplates || []).filter((vt) => vt.businessId !== businessId),
        purchases: prev.purchases.filter((p) => p.businessId !== businessId),
        sales: prev.sales.filter((s) => s.businessId !== businessId),
        expenses: prev.expenses.filter((e) => e.businessId !== businessId),
        expenseCategories: prev.expenseCategories.filter((ec) => ec.businessId !== businessId),
        stockAdjustments: prev.stockAdjustments.filter((sa) => sa.businessId !== businessId),
        stockTransfers: (prev.stockTransfers || []).filter((st) => st.businessId !== businessId),
        stockInventories: (prev.stockInventories || []).filter((si) => si.businessId !== businessId),
        registerLogs: (prev.registerLogs || []).filter((rl) => rl.businessId !== businessId),
        barcodeSettings: (prev.barcodeSettings || []).filter((bs) => bs.businessId !== businessId),
        currentBusinessId: nextBizId,
        currentLocationId: nextLocId,
      };
    });
  };

  const addLocation = (location: Omit<BusinessLocation, 'id'>) => {
    if (!hasPermission('manage_locations')) return;
    markLocalMutationNow();
    const newLoc: BusinessLocation = { ...location, id: `loc-${Date.now()}` };
    setState((prev) => ({ ...prev, locations: [...prev.locations, newLoc] }));
  };

  const updateLocation = (location: BusinessLocation) => {
    if (!hasPermission('manage_locations')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      locations: prev.locations.map((l) => (l.id === location.id ? location : l)),
    }));
  };

  const deleteLocation = (locationId: string) => {
    if (!hasPermission('manage_locations')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'locations', id: locationId }]);
    setState((prev) => {
      const remainingLocations = prev.locations.filter((l) => l.id !== locationId);
      const newLocId = prev.currentLocationId === locationId
        ? (remainingLocations[0]?.id || 'all')
        : prev.currentLocationId;
      return {
        ...prev,
        locations: remainingLocations,
        currentLocationId: newLocId,
      };
    });
  };

  const addUser = (usr: Omit<User, 'id'> & { id?: string }): User => {
    if (!hasPermission('manage_users')) {
      throw new Error('Permission refusée : manage_users requis.');
    }
    if (!isFirebaseAdmin && usr.roleId === 'role-admin' && !hasPermission('manage_roles')) {
      throw new Error('Permission refusée : attribution du rôle administrateur non autorisée.');
    }
    markLocalMutationNow();
    const { passwordHash: _stripHash, ...safeUser } = usr;
    const targetBizId = isFirebaseAdmin
      ? safeUser.businessId || currentBusiness.id
      : currentUser.businessId || currentBusiness.id;
    const newUser: User = {
      ...safeUser,
      businessId: targetBizId,
      id: usr.id || `usr-${Date.now()}`,
    };
    setState((prev) => {
      const next = { ...prev, users: [...prev.users, newUser] };
      if (auth.currentUser && newUser.firebaseUid) {
        void syncUserAccessDirectory(extractSharedERPData(next), targetBizId).catch(() => {});
      }
      syncServerDirectorySnapshot(next);
      return next;
    });
    return newUser;
  };

  const updateUser = (usr: User) => {
    if (!hasPermission('manage_users')) return;
    const { passwordHash: _stripHash, ...safeUser } = usr;
    if (
      !isFirebaseAdmin &&
      (safeUser.id === 'usr-firebase-admin' || safeUser.firebaseUid === FIREBASE_ADMIN_UID)
    ) {
      return;
    }
    if (!isFirebaseAdmin && safeUser.roleId === 'role-admin' && !hasPermission('manage_roles')) {
      return;
    }
    markLocalMutationNow();
    setState((prev) => {
      const existing = prev.users.find((u) => u.id === safeUser.id);
      if (
        !isFirebaseAdmin &&
        existing &&
        (existing.firebaseUid === FIREBASE_ADMIN_UID || existing.id === 'usr-firebase-admin')
      ) {
        return prev;
      }
      const nextUser: User = !isFirebaseAdmin
        ? {
            ...safeUser,
            businessId: existing?.businessId || currentUser.businessId || safeUser.businessId,
          }
        : safeUser;
      const next = {
        ...prev,
        users: prev.users.map((u) => (u.id === nextUser.id ? nextUser : u)),
      };
      if (auth.currentUser && nextUser.firebaseUid) {
        void syncUserAccessDirectory(extractSharedERPData(next), nextUser.businessId).catch(() => {});
      }
      syncServerDirectorySnapshot(next);
      return next;
    });
  };

  const deleteUser = (userId: string) => {
    if (!hasPermission('manage_users')) return;
    if (userId === 'usr-firebase-admin' || userId === currentUser.id) return;
    const target = stateRef.current.users.find((u) => u.id === userId);
    if (!isFirebaseAdmin && target?.firebaseUid === FIREBASE_ADMIN_UID) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'users', id: userId }]);
    setState((prev) => {
      const targetUser = prev.users.find((u) => u.id === userId);
      if (!isFirebaseAdmin && targetUser?.firebaseUid === FIREBASE_ADMIN_UID) {
        return prev;
      }
      const next = {
        ...prev,
        users: prev.users.filter((u) => u.id !== userId),
      };
      syncServerDirectorySnapshot(next, true);
      return next;
    });
  };

  const addRole = (role: Omit<Role, 'id' | 'isPredefined'>) => {
    if (!hasPermission('manage_roles')) return;
    markLocalMutationNow();
    const sanitizedPerms = isFirebaseAdmin
      ? role.permissions
      : role.permissions.filter((p) => currentRole.permissions.includes(p));
    const newRole: Role = {
      ...role,
      permissions: sanitizedPerms,
      id: `role-${Date.now()}`,
      isPredefined: false,
    };
    setState((prev) => {
      const next = { ...prev, roles: [...prev.roles, newRole] };
      syncServerDirectorySnapshot(next);
      return next;
    });
  };

  const updateRole = (role: Role) => {
    if (!hasPermission('manage_roles')) return;
    if (!isFirebaseAdmin && role.id === 'role-admin') return;
    markLocalMutationNow();
    const sanitizedPerms = isFirebaseAdmin
      ? role.permissions
      : role.permissions.filter((p) => currentRole.permissions.includes(p));
    const sanitizedRole: Role = { ...role, permissions: sanitizedPerms };
    setState((prev) => {
      const next = {
        ...prev,
        roles: prev.roles.map((r) => (r.id === sanitizedRole.id ? sanitizedRole : r)),
      };
      if (auth.currentUser) {
        void syncUserAccessDirectory(extractSharedERPData(next), currentBusiness.id).catch(() => {});
      }
      syncServerDirectorySnapshot(next);
      return next;
    });
  };

  const deleteRole = (roleId: string) => {
    if (!hasPermission('manage_roles')) return;
    if (roleId === 'role-admin') return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'roles', id: roleId }]);
    setState((prev) => {
      const next = {
        ...prev,
        roles: prev.roles.filter((r) => r.id !== roleId),
      };
      syncServerDirectorySnapshot(next);
      return next;
    });
  };

  const addContact = (contact: Omit<Contact, 'id' | 'currentBalance'>) => {
    if (!hasPermission('manage_contacts')) return;
    markLocalMutationNow();
    const newContact: Contact = {
      ...contact,
      id: `cnt-${Date.now()}`,
      currentBalance: 0,
    };
    setState((prev) => ({ ...prev, contacts: [...prev.contacts, newContact] }));
  };

  const updateContact = (contact: Contact) => {
    if (!hasPermission('manage_contacts')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      contacts: prev.contacts.map((c) => (c.id === contact.id ? contact : c)),
    }));
  };

  const deleteContact = (contactId: string) => {
    if (!hasPermission('manage_contacts')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'contacts', id: contactId }]);
    setState((prev) => ({
      ...prev,
      contacts: prev.contacts.filter((c) => c.id !== contactId),
    }));
  };

  const addProduct = (product: Omit<Product, 'id'>) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    const newProduct: Product = { ...product, id: `prd-${Date.now()}` };
    setState((prev) => ({ ...prev, products: [...prev.products, newProduct] }));
  };

  const bulkImportProducts: ERPContextType['bulkImportProducts'] = (items, options) => {
    if (!hasPermission('manage_products')) {
      return {
        inserted: 0,
        updated: 0,
        skipped: items.length,
        categoriesCreated: 0,
        brandsCreated: 0,
        unitsCreated: 0,
        totalUnitsImported: 0,
      };
    }
    const prev = stateRef.current;
    const bizId =
      (prev.businesses && prev.businesses.find((b) => b && b.id === prev.currentBusinessId))?.id ||
      prev.businesses?.[0]?.id ||
      prev.currentBusinessId ||
      'biz-1';
    const bizLocations = prev.locations.filter((l) => l.businessId === bizId);
    const hasExplicitTarget =
      options.targetLocationId &&
      options.targetLocationId !== 'all' &&
      bizLocations.some((l) => l.id === options.targetLocationId);
    const targetLocId = hasExplicitTarget
      ? options.targetLocationId
      : bizLocations.find((l) => l.isDefault)?.id ||
        bizLocations[0]?.id ||
        prev.locations[0]?.id ||
        'loc-1';

    const stockUpdateMode = options.stockUpdateMode || 'replace';

    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let categoriesCreated = 0;
    let brandsCreated = 0;
    let unitsCreated = 0;
    let totalUnitsImported = 0;

    const currentCategories = [...prev.categories];
    const currentBrands = [...prev.brands];
    const currentUnits = [...prev.units];
    const currentProducts = [...prev.products];
    const baseTs = Date.now();

    const getOrCreateCategoryId = (catName?: string, seed = 0): string => {
      if (!catName || !catName.trim()) {
        const defaultCat = currentCategories.find((c) => c.businessId === bizId) || currentCategories[0];
        return defaultCat?.id || 'cat-gen';
      }
      const trimmed = catName.trim();
      const existing = currentCategories.find(
        (c) => c.businessId === bizId && String(c.name || '').trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (existing) return existing.id;

      const newCat: Category = {
        id: `cat-${baseTs}-${seed}-${Math.floor(Math.random() * 10000)}`,
        businessId: bizId,
        name: trimmed,
        code: `CAT-${trimmed.slice(0, 3).toUpperCase()}`,
      };
      currentCategories.push(newCat);
      categoriesCreated++;
      return newCat.id;
    };

    const getOrCreateBrandId = (brandName?: string, seed = 0): string | undefined => {
      if (!brandName || !brandName.trim() || brandName.trim() === '-') return undefined;
      const trimmed = brandName.trim();
      const existing = currentBrands.find(
        (b) => b.businessId === bizId && String(b.name || '').trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (existing) return existing.id;

      const newBrand: Brand = {
        id: `brd-${baseTs}-${seed}-${Math.floor(Math.random() * 10000)}`,
        businessId: bizId,
        name: trimmed,
        description: `Marque importée (${trimmed})`,
      };
      currentBrands.push(newBrand);
      brandsCreated++;
      return newBrand.id;
    };

    const getOrCreateUnitId = (unitName?: string, seed = 0): string => {
      if (!unitName || !unitName.trim()) {
        const defaultUnit = currentUnits.find((u) => u.businessId === bizId) || currentUnits[0];
        return defaultUnit?.id || 'unit-pcs';
      }
      const trimmed = unitName.trim();
      const existing = currentUnits.find(
        (u) =>
          u.businessId === bizId &&
          (String(u.shortName || '').trim().toLowerCase() === trimmed.toLowerCase() ||
            String(u.name || '').trim().toLowerCase() === trimmed.toLowerCase())
      );
      if (existing) return existing.id;

      const newUnit: Unit = {
        id: `unit-${baseTs}-${seed}-${Math.floor(Math.random() * 10000)}`,
        businessId: bizId,
        name: trimmed,
        shortName: trimmed.length > 5 ? trimmed.slice(0, 4) : trimmed,
        allowDecimal: true,
      };
      currentUnits.push(newUnit);
      unitsCreated++;
      return newUnit.id;
    };

    items.forEach((item, index) => {
      let sku = String(item.sku || '').trim();
      const barcode = String(item.barcode || '').trim();
      const lowerSku = sku.toLowerCase();

      // Match existing product by direct SKU, variation SKU, or barcode
      let existingProdIndex = -1;
      let matchedVariationIndex = -1;

      if (lowerSku) {
        existingProdIndex = currentProducts.findIndex(
          (p) => p.businessId === bizId && String(p.sku || '').trim().toLowerCase() === lowerSku
        );
        if (existingProdIndex === -1) {
          for (let i = 0; i < currentProducts.length; i++) {
            const p = currentProducts[i];
            if (p.businessId !== bizId || p.type !== 'variable' || !Array.isArray(p.variations)) {
              continue;
            }
            const vIdx = p.variations.findIndex(
              (v) => `${String(p.sku || '').trim()}${v?.skuSuffix || ''}`.toLowerCase() === lowerSku
            );
            if (vIdx >= 0) {
              existingProdIndex = i;
              matchedVariationIndex = vIdx;
              break;
            }
          }
        }
      }

      if (existingProdIndex === -1 && barcode) {
        existingProdIndex = currentProducts.findIndex(
          (p) =>
            p.businessId === bizId &&
            String(p.barcode || '').trim().toLowerCase() === barcode.toLowerCase()
        );
      }

      const resolvedName =
        String(item.name || '').trim() ||
        (existingProdIndex >= 0 ? String(currentProducts[existingProdIndex].name || '') : '');
      if (!resolvedName) {
        skipped++;
        return;
      }

      if (!sku) {
        sku = `PRD-${String(baseTs).slice(-6)}-${index + 1}`;
      }

      const categoryId = getOrCreateCategoryId(item.categoryName, index);
      const brandId = getOrCreateBrandId(item.brandName, index);
      const unitId = getOrCreateUnitId(item.unitShortName, index);
      const shouldApplyStock = item.hasStockValue !== false;
      const incomingQty = Math.max(0, Number(item.stockQuantity) || 0);

      if (existingProdIndex >= 0) {
        if (options.duplicateStrategy === 'skip') {
          skipped++;
          return;
        }

        if (options.duplicateStrategy === 'update') {
          const existing = currentProducts[existingProdIndex];
          const updatedStockMap = { ...(existing.locationStock || {}) };
          let nextVariations = existing.variations ? [...existing.variations] : undefined;

          if (existing.type === 'variable' && nextVariations && nextVariations.length > 0) {
            const vIdxToUpdate = matchedVariationIndex >= 0 ? matchedVariationIndex : 0;
            const targetVar = nextVariations[vIdxToUpdate];
            const varStockMap = { ...(targetVar.locationStock || {}) };
            if (shouldApplyStock) {
              const prevQty = Number(varStockMap[targetLocId] || 0);
              varStockMap[targetLocId] =
                stockUpdateMode === 'add' ? prevQty + incomingQty : incomingQty;
              totalUnitsImported += incomingQty;
            }
            nextVariations[vIdxToUpdate] = {
              ...targetVar,
              purchasePrice:
                item.purchasePrice > 0 ? item.purchasePrice : targetVar.purchasePrice,
              profitMargin:
                item.profitMargin > 0 ? item.profitMargin : targetVar.profitMargin,
              sellingPrice:
                item.sellingPrice > 0 ? item.sellingPrice : targetVar.sellingPrice,
              locationStock: varStockMap,
            };

            // Recompute parent locationStock total for target location
            updatedStockMap[targetLocId] = nextVariations.reduce(
              (sum, v) => sum + Number(v.locationStock?.[targetLocId] || 0),
              0
            );
          } else if (shouldApplyStock) {
            const prevQty = Number(updatedStockMap[targetLocId] || 0);
            updatedStockMap[targetLocId] =
              stockUpdateMode === 'add' ? prevQty + incomingQty : incomingQty;
            totalUnitsImported += incomingQty;
          }

          const cleanedDesc = String(item.description || '').trim();
          currentProducts[existingProdIndex] = {
            ...existing,
            name: resolvedName,
            barcode: barcode || existing.barcode,
            categoryId: item.categoryName && item.categoryName !== 'Général' ? categoryId : existing.categoryId,
            ...(brandId || existing.brandId ? { brandId: brandId || existing.brandId } : {}),
            unitId: item.unitShortName && item.unitShortName !== 'pcs' ? unitId : existing.unitId,
            purchasePrice: item.purchasePrice > 0 ? item.purchasePrice : existing.purchasePrice,
            profitMargin: item.profitMargin > 0 ? item.profitMargin : existing.profitMargin,
            sellingPrice: item.sellingPrice > 0 ? item.sellingPrice : existing.sellingPrice,
            taxRate: item.taxRate !== undefined ? item.taxRate : existing.taxRate,
            alertQuantity: item.alertQuantity > 0 ? item.alertQuantity : existing.alertQuantity,
            locationStock: updatedStockMap,
            ...(cleanedDesc || existing.description ? { description: cleanedDesc || existing.description } : {}),
            ...(nextVariations ? { variations: nextVariations } : {}),
          };
          updated++;
          return;
        }

        if (options.duplicateStrategy === 'create_unique') {
          let uniqueSku = `${sku}-${Math.floor(100 + Math.random() * 900)}`;
          while (
            currentProducts.some(
              (p) =>
                p.businessId === bizId &&
                String(p.sku || '').trim().toLowerCase() === uniqueSku.toLowerCase()
            )
          ) {
            uniqueSku = `${sku}-${Math.floor(100 + Math.random() * 900)}`;
          }
          sku = uniqueSku;
        }
      }

      const initialQty = shouldApplyStock ? incomingQty : 0;
      totalUnitsImported += initialQty;
      const cleanedDesc = String(item.description || '').trim();

      const newProduct: Product = {
        id: `prd-${baseTs}-${index}-${Math.floor(Math.random() * 1000)}`,
        businessId: bizId,
        name: resolvedName,
        type: 'single',
        sku,
        barcode,
        ...(brandId ? { brandId } : {}),
        categoryId,
        unitId,
        image: 'https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?w=400&auto=format&fit=crop&q=80',
        alertQuantity: item.alertQuantity || 5,
        taxRate: item.taxRate !== undefined ? item.taxRate : 18,
        purchasePrice: item.purchasePrice || 0,
        profitMargin: item.profitMargin || 25,
        sellingPrice: item.sellingPrice || 0,
        locationStock: {
          [targetLocId]: initialQty,
        },
        ...(cleanedDesc ? { description: cleanedDesc } : {}),
      };

      currentProducts.push(newProduct);
      inserted++;
    });

    const nextState: ERPState = {
      ...prev,
      categories: currentCategories,
      brands: currentBrands,
      units: currentUnits,
      products: currentProducts,
    };

    stateRef.current = nextState;
    saveERPState(nextState);
    markLocalMutationNow();
    setState(nextState);

    return {
      inserted,
      updated,
      skipped,
      categoriesCreated,
      brandsCreated,
      unitsCreated,
      totalUnitsImported,
    };
  };

  const bulkAddGeneratedProducts: ERPContextType['bulkAddGeneratedProducts'] = ({
    products: generatedProducts,
    newCategories = [],
    newSubCategories = [],
    newBrands = [],
    newUnits = [],
    replaceExistingGenerated = false,
  }) => {
    const prev = stateRef.current;
    if (!hasPermission('manage_products')) {
      return {
        addedCount: 0,
        removedCount: 0,
        totalBusinessProducts: prev.products.filter((p) => p.businessId === prev.currentBusinessId).length,
      };
    }
    const bizId =
      (prev.businesses && prev.businesses.find((b) => b && b.id === prev.currentBusinessId))?.id ||
      prev.businesses?.[0]?.id ||
      prev.currentBusinessId ||
      'biz-1';

    let removedCount = 0;
    const removedIds: string[] = [];
    const baseProducts = replaceExistingGenerated
      ? prev.products.filter((p) => {
          const isGeneratedForBiz =
            p.businessId === bizId && String(p.sku || '').startsWith('GEN-');
          if (isGeneratedForBiz) {
            removedCount++;
            removedIds.push(p.id);
          }
          return !isGeneratedForBiz;
        })
      : prev.products;
    if (removedIds.length > 0) {
      queueCloudEntityDeletions(removedIds.map((id) => ({ collection: 'products', id })));
    }

    const existingSkuSet = new Set(
      baseProducts
        .filter((p) => p.businessId === bizId)
        .map((p) => String(p.sku || '').trim().toLowerCase())
    );

    const uniqueNewProducts: Product[] = [];
    for (const prod of generatedProducts) {
      let candidateSku = String(prod.sku || '').trim();
      let suffix = 1;
      while (!candidateSku || existingSkuSet.has(candidateSku.toLowerCase())) {
        candidateSku = `${prod.sku || 'GEN'}-${suffix++}`;
      }
      existingSkuSet.add(candidateSku.toLowerCase());
      uniqueNewProducts.push({
        ...prod,
        businessId: bizId,
        sku: candidateSku,
      });
    }

    const nextCategories =
      newCategories.length > 0 ? [...prev.categories, ...newCategories] : prev.categories;
    const nextSubCategories =
      newSubCategories.length > 0
        ? [...(prev.subCategories || []), ...newSubCategories]
        : prev.subCategories || [];
    const nextBrands = newBrands.length > 0 ? [...prev.brands, ...newBrands] : prev.brands;
    const nextUnits = newUnits.length > 0 ? [...prev.units, ...newUnits] : prev.units;
    const nextProducts = [...uniqueNewProducts, ...baseProducts];

    const nextState: ERPState = {
      ...prev,
      categories: nextCategories,
      subCategories: nextSubCategories,
      brands: nextBrands,
      units: nextUnits,
      products: nextProducts,
    };

    stateRef.current = nextState;
    saveERPState(nextState);
    markLocalMutationNow();
    setState(nextState);

    const totalBusinessProducts = nextProducts.filter((p) => p.businessId === bizId).length;
    return {
      addedCount: uniqueNewProducts.length,
      removedCount,
      totalBusinessProducts,
    };
  };

  const clearGeneratedTestProducts = (): number => {
    if (!hasPermission('manage_products')) return 0;
    const prev = stateRef.current;
    const bizId =
      (prev.businesses && prev.businesses.find((b) => b && b.id === prev.currentBusinessId))?.id ||
      prev.businesses?.[0]?.id ||
      prev.currentBusinessId ||
      'biz-1';

    let removedCount = 0;
    const removedIds: string[] = [];
    const nextProducts = prev.products.filter((p) => {
      const isGeneratedForBiz =
        p.businessId === bizId && String(p.sku || '').startsWith('GEN-');
      if (isGeneratedForBiz) {
        removedCount++;
        removedIds.push(p.id);
      }
      return !isGeneratedForBiz;
    });

    if (removedCount === 0) return 0;

    queueCloudEntityDeletions(removedIds.map((id) => ({ collection: 'products', id })));
    const nextState: ERPState = {
      ...prev,
      products: nextProducts,
    };
    stateRef.current = nextState;
    saveERPState(nextState);
    markLocalMutationNow();
    setState(nextState);
    return removedCount;
  };

  const updateProduct = (product: Product) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.id === product.id ? product : p)),
    }));
  };

  const deleteProduct = (id: string) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'products', id }]);
    setState((prev) => ({
      ...prev,
      products: prev.products.filter((p) => p.id !== id),
    }));
  };

  const deleteProducts = (ids: string[]) => {
    if (!hasPermission('manage_products')) return;
    if (!ids || ids.length === 0) return;
    markLocalMutationNow();
    queueCloudEntityDeletions(ids.map((id) => ({ collection: 'products', id })));
    const idSet = new Set(ids);
    setState((prev) => ({
      ...prev,
      products: prev.products.filter((p) => !idSet.has(p.id)),
    }));
  };

  const addCategory = (cat: Omit<Category, 'id'>) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    const newCat: Category = { ...cat, id: `cat-${Date.now()}` };
    setState((prev) => ({ ...prev, categories: [...prev.categories, newCat] }));
  };

  const updateCategory = (category: Category) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      categories: prev.categories.map((c) => (c.id === category.id ? category : c)),
    }));
  };

  const deleteCategory = (id: string) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    const removedSubIds = (stateRef.current.subCategories || [])
      .filter((s) => s.categoryId === id)
      .map((s) => ({ collection: 'sub_categories', id: s.id }));
    queueCloudEntityDeletions([{ collection: 'categories', id }, ...removedSubIds]);
    setState((prev) => ({
      ...prev,
      categories: prev.categories.filter((c) => c.id !== id),
      subCategories: (prev.subCategories || []).filter((s) => s.categoryId !== id),
    }));
  };

  const addSubCategory = (subCat: Omit<SubCategory, 'id'>) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    const newSubCat: SubCategory = { ...subCat, id: `subcat-${Date.now()}` };
    setState((prev) => ({
      ...prev,
      subCategories: [...(prev.subCategories || []), newSubCat],
    }));
  };

  const updateSubCategory = (subCat: SubCategory) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      subCategories: (prev.subCategories || []).map((s) => (s.id === subCat.id ? subCat : s)),
    }));
  };

  const deleteSubCategory = (id: string) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'sub_categories', id }]);
    setState((prev) => ({
      ...prev,
      subCategories: (prev.subCategories || []).filter((s) => s.id !== id),
    }));
  };

  const addBrand = (brd: Omit<Brand, 'id'>) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    const newBrd: Brand = { ...brd, id: `brd-${Date.now()}` };
    setState((prev) => ({ ...prev, brands: [...prev.brands, newBrd] }));
  };

  const updateBrand = (brand: Brand) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      brands: prev.brands.map((b) => (b.id === brand.id ? brand : b)),
    }));
  };

  const deleteBrand = (id: string) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'brands', id }]);
    setState((prev) => ({
      ...prev,
      brands: prev.brands.filter((b) => b.id !== id),
    }));
  };

  const addUnit = (unit: Omit<Unit, 'id'>) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    const newUnit: Unit = { ...unit, id: `unit-${Date.now()}` };
    setState((prev) => ({ ...prev, units: [...prev.units, newUnit] }));
  };

  const updateUnit = (unit: Unit) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      units: prev.units.map((u) => (u.id === unit.id ? unit : u)),
    }));
  };

  const deleteUnit = (id: string) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'units', id }]);
    setState((prev) => ({
      ...prev,
      units: prev.units.filter((u) => u.id !== id),
    }));
  };

  const addVariationTemplate = (tpl: Omit<VariationTemplate, 'id'>) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    const newTpl: VariationTemplate = { ...tpl, id: `var-tpl-${Date.now()}` };
    setState((prev) => ({
      ...prev,
      variationTemplates: [...prev.variationTemplates, newTpl],
    }));
  };

  const updateVariationTemplate = (tpl: VariationTemplate) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      variationTemplates: prev.variationTemplates.map((v) => (v.id === tpl.id ? tpl : v)),
    }));
  };

  const deleteVariationTemplate = (id: string) => {
    if (!hasPermission('manage_products')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'variation_templates', id }]);
    setState((prev) => ({
      ...prev,
      variationTemplates: prev.variationTemplates.filter((v) => v.id !== id),
    }));
  };

  const recordPurchase = (purchase: Omit<Purchase, 'id'>) => {
    if (!hasPermission('manage_purchases')) return;
    const newPurchase: Purchase = {
      ...purchase,
      id: `pur-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };

    hasUserMutatedRef.current = true;
    localMutationSeqRef.current += 1;
    markLocalDataModified();

    deletedPurchaseIdsRef.current.delete(newPurchase.id);
    cloudPurchasesByIdRef.current.set(newPurchase.id, newPurchase);

    // Update supplier balance if due
    setState((prev) => {
      const updatedContacts = prev.contacts.map((c) => {
        if (c.id === newPurchase.supplierId) {
          return {
            ...c,
            currentBalance: c.currentBalance - newPurchase.dueAmount, // we owe supplier
          };
        }
        return c;
      });

      // Increase stock in location for received purchases
      const updatedProducts = prev.products.map((p) => {
        const item = newPurchase.items.find((i) => i.productId === p.id);
        if (item && newPurchase.status === 'received') {
          const currentQty = p.locationStock[newPurchase.locationId] ?? 0;
          return {
            ...p,
            locationStock: {
              ...p.locationStock,
              [newPurchase.locationId]: currentQty + item.quantity,
            },
          };
        }
        return p;
      });

      return {
        ...prev,
        purchases: [newPurchase, ...prev.purchases],
        contacts: updatedContacts,
        products: updatedProducts,
      };
    });

    if (auth.currentUser && navigator.onLine) {
      void savePurchaseDocToFirestore(
        newPurchase,
        newPurchase.businessId,
        newPurchase.locationId
      ).then((res) => {
        if (!res.ok && res.error) {
          setCloudSyncStatus('error');
          setCloudSyncError(res.error);
        }
      });
    } else if (!auth.currentUser) {
      setCloudSyncStatus('error');
      setCloudSyncError(
        "Achat enregistré localement uniquement : session Firebase Cloud absente pour cet utilisateur."
      );
    }
  };

  const updatePurchase = (updatedPurchase: Purchase) => {
    if (!hasPermission('manage_purchases')) return;
    markLocalMutationNow();
    cloudPurchasesByIdRef.current.set(updatedPurchase.id, updatedPurchase);
    setState((prev) => {
      const oldPurchase = prev.purchases.find((p) => p.id === updatedPurchase.id);
      if (!oldPurchase) return prev;

      // Adjust supplier balance: revert old dueAmount, apply new dueAmount
      const updatedContacts = prev.contacts.map((c) => {
        if (c.id === updatedPurchase.supplierId) {
          const balanceWithoutOld = oldPurchase.supplierId === updatedPurchase.supplierId
            ? c.currentBalance + oldPurchase.dueAmount
            : c.currentBalance;
          return {
            ...c,
            currentBalance: balanceWithoutOld - updatedPurchase.dueAmount,
          };
        } else if (c.id === oldPurchase.supplierId && oldPurchase.supplierId !== updatedPurchase.supplierId) {
          return {
            ...c,
            currentBalance: c.currentBalance + oldPurchase.dueAmount,
          };
        }
        return c;
      });

      // Revert old stock if old was 'received', apply new stock if new is 'received'
      let updatedProducts = [...prev.products];
      if (oldPurchase.status === 'received') {
        updatedProducts = updatedProducts.map((p) => {
          const item = oldPurchase.items.find((i) => i.productId === p.id);
          if (item) {
            const currentQty = p.locationStock[oldPurchase.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [oldPurchase.locationId]: Math.max(0, currentQty - item.quantity),
              },
            };
          }
          return p;
        });
      }

      if (updatedPurchase.status === 'received') {
        updatedProducts = updatedProducts.map((p) => {
          const item = updatedPurchase.items.find((i) => i.productId === p.id);
          if (item) {
            const currentQty = p.locationStock[updatedPurchase.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [updatedPurchase.locationId]: currentQty + item.quantity,
              },
            };
          }
          return p;
        });
      }

      return {
        ...prev,
        purchases: prev.purchases.map((p) => (p.id === updatedPurchase.id ? updatedPurchase : p)),
        contacts: updatedContacts,
        products: updatedProducts,
      };
    });
    if (auth.currentUser && navigator.onLine) {
      void savePurchaseDocToFirestore(
        updatedPurchase,
        updatedPurchase.businessId,
        updatedPurchase.locationId
      ).then((res) => {
        if (!res.ok && res.error) {
          setCloudSyncStatus('error');
          setCloudSyncError(res.error);
        }
      });
    }
  };

  const deletePurchase = (purchaseId: string) => {
    if (!hasPermission('manage_purchases')) return;
    markLocalMutationNow();
    deletedPurchaseIdsRef.current.add(purchaseId);
    cloudPurchasesByIdRef.current.delete(purchaseId);
    queueCloudEntityDeletions([{ collection: 'purchases', id: purchaseId }]);
    setState((prev) => {
      const purchase = prev.purchases.find((p) => p.id === purchaseId);
      if (!purchase) return prev;

      // Revert supplier balance
      const updatedContacts = prev.contacts.map((c) => {
        if (c.id === purchase.supplierId) {
          return {
            ...c,
            currentBalance: c.currentBalance + purchase.dueAmount,
          };
        }
        return c;
      });

      // Revert stock if received
      let updatedProducts = prev.products;
      if (purchase.status === 'received') {
        updatedProducts = prev.products.map((p) => {
          const item = purchase.items.find((i) => i.productId === p.id);
          if (item) {
            const currentQty = p.locationStock[purchase.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [purchase.locationId]: Math.max(0, currentQty - item.quantity),
              },
            };
          }
          return p;
        });
      }

      return {
        ...prev,
        purchases: prev.purchases.filter((p) => p.id !== purchaseId),
        contacts: updatedContacts,
        products: updatedProducts,
      };
    });
  };

  const bulkImportPurchases: ERPContextType['bulkImportPurchases'] = (orders, options) => {
    if (!hasPermission('manage_purchases')) {
      return {
        created: 0,
        updated: 0,
        skipped: orders.length,
        itemsImported: 0,
        productsCreated: 0,
        suppliersCreated: 0,
        totalAmount: 0,
      };
    }
    const snap = stateRef.current;
    const bizId = snap.currentBusinessId || currentBusiness.id;
    const allowedLocIds =
      !isFirebaseAdmin &&
      Array.isArray(currentUser?.locationIds) &&
      currentUser.locationIds.length > 0 &&
      !currentUser.locationIds.includes('all')
        ? new Set(currentUser.locationIds)
        : null;
    const defaultProfitMargin = currentBusiness.defaultProfitMargin || 25;
    const defaultUnitId =
      snap.units.find((u) => u.businessId === bizId)?.id || snap.units[0]?.id || 'unit-pcs';
    const fallbackLocationId =
      (allowedLocIds
        ? snap.locations.find((l) => l.businessId === bizId && allowedLocIds.has(l.id))?.id
        : undefined) ||
      snap.locations.find((l) => l.businessId === bizId)?.id ||
      'loc-1';

    const nextContacts = snap.contacts.map((c) => ({ ...c }));
    const nextProducts = snap.products.map((p) => ({
      ...p,
      locationStock: { ...(p.locationStock || {}) },
    }));
    const nextPurchases = [...snap.purchases];
    const syncedPurchases: Purchase[] = [];

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let itemsImported = 0;
    let productsCreated = 0;
    let suppliersCreated = 0;
    let totalAmount = 0;
    const baseTs = Date.now();

    const findOrCreateSupplier = (rawName: string): Contact => {
      const name = rawName.trim() || 'Fournisseur Divers';
      const lower = name.toLowerCase();
      const existing = nextContacts.find(
        (c) =>
          c.businessId === bizId &&
          (c.type === 'supplier' || c.type === 'both') &&
          (c.name.trim().toLowerCase() === lower ||
            (c.companyName && c.companyName.trim().toLowerCase() === lower))
      );
      if (existing) return existing;

      const newSupplier: Contact = {
        id: `cnt-sup-${baseTs}-${suppliersCreated}-${Math.floor(Math.random() * 1000)}`,
        businessId: bizId,
        type: 'supplier',
        name,
        companyName: name,
        phone: '',
        paymentTermsDays: 30,
        currentBalance: 0,
      };
      nextContacts.push(newSupplier);
      suppliersCreated++;
      return newSupplier;
    };

    const findOrCreateProduct = (
      skuInput: string,
      nameInput: string,
      unitPrice: number,
      orderIdx: number,
      itemIdx: number
    ): Product | null => {
      const cleanSku = skuInput.trim();
      const cleanName = nameInput.trim();

      const existing = nextProducts.find(
        (p) =>
          p.businessId === bizId &&
          ((cleanSku && p.sku.trim().toLowerCase() === cleanSku.toLowerCase()) ||
            (cleanName && p.name.trim().toLowerCase() === cleanName.toLowerCase()))
      );

      if (existing) {
        if (options.updateProductPurchasePrice && unitPrice > 0) {
          existing.purchasePrice = unitPrice;
        }
        return existing;
      }

      if (!options.autoCreateMissingProducts) {
        return null;
      }

      const generatedSku =
        cleanSku || `PRD-${String(baseTs).slice(-5)}-${orderIdx + 1}-${itemIdx + 1}`;
      const sellingPrice =
        unitPrice > 0 ? Math.round(unitPrice * (1 + defaultProfitMargin / 100)) : 0;

      const createdProduct: Product = {
        id: `prd-${baseTs}-${orderIdx}-${itemIdx}-${Math.floor(Math.random() * 1000)}`,
        businessId: bizId,
        name: cleanName || generatedSku,
        type: 'single',
        sku: generatedSku,
        unitId: defaultUnitId,
        alertQuantity: 5,
        taxRate: 18,
        purchasePrice: Math.max(0, unitPrice),
        profitMargin: defaultProfitMargin,
        sellingPrice,
        locationStock: {},
      };
      nextProducts.push(createdProduct);
      productsCreated++;
      return createdProduct;
    };

    orders.forEach((order, orderIdx) => {
      const validLocationId =
        snap.locations.some(
          (l) =>
            l.businessId === bizId &&
            l.id === order.locationId &&
            (!allowedLocIds || allowedLocIds.has(l.id))
        )
          ? order.locationId
          : fallbackLocationId;

      let refNo = (order.referenceNo || '').trim() || `ACH-CSV-${baseTs}-${orderIdx + 1}`;
      const existingPurchaseIndex = nextPurchases.findIndex(
        (p) =>
          p.businessId === bizId &&
          p.referenceNo.trim().toLowerCase() === refNo.toLowerCase()
      );

      if (existingPurchaseIndex >= 0) {
        if (options.duplicateStrategy === 'skip') {
          skipped++;
          return;
        }
        if (options.duplicateStrategy === 'create_unique') {
          refNo = `${refNo}-IMP-${Math.floor(100 + Math.random() * 900)}`;
        }
      }

      const resolvedItems: Purchase['items'] = [];
      order.items.forEach((rawItem, itemIdx) => {
        if (rawItem.quantity <= 0) return;
        const prod = findOrCreateProduct(
          rawItem.productSku,
          rawItem.productName,
          rawItem.unitPrice,
          orderIdx,
          itemIdx
        );
        if (!prod) return;
        const unitPrice =
          rawItem.unitPrice >= 0 ? rawItem.unitPrice : prod.purchasePrice || 0;
        resolvedItems.push({
          productId: prod.id,
          productName: prod.name,
          unitPrice,
          quantity: rawItem.quantity,
          subtotal: rawItem.quantity * unitPrice,
        });
      });

      if (resolvedItems.length === 0) {
        skipped++;
        return;
      }

      const supplier = findOrCreateSupplier(order.supplierName);
      const itemsSubtotal = resolvedItems.reduce((acc, it) => acc + it.subtotal, 0);
      const discountAmount = Math.max(0, order.discountAmount || 0);
      const taxAmount = Math.max(0, order.taxAmount || 0);
      const grandTotal = Math.max(0, itemsSubtotal + taxAmount - discountAmount);
      const paidAmount =
        order.paidAmount !== undefined
          ? Math.min(grandTotal, Math.max(0, order.paidAmount))
          : 0;
      const dueAmount = Math.max(0, grandTotal - paidAmount);
      const paymentStatus: Purchase['paymentStatus'] =
        dueAmount <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'due';

      // If overwriting existing purchase, revert its previous supplier balance & received stock first
      if (existingPurchaseIndex >= 0 && options.duplicateStrategy === 'overwrite') {
        const oldPurchase = nextPurchases[existingPurchaseIndex];
        const oldSupplier = nextContacts.find((c) => c.id === oldPurchase.supplierId);
        if (oldSupplier) {
          oldSupplier.currentBalance += oldPurchase.dueAmount;
        }
        if (oldPurchase.status === 'received') {
          oldPurchase.items.forEach((oldItem) => {
            const p = nextProducts.find((prd) => prd.id === oldItem.productId);
            if (p) {
              const cur = p.locationStock[oldPurchase.locationId] ?? 0;
              p.locationStock[oldPurchase.locationId] = Math.max(0, cur - oldItem.quantity);
            }
          });
        }

        const overwritten: Purchase = {
          ...oldPurchase,
          locationId: validLocationId,
          supplierId: supplier.id,
          referenceNo: refNo,
          purchaseDate: order.purchaseDate,
          paymentDueDate: order.paymentDueDate,
          status: order.status,
          paymentStatus,
          items: resolvedItems,
          discountAmount,
          taxAmount,
          totalAmount: grandTotal,
          paidAmount,
          dueAmount,
          notes: order.notes || oldPurchase.notes,
        };

        supplier.currentBalance -= dueAmount;
        if (overwritten.status === 'received') {
          resolvedItems.forEach((it) => {
            const p = nextProducts.find((prd) => prd.id === it.productId);
            if (p) {
              const cur = p.locationStock[validLocationId] ?? 0;
              p.locationStock[validLocationId] = cur + it.quantity;
            }
          });
        }

        nextPurchases[existingPurchaseIndex] = overwritten;
        syncedPurchases.push(overwritten);
        updated++;
        itemsImported += resolvedItems.length;
        totalAmount += grandTotal;
        return;
      }

      const newPurchase: Purchase = {
        id: `pur-${baseTs}-${orderIdx}-${Math.floor(Math.random() * 1000)}`,
        businessId: bizId,
        locationId: validLocationId,
        supplierId: supplier.id,
        referenceNo: refNo,
        purchaseDate: order.purchaseDate,
        paymentDueDate: order.paymentDueDate,
        status: order.status,
        paymentStatus,
        items: resolvedItems,
        discountAmount,
        taxAmount,
        totalAmount: grandTotal,
        paidAmount,
        dueAmount,
        notes: order.notes || 'Importé via fichier CSV',
      };

      supplier.currentBalance -= dueAmount;
      if (newPurchase.status === 'received') {
        resolvedItems.forEach((it) => {
          const p = nextProducts.find((prd) => prd.id === it.productId);
          if (p) {
            const cur = p.locationStock[validLocationId] ?? 0;
            p.locationStock[validLocationId] = cur + it.quantity;
          }
        });
      }

      nextPurchases.unshift(newPurchase);
      syncedPurchases.push(newPurchase);
      created++;
      itemsImported += resolvedItems.length;
      totalAmount += grandTotal;
    });

    if (syncedPurchases.length > 0) {
      hasUserMutatedRef.current = true;
      localMutationSeqRef.current += 1;
      markLocalDataModified();
      syncedPurchases.forEach((p) => {
        deletedPurchaseIdsRef.current.delete(p.id);
        cloudPurchasesByIdRef.current.set(p.id, p);
      });
    }

    setState((prev) => ({
      ...prev,
      contacts: nextContacts,
      products: nextProducts,
      purchases: nextPurchases,
    }));

    if (syncedPurchases.length > 0) {
      if (auth.currentUser && navigator.onLine) {
        void saveMultiplePurchaseDocsToFirestore(syncedPurchases, bizId).then((res) => {
          if (!res.ok && res.error) {
            setCloudSyncStatus('error');
            setCloudSyncError(res.error);
          }
        });
      } else if (!auth.currentUser) {
        setCloudSyncStatus('error');
        setCloudSyncError(
          "Achats importés localement uniquement : session Firebase Cloud absente pour cet utilisateur."
        );
      }
    }

    return {
      created,
      updated,
      skipped,
      itemsImported,
      productsCreated,
      suppliersCreated,
      totalAmount,
    };
  };

  const recordSale = (sale: Omit<Sale, 'id'>) => {
    if (!hasPermission('manage_sales') && !hasPermission('access_pos')) return;
    const newSale: Sale = {
      ...sale,
      id: `sal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };

    hasUserMutatedRef.current = true;
    localMutationSeqRef.current += 1;
    markLocalDataModified();

    deletedSaleIdsRef.current.delete(newSale.id);
    cloudSalesByIdRef.current.set(newSale.id, newSale);

    setState((prev) => {
      // Update customer balance if due
      const updatedContacts = prev.contacts.map((c) => {
        if (c.id === newSale.customerId) {
          return {
            ...c,
            currentBalance: c.currentBalance + newSale.dueAmount,
          };
        }
        return c;
      });

      // Deduct stock if sale is final (handles both single products and variable product variations)
      const updatedProducts = prev.products.map((p) => {
        if (newSale.status !== 'final') return p;
        const matchingItems = newSale.items.filter((i) => i.productId === p.id);
        if (matchingItems.length === 0) return p;

        let nextLocationStock = { ...(p.locationStock || {}) };
        let nextVariations = p.variations ? p.variations.map((v) => ({ ...v, locationStock: { ...(v.locationStock || {}) } })) : undefined;

        for (const item of matchingItems) {
          if (item.variationId && nextVariations) {
            nextVariations = nextVariations.map((v) => {
              if (v.id !== item.variationId) return v;
              const currentVarQty = v.locationStock[newSale.locationId] ?? 0;
              return {
                ...v,
                locationStock: {
                  ...v.locationStock,
                  [newSale.locationId]: Math.max(0, currentVarQty - item.quantity),
                },
              };
            });
          } else {
            const currentQty = nextLocationStock[newSale.locationId] ?? 0;
            nextLocationStock[newSale.locationId] = Math.max(0, currentQty - item.quantity);
          }
        }

        return {
          ...p,
          locationStock: nextLocationStock,
          ...(nextVariations ? { variations: nextVariations } : {}),
        };
      });

      return {
        ...prev,
        sales: [newSale, ...prev.sales],
        contacts: updatedContacts,
        products: updatedProducts,
      };
    });

    if (auth.currentUser && navigator.onLine) {
      void saveSaleDocToFirestore(newSale, newSale.businessId, newSale.locationId).then((res) => {
        if (!res.ok && res.error) {
          setCloudSyncStatus('error');
          setCloudSyncError(res.error);
        }
      });
    } else if (!auth.currentUser) {
      setCloudSyncStatus('error');
      setCloudSyncError(
        "Vente enregistrée localement uniquement : session Firebase Cloud absente pour cet utilisateur."
      );
    }
  };

  const bulkImportSales: ERPContextType['bulkImportSales'] = (documents, options) => {
    const canImportSales =
      isFirebaseAdmin ||
      (hasPermission('manage_sales') &&
        (hasPermission('adjust_stock') ||
          hasPermission('manage_settings') ||
          hasPermission('manage_businesses')));

    if (!canImportSales) {
      return {
        created: 0,
        skipped: documents.length,
        itemsImported: 0,
        salesCount: 0,
        quotationsCount: 0,
        stockMovementsCreated: 0,
        totalAmount: 0,
        errors: ['Droits insuffisants pour importer des ventes ou devis.'],
      };
    }

    const snap = stateRef.current;
    const bizId = snap.currentBusinessId || currentBusiness.id;
    const allowedLocIds =
      !isFirebaseAdmin &&
      Array.isArray(currentUser?.locationIds) &&
      currentUser.locationIds.length > 0 &&
      !currentUser.locationIds.includes('all')
        ? new Set(currentUser.locationIds)
        : null;

    const nextContacts = snap.contacts.map((c) => ({ ...c }));
    const nextProducts = snap.products.map((p) => ({
      ...p,
      locationStock: { ...(p.locationStock || {}) },
      variations: Array.isArray(p.variations)
        ? p.variations.map((v) => ({
            ...v,
            locationStock: { ...(v.locationStock || {}) },
          }))
        : p.variations,
    }));
    const nextSales = [...snap.sales];
    const nextAdjustments = [...snap.stockAdjustments];

    let created = 0;
    let skipped = 0;
    let itemsImported = 0;
    let salesCount = 0;
    let quotationsCount = 0;
    let stockMovementsCreated = 0;
    let totalAmount = 0;
    const errors: string[] = [];
    const baseTs = Date.now();

    const getStockForProduct = (prod: Product, locId: string, varId?: string): number => {
      if (varId && Array.isArray(prod.variations)) {
        const v = prod.variations.find((vr) => vr.id === varId);
        if (v) return Number(v.locationStock?.[locId]) || 0;
      }
      if (prod.type === 'variable' && Array.isArray(prod.variations) && prod.variations.length > 0) {
        const direct = prod.locationStock?.[locId];
        if (typeof direct === 'number' && direct > 0) return direct;
        return prod.variations.reduce((sum, vr) => sum + (Number(vr.locationStock?.[locId]) || 0), 0);
      }
      return Number(prod.locationStock?.[locId]) || 0;
    };

    const deductStockForProduct = (prod: Product, locId: string, qty: number, varId?: string) => {
      if (varId && Array.isArray(prod.variations)) {
        const v = prod.variations.find((vr) => vr.id === varId);
        if (v) {
          const curVar = Number(v.locationStock?.[locId]) || 0;
          v.locationStock[locId] = Math.max(0, curVar - qty);
          prod.locationStock[locId] = prod.variations.reduce(
            (sum, vr) => sum + (Number(vr.locationStock?.[locId]) || 0),
            0
          );
          return;
        }
      }
      const cur = Number(prod.locationStock?.[locId]) || 0;
      prod.locationStock[locId] = Math.max(0, cur - qty);
    };

    documents.forEach((doc, docIdx) => {
      // Verify store existence and RBAC store boundary
      const validLoc = snap.locations.find(
        (l) => l.businessId === bizId && l.id === doc.locationId
      );
      if (!validLoc) {
        errors.push(`${doc.invoiceNo} : magasin introuvable.`);
        skipped++;
        return;
      }
      if (allowedLocIds && !allowedLocIds.has(validLoc.id)) {
        errors.push(`${doc.invoiceNo} : accès refusé au magasin ${validLoc.name}.`);
        skipped++;
        return;
      }

      let refNo = (doc.invoiceNo || '').trim() || `VTE-IMP-${baseTs}-${docIdx + 1}`;
      const isExistingDup = nextSales.some(
        (s) => s.businessId === bizId && s.invoiceNo.trim().toLowerCase() === refNo.toLowerCase()
      );
      if (isExistingDup) {
        if (options.duplicateStrategy === 'skip') {
          skipped++;
          return;
        }
        refNo = `${refNo}-IMP-${Math.floor(100 + Math.random() * 900)}`;
      }

      // Resolve items & pre-check atomic stock availability for VENTE (status === 'final')
      const resolvedItems: Sale['items'] = [];
      const stockNeeded = new Map<string, { prod: Product; varId?: string; qty: number }>();

      for (const item of doc.items) {
        if (item.quantity <= 0) continue;
        const prod = nextProducts.find((p) => p.businessId === bizId && p.id === item.productId);
        if (!prod) {
          errors.push(`${refNo} : produit introuvable (${item.productName}).`);
          skipped++;
          return;
        }

        const unitPrice = Math.max(0, item.unitPrice);
        const lineDiscount = Math.max(0, item.discountAmount || 0);
        const lineSubtotal = Math.max(0, item.quantity * unitPrice - lineDiscount);
        const taxRate = item.taxRate ?? prod.taxRate ?? 0;
        const lineTax =
          taxRate > 0 && lineSubtotal > 0
            ? Math.round(lineSubtotal - lineSubtotal / (1 + taxRate / 100))
            : 0;

        resolvedItems.push({
          productId: prod.id,
          variationId: item.variationId,
          productName: item.productName || prod.name,
          unitPrice,
          quantity: item.quantity,
          taxAmount: lineTax,
          discountAmount: lineDiscount,
          subtotal: lineSubtotal,
        });

        if (doc.status === 'final') {
          const key = `${prod.id}::${item.variationId || ''}`;
          const prev = stockNeeded.get(key);
          stockNeeded.set(key, {
            prod,
            varId: item.variationId,
            qty: (prev?.qty || 0) + item.quantity,
          });
        }
      }

      if (resolvedItems.length === 0) {
        errors.push(`${refNo} : aucune ligne valide.`);
        skipped++;
        return;
      }

      // Atomic stock availability verification before deducting anything
      if (doc.status === 'final') {
        for (const entry of stockNeeded.values()) {
          const avail = getStockForProduct(entry.prod, validLoc.id, entry.varId);
          if (avail < entry.qty) {
            errors.push(
              `${refNo} : stock insuffisant pour "${entry.prod.name}" dans ${validLoc.name} (disponible: ${avail}, demandé: ${entry.qty}).`
            );
            skipped++;
            return;
          }
        }
      }

      const discountAmount = resolvedItems.reduce((acc, it) => acc + (it.discountAmount || 0), 0);
      const taxAmount = resolvedItems.reduce((acc, it) => acc + (it.taxAmount || 0), 0);
      const grandTotal = resolvedItems.reduce((acc, it) => acc + it.subtotal, 0);

      let paidAmount = 0;
      let dueAmount = grandTotal;
      let paymentStatus: Sale['paymentStatus'] = 'due';

      if (doc.status === 'final') {
        paidAmount =
          doc.paidAmount !== undefined
            ? Math.min(grandTotal, Math.max(0, doc.paidAmount))
            : grandTotal;
        dueAmount = Math.max(0, grandTotal - paidAmount);
        paymentStatus = dueAmount <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'due';
      }

      const customer =
        nextContacts.find((c) => c.businessId === bizId && c.id === doc.customerId) ||
        nextContacts.find((c) => c.businessId === bizId && c.isDefaultWalkIn);
      const customerId = customer?.id || doc.customerId || 'cnt-walkin';

      const newSale: Sale = {
        id: `sal-${baseTs}-${docIdx}-${Math.floor(Math.random() * 1000)}`,
        businessId: bizId,
        locationId: validLoc.id,
        customerId,
        userId: doc.userId || currentUser.id,
        invoiceNo: refNo,
        saleDate: doc.saleDate,
        status: doc.status,
        paymentStatus,
        paymentMethod: doc.paymentMethod || 'cash',
        items: resolvedItems,
        discountAmount,
        taxAmount,
        totalAmount: grandTotal,
        paidAmount,
        dueAmount,
        notes: doc.notes || (doc.status === 'quotation' ? 'Devis importé' : 'Vente importée'),
      };

      // Execute stock deduction & mouvement_stock ONLY for VENTE (status === 'final')
      if (newSale.status === 'final') {
        resolvedItems.forEach((it, itemIdx) => {
          const prod = nextProducts.find((p) => p.id === it.productId);
          if (prod) {
            deductStockForProduct(prod, validLoc.id, it.quantity, it.variationId);
            const movement: StockAdjustment = {
              id: `adj-sal-${baseTs}-${docIdx}-${itemIdx}-${Math.floor(Math.random() * 1000)}`,
              businessId: bizId,
              locationId: validLoc.id,
              referenceNo: `MVT-VTE-${refNo}-${itemIdx + 1}`,
              date: newSale.saleDate,
              type: 'sale',
              productId: prod.id,
              variationId: it.variationId,
              quantity: it.quantity,
              reason: `VENTE - Import (${refNo})`,
              userId: newSale.userId,
              externalReference: refNo,
            };
            nextAdjustments.unshift(movement);
            stockMovementsCreated++;
          }
        });

        if (customer && dueAmount > 0) {
          customer.currentBalance = (customer.currentBalance || 0) + dueAmount;
        }
        salesCount++;
      } else {
        quotationsCount++;
      }

      nextSales.unshift(newSale);
      created++;
      itemsImported += resolvedItems.length;
      totalAmount += grandTotal;
    });

    if (created > 0) {
      markLocalMutationNow();
      const importedSales = nextSales.slice(0, created);
      importedSales.forEach((s) => {
        deletedSaleIdsRef.current.delete(s.id);
        cloudSalesByIdRef.current.set(s.id, s);
      });
      setState((prev) => ({
        ...prev,
        contacts: nextContacts,
        products: nextProducts,
        sales: nextSales,
        stockAdjustments: nextAdjustments,
      }));
      if (auth.currentUser && navigator.onLine) {
        void saveMultipleSaleDocsToFirestore(importedSales, bizId).then((res) => {
          if (!res.ok && res.error) {
            setCloudSyncStatus('error');
            setCloudSyncError(res.error);
          }
        });
      }
    }

    return {
      created,
      skipped,
      itemsImported,
      salesCount,
      quotationsCount,
      stockMovementsCreated,
      totalAmount,
      errors,
    };
  };

  const updateSale = (updatedSale: Sale) => {
    if (!hasPermission('manage_sales')) return;
    markLocalMutationNow();
    cloudSalesByIdRef.current.set(updatedSale.id, updatedSale);
    setState((prev) => {
      const oldSale = prev.sales.find((s) => s.id === updatedSale.id);
      if (!oldSale) return prev;

      // Adjust customer balance
      const updatedContacts = prev.contacts.map((c) => {
        if (c.id === updatedSale.customerId) {
          const balanceWithoutOld = oldSale.customerId === updatedSale.customerId
            ? c.currentBalance - oldSale.dueAmount
            : c.currentBalance;
          return {
            ...c,
            currentBalance: balanceWithoutOld + updatedSale.dueAmount,
          };
        } else if (c.id === oldSale.customerId && oldSale.customerId !== updatedSale.customerId) {
          return {
            ...c,
            currentBalance: c.currentBalance - oldSale.dueAmount,
          };
        }
        return c;
      });

      // Clone products list for stock calculation
      let updatedProducts = [...prev.products];

      // Revert old stock deduction if old sale was final
      if (oldSale.status === 'final') {
        const oldQtyByProduct: Record<string, number> = {};
        for (const item of oldSale.items) {
          oldQtyByProduct[item.productId] = (oldQtyByProduct[item.productId] || 0) + item.quantity;
        }

        updatedProducts = updatedProducts.map((p) => {
          const qtyToRestore = oldQtyByProduct[p.id];
          if (qtyToRestore && qtyToRestore > 0) {
            const currentQty = p.locationStock[oldSale.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [oldSale.locationId]: currentQty + qtyToRestore,
              },
            };
          }
          return p;
        });
      }

      // Apply new stock deduction if updated sale is final
      if (updatedSale.status === 'final') {
        const newQtyByProduct: Record<string, number> = {};
        for (const item of updatedSale.items) {
          newQtyByProduct[item.productId] = (newQtyByProduct[item.productId] || 0) + item.quantity;
        }

        updatedProducts = updatedProducts.map((p) => {
          const qtyToDeduct = newQtyByProduct[p.id];
          if (qtyToDeduct && qtyToDeduct > 0) {
            const currentQty = p.locationStock[updatedSale.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [updatedSale.locationId]: Math.max(0, currentQty - qtyToDeduct),
              },
            };
          }
          return p;
        });
      }

      return {
        ...prev,
        sales: prev.sales.map((s) => (s.id === updatedSale.id ? updatedSale : s)),
        contacts: updatedContacts,
        products: updatedProducts,
      };
    });
    if (auth.currentUser && navigator.onLine) {
      void saveSaleDocToFirestore(updatedSale, updatedSale.businessId, updatedSale.locationId).then((res) => {
        if (!res.ok && res.error) {
          setCloudSyncStatus('error');
          setCloudSyncError(res.error);
        }
      });
    }
  };

  const deleteSale = (saleId: string) => {
    if (
      !isFirebaseAdmin &&
      !(hasPermission('manage_sales') && (hasPermission('manage_settings') || hasPermission('manage_businesses')))
    ) {
      return;
    }
    markLocalMutationNow();
    deletedSaleIdsRef.current.add(saleId);
    cloudSalesByIdRef.current.delete(saleId);
    queueCloudEntityDeletions([{ collection: 'sales', id: saleId }]);
    setState((prev) => {
      const sale = prev.sales.find((s) => s.id === saleId);
      if (!sale) return prev;

      // Revert customer balance
      const updatedContacts = prev.contacts.map((c) => {
        if (c.id === sale.customerId) {
          return {
            ...c,
            currentBalance: Math.max(0, c.currentBalance - sale.dueAmount),
          };
        }
        return c;
      });

      // Revert stock if sale was final
      let updatedProducts = prev.products;
      if (sale.status === 'final') {
        const qtyByProduct: Record<string, number> = {};
        for (const item of sale.items) {
          qtyByProduct[item.productId] = (qtyByProduct[item.productId] || 0) + item.quantity;
        }

        updatedProducts = prev.products.map((p) => {
          const qtyToRestore = qtyByProduct[p.id];
          if (qtyToRestore && qtyToRestore > 0) {
            const currentQty = p.locationStock[sale.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [sale.locationId]: currentQty + qtyToRestore,
              },
            };
          }
          return p;
        });
      }

      return {
        ...prev,
        sales: prev.sales.filter((s) => s.id !== saleId),
        contacts: updatedContacts,
        products: updatedProducts,
      };
    });
  };

  const updateSaleStatus = (
    saleId: string,
    status: Sale['status'],
    paymentStatus: Sale['paymentStatus']
  ) => {
    if (!hasPermission('manage_sales')) return;
    markLocalMutationNow();
    setState((prev) => {
      const existing = prev.sales.find((s) => s.id === saleId);
      if (!existing) return prev;

      const wasFinal = existing.status === 'final';
      const isNowFinal = status === 'final';

      let updatedProducts = prev.products;

      // If transitioning from non-final (quotation/draft) to final, deduct stock
      if (!wasFinal && isNowFinal) {
        const qtyByProduct: Record<string, number> = {};
        for (const item of existing.items) {
          qtyByProduct[item.productId] = (qtyByProduct[item.productId] || 0) + item.quantity;
        }

        updatedProducts = prev.products.map((p) => {
          const qtyToDeduct = qtyByProduct[p.id];
          if (qtyToDeduct && qtyToDeduct > 0) {
            const currentQty = p.locationStock[existing.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [existing.locationId]: Math.max(0, currentQty - qtyToDeduct),
              },
            };
          }
          return p;
        });
      } else if (wasFinal && !isNowFinal) {
        // If transitioning from final to quotation/draft, restore stock
        const qtyByProduct: Record<string, number> = {};
        for (const item of existing.items) {
          qtyByProduct[item.productId] = (qtyByProduct[item.productId] || 0) + item.quantity;
        }

        updatedProducts = prev.products.map((p) => {
          const qtyToRestore = qtyByProduct[p.id];
          if (qtyToRestore && qtyToRestore > 0) {
            const currentQty = p.locationStock[existing.locationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [existing.locationId]: currentQty + qtyToRestore,
              },
            };
          }
          return p;
        });
      }

      const updatedSales = prev.sales.map((s) =>
        s.id === saleId ? { ...s, status, paymentStatus } : s
      );
      const changedSale = updatedSales.find((s) => s.id === saleId);
      if (changedSale) {
        cloudSalesByIdRef.current.set(changedSale.id, changedSale);
        if (auth.currentUser && navigator.onLine) {
          void saveSaleDocToFirestore(changedSale, changedSale.businessId, changedSale.locationId).then((res) => {
            if (!res.ok && res.error) {
              setCloudSyncStatus('error');
              setCloudSyncError(res.error);
            }
          });
        }
      }

      return {
        ...prev,
        sales: updatedSales,
        products: updatedProducts,
      };
    });
  };

  const recordExpense = (expense: Omit<Expense, 'id'>) => {
    if (!hasPermission('manage_expenses')) return;
    markLocalMutationNow();
    const newExp: Expense = { ...expense, id: `exp-${Date.now()}` };
    setState((prev) => ({ ...prev, expenses: [newExp, ...prev.expenses] }));
  };

  const updateExpense = (expense: Expense) => {
    if (!hasPermission('manage_expenses')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      expenses: prev.expenses.map((e) => (e.id === expense.id ? expense : e)),
    }));
  };

  const deleteExpense = (expenseId: string) => {
    if (!hasPermission('manage_expenses')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'expenses', id: expenseId }]);
    setState((prev) => ({
      ...prev,
      expenses: prev.expenses.filter((e) => e.id !== expenseId),
    }));
  };

  const addExpenseCategory = (cat: Omit<ExpenseCategory, 'id'>) => {
    if (!hasPermission('manage_expenses')) return;
    markLocalMutationNow();
    const newCat: ExpenseCategory = { ...cat, id: `exp-cat-${Date.now()}` };
    setState((prev) => ({
      ...prev,
      expenseCategories: [...prev.expenseCategories, newCat],
    }));
  };

  const deleteExpenseCategory = (catId: string) => {
    if (!hasPermission('manage_expenses')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'expense_categories', id: catId }]);
    setState((prev) => ({
      ...prev,
      expenseCategories: prev.expenseCategories.filter((c) => c.id !== catId),
    }));
  };

  const recordStockAdjustment = (adj: Omit<StockAdjustment, 'id'>) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    const newAdj: StockAdjustment = { ...adj, id: `adj-${Date.now()}` };

    setState((prev) => {
      const updatedProducts = prev.products.map((p) => {
        if (p.id === newAdj.productId) {
          const currentQty = p.locationStock[newAdj.locationId] ?? 0;
          let delta = 0;
          if (
            newAdj.type === 'loss' ||
            newAdj.type === 'damage' ||
            newAdj.type === 'expired' ||
            newAdj.type === 'theft' ||
            newAdj.type === 'correction_sub' ||
            newAdj.type === 'sale'
          ) {
            delta = -newAdj.quantity;
          } else {
            delta = newAdj.quantity;
          }

          return {
            ...p,
            locationStock: {
              ...p.locationStock,
              [newAdj.locationId]: Math.max(0, currentQty + delta),
            },
          };
        }
        return p;
      });

      return {
        ...prev,
        stockAdjustments: [newAdj, ...prev.stockAdjustments],
        products: updatedProducts,
      };
    });
  };

  const updateStockAdjustment = (updatedAdj: StockAdjustment) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    setState((prev) => {
      const oldAdj = prev.stockAdjustments.find((a) => a.id === updatedAdj.id);
      if (!oldAdj) return prev;

      const isOldDeduction =
        oldAdj.type === 'loss' ||
        oldAdj.type === 'damage' ||
        oldAdj.type === 'expired' ||
        oldAdj.type === 'theft' ||
        oldAdj.type === 'correction_sub' ||
        oldAdj.type === 'sale';
      const oldDelta = isOldDeduction ? -oldAdj.quantity : oldAdj.quantity;

      const isNewDeduction =
        updatedAdj.type === 'loss' ||
        updatedAdj.type === 'damage' ||
        updatedAdj.type === 'expired' ||
        updatedAdj.type === 'theft' ||
        updatedAdj.type === 'correction_sub' ||
        updatedAdj.type === 'sale';
      const newDelta = isNewDeduction ? -updatedAdj.quantity : updatedAdj.quantity;

      const updatedProducts = prev.products.map((p) => {
        if (p.id === updatedAdj.productId) {
          const currentQty = p.locationStock[updatedAdj.locationId] ?? 0;
          const adjustedQty = currentQty - oldDelta + newDelta;
          return {
            ...p,
            locationStock: {
              ...p.locationStock,
              [updatedAdj.locationId]: Math.max(0, adjustedQty),
            },
          };
        }
        return p;
      });

      return {
        ...prev,
        stockAdjustments: prev.stockAdjustments.map((a) => (a.id === updatedAdj.id ? updatedAdj : a)),
        products: updatedProducts,
      };
    });
  };

  const deleteStockAdjustment = (adjId: string) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'stock_adjustments', id: adjId }]);
    setState((prev) => {
      const adj = prev.stockAdjustments.find((a) => a.id === adjId);
      if (!adj) return prev;

      const isDeduction =
        adj.type === 'loss' ||
        adj.type === 'damage' ||
        adj.type === 'expired' ||
        adj.type === 'theft' ||
        adj.type === 'correction_sub' ||
        adj.type === 'sale';
      const delta = isDeduction ? -adj.quantity : adj.quantity;

      const updatedProducts = prev.products.map((p) => {
        if (p.id === adj.productId) {
          const currentQty = p.locationStock[adj.locationId] ?? 0;
          return {
            ...p,
            locationStock: {
              ...p.locationStock,
              [adj.locationId]: Math.max(0, currentQty - delta),
            },
          };
        }
        return p;
      });

      return {
        ...prev,
        stockAdjustments: prev.stockAdjustments.filter((a) => a.id !== adjId),
        products: updatedProducts,
      };
    });
  };

  const recordStockTransfer = (transfer: Omit<StockTransfer, 'id'>) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    const newTrf: StockTransfer = { ...transfer, id: `trf-${Date.now()}` };

    setState((prev) => {
      let updatedProducts = prev.products;

      if (newTrf.status === 'completed') {
        updatedProducts = prev.products.map((p) => {
          if (p.id === newTrf.productId) {
            const sourceQty = p.locationStock[newTrf.fromLocationId] ?? 0;
            const destQty = p.locationStock[newTrf.toLocationId] ?? 0;

            const newSourceQty = Math.max(0, sourceQty - newTrf.quantity);
            const newDestQty = destQty + newTrf.quantity;

            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [newTrf.fromLocationId]: newSourceQty,
                [newTrf.toLocationId]: newDestQty,
              },
            };
          }
          return p;
        });
      }

      return {
        ...prev,
        stockTransfers: [newTrf, ...(prev.stockTransfers || [])],
        products: updatedProducts,
      };
    });
  };

  const updateStockTransfer = (updatedTrf: StockTransfer) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    setState((prev) => {
      const oldTrf = (prev.stockTransfers || []).find((t) => t.id === updatedTrf.id);
      if (!oldTrf) return prev;

      let updatedProducts = [...prev.products];
      // Revert old transfer if it was completed
      if (oldTrf.status === 'completed') {
        updatedProducts = updatedProducts.map((p) => {
          if (p.id === oldTrf.productId) {
            const sourceQty = p.locationStock[oldTrf.fromLocationId] ?? 0;
            const destQty = p.locationStock[oldTrf.toLocationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [oldTrf.fromLocationId]: sourceQty + oldTrf.quantity,
                [oldTrf.toLocationId]: Math.max(0, destQty - oldTrf.quantity),
              },
            };
          }
          return p;
        });
      }

      // Apply new transfer if completed
      if (updatedTrf.status === 'completed') {
        updatedProducts = updatedProducts.map((p) => {
          if (p.id === updatedTrf.productId) {
            const sourceQty = p.locationStock[updatedTrf.fromLocationId] ?? 0;
            const destQty = p.locationStock[updatedTrf.toLocationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [updatedTrf.fromLocationId]: Math.max(0, sourceQty - updatedTrf.quantity),
                [updatedTrf.toLocationId]: destQty + updatedTrf.quantity,
              },
            };
          }
          return p;
        });
      }

      return {
        ...prev,
        stockTransfers: (prev.stockTransfers || []).map((t) => (t.id === updatedTrf.id ? updatedTrf : t)),
        products: updatedProducts,
      };
    });
  };

  const deleteStockTransfer = (transferId: string) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'stock_transfers', id: transferId }]);
    setState((prev) => {
      const trf = (prev.stockTransfers || []).find((t) => t.id === transferId);
      if (!trf) return prev;

      let updatedProducts = prev.products;
      if (trf.status === 'completed') {
        updatedProducts = prev.products.map((p) => {
          if (p.id === trf.productId) {
            const sourceQty = p.locationStock[trf.fromLocationId] ?? 0;
            const destQty = p.locationStock[trf.toLocationId] ?? 0;
            return {
              ...p,
              locationStock: {
                ...p.locationStock,
                [trf.fromLocationId]: sourceQty + trf.quantity,
                [trf.toLocationId]: Math.max(0, destQty - trf.quantity),
              },
            };
          }
          return p;
        });
      }

      return {
        ...prev,
        stockTransfers: (prev.stockTransfers || []).filter((t) => t.id !== transferId),
        products: updatedProducts,
      };
    });
  };

  // Stock Physical Inventory Management
  const createStockInventory = (invData: Omit<StockInventory, 'id'>): StockInventory => {
    if (!hasPermission('adjust_stock')) {
      throw new Error('Permission refusée : adjust_stock requis.');
    }
    const newId = `inv-${Date.now()}`;
    let items = invData.items || [];

    // If items not provided, automatically generate snapshot items for the location and target scope
    if (items.length === 0) {
      const locationId = invData.locationId;
      const targetCategoryIds = invData.categoryIds || [];

      state.products
        .filter((p) => p.businessId === invData.businessId)
        .filter((p) => {
          if (invData.type === 'partial' && targetCategoryIds.length > 0) {
            return p.categoryId && targetCategoryIds.includes(p.categoryId);
          }
          return true;
        })
        .forEach((p) => {
          const category = state.categories.find((c) => c.id === p.categoryId);
          const unit = state.units.find((u) => u.id === p.unitId);

          if (p.type === 'variable' && p.variations && p.variations.length > 0) {
            p.variations.forEach((v) => {
              const theoreticalQty = v.locationStock[locationId] ?? 0;
              items.push({
                id: `inv-item-${Date.now()}-${p.id}-${v.id}`,
                productId: p.id,
                variationId: v.id,
                productName: `${p.name} - ${v.name}`,
                sku: `${p.sku}${v.skuSuffix}`,
                categoryName: category?.name,
                unitName: unit?.shortName || unit?.name || 'pcs',
                purchasePrice: v.purchasePrice || p.purchasePrice,
                sellingPrice: v.sellingPrice || p.sellingPrice,
                theoreticalQty,
                physicalQty: null,
                varianceQty: 0,
                varianceCost: 0,
                isCounted: false,
              });
            });
          } else {
            const theoreticalQty = p.locationStock[locationId] ?? 0;
            items.push({
              id: `inv-item-${Date.now()}-${p.id}`,
              productId: p.id,
              productName: p.name,
              sku: p.sku,
              barcode: p.barcode,
              categoryName: category?.name,
              unitName: unit?.shortName || unit?.name || 'pcs',
              purchasePrice: p.purchasePrice,
              sellingPrice: p.sellingPrice,
              theoreticalQty,
              physicalQty: null,
              varianceQty: 0,
              varianceCost: 0,
              isCounted: false,
            });
          }
        });
    }

    const totalTheoreticalQty = items.reduce((acc, i) => acc + i.theoreticalQty, 0);

    const newInventory: StockInventory = {
      ...invData,
      id: newId,
      items,
      totalTheoreticalQty,
      totalPhysicalQty: 0,
      totalVarianceQty: 0,
      totalVarianceCost: 0,
      accuracyRate: 100,
    };

    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      stockInventories: [newInventory, ...(prev.stockInventories || [])],
    }));

    return newInventory;
  };

  const updateStockInventory = (updatedInv: StockInventory) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    // Recalculate item variances and aggregate inventory statistics
    const recalculatedItems = updatedInv.items.map((item) => {
      if (item.physicalQty !== null && item.physicalQty !== undefined) {
        const varianceQty = item.physicalQty - item.theoreticalQty;
        const varianceCost = varianceQty * item.purchasePrice;
        return {
          ...item,
          varianceQty,
          varianceCost,
          isCounted: true,
        };
      }
      return {
        ...item,
        varianceQty: 0,
        varianceCost: 0,
        isCounted: false,
      };
    });

    const countedItems = recalculatedItems.filter((i) => i.isCounted);
    const totalPhysicalQty = recalculatedItems.reduce(
      (acc, i) => acc + (i.physicalQty !== null ? (i.physicalQty ?? 0) : 0),
      0
    );
    const totalVarianceQty = recalculatedItems.reduce(
      (acc, i) => acc + (i.isCounted ? i.varianceQty : 0),
      0
    );
    const totalVarianceCost = recalculatedItems.reduce(
      (acc, i) => acc + (i.isCounted ? i.varianceCost : 0),
      0
    );

    const accurateCount = countedItems.filter((i) => i.varianceQty === 0).length;
    const accuracyRate =
      countedItems.length > 0
        ? Math.round((accurateCount / countedItems.length) * 1000) / 10
        : 100;

    const finalInv: StockInventory = {
      ...updatedInv,
      items: recalculatedItems,
      totalPhysicalQty,
      totalVarianceQty,
      totalVarianceCost,
      accuracyRate,
    };

    setState((prev) => ({
      ...prev,
      stockInventories: (prev.stockInventories || []).map((inv) =>
        inv.id === finalInv.id ? finalInv : inv
      ),
    }));
  };

  const reconcileStockInventory = (inventoryId: string) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    setState((prev) => {
      const inv = (prev.stockInventories || []).find((i) => i.id === inventoryId);
      if (!inv) return prev;

      const locationId = inv.locationId;
      let updatedProducts = [...prev.products];
      const newAdjustments: StockAdjustment[] = [];
      const now = new Date().toISOString().split('T')[0];

      // Reconcile product location stocks based on counted physical quantities
      inv.items.forEach((item) => {
        if (item.physicalQty !== null && item.physicalQty !== undefined) {
          updatedProducts = updatedProducts.map((p) => {
            if (p.id === item.productId) {
              if (item.variationId && p.variations) {
                const updatedVariations = p.variations.map((v) => {
                  if (v.id === item.variationId) {
                    return {
                      ...v,
                      locationStock: {
                        ...v.locationStock,
                        [locationId]: item.physicalQty!,
                      },
                    };
                  }
                  return v;
                });
                return { ...p, variations: updatedVariations };
              } else {
                return {
                  ...p,
                  locationStock: {
                    ...p.locationStock,
                    [locationId]: item.physicalQty!,
                  },
                };
              }
            }
            return p;
          });

          // If there is a stock discrepancy, generate a traceable StockAdjustment record
          if (item.varianceQty !== 0) {
            let adjType: StockAdjustment['type'] = 'correction_sub';
            if (item.varianceQty > 0) {
              adjType = 'correction_add';
            } else {
              const reasonLower = (item.varianceReason || '').toLowerCase();
              if (reasonLower.includes('casse') || reasonLower.includes('abîmé') || reasonLower.includes('défect')) {
                adjType = 'damage';
              } else if (reasonLower.includes('vol') || reasonLower.includes('perdu')) {
                adjType = 'theft';
              } else if (reasonLower.includes('périmé') || reasonLower.includes('expire')) {
                adjType = 'expired';
              } else {
                adjType = 'correction_sub';
              }
            }

            newAdjustments.push({
              id: `adj-inv-${Date.now()}-${item.id}`,
              businessId: inv.businessId,
              locationId: inv.locationId,
              referenceNo: `ADJ-${inv.referenceNo}`,
              date: now,
              type: adjType,
              productId: item.productId,
              variationId: item.variationId,
              quantity: Math.abs(item.varianceQty),
              reason: item.varianceReason || `Ajustement réconciliation inventaire physique (${inv.referenceNo})`,
            });
          }
        }
      });

      const completedInv: StockInventory = {
        ...inv,
        status: 'completed',
        completedDate: now,
      };

      return {
        ...prev,
        products: updatedProducts,
        stockAdjustments: [...newAdjustments, ...prev.stockAdjustments],
        stockInventories: (prev.stockInventories || []).map((i) =>
          i.id === inventoryId ? completedInv : i
        ),
      };
    });
  };

  const cancelStockInventory = (inventoryId: string) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    setState((prev) => ({
      ...prev,
      stockInventories: (prev.stockInventories || []).map((i) =>
        i.id === inventoryId ? { ...i, status: 'cancelled' } : i
      ),
    }));
  };

  const deleteStockInventory = (inventoryId: string) => {
    if (!hasPermission('adjust_stock')) return;
    markLocalMutationNow();
    queueCloudEntityDeletions([{ collection: 'stock_inventories', id: inventoryId }]);
    setState((prev) => ({
      ...prev,
      stockInventories: (prev.stockInventories || []).filter((i) => i.id !== inventoryId),
    }));
  };

  const openRegister = (initialCash: number) => {
    if (!hasPermission('access_pos') && !hasPermission('manage_settings')) return;
    markLocalMutationNow();
    const defaultBizLocId =
      state.locations.find((l) => l.businessId === currentBusiness.id)?.id ||
      state.locations[0]?.id ||
      'loc-1';
    const newRegister: RegisterLog = {
      id: `reg-${Date.now()}`,
      businessId: currentBusiness.id,
      locationId: state.currentLocationId === 'all' ? defaultBizLocId : state.currentLocationId,
      userId: currentUser.id,
      openedAt: new Date().toISOString(),
      initialCash: Math.max(0, Number(initialCash) || 0),
      totalCashSales: 0,
      totalCardSales: 0,
      totalMobileSales: 0,
      totalExpenses: 0,
      closingCashCalculated: Math.max(0, Number(initialCash) || 0),
      status: 'open',
    };

    setState((prev) => ({
      ...prev,
      registerLogs: [newRegister, ...prev.registerLogs],
    }));
  };

  const closeRegister = (actualCash: number, notes?: string) => {
    if (
      !isFirebaseAdmin &&
      !hasPermission('manage_settings') &&
      !hasPermission('view_reports') &&
      !hasPermission('manage_businesses')
    ) {
      return;
    }
    markLocalMutationNow();
    const safeActualCash = Math.max(0, Number(actualCash) || 0);
    setState((prev) => {
      const openLog = prev.registerLogs.find(
        (r) => r.businessId === currentBusiness.id && r.status === 'open'
      );
      if (!openLog) return prev;

      const updatedLogs = prev.registerLogs.map((r) =>
        r.id === openLog.id
          ? {
              ...r,
              closedAt: new Date().toISOString(),
              closingCashActual: safeActualCash,
              notes,
              status: 'closed' as const,
            }
          : r
      );

      return { ...prev, registerLogs: updatedLogs };
    });
  };

  const resetAllData = () => {
    if (!isFirebaseAdmin && !hasPermission('manage_settings')) return;
    if (pendingCloudSaveTimerRef.current) {
      clearTimeout(pendingCloudSaveTimerRef.current);
      pendingCloudSaveTimerRef.current = null;
    }
    if (retryCloudSaveTimerRef.current) {
      clearTimeout(retryCloudSaveTimerRef.current);
      retryCloudSaveTimerRef.current = null;
    }
    retryCloudSaveAttemptsRef.current = 0;
    localMutationSeqRef.current = 0;
    syncedMutationSeqRef.current = 0;
    const fresh = resetERPState();
    registerSuppressedState(fresh);
    stateRef.current = fresh;
    lastSavedSharedJsonRef.current = JSON.stringify(extractSharedERPData(fresh));
    setState(fresh);
  };

  const exportDatabase = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(state, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `ERP_Sauvegarde_${currentBusiness.name.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const importDatabase = (jsonString: string): boolean => {
    if (!isFirebaseAdmin && !hasPermission('manage_settings')) return false;
    try {
      const parsed = JSON.parse(jsonString);
      if (parsed && parsed.businesses && parsed.products) {
        const normalized = normalizeERPState(parsed, {
          currentUserId: stateRef.current.currentUserId,
          isAuthenticated: stateRef.current.isAuthenticated,
          language: stateRef.current.language,
        });
        stateRef.current = normalized;
        saveERPState(normalized);
        markLocalMutationNow();
        setState(normalized);
        return true;
      }
    } catch (e) {
      console.error('Import error:', e);
    }
    return false;
  };

  return (
    <ERPContext.Provider
      value={{
        state,
        currentBusiness,
        currentLocation,
        currentUser,
        currentRole,
        paymentAlerts,
        lowStockAlerts,
        isOffline,

        setBusinessId,
        setLocationId,
        setUserId,
        setLanguage,
        addBusiness,
        updateBusiness,
        deleteBusiness,
        addLocation,
        updateLocation,
        deleteLocation,

        addUser,
        updateUser,
        deleteUser,
        addRole,
        updateRole,
        deleteRole,

        addContact,
        updateContact,
        deleteContact,

        addProduct,
        bulkImportProducts,
        bulkAddGeneratedProducts,
        clearGeneratedTestProducts,
        updateProduct,
        deleteProduct,
        deleteProducts,
        addCategory,
        updateCategory,
        deleteCategory,
        addSubCategory,
        updateSubCategory,
        deleteSubCategory,
        addBrand,
        updateBrand,
        deleteBrand,
        addUnit,
        updateUnit,
        deleteUnit,
        addVariationTemplate,
        updateVariationTemplate,
        deleteVariationTemplate,

        recordPurchase,
        updatePurchase,
        deletePurchase,
        bulkImportPurchases,
        recordSale,
        bulkImportSales,
        updateSale,
        deleteSale,
        updateSaleStatus,
        recordExpense,
        updateExpense,
        deleteExpense,
        addExpenseCategory,
        deleteExpenseCategory,
        recordStockAdjustment,
        updateStockAdjustment,
        deleteStockAdjustment,
        recordStockTransfer,
        updateStockTransfer,
        deleteStockTransfer,
        createStockInventory,
        updateStockInventory,
        reconcileStockInventory,
        cancelStockInventory,
        deleteStockInventory,

        openRegister,
        closeRegister,

        loginWithFirebaseUser,
        authenticateUserWithEmailPassword,
        logout,

        resetAllData,
        exportDatabase,
        importDatabase,
        hasPermission,

        cloudSyncStatus,
        cloudSyncError,
        lastCloudSyncTime,
        forceCloudSync,
        isFirebaseAdmin,
        logoutReason,
        clearLogoutReason,
        idleTimeoutMs,
        warningLeadMs,
      }}
    >
      {children}
    </ERPContext.Provider>
  );
};

export const useERP = () => {
  const context = useContext(ERPContext);
  if (!context) {
    throw new Error('useERP must be used within an ERPProvider');
  }
  return context;
};

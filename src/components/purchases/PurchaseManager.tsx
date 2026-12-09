import React, { useEffect, useMemo, useState } from 'react';
import { useERP } from '../../context/ERPContext';
import { Purchase, PurchaseItem, PaymentStatus, PurchaseStatus } from '../../types';
import {
  ShoppingBag,
  Plus,
  Search,
  Calendar,
  AlertTriangle,
  CheckCircle,
  CheckCircle2,
  X,
  Trash2,
  Edit2,
  MapPin,
  ArrowUpDown,
  Download,
  Upload,
  Sliders,
  CheckSquare,
  Square,
} from 'lucide-react';
import { usePagination } from '../../hooks/usePagination';
import { Pagination } from '../common/Pagination';
import { exportPurchasesToCSV } from '../../lib/purchaseCsv';
import { PurchaseCsvImportModal } from '../products/PurchaseCsvImportModal';
import { PurchaseCsvExportModal } from '../products/PurchaseCsvExportModal';

type PurchaseSortOption =
  | 'date_desc'
  | 'date_asc'
  | 'amount_desc'
  | 'amount_asc'
  | 'due_desc'
  | 'ref_asc';

export const PurchaseManager: React.FC = () => {
  const {
    state,
    currentBusiness,
    currentUser,
    isFirebaseAdmin,
    cloudSyncStatus,
    cloudSyncError,
    hasPermission,
    recordPurchase,
    updatePurchase,
    deletePurchase,
  } = useERP();

  const canManagePurchases = isFirebaseAdmin || hasPermission('manage_purchases');

  const allowedLocationIds = useMemo(() => {
    if (isFirebaseAdmin) return undefined;
    if (
      Array.isArray(currentUser?.locationIds) &&
      currentUser.locationIds.length > 0 &&
      !currentUser.locationIds.includes('all')
    ) {
      return currentUser.locationIds;
    }
    return undefined;
  }, [isFirebaseAdmin, currentUser]);

  const authorizedLocations = useMemo(() => {
    const bizLocs = state.locations.filter((l) => l.businessId === currentBusiness.id);
    if (!allowedLocationIds) return bizLocs;
    const set = new Set(allowedLocationIds);
    return bizLocs.filter((l) => set.has(l.id));
  }, [state.locations, currentBusiness.id, allowedLocationIds]);

  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState<string>(
    state.currentLocationId !== 'all' ? state.currentLocationId : 'all'
  );
  const [statusFilter, setStatusFilter] = useState<'all' | PurchaseStatus>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | PaymentStatus>('all');
  const [sortBy, setSortBy] = useState<PurchaseSortOption>('date_desc');

  const [showAddModal, setShowAddModal] = useState(false);
  const [showCsvImportModal, setShowCsvImportModal] = useState(false);
  const [showCsvExportModal, setShowCsvExportModal] = useState(false);
  const [exportSelectedOnly, setExportSelectedOnly] = useState(false);
  const [selectedPurchaseIds, setSelectedPurchaseIds] = useState<string[]>([]);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [deletingPurchase, setDeletingPurchase] = useState<Purchase | null>(null);

  // Form State
  const suppliers = state.contacts.filter(
    (c) => c.businessId === currentBusiness.id && (c.type === 'supplier' || c.type === 'both')
  );
  const locations = state.locations.filter((l) => l.businessId === currentBusiness.id);

  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [locationId, setLocationId] = useState(
    state.currentLocationId !== 'all' &&
      authorizedLocations.some((l) => l.id === state.currentLocationId)
      ? state.currentLocationId
      : authorizedLocations[0]?.id || ''
  );

  useEffect(() => {
    if (allowedLocationIds && authorizedLocations.length === 1) {
      setLocationFilter(authorizedLocations[0].id);
    } else if (
      allowedLocationIds &&
      locationFilter !== 'all' &&
      !allowedLocationIds.includes(locationFilter)
    ) {
      setLocationFilter('all');
    }
  }, [allowedLocationIds, authorizedLocations, locationFilter]);

  useEffect(() => {
    const preferredLocId =
      state.currentLocationId !== 'all' &&
      authorizedLocations.some((l) => l.id === state.currentLocationId)
        ? state.currentLocationId
        : authorizedLocations[0]?.id || '';
    if (!locationId || !authorizedLocations.some((l) => l.id === locationId)) {
      setLocationId(preferredLocId);
    }
  }, [authorizedLocations, locationId, state.currentLocationId]);

  useEffect(() => {
    if (suppliers.length > 0 && (!supplierId || !suppliers.some((s) => s.id === supplierId))) {
      setSupplierId(suppliers[0].id);
    }
  }, [suppliers, supplierId]);
  const [purchaseDate, setPurchaseDate] = useState(
    new Date().toISOString().split('T')[0]
  );
  
  // Payment Due Date defaults to 15 days later (will trigger 7-day payment alert when time comes)
  const defaultDueDate = new Date();
  defaultDueDate.setDate(defaultDueDate.getDate() + 10);
  const [paymentDueDate, setPaymentDueDate] = useState(
    defaultDueDate.toISOString().split('T')[0]
  );

  const [purchaseItems, setPurchaseItems] = useState<PurchaseItem[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [productSearchQuery, setProductSearchQuery] = useState('');
  const [showProductDropdown, setShowProductDropdown] = useState(false);
  const [itemQty, setItemQty] = useState(1);
  const [itemUnitPrice, setItemUnitPrice] = useState(10000);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [taxAmount, setTaxAmount] = useState(0);
  const [paidAmount, setPaidAmount] = useState(0);

  // Edit states
  const [editRefNo, setEditRefNo] = useState('');
  const [editSupplierId, setEditSupplierId] = useState('');
  const [editLocationId, setEditLocationId] = useState('');
  const [editPurchaseDate, setEditPurchaseDate] = useState('');
  const [editPaymentDueDate, setEditPaymentDueDate] = useState('');
  const [editStatus, setEditStatus] = useState<PurchaseStatus>('received');
  const [editPaymentStatus, setEditPaymentStatus] = useState<PaymentStatus>('paid');
  const [editDiscountAmount, setEditDiscountAmount] = useState(0);
  const [editTaxAmount, setEditTaxAmount] = useState(0);
  const [editPaidAmount, setEditPaidAmount] = useState(0);
  const [editNotes, setEditNotes] = useState('');
  const [editItems, setEditItems] = useState<PurchaseItem[]>([]);

  const handleOpenEdit = (p: Purchase) => {
    setEditingPurchase(p);
    setEditRefNo(p.referenceNo);
    setEditSupplierId(p.supplierId);
    setEditLocationId(p.locationId);
    setEditPurchaseDate(p.purchaseDate);
    setEditPaymentDueDate(p.paymentDueDate);
    setEditStatus(p.status);
    setEditPaymentStatus(p.paymentStatus);
    setEditDiscountAmount(p.discountAmount || 0);
    setEditTaxAmount(p.taxAmount || 0);
    setEditPaidAmount(p.paidAmount || 0);
    setEditNotes(p.notes || '');
    setEditItems([...p.items]);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPurchase || editItems.length === 0) return;

    const subtotal = editItems.reduce((acc, i) => acc + i.subtotal, 0);
    const grand = Math.max(0, subtotal + editTaxAmount - editDiscountAmount);
    const due = Math.max(0, grand - editPaidAmount);
    const calculatedPayStatus: PaymentStatus = due <= 0 ? 'paid' : editPaidAmount > 0 ? 'partial' : 'due';

    const updated: Purchase = {
      ...editingPurchase,
      referenceNo: editRefNo,
      supplierId: editSupplierId,
      locationId: editLocationId,
      purchaseDate: editPurchaseDate,
      paymentDueDate: editPaymentDueDate,
      status: editStatus,
      paymentStatus: calculatedPayStatus,
      items: editItems,
      discountAmount: editDiscountAmount,
      taxAmount: editTaxAmount,
      totalAmount: grand,
      paidAmount: editPaidAmount,
      dueAmount: due,
      notes: editNotes,
    };

    updatePurchase(updated);
    setEditingPurchase(null);
  };

  const handleConfirmDelete = () => {
    if (!deletingPurchase) return;
    deletePurchase(deletingPurchase.id);
    setDeletingPurchase(null);
  };

  const removeEditItem = (idx: number) => {
    setEditItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const availableProducts = state.products.filter(
    (p) => p.businessId === currentBusiness.id
  );

  const filteredAvailableProducts = availableProducts.filter((p) => {
    const q = productSearchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      (p.sku && p.sku.toLowerCase().includes(q)) ||
      (p.barcode && p.barcode.toLowerCase().includes(q))
    );
  });

  const handleSelectProduct = (p: (typeof availableProducts)[number]) => {
    setSelectedProductId(p.id);
    setProductSearchQuery(`${p.name} (${p.sku})`);
    setItemUnitPrice(p.purchasePrice);
    setShowProductDropdown(false);
  };

  const handleAddItem = () => {
    const prd = availableProducts.find((p) => p.id === selectedProductId);
    if (!prd || itemQty <= 0) return;

    setPurchaseItems((prev) => [
      ...prev,
      {
        productId: prd.id,
        productName: prd.name,
        unitPrice: itemUnitPrice,
        quantity: itemQty,
        subtotal: itemUnitPrice * itemQty,
      },
    ]);

    setSelectedProductId('');
    setProductSearchQuery('');
    setShowProductDropdown(false);
    setItemQty(1);
  };

  const removeItem = (idx: number) => {
    setPurchaseItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const subtotalItems = purchaseItems.reduce((acc, i) => acc + i.subtotal, 0);
  const grandTotal = Math.max(0, subtotalItems + taxAmount - discountAmount);
  const dueAmount = Math.max(0, grandTotal - paidAmount);

  const handleSavePurchase = (e: React.FormEvent) => {
    e.preventDefault();
    if (purchaseItems.length === 0 || !supplierId) return;

    const refNo = `ACH-${Date.now().toString().slice(-6)}`;
    const payStatus: PaymentStatus =
      dueAmount <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'due';

    recordPurchase({
      businessId: currentBusiness.id,
      locationId,
      supplierId,
      referenceNo: refNo,
      purchaseDate,
      paymentDueDate,
      status: 'received' as PurchaseStatus,
      paymentStatus: payStatus,
      items: purchaseItems,
      discountAmount,
      taxAmount,
      totalAmount: grandTotal,
      paidAmount,
      dueAmount,
      notes: 'Bon de commande d’achat enregistré',
    });

    setShowAddModal(false);
    setPurchaseItems([]);
    setSelectedProductId('');
    setProductSearchQuery('');
    setShowProductDropdown(false);
  };

  const businessPurchases = useMemo(
    () =>
      state.purchases.filter((p) => {
        if (p.businessId !== currentBusiness.id) return false;
        if (allowedLocationIds && !allowedLocationIds.includes(p.locationId)) return false;
        return true;
      }),
    [state.purchases, currentBusiness.id, allowedLocationIds]
  );

  const filteredPurchases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = businessPurchases.filter((p) => {
      if (locationFilter !== 'all' && p.locationId !== locationFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (paymentStatusFilter !== 'all' && p.paymentStatus !== paymentStatusFilter) return false;
      if (!q) return true;

      const supplier = state.contacts.find((c) => c.id === p.supplierId);
      const location = state.locations.find((l) => l.id === p.locationId);
      if (p.referenceNo.toLowerCase().includes(q)) return true;
      if (supplier?.name?.toLowerCase().includes(q)) return true;
      if (supplier?.companyName?.toLowerCase().includes(q)) return true;
      if (location?.name?.toLowerCase().includes(q)) return true;

      return (p.items || []).some((it) => {
        const prd = state.products.find((prod) => prod.id === it.productId);
        return (
          it.productName?.toLowerCase().includes(q) ||
          prd?.name?.toLowerCase().includes(q) ||
          prd?.sku?.toLowerCase().includes(q) ||
          prd?.barcode?.toLowerCase().includes(q)
        );
      });
    });

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'date_asc':
          return new Date(a.purchaseDate).getTime() - new Date(b.purchaseDate).getTime();
        case 'amount_desc':
          return (b.totalAmount || 0) - (a.totalAmount || 0);
        case 'amount_asc':
          return (a.totalAmount || 0) - (b.totalAmount || 0);
        case 'due_desc':
          return Math.max(0, b.totalAmount - b.paidAmount) - Math.max(0, a.totalAmount - a.paidAmount);
        case 'ref_asc':
          return (a.referenceNo || '').localeCompare(b.referenceNo || '', 'fr');
        case 'date_desc':
        default:
          return new Date(b.purchaseDate).getTime() - new Date(a.purchaseDate).getTime();
      }
    });
  }, [
    businessPurchases,
    locationFilter,
    statusFilter,
    paymentStatusFilter,
    searchQuery,
    sortBy,
    state.contacts,
    state.locations,
    state.products,
  ]);

  const purchasePagination = usePagination({
    items: filteredPurchases,
    initialPageSize: 20,
    resetDeps: [
      searchQuery,
      locationFilter,
      statusFilter,
      paymentStatusFilter,
      sortBy,
      currentBusiness.id,
    ],
  });

  // Reset bulk selection when switching business or remove deleted IDs
  useEffect(() => {
    setSelectedPurchaseIds([]);
  }, [currentBusiness.id]);

  useEffect(() => {
    const validIds = new Set(businessPurchases.map((p) => p.id));
    setSelectedPurchaseIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [businessPurchases]);

  const selectedIdSet = useMemo(() => new Set(selectedPurchaseIds), [selectedPurchaseIds]);

  const isAllPageSelected =
    purchasePagination.paginatedItems.length > 0 &&
    purchasePagination.paginatedItems.every((p) => selectedIdSet.has(p.id));

  const isSomePageSelected =
    purchasePagination.paginatedItems.some((p) => selectedIdSet.has(p.id)) && !isAllPageSelected;

  const handleToggleSelectPage = () => {
    if (purchasePagination.paginatedItems.length === 0) return;
    const pageIds = new Set(purchasePagination.paginatedItems.map((p) => p.id));
    if (isAllPageSelected) {
      setSelectedPurchaseIds((prev) => prev.filter((id) => !pageIds.has(id)));
    } else {
      const next = new Set(selectedPurchaseIds);
      purchasePagination.paginatedItems.forEach((p) => next.add(p.id));
      setSelectedPurchaseIds(Array.from(next));
    }
  };

  const handleToggleSelectRow = (id: string) => {
    setSelectedPurchaseIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllFiltered = () => {
    setSelectedPurchaseIds(filteredPurchases.map((p) => p.id));
  };

  const handleClearSelection = () => {
    setSelectedPurchaseIds([]);
  };

  const purchaseSummary = useMemo(() => {
    let totalAmount = 0;
    let totalPaid = 0;
    let totalDue = 0;
    filteredPurchases.forEach((p) => {
      totalAmount += p.totalAmount || 0;
      totalPaid += p.paidAmount || 0;
      totalDue += Math.max(0, (p.totalAmount || 0) - (p.paidAmount || 0));
    });
    return {
      count: filteredPurchases.length,
      totalAmount,
      totalPaid,
      totalDue,
    };
  }, [filteredPurchases]);

  const triggerToast = (msg: string) => {
    setActionToast(msg);
    setTimeout(() => setActionToast(null), 4000);
  };

  const handleDirectExportFilteredCSV = () => {
    try {
      const businessProducts = state.products.filter((p) => p.businessId === currentBusiness.id);
      const res = exportPurchasesToCSV(
        businessPurchases,
        state.contacts,
        businessProducts,
        locations,
        {
          delimiter: ';',
          locationId: locationFilter,
          statusFilter,
          paymentStatusFilter,
          searchQuery,
          currencySymbol: currentBusiness.currencySymbol,
        }
      );
      triggerToast(`Export CSV réussi (${res.exportedOrders} bon(s), ${res.exportedRows} ligne(s)).`);
    } catch (err) {
      console.error('Erreur export CSV achats:', err);
    }
  };

  const handleDirectExportSelectedCSV = () => {
    if (selectedPurchaseIds.length === 0) return;
    try {
      const businessProducts = state.products.filter((p) => p.businessId === currentBusiness.id);
      const res = exportPurchasesToCSV(
        businessPurchases,
        state.contacts,
        businessProducts,
        locations,
        {
          delimiter: ';',
          purchaseIds: selectedPurchaseIds,
          currencySymbol: currentBusiness.currencySymbol,
          filename: `export_selection_${selectedPurchaseIds.length}_achats_${new Date().toISOString().split('T')[0]}`,
        }
      );
      triggerToast(
        `${selectedPurchaseIds.length} bon(s) sélectionné(s) exporté(s) en CSV (${res.exportedRows} ligne(s)).`
      );
    } catch (err) {
      console.error('Erreur export CSV sélection achats:', err);
    }
  };

  return (
    <div className="p-3 sm:p-6 space-y-4 sm:space-y-6 text-white overflow-x-clip">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-slate-900 p-4 rounded-2xl border border-slate-800">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="p-2.5 bg-blue-600/20 text-blue-400 rounded-xl border border-blue-500/30 shrink-0">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold">Achats & Approvisionnements Stock</h2>
            <p className="text-xs text-slate-400">
              Bons de commande, suivi des dettes fournisseurs et alertes d'échéances de paiement sous 7 jours.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canManagePurchases && (
            <button
              type="button"
              onClick={() => setShowCsvImportModal(true)}
              className="flex items-center justify-center space-x-1.5 px-3 min-h-[44px] sm:min-h-[38px] bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs transition-colors shadow-sm whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Importer CSV</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDirectExportFilteredCSV}
            disabled={filteredPurchases.length === 0}
            className="flex items-center justify-center space-x-1.5 px-3 min-h-[44px] sm:min-h-[38px] bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-blue-300 font-bold rounded-xl border border-slate-700 text-xs transition-colors whitespace-nowrap cursor-pointer"
            title="Exporter l'ensemble des bons d'achat filtrés en CSV"
          >
            <Download className="w-4 h-4" />
            <span className="tabular-nums">Exporter CSV ({filteredPurchases.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setExportSelectedOnly(false);
              setShowCsvExportModal(true);
            }}
            className="flex items-center justify-center space-x-1.5 px-3 min-h-[44px] sm:min-h-[38px] bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl border border-slate-700 text-xs transition-colors whitespace-nowrap cursor-pointer"
            title="Configurer l'export CSV avancé"
          >
            <Sliders className="w-3.5 h-3.5 text-blue-400" />
            <span>Paramètres CSV</span>
          </button>

          {canManagePurchases && (
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="flex items-center justify-center space-x-2 px-4 min-h-[44px] sm:min-h-[38px] bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl text-xs transition-all shadow-md shadow-blue-900/30 w-full sm:w-auto cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Saisir un Nouvel Achat</span>
            </button>
          )}
        </div>
      </div>

      {cloudSyncStatus === 'error' && cloudSyncError && (
        <div className="bg-amber-950/60 border border-amber-700/70 text-amber-200 px-4 py-3 rounded-xl flex items-center space-x-2.5 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="font-semibold">{cloudSyncError}</span>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">Bons filtrés</div>
          <div className="text-lg font-extrabold text-white mt-1 tabular-nums">
            {purchaseSummary.count.toLocaleString('fr-FR')}
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">Total des achats</div>
          <div className="text-lg font-extrabold text-blue-400 mt-1 tabular-nums">
            {purchaseSummary.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">Total payé</div>
          <div className="text-lg font-extrabold text-emerald-400 mt-1 tabular-nums">
            {purchaseSummary.totalPaid.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">Reste dû fournisseurs</div>
          <div className="text-lg font-extrabold text-rose-400 mt-1 tabular-nums">
            {purchaseSummary.totalDue.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
          </div>
        </div>
      </div>

      {/* Search, Filters & Sorting Bar */}
      <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            placeholder="Rechercher par référence, fournisseur, magasin, produit ou SKU..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Rechercher un achat ou approvisionnement"
            className="w-full min-h-[44px] sm:min-h-[36px] bg-slate-800 text-white pl-9 pr-3 py-1.5 rounded-lg border border-slate-700 text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:flex xl:flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <MapPin className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              disabled={Boolean(allowedLocationIds && authorizedLocations.length <= 1)}
              aria-label="Filtrer par magasin"
              className="w-full xl:w-auto min-h-[44px] sm:min-h-[36px] bg-slate-800 border border-slate-700 text-white text-xs rounded-lg px-2.5 py-1.5 font-semibold focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:opacity-75"
            >
              {(!allowedLocationIds || authorizedLocations.length > 1) && (
                <option value="all">Tous les magasins</option>
              )}
              {authorizedLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | PurchaseStatus)}
            aria-label="Filtrer par statut de réception"
            className="w-full xl:w-auto min-h-[44px] sm:min-h-[36px] bg-slate-800 border border-slate-700 text-white text-xs rounded-lg px-2.5 py-1.5 font-semibold focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            <option value="all">Réception : Tous</option>
            <option value="received">Reçu</option>
            <option value="pending">En attente</option>
            <option value="ordered">Commandé</option>
          </select>

          <select
            value={paymentStatusFilter}
            onChange={(e) => setPaymentStatusFilter(e.target.value as 'all' | PaymentStatus)}
            aria-label="Filtrer par statut de paiement"
            className="w-full xl:w-auto min-h-[44px] sm:min-h-[36px] bg-slate-800 border border-slate-700 text-white text-xs rounded-lg px-2.5 py-1.5 font-semibold focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            <option value="all">Paiement : Tous</option>
            <option value="paid">Payé</option>
            <option value="partial">Partiel</option>
            <option value="due">En attente / Dû</option>
          </select>

          <div className="flex items-center gap-1.5 min-w-0">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as PurchaseSortOption)}
              aria-label="Trier les achats"
              className="w-full xl:w-auto min-h-[44px] sm:min-h-[36px] bg-slate-800 border border-slate-700 text-white text-xs rounded-lg px-2.5 py-1.5 font-semibold focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              <option value="date_desc">Plus récents</option>
              <option value="date_asc">Plus anciens</option>
              <option value="amount_desc">Montant décroissant</option>
              <option value="amount_asc">Montant croissant</option>
              <option value="due_desc">Reste dû décroissant</option>
              <option value="ref_asc">Référence A → Z</option>
            </select>
          </div>
        </div>
      </div>

      {/* Bulk Selection Bar (Page vs All Filtered) */}
      {selectedPurchaseIds.length > 0 && (
        <div className="bg-blue-950/60 border border-blue-500/40 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-blue-100">
            <span className="font-bold tabular-nums">
              {selectedPurchaseIds.length} bon{selectedPurchaseIds.length > 1 ? "s d'achat sélectionnés" : " d'achat sélectionné"}
            </span>
            {isAllPageSelected &&
              filteredPurchases.length > purchasePagination.paginatedItems.length &&
              selectedPurchaseIds.length < filteredPurchases.length && (
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  className="px-2.5 py-1 min-h-[44px] sm:min-h-[28px] bg-blue-600/30 hover:bg-blue-600/50 text-blue-200 rounded-lg border border-blue-400/40 font-semibold transition-colors cursor-pointer"
                >
                  Sélectionner tous les {filteredPurchases.length} bons filtrés
                </button>
              )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDirectExportSelectedCSV}
              className="flex items-center space-x-1.5 px-3 min-h-[44px] sm:min-h-[32px] bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="tabular-nums">Exporter sélection CSV ({selectedPurchaseIds.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setExportSelectedOnly(true);
                setShowCsvExportModal(true);
              }}
              className="flex items-center space-x-1.5 px-3 min-h-[44px] sm:min-h-[32px] bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-lg border border-slate-700 transition-colors cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5 text-blue-400" />
              <span>Options CSV sélection</span>
            </button>

            <button
              type="button"
              onClick={handleClearSelection}
              className="px-3 min-h-[44px] sm:min-h-[32px] bg-slate-800/80 hover:bg-slate-700 text-slate-300 font-semibold rounded-lg border border-slate-700 transition-colors cursor-pointer"
            >
              Tout désélectionner
            </button>
          </div>
        </div>
      )}

      {/* Purchases Table */}
      <div
        ref={purchasePagination.tableTopRef}
        className="scroll-mt-4 bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-sm"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[880px]">
          <thead className="bg-slate-950 border-b border-slate-800 uppercase text-[10px] font-bold text-slate-400">
            <tr>
              <th className="p-3 w-10 text-center">
                <button
                  type="button"
                  onClick={handleToggleSelectPage}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px] text-slate-300 hover:text-white cursor-pointer"
                  aria-label={
                    isAllPageSelected
                      ? 'Désélectionner les achats de cette page'
                      : 'Sélectionner les achats de cette page'
                  }
                  title={
                    isAllPageSelected
                      ? 'Désélectionner la page courante'
                      : 'Sélectionner la page courante'
                  }
                >
                  {isAllPageSelected ? (
                    <CheckSquare className="w-4 h-4 text-blue-400" />
                  ) : isSomePageSelected ? (
                    <CheckSquare className="w-4 h-4 text-blue-400/60" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500" />
                  )}
                </button>
              </th>
              <th className="p-3">Référence Achat</th>
              <th className="p-3">Fournisseur</th>
              <th className="p-3">Emplacement</th>
              <th className="p-3">Date & Échéance</th>
              <th className="p-3 text-right">Total Achat</th>
              <th className="p-3 text-right">Payé / Reste Dû</th>
              <th className="p-3 text-center">Réception</th>
              <th className="p-3 text-center">Paiement</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {purchasePagination.totalItems === 0 ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-500">
                  Aucun bon d'achat trouvé avec les filtres actuels.
                </td>
              </tr>
            ) : (
              purchasePagination.paginatedItems.map((p) => {
                const supplier = state.contacts.find((c) => c.id === p.supplierId);
                const location = state.locations.find((l) => l.id === p.locationId);
                const isSelected = selectedIdSet.has(p.id);

                return (
                  <tr
                    key={p.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-blue-950/30 hover:bg-blue-950/45' : 'hover:bg-slate-800/50'
                    }`}
                  >
                    <td className="p-2 sm:p-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleSelectRow(p.id)}
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px] text-slate-300 hover:text-white cursor-pointer"
                        aria-label={`Sélectionner le bon ${p.referenceNo}`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-blue-400" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-500" />
                        )}
                      </button>
                    </td>

                    <td className="p-3 font-bold text-slate-100 font-mono whitespace-nowrap">
                      {p.referenceNo}
                    </td>

                    <td className="p-3 font-semibold text-slate-200">
                      {supplier ? supplier.name : 'Fournisseur Inconnu'}
                    </td>

                    <td className="p-3 text-slate-300 whitespace-nowrap">
                      {location ? location.name : 'Tous'}
                    </td>

                    <td className="p-3 whitespace-nowrap tabular-nums">
                      <div className="text-slate-200 font-semibold">{p.purchaseDate}</div>
                      <div className="text-[10px] text-amber-400 font-medium">
                        Échéance: {p.paymentDueDate}
                      </div>
                    </td>

                    <td className="p-3 text-right font-extrabold text-white whitespace-nowrap tabular-nums">
                      {p.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                    </td>

                    <td className="p-3 text-right whitespace-nowrap tabular-nums">
                      <div className="text-emerald-400 font-bold">
                        Payé: {p.paidAmount.toLocaleString('fr-FR')}
                      </div>
                      {p.dueAmount > 0 && (
                        <div className="text-rose-400 font-extrabold text-[11px]">
                          Dû: {p.dueAmount.toLocaleString('fr-FR')}
                        </div>
                      )}
                    </td>

                    <td className="p-3 text-center whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          p.status === 'received'
                            ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
                            : p.status === 'ordered'
                            ? 'bg-blue-950 text-blue-300 border-blue-800'
                            : 'bg-amber-950 text-amber-300 border-amber-800'
                        }`}
                      >
                        {p.status === 'received'
                          ? 'Reçu'
                          : p.status === 'ordered'
                          ? 'Commandé'
                          : 'En attente'}
                      </span>
                    </td>

                    <td className="p-3 text-center whitespace-nowrap">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase ${
                          p.paymentStatus === 'paid'
                            ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                            : p.paymentStatus === 'partial'
                            ? 'bg-amber-950 text-amber-300 border border-amber-800'
                            : 'bg-rose-950 text-rose-300 border border-rose-800'
                        }`}
                      >
                        {p.paymentStatus === 'paid'
                          ? 'Payé'
                          : p.paymentStatus === 'partial'
                          ? 'Partiel'
                          : 'En Attente'}
                      </span>
                    </td>

                    <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                      {canManagePurchases && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(p)}
                            className="px-2.5 py-1.5 min-h-[44px] sm:min-h-[30px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 text-xs font-semibold inline-flex items-center space-x-1 cursor-pointer"
                            aria-label={`Modifier le bon ${p.referenceNo}`}
                            title="Modifier le Bon d'Achat"
                          >
                            <Edit2 className="w-3.5 h-3.5 text-blue-400" />
                            <span>Modifier</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingPurchase(p)}
                            className="px-2.5 py-1.5 min-h-[44px] sm:min-h-[30px] bg-slate-800 hover:bg-rose-950/80 text-rose-400 hover:text-rose-300 rounded-lg border border-slate-700 hover:border-rose-800 text-xs font-semibold inline-flex items-center space-x-1 transition-colors cursor-pointer"
                            aria-label={`Supprimer le bon ${p.referenceNo}`}
                            title="Supprimer le Bon d'Achat"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Supprimer</span>
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          </table>
        </div>

        <Pagination
          currentPage={purchasePagination.currentPage}
          totalPages={purchasePagination.totalPages}
          totalItems={purchasePagination.totalItems}
          pageSize={purchasePagination.pageSize}
          pageSizeOptions={purchasePagination.pageSizeOptions}
          startIndex={purchasePagination.startIndex}
          endIndex={purchasePagination.endIndex}
          pageNumbers={purchasePagination.pageNumbers}
          onPageChange={purchasePagination.goToPage}
          onPageSizeChange={purchasePagination.changePageSize}
          itemLabel="bon d'achat"
          itemLabelPlural="bons d'achat"
          accentColor="blue"
        />
      </div>

      {/* ADD PURCHASE MODAL */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl p-4 sm:p-6 w-full max-w-3xl shadow-2xl space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-base text-white">Saisie d'un Bon d'Achat</h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePurchase} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Fournisseur *</label>
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2 font-bold"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.companyName || 'Indépendant'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Emplacement de Réception *
                  </label>
                  <select
                    value={locationId}
                    onChange={(e) => setLocationId(e.target.value)}
                    disabled={Boolean(allowedLocationIds && authorizedLocations.length <= 1)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2 font-bold disabled:opacity-75"
                  >
                    {authorizedLocations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Date d'Achat</label>
                  <input
                    type="date"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2 font-bold"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Date d'Échéance de Paiement *
                  </label>
                  <input
                    type="date"
                    value={paymentDueDate}
                    onChange={(e) => setPaymentDueDate(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-amber-300 rounded-lg p-2 font-bold"
                  />
                </div>
              </div>

              {/* Add Item Row */}
              <div className="p-3 bg-slate-800/80 rounded-xl border border-slate-700 space-y-2">
                <div className="font-bold text-white text-xs">Ajouter des Articles à l'Achat</div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <div className="sm:col-span-2 relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      value={productSearchQuery}
                      onFocus={() => setShowProductDropdown(true)}
                      onBlur={() => setTimeout(() => setShowProductDropdown(false), 150)}
                      onChange={(e) => {
                        setProductSearchQuery(e.target.value);
                        setSelectedProductId('');
                        setShowProductDropdown(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setShowProductDropdown(false);
                        } else if (e.key === 'Enter' && showProductDropdown && filteredAvailableProducts.length > 0 && !selectedProductId) {
                          e.preventDefault();
                          handleSelectProduct(filteredAvailableProducts[0]);
                        }
                      }}
                      placeholder="Rechercher un produit (nom, SKU, code-barres)..."
                      aria-label="Rechercher un produit"
                      className="w-full bg-slate-900 border border-slate-700 text-white rounded pl-8 pr-7 py-1.5 text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    {productSearchQuery && (
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setProductSearchQuery('');
                          setSelectedProductId('');
                          setShowProductDropdown(true);
                        }}
                        aria-label="Effacer la recherche"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {showProductDropdown && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl max-h-48 overflow-y-auto z-50 divide-y divide-slate-800">
                        {filteredAvailableProducts.length === 0 ? (
                          <div className="px-3 py-2 text-[11px] text-slate-400">
                            Aucun produit trouvé.
                          </div>
                        ) : (
                          filteredAvailableProducts.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleSelectProduct(p);
                              }}
                              className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 hover:bg-slate-800 transition-colors ${
                                selectedProductId === p.id ? 'bg-blue-600/20 text-blue-300' : 'text-slate-200'
                              }`}
                            >
                              <span className="truncate font-semibold">
                                {p.name}{' '}
                                <span className="text-slate-400 font-normal">({p.sku})</span>
                              </span>
                              <span className="text-[11px] text-emerald-400 font-bold shrink-0">
                                {p.purchasePrice.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <div>
                    <input
                      type="number"
                      min="1"
                      value={itemQty}
                      onChange={(e) => setItemQty(Number(e.target.value))}
                      placeholder="Qté"
                      className="w-full bg-slate-900 border border-slate-700 text-white rounded p-1.5 font-bold"
                    />
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="w-full py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded"
                    >
                      + Ajouter
                    </button>
                  </div>
                </div>
              </div>

              {/* Items List */}
              <div className="space-y-1 max-h-[150px] overflow-y-auto">
                {purchaseItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-2 bg-slate-800 rounded border border-slate-700 flex items-center justify-between"
                  >
                    <div>
                      <span className="font-bold text-white">{item.productName}</span>
                      <span className="text-[10px] text-slate-400 ml-2">
                        Qté: {item.quantity} x {item.unitPrice.toLocaleString('fr-FR')} FCFA
                      </span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="font-bold text-emerald-400">
                        {item.subtotal.toLocaleString('fr-FR')} FCFA
                      </span>
                      <button onClick={() => removeItem(idx)} className="text-rose-400">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Totals & Paid Amount */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800 font-bold">
                <div>
                  <span className="text-slate-400 block text-[10px]">Total Articles:</span>
                  <span className="text-white text-sm">{subtotalItems.toLocaleString('fr-FR')}</span>
                </div>
                <div>
                  <label className="text-slate-400 block text-[10px]">Acompte Payé:</label>
                  <input
                    type="number"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(Number(e.target.value))}
                    className="w-full bg-slate-800 border border-slate-700 text-emerald-400 rounded p-1 font-bold text-xs"
                  />
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px]">Reste Dû:</span>
                  <span className="text-rose-400 text-sm">{dueAmount.toLocaleString('fr-FR')}</span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block text-[10px]">Total Net:</span>
                  <span className="text-lg text-emerald-400 font-black">
                    {grandTotal.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                  </span>
                </div>
              </div>

              <div className="pt-2 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-slate-800 text-slate-300 rounded-lg font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={purchaseItems.length === 0}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold disabled:opacity-50"
                >
                  Enregistrer l'Achat
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT PURCHASE MODAL */}
      {editingPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl p-4 sm:p-6 w-full max-w-2xl shadow-2xl space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-2">
                <Edit2 className="w-5 h-5 text-blue-400" />
                <h3 className="font-bold text-base text-white">
                  Modifier le Bon d'Achat ({editingPurchase.referenceNo})
                </h3>
              </div>
              <button onClick={() => setEditingPurchase(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Réf Achat</label>
                  <input
                    type="text"
                    required
                    value={editRefNo}
                    onChange={(e) => setEditRefNo(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Fournisseur</label>
                  <select
                    value={editSupplierId}
                    onChange={(e) => setEditSupplierId(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2 font-bold"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.companyName || 'Indépendant'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Magasin / Emplacement</label>
                  <select
                    value={editLocationId}
                    onChange={(e) => setEditLocationId(e.target.value)}
                    disabled={Boolean(allowedLocationIds && authorizedLocations.length <= 1)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2 font-bold disabled:opacity-75"
                  >
                    {authorizedLocations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Date d'Achat</label>
                  <input
                    type="date"
                    required
                    value={editPurchaseDate}
                    onChange={(e) => setEditPurchaseDate(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Échéance de Paiement</label>
                  <input
                    type="date"
                    required
                    value={editPaymentDueDate}
                    onChange={(e) => setEditPaymentDueDate(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-amber-300 rounded-lg p-2 font-bold"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Statut Réception</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as PurchaseStatus)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded-lg p-2 font-bold"
                  >
                    <option value="received">Reçu (Stock incrémenté)</option>
                    <option value="pending">En attente de réception</option>
                    <option value="ordered">Commandé</option>
                  </select>
                </div>
              </div>

              {/* Items in edit */}
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-2">
                <div className="font-bold text-slate-300">Articles du bon d'achat ({editItems.length}) :</div>
                <div className="max-h-40 overflow-y-auto space-y-2">
                  {editItems.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-slate-900 p-2 rounded border border-slate-800 text-xs">
                      <div>
                        <div className="font-bold text-white">{it.productName}</div>
                        <div className="text-slate-400 text-[11px]">
                          {it.quantity} × {it.unitPrice.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                        </div>
                      </div>
                      <div className="flex items-center space-x-2">
                        <span className="font-mono font-bold text-emerald-400">
                          {it.subtotal.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                        </span>
                        {editItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeEditItem(idx)}
                            className="text-rose-400 hover:text-rose-300 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totals & paid amount */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800 items-center">
                <div>
                  <label className="block text-slate-400 text-[10px]">Remise ({currentBusiness.currencySymbol})</label>
                  <input
                    type="number"
                    min="0"
                    value={editDiscountAmount}
                    onChange={(e) => setEditDiscountAmount(Number(e.target.value))}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded p-1 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 text-[10px]">Montant Payé ({currentBusiness.currencySymbol})</label>
                  <input
                    type="number"
                    min="0"
                    value={editPaidAmount}
                    onChange={(e) => setEditPaidAmount(Number(e.target.value))}
                    className="w-full bg-slate-800 border border-slate-700 text-emerald-400 rounded p-1 font-bold text-xs"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 text-[10px]">Notes</label>
                  <input
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 text-white rounded p-1 text-xs"
                    placeholder="Notes..."
                  />
                </div>
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingPurchase(null)}
                  className="px-4 py-2 bg-slate-800 text-slate-300 rounded-lg font-semibold hover:bg-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold shadow-md shadow-blue-950"
                >
                  Enregistrer les modifications
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRM MODAL */}
      {deletingPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4">
          <div className="bg-slate-900 border border-rose-900/50 text-white rounded-2xl p-6 w-full max-w-md shadow-2xl space-y-4">
            <div className="flex items-center space-x-3 text-rose-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="font-bold text-base text-white">Supprimer le Bon d'Achat ?</h3>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Êtes-vous sûr de vouloir supprimer l'achat <span className="font-bold text-white font-mono">{deletingPurchase.referenceNo}</span> d'un montant total de{' '}
              <span className="font-bold text-emerald-400">{deletingPurchase.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}</span> ?
              {deletingPurchase.status === 'received' && (
                <span className="block mt-2 text-amber-300 font-semibold bg-amber-950/40 p-2 rounded-lg border border-amber-900/50">
                  ℹ️ Les stocks ajoutés lors de la réception seront automatiquement déduits pour conserver l'exactitude de l'inventaire.
                </span>
              )}
            </p>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingPurchase(null)}
                className="px-4 py-2 bg-slate-800 text-slate-300 rounded-lg font-semibold hover:bg-slate-700 text-xs"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-bold text-xs shadow-md shadow-rose-950"
              >
                Confirmer la Suppression
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CSV IMPORT & EXPORT MODALS */}
      <PurchaseCsvImportModal
        isOpen={showCsvImportModal}
        onClose={() => setShowCsvImportModal(false)}
        onSuccess={() => triggerToast('Importation CSV des achats et approvisionnements terminée.')}
      />

      <PurchaseCsvExportModal
        isOpen={showCsvExportModal}
        onClose={() => {
          setShowCsvExportModal(false);
          setExportSelectedOnly(false);
        }}
        initialLocationId={locationFilter}
        initialSearchQuery={searchQuery}
        initialStatusFilter={statusFilter}
        initialPaymentStatusFilter={paymentStatusFilter}
        selectedPurchaseIds={
          exportSelectedOnly && selectedPurchaseIds.length > 0 ? selectedPurchaseIds : undefined
        }
      />

      {/* ACTION TOAST */}
      {actionToast && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-6 z-50 flex items-center justify-between sm:justify-start space-x-3 bg-emerald-950 border border-emerald-500 text-white px-4 py-3 rounded-xl shadow-2xl">
          <div className="flex items-center space-x-2.5 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span className="text-xs font-semibold truncate">{actionToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionToast(null)}
            className="text-emerald-300 hover:text-white ml-2 p-1 cursor-pointer shrink-0"
            aria-label="Fermer la notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

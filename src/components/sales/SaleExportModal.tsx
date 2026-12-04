import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Building2,
  Users,
  Calendar,
  Search,
  UserCheck,
  CheckCircle2,
  Loader2,
  Package,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import {
  buildSaleExportPreview,
  exportSalesFile,
  isWalkInCustomer,
} from '../../lib/saleImportExport';

interface SaleExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  allowedLocationIds?: string[];
  initialStartDate?: string;
  initialEndDate?: string;
  initialStatusFilter?: 'all' | 'final' | 'quotation';
  initialLocationId?: string;
  initialCustomerFilter?: string;
  initialSellerFilter?: string;
  initialSearchQuery?: string;
  selectedSaleIds?: string[];
  onExportSuccess?: (message: string) => void;
}

export const SaleExportModal: React.FC<SaleExportModalProps> = ({
  isOpen,
  onClose,
  allowedLocationIds,
  initialStartDate = '',
  initialEndDate = '',
  initialStatusFilter = 'all',
  initialLocationId = 'all',
  initialCustomerFilter = 'all',
  initialSellerFilter = 'all',
  initialSearchQuery = '',
  selectedSaleIds = [],
  onExportSuccess,
}) => {
  const { state, currentBusiness } = useERP();

  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [csvDelimiter, setCsvDelimiter] = useState<';' | ','>(';');
  const [includeLineItems, setIncludeLineItems] = useState<boolean>(true);
  const [useCheckedSelectionOnly, setUseCheckedSelectionOnly] = useState<boolean>(false);

  const [startDate, setStartDate] = useState<string>(initialStartDate);
  const [endDate, setEndDate] = useState<string>(initialEndDate);
  const [statusFilter, setStatusFilter] = useState<'all' | 'final' | 'quotation'>(initialStatusFilter);
  const [locationId, setLocationId] = useState<string>(initialLocationId);
  const [customerFilter, setCustomerFilter] = useState<string>(initialCustomerFilter);
  const [sellerFilter, setSellerFilter] = useState<string>(initialSellerFilter);
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);
  const [customFilename, setCustomFilename] = useState<string>('');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const isStoreRestricted = Boolean(
    allowedLocationIds && allowedLocationIds.length > 0 && !allowedLocationIds.includes('all')
  );

  const authorizedLocations = useMemo(() => {
    const allBizLocs = state.locations.filter((l) => l.businessId === currentBusiness.id);
    if (!isStoreRestricted || !allowedLocationIds) return allBizLocs;
    const set = new Set(allowedLocationIds);
    return allBizLocs.filter((l) => set.has(l.id));
  }, [state.locations, currentBusiness.id, isStoreRestricted, allowedLocationIds]);

  const businessCustomers = useMemo(
    () =>
      state.contacts.filter(
        (c) =>
          c.businessId === currentBusiness.id &&
          (c.type === 'customer' || c.type === 'both')
      ),
    [state.contacts, currentBusiness.id]
  );

  const businessSellers = useMemo(
    () => state.users.filter((u) => u.businessId === currentBusiness.id),
    [state.users, currentBusiness.id]
  );

  const businessSales = useMemo(
    () => state.sales.filter((s) => s.businessId === currentBusiness.id),
    [state.sales, currentBusiness.id]
  );

  const businessProducts = useMemo(
    () => state.products.filter((p) => p.businessId === currentBusiness.id),
    [state.products, currentBusiness.id]
  );

  useEffect(() => {
    if (!isOpen) return;
    const todayStr = new Date().toISOString().split('T')[0];
    setStartDate(initialStartDate || '');
    setEndDate(initialEndDate || '');
    setStatusFilter(initialStatusFilter || 'all');
    if (isStoreRestricted && authorizedLocations.length === 1) {
      setLocationId(authorizedLocations[0].id);
    } else {
      setLocationId(initialLocationId || 'all');
    }
    setCustomerFilter(initialCustomerFilter || 'all');
    setSellerFilter(initialSellerFilter || 'all');
    setSearchQuery(initialSearchQuery || '');
    setUseCheckedSelectionOnly(selectedSaleIds.length > 0);
    setCustomFilename(`ventes_devis_${todayStr}`);
    setExportMessage(null);
  }, [
    isOpen,
    initialStartDate,
    initialEndDate,
    initialStatusFilter,
    initialLocationId,
    initialCustomerFilter,
    initialSellerFilter,
    initialSearchQuery,
    selectedSaleIds.length,
    isStoreRestricted,
    authorizedLocations,
  ]);

  const preview = useMemo(() => {
    return buildSaleExportPreview(
      businessSales,
      state.contacts,
      authorizedLocations,
      businessSellers,
      businessProducts,
      {
        saleIds: useCheckedSelectionOnly && selectedSaleIds.length > 0 ? selectedSaleIds : undefined,
        locationId,
        allowedLocationIds,
        statusFilter,
        customerFilter,
        sellerFilter,
        startDate,
        endDate,
        searchQuery,
      }
    );
  }, [
    businessSales,
    state.contacts,
    authorizedLocations,
    businessSellers,
    businessProducts,
    useCheckedSelectionOnly,
    selectedSaleIds,
    locationId,
    allowedLocationIds,
    statusFilter,
    customerFilter,
    sellerFilter,
    startDate,
    endDate,
    searchQuery,
  ]);

  if (!isOpen) return null;

  const handleRunExport = () => {
    if (preview.filteredSales.length === 0) return;
    setIsExporting(true);
    setExportMessage(null);

    setTimeout(() => {
      try {
        const res = exportSalesFile(
          businessSales,
          state.contacts,
          authorizedLocations,
          businessSellers,
          businessProducts,
          {
            format,
            delimiter: csvDelimiter,
            includeLineItems,
            saleIds:
              useCheckedSelectionOnly && selectedSaleIds.length > 0 ? selectedSaleIds : undefined,
            locationId,
            allowedLocationIds,
            statusFilter,
            customerFilter,
            sellerFilter,
            startDate,
            endDate,
            searchQuery,
            currencySymbol: currentBusiness.currencySymbol,
            filename: customFilename,
          }
        );
        const msg = `Export réussi (${res.filename}) : ${res.documentCount} document(s) / ${res.rowCount} ligne(s).`;
        setExportMessage(msg);
        if (onExportSuccess) onExportSuccess(msg);
      } finally {
        setIsExporting(false);
      }
    }, 120);
  };

  const todayStr = new Date().toISOString().split('T')[0];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-2 sm:p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl w-full max-w-4xl shadow-2xl flex flex-col max-h-[92vh] my-auto">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800 shrink-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="p-2.5 bg-emerald-600/20 text-emerald-400 rounded-xl border border-emerald-500/30 shrink-0">
              <Download className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base sm:text-lg text-white truncate">
                Exporter les Ventes & Devis Provisoires
              </h3>
              <p className="text-xs text-slate-400">
                Export Excel (.xlsx) ou CSV tenant compte de tous vos filtres actifs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto text-xs flex-1">
          {exportMessage && (
            <div className="bg-emerald-950/60 border border-emerald-700/70 text-emerald-200 px-3.5 py-2.5 rounded-xl flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="font-semibold">{exportMessage}</span>
            </div>
          )}

          {selectedSaleIds.length > 0 && (
            <div className="bg-blue-950/40 border border-blue-800/60 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="font-semibold text-blue-200">
                {selectedSaleIds.length} document(s) coché(s) dans le tableau.
              </span>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setUseCheckedSelectionOnly(true)}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                    useCheckedSelectionOnly
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Exporter la sélection ({selectedSaleIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setUseCheckedSelectionOnly(false)}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                    !useCheckedSelectionOnly
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Exporter tous les résultats filtrés
                </button>
              </div>
            </div>
          )}

          {/* Filters Grid */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="flex items-center space-x-2 text-slate-300 font-bold uppercase tracking-wider text-[11px]">
              <Filter className="w-3.5 h-3.5 text-emerald-400" />
              <span>Critères & Filtres d’Export</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Calendar className="w-3 h-3" />
                  <span>Date début</span>
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Calendar className="w-3 h-3" />
                  <span>Date fin</span>
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1">Statut Document</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                >
                  <option value="all">Ventes validées & Devis provisoires</option>
                  <option value="final">Ventes validées uniquement</option>
                  <option value="quotation">Devis provisoires uniquement</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Building2 className="w-3 h-3" />
                  <span>Magasin</span>
                </label>
                <select
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  disabled={isStoreRestricted && authorizedLocations.length <= 1}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:opacity-70"
                >
                  {(!isStoreRestricted || authorizedLocations.length > 1) && (
                    <option value="all">
                      {isStoreRestricted ? 'Tous mes magasins autorisés' : 'Tous les magasins'}
                    </option>
                  )}
                  {authorizedLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} ({loc.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Users className="w-3 h-3" />
                  <span>Client</span>
                </label>
                <select
                  value={customerFilter}
                  onChange={(e) => setCustomerFilter(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                >
                  <option value="all">Tous les clients</option>
                  <option value="walkin">Particuliers (Client de Passage)</option>
                  <option value="pro">Clients professionnels / enregistrés</option>
                  {businessCustomers
                    .filter((c) => !isWalkInCustomer(c))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.companyName ? `(${c.companyName})` : ''}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <UserCheck className="w-3 h-3" />
                  <span>Vendeur / Utilisateur</span>
                </label>
                <select
                  value={sellerFilter}
                  onChange={(e) => setSellerFilter(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                >
                  <option value="all">Tous les vendeurs</option>
                  {businessSellers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Search className="w-3 h-3" />
                  <span>Recherche référence / N° document / client / article</span>
                </label>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ex: FAC-ABJ, DEV-, nom client, SKU..."
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Export Format & Options */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-slate-400 font-semibold mb-1.5">Format du fichier</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormat('xlsx')}
                    className={`flex items-center justify-center space-x-1.5 py-2.5 px-3 rounded-lg border font-bold transition-all ${
                      format === 'xlsx'
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormat('csv')}
                    className={`flex items-center justify-center space-x-1.5 py-2.5 px-3 rounded-lg border font-bold transition-all ${
                      format === 'csv'
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    <FileText className="w-4 h-4" />
                    <span>CSV (.csv)</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1.5">Niveau de détail</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setIncludeLineItems(true)}
                    className={`py-2.5 px-2.5 rounded-lg border font-bold transition-all flex items-center justify-center space-x-1 ${
                      includeLineItems
                        ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Avec articles</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIncludeLineItems(false)}
                    className={`py-2.5 px-2.5 rounded-lg border font-bold transition-all ${
                      !includeLineItems
                        ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>Synthèse doc.</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1.5">
                  Nom du fichier ({format === 'xlsx' ? '.xlsx' : '.csv'})
                </label>
                <input
                  type="text"
                  value={customFilename}
                  onChange={(e) => setCustomFilename(e.target.value)}
                  placeholder={`ventes_devis_${todayStr}`}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2.5 font-mono text-xs focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {format === 'csv' && (
              <div className="flex items-center space-x-3 pt-1">
                <span className="text-slate-400 font-semibold">Séparateur CSV :</span>
                <button
                  type="button"
                  onClick={() => setCsvDelimiter(';')}
                  className={`px-2.5 py-1 rounded-md font-bold ${
                    csvDelimiter === ';'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  Point-virgule (;) - Excel FR
                </button>
                <button
                  type="button"
                  onClick={() => setCsvDelimiter(',')}
                  className={`px-2.5 py-1 rounded-md font-bold ${
                    csvDelimiter === ','
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  Virgule (,) - Standard
                </button>
              </div>
            )}
          </div>

          {/* Live Summary KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase font-bold">Documents</div>
              <div className="text-lg font-black text-white mt-0.5 tabular-nums">
                {preview.filteredSales.length}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {preview.finalCount} vente(s) · {preview.quotationCount} devis
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase font-bold">Lignes exportées</div>
              <div className="text-lg font-black text-blue-400 mt-0.5 tabular-nums">
                {includeLineItems ? preview.lineRows.length : preview.summaryRows.length}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {preview.totalItemsQty} unité(s) au total
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase font-bold">Montant Total</div>
              <div className="text-lg font-black text-emerald-400 mt-0.5 tabular-nums">
                {preview.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Encaissé : {preview.totalPaid.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase font-bold">Reste Dû</div>
              <div className="text-lg font-black text-amber-300 mt-0.5 tabular-nums">
                {preview.totalDue.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {format === 'xlsx' && includeLineItems ? '2 onglets Excel générés' : '1 feuille exportée'}
              </div>
            </div>
          </div>

          {/* Mini Preview */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-900/70 border-b border-slate-800 flex items-center justify-between">
              <span className="font-bold text-slate-300 text-[11px]">
                Aperçu ({includeLineItems ? 'Détail des articles' : 'Synthèse par document'} — 6 premières lignes)
              </span>
              <span className="text-[10px] text-slate-400">
                Fichier : {(customFilename || `ventes_devis_${todayStr}`).replace(/\.(csv|xlsx)$/i, '')}.{format}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] min-w-[640px]">
                <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="p-2.5">N° Document</th>
                    <th className="p-2.5">Type</th>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Magasin</th>
                    <th className="p-2.5">Client</th>
                    <th className="p-2.5">Vendeur</th>
                    {includeLineItems && <th className="p-2.5">Article / Qté</th>}
                    <th className="p-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {preview.filteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={includeLineItems ? 8 : 7} className="p-6 text-center text-slate-500">
                        Aucune vente ou devis ne correspond aux filtres sélectionnés.
                      </td>
                    </tr>
                  ) : includeLineItems ? (
                    preview.lineRows.slice(0, 6).map((r, i) => (
                      <tr key={i} className="hover:bg-slate-900/50">
                        <td className="p-2.5 font-mono font-bold text-slate-200">{r.invoiceNo}</td>
                        <td className="p-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                              r.documentTypeLabel.includes('Devis')
                                ? 'bg-amber-950 text-amber-300 border border-amber-800'
                                : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                            }`}
                          >
                            {r.documentTypeLabel}
                          </span>
                        </td>
                        <td className="p-2.5 text-slate-300">{r.saleDate}</td>
                        <td className="p-2.5 text-slate-300">{r.locationName}</td>
                        <td className="p-2.5 text-slate-200">{r.customerName}</td>
                        <td className="p-2.5 text-slate-300">{r.sellerName}</td>
                        <td className="p-2.5 text-slate-200">
                          {r.productName} <span className="text-blue-400 font-bold">×{r.quantity}</span>
                        </td>
                        <td className="p-2.5 text-right font-bold text-emerald-400 tabular-nums">
                          {r.lineSubtotal.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                        </td>
                      </tr>
                    ))
                  ) : (
                    preview.summaryRows.slice(0, 6).map((r, i) => (
                      <tr key={i} className="hover:bg-slate-900/50">
                        <td className="p-2.5 font-mono font-bold text-slate-200">{r.invoiceNo}</td>
                        <td className="p-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                              r.documentTypeLabel.includes('Devis')
                                ? 'bg-amber-950 text-amber-300 border border-amber-800'
                                : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                            }`}
                          >
                            {r.documentTypeLabel}
                          </span>
                        </td>
                        <td className="p-2.5 text-slate-300">{r.saleDate}</td>
                        <td className="p-2.5 text-slate-300">{r.locationName}</td>
                        <td className="p-2.5 text-slate-200">{r.customerName}</td>
                        <td className="p-2.5 text-slate-300">{r.sellerName}</td>
                        <td className="p-2.5 text-right font-bold text-emerald-400 tabular-nums">
                          {r.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 p-4 border-t border-slate-800 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 min-h-[42px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-semibold text-xs transition-colors"
          >
            Fermer
          </button>
          <button
            type="button"
            disabled={preview.filteredSales.length === 0 || isExporting}
            onClick={handleRunExport}
            className="px-5 py-2.5 min-h-[42px] bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-xl font-bold text-xs flex items-center space-x-2 shadow-lg shadow-emerald-950/60 transition-all"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Génération en cours...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>
                  Télécharger l’Export ({format.toUpperCase()})
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

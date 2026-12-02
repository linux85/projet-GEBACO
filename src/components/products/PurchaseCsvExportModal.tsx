import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Download,
  FileText,
  Filter,
  Building2,
  CheckCircle2,
  ShoppingBag,
  Users,
  Calendar,
  Search,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import { PaymentStatus, PurchaseStatus } from '../../types';
import {
  buildPurchaseCSVExportRows,
  exportPurchasesToCSV,
} from '../../lib/purchaseCsv';

interface PurchaseCsvExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialLocationId?: string;
  initialSearchQuery?: string;
  initialStatusFilter?: 'all' | PurchaseStatus;
  initialPaymentStatusFilter?: 'all' | PaymentStatus;
  selectedPurchaseIds?: string[];
}

export const PurchaseCsvExportModal: React.FC<PurchaseCsvExportModalProps> = ({
  isOpen,
  onClose,
  initialLocationId,
  initialSearchQuery = '',
  initialStatusFilter = 'all',
  initialPaymentStatusFilter = 'all',
  selectedPurchaseIds,
}) => {
  const { state, currentBusiness } = useERP();

  const [csvDelimiter, setCsvDelimiter] = useState<';' | ','>(';');
  const [selectedLocationId, setSelectedLocationId] = useState<string>(
    initialLocationId || (state.currentLocationId === 'all' ? 'all' : state.currentLocationId)
  );
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PurchaseStatus>(initialStatusFilter);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | PaymentStatus>(
    initialPaymentStatusFilter
  );
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);
  const [customFilename, setCustomFilename] = useState<string>('');
  const [exportSuccessMessage, setExportSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (initialLocationId) setSelectedLocationId(initialLocationId);
      setSearchQuery(initialSearchQuery || '');
      setStatusFilter(initialStatusFilter || 'all');
      setPaymentStatusFilter(initialPaymentStatusFilter || 'all');
      setExportSuccessMessage(null);
    }
  }, [
    isOpen,
    initialLocationId,
    initialSearchQuery,
    initialStatusFilter,
    initialPaymentStatusFilter,
  ]);

  const businessPurchases = useMemo(
    () => state.purchases.filter((p) => p.businessId === currentBusiness.id),
    [state.purchases, currentBusiness.id]
  );

  const businessSuppliers = useMemo(
    () =>
      state.contacts.filter(
        (c) =>
          c.businessId === currentBusiness.id &&
          (c.type === 'supplier' || c.type === 'both')
      ),
    [state.contacts, currentBusiness.id]
  );

  const businessLocations = useMemo(
    () => state.locations.filter((l) => l.businessId === currentBusiness.id),
    [state.locations, currentBusiness.id]
  );

  const businessProducts = useMemo(
    () => state.products.filter((p) => p.businessId === currentBusiness.id),
    [state.products, currentBusiness.id]
  );

  const { rows: previewRows, filteredPurchases } = useMemo(() => {
    return buildPurchaseCSVExportRows(
      businessPurchases,
      state.contacts,
      businessProducts,
      businessLocations,
      {
        delimiter: csvDelimiter,
        purchaseIds: selectedPurchaseIds,
        locationId: selectedLocationId,
        supplierId: selectedSupplierId,
        statusFilter,
        paymentStatusFilter,
        startDate,
        endDate,
        searchQuery,
        currencySymbol: currentBusiness.currencySymbol,
      }
    );
  }, [
    businessPurchases,
    state.contacts,
    businessProducts,
    businessLocations,
    csvDelimiter,
    selectedPurchaseIds,
    selectedLocationId,
    selectedSupplierId,
    statusFilter,
    paymentStatusFilter,
    startDate,
    endDate,
    searchQuery,
    currentBusiness.currencySymbol,
  ]);

  const totalUnits = useMemo(
    () => previewRows.reduce((sum, r) => sum + r.quantity, 0),
    [previewRows]
  );
  const totalPurchaseAmount = useMemo(
    () => filteredPurchases.reduce((sum, p) => sum + (p.totalAmount || 0), 0),
    [filteredPurchases]
  );
  const totalDueAmount = useMemo(
    () => filteredPurchases.reduce((sum, p) => sum + (p.dueAmount || 0), 0),
    [filteredPurchases]
  );

  const handleExport = () => {
    const res = exportPurchasesToCSV(
      businessPurchases,
      state.contacts,
      businessProducts,
      businessLocations,
      {
        delimiter: csvDelimiter,
        purchaseIds: selectedPurchaseIds,
        locationId: selectedLocationId,
        supplierId: selectedSupplierId,
        statusFilter,
        paymentStatusFilter,
        startDate,
        endDate,
        searchQuery,
        currencySymbol: currentBusiness.currencySymbol,
        filename: customFilename.trim() || undefined,
      }
    );

    setExportSuccessMessage(
      `Fichier CSV exporté avec succès (${res.exportedOrders} bon(s) d'achat, ${res.exportedRows} ligne(s) d'articles).`
    );
    setTimeout(() => {
      setExportSuccessMessage(null);
    }, 4500);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xs">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-white">
        {/* HEADER */}
        <div className="p-4 sm:p-6 border-b border-slate-800 bg-slate-950 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="p-2.5 bg-blue-600/20 text-blue-400 rounded-2xl border border-blue-500/30 shrink-0">
              <FileText className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-white truncate">
                Exporter les Achats & Approvisionnements (CSV)
              </h2>
              <p className="text-xs text-slate-400">
                Exportez vos bons d'achat, fournisseurs, lignes d'articles et soldes vers un fichier CSV UTF-8.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors shrink-0"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* SUCCESS TOAST */}
        {exportSuccessMessage && (
          <div className="bg-emerald-950/90 border-b border-emerald-700/60 px-5 py-3 flex items-center justify-between text-xs text-emerald-200 font-semibold">
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{exportSuccessMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportSuccessMessage(null)}
              className="text-emerald-300 hover:text-white ml-2"
            >
              ✕
            </button>
          </div>
        )}

        {/* CONTENT */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Filters Grid */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-xs font-bold text-slate-300 uppercase tracking-wider">
                <Filter className="w-4 h-4 text-blue-400" />
                <span>Filtres & Paramètres CSV</span>
              </div>
              {selectedPurchaseIds && selectedPurchaseIds.length > 0 && (
                <span className="px-2.5 py-1 bg-indigo-950 text-indigo-200 border border-indigo-500/40 rounded-lg text-[11px] font-bold tabular-nums">
                  Export ciblé : {selectedPurchaseIds.length} bon{selectedPurchaseIds.length > 1 ? "s d'achat sélectionnés" : " d'achat sélectionné"}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Building2 className="w-3.5 h-3.5 text-blue-400" />
                  <span>Emplacement / Magasin</span>
                </label>
                <select
                  value={selectedLocationId}
                  onChange={(e) => setSelectedLocationId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">Tous les magasins</option>
                  {businessLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} ({loc.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Fournisseur</span>
                </label>
                <select
                  value={selectedSupplierId}
                  onChange={(e) => setSelectedSupplierId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">Tous les fournisseurs</option>
                  {businessSuppliers.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <ShoppingBag className="w-3.5 h-3.5 text-amber-400" />
                  <span>Statut de réception</span>
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">Tous les statuts</option>
                  <option value="received">Reçu (Stock incrémenté)</option>
                  <option value="pending">En attente</option>
                  <option value="ordered">Commandé</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>Date début</span>
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1 flex items-center space-x-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>Date fin</span>
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1">
                  Séparateur CSV
                </label>
                <select
                  value={csvDelimiter}
                  onChange={(e) => setCsvDelimiter(e.target.value as ';' | ',')}
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value=";">Point-virgule (;) — Excel FR (Recommandé)</option>
                  <option value=",">Virgule (,) — Standard International</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 font-semibold mb-1">
                  Statut de paiement
                </label>
                <select
                  value={paymentStatusFilter}
                  onChange={(e) => setPaymentStatusFilter(e.target.value as 'all' | PaymentStatus)}
                  className="w-full min-h-[44px] sm:min-h-[38px] bg-slate-900 border border-slate-700 text-white rounded-xl px-2.5 py-2 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">Tous les paiements</option>
                  <option value="paid">Payé</option>
                  <option value="partial">Partiel</option>
                  <option value="due">En attente / Dû</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 font-semibold mb-1">
                  Filtrer par référence, produit ou fournisseur
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Ex: ACH-, SKU, nom fournisseur..."
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-400 font-semibold mb-1">
                  Nom du fichier (optionnel)
                </label>
                <input
                  type="text"
                  value={customFilename}
                  onChange={(e) => setCustomFilename(e.target.value)}
                  placeholder="export_achats_approvisionnements"
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400 font-semibold">Bons d'achat</div>
              <div className="text-xl font-black text-white mt-0.5 tabular-nums">{filteredPurchases.length}</div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400 font-semibold">Lignes / Unités</div>
              <div className="text-xl font-black text-blue-400 mt-0.5 tabular-nums">
                {previewRows.length}{' '}
                <span className="text-xs font-semibold text-slate-400">({totalUnits} u)</span>
              </div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400 font-semibold">Total Achats</div>
              <div className="text-lg font-black text-emerald-400 mt-0.5 truncate tabular-nums">
                {totalPurchaseAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
              </div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400 font-semibold">Reste dû</div>
              <div className="text-lg font-black text-rose-400 mt-0.5 truncate tabular-nums">
                {totalDueAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
              </div>
            </div>
          </div>

          {/* Preview Table */}
          <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs font-bold text-slate-300">
              <span>Aperçu des lignes CSV ({previewRows.length})</span>
              <span className="text-[11px] text-slate-400 font-normal">
                100 premières lignes affichées
              </span>
            </div>
            <div className="overflow-x-auto max-h-60">
              <table className="w-full text-left text-xs min-w-[760px]">
                <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] font-bold sticky top-0">
                  <tr>
                    <th className="p-2.5">Réf Achat</th>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Fournisseur</th>
                    <th className="p-2.5">Magasin</th>
                    <th className="p-2.5">Produit (SKU)</th>
                    <th className="p-2.5 text-right">Qté</th>
                    <th className="p-2.5 text-right">P.U.</th>
                    <th className="p-2.5 text-right">Sous-total</th>
                    <th className="p-2.5 text-center">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {previewRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-slate-500">
                        Aucune donnée d'achat correspondant aux filtres sélectionnés.
                      </td>
                    </tr>
                  ) : (
                    previewRows.slice(0, 100).map((row, i) => (
                      <tr key={`${row.referenceNo}-${i}`} className="hover:bg-slate-900/60">
                        <td className="p-2.5 font-mono font-bold text-slate-100">
                          {row.referenceNo}
                        </td>
                        <td className="p-2.5 text-slate-300">{row.purchaseDate}</td>
                        <td className="p-2.5 text-slate-200">{row.supplierName}</td>
                        <td className="p-2.5 text-slate-300">{row.locationName}</td>
                        <td className="p-2.5">
                          <div className="font-semibold text-white">{row.productName}</div>
                          {row.productSku && (
                            <div className="text-[10px] text-slate-400 font-mono">
                              {row.productSku}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-bold text-blue-300">
                          {row.quantity}
                        </td>
                        <td className="p-2.5 text-right text-slate-300">
                          {row.unitPrice.toLocaleString('fr-FR')}
                        </td>
                        <td className="p-2.5 text-right font-bold text-emerald-400">
                          {row.itemSubtotal.toLocaleString('fr-FR')}
                        </td>
                        <td className="p-2.5 text-center">
                          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-bold">
                            {row.statusLabel}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* FOOTER */}
        <div className="p-4 sm:p-5 border-t border-slate-800 bg-slate-950 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-400">
            Encodage UTF-8 avec BOM compatible Microsoft Excel, LibreOffice et Google Sheets.
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[40px] bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition-colors"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={previewRows.length === 0}
              className="px-5 py-2 min-h-[40px] bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center space-x-2 shadow-lg shadow-blue-950 transition-all"
            >
              <Download className="w-4 h-4" />
              <span>Télécharger le CSV ({previewRows.length} lignes)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ArrowRight,
  ArrowLeft,
  X,
  Store,
  Layers,
  Sparkles,
  RefreshCw,
  Search,
  ShoppingBag,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import {
  autoDetectPurchaseMapping,
  generatePurchaseImportTemplate,
  GroupedPurchaseImportOrder,
  ParsedPurchaseImportLine,
  parsePurchaseCSVText,
  processAndValidatePurchaseRows,
  PurchaseImportFieldMapping,
} from '../../lib/purchaseCsv';

interface PurchaseCsvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

type ImportStep = 'upload' | 'mapping' | 'preview' | 'result';

const EMPTY_MAPPING: PurchaseImportFieldMapping = {
  referenceNo: '',
  purchaseDate: '',
  paymentDueDate: '',
  supplierName: '',
  locationName: '',
  productSku: '',
  productName: '',
  quantity: '',
  unitPrice: '',
  discountAmount: '',
  taxAmount: '',
  paidAmount: '',
  status: '',
  notes: '',
};

const MAPPING_FIELD_ROWS: {
  key: keyof PurchaseImportFieldMapping;
  label: string;
  hint: string;
  required?: boolean;
}[] = [
  { key: 'referenceNo', label: 'Référence Bon d’Achat', hint: 'Regroupe plusieurs lignes dans un même bon (ex: ACH-001)' },
  { key: 'productSku', label: 'SKU Produit', hint: 'Permet de lier ou créer l’article dans le catalogue' },
  { key: 'productName', label: 'Nom du Produit', hint: 'Requis si aucun SKU n’est fourni', required: true },
  { key: 'quantity', label: 'Quantité achetée', hint: 'Nombre d’unités approvisionnées (> 0)', required: true },
  { key: 'unitPrice', label: 'Prix Unitaire d’Achat', hint: 'Coût unitaire HT' },
  { key: 'supplierName', label: 'Fournisseur', hint: 'Créé automatiquement s’il n’existe pas encore' },
  { key: 'locationName', label: 'Emplacement / Magasin', hint: 'Sinon emplacement par défaut sélectionné ci-dessous' },
  { key: 'purchaseDate', label: 'Date d’Achat', hint: 'Format AAAA-MM-JJ ou JJ/MM/AAAA' },
  { key: 'paymentDueDate', label: 'Échéance de Paiement', hint: 'Pour suivi des alertes fournisseurs' },
  { key: 'status', label: 'Statut Réception', hint: 'Reçu (incrémente le stock), En attente, Commandé' },
  { key: 'paidAmount', label: 'Montant Payé / Acompte', hint: 'Calcule automatiquement le reste dû' },
  { key: 'discountAmount', label: 'Remise Globale', hint: 'Montant déduit du total du bon' },
  { key: 'taxAmount', label: 'Taxes / TVA', hint: 'Montant ajouté au total du bon' },
  { key: 'notes', label: 'Notes / Remarques', hint: 'Commentaire libre sur le bon d’achat' },
];

export const PurchaseCsvImportModal: React.FC<PurchaseCsvImportModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { state, currentBusiness, currentUser, isFirebaseAdmin, bulkImportPurchases } = useERP();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [currentStep, setCurrentStep] = useState<ImportStep>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileHeaders, setFileHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, any>[]>([]);
  const [fieldMapping, setFieldMapping] = useState<PurchaseImportFieldMapping>(EMPTY_MAPPING);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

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

  const businessLocations = useMemo(() => {
    const bizLocs = state.locations.filter((l) => l.businessId === currentBusiness.id);
    if (!allowedLocationIds) return bizLocs;
    const set = new Set(allowedLocationIds);
    return bizLocs.filter((l) => set.has(l.id));
  }, [state.locations, currentBusiness.id, allowedLocationIds]);

  const [defaultLocationId, setDefaultLocationId] = useState<string>(
    state.currentLocationId !== 'all' &&
      state.currentLocationId &&
      businessLocations.some((l) => l.id === state.currentLocationId)
      ? state.currentLocationId
      : businessLocations[0]?.id || ''
  );
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'create_unique' | 'overwrite'>('skip');
  const [autoCreateMissingProducts, setAutoCreateMissingProducts] = useState<boolean>(true);
  const [updateProductPurchasePrice, setUpdateProductPurchasePrice] = useState<boolean>(false);

  const [parsedLines, setParsedLines] = useState<ParsedPurchaseImportLine[]>([]);
  const [groupedOrders, setGroupedOrders] = useState<GroupedPurchaseImportOrder[]>([]);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'valid' | 'warnings' | 'errors'>('all');
  const [previewSearch, setPreviewSearch] = useState('');

  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importReport, setImportReport] = useState<{
    created: number;
    updated: number;
    skipped: number;
    itemsImported: number;
    productsCreated: number;
    suppliersCreated: number;
    totalAmount: number;
  } | null>(null);

  const handleFileChange = async (file: File) => {
    if (!file) return;
    setErrorBanner(null);
    setSelectedFile(file);
    setIsProcessingFile(true);

    try {
      const lowerName = file.name.toLowerCase();
      if (!lowerName.endsWith('.csv') && !lowerName.endsWith('.txt')) {
        setErrorBanner('Format non pris en charge. Veuillez importer un fichier CSV (.csv).');
        setIsProcessingFile(false);
        return;
      }

      const text = await file.text();
      const { headers, rows } = parsePurchaseCSVText(text);

      if (headers.length === 0 || rows.length === 0) {
        setErrorBanner('Le fichier CSV sélectionné est vide ou ne contient aucune ligne de données.');
        setIsProcessingFile(false);
        return;
      }

      setFileHeaders(headers);
      setRawRows(rows);
      setFieldMapping(autoDetectPurchaseMapping(headers));
      setCurrentStep('mapping');
    } catch (err: any) {
      setErrorBanner(
        `Erreur lors de la lecture du fichier CSV : ${err?.message || 'Format invalide'}`
      );
    } finally {
      setIsProcessingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      void handleFileChange(e.dataTransfer.files[0]);
    }
  };

  const handleProceedToPreview = () => {
    setErrorBanner(null);
    if (!fieldMapping.productName && !fieldMapping.productSku) {
      setErrorBanner(
        'Veuillez associer au moins la colonne « Nom du Produit » ou « SKU Produit ».'
      );
      return;
    }
    if (!fieldMapping.quantity) {
      setErrorBanner('Veuillez associer la colonne correspondant à la « Quantité achetée ».');
      return;
    }

    const businessProducts = state.products.filter((p) => p.businessId === currentBusiness.id);
    const businessSuppliers = state.contacts.filter(
      (c) =>
        c.businessId === currentBusiness.id &&
        (c.type === 'supplier' || c.type === 'both')
    );
    const businessPurchases = state.purchases.filter((p) => p.businessId === currentBusiness.id);

    const validated = processAndValidatePurchaseRows(
      rawRows,
      fieldMapping,
      businessProducts,
      businessSuppliers,
      businessLocations,
      businessPurchases,
      {
        defaultLocationId: defaultLocationId || businessLocations[0]?.id || 'loc-1',
        autoCreateMissingProducts,
      }
    );

    setParsedLines(validated.lines);
    setGroupedOrders(validated.groupedOrders);
    setCurrentStep('preview');
  };

  const handleExecuteImport = () => {
    setErrorBanner(null);
    if (groupedOrders.length === 0) {
      setErrorBanner('Aucun bon d’achat valide à importer.');
      return;
    }

    setIsImporting(true);
    try {
      const report = bulkImportPurchases(groupedOrders, {
        duplicateStrategy,
        autoCreateMissingProducts,
        updateProductPurchasePrice,
      });
      setImportReport(report);
      setCurrentStep('result');
      onSuccess?.();
    } catch (err: any) {
      setErrorBanner(
        `Une erreur est survenue lors de l'importation : ${err?.message || 'Erreur inconnue'}`
      );
    } finally {
      setIsImporting(false);
    }
  };

  const resetAll = () => {
    setCurrentStep('upload');
    setSelectedFile(null);
    setFileHeaders([]);
    setRawRows([]);
    setFieldMapping(EMPTY_MAPPING);
    setParsedLines([]);
    setGroupedOrders([]);
    setImportReport(null);
    setErrorBanner(null);
    setPreviewFilter('all');
    setPreviewSearch('');
  };

  const handleClose = () => {
    resetAll();
    onClose();
  };

  const filteredLines = useMemo(() => {
    return parsedLines.filter((line) => {
      if (previewFilter === 'valid' && (!line.isValid || line.warnings.length > 0)) return false;
      if (previewFilter === 'warnings' && (line.warnings.length === 0 || !line.isValid)) return false;
      if (previewFilter === 'errors' && line.isValid) return false;

      if (previewSearch.trim()) {
        const q = previewSearch.toLowerCase();
        return (
          line.referenceNo.toLowerCase().includes(q) ||
          line.productName.toLowerCase().includes(q) ||
          line.productSku.toLowerCase().includes(q) ||
          line.supplierName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [parsedLines, previewFilter, previewSearch]);

  const validLinesCount = parsedLines.filter((l) => l.isValid).length;
  const warningLinesCount = parsedLines.filter((l) => l.isValid && l.warnings.length > 0).length;
  const errorLinesCount = parsedLines.filter((l) => !l.isValid).length;
  const totalQtyToImport = groupedOrders.reduce(
    (sum, o) => sum + o.items.reduce((s, it) => s + it.quantity, 0),
    0
  );
  const totalAmountToImport = groupedOrders.reduce((sum, o) => sum + o.totalAmount, 0);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xs">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-white">
        {/* HEADER */}
        <div className="p-4 sm:p-6 border-b border-slate-800 bg-slate-950 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="p-2.5 bg-emerald-600/20 text-emerald-400 rounded-2xl border border-emerald-500/30 shrink-0">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-white truncate">
                Importer des Achats & Approvisionnements (CSV)
              </h2>
              <p className="text-xs text-slate-400">
                Importez vos bons de commande fournisseurs par CSV avec mise à jour automatique des stocks.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors shrink-0"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* STEPPER */}
        <div className="px-4 sm:px-6 py-3 bg-slate-950/60 border-b border-slate-800 flex items-center justify-between text-xs overflow-x-auto gap-2">
          {[
            { id: 'upload', num: 1, label: 'Fichier CSV' },
            { id: 'mapping', num: 2, label: 'Correspondance' },
            { id: 'preview', num: 3, label: 'Validation' },
            { id: 'result', num: 4, label: 'Confirmation' },
          ].map((step) => {
            const active = currentStep === step.id;
            return (
              <div
                key={step.id}
                className={`flex items-center space-x-2 px-3 py-1.5 rounded-xl font-bold whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40'
                    : 'text-slate-500'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${
                    active ? 'bg-emerald-500 text-slate-950 font-black' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {step.num}
                </span>
                <span>{step.label}</span>
              </div>
            );
          })}
        </div>

        {errorBanner && (
          <div className="mx-4 sm:mx-6 mt-4 p-3 rounded-xl bg-rose-950/70 border border-rose-700/70 text-rose-200 text-xs flex items-start space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
        )}

        {/* BODY */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {/* STEP 1: UPLOAD */}
          {currentStep === 'upload' && (
            <div className="space-y-5">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-700 hover:border-emerald-500/70 bg-slate-950/60 hover:bg-slate-950 rounded-2xl p-8 sm:p-10 text-center cursor-pointer transition-all space-y-3"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.txt,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileChange(file);
                    e.target.value = '';
                  }}
                />
                <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
                  {isProcessingFile ? (
                    <RefreshCw className="w-7 h-7 animate-spin" />
                  ) : (
                    <Upload className="w-7 h-7" />
                  )}
                </div>
                <div>
                  <div className="text-sm font-bold text-white">
                    Cliquez pour choisir un fichier CSV ou glissez-déposez ici
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Séparateurs supportés automatiquement : point-virgule (;), virgule (,) ou tabulation (UTF-8).
                  </p>
                </div>
                {selectedFile && (
                  <div className="inline-flex items-center space-x-2 px-3 py-1 bg-slate-800 rounded-lg text-xs text-emerald-300 font-semibold">
                    <FileText className="w-3.5 h-3.5" />
                    <span>{selectedFile.name}</span>
                  </div>
                )}
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-white flex items-center space-x-1.5">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    <span>Besoin d’un fichier modèle prêt à remplir ?</span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Les lignes partageant la même « Référence Achat » sont automatiquement regroupées dans un même bon d’approvisionnement.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => generatePurchaseImportTemplate(';')}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-blue-300 border border-slate-700 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Modèle CSV (;)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => generatePurchaseImportTemplate(',')}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Modèle (,)</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: MAPPING */}
          {currentStep === 'mapping' && (
            <div className="space-y-5 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-950 border border-slate-800 rounded-2xl p-4">
                <div>
                  <label className="block text-slate-300 font-bold mb-1.5 flex items-center space-x-1.5">
                    <Store className="w-3.5 h-3.5 text-blue-400" />
                    <span>Emplacement de réception par défaut</span>
                  </label>
                  <select
                    value={defaultLocationId}
                    onChange={(e) => setDefaultLocationId(e.target.value)}
                    disabled={Boolean(allowedLocationIds && businessLocations.length <= 1)}
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 font-semibold disabled:opacity-75"
                  >
                    {businessLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1.5 flex items-center space-x-1.5">
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    <span>Si une Référence Achat existe déjà</span>
                  </label>
                  <select
                    value={duplicateStrategy}
                    onChange={(e) => setDuplicateStrategy(e.target.value as any)}
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl p-2 font-semibold"
                  >
                    <option value="skip">Ignorer le bon déjà existant (Recommandé)</option>
                    <option value="create_unique">Créer un nouveau bon avec suffixe (-IMP)</option>
                    <option value="overwrite">Mettre à jour & réajuster le stock existant</option>
                  </select>
                </div>

                <label className="flex items-center space-x-2.5 text-slate-200 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateMissingProducts}
                    onChange={(e) => setAutoCreateMissingProducts(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-emerald-500"
                  />
                  <span>Créer automatiquement les produits absents du catalogue</span>
                </label>

                <label className="flex items-center space-x-2.5 text-slate-200 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={updateProductPurchasePrice}
                    onChange={(e) => setUpdateProductPurchasePrice(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-emerald-500"
                  />
                  <span>Mettre à jour le prix d’achat catalogue des produits existants</span>
                </label>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <span className="font-bold text-slate-200">
                    Correspondance des colonnes ({rawRows.length} lignes détectées)
                  </span>
                  <span className="text-[11px] text-emerald-400 font-semibold">
                    Détection automatique appliquée
                  </span>
                </div>
                <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
                  {MAPPING_FIELD_ROWS.map((field) => (
                    <div
                      key={field.key}
                      className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold text-white">
                          {field.label}{' '}
                          {field.required && <span className="text-rose-400">*</span>}
                        </div>
                        <div className="text-[11px] text-slate-400">{field.hint}</div>
                      </div>
                      <select
                        value={fieldMapping[field.key]}
                        onChange={(e) =>
                          setFieldMapping((prev) => ({
                            ...prev,
                            [field.key]: e.target.value,
                          }))
                        }
                        className="w-full sm:w-64 bg-slate-900 border border-slate-700 text-white rounded-xl p-2 font-semibold"
                      >
                        <option value="">-- Ignorer ce champ --</option>
                        {fileHeaders.map((header) => (
                          <option key={header} value={header}>
                            {header}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: PREVIEW */}
          {currentStep === 'preview' && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
                  <div className="text-[11px] text-slate-400">Bons d’achat valides</div>
                  <div className="text-lg font-black text-emerald-400">{groupedOrders.length}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
                  <div className="text-[11px] text-slate-400">Lignes / Unités</div>
                  <div className="text-lg font-black text-blue-400">
                    {validLinesCount} <span className="text-xs text-slate-400">({totalQtyToImport} u)</span>
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
                  <div className="text-[11px] text-slate-400">Avertissements / Erreurs</div>
                  <div className="text-lg font-black text-amber-400">
                    {warningLinesCount} /{' '}
                    <span className="text-rose-400">{errorLinesCount}</span>
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
                  <div className="text-[11px] text-slate-400">Montant Total Net</div>
                  <div className="text-base font-black text-white truncate">
                    {totalAmountToImport.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-950 p-3 rounded-xl border border-slate-800">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'all', label: `Toutes (${parsedLines.length})` },
                    { id: 'valid', label: `Valides (${validLinesCount - warningLinesCount})` },
                    { id: 'warnings', label: `Alertes (${warningLinesCount})` },
                    { id: 'errors', label: `Erreurs (${errorLinesCount})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewFilter(tab.id as any)}
                      className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                        previewFilter === tab.id
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={previewSearch}
                    onChange={(e) => setPreviewSearch(e.target.value)}
                    placeholder="Rechercher..."
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg pl-8 pr-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left text-xs min-w-[780px]">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] font-bold sticky top-0">
                      <tr>
                        <th className="p-2.5">Ligne</th>
                        <th className="p-2.5">Réf Achat</th>
                        <th className="p-2.5">Fournisseur</th>
                        <th className="p-2.5">Produit</th>
                        <th className="p-2.5 text-right">Qté</th>
                        <th className="p-2.5 text-right">P.U.</th>
                        <th className="p-2.5">Statut / Diagnostic</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {filteredLines.map((line) => (
                        <tr key={line.rowIndex} className="hover:bg-slate-900/50">
                          <td className="p-2.5 font-mono text-slate-400">#{line.rowIndex}</td>
                          <td className="p-2.5 font-mono font-bold text-white">
                            {line.referenceNo}
                          </td>
                          <td className="p-2.5 text-slate-200">{line.supplierName}</td>
                          <td className="p-2.5">
                            <div className="font-semibold text-white">{line.productName}</div>
                            {line.productSku && (
                              <div className="text-[10px] text-slate-400 font-mono">
                                {line.productSku}
                              </div>
                            )}
                          </td>
                          <td className="p-2.5 text-right font-bold text-blue-300">
                            {line.quantity}
                          </td>
                          <td className="p-2.5 text-right text-slate-300">
                            {line.unitPrice.toLocaleString('fr-FR')}
                          </td>
                          <td className="p-2.5">
                            {!line.isValid ? (
                              <div className="flex items-start space-x-1 text-rose-400 font-semibold">
                                <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{line.errors.join(' • ')}</span>
                              </div>
                            ) : line.warnings.length > 0 ? (
                              <div className="flex items-start space-x-1 text-amber-300">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{line.warnings.join(' • ')}</span>
                              </div>
                            ) : (
                              <div className="flex items-center space-x-1 text-emerald-400 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Prêt</span>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: RESULT */}
          {currentStep === 'result' && importReport && (
            <div className="py-6 text-center space-y-5">
              <div className="mx-auto w-16 h-16 rounded-2xl bg-emerald-600/20 text-emerald-400 border border-emerald-500/40 flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div>
                <h3 className="text-lg font-black text-white">
                  Importation des achats & approvisionnements terminée
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Les stocks des articles reçus et les soldes fournisseurs ont été mis à jour automatiquement.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-2xl mx-auto text-left">
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                  <div className="text-[11px] text-slate-400">Bons créés</div>
                  <div className="text-xl font-black text-emerald-400">{importReport.created}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                  <div className="text-[11px] text-slate-400">Bons mis à jour / ignorés</div>
                  <div className="text-xl font-black text-blue-400">
                    {importReport.updated}{' '}
                    <span className="text-xs text-slate-500">/ {importReport.skipped}</span>
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                  <div className="text-[11px] text-slate-400">Lignes importées</div>
                  <div className="text-xl font-black text-white">{importReport.itemsImported}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                  <div className="text-[11px] text-slate-400">Nouveaux produits créés</div>
                  <div className="text-xl font-black text-amber-400">
                    {importReport.productsCreated}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                  <div className="text-[11px] text-slate-400">Nouveaux fournisseurs</div>
                  <div className="text-xl font-black text-emerald-300">
                    {importReport.suppliersCreated}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                  <div className="text-[11px] text-slate-400">Volume financier importé</div>
                  <div className="text-base font-black text-white truncate">
                    {importReport.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="p-4 sm:p-5 border-t border-slate-800 bg-slate-950 flex flex-wrap items-center justify-between gap-3">
          {currentStep === 'upload' && (
            <button
              type="button"
              onClick={handleClose}
              className="ml-auto px-4 py-2 min-h-[40px] bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold"
            >
              Annuler
            </button>
          )}

          {currentStep === 'mapping' && (
            <>
              <button
                type="button"
                onClick={() => setCurrentStep('upload')}
                className="px-4 py-2 min-h-[40px] bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold flex items-center space-x-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Changer de fichier</span>
              </button>
              <button
                type="button"
                onClick={handleProceedToPreview}
                className="px-5 py-2 min-h-[40px] bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5"
              >
                <span>Aperçu & Validation</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {currentStep === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setCurrentStep('mapping')}
                className="px-4 py-2 min-h-[40px] bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold flex items-center space-x-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Modifier correspondance</span>
              </button>
              <button
                type="button"
                onClick={handleExecuteImport}
                disabled={isImporting || groupedOrders.length === 0}
                className="px-5 py-2 min-h-[40px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center space-x-2 shadow-lg shadow-emerald-950"
              >
                <Upload className="w-4 h-4" />
                <span>
                  {isImporting
                    ? 'Importation en cours...'
                    : `Importer ${groupedOrders.length} bon(s) d’achat`}
                </span>
              </button>
            </>
          )}

          {currentStep === 'result' && (
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={resetAll}
                className="px-4 py-2 min-h-[40px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold"
              >
                Importer un autre CSV
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="px-5 py-2 min-h-[40px] bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold"
              >
                Terminer
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ArrowRight,
  ArrowLeft,
  X,
  Store,
  Search,
  Loader2,
  ShieldCheck,
  Layers,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import {
  autoDetectSaleMapping,
  generateSaleImportTemplate,
  GroupedSaleImportDocument,
  ParsedSaleImportLine,
  parseSaleImportFile,
  processAndValidateSaleRows,
  SaleImportFieldMapping,
} from '../../lib/saleImportExport';

interface SaleImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  allowedLocationIds?: string[];
  onImportSuccess?: (summary: {
    created: number;
    salesCount: number;
    quotationsCount: number;
    stockMovementsCreated: number;
    totalAmount: number;
  }) => void;
}

type ImportStep = 'upload' | 'mapping' | 'preview' | 'result';

const EMPTY_MAPPING: SaleImportFieldMapping = {
  invoiceNo: '',
  documentType: '',
  saleDate: '',
  locationRef: '',
  customerRef: '',
  userRef: '',
  productRef: '',
  quantity: '',
  unitPrice: '',
  discountAmount: '',
  paymentMethod: '',
  paidAmount: '',
  notes: '',
};

const MAPPING_FIELDS: {
  key: keyof SaleImportFieldMapping;
  label: string;
  hint: string;
  required?: boolean;
}[] = [
  {
    key: 'invoiceNo',
    label: 'numero_document',
    hint: 'N° facture ou devis (regroupe plusieurs lignes sous un même document)',
    required: true,
  },
  {
    key: 'documentType',
    label: 'type_document',
    hint: 'VENTE (déduit stock + mouvement VENTE) ou DEVIS (stock intact)',
    required: true,
  },
  {
    key: 'saleDate',
    label: 'date_document',
    hint: 'Format AAAA-MM-JJ ou JJ/MM/AAAA',
    required: true,
  },
  {
    key: 'locationRef',
    label: 'id_magasin',
    hint: 'ID, Code magasin (ex: ABJ-PLT-01) ou Nom du magasin',
    required: true,
  },
  {
    key: 'productRef',
    label: 'reference_produit',
    hint: 'SKU, Code-barres, ID ou Nom exact du produit existant',
    required: true,
  },
  {
    key: 'quantity',
    label: 'quantite',
    hint: 'Quantité vendue/devisée (> 0). Stock contrôlé si VENTE',
    required: true,
  },
  {
    key: 'unitPrice',
    label: 'prix_unitaire',
    hint: 'Prix unitaire (>= 0). Si vide, utilise le prix catalogue',
  },
  {
    key: 'discountAmount',
    label: 'remise',
    hint: 'Remise sur la ligne (>= 0)',
  },
  {
    key: 'customerRef',
    label: 'id_client',
    hint: 'ID, Nom, Entreprise ou "Client de Passage"',
  },
  {
    key: 'userRef',
    label: 'id_utilisateur',
    hint: 'ID, Email ou Nom du vendeur',
  },
  {
    key: 'paymentMethod',
    label: 'mode_paiement',
    hint: 'cash, mobile_money, card, bank_transfer, check',
  },
  {
    key: 'paidAmount',
    label: 'montant_paye',
    hint: 'Montant encaissé (pour VENTE)',
  },
  {
    key: 'notes',
    label: 'notes',
    hint: 'Observations / commentaires',
  },
];

export const SaleImportModal: React.FC<SaleImportModalProps> = ({
  isOpen,
  onClose,
  allowedLocationIds,
  onImportSuccess,
}) => {
  const { state, currentBusiness, currentUser, bulkImportSales } = useERP();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<ImportStep>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileHeaders, setFileHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, any>[]>([]);
  const [mapping, setMapping] = useState<SaleImportFieldMapping>(EMPTY_MAPPING);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'create_unique'>('skip');
  const [allowFallbackLocation, setAllowFallbackLocation] = useState<boolean>(false);

  const isStoreRestricted = Boolean(
    allowedLocationIds && allowedLocationIds.length > 0 && !allowedLocationIds.includes('all')
  );

  const authorizedLocations = useMemo(() => {
    const allBizLocs = state.locations.filter((l) => l.businessId === currentBusiness.id);
    if (!isStoreRestricted || !allowedLocationIds) return allBizLocs;
    const set = new Set(allowedLocationIds);
    return allBizLocs.filter((l) => set.has(l.id));
  }, [state.locations, currentBusiness.id, isStoreRestricted, allowedLocationIds]);

  const [fallbackLocationId, setFallbackLocationId] = useState<string>(
    authorizedLocations[0]?.id || ''
  );

  const [parsedLines, setParsedLines] = useState<ParsedSaleImportLine[]>([]);
  const [groupedDocuments, setGroupedDocuments] = useState<GroupedSaleImportDocument[]>([]);
  const [previewMode, setPreviewMode] = useState<'lines' | 'documents'>('lines');
  const [lineFilter, setLineFilter] = useState<'all' | 'valid' | 'errors' | 'warnings'>('all');
  const [previewSearch, setPreviewSearch] = useState<string>('');

  const [isReadingFile, setIsReadingFile] = useState<boolean>(false);
  const [isExecutingImport, setIsExecutingImport] = useState<boolean>(false);
  const [importResult, setImportResult] = useState<{
    created: number;
    skipped: number;
    itemsImported: number;
    salesCount: number;
    quotationsCount: number;
    stockMovementsCreated: number;
    totalAmount: number;
    errors: string[];
  } | null>(null);

  const businessProducts = useMemo(
    () => state.products.filter((p) => p.businessId === currentBusiness.id),
    [state.products, currentBusiness.id]
  );

  const businessContacts = useMemo(
    () => state.contacts.filter((c) => c.businessId === currentBusiness.id),
    [state.contacts, currentBusiness.id]
  );

  const businessUsers = useMemo(
    () => state.users.filter((u) => u.businessId === currentBusiness.id),
    [state.users, currentBusiness.id]
  );

  const businessSales = useMemo(
    () => state.sales.filter((s) => s.businessId === currentBusiness.id),
    [state.sales, currentBusiness.id]
  );

  const resetModalState = () => {
    setStep('upload');
    setSelectedFile(null);
    setFileHeaders([]);
    setRawRows([]);
    setMapping(EMPTY_MAPPING);
    setErrorBanner(null);
    setParsedLines([]);
    setGroupedDocuments([]);
    setImportResult(null);
    setPreviewMode('lines');
    setLineFilter('all');
    setPreviewSearch('');
  };

  const handleClose = () => {
    resetModalState();
    onClose();
  };

  const handleFileUpload = async (file: File) => {
    if (!file) return;
    setErrorBanner(null);
    setSelectedFile(file);
    setIsReadingFile(true);

    try {
      const { headers, rows } = await parseSaleImportFile(file);
      if (headers.length === 0 || rows.length === 0) {
        setErrorBanner(
          'Le fichier sélectionné est vide ou ne contient aucune ligne de données exploitable.'
        );
        return;
      }
      setFileHeaders(headers);
      setRawRows(rows);
      setMapping(autoDetectSaleMapping(headers));
      if (!fallbackLocationId && authorizedLocations[0]) {
        setFallbackLocationId(authorizedLocations[0].id);
      }
      setStep('mapping');
    } catch (err: any) {
      setErrorBanner(err?.message || 'Impossible de lire ce fichier.');
    } finally {
      setIsReadingFile(false);
    }
  };

  const handleValidateAndPreview = () => {
    setErrorBanner(null);

    const missingRequired: string[] = [];
    if (!mapping.invoiceNo) missingRequired.push('numero_document');
    if (!mapping.documentType) missingRequired.push('type_document');
    if (!mapping.saleDate) missingRequired.push('date_document');
    if (!mapping.locationRef && !allowFallbackLocation) missingRequired.push('id_magasin');
    if (!mapping.productRef) missingRequired.push('reference_produit');
    if (!mapping.quantity) missingRequired.push('quantite');

    if (missingRequired.length > 0) {
      setErrorBanner(
        `Veuillez associer les colonnes obligatoires : ${missingRequired.join(', ')}.`
      );
      return;
    }

    const result = processAndValidateSaleRows(rawRows, mapping, {
      locations: state.locations.filter((l) => l.businessId === currentBusiness.id),
      allowedLocationIds,
      products: businessProducts,
      contacts: businessContacts,
      users: businessUsers,
      existingSales: businessSales,
      currentUser,
      fallbackLocationId,
      allowFallbackLocation,
    });

    setParsedLines(result.parsedLines);
    setGroupedDocuments(result.groupedDocuments);
    setPreviewMode(result.parsedLines.some((l) => !l.isValid) ? 'lines' : 'documents');
    setLineFilter(result.parsedLines.some((l) => !l.isValid) ? 'errors' : 'all');
    setStep('preview');
  };

  const stats = useMemo(() => {
    const validLines = parsedLines.filter((l) => l.isValid).length;
    const errorLines = parsedLines.filter((l) => !l.isValid).length;
    const warningLines = parsedLines.filter((l) => l.warnings.length > 0).length;

    const validDocs = groupedDocuments.filter((d) => {
      if (!d.isValid) return false;
      if (d.isDuplicate && duplicateStrategy === 'skip') return false;
      return true;
    });
    const validSalesDocs = validDocs.filter((d) => d.status === 'final').length;
    const validQuotesDocs = validDocs.filter((d) => d.status === 'quotation').length;
    const invalidDocs = groupedDocuments.filter((d) => !d.isValid).length;
    const duplicateSkipped = groupedDocuments.filter(
      (d) => d.isValid && d.isDuplicate && duplicateStrategy === 'skip'
    ).length;

    const totalNet = validDocs.reduce((acc, d) => acc + d.totalAmount, 0);

    return {
      totalLines: parsedLines.length,
      validLines,
      errorLines,
      warningLines,
      totalDocs: groupedDocuments.length,
      validDocsCount: validDocs.length,
      validSalesDocs,
      validQuotesDocs,
      invalidDocs,
      duplicateSkipped,
      totalNet,
    };
  }, [parsedLines, groupedDocuments, duplicateStrategy]);

  const filteredPreviewLines = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    return parsedLines.filter((l) => {
      if (lineFilter === 'valid' && !l.isValid) return false;
      if (lineFilter === 'errors' && l.isValid) return false;
      if (lineFilter === 'warnings' && l.warnings.length === 0) return false;
      if (q) {
        return (
          l.mapped.invoiceNo.toLowerCase().includes(q) ||
          l.mapped.productSku.toLowerCase().includes(q) ||
          l.mapped.productName.toLowerCase().includes(q) ||
          l.mapped.locationName.toLowerCase().includes(q) ||
          l.errors.some((e) => e.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [parsedLines, lineFilter, previewSearch]);

  const filteredPreviewDocs = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    return groupedDocuments.filter((d) => {
      if (lineFilter === 'valid' && !d.isValid) return false;
      if (lineFilter === 'errors' && d.isValid) return false;
      if (lineFilter === 'warnings' && d.warnings.length === 0) return false;
      if (q) {
        return (
          d.invoiceNo.toLowerCase().includes(q) ||
          d.locationName.toLowerCase().includes(q) ||
          d.customerName.toLowerCase().includes(q) ||
          d.errors.some((e) => e.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [groupedDocuments, lineFilter, previewSearch]);

  const handleConfirmImport = () => {
    const validDocsPayload = groupedDocuments
      .filter((d) => d.isValid && !(d.isDuplicate && duplicateStrategy === 'skip'))
      .map((d) => ({
        invoiceNo: d.invoiceNo,
        status: d.status,
        saleDate: d.saleDate,
        locationId: d.locationId,
        customerId: d.customerId,
        userId: d.userId,
        paymentMethod: d.paymentMethod,
        paidAmount: d.paidAmount,
        notes: d.notes,
        items: d.lines.map((l) => ({
          productId: l.mapped.productId,
          variationId: l.mapped.variationId,
          productName: l.mapped.productName,
          quantity: l.mapped.quantity,
          unitPrice: l.mapped.unitPrice,
          discountAmount: l.mapped.discountAmount,
          taxRate: l.mapped.taxRate,
        })),
      }));

    if (validDocsPayload.length === 0) return;

    setIsExecutingImport(true);
    setTimeout(() => {
      try {
        const res = bulkImportSales(validDocsPayload, { duplicateStrategy });
        setImportResult(res);
        setStep('result');
        if (onImportSuccess && res.created > 0) {
          onImportSuccess({
            created: res.created,
            salesCount: res.salesCount,
            quotationsCount: res.quotationsCount,
            stockMovementsCreated: res.stockMovementsCreated,
            totalAmount: res.totalAmount,
          });
        }
      } finally {
        setIsExecutingImport(false);
      }
    }, 150);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-2 sm:p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl w-full max-w-5xl shadow-2xl flex flex-col max-h-[94vh] my-auto">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800 shrink-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="p-2.5 bg-blue-600/20 text-blue-400 rounded-xl border border-blue-500/30 shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base sm:text-lg text-white truncate">
                Importer des Ventes & Devis Provisoires
              </h3>
              <p className="text-xs text-slate-400">
                Téléversement CSV ou Excel (.xlsx) avec validation de stock et traçabilité des mouvements.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-4 sm:px-6 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center space-x-2 overflow-x-auto text-[11px] font-bold shrink-0">
          {[
            { id: 'upload', label: '1. Fichier & Modèle' },
            { id: 'mapping', label: '2. Correspondance Colonnes' },
            { id: 'preview', label: '3. Validation & Stock' },
            { id: 'result', label: '4. Bilan Import' },
          ].map((s, idx) => {
            const active = step === s.id;
            return (
              <React.Fragment key={s.id}>
                <span
                  className={`px-3 py-1 rounded-lg whitespace-nowrap ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-900 text-slate-400 border border-slate-800'
                  }`}
                >
                  {s.label}
                </span>
                {idx < 3 && <ArrowRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />}
              </React.Fragment>
            );
          })}
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4 text-xs">
          {errorBanner && (
            <div className="bg-rose-950/60 border border-rose-700 text-rose-200 px-4 py-3 rounded-xl flex items-start space-x-2.5">
              <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="font-semibold">{errorBanner}</span>
            </div>
          )}

          {/* STEP 1: UPLOAD */}
          {step === 'upload' && (
            <div className="space-y-5">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-white flex items-center space-x-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                    <span>Télécharger un fichier modèle prêt à remplir</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Colonnes : <span className="font-mono text-slate-300">numero_document, type_document (VENTE/DEVIS), date_document, id_magasin, id_client, id_utilisateur, reference_produit, quantite, prix_unitaire, remise</span>.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      generateSaleImportTemplate('xlsx', {
                        locations: authorizedLocations,
                        products: businessProducts,
                        contacts: businessContacts,
                        currentUser,
                      })
                    }
                    className="px-3.5 py-2 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 rounded-lg font-bold flex items-center space-x-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Modèle Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      generateSaleImportTemplate('csv', {
                        locations: authorizedLocations,
                        products: businessProducts,
                        contacts: businessContacts,
                        currentUser,
                      })
                    }
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg font-bold flex items-center space-x-1.5 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Modèle CSV</span>
                  </button>
                </div>
              </div>

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleFileUpload(f);
                }}
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-700 hover:border-blue-500 bg-slate-950/70 rounded-2xl p-8 sm:p-10 text-center cursor-pointer transition-all"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileUpload(f);
                    e.target.value = '';
                  }}
                />
                {isReadingFile ? (
                  <div className="flex flex-col items-center space-y-2 text-blue-400">
                    <Loader2 className="w-10 h-10 animate-spin" />
                    <span className="font-bold text-sm">Analyse du fichier en cours...</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center space-y-3">
                    <div className="p-4 bg-blue-600/15 text-blue-400 rounded-2xl border border-blue-500/30">
                      <Upload className="w-8 h-8" />
                    </div>
                    <div>
                      <div className="text-sm font-bold text-white">
                        Cliquez pour sélectionner ou déposez votre fichier ici
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">
                        Formats acceptés : Excel (.xlsx, .xls) et CSV (.csv) — Encodage UTF-8
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-950 border border-slate-800 rounded-xl p-4 text-[11px]">
                <div className="flex items-start space-x-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-emerald-300">Règle VENTE (Statut définitif)</div>
                    <p className="text-slate-400 mt-0.5">
                      Vérifie le stock disponible en magasin avant validation, déduit le stock physique et génère automatiquement un mouvement de stock <span className="font-mono text-emerald-300">VENTE</span>.
                    </p>
                  </div>
                </div>
                <div className="flex items-start space-x-2.5">
                  <Layers className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-amber-300">Règle DEVIS (Provisoire)</div>
                    <p className="text-slate-400 mt-0.5">
                      Enregistre le devis dans l’historique sans jamais déduire le stock physique du magasin ni créer de sortie de stock.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: MAPPING */}
          {step === 'mapping' && (
            <div className="space-y-4">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-white">{selectedFile?.name}</span>
                  <span className="ml-2 text-slate-400">
                    ({rawRows.length} ligne(s) détectée(s), {fileHeaders.length} colonne(s))
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMapping(autoDetectSaleMapping(fileHeaders))}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-blue-300 rounded-lg font-bold text-[11px]"
                >
                  Ré-auto-détecter
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950 border border-slate-800 rounded-xl p-4">
                {MAPPING_FIELDS.map((field) => (
                  <div key={field.key} className="space-y-1">
                    <label className="flex items-center justify-between font-bold text-slate-200">
                      <span>
                        {field.label}{' '}
                        {field.required && <span className="text-rose-400">*</span>}
                      </span>
                      <span className="text-[10px] font-normal text-slate-400 truncate max-w-[230px]">
                        {field.hint}
                      </span>
                    </label>
                    <select
                      value={mapping[field.key]}
                      onChange={(e) =>
                        setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 text-xs font-semibold focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    >
                      <option value="">-- Non mappé --</option>
                      {fileHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950 border border-slate-800 rounded-xl p-4">
                <div>
                  <label className="block font-bold text-slate-300 mb-1.5">
                    Si un N° document existe déjà
                  </label>
                  <select
                    value={duplicateStrategy}
                    onChange={(e) => setDuplicateStrategy(e.target.value as any)}
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-semibold"
                  >
                    <option value="skip">Ignorer le document en doublon (Recommandé)</option>
                    <option value="create_unique">Créer avec un suffixe unique (-IMP-XXX)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center space-x-2 font-bold text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowFallbackLocation}
                      onChange={(e) => setAllowFallbackLocation(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-800 text-blue-600"
                    />
                    <span>Magasin par défaut si id_magasin vide</span>
                  </label>
                  <div className="flex items-center space-x-2">
                    <Store className="w-4 h-4 text-slate-400 shrink-0" />
                    <select
                      disabled={!allowFallbackLocation}
                      value={fallbackLocationId}
                      onChange={(e) => setFallbackLocationId(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-semibold disabled:opacity-50"
                    >
                      {authorizedLocations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name} ({loc.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: PREVIEW & LINE-BY-LINE ERROR REPORT */}
          {step === 'preview' && (
            <div className="space-y-4">
              {/* KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Lignes Valides</div>
                  <div className="text-lg font-black text-emerald-400 mt-0.5 tabular-nums">
                    {stats.validLines} <span className="text-xs text-slate-400">/ {stats.totalLines}</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {stats.warningLines} avertissement(s)
                  </div>
                </div>

                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Lignes en Erreur</div>
                  <div
                    className={`text-lg font-black mt-0.5 tabular-nums ${
                      stats.errorLines > 0 ? 'text-rose-400' : 'text-slate-300'
                    }`}
                  >
                    {stats.errorLines}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {stats.invalidDocs} document(s) bloqué(s)
                  </div>
                </div>

                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Documents Prêts</div>
                  <div className="text-lg font-black text-blue-400 mt-0.5 tabular-nums">
                    {stats.validDocsCount}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {stats.validSalesDocs} Vente(s) · {stats.validQuotesDocs} Devis
                  </div>
                </div>

                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Volume Net Prêt</div>
                  <div className="text-lg font-black text-white mt-0.5 tabular-nums">
                    {stats.totalNet.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {stats.duplicateSkipped > 0
                      ? `${stats.duplicateSkipped} doublon(s) ignoré(s)`
                      : 'Prêt pour validation atomique'}
                  </div>
                </div>
              </div>

              {/* Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-950 p-3 rounded-xl border border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('lines')}
                    className={`px-3 py-1.5 rounded-lg font-bold ${
                      previewMode === 'lines'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    Rapport ligne par ligne ({parsedLines.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('documents')}
                    className={`px-3 py-1.5 rounded-lg font-bold ${
                      previewMode === 'documents'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    Aperçu par document ({groupedDocuments.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={lineFilter}
                    onChange={(e) => setLineFilter(e.target.value as any)}
                    className="bg-slate-900 border border-slate-700 text-white rounded-lg px-2.5 py-1.5 font-semibold"
                  >
                    <option value="all">Tout afficher</option>
                    <option value="valid">Valides uniquement</option>
                    <option value="errors">Erreurs uniquement ({stats.errorLines})</option>
                    <option value="warnings">Avertissements ({stats.warningLines})</option>
                  </select>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={previewSearch}
                      onChange={(e) => setPreviewSearch(e.target.value)}
                      placeholder="Filtrer aperçu..."
                      className="bg-slate-900 border border-slate-700 text-white rounded-lg pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Table */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden max-h-[340px] overflow-y-auto">
                {previewMode === 'lines' ? (
                  <table className="w-full text-left text-[11px] min-w-[820px]">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] font-bold sticky top-0 z-10">
                      <tr>
                        <th className="p-2.5">Ligne</th>
                        <th className="p-2.5">Statut Validation</th>
                        <th className="p-2.5">Document & Type</th>
                        <th className="p-2.5">Date & Magasin</th>
                        <th className="p-2.5">Produit (SKU)</th>
                        <th className="p-2.5 text-center">Qté / Stock</th>
                        <th className="p-2.5 text-right">Montant Net</th>
                        <th className="p-2.5">Diagnostic détaillé</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredPreviewLines.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="p-6 text-center text-slate-500">
                            Aucune ligne correspondant à ce filtre.
                          </td>
                        </tr>
                      ) : (
                        filteredPreviewLines.map((line) => (
                          <tr
                            key={line.rowIndex}
                            className={!line.isValid ? 'bg-rose-950/20' : 'hover:bg-slate-900/50'}
                          >
                            <td className="p-2.5 font-mono text-slate-400">#{line.rowIndex}</td>
                            <td className="p-2.5">
                              {line.isValid ? (
                                <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800 text-[10px] font-bold">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Valide</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-rose-950 text-rose-300 border border-rose-800 text-[10px] font-bold">
                                  <XCircle className="w-3 h-3" />
                                  <span>Erreur</span>
                                </span>
                              )}
                            </td>
                            <td className="p-2.5">
                              <div className="font-mono font-bold text-white">
                                {line.mapped.invoiceNo || '-'}
                              </div>
                              <span
                                className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                  line.mapped.status === 'quotation'
                                    ? 'bg-amber-950 text-amber-300'
                                    : 'bg-emerald-950 text-emerald-300'
                                }`}
                              >
                                {line.mapped.status === 'quotation' ? 'DEVIS' : 'VENTE'}
                              </span>
                            </td>
                            <td className="p-2.5">
                              <div className="text-slate-200">{line.mapped.saleDate || '-'}</div>
                              <div className="text-[10px] text-slate-400">
                                {line.mapped.locationName}
                              </div>
                            </td>
                            <td className="p-2.5">
                              <div className="font-semibold text-slate-100">
                                {line.mapped.productName}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400">
                                {line.mapped.productSku}
                              </div>
                            </td>
                            <td className="p-2.5 text-center">
                              <div className="font-bold text-white">{line.mapped.quantity}</div>
                              {line.mapped.productId && line.mapped.locationId && (
                                <div className="text-[10px] text-slate-400">
                                  Dispo: {line.mapped.availableStockBefore}
                                  {line.mapped.status === 'final' && line.isValid
                                    ? ` → ${line.mapped.remainingStockAfter}`
                                    : ''}
                                </div>
                              )}
                            </td>
                            <td className="p-2.5 text-right font-bold text-emerald-400 tabular-nums">
                              {line.mapped.lineSubtotal.toLocaleString('fr-FR')}{' '}
                              {currentBusiness.currencySymbol}
                            </td>
                            <td className="p-2.5 max-w-[260px]">
                              {line.errors.map((err, i) => (
                                <div key={i} className="text-rose-300 font-semibold leading-snug">
                                  • {err}
                                </div>
                              ))}
                              {line.warnings.map((w, i) => (
                                <div key={i} className="text-amber-300 leading-snug">
                                  • {w}
                                </div>
                              ))}
                              {line.errors.length === 0 && line.warnings.length === 0 && (
                                <span className="text-slate-500">OK</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-left text-[11px] min-w-[780px]">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] font-bold sticky top-0 z-10">
                      <tr>
                        <th className="p-2.5">N° Document</th>
                        <th className="p-2.5">Type</th>
                        <th className="p-2.5">Date</th>
                        <th className="p-2.5">Magasin</th>
                        <th className="p-2.5">Client / Vendeur</th>
                        <th className="p-2.5 text-center">Lignes</th>
                        <th className="p-2.5 text-center">Impact Stock</th>
                        <th className="p-2.5 text-right">Total</th>
                        <th className="p-2.5">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredPreviewDocs.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="p-6 text-center text-slate-500">
                            Aucun document correspondant.
                          </td>
                        </tr>
                      ) : (
                        filteredPreviewDocs.map((doc) => (
                          <tr
                            key={doc.invoiceNo}
                            className={!doc.isValid ? 'bg-rose-950/20' : 'hover:bg-slate-900/50'}
                          >
                            <td className="p-2.5 font-mono font-bold text-white">{doc.invoiceNo}</td>
                            <td className="p-2.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                  doc.status === 'quotation'
                                    ? 'bg-amber-950 text-amber-300 border border-amber-800'
                                    : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                }`}
                              >
                                {doc.status === 'quotation' ? 'DEVIS' : 'VENTE'}
                              </span>
                            </td>
                            <td className="p-2.5 text-slate-300">{doc.saleDate || '-'}</td>
                            <td className="p-2.5 text-slate-200">{doc.locationName}</td>
                            <td className="p-2.5">
                              <div className="text-slate-200 font-semibold">{doc.customerName}</div>
                              <div className="text-[10px] text-slate-400">{doc.userName}</div>
                            </td>
                            <td className="p-2.5 text-center font-bold">
                              {doc.lines.length} ({doc.totalQuantity} pcs)
                            </td>
                            <td className="p-2.5 text-center">
                              {doc.status === 'final' ? (
                                <span className="text-rose-300 font-bold">
                                  Déduit stock + mvt VENTE
                                </span>
                              ) : (
                                <span className="text-slate-400">Stock intact (Devis)</span>
                              )}
                            </td>
                            <td className="p-2.5 text-right font-bold text-emerald-400 tabular-nums">
                              {doc.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                            </td>
                            <td className="p-2.5 max-w-[220px]">
                              {!doc.isValid ? (
                                <div className="text-rose-300 font-semibold">
                                  Bloqué : {doc.errors[0]}
                                </div>
                              ) : doc.isDuplicate && duplicateStrategy === 'skip' ? (
                                <div className="text-amber-300 font-semibold">
                                  Ignoré (doublon)
                                </div>
                              ) : (
                                <div className="text-emerald-400 font-bold">Prêt à importer</div>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>

              {stats.invalidDocs > 0 && (
                <div className="bg-amber-950/40 border border-amber-800/60 text-amber-200 px-3.5 py-2.5 rounded-xl flex items-start space-x-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Les documents contenant au moins une erreur ne seront pas importés afin de préserver l’intégrité des stocks et de la facturation. Corrigez votre fichier ou importez uniquement les{' '}
                    <span className="font-bold text-white">{stats.validDocsCount}</span> document(s) valide(s).
                  </span>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: RESULT */}
          {step === 'result' && importResult && (
            <div className="space-y-4">
              <div className="bg-emerald-950/40 border border-emerald-700/60 rounded-2xl p-5 flex items-start space-x-3">
                <CheckCircle2 className="w-7 h-7 text-emerald-400 shrink-0" />
                <div>
                  <h4 className="font-bold text-base text-white">
                    Traitement d’import terminé
                  </h4>
                  <p className="text-xs text-slate-300 mt-1">
                    {importResult.created} document(s) enregistré(s) atomiquement ({importResult.salesCount} vente(s) validée(s) et {importResult.quotationsCount} devis provisoire(s)).
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] text-slate-400 uppercase font-bold">Ventes Importées</div>
                  <div className="text-xl font-black text-emerald-400 mt-0.5">
                    {importResult.salesCount}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] text-slate-400 uppercase font-bold">Devis Importés</div>
                  <div className="text-xl font-black text-amber-300 mt-0.5">
                    {importResult.quotationsCount}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] text-slate-400 uppercase font-bold">Mouvements VENTE</div>
                  <div className="text-xl font-black text-blue-400 mt-0.5">
                    {importResult.stockMovementsCreated}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[10px] text-slate-400 uppercase font-bold">Total Importé</div>
                  <div className="text-xl font-black text-white mt-0.5 tabular-nums">
                    {importResult.totalAmount.toLocaleString('fr-FR')} {currentBusiness.currencySymbol}
                  </div>
                </div>
              </div>

              {importResult.errors.length > 0 && (
                <div className="bg-rose-950/40 border border-rose-800 rounded-xl p-4 space-y-1.5">
                  <div className="font-bold text-rose-300">
                    Documents ignorés lors de l’exécution ({importResult.skipped}) :
                  </div>
                  <ul className="list-disc pl-5 text-rose-200 space-y-0.5">
                    {importResult.errors.map((e, idx) => (
                      <li key={idx}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-t border-slate-800 shrink-0">
          <div>
            {step === 'mapping' && (
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="px-4 py-2.5 min-h-[42px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-semibold text-xs flex items-center space-x-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Changer de fichier</span>
              </button>
            )}
            {step === 'preview' && (
              <button
                type="button"
                onClick={() => setStep('mapping')}
                className="px-4 py-2.5 min-h-[42px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-semibold text-xs flex items-center space-x-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Ajuster les colonnes</span>
              </button>
            )}
          </div>

          <div className="flex items-center space-x-2.5">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 min-h-[42px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-semibold text-xs"
            >
              {step === 'result' ? 'Fermer' : 'Annuler'}
            </button>

            {step === 'mapping' && (
              <button
                type="button"
                onClick={handleValidateAndPreview}
                className="px-5 py-2.5 min-h-[42px] bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold text-xs flex items-center space-x-1.5 shadow-lg shadow-blue-950/60"
              >
                <span>Analyser & Vérifier le Stock</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            {step === 'preview' && (
              <button
                type="button"
                disabled={stats.validDocsCount === 0 || isExecutingImport}
                onClick={handleConfirmImport}
                className="px-5 py-2.5 min-h-[42px] bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-xl font-bold text-xs flex items-center space-x-2 shadow-lg shadow-emerald-950/60"
              >
                {isExecutingImport ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Importation en cours...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Importer {stats.validDocsCount} Document(s) Valide(s)</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

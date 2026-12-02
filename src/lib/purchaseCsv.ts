import {
  BusinessLocation,
  Contact,
  PaymentStatus,
  Product,
  Purchase,
  PurchaseStatus,
} from '../types';
import { normalizeHeaderKey, parseCSVRaw } from './productImportExport';

export interface PurchaseCSVExportRow {
  referenceNo: string;
  purchaseDate: string;
  paymentDueDate: string;
  supplierName: string;
  locationName: string;
  productSku: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  itemSubtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  statusLabel: string;
  paymentStatusLabel: string;
  notes: string;
}

export interface PurchaseCSVExportOptions {
  filename?: string;
  delimiter?: ';' | ',';
  purchaseIds?: string[]; // Export specific selected purchase IDs if provided
  locationId?: string; // 'all' or specific location id
  supplierId?: string; // 'all' or specific supplier id
  statusFilter?: 'all' | PurchaseStatus;
  paymentStatusFilter?: 'all' | PaymentStatus;
  startDate?: string;
  endDate?: string;
  searchQuery?: string;
  currencySymbol?: string;
}

export interface PurchaseImportFieldMapping {
  referenceNo: string;
  purchaseDate: string;
  paymentDueDate: string;
  supplierName: string;
  locationName: string;
  productSku: string;
  productName: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
  paidAmount: string;
  status: string;
  notes: string;
}

export interface ParsedPurchaseImportLine {
  rowIndex: number;
  referenceNo: string;
  purchaseDate: string;
  paymentDueDate: string;
  supplierName: string;
  supplierMatchedId?: string;
  isNewSupplier: boolean;
  locationId: string;
  locationName: string;
  productSku: string;
  productName: string;
  productMatchedId?: string;
  isNewProduct: boolean;
  quantity: number;
  unitPrice: number;
  lineSubtotal: number;
  discountAmount: number;
  taxAmount: number;
  paidAmount?: number;
  status: PurchaseStatus;
  notes: string;
  isValid: boolean;
  errors: string[];
  warnings: string[];
  isDuplicateReference: boolean;
}

export interface GroupedPurchaseImportOrder {
  referenceNo: string;
  purchaseDate: string;
  paymentDueDate: string;
  supplierName: string;
  locationId: string;
  locationName: string;
  status: PurchaseStatus;
  discountAmount: number;
  taxAmount: number;
  paidAmount?: number;
  notes: string;
  items: {
    productSku: string;
    productName: string;
    quantity: number;
    unitPrice: number;
  }[];
  totalAmount: number;
  isDuplicateReference: boolean;
  hasNewSupplier: boolean;
  newProductsCount: number;
}

const PURCHASE_FIELD_ALIASES: Record<keyof PurchaseImportFieldMapping, string[]> = {
  referenceNo: [
    'reference achat',
    'référence achat',
    'reference',
    'référence',
    'ref',
    'ref achat',
    'n bon achat',
    'numero bon',
    'num bon',
    'bon achat',
    'po number',
    'purchase reference',
    'referenceNo',
  ],
  purchaseDate: [
    'date achat',
    'date d achat',
    "date d'achat",
    'date commande',
    'date',
    'purchase date',
    'purchaseDate',
    'date approvisionnement',
  ],
  paymentDueDate: [
    'echeance paiement',
    'échéance paiement',
    'date echeance',
    'date d echeance',
    "date d'échéance",
    'echeance',
    'échéance',
    'due date',
    'payment due date',
    'paymentDueDate',
  ],
  supplierName: [
    'fournisseur',
    'nom fournisseur',
    'supplier',
    'supplier name',
    'vendeur',
    'prestataire',
    'grossiste',
  ],
  locationName: [
    'emplacement magasin',
    'emplacement',
    'magasin',
    'depot',
    'dépôt',
    'entrepot',
    'entrepôt',
    'location',
    'warehouse',
    'boutique',
  ],
  productSku: [
    'sku produit',
    'sku',
    'code article',
    'code produit',
    'ref produit',
    'reference produit',
    'item code',
    'product sku',
  ],
  productName: [
    'nom du produit',
    'nom produit',
    'produit',
    'article',
    'designation',
    'désignation',
    'libelle',
    'libellé',
    'product name',
    'product',
  ],
  quantity: [
    'quantite',
    'quantité',
    'qte',
    'qté',
    'qty',
    'quantity',
    'quantite commandee',
    'quantite recue',
  ],
  unitPrice: [
    'prix unitaire achat',
    'prix achat unitaire',
    'prix achat',
    "prix d'achat",
    'prix unitaire',
    'cout unitaire',
    'coût unitaire',
    'pu',
    'pu ht',
    'unit price',
    'cost price',
  ],
  discountAmount: [
    'remise globale',
    'remise',
    'rabais',
    'discount',
    'discount amount',
  ],
  taxAmount: [
    'taxes tva',
    'taxes',
    'tva',
    'tax',
    'tax amount',
    'montant tva',
  ],
  paidAmount: [
    'montant paye',
    'montant payé',
    'acompte paye',
    'acompte',
    'paye',
    'payé',
    'paid',
    'paid amount',
  ],
  status: [
    'statut reception',
    'statut réception',
    'statut',
    'etat',
    'état',
    'status',
    'reception',
  ],
  notes: [
    'notes',
    'note',
    'remarques',
    'commentaire',
    'commentaires',
    'observation',
    'observations',
  ],
};

function getStatusLabelFr(status: PurchaseStatus): string {
  switch (status) {
    case 'received':
      return 'Reçu';
    case 'pending':
      return 'En attente';
    case 'ordered':
      return 'Commandé';
    default:
      return 'Reçu';
  }
}

function getPaymentStatusLabelFr(status: PaymentStatus): string {
  switch (status) {
    case 'paid':
      return 'Payé';
    case 'partial':
      return 'Partiel';
    case 'due':
      return 'En attente';
    default:
      return 'En attente';
  }
}

/**
 * Filter purchases and flatten them into CSV rows (1 row per purchase line item)
 */
export function buildPurchaseCSVExportRows(
  purchases: Purchase[],
  contacts: Contact[],
  products: Product[],
  locations: BusinessLocation[],
  options: PurchaseCSVExportOptions = {}
): { rows: PurchaseCSVExportRow[]; filteredPurchases: Purchase[] } {
  const {
    purchaseIds,
    locationId = 'all',
    supplierId = 'all',
    statusFilter = 'all',
    paymentStatusFilter = 'all',
    startDate = '',
    endDate = '',
    searchQuery = '',
  } = options;

  const purchaseIdSet = purchaseIds && purchaseIds.length > 0 ? new Set(purchaseIds) : null;
  const q = searchQuery.trim().toLowerCase();

  const filteredPurchases = purchases.filter((p) => {
    if (purchaseIdSet) {
      return purchaseIdSet.has(p.id);
    }
    if (locationId !== 'all' && p.locationId !== locationId) return false;
    if (supplierId !== 'all' && p.supplierId !== supplierId) return false;
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (paymentStatusFilter !== 'all' && p.paymentStatus !== paymentStatusFilter) return false;
    if (startDate && p.purchaseDate && p.purchaseDate < startDate) return false;
    if (endDate && p.purchaseDate && p.purchaseDate > endDate) return false;

    if (q) {
      const supplier = contacts.find((c) => c.id === p.supplierId);
      const loc = locations.find((l) => l.id === p.locationId);
      const matchRef = p.referenceNo?.toLowerCase().includes(q);
      const matchSupplier =
        supplier?.name?.toLowerCase().includes(q) ||
        supplier?.companyName?.toLowerCase().includes(q);
      const matchLoc = loc?.name?.toLowerCase().includes(q);
      const matchItem = (p.items || []).some((it) => {
        const prd = products.find((prod) => prod.id === it.productId);
        return (
          it.productName?.toLowerCase().includes(q) ||
          prd?.sku?.toLowerCase().includes(q)
        );
      });
      if (!matchRef && !matchSupplier && !matchLoc && !matchItem) return false;
    }

    return true;
  });

  const rows: PurchaseCSVExportRow[] = [];

  filteredPurchases.forEach((p) => {
    const supplier = contacts.find((c) => c.id === p.supplierId);
    const location = locations.find((l) => l.id === p.locationId);
    const supplierLabel = supplier ? supplier.name : 'Fournisseur Inconnu';
    const locationLabel = location ? location.name : 'Emplacement principal';
    const statusLabel = getStatusLabelFr(p.status);
    const paymentStatusLabel = getPaymentStatusLabelFr(p.paymentStatus);

    if (!p.items || p.items.length === 0) {
      rows.push({
        referenceNo: p.referenceNo,
        purchaseDate: p.purchaseDate || '',
        paymentDueDate: p.paymentDueDate || '',
        supplierName: supplierLabel,
        locationName: locationLabel,
        productSku: '',
        productName: 'Bon sans ligne article',
        quantity: 0,
        unitPrice: 0,
        itemSubtotal: 0,
        discountAmount: p.discountAmount || 0,
        taxAmount: p.taxAmount || 0,
        totalAmount: p.totalAmount || 0,
        paidAmount: p.paidAmount || 0,
        dueAmount: p.dueAmount || 0,
        statusLabel,
        paymentStatusLabel,
        notes: p.notes || '',
      });
      return;
    }

    p.items.forEach((item) => {
      const prod = products.find((pr) => pr.id === item.productId);
      rows.push({
        referenceNo: p.referenceNo,
        purchaseDate: p.purchaseDate || '',
        paymentDueDate: p.paymentDueDate || '',
        supplierName: supplierLabel,
        locationName: locationLabel,
        productSku: prod?.sku || '',
        productName: item.productName || prod?.name || 'Produit',
        quantity: Number(item.quantity) || 0,
        unitPrice: Number(item.unitPrice) || 0,
        itemSubtotal: Number(item.subtotal) || (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0),
        discountAmount: Number(p.discountAmount) || 0,
        taxAmount: Number(p.taxAmount) || 0,
        totalAmount: Number(p.totalAmount) || 0,
        paidAmount: Number(p.paidAmount) || 0,
        dueAmount: Number(p.dueAmount) || 0,
        statusLabel,
        paymentStatusLabel,
        notes: p.notes || '',
      });
    });
  });

  return { rows, filteredPurchases };
}

function escapeCSVCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  // Prevent CSV spreadsheet formula injection on untrusted strings
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function triggerCSVDownload(csvContent: string, filename: string): void {
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Export purchases & supplies to a UTF-8 BOM CSV file
 */
export function exportPurchasesToCSV(
  purchases: Purchase[],
  contacts: Contact[],
  products: Product[],
  locations: BusinessLocation[],
  options: PurchaseCSVExportOptions = {}
): { exportedOrders: number; exportedRows: number } {
  const currency = options.currencySymbol || 'FCFA';
  const delimiter = options.delimiter || ';';
  const todayStr = new Date().toISOString().split('T')[0];

  const locationLabel =
    options.locationId && options.locationId !== 'all'
      ? (locations.find((l) => l.id === options.locationId)?.name || 'Magasin').replace(/\s+/g, '_')
      : 'Tous_Magasins';

  const defaultFilename = `export_achats_approvisionnements_${locationLabel}_${todayStr}.csv`;
  const filename = options.filename
    ? `${options.filename.replace(/\.csv$/i, '')}.csv`
    : defaultFilename;

  const { rows, filteredPurchases } = buildPurchaseCSVExportRows(
    purchases,
    contacts,
    products,
    locations,
    options
  );

  const headers = [
    'Référence Achat',
    'Date Achat',
    'Échéance Paiement',
    'Fournisseur',
    'Emplacement / Magasin',
    'SKU Produit',
    'Nom du Produit',
    'Quantité',
    `Prix Unitaire Achat (${currency})`,
    `Sous-total Ligne (${currency})`,
    `Remise Globale (${currency})`,
    `Taxes / TVA (${currency})`,
    `Total Net Achat (${currency})`,
    `Montant Payé (${currency})`,
    `Reste Dû (${currency})`,
    'Statut Réception',
    'Statut Paiement',
    'Notes',
  ];

  const csvLines: (string | number)[][] = [headers];
  rows.forEach((r) => {
    csvLines.push([
      r.referenceNo,
      r.purchaseDate,
      r.paymentDueDate,
      r.supplierName,
      r.locationName,
      r.productSku,
      r.productName,
      r.quantity,
      r.unitPrice,
      r.itemSubtotal,
      r.discountAmount,
      r.taxAmount,
      r.totalAmount,
      r.paidAmount,
      r.dueAmount,
      r.statusLabel,
      r.paymentStatusLabel,
      r.notes,
    ]);
  });

  const csvContent = csvLines.map((row) => row.map(escapeCSVCell).join(delimiter)).join('\r\n');
  triggerCSVDownload(csvContent, filename);

  return {
    exportedOrders: filteredPurchases.length,
    exportedRows: rows.length,
  };
}

/**
 * Generate and download a CSV import template for purchases & supplies
 */
export function generatePurchaseImportTemplate(delimiter: ';' | ',' = ';'): void {
  const todayStr = new Date().toISOString().split('T')[0];
  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 15);
  const dueStr = dueDate.toISOString().split('T')[0];

  const headers = [
    'Référence Achat',
    'Date Achat',
    'Échéance Paiement',
    'Fournisseur',
    'Emplacement / Magasin',
    'SKU Produit',
    'Nom du Produit',
    'Quantité',
    'Prix Unitaire Achat',
    'Remise Globale',
    'Taxes / TVA',
    'Montant Payé',
    'Statut Réception',
    'Notes',
  ];

  const sampleRows: (string | number)[][] = [
    [
      'ACH-2026-001',
      todayStr,
      dueStr,
      'Fournisseur Principal',
      'Siège Principal',
      'ART-001',
      'Article Exemple A',
      10,
      15000,
      0,
      0,
      150000,
      'Reçu',
      'Approvisionnement mensuel (article 1/2)',
    ],
    [
      'ACH-2026-001',
      todayStr,
      dueStr,
      'Fournisseur Principal',
      'Siège Principal',
      'ART-002',
      'Article Exemple B',
      5,
      8000,
      0,
      0,
      150000,
      'Reçu',
      'Approvisionnement mensuel (article 2/2)',
    ],
    [
      'ACH-2026-002',
      todayStr,
      dueStr,
      'Grossiste Tech',
      'Siège Principal',
      'ART-003',
      'Nouveau Produit Appro',
      20,
      4500,
      5000,
      0,
      50000,
      'En attente',
      'Livraison partielle prévue',
    ],
  ];

  const csvContent = [headers, ...sampleRows]
    .map((row) => row.map(escapeCSVCell).join(delimiter))
    .join('\r\n');

  triggerCSVDownload(csvContent, 'modele_import_achats_approvisionnements.csv');
}

export function parsePurchaseCSVText(csvText: string): {
  headers: string[];
  rows: Record<string, any>[];
} {
  return parseCSVRaw(csvText);
}

/**
 * Auto-detect mapping between CSV headers and purchase fields
 */
export function autoDetectPurchaseMapping(headers: string[]): PurchaseImportFieldMapping {
  const mapping: PurchaseImportFieldMapping = {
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

  const normalizedHeaders = headers.map((h) => ({
    original: h,
    normalized: normalizeHeaderKey(h),
  }));

  for (const [field, aliases] of Object.entries(PURCHASE_FIELD_ALIASES) as [
    keyof PurchaseImportFieldMapping,
    string[],
  ][]) {
    for (const { original, normalized } of normalizedHeaders) {
      if (mapping[field]) continue;
      const isExact = aliases.some((alias) => normalizeHeaderKey(alias) === normalized);
      if (isExact) {
        mapping[field] = original;
        break;
      }
    }

    if (!mapping[field]) {
      for (const { original, normalized } of normalizedHeaders) {
        if (!normalized) continue;
        const isPartial = aliases.some((alias) => {
          const normAlias = normalizeHeaderKey(alias);
          return (
            normAlias.length >= 3 &&
            (normalized.includes(normAlias) || normAlias.includes(normalized))
          );
        });
        if (isPartial) {
          mapping[field] = original;
          break;
        }
      }
    }
  }

  return mapping;
}

function parseNumericValue(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val === null || val === undefined || val === '') return 0;
  let str = String(val)
    .replace(/[\u00A0\s]/g, '')
    .replace(/FCFA|XOF|EUR|USD|€|\$/gi, '')
    .trim();

  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    str = str.replace(',', '.');
  }

  const parsed = parseFloat(str);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeDateValue(val: unknown, fallbackIsoDate: string): string {
  if (val === null || val === undefined || val === '') return fallbackIsoDate;
  const raw = String(val).trim();
  if (!raw) return fallbackIsoDate;

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const frMatch = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (frMatch) {
    const [, dd, mm, yyyy] = frMatch;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }

  // ISO timestamp prefix
  const parsedDate = new Date(raw);
  if (!Number.isNaN(parsedDate.getTime())) {
    return parsedDate.toISOString().split('T')[0];
  }

  return fallbackIsoDate;
}

function normalizePurchaseStatusValue(val: unknown): PurchaseStatus {
  const norm = normalizeHeaderKey(String(val || ''));
  if (!norm) return 'received';
  if (norm.includes('attente') || norm === 'pending') return 'pending';
  if (norm.includes('command') || norm === 'ordered') return 'ordered';
  return 'received';
}

/**
 * Validate raw CSV rows and group them into purchase orders
 */
export function processAndValidatePurchaseRows(
  rawRows: Record<string, any>[],
  mapping: PurchaseImportFieldMapping,
  existingProducts: Product[],
  existingSuppliers: Contact[],
  businessLocations: BusinessLocation[],
  existingPurchases: Purchase[],
  options: {
    defaultLocationId: string;
    autoCreateMissingProducts: boolean;
  }
): {
  lines: ParsedPurchaseImportLine[];
  groupedOrders: GroupedPurchaseImportOrder[];
} {
  const todayIso = new Date().toISOString().split('T')[0];
  const defaultDueObj = new Date();
  defaultDueObj.setDate(defaultDueObj.getDate() + 15);
  const defaultDueIso = defaultDueObj.toISOString().split('T')[0];

  const defaultLoc =
    businessLocations.find((l) => l.id === options.defaultLocationId) || businessLocations[0];
  const existingRefSet = new Set(
    existingPurchases.map((p) => (p.referenceNo || '').trim().toLowerCase())
  );

  const lines: ParsedPurchaseImportLine[] = [];

  rawRows.forEach((raw, idx) => {
    const getVal = (field: keyof PurchaseImportFieldMapping): string => {
      const col = mapping[field];
      if (!col) return '';
      const v = raw[col];
      return v !== undefined && v !== null ? String(v).trim() : '';
    };

    const errors: string[] = [];
    const warnings: string[] = [];

    const rawRef = getVal('referenceNo');
    const referenceNo = rawRef || `ACH-CSV-${todayIso.replace(/-/g, '')}-${idx + 1}`;
    const purchaseDate = normalizeDateValue(getVal('purchaseDate'), todayIso);
    const paymentDueDate = normalizeDateValue(getVal('paymentDueDate'), defaultDueIso);

    const rawSupplier = getVal('supplierName');
    const supplierName = rawSupplier || existingSuppliers[0]?.name || 'Fournisseur Divers';
    const matchedSupplier = existingSuppliers.find(
      (s) =>
        s.name.trim().toLowerCase() === supplierName.toLowerCase() ||
        (s.companyName && s.companyName.trim().toLowerCase() === supplierName.toLowerCase())
    );
    const isNewSupplier = !matchedSupplier;
    if (isNewSupplier) {
      warnings.push(`Nouveau fournisseur « ${supplierName} » sera créé`);
    }

    const rawLocation = getVal('locationName');
    const matchedLocation = rawLocation
      ? businessLocations.find(
          (l) =>
            l.name.trim().toLowerCase() === rawLocation.toLowerCase() ||
            l.code.trim().toLowerCase() === rawLocation.toLowerCase()
        )
      : undefined;
    const resolvedLocation = matchedLocation || defaultLoc;
    if (rawLocation && !matchedLocation && resolvedLocation) {
      warnings.push(`Emplacement « ${rawLocation} » introuvable → ${resolvedLocation.name}`);
    }

    const productSku = getVal('productSku');
    const rawProductName = getVal('productName');

    const matchedProduct = existingProducts.find((p) => {
      if (productSku && p.sku.trim().toLowerCase() === productSku.toLowerCase()) return true;
      if (rawProductName && p.name.trim().toLowerCase() === rawProductName.toLowerCase()) return true;
      return false;
    });

    const productName = rawProductName || matchedProduct?.name || productSku || '';
    if (!productName && !productSku) {
      errors.push('Nom du produit ou SKU manquant');
    }

    const isNewProduct = Boolean((productName || productSku) && !matchedProduct);
    if (isNewProduct) {
      if (options.autoCreateMissingProducts) {
        warnings.push('Produit absent du catalogue → sera créé automatiquement');
      } else {
        errors.push(`Produit introuvable dans le catalogue (${productSku || productName})`);
      }
    }

    const rawQty = getVal('quantity');
    const quantity = parseNumericValue(rawQty);
    if (quantity <= 0) {
      errors.push('La quantité doit être supérieure à 0');
    }

    const rawUnitPrice = getVal('unitPrice');
    let unitPrice = parseNumericValue(rawUnitPrice);
    if ((!rawUnitPrice || unitPrice <= 0) && matchedProduct && matchedProduct.purchasePrice > 0) {
      unitPrice = matchedProduct.purchasePrice;
      if (!rawUnitPrice) {
        warnings.push(`Prix achat repris du catalogue (${unitPrice})`);
      }
    }
    if (unitPrice < 0) {
      errors.push("Le prix unitaire d'achat ne peut pas être négatif");
    }

    const discountAmount = Math.max(0, parseNumericValue(getVal('discountAmount')));
    const taxAmount = Math.max(0, parseNumericValue(getVal('taxAmount')));
    const rawPaid = getVal('paidAmount');
    const paidAmount = rawPaid !== '' ? Math.max(0, parseNumericValue(rawPaid)) : undefined;
    const status = normalizePurchaseStatusValue(getVal('status'));
    const notes = getVal('notes');

    const isDuplicateReference = existingRefSet.has(referenceNo.toLowerCase());
    if (isDuplicateReference) {
      warnings.push(`Référence « ${referenceNo} » déjà existante`);
    }

    lines.push({
      rowIndex: idx + 2,
      referenceNo,
      purchaseDate,
      paymentDueDate,
      supplierName,
      supplierMatchedId: matchedSupplier?.id,
      isNewSupplier,
      locationId: resolvedLocation?.id || options.defaultLocationId,
      locationName: resolvedLocation?.name || 'Magasin principal',
      productSku: matchedProduct?.sku || productSku,
      productName,
      productMatchedId: matchedProduct?.id,
      isNewProduct,
      quantity,
      unitPrice,
      lineSubtotal: quantity * unitPrice,
      discountAmount,
      taxAmount,
      paidAmount,
      status,
      notes,
      isValid: errors.length === 0,
      errors,
      warnings,
      isDuplicateReference,
    });
  });

  // Group valid lines into Purchase orders by normalized referenceNo
  const groupMap = new Map<string, GroupedPurchaseImportOrder>();
  const seenNewProductsByGroup = new Map<string, Set<string>>();

  lines
    .filter((l) => l.isValid)
    .forEach((line) => {
      const key = line.referenceNo.toLowerCase();
      let group = groupMap.get(key);
      if (!group) {
        group = {
          referenceNo: line.referenceNo,
          purchaseDate: line.purchaseDate,
          paymentDueDate: line.paymentDueDate,
          supplierName: line.supplierName,
          locationId: line.locationId,
          locationName: line.locationName,
          status: line.status,
          discountAmount: line.discountAmount,
          taxAmount: line.taxAmount,
          paidAmount: line.paidAmount,
          notes: line.notes,
          items: [],
          totalAmount: 0,
          isDuplicateReference: line.isDuplicateReference,
          hasNewSupplier: line.isNewSupplier,
          newProductsCount: 0,
        };
        groupMap.set(key, group);
        seenNewProductsByGroup.set(key, new Set());
      } else {
        if (line.discountAmount > 0 && group.discountAmount === 0) {
          group.discountAmount = line.discountAmount;
        }
        if (line.taxAmount > 0 && group.taxAmount === 0) {
          group.taxAmount = line.taxAmount;
        }
        if (line.paidAmount !== undefined && group.paidAmount === undefined) {
          group.paidAmount = line.paidAmount;
        }
        if (line.notes && !group.notes) {
          group.notes = line.notes;
        }
      }

      group.items.push({
        productSku: line.productSku,
        productName: line.productName,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
      });

      if (line.isNewProduct) {
        const prodKey = (line.productSku || line.productName).toLowerCase();
        seenNewProductsByGroup.get(key)?.add(prodKey);
      }
    });

  const groupedOrders = Array.from(groupMap.entries()).map(([key, g]) => {
    const subtotal = g.items.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0);
    const totalAmount = Math.max(0, subtotal + g.taxAmount - g.discountAmount);
    return {
      ...g,
      totalAmount,
      newProductsCount: seenNewProductsByGroup.get(key)?.size || 0,
    };
  });

  return { lines, groupedOrders };
}

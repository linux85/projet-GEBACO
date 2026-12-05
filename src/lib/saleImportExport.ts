import * as XLSX from 'xlsx';
import {
  BusinessLocation,
  Contact,
  PaymentMethod,
  Product,
  Sale,
  SaleStatus,
  User,
} from '../types';
import {
  normalizeHeaderKey,
  parseCleanNumber,
  parseCSVRaw,
  parseExcelRaw,
} from './productImportExport';

export interface SaleExportOptions {
  format: 'csv' | 'xlsx';
  delimiter?: ';' | ',';
  includeLineItems: boolean;
  saleIds?: string[];
  locationId?: string;
  allowedLocationIds?: string[];
  statusFilter?: 'all' | 'final' | 'quotation';
  customerFilter?: string; // 'all' | 'walkin' | 'pro' | contact.id
  sellerFilter?: string; // 'all' | user.id
  startDate?: string;
  endDate?: string;
  searchQuery?: string;
  currencySymbol?: string;
  filename?: string;
}

export interface SaleExportLinePreview {
  invoiceNo: string;
  documentTypeLabel: string;
  saleDate: string;
  locationName: string;
  locationCode: string;
  customerName: string;
  customerTypeLabel: string;
  sellerName: string;
  productSku: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineDiscount: number;
  lineSubtotal: number;
  docTotalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatusLabel: string;
  paymentMethodLabel: string;
  notes: string;
}

export interface SaleExportSummaryPreview {
  invoiceNo: string;
  documentTypeLabel: string;
  saleDate: string;
  locationName: string;
  locationCode: string;
  customerName: string;
  customerTypeLabel: string;
  sellerName: string;
  itemsCount: number;
  totalQty: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatusLabel: string;
  paymentMethodLabel: string;
  notes: string;
}

export function getPaymentMethodLabelFr(method?: PaymentMethod): string {
  switch (method) {
    case 'cash':
      return 'Espèces';
    case 'mobile_money':
      return 'Mobile Money';
    case 'card':
      return 'Carte Bancaire';
    case 'bank_transfer':
      return 'Virement Bancaire';
    case 'check':
      return 'Chèque';
    default:
      return 'Espèces';
  }
}

export function getPaymentStatusLabelFr(status?: Sale['paymentStatus']): string {
  switch (status) {
    case 'paid':
      return 'Payé';
    case 'partial':
      return 'Partiel';
    case 'due':
      return 'Non Payé';
    default:
      return 'Non Payé';
  }
}

export function getSaleStatusLabelFr(status?: SaleStatus): string {
  if (status === 'quotation') return 'Devis provisoire';
  if (status === 'draft') return 'Brouillon';
  return 'Vente validée';
}

export function isWalkInCustomer(customer?: Contact): boolean {
  if (!customer) return true;
  return Boolean(
    customer.isDefaultWalkIn ||
      customer.id === 'cnt-walkin' ||
      customer.name.trim().toLowerCase().includes('passage')
  );
}

export function normalizeSaleDateInput(rawVal: any): string {
  if (rawVal === null || rawVal === undefined || rawVal === '') return '';

  // Excel serial date number (e.g. 45994)
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 20000 && rawVal < 100000) {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const dt = new Date(excelEpoch.getTime() + Math.round(rawVal) * 86400000);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().split('T')[0];
    }
  }

  const trimmed = String(rawVal).trim();
  if (!trimmed) return '';

  // Numeric string representing Excel serial date
  if (/^\d{5}(\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (serial > 20000 && serial < 100000) {
      const excelEpoch = new Date(Date.UTC(1899, 11, 30));
      const dt = new Date(excelEpoch.getTime() + Math.round(serial) * 86400000);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toISOString().split('T')[0];
      }
    }
  }

  // YYYY-MM-DD (or YYYY/MM/DD)
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return '';
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const frMatch = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (frMatch) {
    const day = Number(frMatch[1]);
    const month = Number(frMatch[2]);
    const year = Number(frMatch[3]);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return '';
  }

  return '';
}

export function filterSalesList(
  sales: Sale[],
  contacts: Contact[],
  locations: BusinessLocation[],
  users: User[],
  products: Product[],
  options: {
    saleIds?: string[];
    locationId?: string;
    allowedLocationIds?: string[];
    statusFilter?: 'all' | 'final' | 'quotation';
    customerFilter?: string;
    sellerFilter?: string;
    startDate?: string;
    endDate?: string;
    searchQuery?: string;
  }
): Sale[] {
  const allowedSet =
    options.allowedLocationIds &&
    options.allowedLocationIds.length > 0 &&
    !options.allowedLocationIds.includes('all')
      ? new Set(options.allowedLocationIds)
      : null;

  const selectedIdsSet =
    options.saleIds && options.saleIds.length > 0 ? new Set(options.saleIds) : null;

  const contactById = new Map<string, Contact>();
  contacts.forEach((c) => contactById.set(c.id, c));

  const locationById = new Map<string, BusinessLocation>();
  locations.forEach((l) => locationById.set(l.id, l));

  const userById = new Map<string, User>();
  users.forEach((u) => userById.set(u.id, u));

  const productById = new Map<string, Product>();
  products.forEach((p) => productById.set(p.id, p));

  const q = (options.searchQuery || '').trim().toLowerCase();

  return sales.filter((sale) => {
    if (selectedIdsSet && !selectedIdsSet.has(sale.id)) return false;

    // RBAC store restriction
    if (allowedSet && !allowedSet.has(sale.locationId)) return false;

    if (options.locationId && options.locationId !== 'all' && sale.locationId !== options.locationId) {
      return false;
    }

    if (options.statusFilter && options.statusFilter !== 'all') {
      if (options.statusFilter === 'quotation') {
        if (sale.status !== 'quotation' && sale.status !== 'draft') return false;
      } else if (sale.status !== options.statusFilter) {
        return false;
      }
    }

    if (options.startDate && sale.saleDate < options.startDate) {
      return false;
    }

    if (options.endDate && sale.saleDate > options.endDate) {
      return false;
    }

    if (options.sellerFilter && options.sellerFilter !== 'all' && sale.userId !== options.sellerFilter) {
      return false;
    }

    const customer = contactById.get(sale.customerId);
    if (options.customerFilter && options.customerFilter !== 'all') {
      if (options.customerFilter === 'walkin') {
        if (!isWalkInCustomer(customer)) return false;
      } else if (options.customerFilter === 'pro') {
        if (isWalkInCustomer(customer)) return false;
      } else if (sale.customerId !== options.customerFilter) {
        return false;
      }
    }

    if (q) {
      const location = locationById.get(sale.locationId);
      const seller = userById.get(sale.userId);
      const matchesHeader =
        sale.invoiceNo.toLowerCase().includes(q) ||
        (customer?.name || 'client de passage').toLowerCase().includes(q) ||
        (customer?.companyName || '').toLowerCase().includes(q) ||
        (location?.name || '').toLowerCase().includes(q) ||
        (seller?.name || '').toLowerCase().includes(q) ||
        (sale.notes || '').toLowerCase().includes(q);

      if (!matchesHeader) {
        const matchesItems = (sale.items || []).some((it) => {
          const prod = productById.get(it.productId);
          return (
            it.productName.toLowerCase().includes(q) ||
            (prod?.sku || '').toLowerCase().includes(q) ||
            (prod?.barcode || '').toLowerCase().includes(q)
          );
        });
        if (!matchesItems) return false;
      }
    }

    return true;
  });
}

export function buildSaleExportPreview(
  sales: Sale[],
  contacts: Contact[],
  locations: BusinessLocation[],
  users: User[],
  products: Product[],
  options: Partial<SaleExportOptions>
): {
  filteredSales: Sale[];
  lineRows: SaleExportLinePreview[];
  summaryRows: SaleExportSummaryPreview[];
  totalAmount: number;
  totalPaid: number;
  totalDue: number;
  totalItemsQty: number;
  finalCount: number;
  quotationCount: number;
} {
  const filteredSales = filterSalesList(sales, contacts, locations, users, products, options);

  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const locationById = new Map(locations.map((l) => [l.id, l]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const lineRows: SaleExportLinePreview[] = [];
  const summaryRows: SaleExportSummaryPreview[] = [];

  let totalAmount = 0;
  let totalPaid = 0;
  let totalDue = 0;
  let totalItemsQty = 0;
  let finalCount = 0;
  let quotationCount = 0;

  filteredSales.forEach((sale) => {
    const customer = contactById.get(sale.customerId);
    const location = locationById.get(sale.locationId);
    const seller = userById.get(sale.userId);
    const walkIn = isWalkInCustomer(customer);

    const customerName = customer ? customer.name : 'Client de Passage';
    const customerTypeLabel = walkIn
      ? 'Particulier / Passage'
      : customer?.companyName
      ? `Professionnel (${customer.companyName})`
      : 'Client Enregistré';
    const locationName = location ? location.name : sale.locationId;
    const locationCode = location?.code || '';
    const sellerName = seller ? seller.name : sale.userId || 'Non renseigné';
    const docTypeLabel = getSaleStatusLabelFr(sale.status);
    const payStatusLabel = getPaymentStatusLabelFr(sale.paymentStatus);
    const payMethodLabel = getPaymentMethodLabelFr(sale.paymentMethod);

    if (sale.status === 'quotation' || sale.status === 'draft') quotationCount++;
    else if (sale.status === 'final') finalCount++;

    totalAmount += Number(sale.totalAmount) || 0;
    totalPaid += Number(sale.paidAmount) || 0;
    totalDue += Number(sale.dueAmount) || 0;

    const items = sale.items || [];
    const docQty = items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
    totalItemsQty += docQty;

    summaryRows.push({
      invoiceNo: sale.invoiceNo,
      documentTypeLabel: docTypeLabel,
      saleDate: sale.saleDate,
      locationName,
      locationCode,
      customerName,
      customerTypeLabel,
      sellerName,
      itemsCount: items.length,
      totalQty: docQty,
      discountAmount: Number(sale.discountAmount) || 0,
      taxAmount: Number(sale.taxAmount) || 0,
      totalAmount: Number(sale.totalAmount) || 0,
      paidAmount: Number(sale.paidAmount) || 0,
      dueAmount: Number(sale.dueAmount) || 0,
      paymentStatusLabel: payStatusLabel,
      paymentMethodLabel: payMethodLabel,
      notes: sale.notes || '',
    });

    if (items.length === 0) {
      lineRows.push({
        invoiceNo: sale.invoiceNo,
        documentTypeLabel: docTypeLabel,
        saleDate: sale.saleDate,
        locationName,
        locationCode,
        customerName,
        customerTypeLabel,
        sellerName,
        productSku: '-',
        productName: '(Aucun article)',
        quantity: 0,
        unitPrice: 0,
        lineDiscount: 0,
        lineSubtotal: 0,
        docTotalAmount: Number(sale.totalAmount) || 0,
        paidAmount: Number(sale.paidAmount) || 0,
        dueAmount: Number(sale.dueAmount) || 0,
        paymentStatusLabel: payStatusLabel,
        paymentMethodLabel: payMethodLabel,
        notes: sale.notes || '',
      });
    } else {
      items.forEach((it) => {
        const prod = productById.get(it.productId);
        let sku = prod?.sku || it.productId;
        if (prod && it.variationId && Array.isArray(prod.variations)) {
          const v = prod.variations.find((vr) => vr.id === it.variationId);
          if (v) sku = `${prod.sku}${v.skuSuffix || ''}`;
        }
        lineRows.push({
          invoiceNo: sale.invoiceNo,
          documentTypeLabel: docTypeLabel,
          saleDate: sale.saleDate,
          locationName,
          locationCode,
          customerName,
          customerTypeLabel,
          sellerName,
          productSku: sku,
          productName: it.productName,
          quantity: Number(it.quantity) || 0,
          unitPrice: Number(it.unitPrice) || 0,
          lineDiscount: Number(it.discountAmount) || 0,
          lineSubtotal: Number(it.subtotal) || 0,
          docTotalAmount: Number(sale.totalAmount) || 0,
          paidAmount: Number(sale.paidAmount) || 0,
          dueAmount: Number(sale.dueAmount) || 0,
          paymentStatusLabel: payStatusLabel,
          paymentMethodLabel: payMethodLabel,
          notes: sale.notes || '',
        });
      });
    }
  });

  return {
    filteredSales,
    lineRows,
    summaryRows,
    totalAmount,
    totalPaid,
    totalDue,
    totalItemsQty,
    finalCount,
    quotationCount,
  };
}

export function exportSalesFile(
  sales: Sale[],
  contacts: Contact[],
  locations: BusinessLocation[],
  users: User[],
  products: Product[],
  options: SaleExportOptions
): { filename: string; documentCount: number; rowCount: number } {
  const preview = buildSaleExportPreview(sales, contacts, locations, users, products, options);
  const todayStr = new Date().toISOString().split('T')[0];
  const ext = options.format === 'xlsx' ? 'xlsx' : 'csv';
  const rawName = (options.filename || `ventes_devis_${todayStr}`).trim();
  const safeBase = rawName.replace(/\.(csv|xlsx|xls)$/i, '').replace(/[^\w\-À-ÿ.]/g, '_');
  const finalFilename = `${safeBase || `ventes_devis_${todayStr}`}.${ext}`;

  const currencyLabel = options.currencySymbol ? ` (${options.currencySymbol})` : '';

  const detailedSheetObjects = preview.lineRows.map((r) => ({
    'N° Document': r.invoiceNo,
    'Type / Statut': r.documentTypeLabel,
    'Date': r.saleDate,
    'Magasin': r.locationName,
    'Code Magasin': r.locationCode,
    'Client': r.customerName,
    'Profil Client': r.customerTypeLabel,
    'Vendeur': r.sellerName,
    'Référence Produit (SKU)': r.productSku,
    'Désignation Article': r.productName,
    'Quantité': r.quantity,
    [`Prix Unitaire${currencyLabel}`]: r.unitPrice,
    [`Remise Ligne${currencyLabel}`]: r.lineDiscount,
    [`Sous-total Article${currencyLabel}`]: r.lineSubtotal,
    [`Total Document${currencyLabel}`]: r.docTotalAmount,
    [`Montant Payé${currencyLabel}`]: r.paidAmount,
    [`Reste Dû${currencyLabel}`]: r.dueAmount,
    'Statut Paiement': r.paymentStatusLabel,
    'Mode Paiement': r.paymentMethodLabel,
    'Notes': r.notes,
  }));

  const summarySheetObjects = preview.summaryRows.map((r) => ({
    'N° Document': r.invoiceNo,
    'Type / Statut': r.documentTypeLabel,
    'Date': r.saleDate,
    'Magasin': r.locationName,
    'Code Magasin': r.locationCode,
    'Client': r.customerName,
    'Profil Client': r.customerTypeLabel,
    'Vendeur': r.sellerName,
    'Nb Articles': r.itemsCount,
    'Qté Totale': r.totalQty,
    [`Remise Globale${currencyLabel}`]: r.discountAmount,
    [`TVA / Taxes${currencyLabel}`]: r.taxAmount,
    [`Montant Total${currencyLabel}`]: r.totalAmount,
    [`Montant Payé${currencyLabel}`]: r.paidAmount,
    [`Reste Dû${currencyLabel}`]: r.dueAmount,
    'Statut Paiement': r.paymentStatusLabel,
    'Mode Paiement': r.paymentMethodLabel,
    'Notes': r.notes,
  }));

  if (options.format === 'xlsx') {
    const wb = XLSX.utils.book_new();
    if (options.includeLineItems) {
      const wsDetail = XLSX.utils.json_to_sheet(
        detailedSheetObjects.length > 0
          ? detailedSheetObjects
          : [{ Info: 'Aucune vente ou devis correspondant aux filtres' }]
      );
      wsDetail['!cols'] = [
        { wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 24 }, { wch: 13 },
        { wch: 24 }, { wch: 22 }, { wch: 20 }, { wch: 20 }, { wch: 30 },
        { wch: 10 }, { wch: 16 }, { wch: 15 }, { wch: 18 }, { wch: 18 },
        { wch: 16 }, { wch: 16 }, { wch: 15 }, { wch: 18 }, { wch: 30 },
      ];
      XLSX.utils.book_append_sheet(wb, wsDetail, 'Détails Ventes & Devis');

      const wsSummary = XLSX.utils.json_to_sheet(
        summarySheetObjects.length > 0
          ? summarySheetObjects
          : [{ Info: 'Aucun document' }]
      );
      wsSummary['!cols'] = [
        { wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 24 }, { wch: 13 },
        { wch: 24 }, { wch: 22 }, { wch: 20 }, { wch: 11 }, { wch: 11 },
        { wch: 15 }, { wch: 15 }, { wch: 18 }, { wch: 16 }, { wch: 16 },
        { wch: 15 }, { wch: 18 }, { wch: 30 },
      ];
      XLSX.utils.book_append_sheet(wb, wsSummary, 'Synthèse Documents');
    } else {
      const wsSummary = XLSX.utils.json_to_sheet(
        summarySheetObjects.length > 0
          ? summarySheetObjects
          : [{ Info: 'Aucune vente ou devis correspondant aux filtres' }]
      );
      wsSummary['!cols'] = [
        { wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 24 }, { wch: 13 },
        { wch: 24 }, { wch: 22 }, { wch: 20 }, { wch: 11 }, { wch: 11 },
        { wch: 15 }, { wch: 15 }, { wch: 18 }, { wch: 16 }, { wch: 16 },
        { wch: 15 }, { wch: 18 }, { wch: 30 },
      ];
      XLSX.utils.book_append_sheet(wb, wsSummary, 'Ventes & Devis');
    }

    XLSX.writeFile(wb, finalFilename);
  } else {
    const delimiter = options.delimiter || ';';
    const targetObjects = options.includeLineItems ? detailedSheetObjects : summarySheetObjects;
    const headers = targetObjects.length > 0 ? Object.keys(targetObjects[0]) : ['Info'];
    const rows =
      targetObjects.length > 0
        ? targetObjects.map((obj) => headers.map((h) => (obj as any)[h]))
        : [['Aucune donnée']];

    const escapeCell = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const csvContent = [headers, ...rows].map((r) => r.map(escapeCell).join(delimiter)).join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', finalFilename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return {
    filename: finalFilename,
    documentCount: preview.filteredSales.length,
    rowCount: options.includeLineItems ? preview.lineRows.length : preview.summaryRows.length,
  };
}

// =============================================================================
// IMPORT DE VENTES & DEVIS PROVISOIRES (CSV / EXCEL)
// =============================================================================

export interface SaleImportFieldMapping {
  invoiceNo: string;
  documentType: string;
  saleDate: string;
  locationRef: string;
  customerRef: string;
  userRef: string;
  productRef: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  paymentMethod: string;
  paidAmount: string;
  notes: string;
}

export interface ParsedSaleImportLine {
  rowIndex: number;
  raw: Record<string, any>;
  mapped: {
    invoiceNo: string;
    documentTypeRaw: string;
    status: SaleStatus;
    saleDate: string;
    locationRefRaw: string;
    locationId: string;
    locationName: string;
    customerRefRaw: string;
    customerId: string;
    customerName: string;
    userRefRaw: string;
    userId: string;
    userName: string;
    productRefRaw: string;
    productId: string;
    variationId?: string;
    productName: string;
    productSku: string;
    quantity: number;
    unitPrice: number;
    discountAmount: number;
    taxRate: number;
    lineSubtotal: number;
    paymentMethod: PaymentMethod;
    paidAmount?: number;
    notes: string;
    availableStockBefore: number;
    remainingStockAfter: number;
  };
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

export interface GroupedSaleImportDocument {
  invoiceNo: string;
  status: SaleStatus;
  saleDate: string;
  locationId: string;
  locationName: string;
  customerId: string;
  customerName: string;
  userId: string;
  userName: string;
  paymentMethod: PaymentMethod;
  paidAmount?: number;
  notes: string;
  isValid: boolean;
  isDuplicate: boolean;
  errors: string[];
  warnings: string[];
  lines: ParsedSaleImportLine[];
  totalQuantity: number;
  totalDiscount: number;
  totalTax: number;
  totalAmount: number;
}

const SALE_FIELD_ALIASES: Record<keyof SaleImportFieldMapping, string[]> = {
  invoiceNo: [
    'numero_document',
    'numero document',
    'num_document',
    'n document',
    'no document',
    'reference',
    'ref',
    'numero facture',
    'n facture',
    'facture',
    'devis',
    'invoice_no',
    'invoiceno',
    'invoice',
    'document',
  ],
  documentType: [
    'type_document',
    'type document',
    'type',
    'statut',
    'status',
    'nature',
    'categorie document',
  ],
  saleDate: [
    'date_document',
    'date document',
    'date_vente',
    'date vente',
    'date',
    'sale_date',
    'saledate',
  ],
  locationRef: [
    'id_magasin',
    'id magasin',
    'magasin',
    'code_magasin',
    'code magasin',
    'emplacement',
    'boutique',
    'location_id',
    'location',
    'store',
  ],
  customerRef: [
    'id_client',
    'id client',
    'client',
    'nom client',
    'customer_id',
    'customer',
  ],
  userRef: [
    'id_utilisateur',
    'id utilisateur',
    'utilisateur',
    'vendeur',
    'caissier',
    'user_id',
    'user',
    'seller',
  ],
  productRef: [
    'reference_produit',
    'reference produit',
    'ref_produit',
    'sku',
    'sku produit',
    'code_produit',
    'code produit',
    'code article',
    'id_produit',
    'produit',
    'product_ref',
    'product',
  ],
  quantity: [
    'quantite',
    'quantité',
    'qte',
    'qté',
    'qty',
    'quantity',
  ],
  unitPrice: [
    'prix_unitaire',
    'prix unitaire',
    'pu',
    'prix',
    'prix vente',
    'prix_vente',
    'unit_price',
    'unitprice',
    'price',
  ],
  discountAmount: [
    'remise',
    'rabais',
    'ristourne',
    'reduction',
    'réduction',
    'discount',
    'discount_amount',
  ],
  paymentMethod: [
    'mode_paiement',
    'mode paiement',
    'methode paiement',
    'moyen paiement',
    'payment_method',
  ],
  paidAmount: [
    'montant_paye',
    'montant payé',
    'montant paye',
    'paye',
    'payé',
    'acompte',
    'encaisse',
    'paid_amount',
  ],
  notes: ['notes', 'note', 'observations', 'commentaire', 'remarques'],
};

export function autoDetectSaleMapping(headers: string[]): SaleImportFieldMapping {
  const mapping: SaleImportFieldMapping = {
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

  const normalized = headers.map((h) => ({
    original: h,
    norm: normalizeHeaderKey(h),
    noParen: normalizeHeaderKey(String(h ?? '').replace(/\([^)]*\)/g, ' ')),
  }));

  const used = new Set<string>();

  // Pass 1: exact match
  for (const [field, aliases] of Object.entries(SALE_FIELD_ALIASES) as [
    keyof SaleImportFieldMapping,
    string[],
  ][]) {
    for (const alias of aliases) {
      const normAlias = normalizeHeaderKey(alias);
      const hit = normalized.find(
        (h) => !used.has(h.original) && (h.norm === normAlias || h.noParen === normAlias)
      );
      if (hit) {
        mapping[field] = hit.original;
        used.add(hit.original);
        break;
      }
    }
  }

  // Pass 2: safe partial match
  for (const [field, aliases] of Object.entries(SALE_FIELD_ALIASES) as [
    keyof SaleImportFieldMapping,
    string[],
  ][]) {
    if (mapping[field]) continue;
    for (const alias of aliases) {
      const normAlias = normalizeHeaderKey(alias);
      if (normAlias.length < 3) continue;
      const hit = normalized.find(
        (h) =>
          !used.has(h.original) &&
          h.noParen.length >= 3 &&
          (h.noParen.includes(normAlias) || normAlias.includes(h.noParen))
      );
      if (hit) {
        mapping[field] = hit.original;
        used.add(hit.original);
        break;
      }
    }
  }

  return mapping;
}

export async function parseSaleImportFile(
  file: File
): Promise<{ headers: string[]; rows: Record<string, any>[] }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    return parseExcelRaw(buffer);
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    return parseCSVRaw(text);
  }
  throw new Error('Format non pris en charge. Utilisez un fichier .csv ou .xlsx.');
}

function parseDocumentType(raw: string): { status: SaleStatus | null; label: string } {
  const norm = normalizeHeaderKey(raw);
  if (!norm) return { status: null, label: '' };
  if (
    norm === 'vente' ||
    norm === 'ventes' ||
    norm === 'sale' ||
    norm === 'final' ||
    norm === 'facture' ||
    norm === 'vente validee' ||
    norm === 'definitive'
  ) {
    return { status: 'final', label: 'VENTE' };
  }
  if (
    norm === 'devis' ||
    norm === 'devis provisoire' ||
    norm === 'quotation' ||
    norm === 'quote' ||
    norm === 'proforma' ||
    norm === 'provisoire'
  ) {
    return { status: 'quotation', label: 'DEVIS' };
  }
  return { status: null, label: raw };
}

function parsePaymentMethodInput(raw: string): PaymentMethod {
  const norm = normalizeHeaderKey(raw);
  if (!norm) return 'cash';
  if (norm.includes('mobile') || norm.includes('wave') || norm.includes('orange') || norm.includes('mtn') || norm.includes('moov')) {
    return 'mobile_money';
  }
  if (norm.includes('carte') || norm.includes('card') || norm.includes('cb') || norm.includes('visa')) {
    return 'card';
  }
  if (norm.includes('virement') || norm.includes('bank') || norm.includes('transfer')) {
    return 'bank_transfer';
  }
  if (norm.includes('cheque') || norm.includes('check')) {
    return 'check';
  }
  return 'cash';
}

export function getAvailableProductStockAtLocation(
  product: Product,
  locationId: string,
  variationId?: string
): number {
  if (!locationId) return 0;
  if (variationId && Array.isArray(product.variations)) {
    const v = product.variations.find((vr) => vr.id === variationId);
    if (v) return Number(v.locationStock?.[locationId]) || 0;
  }
  if (product.type === 'variable' && Array.isArray(product.variations) && product.variations.length > 0) {
    const direct = product.locationStock?.[locationId];
    if (typeof direct === 'number' && direct > 0) return direct;
    return product.variations.reduce((sum, vr) => sum + (Number(vr.locationStock?.[locationId]) || 0), 0);
  }
  return Number(product.locationStock?.[locationId]) || 0;
}

function resolveProductReference(
  refRaw: string,
  products: Product[]
): { product?: Product; variationId?: string; variationName?: string; variationPrice?: number } {
  const clean = refRaw.trim();
  if (!clean) return {};
  const lower = clean.toLowerCase();

  // 1. Exact ID or SKU or Barcode
  for (const p of products) {
    if (p.id.toLowerCase() === lower || p.sku.trim().toLowerCase() === lower) {
      return { product: p };
    }
    if (p.barcode && p.barcode.trim().toLowerCase() === lower) {
      return { product: p };
    }
    if (p.type === 'variable' && Array.isArray(p.variations)) {
      for (const v of p.variations) {
        const varSku = `${p.sku.trim()}${v.skuSuffix || ''}`.toLowerCase();
        if (v.id.toLowerCase() === lower || varSku === lower) {
          return {
            product: p,
            variationId: v.id,
            variationName: v.name,
            variationPrice: v.sellingPrice,
          };
        }
      }
    }
  }

  // 2. Exact Product Name fallback
  const byName = products.find((p) => p.name.trim().toLowerCase() === lower);
  if (byName) return { product: byName };

  return {};
}

export function processAndValidateSaleRows(
  rawRows: Record<string, any>[],
  mapping: SaleImportFieldMapping,
  context: {
    locations: BusinessLocation[];
    allowedLocationIds?: string[];
    products: Product[];
    contacts: Contact[];
    users: User[];
    existingSales: Sale[];
    currentUser: User;
    fallbackLocationId?: string;
    allowFallbackLocation?: boolean;
  }
): {
  parsedLines: ParsedSaleImportLine[];
  groupedDocuments: GroupedSaleImportDocument[];
} {
  const {
    locations,
    allowedLocationIds,
    products,
    contacts,
    users,
    existingSales,
    currentUser,
    fallbackLocationId,
    allowFallbackLocation = false,
  } = context;

  const allowedLocSet =
    allowedLocationIds && allowedLocationIds.length > 0 && !allowedLocationIds.includes('all')
      ? new Set(allowedLocationIds)
      : null;

  const walkInContact =
    contacts.find((c) => isWalkInCustomer(c)) || {
      id: 'cnt-walkin',
      businessId: '',
      type: 'customer' as const,
      name: 'Client de Passage',
      phone: '',
      paymentTermsDays: 0,
      currentBalance: 0,
    };

  const existingInvoiceSet = new Set(
    existingSales.map((s) => s.invoiceNo.trim().toLowerCase())
  );

  // Track cumulative stock deductions per (productId|variationId|locationId) across all valid VENTE rows
  const stockPool = new Map<string, number>();
  const getRemainingStock = (prod: Product, locId: string, varId?: string): number => {
    const key = `${prod.id}::${varId || ''}::${locId}`;
    if (!stockPool.has(key)) {
      stockPool.set(key, getAvailableProductStockAtLocation(prod, locId, varId));
    }
    return stockPool.get(key) ?? 0;
  };
  const consumeStock = (prod: Product, locId: string, qty: number, varId?: string): number => {
    const key = `${prod.id}::${varId || ''}::${locId}`;
    const before = getRemainingStock(prod, locId, varId);
    const after = Math.max(0, before - qty);
    stockPool.set(key, after);
    return after;
  };

  // Track header consistency for rows sharing the same numero_document
  const docHeaderTracker = new Map<
    string,
    { status: SaleStatus | null; locationId: string; saleDate: string; firstRow: number }
  >();

  const parsedLines: ParsedSaleImportLine[] = rawRows.map((raw, idx) => {
    const rowIndex = idx + 1;
    const errors: string[] = [];
    const warnings: string[] = [];

    const invoiceNo = mapping.invoiceNo ? String(raw[mapping.invoiceNo] ?? '').trim() : '';
    const docTypeRaw = mapping.documentType ? String(raw[mapping.documentType] ?? '').trim() : '';
    const dateRaw = mapping.saleDate ? raw[mapping.saleDate] : '';
    const locationRefRaw = mapping.locationRef ? String(raw[mapping.locationRef] ?? '').trim() : '';
    const customerRefRaw = mapping.customerRef ? String(raw[mapping.customerRef] ?? '').trim() : '';
    const userRefRaw = mapping.userRef ? String(raw[mapping.userRef] ?? '').trim() : '';
    const productRefRaw = mapping.productRef ? String(raw[mapping.productRef] ?? '').trim() : '';
    const qtyRaw = mapping.quantity ? raw[mapping.quantity] : '';
    const priceRaw = mapping.unitPrice ? raw[mapping.unitPrice] : '';
    const discountRaw = mapping.discountAmount ? raw[mapping.discountAmount] : '';
    const paymentMethodRaw = mapping.paymentMethod ? String(raw[mapping.paymentMethod] ?? '').trim() : '';
    const paidRaw = mapping.paidAmount ? raw[mapping.paidAmount] : '';
    const notes = mapping.notes ? String(raw[mapping.notes] ?? '').trim() : '';

    // 1. numero_document
    if (!invoiceNo) {
      errors.push('Le champ obligatoire "numero_document" est vide.');
    }

    // 2. type_document (VENTE | DEVIS)
    const parsedType = parseDocumentType(docTypeRaw);
    if (!docTypeRaw) {
      errors.push('Le champ obligatoire "type_document" (VENTE ou DEVIS) est vide.');
    } else if (!parsedType.status) {
      errors.push(`Type de document invalide "${docTypeRaw}". Valeurs attendues : VENTE ou DEVIS.`);
    }
    const status: SaleStatus = parsedType.status || 'final';

    // 3. date_document
    const saleDate = normalizeSaleDateInput(dateRaw);
    if (dateRaw === '' || dateRaw === null || dateRaw === undefined) {
      errors.push('Le champ obligatoire "date_document" est vide.');
    } else if (!saleDate) {
      errors.push(`Date invalide "${String(dateRaw)}". Utilisez AAAA-MM-JJ ou JJ/MM/AAAA.`);
    }

    // 4. id_magasin (existence + RBAC store access)
    let matchedLocation: BusinessLocation | undefined;
    if (locationRefRaw) {
      const locLower = locationRefRaw.toLowerCase();
      matchedLocation = locations.find(
        (l) =>
          l.id.toLowerCase() === locLower ||
          (l.code && l.code.trim().toLowerCase() === locLower) ||
          l.name.trim().toLowerCase() === locLower
      );
      if (!matchedLocation) {
        errors.push(`Magasin introuvable ("id_magasin") : "${locationRefRaw}".`);
      } else if (allowedLocSet && !allowedLocSet.has(matchedLocation.id)) {
        errors.push(`Accès refusé au magasin "${matchedLocation.name}" selon vos permissions.`);
      }
    } else if (allowFallbackLocation && fallbackLocationId) {
      matchedLocation = locations.find((l) => l.id === fallbackLocationId);
      if (!matchedLocation) {
        errors.push('Le champ obligatoire "id_magasin" est vide.');
      } else {
        warnings.push(`Magasin vide -> affecté au magasin par défaut (${matchedLocation.name}).`);
      }
    } else {
      errors.push('Le champ obligatoire "id_magasin" est vide.');
    }

    // 5. reference_produit (existence in active business catalog)
    const resolvedProd = resolveProductReference(productRefRaw, products);
    const matchedProduct = resolvedProd.product;
    if (!productRefRaw) {
      errors.push('Le champ obligatoire "reference_produit" est vide.');
    } else if (!matchedProduct) {
      errors.push(`Produit introuvable dans le catalogue ("reference_produit") : "${productRefRaw}".`);
    }

    // 6. id_client (Customer resolution)
    let matchedCustomer: Contact = walkInContact;
    if (customerRefRaw) {
      const custLower = customerRefRaw.toLowerCase();
      if (
        custLower === 'particulier' ||
        custLower === 'passage' ||
        custLower === 'client de passage' ||
        custLower === 'walk-in' ||
        custLower === 'walkin'
      ) {
        matchedCustomer = walkInContact;
      } else {
        const foundCust = contacts.find(
          (c) =>
            (c.type === 'customer' || c.type === 'both') &&
            (c.id.toLowerCase() === custLower ||
              c.name.trim().toLowerCase() === custLower ||
              (c.companyName && c.companyName.trim().toLowerCase() === custLower) ||
              (c.phone && c.phone.trim().toLowerCase() === custLower))
        );
        if (foundCust) {
          matchedCustomer = foundCust;
        } else {
          warnings.push(`Client "${customerRefRaw}" introuvable -> rattaché à "${walkInContact.name}".`);
        }
      }
    }

    // 7. id_utilisateur (Seller resolution)
    let matchedUser: User = currentUser;
    if (userRefRaw) {
      const userLower = userRefRaw.toLowerCase();
      const foundUser = users.find(
        (u) =>
          u.id.toLowerCase() === userLower ||
          u.email.trim().toLowerCase() === userLower ||
          u.name.trim().toLowerCase() === userLower
      );
      if (foundUser) {
        matchedUser = foundUser;
      } else {
        warnings.push(`Utilisateur "${userRefRaw}" introuvable -> rattaché à ${currentUser.name}.`);
      }
    }

    // 8. quantite, prix_unitaire, remise validation
    const parsedQty = parseCleanNumber(qtyRaw, NaN);
    if (qtyRaw === '' || qtyRaw === null || qtyRaw === undefined || Number.isNaN(parsedQty)) {
      errors.push('La quantité ("quantite") est obligatoire et doit être numérique.');
    } else if (parsedQty <= 0) {
      errors.push(`Quantité invalide (${parsedQty}) : doit être strictement supérieure à 0.`);
    }
    const quantity = !Number.isNaN(parsedQty) && parsedQty > 0 ? parsedQty : 0;

    const hasPriceInput =
      mapping.unitPrice && priceRaw !== '' && priceRaw !== null && priceRaw !== undefined;
    let parsedPrice = hasPriceInput
      ? parseCleanNumber(priceRaw, NaN)
      : matchedProduct
      ? resolvedProd.variationPrice ?? matchedProduct.sellingPrice
      : 0;

    if (hasPriceInput && (Number.isNaN(parsedPrice) || parsedPrice < 0)) {
      errors.push(`Prix unitaire invalide ("${String(priceRaw)}") : doit être >= 0.`);
      parsedPrice = 0;
    } else if (!hasPriceInput && matchedProduct) {
      warnings.push(`Prix unitaire absent -> tarif catalogue utilisé (${parsedPrice}).`);
    }
    const unitPrice = Math.max(0, parsedPrice);

    const hasDiscountInput =
      mapping.discountAmount &&
      discountRaw !== '' &&
      discountRaw !== null &&
      discountRaw !== undefined;
    const parsedDiscount = hasDiscountInput ? parseCleanNumber(discountRaw, NaN) : 0;
    if (hasDiscountInput && (Number.isNaN(parsedDiscount) || parsedDiscount < 0)) {
      errors.push(`Remise invalide ("${String(discountRaw)}") : doit être >= 0.`);
    }
    const discountAmount = !Number.isNaN(parsedDiscount) && parsedDiscount > 0 ? parsedDiscount : 0;
    const grossLine = quantity * unitPrice;
    if (quantity > 0 && discountAmount > grossLine) {
      errors.push(
        `Cohérence montants : la remise (${discountAmount}) dépasse le brut ligne (${grossLine}).`
      );
    }
    const lineSubtotal = Math.max(0, grossLine - discountAmount);

    let paidAmount: number | undefined = undefined;
    if (mapping.paidAmount && paidRaw !== '' && paidRaw !== null && paidRaw !== undefined) {
      const pAmt = parseCleanNumber(paidRaw, NaN);
      if (Number.isNaN(pAmt) || pAmt < 0) {
        errors.push(`Montant payé invalide ("${String(paidRaw)}") : doit être >= 0.`);
      } else {
        paidAmount = pAmt;
      }
    }

    // 9. Document-level consistency when multiple lines share the same numero_document
    if (invoiceNo) {
      const docKey = invoiceNo.toLowerCase();
      const prevHeader = docHeaderTracker.get(docKey);
      const locId = matchedLocation?.id || '';
      if (!prevHeader) {
        docHeaderTracker.set(docKey, {
          status: parsedType.status,
          locationId: locId,
          saleDate,
          firstRow: rowIndex,
        });
      } else {
        if (parsedType.status && prevHeader.status && prevHeader.status !== parsedType.status) {
          errors.push(
            `Conflit sur "${invoiceNo}" : type_document différent de la ligne ${prevHeader.firstRow}.`
          );
        }
        if (locId && prevHeader.locationId && prevHeader.locationId !== locId) {
          errors.push(
            `Conflit sur "${invoiceNo}" : magasin différent de la ligne ${prevHeader.firstRow}.`
          );
        }
        if (saleDate && prevHeader.saleDate && prevHeader.saleDate !== saleDate) {
          errors.push(
            `Conflit sur "${invoiceNo}" : date différente de la ligne ${prevHeader.firstRow}.`
          );
        }
      }
    }

    // 10. Stock availability check
    let availableStockBefore = 0;
    let remainingStockAfter = 0;

    if (matchedProduct && matchedLocation) {
      availableStockBefore = getRemainingStock(
        matchedProduct,
        matchedLocation.id,
        resolvedProd.variationId
      );
      if (status === 'final' && quantity > 0) {
        if (availableStockBefore < quantity) {
          errors.push(
            `Stock insuffisant dans "${matchedLocation.name}" pour "${matchedProduct.sku}" : demandé ${quantity}, disponible ${availableStockBefore}.`
          );
          remainingStockAfter = availableStockBefore;
        } else if (errors.length === 0) {
          remainingStockAfter = consumeStock(
            matchedProduct,
            matchedLocation.id,
            quantity,
            resolvedProd.variationId
          );
        } else {
          remainingStockAfter = availableStockBefore;
        }
      } else {
        remainingStockAfter = availableStockBefore;
        if (status === 'quotation' && quantity > availableStockBefore) {
          warnings.push(
            `Devis : stock actuel (${availableStockBefore}) inférieur à la quantité demandée (${quantity}), aucune déduction appliquée.`
          );
        }
      }
    }

    const paymentMethod = parsePaymentMethodInput(paymentMethodRaw);
    const productDisplayName = matchedProduct
      ? resolvedProd.variationName
        ? `${matchedProduct.name} (${resolvedProd.variationName})`
        : matchedProduct.name
      : productRefRaw || '-';

    return {
      rowIndex,
      raw,
      mapped: {
        invoiceNo,
        documentTypeRaw: docTypeRaw,
        status,
        saleDate,
        locationRefRaw,
        locationId: matchedLocation?.id || '',
        locationName: matchedLocation?.name || locationRefRaw || '-',
        customerRefRaw,
        customerId: matchedCustomer.id,
        customerName: matchedCustomer.name,
        userRefRaw,
        userId: matchedUser.id,
        userName: matchedUser.name,
        productRefRaw,
        productId: matchedProduct?.id || '',
        variationId: resolvedProd.variationId,
        productName: productDisplayName,
        productSku: matchedProduct
          ? resolvedProd.variationId && matchedProduct.variations
            ? `${matchedProduct.sku}${
                matchedProduct.variations.find((v) => v.id === resolvedProd.variationId)?.skuSuffix || ''
              }`
            : matchedProduct.sku
          : productRefRaw || '-',
        quantity,
        unitPrice,
        discountAmount,
        taxRate: matchedProduct?.taxRate || 0,
        lineSubtotal,
        paymentMethod,
        paidAmount,
        notes,
        availableStockBefore,
        remainingStockAfter,
      },
      isValid: errors.length === 0,
      errors,
      warnings,
    };
  });

  // Group into Documents preserving order
  const groupsMap = new Map<string, GroupedSaleImportDocument>();

  parsedLines.forEach((line) => {
    const key = (line.mapped.invoiceNo || `__ROW_${line.rowIndex}`).toLowerCase();
    const existingGroup = groupsMap.get(key);

    if (!existingGroup) {
      const isDup = line.mapped.invoiceNo
        ? existingInvoiceSet.has(line.mapped.invoiceNo.toLowerCase())
        : false;
      const docErrors = [...line.errors];
      const docWarnings = [...line.warnings];
      if (isDup) {
        docWarnings.push(`Le document "${line.mapped.invoiceNo}" existe déjà dans l'historique.`);
      }

      groupsMap.set(key, {
        invoiceNo: line.mapped.invoiceNo || `LIGNE-${line.rowIndex}`,
        status: line.mapped.status,
        saleDate: line.mapped.saleDate,
        locationId: line.mapped.locationId,
        locationName: line.mapped.locationName,
        customerId: line.mapped.customerId,
        customerName: line.mapped.customerName,
        userId: line.mapped.userId,
        userName: line.mapped.userName,
        paymentMethod: line.mapped.paymentMethod,
        paidAmount: line.mapped.paidAmount,
        notes: line.mapped.notes,
        isValid: line.isValid,
        isDuplicate: isDup,
        errors: docErrors,
        warnings: docWarnings,
        lines: [line],
        totalQuantity: line.mapped.quantity,
        totalDiscount: line.mapped.discountAmount,
        totalTax: 0,
        totalAmount: line.mapped.lineSubtotal,
      });
    } else {
      existingGroup.lines.push(line);
      if (!line.isValid) {
        existingGroup.isValid = false;
        existingGroup.errors.push(...line.errors);
      }
      if (line.warnings.length > 0) {
        existingGroup.warnings.push(...line.warnings);
      }
      if (existingGroup.paidAmount === undefined && line.mapped.paidAmount !== undefined) {
        existingGroup.paidAmount = line.mapped.paidAmount;
      }
      if (!existingGroup.notes && line.mapped.notes) {
        existingGroup.notes = line.mapped.notes;
      }
      existingGroup.totalQuantity += line.mapped.quantity;
      existingGroup.totalDiscount += line.mapped.discountAmount;
      existingGroup.totalAmount += line.mapped.lineSubtotal;
    }
  });

  const groupedDocuments = Array.from(groupsMap.values()).map((doc) => {
    // Compute inclusive/indicative VAT share from catalog prices (matches POS/SaleManager behavior where unitPrice is TTC)
    const computedTax = doc.lines.reduce((sum, l) => {
      const rate = l.mapped.taxRate || 0;
      if (rate <= 0 || l.mapped.lineSubtotal <= 0) return sum;
      return sum + Math.round(l.mapped.lineSubtotal - l.mapped.lineSubtotal / (1 + rate / 100));
    }, 0);
    return {
      ...doc,
      totalTax: computedTax,
      errors: Array.from(new Set(doc.errors)),
      warnings: Array.from(new Set(doc.warnings)),
    };
  });

  return { parsedLines, groupedDocuments };
}

export function generateSaleImportTemplate(
  format: 'xlsx' | 'csv',
  context?: {
    locations?: BusinessLocation[];
    products?: Product[];
    contacts?: Contact[];
    currentUser?: User;
  }
): void {
  const loc1 = context?.locations?.[0]?.code || context?.locations?.[0]?.id || 'ABJ-PLT-01';
  const loc2 = context?.locations?.[1]?.code || context?.locations?.[1]?.id || loc1;
  const prod1 = context?.products?.[0];
  const prod2 = context?.products?.[1] || prod1;
  const cust1 =
    context?.contacts?.find((c) => (c.type === 'customer' || c.type === 'both') && !isWalkInCustomer(c))
      ?.id || 'Client de Passage';
  const user1 = context?.currentUser?.id || 'usr-1';
  const todayStr = new Date().toISOString().split('T')[0];

  const sampleData = [
    {
      numero_document: 'FAC-IMP-2026-001',
      type_document: 'VENTE',
      date_document: todayStr,
      id_magasin: loc1,
      id_client: cust1,
      id_utilisateur: user1,
      reference_produit: prod1?.sku || 'PRD-001',
      quantite: 1,
      prix_unitaire: prod1?.sellingPrice || 15000,
      remise: 0,
      mode_paiement: 'cash',
      montant_paye: prod1?.sellingPrice || 15000,
      notes: 'Vente comptoir importée',
    },
    {
      numero_document: 'FAC-IMP-2026-001',
      type_document: 'VENTE',
      date_document: todayStr,
      id_magasin: loc1,
      id_client: cust1,
      id_utilisateur: user1,
      reference_produit: prod2?.sku || 'PRD-002',
      quantite: 2,
      prix_unitaire: prod2?.sellingPrice || 7500,
      remise: 500,
      mode_paiement: 'cash',
      montant_paye: prod1?.sellingPrice || 15000,
      notes: 'Deuxième ligne de la même facture',
    },
    {
      numero_document: 'DEV-IMP-2026-001',
      type_document: 'DEVIS',
      date_document: todayStr,
      id_magasin: loc2,
      id_client: 'Client de Passage',
      id_utilisateur: user1,
      reference_produit: prod1?.sku || 'PRD-001',
      quantite: 3,
      prix_unitaire: prod1?.sellingPrice || 15000,
      remise: 1000,
      mode_paiement: 'bank_transfer',
      montant_paye: 0,
      notes: 'Devis provisoire (ne déduit pas le stock)',
    },
  ];

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(sampleData);
    ws['!cols'] = [
      { wch: 20 }, { wch: 15 }, { wch: 14 }, { wch: 16 }, { wch: 20 },
      { wch: 16 }, { wch: 20 }, { wch: 10 }, { wch: 14 }, { wch: 12 },
      { wch: 16 }, { wch: 14 }, { wch: 30 },
    ];

    const instructions = [
      { Colonne: 'numero_document', Obligatoire: 'OUI', Format_et_Regles: 'Référence unique de facture/devis. Plusieurs lignes avec le même numéro sont regroupées dans un seul document.' },
      { Colonne: 'type_document', Obligatoire: 'OUI', Format_et_Regles: 'VENTE (déduit le stock physique + mouvement VENTE) ou DEVIS (n’affecte pas le stock).' },
      { Colonne: 'date_document', Obligatoire: 'OUI', Format_et_Regles: 'Date au format AAAA-MM-JJ ou JJ/MM/AAAA.' },
      { Colonne: 'id_magasin', Obligatoire: 'OUI', Format_et_Regles: 'ID, Code magasin (ex: ABJ-PLT-01) ou Nom exact du magasin.' },
      { Colonne: 'id_client', Obligatoire: 'NON', Format_et_Regles: 'ID, Nom ou Société du client (ou "Client de Passage" / vide).' },
      { Colonne: 'id_utilisateur', Obligatoire: 'NON', Format_et_Regles: 'ID, Email ou Nom du vendeur (par défaut utilisateur connecté).' },
      { Colonne: 'reference_produit', Obligatoire: 'OUI', Format_et_Regles: 'SKU, Code-barres, ID ou Nom exact du produit.' },
      { Colonne: 'quantite', Obligatoire: 'OUI', Format_et_Regles: 'Nombre strictement positif (> 0). Contrôle du stock disponible si VENTE.' },
      { Colonne: 'prix_unitaire', Obligatoire: 'NON', Format_et_Regles: 'Prix unitaire (>= 0). Si vide, utilise le prix de vente catalogue.' },
      { Colonne: 'remise', Obligatoire: 'NON', Format_et_Regles: 'Remise sur la ligne (>= 0 et <= quantite * prix_unitaire).' },
      { Colonne: 'mode_paiement', Obligatoire: 'NON', Format_et_Regles: 'cash, mobile_money, card, bank_transfer, check.' },
      { Colonne: 'montant_paye', Obligatoire: 'NON', Format_et_Regles: 'Montant encaissé sur le document (calcul auto Payé / Partiel / Non Payé).' },
      { Colonne: 'notes', Obligatoire: 'NON', Format_et_Regles: 'Observations libres.' },
    ];
    const wsGuide = XLSX.utils.json_to_sheet(instructions);
    wsGuide['!cols'] = [{ wch: 20 }, { wch: 14 }, { wch: 75 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Modele_Ventes_Devis');
    XLSX.utils.book_append_sheet(wb, wsGuide, 'Instructions');
    XLSX.writeFile(wb, 'modele_import_ventes_devis.xlsx');
  } else {
    const headers = Object.keys(sampleData[0]);
    const rows = sampleData.map((r) => headers.map((h) => (r as any)[h]));
    const escapeCell = (val: any) => {
      if (val === null || val === undefined) return '""';
      return `"${String(val).replace(/"/g, '""')}"`;
    };
    const csvContent = [headers, ...rows].map((r) => r.map(escapeCell).join(';')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'modele_import_ventes_devis.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

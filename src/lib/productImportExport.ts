import * as XLSX from 'xlsx';
import { Product, Category, Brand, Unit } from '../types';

export interface ImportFieldMapping {
  name: string;
  sku: string;
  barcode: string;
  category: string;
  brand: string;
  unit: string;
  purchasePrice: string;
  profitMargin: string;
  sellingPrice: string;
  taxRate: string;
  stockQuantity: string;
  alertQuantity: string;
  description: string;
}

export interface ParsedImportRow {
  rowIndex: number;
  raw: Record<string, any>;
  mapped: {
    name: string;
    sku: string;
    barcode: string;
    categoryName: string;
    brandName: string;
    unitShortName: string;
    purchasePrice: number;
    profitMargin: number;
    sellingPrice: number;
    taxRate: number;
    stockQuantity: number;
    hasStockValue: boolean;
    alertQuantity: number;
    description: string;
  };
  isValid: boolean;
  errors: string[];
  warnings: string[];
  isDuplicateSku: boolean;
  duplicateAction?: 'update' | 'skip' | 'unique_sku';
}

// Field aliases for smart auto-detection
const FIELD_ALIASES: Record<keyof ImportFieldMapping, string[]> = {
  name: [
    'nom',
    'nom du produit',
    'nom produit',
    'nom article',
    'libelle',
    'libellé',
    'designation',
    'désignation',
    'designation produit',
    'désignation produit',
    'designation article',
    'product',
    'product name',
    'produit',
    'article',
    'description article',
    'title',
    'intitule',
    'intitulé',
  ],
  sku: [
    'sku',
    'sku reference',
    'sku / reference',
    'code',
    'code article',
    'code produit',
    'reference',
    'référence',
    'ref',
    'ref article',
    'ref produit',
    'code_article',
    'item_code',
    'item code',
  ],
  barcode: ['barcode', 'code-barres', 'code barres', 'code_barre', 'code barre', 'ean', 'ean13', 'ean-13', 'upc', 'gtin'],
  category: ['categorie', 'catégorie', 'category', 'famille', 'rayon', 'classification'],
  brand: ['marque', 'brand', 'fabricant', 'constructeur', 'maker'],
  unit: ['unite', 'unité', 'unit', 'mesure', 'uom', 'unite de mesure', 'unite_mesure', 'conditionnement'],
  sellingPrice: [
    'prix vente',
    'prix de vente',
    'prix_vente',
    'prix vente ttc',
    'prix de vente ttc',
    'prix vente ht',
    'prix de vente ht',
    'prix public',
    'price',
    'selling price',
    'prix ttc',
    'pv ttc',
    'pvttc',
    'tarif vente',
    'tarif ttc',
    'tarif',
    'pv',
    'prix unitaire',
    'prix',
  ],
  purchasePrice: [
    'prix achat',
    "prix d'achat",
    'prix d achat',
    'prix_achat',
    'cout',
    'coût',
    'cost',
    'cost price',
    'achat ht',
    'prix achat ht',
    "prix d'achat ht",
    'prix d achat ht',
    'pa ht',
    'pa',
    'pu achat',
    'cout achat',
    'coût achat',
    'prix fournisseur',
    'prix revient',
  ],
  profitMargin: ['marge', 'marge %', 'marge beneficiaire', 'marge bénéficiaire', 'profit margin', 'margin', 'taux marge', 'marge pct'],
  taxRate: ['tva', 'taux tva', 'tax', 'tax rate', 'tva %', 'taux tva %', 'taxe', 'taux de tva', 'vat'],
  stockQuantity: [
    'stock actuel',
    'stock initial',
    'stock disponible',
    'stock physique',
    'stock magasin',
    'nouveau stock',
    'quantite stock',
    'quantite en stock',
    'quantité stock',
    'quantité en stock',
    'quantite disponible',
    'quantité disponible',
    'qte stock',
    'qté stock',
    'stock_actuel',
    'stock_initial',
    'stock dispo',
    'current stock',
    'stock',
    'quantite',
    'quantité',
    'qte',
    'qty',
    'quantity',
    'inventaire',
  ],
  alertQuantity: ['seuil alerte', 'alerte', 'stock min', 'min stock', 'seuil', 'seuil reappro', 'seuil réappro', 'alert_quantity', 'stock securite'],
  description: ['description', 'notes', 'remarques', 'details', 'détails', 'commentaire', 'caracteristiques'],
};

/**
 * Normalizes text for matching header column names
 */
export function normalizeHeaderKey(key: string): string {
  return String(key ?? '')
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // remove accents
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeHeaderWithoutUnitSuffix(key: string): string {
  // Strip parenthetical currency / unit hints e.g. "Prix Achat HT (FCFA)" -> "Prix Achat HT"
  return normalizeHeaderKey(String(key ?? '').replace(/\([^)]*\)/g, ' '));
}

function isExcludedPartialHeader(field: keyof ImportFieldMapping, normalizedHeader: string): boolean {
  if (field === 'stockQuantity') {
    return (
      normalizedHeader.includes('valeur') ||
      normalizedHeader.includes('statut') ||
      normalizedHeader.includes('seuil') ||
      normalizedHeader.includes('alerte') ||
      normalizedHeader.includes('min')
    );
  }
  if (field === 'purchasePrice' || field === 'sellingPrice' || field === 'profitMargin') {
    return normalizedHeader.includes('valeur stock') || normalizedHeader.includes('marge brute potentielle');
  }
  if (field === 'category') {
    return normalizedHeader.includes('sous categorie');
  }
  return false;
}

/**
 * Guess mapping from file headers
 */
export function autoDetectMapping(headers: string[]): ImportFieldMapping {
  const mapping: ImportFieldMapping = {
    name: '',
    sku: '',
    barcode: '',
    category: '',
    brand: '',
    unit: '',
    purchasePrice: '',
    profitMargin: '',
    sellingPrice: '',
    taxRate: '',
    stockQuantity: '',
    alertQuantity: '',
    description: '',
  };

  const normalizedHeaders = headers.map((h) => ({
    original: h,
    normalized: normalizeHeaderKey(h),
    withoutUnit: normalizeHeaderWithoutUnitSuffix(h),
  }));

  const usedHeaders = new Set<string>();

  // Pass 1: exact match (including stripping currency/unit suffix in parentheses)
  for (const [field, aliases] of Object.entries(FIELD_ALIASES) as [keyof ImportFieldMapping, string[]][]) {
    for (const alias of aliases) {
      const normAlias = normalizeHeaderKey(alias);
      const found = normalizedHeaders.find(
        (h) =>
          !usedHeaders.has(h.original) &&
          (h.normalized === normAlias || h.withoutUnit === normAlias)
      );
      if (found) {
        mapping[field] = found.original;
        usedHeaders.add(found.original);
        break;
      }
    }
  }

  // Pass 2: safe partial match for remaining unmapped fields
  for (const [field, aliases] of Object.entries(FIELD_ALIASES) as [keyof ImportFieldMapping, string[]][]) {
    if (mapping[field]) continue;

    for (const alias of aliases) {
      const normAlias = normalizeHeaderKey(alias);
      if (normAlias.length < 3) continue;

      const found = normalizedHeaders.find((h) => {
        if (usedHeaders.has(h.original)) return false;
        if (h.withoutUnit.length < 3) return false;
        if (isExcludedPartialHeader(field, h.withoutUnit)) return false;
        return h.withoutUnit.includes(normAlias) || normAlias.includes(h.withoutUnit);
      });

      if (found) {
        mapping[field] = found.original;
        usedHeaders.add(found.original);
        break;
      }
    }
  }

  return mapping;
}

function buildUniqueHeadersWithIndices(rawHeaders: string[]): { header: string; colIndex: number }[] {
  const result: { header: string; colIndex: number }[] = [];
  const counts = new Map<string, number>();

  rawHeaders.forEach((raw, colIndex) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return;
    const seen = counts.get(trimmed) || 0;
    counts.set(trimmed, seen + 1);
    const header = seen === 0 ? trimmed : `${trimmed} (${seen + 1})`;
    result.push({ header, colIndex });
  });

  return result;
}

function detectDelimiterFromSamples(sampleLines: string[]): string {
  const countCharOutsideQuotes = (line: string, target: string): number => {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === target && !inQuotes) {
        count++;
      }
    }
    return count;
  };

  let semicolonCount = 0;
  let commaCount = 0;
  let tabCount = 0;

  for (const line of sampleLines.slice(0, 10)) {
    semicolonCount += countCharOutsideQuotes(line, ';');
    commaCount += countCharOutsideQuotes(line, ',');
    tabCount += countCharOutsideQuotes(line, '\t');
  }

  if (semicolonCount >= commaCount && semicolonCount >= tabCount && semicolonCount > 0) {
    return ';';
  }
  if (tabCount > commaCount && tabCount > semicolonCount) {
    return '\t';
  }
  return ',';
}

function findLikelyHeaderRowIndex(rows: any[][]): number {
  const firstNonEmpty = rows.findIndex(
    (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim().length > 0)
  );
  if (firstNonEmpty === -1) return -1;

  const nonEmptyCount = (row: any[]) =>
    row.filter((cell) => String(cell ?? '').trim().length > 0).length;

  // If the first non-empty row only has 1 cell (e.g., report title banner) and a multi-column header follows soon, use that
  if (nonEmptyCount(rows[firstNonEmpty]) <= 1) {
    const maxLookahead = Math.min(rows.length, firstNonEmpty + 6);
    for (let idx = firstNonEmpty + 1; idx < maxLookahead; idx++) {
      if (Array.isArray(rows[idx]) && nonEmptyCount(rows[idx]) >= 2) {
        return idx;
      }
    }
  }

  return firstNonEmpty;
}

/**
 * Parse CSV raw string with multi-delimiter, Excel sep= directive, title-row skip, and quoted text support
 */
export function parseCSVRaw(csvText: string): { headers: string[]; rows: Record<string, any>[] } {
  // Strip UTF-8 BOM if present
  let cleanText = csvText;
  if (cleanText.charCodeAt(0) === 0xfeff) {
    cleanText = cleanText.slice(1);
  }

  // Check for Excel "sep=;" / "sep=," / "sep=\t" directive on the first non-empty line
  let explicitDelimiter: string | null = null;
  const directiveMatch = cleanText.match(/^(?:[ \t]*\r?\n)*sep=(.|\\t)[ \t]*(?:\r?\n|$)/i);
  if (directiveMatch) {
    explicitDelimiter = directiveMatch[1] === '\\t' ? '\t' : directiveMatch[1];
    cleanText = cleanText.slice(directiveMatch[0].length);
  }

  // Detect delimiter from first non-empty lines
  const rawLines = cleanText
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) {
    return { headers: [], rows: [] };
  }

  const delimiter = explicitDelimiter || detectDelimiterFromSamples(rawLines);

  // Robust line/cell parsing with quotes
  const lines: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let insideQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const char = cleanText[i];
    const nextChar = cleanText[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentCell += '"';
        i++; // skip escaped quote
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === delimiter && !insideQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      currentRow.push(currentCell.trim());
      currentCell = '';
      if (currentRow.some((c) => c.length > 0)) {
        lines.push(currentRow);
      }
      currentRow = [];
    } else {
      currentCell += char;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c.length > 0)) {
      lines.push(currentRow);
    }
  }

  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }

  const headerRowIndex = findLikelyHeaderRowIndex(lines);
  if (headerRowIndex === -1) {
    return { headers: [], rows: [] };
  }

  // Preserve original column indices even if there are blank columns in the header row
  const indexedHeaders = buildUniqueHeadersWithIndices(lines[headerRowIndex]);
  if (indexedHeaders.length === 0) {
    return { headers: [], rows: [] };
  }
  const headers = indexedHeaders.map((h) => h.header);

  const rows: Record<string, any>[] = [];
  for (let r = headerRowIndex + 1; r < lines.length; r++) {
    const line = lines[r];
    const rowObj: Record<string, any> = {};
    let hasValue = false;
    for (const { header, colIndex } of indexedHeaders) {
      const val = line[colIndex] !== undefined ? line[colIndex] : '';
      if (val !== '') hasValue = true;
      rowObj[header] = val;
    }
    if (hasValue) {
      rows.push(rowObj);
    }
  }

  return { headers, rows };
}

/**
 * Parse Excel file (Buffer or ArrayBuffer) using XLSX
 */
export function parseExcelRaw(data: ArrayBuffer): { headers: string[]; rows: Record<string, any>[] } {
  const workbook = XLSX.read(data, { type: 'array' });
  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    return { headers: [], rows: [] };
  }

  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;

    const jsonData: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
    const headerRowIndex = findLikelyHeaderRowIndex(jsonData);
    if (headerRowIndex === -1) continue;

    const rawHeaders = (jsonData[headerRowIndex] || []).map((h: any) => String(h ?? '').trim());
    const indexedHeaders = buildUniqueHeadersWithIndices(rawHeaders);
    if (indexedHeaders.length === 0) continue;

    const headers = indexedHeaders.map((h) => h.header);
    const rows: Record<string, any>[] = [];

    for (let r = headerRowIndex + 1; r < jsonData.length; r++) {
      const line = jsonData[r] || [];
      const rowObj: Record<string, any> = {};
      let hasValue = false;
      for (const { header, colIndex } of indexedHeaders) {
        const val = line[colIndex] !== undefined ? line[colIndex] : '';
        if (val !== '' && val !== null && val !== undefined) {
          hasValue = true;
        }
        rowObj[header] = val;
      }
      if (hasValue) {
        rows.push(rowObj);
      }
    }

    if (rows.length > 0) {
      return { headers, rows };
    }
  }

  return { headers: [], rows: [] };
}

/**
 * Clean & parse number values (handles European decimals like 1 500,50 or 1500.50 or currencies like 10 000 FCFA)
 */
export function parseCleanNumber(val: any, defaultVal: number = 0): number {
  if (val === null || val === undefined || val === '') return defaultVal;
  if (typeof val === 'number') return isNaN(val) ? defaultVal : val;

  let str = String(val)
    .replace(/[\u00A0\u202F\s]/g, '')
    .replace(/[^\d.,-]/g, '')
    .trim();

  // Keep only a leading minus sign if present
  if (str.includes('-')) {
    const isNegative = str.startsWith('-');
    str = (isNegative ? '-' : '') + str.replace(/-/g, '');
  }

  if (!str || str === '-') return defaultVal;

  // If contains comma and dot, e.g. 1,500.50 or 1.500,50
  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      const clean = str.replace(/\./g, '').replace(',', '.');
      const num = parseFloat(clean);
      return isNaN(num) ? defaultVal : num;
    } else {
      const clean = str.replace(/,/g, '');
      const num = parseFloat(clean);
      return isNaN(num) ? defaultVal : num;
    }
  }

  // If only comma, replace with dot
  if (str.includes(',')) {
    const clean = str.replace(',', '.');
    const num = parseFloat(clean);
    return isNaN(num) ? defaultVal : num;
  }

  const num = parseFloat(str);
  return isNaN(num) ? defaultVal : num;
}

function findExistingProductMatch(
  existingProducts: Product[],
  sku: string,
  barcode: string
): Product | undefined {
  const normSku = String(sku || '').trim().toLowerCase();
  if (normSku) {
    const direct = existingProducts.find(
      (p) => String(p?.sku || '').trim().toLowerCase() === normSku
    );
    if (direct) return direct;

    // Also match exported variation SKUs (${p.sku}${v.skuSuffix})
    const byVariation = existingProducts.find(
      (p) =>
        p?.type === 'variable' &&
        Array.isArray(p.variations) &&
        p.variations.some(
          (v) => `${String(p.sku || '').trim()}${v?.skuSuffix || ''}`.toLowerCase() === normSku
        )
    );
    if (byVariation) return byVariation;
  }

  const normBarcode = String(barcode || '').trim().toLowerCase();
  if (normBarcode) {
    return existingProducts.find(
      (p) => String(p?.barcode || '').trim().toLowerCase() === normBarcode
    );
  }
  return undefined;
}

/**
 * Process and validate rows using the field mapping and business existing data
 */
export function processAndValidateRows(
  rawRows: Record<string, any>[],
  mapping: ImportFieldMapping,
  existingProducts: Product[],
  defaultProfitMargin: number = 25,
  defaultTaxRate: number = 18
): ParsedImportRow[] {
  const seenSkusInFile = new Set<string>();
  const hasStockColumn = Boolean(mapping.stockQuantity);
  const batchSeed = Date.now().toString().slice(-5);

  return rawRows.map((raw, index) => {
    const errors: string[] = [];
    const warnings: string[] = [];

    let rawName = mapping.name ? String(raw[mapping.name] ?? '').trim() : '';
    let rawSku = mapping.sku ? String(raw[mapping.sku] ?? '').trim() : '';
    const rawBarcode = mapping.barcode ? String(raw[mapping.barcode] ?? '').trim() : '';
    const rawCategory = mapping.category ? String(raw[mapping.category] ?? '').trim() : '';
    const rawBrand = mapping.brand ? String(raw[mapping.brand] ?? '').trim() : '';
    const rawUnit = mapping.unit ? String(raw[mapping.unit] ?? '').trim() : '';
    const rawDesc = mapping.description ? String(raw[mapping.description] ?? '').trim() : '';

    // Check existing product by SKU (including variation SKU) or barcode
    const existingMatch = findExistingProductMatch(existingProducts, rawSku, rawBarcode);
    if (!rawSku && existingMatch) {
      rawSku = String(existingMatch.sku || '');
    }
    if (!rawName && existingMatch) {
      rawName = String(existingMatch.name || '');
    }

    // Numeric fields
    const purchasePrice = parseCleanNumber(
      mapping.purchasePrice ? raw[mapping.purchasePrice] : null,
      existingMatch ? existingMatch.purchasePrice : 0
    );
    let profitMargin = parseCleanNumber(
      mapping.profitMargin ? raw[mapping.profitMargin] : null,
      existingMatch ? existingMatch.profitMargin : defaultProfitMargin
    );
    let sellingPrice = parseCleanNumber(
      mapping.sellingPrice ? raw[mapping.sellingPrice] : null,
      existingMatch ? existingMatch.sellingPrice : 0
    );
    const taxRate = parseCleanNumber(
      mapping.taxRate ? raw[mapping.taxRate] : null,
      existingMatch ? existingMatch.taxRate : defaultTaxRate
    );

    const rawStockCell = hasStockColumn ? raw[mapping.stockQuantity] : undefined;
    const hasStockValue =
      hasStockColumn &&
      rawStockCell !== undefined &&
      rawStockCell !== null &&
      String(rawStockCell).trim() !== '';
    const rawStockParsed = hasStockValue ? parseCleanNumber(rawStockCell, NaN) : 0;
    const stockQuantity = Number.isNaN(rawStockParsed) ? 0 : Math.max(0, rawStockParsed);

    if (hasStockValue && (Number.isNaN(rawStockParsed) || rawStockParsed < 0)) {
      errors.push('La quantité de stock doit être un nombre positif ou nul.');
    }

    const alertQuantity = Math.max(
      0,
      parseCleanNumber(
        mapping.alertQuantity ? raw[mapping.alertQuantity] : null,
        existingMatch ? existingMatch.alertQuantity : 5
      )
    );

    // Validations
    if (!rawName) {
      errors.push('Le nom du produit est obligatoire (ou fournissez un SKU existant).');
    }

    if (!rawSku) {
      // Auto-generate deterministic unique SKU per row
      rawSku = `PRD-IMP-${batchSeed}-${index + 1}`;
      warnings.push(`SKU auto-généré : ${rawSku}`);
    }

    const isExistingInDb = Boolean(existingMatch);

    // Check duplicate inside this file
    if (seenSkusInFile.has(rawSku.toLowerCase())) {
      warnings.push(`SKU en doublon dans le fichier : ${rawSku}`);
    } else {
      seenSkusInFile.add(rawSku.toLowerCase());
    }

    if (isExistingInDb) {
      warnings.push(`SKU existant en base (${rawSku}) : stock/prix mis à jour selon stratégie.`);
    }

    // Price auto-calculation logic
    if (sellingPrice <= 0 && purchasePrice > 0) {
      sellingPrice = Math.round(purchasePrice * (1 + profitMargin / 100) * (1 + taxRate / 100));
      warnings.push(`Prix de vente calculé automatiquement : ${sellingPrice.toLocaleString()}`);
    } else if (purchasePrice > 0 && sellingPrice > 0 && profitMargin === defaultProfitMargin && !mapping.profitMargin) {
      const preTaxSelling = sellingPrice / (1 + taxRate / 100);
      profitMargin = Math.round(((preTaxSelling - purchasePrice) / purchasePrice) * 100 * 10) / 10;
    }

    if (purchasePrice < 0) {
      errors.push('Le prix d\'achat ne peut pas être négatif.');
    }
    if (sellingPrice < 0) {
      errors.push('Le prix de vente ne peut pas être négatif.');
    }

    return {
      rowIndex: index + 1,
      raw,
      mapped: {
        name: rawName,
        sku: rawSku,
        barcode: rawBarcode,
        categoryName: rawCategory || 'Général',
        brandName: rawBrand === '-' ? '' : rawBrand,
        unitShortName: rawUnit || 'pcs',
        purchasePrice,
        profitMargin,
        sellingPrice,
        taxRate,
        stockQuantity,
        hasStockValue,
        alertQuantity,
        description: rawDesc,
      },
      isValid: errors.length === 0,
      errors,
      warnings,
      isDuplicateSku: isExistingInDb,
    };
  });
}

/**
 * Generate Sample Excel / CSV template
 */
export function generateProductImportTemplate(format: 'xlsx' | 'csv'): void {
  const sampleData = [
    {
      'Nom Produit': 'Riz Parfumé Supérieur 5kg',
      'SKU': 'RIZ-PARF-05K',
      'Code-Barres': '6181100234512',
      'Catégorie': 'Alimentation & Épicerie',
      'Marque': 'Dinor Gold',
      'Unité': 'Sac',
      'Prix Achat HT': 4200,
      'Marge %': 25,
      'Prix Vente TTC': 6200,
      'Taux TVA %': 18,
      'Stock Initial': 150,
      'Seuil Alerte': 15,
      'Description': 'Riz blanc long grain parfumé 1er choix',
    },
    {
      'Nom Produit': 'Huile Végétale Raffinée 1L',
      'SKU': 'HUILE-VEG-01L',
      'Code-Barres': '6181100234529',
      'Catégorie': 'Alimentation & Épicerie',
      'Marque': 'Aya Pure',
      'Unité': 'Bouteille',
      'Prix Achat HT': 1100,
      'Marge %': 20,
      'Prix Vente TTC': 1550,
      'Taux TVA %': 18,
      'Stock Initial': 200,
      'Seuil Alerte': 20,
      'Description': 'Huile enrichie en vitamines A et E',
    },
    {
      'Nom Produit': 'Savon Purifiant Anti-Bactérien 200g',
      'SKU': 'SAV-PUR-200G',
      'Code-Barres': '6181100234536',
      'Catégorie': 'Hygiène & Soins',
      'Marque': 'DermoCare',
      'Unité': 'Pièce',
      'Prix Achat HT': 450,
      'Marge %': 33.3,
      'Prix Vente TTC': 700,
      'Taux TVA %': 18,
      'Stock Initial': 80,
      'Seuil Alerte': 10,
      'Description': 'Savon dermatologique doux aux extraits naturels',
    },
    {
      'Nom Produit': 'Sucre Blanc en Morceaux 1kg',
      'SKU': 'SUC-MOR-01K',
      'Code-Barres': '6181100234543',
      'Catégorie': 'Alimentation & Épicerie',
      'Marque': 'Sucre Ivoire',
      'Unité': 'Paquet',
      'Prix Achat HT': 750,
      'Marge %': 25,
      'Prix Vente TTC': 1100,
      'Taux TVA %': 18,
      'Stock Initial': 120,
      'Seuil Alerte': 15,
      'Description': 'Sucre blanc cristallisé en morceaux',
    },
    {
      'Nom Produit': 'Câble USB-C Tressé Charge Rapide 1.5m',
      'SKU': 'ACC-USBC-15M',
      'Code-Barres': '6181100234550',
      'Catégorie': 'High-Tech & Accessoires',
      'Marque': 'TechPro',
      'Unité': 'Pièce',
      'Prix Achat HT': 1800,
      'Marge %': 45,
      'Prix Vente TTC': 3100,
      'Taux TVA %': 18,
      'Stock Initial': 45,
      'Seuil Alerte': 5,
      'Description': 'Câble en nylon tressé résistant 60W Fast Charge',
    },
  ];

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(sampleData);

    // Set custom column widths
    ws['!cols'] = [
      { wch: 35 }, // Nom Produit
      { wch: 16 }, // SKU
      { wch: 18 }, // Code-Barres
      { wch: 25 }, // Catégorie
      { wch: 18 }, // Marque
      { wch: 12 }, // Unité
      { wch: 15 }, // Prix Achat HT
      { wch: 10 }, // Marge %
      { wch: 15 }, // Prix Vente TTC
      { wch: 12 }, // Taux TVA %
      { wch: 14 }, // Stock Initial
      { wch: 14 }, // Seuil Alerte
      { wch: 45 }, // Description
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Produits & Stock');

    // Add Instructions sheet
    const instructionsData = [
      { 'COLONNE': 'Nom Produit', 'OBLIGATOIRE': 'OUI', 'DESCRIPTION': 'Nom complet et libellé de l\'article.' },
      { 'COLONNE': 'SKU', 'OBLIGATOIRE': 'NON (Auto-généré)', 'DESCRIPTION': 'Référence unique de l\'article. Sert à identifier les mises à jour.' },
      { 'COLONNE': 'Code-Barres', 'OBLIGATOIRE': 'NON', 'DESCRIPTION': 'Code EAN13 ou code-barres pour scanner au POS.' },
      { 'COLONNE': 'Catégorie', 'OBLIGATOIRE': 'NON (Défaut: Général)', 'DESCRIPTION': 'Catégorie du produit. Sera créée automatiquement si elle n\'existe pas.' },
      { 'COLONNE': 'Marque', 'OBLIGATOIRE': 'NON', 'DESCRIPTION': 'Marque ou fabricant du produit.' },
      { 'COLONNE': 'Unité', 'OBLIGATOIRE': 'NON (Défaut: Pièce)', 'DESCRIPTION': 'Unité de mesure (ex: Sac, Bouteille, Pièce, Kg, Litre, Carton).' },
      { 'COLONNE': 'Prix Achat HT', 'OBLIGATOIRE': 'OUI (ou 0)', 'DESCRIPTION': 'Coût d\'achat unitaire hors taxe.' },
      { 'COLONNE': 'Marge %', 'OBLIGATOIRE': 'NON', 'DESCRIPTION': 'Marge brute bénéficiaire souhaitée (ex: 25 pour 25%).' },
      { 'COLONNE': 'Prix Vente TTC', 'OBLIGATOIRE': 'OUI (ou calculé)', 'DESCRIPTION': 'Prix de vente final toutes taxes comprises.' },
      { 'COLONNE': 'Taux TVA %', 'OBLIGATOIRE': 'NON (Défaut: 18%)', 'DESCRIPTION': 'Taux de taxe applicable.' },
      { 'COLONNE': 'Stock Initial', 'OBLIGATOIRE': 'NON (Défaut: 0)', 'DESCRIPTION': 'Quantité physique initiale à enregistrer dans le magasin choisi.' },
      { 'COLONNE': 'Seuil Alerte', 'OBLIGATOIRE': 'NON (Défaut: 5)', 'DESCRIPTION': 'Niveau de stock déclenchant une alerte de réapprovisionnement.' },
      { 'COLONNE': 'Description', 'OBLIGATOIRE': 'NON', 'DESCRIPTION': 'Notes ou descriptif technique du produit.' },
    ];
    const wsInstructions = XLSX.utils.json_to_sheet(instructionsData);
    wsInstructions['!cols'] = [{ wch: 18 }, { wch: 22 }, { wch: 60 }];
    XLSX.utils.book_append_sheet(wb, wsInstructions, 'Guide & Instructions');

    XLSX.writeFile(wb, 'modele_import_produits_stock.xlsx');
  } else {
    // CSV Format
    const headers = Object.keys(sampleData[0]);
    const rows = sampleData.map((row) => Object.values(row));
    const csvRows = [headers, ...rows];

    const formatCell = (val: any): string => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const csvContent = csvRows.map((r) => r.map(formatCell).join(';')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', 'modele_import_produits_stock.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

import {
  Brand,
  Business,
  BusinessLocation,
  Category,
  Product,
  SubCategory,
  Unit,
} from '../types';

export type StockDistributionPreset = 'realistic_mixed' | 'all_in_stock' | 'zero_stock';

export interface ProductGenerationConfig {
  quantity: number;
  business: Business;
  locations: BusinessLocation[];
  existingProducts: Product[];
  existingCategories: Category[];
  existingSubCategories: SubCategory[];
  existingBrands: Brand[];
  existingUnits: Unit[];
  stockDistribution: StockDistributionPreset;
  enrichCatalogTaxonomy: boolean;
  replaceExistingGenerated?: boolean;
  onProgress?: (progress: { percent: number; processed: number; total: number; phase: string }) => void;
  signal?: AbortSignal;
}

export interface ProductGenerationResult {
  products: Product[];
  newCategories: Category[];
  newSubCategories: SubCategory[];
  newBrands: Brand[];
  newUnits: Unit[];
  durationMs: number;
}

interface TaxonomySeedCategory {
  name: string;
  code: string;
  taxRate: number;
  priceMin: number;
  priceMax: number;
  marginMin: number;
  marginMax: number;
  preferredUnitShort: string;
  subCategories: {
    name: string;
    code: string;
    items: string[];
  }[];
}

const TAXONOMY_CATALOG: TaxonomySeedCategory[] = [
  {
    name: 'Smartphones & Tablettes',
    code: 'TEL',
    taxRate: 18,
    priceMin: 55000,
    priceMax: 680000,
    marginMin: 15,
    marginMax: 30,
    preferredUnitShort: 'pcs',
    subCategories: [
      {
        name: 'Smartphones Android',
        code: 'AND',
        items: ['Smartphone Galaxy A55 5G', 'Smartphone Redmi Note Pro', 'Smartphone Tecno Camon', 'Smartphone Infinix Hot', 'Smartphone Pixel Series'],
      },
      {
        name: 'iPhones & iOS',
        code: 'IOS',
        items: ['iPhone Pro Max', 'iPhone Plus', 'iPhone Standard', 'iPhone SE Edition'],
      },
      {
        name: 'Tablettes Tactiles',
        code: 'TAB',
        items: ['Tablette Tab S9', 'Tablette iPad Air', 'Tablette Pro 11"', 'Tablette Éducative Kids'],
      },
      {
        name: 'Montres Connectées',
        code: 'WCH',
        items: ['Montre Connectée Sport AMOLED', 'Smartwatch Classic GPS', 'Bracelet Connecté Fitness'],
      },
    ],
  },
  {
    name: 'Informatique & PC',
    code: 'INF',
    taxRate: 18,
    priceMin: 45000,
    priceMax: 950000,
    marginMin: 14,
    marginMax: 28,
    preferredUnitShort: 'pcs',
    subCategories: [
      {
        name: 'PC Portables / Laptops',
        code: 'LAP',
        items: ['PC Portable Latitude 14"', 'Laptop EliteBook Pro 15"', 'Ultrabook ZenBook 13"', 'Laptop Gaming Nitro 16"'],
      },
      {
        name: 'Ordinateurs de Bureau',
        code: 'DESK',
        items: ['Station de Travail OptiPlex', 'PC Tout-en-Un 24"', 'Mini PC Bureau i5'],
      },
      {
        name: 'Écrans & Moniteurs',
        code: 'MON',
        items: ['Écran LED IPS 24" Full HD', 'Moniteur Pro 27" QHD', 'Écran Incurvé 32" 144Hz'],
      },
      {
        name: 'Stockage & Disques SSD',
        code: 'SSD',
        items: ['Disque SSD NVMe 512Go', 'SSD Externe Portable 1To', 'Clé USB 3.2 Haute Vitesse 128Go', 'Disque Dur Externe 2To'],
      },
    ],
  },
  {
    name: 'Accessoires & Périphériques',
    code: 'ACC',
    taxRate: 18,
    priceMin: 1500,
    priceMax: 45000,
    marginMin: 25,
    marginMax: 50,
    preferredUnitShort: 'pcs',
    subCategories: [
      {
        name: 'Souris & Claviers',
        code: 'MOU',
        items: ['Souris Sans Fil Ergonomique', 'Clavier Mécanique Rétroéclairé', 'Pack Clavier + Souris Bureau', 'Tapis de Souris XL'],
      },
      {
        name: 'Casques & Écouteurs',
        code: 'AUD',
        items: ['Casque Bluetooth ANC', 'Écouteurs Sans Fil TWS', 'Micro-Casque Bureau USB', 'Enceinte Portable Bluetooth'],
      },
      {
        name: 'Câbles & Chargeurs',
        code: 'CAB',
        items: ['Câble USB-C Tressé 2m', 'Chargeur Rapide GaN 65W', 'Multiprise Parafoudre 6 Prises', 'Batterie Externe PowerBank 20000mAh'],
      },
    ],
  },
  {
    name: 'Prêt-à-Porter & Habillement',
    code: 'MOD',
    taxRate: 18,
    priceMin: 3500,
    priceMax: 65000,
    marginMin: 30,
    marginMax: 55,
    preferredUnitShort: 'pcs',
    subCategories: [
      {
        name: 'Polos & T-shirts',
        code: 'POL',
        items: ['Polo Coton Piqué Premium', 'T-shirt Col Rond Classic', 'Chemise Coupe Ajustée Lin'],
      },
      {
        name: 'Pantalons & Jeans',
        code: 'PNT',
        items: ['Jean Denim Stretch Slim', 'Pantalon Chino Bureau', 'Short Cargo Coton'],
      },
      {
        name: 'Chaussures & Baskets',
        code: 'SHOE',
        items: ['Baskets Running Confort', 'Chaussures Derby Cuir', 'Sandales Été Cuir'],
      },
    ],
  },
  {
    name: 'Électroménager',
    code: 'ELM',
    taxRate: 18,
    priceMin: 18000,
    priceMax: 450000,
    marginMin: 18,
    marginMax: 32,
    preferredUnitShort: 'pcs',
    subCategories: [
      {
        name: 'Réfrigérateurs & Congélateurs',
        code: 'FRG',
        items: ['Réfrigérateur Double Porte NoFrost', 'Congélateur Coffre 250L', 'Mini Bar Frigo 90L'],
      },
      {
        name: 'Climatiseurs & Ventilateurs',
        code: 'AC',
        items: ['Climatiseur Split Inverter 1.5CV', 'Ventilateur Sur Pied Silencieux', 'Rafraîchisseur d\'Air Mobile'],
      },
      {
        name: 'Téléviseurs & Écrans TV',
        code: 'TV',
        items: ['Smart TV QLED 55" 4K', 'TV LED HD 32"', 'Barre de Son Cinéma'],
      },
    ],
  },
  {
    name: 'Alimentation & Épicerie',
    code: 'ALI',
    taxRate: 0,
    priceMin: 400,
    priceMax: 28000,
    marginMin: 12,
    marginMax: 28,
    preferredUnitShort: 'kg',
    subCategories: [
      {
        name: 'Céréales & Féculents',
        code: 'CER',
        items: ['Riz Parfumé Long Grain', 'Farine de Blé Boulangère', 'Pâtes Alimentaires Spaghetti', 'Semoule Fine de Maïs'],
      },
      {
        name: 'Huiles & Condiments',
        code: 'HUI',
        items: ['Huile Végétale Raffinée', 'Huile d\'Olive Vierge Extra', 'Concentré de Tomate Boîte', 'Sucre Blanc Cristallisé'],
      },
      {
        name: 'Boissons & Cafés',
        code: 'BOI',
        items: ['Eau Minérale Naturelle Pack', 'Jus de Fruits Tropical 1L', 'Café Moulu Arabica Torréfié', 'Thé Vert Menthe Boîte'],
      },
    ],
  },
  {
    name: 'Hygiène & Beauté',
    code: 'HYG',
    taxRate: 18,
    priceMin: 600,
    priceMax: 32000,
    marginMin: 22,
    marginMax: 45,
    preferredUnitShort: 'bt',
    subCategories: [
      {
        name: 'Soins Corps & Visage',
        code: 'SOI',
        items: ['Lait Hydratant Karité', 'Gel Douche Fraîcheur', 'Crème Solaire SPF50', 'Savon Surgras Dermatologique'],
      },
      {
        name: 'Entretien Maison',
        code: 'ENT',
        items: ['Lessive Liquide Concentrée 3L', 'Détergent Multi-Surfaces', 'Liquide Vaisselle Citron', 'Papier Essuie-Tout Lot'],
      },
    ],
  },
  {
    name: 'Bureautique & Papeterie',
    code: 'BUR',
    taxRate: 18,
    priceMin: 500,
    priceMax: 120000,
    marginMin: 20,
    marginMax: 42,
    preferredUnitShort: 'ctn',
    subCategories: [
      {
        name: 'Papier & Classement',
        code: 'PAP',
        items: ['Ramette Papier A4 80g', 'Classeur à Levier Dos 8cm', 'Boîte d\'Archives Carton', 'Bloc-Notes Spirale A5'],
      },
      {
        name: 'Consommables Impression',
        code: 'IMP',
        items: ['Cartouche Toner Laser Noir', 'Pack Encres Couleur CMJN', 'Rouleau Papier Thermique POS 80mm'],
      },
    ],
  },
];

const ADJECTIVES_OR_SPECS = [
  'Pro',
  'Plus',
  'Ultra',
  'Max',
  'Lite',
  'Edition 2026',
  'Série X',
  'Eco',
  'Compact',
  'Premium',
  'Business',
  'Heavy Duty',
];

const COLORS_OR_FORMATS = [
  'Noir',
  'Blanc',
  'Gris Titane',
  'Bleu Nuit',
  'Argent',
  'Vert Sauge',
  'Bordeaux',
  'Format Standard',
  'Format Familial',
  'Lot Pro',
];

const EXTRA_BRAND_NAMES = [
  'Samsung',
  'Apple',
  'Dell',
  'HP',
  'Lenovo',
  'Logitech',
  'Sony',
  'LG',
  'Nike',
  'Adidas',
  'Dinor',
  'Nasco',
  'Beko',
  'Tefal',
  'Bic',
  'Canon',
];

const EXTRA_UNITS: { name: string; shortName: string; allowDecimal: boolean }[] = [
  { name: 'Pièce', shortName: 'pcs', allowDecimal: false },
  { name: 'Kilogramme', shortName: 'kg', allowDecimal: true },
  { name: 'Carton', shortName: 'ctn', allowDecimal: false },
  { name: 'Litre', shortName: 'L', allowDecimal: true },
  { name: 'Boîte', shortName: 'bt', allowDecimal: false },
  { name: 'Lot', shortName: 'lot', allowDecimal: false },
];

const yieldToMainThread = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

function computeEan13(seedNumber: number): string {
  const base12 = `618${String(100000000 + (seedNumber % 899999999)).slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(base12[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${base12}${checkDigit}`;
}

function getCurrencyScaleFactor(currencyCode?: string): number {
  const code = (currencyCode || 'XOF').toUpperCase();
  if (code === 'EUR' || code === 'USD' || code === 'GBP') {
    return 1 / 650;
  }
  if (code === 'MAD' || code === 'TND') {
    return 1 / 60;
  }
  return 1; // XOF / XAF / GNF / etc.
}

function roundNicePrice(raw: number, isSmallCurrency: boolean): number {
  if (isSmallCurrency) {
    return Math.max(1, Math.round(raw * 100) / 100);
  }
  if (raw >= 50000) return Math.max(500, Math.round(raw / 500) * 500);
  if (raw >= 5000) return Math.max(100, Math.round(raw / 100) * 100);
  return Math.max(50, Math.round(raw / 50) * 50);
}

/**
 * Generates N realistic, varied ERP products with unique SKUs, coherent pricing,
 * multi-store stock, categories, subcategories, brands, and units without freezing the UI thread.
 */
export async function generateRealisticProductsBatchAsync(
  config: ProductGenerationConfig
): Promise<ProductGenerationResult> {
  const startTime = performance.now();
  const total = Math.max(1, Math.min(50000, Math.trunc(config.quantity)));
  const bizId = config.business.id;
  const currencyScale = getCurrencyScaleFactor(config.business.currencyCode);
  const isSmallCurrency = currencyScale < 0.05;

  const newCategories: Category[] = [];
  const newSubCategories: SubCategory[] = [];
  const newBrands: Brand[] = [];
  const newUnits: Unit[] = [];

  const allCategories = [...config.existingCategories.filter((c) => c.businessId === bizId)];
  const allSubCategories = [
    ...config.existingSubCategories.filter((s) => !s.businessId || s.businessId === bizId),
  ];
  const allBrands = [...config.existingBrands.filter((b) => b.businessId === bizId)];
  const allUnits = [...config.existingUnits.filter((u) => u.businessId === bizId)];

  const batchId = Date.now().toString(36).toUpperCase().slice(-4);
  const tsBase = Date.now();

  // 1. Ensure Units exist
  for (const unitDef of EXTRA_UNITS) {
    const found = allUnits.find(
      (u) =>
        u.shortName.toLowerCase() === unitDef.shortName.toLowerCase() ||
        u.name.toLowerCase() === unitDef.name.toLowerCase()
    );
    if (!found) {
      const created: Unit = {
        id: `unit-gen-${tsBase}-${newUnits.length + 1}`,
        businessId: bizId,
        name: unitDef.name,
        shortName: unitDef.shortName,
        allowDecimal: unitDef.allowDecimal,
      };
      allUnits.push(created);
      newUnits.push(created);
    }
  }

  // 2. Ensure Brands exist when enriching or if empty
  if (config.enrichCatalogTaxonomy || allBrands.length === 0) {
    for (const brandName of EXTRA_BRAND_NAMES) {
      const found = allBrands.find((b) => b.name.toLowerCase() === brandName.toLowerCase());
      if (!found) {
        const created: Brand = {
          id: `brd-gen-${tsBase}-${newBrands.length + 1}`,
          businessId: bizId,
          name: brandName,
          description: `Marque catalogue (${brandName})`,
        };
        allBrands.push(created);
        newBrands.push(created);
      }
    }
  }

  // 3. Build taxonomy pools (matching existing categories/subcategories or creating missing ones)
  interface ResolvedCategoryPool {
    category: Category;
    taxRate: number;
    priceMin: number;
    priceMax: number;
    marginMin: number;
    marginMax: number;
    unitId: string;
    subPools: {
      subCategory?: SubCategory;
      items: string[];
    }[];
  }

  const pools: ResolvedCategoryPool[] = [];

  if (config.enrichCatalogTaxonomy || allCategories.length === 0) {
    for (const seedCat of TAXONOMY_CATALOG) {
      let cat = allCategories.find(
        (c) => String(c.name || '').trim().toLowerCase() === seedCat.name.toLowerCase()
      );
      if (!cat) {
        cat = {
          id: `cat-gen-${tsBase}-${newCategories.length + 1}`,
          businessId: bizId,
          name: seedCat.name,
          code: seedCat.code,
        };
        allCategories.push(cat);
        newCategories.push(cat);
      }

      const unitObj =
        allUnits.find(
          (u) => u.shortName.toLowerCase() === seedCat.preferredUnitShort.toLowerCase()
        ) || allUnits[0];

      const subPools: { subCategory?: SubCategory; items: string[] }[] = [];
      for (const seedSub of seedCat.subCategories) {
        let sub = allSubCategories.find(
          (s) =>
            s.categoryId === cat!.id &&
            String(s.name || '').trim().toLowerCase() === seedSub.name.toLowerCase()
        );
        if (!sub) {
          sub = {
            id: `subcat-gen-${tsBase}-${newSubCategories.length + 1}`,
            businessId: bizId,
            categoryId: cat.id,
            name: seedSub.name,
            code: seedSub.code,
          };
          allSubCategories.push(sub);
          newSubCategories.push(sub);
        }
        subPools.push({ subCategory: sub, items: seedSub.items });
      }

      pools.push({
        category: cat,
        taxRate: seedCat.taxRate,
        priceMin: seedCat.priceMin,
        priceMax: seedCat.priceMax,
        marginMin: seedCat.marginMin,
        marginMax: seedCat.marginMax,
        unitId: unitObj?.id || 'unit-1',
        subPools,
      });
    }
  } else {
    // Use exclusively existing categories of the active business
    const defaultUnitId = allUnits[0]?.id || 'unit-1';
    for (let idx = 0; idx < allCategories.length; idx++) {
      const cat = allCategories[idx];
      const seedRef = TAXONOMY_CATALOG[idx % TAXONOMY_CATALOG.length];
      const existingSubs = allSubCategories.filter((s) => s.categoryId === cat.id);
      const subPools =
        existingSubs.length > 0
          ? existingSubs.map((s, sIdx) => ({
              subCategory: s,
              items: seedRef.subCategories[sIdx % seedRef.subCategories.length].items,
            }))
          : [{ subCategory: undefined, items: seedRef.subCategories[0].items }];

      pools.push({
        category: cat,
        taxRate: seedRef.taxRate,
        priceMin: seedRef.priceMin,
        priceMax: seedRef.priceMax,
        marginMin: seedRef.marginMin,
        marginMax: seedRef.marginMax,
        unitId: defaultUnitId,
        subPools,
      });
    }
  }

  // 4. Track existing SKUs to strictly prevent duplicates
  const usedSkus = new Set<string>();
  const productsToKeep = config.replaceExistingGenerated
    ? config.existingProducts.filter(
        (p) => !(p.businessId === bizId && String(p.sku || '').startsWith('GEN-'))
      )
    : config.existingProducts;

  for (const p of productsToKeep) {
    if (p.businessId !== bizId) continue;
    const baseSku = String(p.sku || '').trim().toLowerCase();
    if (baseSku) usedSkus.add(baseSku);
    if (Array.isArray(p.variations)) {
      for (const v of p.variations) {
        const varSku = `${baseSku}${String(v?.skuSuffix || '').toLowerCase()}`;
        if (varSku) usedSkus.add(varSku);
      }
    }
  }

  const businessLocations = config.locations.filter((l) => l.businessId === bizId);
  const targetLocationIds =
    businessLocations.length > 0 ? businessLocations.map((l) => l.id) : ['loc-1'];

  // 5. Generate products in non-blocking chunks
  const CHUNK_SIZE = 1000;
  const generated: Product[] = new Array(total);
  const yearStr = new Date().getFullYear().toString().slice(-2);

  // Deterministic fast PRNG (Mulberry32) seeded by timestamp for varied yet crisp generation
  let rngState = (tsBase & 0xffffffff) >>> 0;
  const nextRand = (): number => {
    rngState += 0x6d2b79f5;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < total; i++) {
    if (config.signal?.aborted) {
      throw new DOMException('Génération annulée par l’utilisateur.', 'AbortError');
    }

    const pool = pools[i % pools.length];
    const subPool = pool.subPools[Math.floor(i / pools.length) % pool.subPools.length];
    const baseItemName = subPool.items[Math.floor(nextRand() * subPool.items.length)];
    const spec = ADJECTIVES_OR_SPECS[(i + Math.floor(nextRand() * 5)) % ADJECTIVES_OR_SPECS.length];
    const color = COLORS_OR_FORMATS[(i * 3 + Math.floor(nextRand() * 7)) % COLORS_OR_FORMATS.length];
    const brand =
      allBrands.length > 0 ? allBrands[(i + Math.floor(nextRand() * 3)) % allBrands.length] : undefined;

    const seqLabel = String(i + 1).padStart(5, '0');
    const catCode = String(pool.category.code || pool.category.name.slice(0, 3))
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 4) || 'PRD';

    let candidateSku = `GEN-${catCode}-${yearStr}${batchId}-${seqLabel}`;
    let collisionSuffix = 1;
    while (usedSkus.has(candidateSku.toLowerCase())) {
      candidateSku = `GEN-${catCode}-${yearStr}${batchId}-${seqLabel}-${collisionSuffix++}`;
    }
    usedSkus.add(candidateSku.toLowerCase());

    // Pricing
    const rawPurchase =
      (pool.priceMin + nextRand() * (pool.priceMax - pool.priceMin)) * currencyScale;
    const purchasePrice = roundNicePrice(rawPurchase, isSmallCurrency);
    const profitMargin = Math.round(
      (pool.marginMin + nextRand() * (pool.marginMax - pool.marginMin)) * 10
    ) / 10;
    const taxRate = pool.taxRate;
    const sellingPrice = roundNicePrice(
      purchasePrice * (1 + profitMargin / 100) * (1 + taxRate / 100),
      isSmallCurrency
    );

    const alertQuantity = 5 + (i % 4) * 5; // 5, 10, 15, or 20

    // Stock distribution across business stores
    const locationStock: Record<string, number> = {};
    const roll = nextRand();
    for (let locIdx = 0; locIdx < targetLocationIds.length; locIdx++) {
      const locId = targetLocationIds[locIdx];
      if (config.stockDistribution === 'zero_stock') {
        locationStock[locId] = 0;
      } else if (config.stockDistribution === 'all_in_stock') {
        locationStock[locId] = alertQuantity + 10 + Math.floor(nextRand() * 90);
      } else {
        // realistic_mixed: ~80% healthy, ~12% low stock, ~8% out of stock
        if (roll < 0.08) {
          locationStock[locId] = 0;
        } else if (roll < 0.2) {
          locationStock[locId] = Math.max(1, Math.floor(nextRand() * alertQuantity));
        } else {
          locationStock[locId] = alertQuantity + 5 + Math.floor(nextRand() * 115);
        }
      }
    }

    const productName = `${baseItemName} ${spec} - ${color} #${seqLabel}`;

    generated[i] = {
      id: `prd-gen-${tsBase}-${i + 1}`,
      businessId: bizId,
      name: productName,
      type: 'single',
      sku: candidateSku,
      barcode: computeEan13(tsBase + i * 7 + 13),
      ...(brand ? { brandId: brand.id } : {}),
      categoryId: pool.category.id,
      ...(subPool.subCategory ? { subCategoryId: subPool.subCategory.id } : {}),
      unitId: pool.unitId,
      alertQuantity,
      taxRate,
      purchasePrice,
      profitMargin,
      sellingPrice,
      locationStock,
      description: `${pool.category.name}${subPool.subCategory ? ` • ${subPool.subCategory.name}` : ''} — Référence catalogue ${candidateSku}`,
    };

    if ((i + 1) % CHUNK_SIZE === 0 || i + 1 === total) {
      const processed = i + 1;
      const percent = Math.min(95, Math.round((processed / total) * 95));
      config.onProgress?.({
        percent,
        processed,
        total,
        phase: `Génération des articles (${processed.toLocaleString('fr-FR')} / ${total.toLocaleString('fr-FR')})...`,
      });
      await yieldToMainThread();
    }
  }

  config.onProgress?.({
    percent: 98,
    processed: total,
    total,
    phase: 'Mise à jour du catalogue et persistance...',
  });

  return {
    products: generated,
    newCategories,
    newSubCategories,
    newBrands,
    newUnits,
    durationMs: Math.round(performance.now() - startTime),
  };
}

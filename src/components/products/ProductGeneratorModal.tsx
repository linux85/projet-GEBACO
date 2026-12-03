import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Database,
  Sparkles,
  Store,
  Layers,
  CheckCircle2,
  XCircle,
  X,
  RefreshCw,
  Trash2,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import {
  generateRealisticProductsBatchAsync,
  StockDistributionPreset,
} from '../../lib/productSeedGenerator';

interface ProductGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (report: {
    addedCount: number;
    removedCount: number;
    totalBusinessProducts: number;
    durationMs: number;
  }) => void;
  onCleared?: (removedCount: number) => void;
}

const QUANTITY_PRESETS = [1000, 5000, 10000, 15000, 25000];

export const ProductGeneratorModal: React.FC<ProductGeneratorModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  onCleared,
}) => {
  const {
    state,
    currentBusiness,
    bulkAddGeneratedProducts,
    clearGeneratedTestProducts,
  } = useERP();

  const [quantityInput, setQuantityInput] = useState<string>('10000');
  const [stockDistribution, setStockDistribution] =
    useState<StockDistributionPreset>('realistic_mixed');
  const [enrichCatalogTaxonomy, setEnrichCatalogTaxonomy] = useState<boolean>(true);
  const [replaceExistingGenerated, setReplaceExistingGenerated] = useState<boolean>(false);

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [progress, setProgress] = useState<{
    percent: number;
    processed: number;
    total: number;
    phase: string;
  }>({
    percent: 0,
    processed: 0,
    total: 0,
    phase: '',
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultSummary, setResultSummary] = useState<{
    addedCount: number;
    removedCount: number;
    totalBusinessProducts: number;
    categoriesCreated: number;
    subCategoriesCreated: number;
    durationMs: number;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  const businessLocations = useMemo(
    () => state.locations.filter((l) => l.businessId === currentBusiness.id),
    [state.locations, currentBusiness.id]
  );

  const businessProductsCount = useMemo(
    () => state.products.filter((p) => p.businessId === currentBusiness.id).length,
    [state.products, currentBusiness.id]
  );

  const existingGeneratedCount = useMemo(
    () =>
      state.products.filter(
        (p) => p.businessId === currentBusiness.id && String(p.sku || '').startsWith('GEN-')
      ).length,
    [state.products, currentBusiness.id]
  );

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setResultSummary(null);
      setProgress({ percent: 0, processed: 0, total: 0, phase: '' });
    } else {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setIsGenerating(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const parsedQuantity = Math.max(0, Math.trunc(Number(quantityInput) || 0));
  const isQuantityValid = parsedQuantity >= 1 && parsedQuantity <= 50000;

  const handleGenerate = async () => {
    setErrorMsg(null);
    if (!isQuantityValid) {
      setErrorMsg('Veuillez saisir une quantité valide comprise entre 1 et 50 000 produits.');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGenerating(true);
    setResultSummary(null);
    setProgress({
      percent: 2,
      processed: 0,
      total: parsedQuantity,
      phase: 'Initialisation des catégories et emplacements...',
    });

    try {
      const generationResult = await generateRealisticProductsBatchAsync({
        quantity: parsedQuantity,
        business: currentBusiness,
        locations: state.locations,
        existingProducts: state.products,
        existingCategories: state.categories,
        existingSubCategories: state.subCategories || [],
        existingBrands: state.brands,
        existingUnits: state.units,
        stockDistribution,
        enrichCatalogTaxonomy,
        replaceExistingGenerated,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      const storeSummary = bulkAddGeneratedProducts({
        products: generationResult.products,
        newCategories: generationResult.newCategories,
        newSubCategories: generationResult.newSubCategories,
        newBrands: generationResult.newBrands,
        newUnits: generationResult.newUnits,
        replaceExistingGenerated,
      });

      const finalReport = {
        addedCount: storeSummary.addedCount,
        removedCount: storeSummary.removedCount,
        totalBusinessProducts: storeSummary.totalBusinessProducts,
        categoriesCreated: generationResult.newCategories.length,
        subCategoriesCreated: generationResult.newSubCategories.length,
        durationMs: generationResult.durationMs,
      };

      setProgress({
        percent: 100,
        processed: parsedQuantity,
        total: parsedQuantity,
        phase: 'Catalogue mis à jour avec succès.',
      });
      setResultSummary(finalReport);

      onSuccess?.({
        addedCount: finalReport.addedCount,
        removedCount: finalReport.removedCount,
        totalBusinessProducts: finalReport.totalBusinessProducts,
        durationMs: finalReport.durationMs,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setErrorMsg('Génération annulée.');
      } else {
        console.error('Erreur lors de la génération des produits:', err);
        setErrorMsg(err?.message || 'Une erreur est survenue lors de la génération.');
      }
    } finally {
      abortControllerRef.current = null;
      setIsGenerating(false);
    }
  };

  const handleClearGenerated = () => {
    const removed = clearGeneratedTestProducts();
    if (removed > 0) {
      onCleared?.(removed);
    }
  };

  const handleCancelOrClose = () => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-generator-modal-title"
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-800 bg-slate-950/60">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="p-2.5 bg-indigo-600/20 text-indigo-400 rounded-xl border border-indigo-500/30 shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="product-generator-modal-title"
                className="text-sm sm:text-base font-bold text-white truncate"
              >
                Générateur de Catalogue Haute Volumétrie
              </h3>
              <p className="text-xs text-slate-400 truncate">
                Ajoutez 10 000+ produits réalistes pour tester pagination, recherche, tri et filtres.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCancelOrClose}
            aria-label="Fermer la fenêtre"
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-5">
          {errorMsg && (
            <div className="bg-rose-950/50 border border-rose-500/40 text-rose-200 px-4 py-3 rounded-xl text-xs flex items-start justify-between gap-3">
              <div className="flex items-start space-x-2">
                <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-rose-300 hover:text-white shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Active Business & Context Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 text-xs">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">
                Entreprise Active
              </span>
              <span className="font-bold text-white truncate block">{currentBusiness.name}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">
                Magasins Ciblés
              </span>
              <span className="font-bold text-blue-400 tabular-nums flex items-center space-x-1">
                <Store className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {businessLocations.length || 1} emplacement{businessLocations.length > 1 ? 's' : ''}
                </span>
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">
                Catalogue Actuel
              </span>
              <span className="font-bold text-emerald-400 tabular-nums">
                {businessProductsCount.toLocaleString('fr-FR')} produits
              </span>
            </div>
          </div>

          {!resultSummary ? (
            <>
              {/* Quantity Choice */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="generator-quantity-input"
                    className="text-xs font-bold text-white flex items-center space-x-1.5"
                  >
                    <Sparkles className="w-4 h-4 text-indigo-400" />
                    <span>Nombre de produits à générer</span>
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    Min : 1 • Max : 50 000
                  </span>
                </div>

                {/* Preset Pills / Buttons */}
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {QUANTITY_PRESETS.map((preset) => {
                    const isSelected = parsedQuantity === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={isGenerating}
                        onClick={() => setQuantityInput(String(preset))}
                        className={`min-h-[44px] sm:min-h-[38px] px-2.5 py-2 rounded-xl text-xs font-bold border transition-all tabular-nums cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-600 border-indigo-500 text-white shadow-md shadow-indigo-950/50'
                            : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                        } disabled:opacity-50`}
                      >
                        {preset.toLocaleString('fr-FR')}
                      </button>
                    );
                  })}
                </div>

                {/* Custom Quantity Input */}
                <div className="flex items-center gap-3">
                  <input
                    id="generator-quantity-input"
                    type="number"
                    min={1}
                    max={50000}
                    step={100}
                    disabled={isGenerating}
                    value={quantityInput}
                    onChange={(e) => setQuantityInput(e.target.value)}
                    placeholder="Ex: 10000, 12500, 20000..."
                    className="flex-1 min-h-[44px] sm:min-h-[40px] bg-slate-800 border border-slate-700 text-white rounded-xl px-3.5 py-2 text-sm font-bold tabular-nums focus:ring-2 focus:ring-indigo-500 focus:outline-none disabled:opacity-50"
                  />
                  <span className="text-xs font-semibold text-slate-400 shrink-0 tabular-nums">
                    {isQuantityValid
                      ? `${Math.ceil((businessProductsCount + parsedQuantity) / 20).toLocaleString('fr-FR')} pages (×20)`
                      : 'Quantité invalide'}
                  </span>
                </div>
              </div>

              {/* Distribution & Taxonomy Options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-950/50 p-3.5 rounded-xl border border-slate-800 space-y-2">
                  <label
                    htmlFor="generator-stock-distribution"
                    className="text-xs font-bold text-slate-200 flex items-center space-x-1.5"
                  >
                    <Store className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Répartition du Stock par Magasin</span>
                  </label>
                  <select
                    id="generator-stock-distribution"
                    disabled={isGenerating}
                    value={stockDistribution}
                    onChange={(e) => setStockDistribution(e.target.value as StockDistributionPreset)}
                    className="w-full min-h-[44px] sm:min-h-[38px] bg-slate-800 border border-slate-700 text-white rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:ring-2 focus:ring-indigo-500 focus:outline-none disabled:opacity-50"
                  >
                    <option value="realistic_mixed">
                      Réaliste mixte (En stock / Faible / Rupture)
                    </option>
                    <option value="all_in_stock">Tout en stock disponible</option>
                    <option value="zero_stock">Stock initial à 0 partout</option>
                  </select>
                </div>

                <div className="bg-slate-950/50 p-3.5 rounded-xl border border-slate-800 space-y-2.5">
                  <div className="text-xs font-bold text-slate-200 flex items-center space-x-1.5">
                    <Layers className="w-3.5 h-3.5 text-blue-400" />
                    <span>Options Catalogue</span>
                  </div>

                  <label className="flex items-start space-x-2.5 cursor-pointer text-xs text-slate-300">
                    <input
                      type="checkbox"
                      disabled={isGenerating}
                      checked={enrichCatalogTaxonomy}
                      onChange={(e) => setEnrichCatalogTaxonomy(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-slate-800 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>
                      Inclure catégories, sous-catégories &amp; marques variées automatiquement
                    </span>
                  </label>

                  {existingGeneratedCount > 0 && (
                    <label className="flex items-start space-x-2.5 cursor-pointer text-xs text-amber-300">
                      <input
                        type="checkbox"
                        disabled={isGenerating}
                        checked={replaceExistingGenerated}
                        onChange={(e) => setReplaceExistingGenerated(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-slate-800 text-amber-500 focus:ring-amber-500"
                      />
                      <span className="tabular-nums">
                        Remplacer les {existingGeneratedCount.toLocaleString('fr-FR')} produits de test existants (GEN-*)
                      </span>
                    </label>
                  )}
                </div>
              </div>

              {/* Informational note for huge local datasets */}
              {parsedQuantity >= 3000 && (
                <div className="bg-amber-950/30 border border-amber-700/40 rounded-xl p-3.5 flex items-start space-x-2.5 text-xs text-amber-200/90">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <p>
                    Les volumes élevés (<strong>{parsedQuantity.toLocaleString('fr-FR')}</strong> produits) sont enregistrés immédiatement dans l&apos;état applicatif et la persistance locale du navigateur (le document cloud Firestore étant plafonné à 1 Mo par document).
                  </p>
                </div>
              )}

              {/* Live Progress Indicator */}
              {isGenerating && (
                <div className="bg-slate-950/70 border border-indigo-500/40 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-indigo-300 flex items-center space-x-2">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>{progress.phase || 'Génération en cours...'}</span>
                    </span>
                    <span className="font-bold text-white tabular-nums">{progress.percent}%</span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-150"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Result Summary Card */
            <div className="space-y-5 py-3 text-center">
              <div className="w-16 h-16 bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 rounded-2xl flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-10 h-10" />
              </div>

              <div className="space-y-1">
                <h4 className="text-lg font-bold text-white">
                  {resultSummary.addedCount.toLocaleString('fr-FR')} Produits Ajoutés au Catalogue !
                </h4>
                <p className="text-xs text-slate-400 tabular-nums">
                  Génération et mise à jour terminées en {(resultSummary.durationMs / 1000).toFixed(2)} s. La pagination a été réinitialisée sur la page 1.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-left">
                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 space-y-1">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">
                    Produits Générés
                  </span>
                  <div className="text-lg font-bold text-emerald-400 tabular-nums">
                    +{resultSummary.addedCount.toLocaleString('fr-FR')}
                  </div>
                </div>

                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 space-y-1">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">
                    Total Catalogue
                  </span>
                  <div className="text-lg font-bold text-blue-400 tabular-nums">
                    {resultSummary.totalBusinessProducts.toLocaleString('fr-FR')}
                  </div>
                </div>

                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 space-y-1 col-span-2 sm:col-span-1">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">
                    Catégories / Sous-cat.
                  </span>
                  <div className="text-sm font-bold text-indigo-400 tabular-nums">
                    +{resultSummary.categoriesCreated} / +{resultSummary.subCategoriesCreated}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-4 border-t border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
          <div>
            {!resultSummary && existingGeneratedCount > 0 && !isGenerating && (
              <button
                type="button"
                onClick={handleClearGenerated}
                className="inline-flex items-center space-x-1.5 px-3 min-h-[44px] sm:min-h-[38px] bg-rose-950/60 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-800/60 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="tabular-nums">
                  Purger tests ({existingGeneratedCount.toLocaleString('fr-FR')})
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {!resultSummary ? (
              <>
                <button
                  type="button"
                  onClick={handleCancelOrClose}
                  className="px-4 min-h-[44px] sm:min-h-[38px] bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  {isGenerating ? 'Interrompre' : 'Annuler'}
                </button>
                <button
                  type="button"
                  disabled={isGenerating || !isQuantityValid}
                  onClick={handleGenerate}
                  className="px-5 min-h-[44px] sm:min-h-[38px] bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-xl text-xs font-bold flex items-center space-x-2 shadow-lg shadow-indigo-950/40 transition-all cursor-pointer disabled:cursor-not-allowed"
                >
                  {isGenerating ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Génération en cours...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span className="tabular-nums">
                        Générer {isQuantityValid ? parsedQuantity.toLocaleString('fr-FR') : ''} produits
                      </span>
                    </>
                  )}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-6 min-h-[44px] sm:min-h-[38px] bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center space-x-2 shadow-lg shadow-emerald-950/40 transition-all cursor-pointer"
              >
                <span>Explorer le Catalogue</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

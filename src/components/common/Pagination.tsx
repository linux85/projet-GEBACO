import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import { DEFAULT_PAGE_SIZE_OPTIONS, PageToken } from '../../hooks/usePagination';

export type PaginationAccent = 'blue' | 'emerald' | 'indigo' | 'purple' | 'rose';

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  pageSizeOptions?: number[];
  startIndex: number;
  endIndex: number;
  pageNumbers: PageToken[];
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  itemLabel?: string;
  itemLabelPlural?: string;
  accentColor?: PaginationAccent;
  className?: string;
}

const ACCENT_ACTIVE_MAP: Record<PaginationAccent, string> = {
  blue: 'bg-blue-600 border-blue-500 text-white shadow-sm shadow-blue-950/60',
  emerald: 'bg-emerald-600 border-emerald-500 text-white shadow-sm shadow-emerald-950/60',
  indigo: 'bg-indigo-600 border-indigo-500 text-white shadow-sm shadow-indigo-950/60',
  purple: 'bg-purple-600 border-purple-500 text-white shadow-sm shadow-purple-950/60',
  rose: 'bg-rose-600 border-rose-500 text-white shadow-sm shadow-rose-950/60',
};

const ACCENT_RING_MAP: Record<PaginationAccent, string> = {
  blue: 'focus-visible:ring-blue-500',
  emerald: 'focus-visible:ring-emerald-500',
  indigo: 'focus-visible:ring-indigo-500',
  purple: 'focus-visible:ring-purple-500',
  rose: 'focus-visible:ring-rose-500',
};

export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  startIndex,
  endIndex,
  pageNumbers,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'élément',
  itemLabelPlural = 'éléments',
  accentColor = 'blue',
  className = '',
}) => {
  const activeClass = ACCENT_ACTIVE_MAP[accentColor];
  const ringClass = ACCENT_RING_MAP[accentColor];
  const formattedLabel = totalItems > 1 ? itemLabelPlural : itemLabel;

  const isFirstPage = currentPage <= 1;
  const isLastPage = currentPage >= totalPages;

  const navBtnBase = `inline-flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-slate-900 disabled:hover:text-slate-300 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 ${ringClass}`;

  return (
    <nav
      aria-label="Pagination du tableau"
      className={`bg-slate-950/90 px-3 sm:px-4 py-3 border-t border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-slate-400 overflow-x-clip ${className}`}
    >
      {/* Counter + Items per page selector */}
      <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5 sm:gap-3 min-w-0">
        <span className="leading-relaxed">
          Affichage de{' '}
          <strong className="font-bold text-slate-100 tabular-nums">
            {startIndex.toLocaleString('fr-FR')}
          </strong>{' '}
          à{' '}
          <strong className="font-bold text-slate-100 tabular-nums">
            {endIndex.toLocaleString('fr-FR')}
          </strong>{' '}
          sur{' '}
          <strong className="font-bold text-white tabular-nums">
            {totalItems.toLocaleString('fr-FR')}
          </strong>{' '}
          {formattedLabel}
        </span>

        <span className="hidden sm:inline text-slate-700" aria-hidden="true">
          •
        </span>

        <label className="inline-flex items-center gap-2 text-xs text-slate-400 shrink-0">
          <span className="whitespace-nowrap">Par page</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="Nombre d'éléments par page"
            className={`min-h-[44px] sm:min-h-[34px] bg-slate-900 border border-slate-700 hover:border-slate-600 text-slate-100 rounded-lg px-2.5 py-1 text-xs font-bold tabular-nums focus:outline-none focus-visible:ring-2 ${ringClass} cursor-pointer transition-colors`}
          >
            {pageSizeOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Navigation & Page Numbers */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-1 self-center lg:self-auto w-full sm:w-auto">
          {/* Primary nav row on mobile (First / Prev / Page X of Y / Next / Last), full inline bar on sm+ */}
          <div className="flex items-center justify-center gap-1.5 sm:gap-1 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => onPageChange(1)}
              disabled={isFirstPage}
              aria-label="Première page"
              title="Première page"
              className={navBtnBase}
            >
              <ChevronsLeft className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onPageChange(currentPage - 1)}
              disabled={isFirstPage}
              aria-label="Page précédente"
              title="Page précédente"
              className={navBtnBase}
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Compact mobile indicator */}
            <span className="sm:hidden px-2.5 text-xs font-bold text-slate-200 tabular-nums whitespace-nowrap">
              Page {currentPage} / {totalPages}
            </span>

            {/* Desktop / Tablet smart ellipsis page buttons */}
            <div className="hidden sm:flex items-center gap-1 px-1">
              {pageNumbers.map((token, idx) =>
                token === 'ellipsis' ? (
                  <span
                    key={`ellipsis-${idx}`}
                    aria-hidden="true"
                    className="px-1.5 text-slate-500 font-bold select-none"
                  >
                    ...
                  </span>
                ) : (
                  <button
                    key={token}
                    type="button"
                    onClick={() => onPageChange(token)}
                    aria-label={`Page ${token}`}
                    aria-current={currentPage === token ? 'page' : undefined}
                    className={`inline-flex items-center justify-center min-h-[36px] min-w-[36px] px-2.5 rounded-lg border text-xs font-bold tabular-nums transition-all cursor-pointer focus:outline-none focus-visible:ring-2 ${ringClass} ${
                      currentPage === token
                        ? activeClass
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    {token}
                  </button>
                )
              )}
            </div>

            <button
              type="button"
              onClick={() => onPageChange(currentPage + 1)}
              disabled={isLastPage}
              aria-label="Page suivante"
              title="Page suivante"
              className={navBtnBase}
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onPageChange(totalPages)}
              disabled={isLastPage}
              aria-label="Dernière page"
              title="Dernière page"
              className={navBtnBase}
            >
              <ChevronsRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Touch-friendly mobile page numbers with smart ellipsis (44x44px min target, wrapped cleanly without horizontal overflow) */}
          <div className="flex sm:hidden flex-wrap items-center justify-center gap-1.5 w-full">
            {pageNumbers.map((token, idx) =>
              token === 'ellipsis' ? (
                <span
                  key={`mobile-ellipsis-${idx}`}
                  aria-hidden="true"
                  className="px-1.5 text-slate-500 font-bold select-none"
                >
                  ...
                </span>
              ) : (
                <button
                  key={`mobile-${token}`}
                  type="button"
                  onClick={() => onPageChange(token)}
                  aria-label={`Page ${token}`}
                  aria-current={currentPage === token ? 'page' : undefined}
                  className={`inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-2.5 rounded-lg border text-xs font-bold tabular-nums transition-all cursor-pointer focus:outline-none focus-visible:ring-2 ${ringClass} ${
                    currentPage === token
                      ? activeClass
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {token}
                </button>
              )
            )}
          </div>
        </div>
      )}
    </nav>
  );
};

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';

export interface UsePaginationOptions<T> {
  items: readonly T[];
  initialPageSize?: number;
  pageSizeOptions?: number[];
  resetDeps?: readonly unknown[];
  scrollOnPageChange?: boolean;
}

export type PageToken = number | 'ellipsis';

export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

export function buildPageNumbers(currentPage: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }

  if (currentPage <= 4) {
    return [1, 2, 3, 4, 5, 'ellipsis', totalPages];
  }

  if (currentPage >= totalPages - 3) {
    return [
      1,
      'ellipsis',
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }

  return [
    1,
    'ellipsis',
    currentPage - 1,
    currentPage,
    currentPage + 1,
    'ellipsis',
    totalPages,
  ];
}

export function usePagination<T>({
  items,
  initialPageSize = 20,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  resetDeps = [],
  scrollOnPageChange = true,
}: UsePaginationOptions<T>) {
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(initialPageSize);
  const tableTopRef = useRef<HTMLDivElement | null>(null);
  const isFirstResetRender = useRef(true);

  const scrollToTopOfTable = useCallback(() => {
    if (!scrollOnPageChange) return;
    const target = tableTopRef.current;
    if (!target || typeof window === 'undefined') return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    window.requestAnimationFrame(() => {
      target.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }, [scrollOnPageChange]);

  // Reset cleanly to page 1 whenever filters, search, sort, or active tab change
  useEffect(() => {
    if (isFirstResetRender.current) {
      isFirstResetRender.current = false;
      return;
    }
    setCurrentPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, resetDeps);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  // Keep currentPage clamped if items are deleted on the last page
  useEffect(() => {
    if (currentPage !== safeCurrentPage) {
      setCurrentPage(safeCurrentPage);
    }
  }, [currentPage, safeCurrentPage]);

  const startOffset = (safeCurrentPage - 1) * pageSize;
  const endOffset = Math.min(startOffset + pageSize, totalItems);

  const paginatedItems = useMemo(
    () => items.slice(startOffset, endOffset),
    [items, startOffset, endOffset]
  );

  const pageNumbers = useMemo(
    () => buildPageNumbers(safeCurrentPage, totalPages),
    [safeCurrentPage, totalPages]
  );

  const goToPage = useCallback(
    (page: number) => {
      const clamped = Math.min(Math.max(1, Math.trunc(page)), totalPages);
      setCurrentPage(clamped);
      scrollToTopOfTable();
    },
    [totalPages, scrollToTopOfTable]
  );

  const changePageSize = useCallback(
    (newSize: number) => {
      if (!Number.isFinite(newSize) || newSize <= 0) return;
      setPageSize(newSize);
      setCurrentPage(1);
      scrollToTopOfTable();
    },
    [scrollToTopOfTable]
  );

  const startIndex = totalItems === 0 ? 0 : startOffset + 1;
  const endIndex = totalItems === 0 ? 0 : endOffset;

  return {
    currentPage: safeCurrentPage,
    pageSize,
    pageSizeOptions,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
    paginatedItems,
    pageNumbers,
    tableTopRef,
    goToPage,
    changePageSize,
    setCurrentPage: goToPage,
  };
}

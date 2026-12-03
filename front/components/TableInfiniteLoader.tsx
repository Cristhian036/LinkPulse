import { useEffect, useRef } from 'react';
import { ArrowUp, Loader2 } from 'lucide-react';

export type BatchSizeOption = 25 | 50 | 100;

export const BATCH_SIZE_OPTIONS: BatchSizeOption[] = [25, 50, 100];

function useInfiniteIntersection(
  targetRef: React.RefObject<HTMLElement | null>,
  enabled: boolean,
  onTrigger: () => void,
): void {
  const callbackRef = useRef(onTrigger);
  callbackRef.current = onTrigger;

  useEffect(() => {
    if (!enabled) return;
    const node = targetRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    let rafId: number | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          if (rafId !== null) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            callbackRef.current();
          });
        }
      },
      {
        root: null,
        rootMargin: '220px 0px',
        threshold: 0.01,
      },
    );

    observer.observe(node);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [targetRef, enabled]);
}

interface TableInfiniteFooterProps {
  visibleCount: number;
  totalCount: number;
  itemLabelSingular: string;
  itemLabelPlural: string;
  batchSize: BatchSizeOption;
  onBatchSizeChange: (next: BatchSizeOption) => void;
  onLoadMore: () => void;
  onShowAll: () => void;
  onScrollToTop: () => void;
}

export function TableInfiniteFooter({
  visibleCount,
  totalCount,
  itemLabelSingular,
  itemLabelPlural,
  batchSize,
  onBatchSizeChange,
  onLoadMore,
  onShowAll,
  onScrollToTop,
}: TableInfiniteFooterProps) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const clampedVisible = Math.min(visibleCount, totalCount);
  const remaining = Math.max(0, totalCount - clampedVisible);
  const hasMore = remaining > 0;
  const nextChunk = Math.min(batchSize, remaining);
  const progressPct = totalCount > 0 ? Math.round((clampedVisible / totalCount) * 100) : 100;

  useInfiniteIntersection(sentinelRef, hasMore, onLoadMore);

  if (totalCount === 0) return null;

  return (
    <div
      ref={sentinelRef}
      className="px-4 sm:px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0D0D10] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-center gap-3 min-w-0">
        {hasMore && (
          <Loader2
            className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 animate-spin shrink-0"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 space-y-1">
          <div className="text-xs text-zinc-600 dark:text-zinc-400 font-mono tabular-nums">
            Mostrando <strong className="text-zinc-900 dark:text-zinc-100">{clampedVisible}</strong> de{' '}
            <strong className="text-zinc-900 dark:text-zinc-100">{totalCount}</strong>{' '}
            {totalCount === 1 ? itemLabelSingular : itemLabelPlural}
            {hasMore && (
              <span className="font-sans text-zinc-500 dark:text-zinc-400">
                {' '}
                · Carga automática al desplazarte
              </span>
            )}
          </div>
          {totalCount > batchSize && (
            <div
              className="h-1 w-44 max-w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden"
              aria-hidden="true"
            >
              <div
                className="h-full bg-amber-500 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {totalCount > 25 && (
          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
            <span>Lote:</span>
            <select
              aria-label="Cantidad de elementos por lote"
              value={batchSize}
              onChange={(e) => onBatchSizeChange(Number(e.target.value) as BatchSizeOption)}
              className="px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-amber-500"
            >
              {BATCH_SIZE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}

        {hasMore && (
          <>
            <button
              type="button"
              onClick={onLoadMore}
              className="px-3 py-1.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Cargar {nextChunk} más
            </button>
            {remaining > batchSize && (
              <button
                type="button"
                onClick={onShowAll}
                className="px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Ver todos ({totalCount})
              </button>
            )}
          </>
        )}

        {clampedVisible > batchSize && (
          <button
            type="button"
            onClick={onScrollToTop}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Inicio de tabla</span>
          </button>
        )}
      </div>
    </div>
  );
}

interface GroupInfiniteRowProps {
  colSpan: number;
  visibleCount: number;
  totalCount: number;
  batchSize: BatchSizeOption;
  onLoadMore: () => void;
  onShowAll: () => void;
}

export function GroupInfiniteRow({
  colSpan,
  visibleCount,
  totalCount,
  batchSize,
  onLoadMore,
  onShowAll,
}: GroupInfiniteRowProps) {
  const rowRef = useRef<HTMLTableRowElement | null>(null);
  const clampedVisible = Math.min(visibleCount, totalCount);
  const remaining = Math.max(0, totalCount - clampedVisible);
  const hasMore = remaining > 0;
  const nextChunk = Math.min(batchSize, remaining);

  useInfiniteIntersection(rowRef, hasMore, onLoadMore);

  if (!hasMore) return null;

  return (
    <tr
      ref={rowRef}
      className="bg-zinc-50/60 dark:bg-[#101013] border-b border-zinc-200/70 dark:border-zinc-800/70"
    >
      <td colSpan={colSpan} className="px-5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="inline-flex items-center gap-2 text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            <Loader2
              className="w-3 h-3 text-amber-600 dark:text-amber-400 animate-spin shrink-0"
              aria-hidden="true"
            />
            <span>
              Mostrando {clampedVisible} de {totalCount} en este grupo
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onLoadMore}
              className="px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded transition-colors whitespace-nowrap shrink-0"
            >
              Cargar {nextChunk} más
            </button>
            {remaining > batchSize && (
              <button
                type="button"
                onClick={onShowAll}
                className="px-2 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline whitespace-nowrap shrink-0"
              >
                Mostrar los {totalCount}
              </button>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
}

"use client";

import { Button } from "@/components/ui/button";

interface PaginationBarProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  itemLabel: string;
  onPageChange: (page: number) => void;
}

/**
 * Renders Previous / numbered page buttons (with ellipses) / Next controls.
 */
export function PaginationBar({
  currentPage,
  totalPages,
  totalItems,
  itemLabel,
  onPageChange,
}: PaginationBarProps) {
  if (totalItems === 0) return null;

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 px-1 select-none">
      <p className="text-xs font-bold text-zinc-400">
        Showing page {currentPage} of {totalPages} ({totalItems} total {itemLabel}
        {totalItems === 1 ? "" : "s"})
      </p>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage === 1 || totalPages <= 1}
          className="h-8 border-zinc-800 bg-zinc-900 text-xs font-black uppercase text-white hover:bg-zinc-800 disabled:opacity-30"
        >
          Previous
        </Button>
        {Array.from({ length: totalPages }).map((_, idx) => {
          const pageNum = idx + 1;
          if (
            pageNum === 1 ||
            pageNum === totalPages ||
            Math.abs(pageNum - currentPage) <= 1
          ) {
            return (
              <Button
                key={pageNum}
                type="button"
                variant={currentPage === pageNum ? "default" : "outline"}
                size="sm"
                onClick={() => onPageChange(pageNum)}
                className={`h-8 w-8 p-0 text-xs font-black ${
                  currentPage === pageNum
                    ? "bg-primary text-black hover:bg-primary/90"
                    : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                }`}
              >
                {pageNum}
              </Button>
            );
          }
          if (
            (pageNum === 2 && currentPage > 3) ||
            (pageNum === totalPages - 1 && currentPage < totalPages - 2)
          ) {
            return (
              <span key={pageNum} className="px-1 text-xs text-zinc-500">
                ...
              </span>
            );
          }
          return null;
        })}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          disabled={currentPage === totalPages || totalPages <= 1}
          className="h-8 border-zinc-800 bg-zinc-900 text-xs font-black uppercase text-white hover:bg-zinc-800 disabled:opacity-30"
        >
          Next
        </Button>
      </div>
    </div>
  );
}

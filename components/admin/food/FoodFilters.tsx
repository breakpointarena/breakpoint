"use client";

import { Input } from "@/components/ui/input";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { FOOD_CATEGORIES, LEGACY_FOOD_CATEGORIES } from "@/lib/expenses/categories";

interface FoodFiltersProps {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  categoryTab: string;
  setCategoryTab: (tab: string) => void;
  statusFilter: string;
  setStatusFilter: (status: string) => void;
}

export function FoodFilters({
  searchQuery,
  setSearchQuery,
  categoryTab,
  setCategoryTab,
  statusFilter,
  setStatusFilter,
}: FoodFiltersProps) {
  const categories = ["All Menu", ...FOOD_CATEGORIES, ...LEGACY_FOOD_CATEGORIES];

  return (
    <div className="flex min-w-0 flex-col gap-4 rounded-xl border border-[#27272a]/60 bg-[var(--surface)] p-4">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-content" />
          <Input
            type="text"
            placeholder="Search menu items..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-10 w-full border-[#27272a] bg-[var(--background)] pl-9 pr-10 text-white placeholder:text-muted-content focus-visible:ring-primary"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear menu search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-secondary-content hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex h-10 shrink-0 items-center gap-2 rounded-lg border border-[#27272a] bg-[var(--background)] px-3 sm:w-auto">
          <SlidersHorizontal className="h-3.5 w-3.5 text-secondary-content" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-full min-w-28 cursor-pointer bg-transparent pr-2 text-xs font-bold uppercase tracking-wider text-[#a1a1aa] outline-none"
          >
            <option value="All" className="bg-[var(--surface)]">All Status</option>
            <option value="Available" className="bg-[var(--surface)]">Available</option>
            <option value="Out_of_Stock" className="bg-[var(--surface)]">Out of Stock</option>
            <option value="Hidden" className="bg-[var(--surface)]">Hidden</option>
          </select>
        </div>
      </div>

      <div role="group" aria-label="Food categories" className="flex min-w-0 flex-wrap gap-2">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            aria-pressed={categoryTab === cat}
            onClick={() => setCategoryTab(cat)}
            className={`rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${
              categoryTab === cat
                ? "border-primary bg-primary text-black shadow-sm shadow-primary/20"
                : "border-[#27272a] bg-[var(--background)] text-[#a1a1aa] hover:border-primary/60 hover:text-white"
            }`}
          >
            {cat === "All Menu" ? "All" : cat}
          </button>
        ))}
      </div>
    </div>
  );
}

import { useMemo, useState } from "react";
import { catalogueCategories, filterCatalogueIndex, indexCatalogue, type CatalogueProduct } from "@/utils/catalogueFilters";

export function useProductSearch<T extends CatalogueProduct>(products?: T[]) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const segments = useMemo(() => catalogueCategories(products ?? []), [products]);
  const index = useMemo(() => indexCatalogue(products ?? []), [products]);
  const activeCategory = segments.some(segment => segment.value === category) ? category : "";
  const filtered = useMemo(() => filterCatalogueIndex(index, activeCategory, search), [index, activeCategory, search]);
  return { filtered, segments, category: activeCategory, search, setCategory, setSearch };
}

export type CatalogueProduct = {
  name: string;
  title?: string;
  packSize?: string;
  sku?: string;
  category?: string;
  packetsPerChain?: number;
};

const initialCategories = ["Blended Spices", "Whole Spices", "Dry Fruits"];
const categoryKey = (name?: string) =>
  typeof name === "string" ? name.trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase() : "";

export function catalogueCategories(products: CatalogueProduct[]) {
  const categories = new Map(initialCategories.map(name => [categoryKey(name), name]));
  for (const { category } of products) {
    const key = categoryKey(category);
    if (key && category && !categories.has(key)) categories.set(key, category.trim());
  }
  return [{ value: "", label: "All Products" }, ...Array.from(categories, ([value, label]) => ({ value, label }))];
}

const searchKey = (value?: string) => categoryKey(value).replace(/(\d)\s+(?=(?:gm?|kg|ml|ltr|l|packets?)\b)/g, "$1");

export function indexCatalogue<T extends CatalogueProduct>(products: T[]) {
  return products.map(product => ({
    product,
    category: categoryKey(product.category),
    terms: [product.name, product.title, product.packSize, product.sku, product.category,
      product.packetsPerChain ? `${product.packetsPerChain} packets per chain` : undefined].map(searchKey),
  }));
}

export function filterCatalogueIndex<T extends CatalogueProduct>(index: ReturnType<typeof indexCatalogue<T>>, category: string, search: string) {
  const terms = searchKey(search).split(" ").filter(Boolean);
  return index.filter(row => (!category || row.category === category) && terms.every(term => row.terms.some(value => value.includes(term))))
    .map(row => row.product);
}

export function filterCatalogue<T extends CatalogueProduct>(products: T[], category: string, search: string) {
  return filterCatalogueIndex(indexCatalogue(products), category, search);
}

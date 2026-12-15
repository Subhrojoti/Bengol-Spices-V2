import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCcw } from "lucide-react";
import { getCataloguePreview } from "../../../api/services";
import Pagination from "../../../components/common/Pagination";
import useLatestRequest from "../../../hooks/useLatestRequest";
import usePagination from "../../../hooks/usePagination";
import CatalogueProductCard from "./CatalogueProductCard";

const storeTypes = ["RETAILER", "WHOLESALER", "DISTRIBUTOR", "HORECA"];
const initialCategories = ["Blended Spices", "Whole Spices", "Dry Fruits"];
const keyOf = value => (value || "").trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase();
const field = "mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900";

export default function CataloguePreview() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [current, setResult] = useState(null);
  const beginRequest = useLatestRequest();
  const load = useCallback(async () => {
    const request = beginRequest();
    setResult(null);
    try {
      const data = await getCataloguePreview({ signal: request.signal });
      if (!Array.isArray(data?.products) || data.products.some(product => storeTypes.some(type => !product?.storeTypes?.[type]))) {
        throw new Error("Invalid catalogue");
      }
      if (request.current()) setResult({ products: data.products });
    } catch (error) {
      if (request.current()) setResult({ error: error.response?.status === 403
        ? "You don’t have permission to view this catalogue." : "Could not load the catalogue preview." });
    }
  }, [beginRequest]);
  useEffect(() => { load(); }, [load]);
  const products = current?.products;
  const categories = useMemo(() => {
    const names = new Map(initialCategories.map(name => [keyOf(name), name]));
    for (const product of products || []) {
      const key = keyOf(product.category);
      if (key && !names.has(key)) names.set(key, product.category.trim());
    }
    return [...names];
  }, [products]);
  const filtered = useMemo(() => {
    const term = keyOf(search);
    return (products || []).filter(product => (!category || keyOf(product.category) === category)
      && (!term || [product.name, product.title, product.sku, product.packSize, product.category].some(value => keyOf(value).includes(term))));
  }, [products, category, search]);
  const [pager, top] = usePagination(filtered, { resetKey: JSON.stringify([category, search]), panelScroll: true });
  return <section className="space-y-4 p-4 text-slate-800 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-xl font-semibold text-slate-900">Catalogue Preview</h1>
        <p className="mt-1 text-sm text-slate-500">Default prices and minimums for each store type. Location-specific prices may differ when an Agent orders for a store.</p></div>
      <button type="button" onClick={load} disabled={!current} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm disabled:opacity-50">
        <RefreshCcw size={15} />Refresh
      </button>
    </header>
    <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
      <label className="text-xs font-medium text-slate-600">Product category
        <select className={field} value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">All Products</option>{categories.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      <label className="text-xs font-medium text-slate-600">Search products
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, variant or SKU" className={field} /></label>
    </div>
    {!current ? <p role="status" className="p-4 text-sm">Loading catalogue…</p>
      : current.error ? <div role="alert" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">{current.error} <button onClick={load} className="ml-2 font-medium text-blue-600">Try again</button></div>
      : !filtered.length ? <p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm">{products.length ? "No matching products. Try another search or category." : "No products are available to order."}</p>
      : <div ref={top} className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{pager.pageItems.map(product => <CatalogueProductCard key={product._id} product={product} />)}</div>
        <Pagination {...pager.controls} label="products" />
      </div>}
  </section>;
}

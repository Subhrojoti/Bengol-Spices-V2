import { useCallback, useEffect, useMemo, useState } from "react";
import { ImageOff, RefreshCcw } from "lucide-react";
import { getCataloguePreview } from "../../../api/services";
import EntityAvatar from "../../../components/common/EntityAvatar";
import Pagination from "../../../components/common/Pagination";
import useLatestRequest from "../../../hooks/useLatestRequest";
import usePagination from "../../../hooks/usePagination";
import { chainRate } from "../../../utils/chainPricing";
import { imageThumbnail } from "../../../utils/image";
import { quantityWithUnit } from "../../../utils/uom";

const storeTypes = { RETAILER: "Retailer", WHOLESALER: "Wholesaler", DISTRIBUTOR: "Distributor", HORECA: "HoReCa" };
const initialCategories = ["Blended Spices", "Whole Spices", "Dry Fruits"];
const keyOf = value => (value || "").trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase();
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const field = "mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900";

function StoreTypePrice({ label, quote, product }) {
  const { sellingPrice, minOrderQty, agentDisplayPrice, availability } = quote;
  const { uom, pricingUnit, packetsPerChain } = product;
  const packetPrice = uom === "chain" && packetsPerChain > 0 && pricingUnit === "packet" && sellingPrice != null
    ? chainRate(sellingPrice, packetsPerChain, pricingUnit) : null;
  return <div className="rounded-lg bg-slate-50 p-2.5">
    <dt className="text-xs font-medium text-slate-600">{label}</dt>
    <dd className="mt-0.5 font-semibold text-slate-900">
      {sellingPrice == null ? "Price unavailable" : `${money.format(sellingPrice)} / ${uom}`}
    </dd>
    {packetPrice != null && <dd className="text-xs text-slate-500">
      {Math.abs(packetPrice * 100 - Math.round(packetPrice * 100)) > 0.000001 ? "≈ " : ""}{money.format(packetPrice)} / packet
    </dd>}
    <dd className="mt-1 text-xs text-slate-600">Min. {quantityWithUnit(minOrderQty, uom)}</dd>
    {availability !== "AVAILABLE" && <dd className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
      {availability === "BLOCKED" ? "Blocked for this type" : "Stock below minimum"}
    </dd>}
    {agentDisplayPrice != null && <dd className="mt-1 text-xs text-slate-500">Agent catalogue shows {money.format(agentDisplayPrice)} / {uom}</dd>}
  </div>;
}

function PreviewCard({ product }) {
  const { uom, packetsPerChain } = product;
  return <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex items-start gap-3">
      <EntityAvatar src={imageThumbnail(product.imageUrl, 192, "limit")} fallbackSrc={product.imageUrl}
        name={product.name} fallback={<ImageOff size={20} />} className="h-20 w-20 rounded-xl" imgClassName="bg-white object-contain p-1" />
      <div className="min-w-0 break-words">
        <h2 className="font-semibold text-slate-900">{product.name}{product.packSize && ` · ${product.packSize}`}</h2>
        {product.title && product.title !== product.name && <p className="text-sm text-slate-600">{product.title}</p>}
        <p className="mt-1 text-xs text-slate-500">{product.category || "Uncategorized"} · {product.sku}</p>
        {uom === "chain" && packetsPerChain > 0 && <p className="mt-1 text-xs text-slate-600">{packetsPerChain} packets per chain</p>}
      </div>
    </div>
    <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-sm">
      {Object.entries(storeTypes).map(([type, label]) =>
        <StoreTypePrice key={type} label={label} quote={product.storeTypes[type]} product={product} />)}
    </dl>
  </article>;
}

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
      if (!Array.isArray(data?.products) || data.products.some(product => Object.keys(storeTypes).some(type => !product?.storeTypes?.[type]))) {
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
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{pager.pageItems.map(product => <PreviewCard key={product._id} product={product} />)}</div>
        <Pagination {...pager.controls} label="products" />
      </div>}
  </section>;
}

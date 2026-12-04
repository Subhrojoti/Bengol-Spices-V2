import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import axiosInstance from "../../../../api/axiosInstance";
import { ORDER_STATUS_LABELS } from "../../../../utils/orderWorkspace";
import { OrderSelection } from "./BulkConfirmationControls";

const field = "block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900";
const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50";
const formatDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const dateLabel = value => Number.isFinite(Date.parse(value)) ? ` · ${formatDate.format(new Date(value))}` : "";
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

export function DistanceSort({ nearest, onChange }) {
  return <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
    Sort orders<select className="rounded-lg border border-slate-200 bg-white px-3 py-2" value={nearest ? "nearest" : "date"} onChange={event => onChange(event.target.value === "nearest")}>
      <option value="date">Newest orders</option><option value="nearest">Sort by nearest store</option>
    </select>
  </label>;
}

export default function NearestOrderStores({ filters, warehouseId, warehouseName, revision, onOpenOrder, bulk }) {
  const [location, setLocation] = useState({ latitude: "", longitude: "" });
  const [reference, setReference] = useState(null);
  const [positionError, setPositionError] = useState("");
  const [result, setResult] = useState(null);
  const [paging, setPaging] = useState(null);
  const [retry, setRetry] = useState(0);
  const filterKey = JSON.stringify({ ...filters, ...reference });
  const page = paging?.key === filterKey ? paging.page : 1;
  const ready = Boolean(warehouseId || reference);
  const endpoint = warehouseId ? `/api/warehouses/${encodeURIComponent(warehouseId)}/orders/nearest` : "/admin/order-workspace/nearest";
  const key = JSON.stringify([endpoint, filterKey, page, retry, revision]);
  const active = result?.key === key ? result : null;

  useEffect(() => {
    if (!ready) return undefined;
    const controller = new AbortController();
    axiosInstance.get(endpoint, { params: { ...JSON.parse(filterKey), page }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResult({ key, data }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ key, error: error.response?.data?.message || "Could not load nearest stores." }); });
    return () => controller.abort();
  }, [ready, endpoint, filterKey, page, key]);

  const apply = event => {
    event.preventDefault();
    const latitude = location.latitude.trim(), longitude = location.longitude.trim();
    if (!decimal.test(latitude) || !decimal.test(longitude) || Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180 || (!Number(latitude) && !Number(longitude))) {
      setPositionError("Enter a valid latitude and longitude for the starting point.");
      return;
    }
    setPositionError(""); setPaging(null); setReference({ latitude, longitude }); setRetry(value => value + 1);
  };

  const renderGroup = (heading, stores) => stores.length > 0 && <section className="space-y-2">
    <h3 className="text-sm font-semibold text-slate-800">{heading}</h3>
    {stores.map(store => <article key={store.consumerId} className="rounded-xl border border-slate-200 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="break-words font-semibold text-slate-900">{store.storeName}</h4>
        <p className="text-xs text-slate-500">{store.consumerId} · {store.orderCount} {store.orderCount === 1 ? "order" : "orders"}</p></div>
        {!store.missingGps && <span className="rounded-lg bg-blue-50 px-2 py-1 text-xs font-medium text-blue-800 dark:bg-slate-800 dark:text-blue-200">{store.distanceKm.toFixed(2)} km</span>}
      </div>
      <ul className="mt-2 divide-y divide-slate-100 text-sm">{store.orders.map(order => <li key={order.orderId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
        <div className="flex items-center gap-2"><OrderSelection bulk={bulk} order={order} />
          {onOpenOrder ? <button type="button" className="font-mono font-medium text-blue-600 hover:underline" onClick={event => onOpenOrder(order.orderId, event.currentTarget)}>{order.orderId}</button> : <span className="font-mono">{order.orderId}</span>}</div>
        <span className="text-xs text-slate-500">{ORDER_STATUS_LABELS[order.status] || order.status}{dateLabel(order.createdAt)}</span>
      </li>)}</ul>
      {store.orderCount > store.orders.length && <p className="mt-1 text-xs text-slate-500">Showing the {store.orders.length} most recent orders for this store. Use the order search to see more.</p>}
    </article>)}
  </section>;

  return <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex items-center gap-2"><MapPin size={18} className="shrink-0 text-blue-600" /><h2 className="font-semibold text-slate-900">Nearest stores</h2></div>
    <p className="text-sm text-slate-600">Straight-line distances in kilometres{warehouseName ? ` from ${warehouseName}` : ""}.</p>
    {!warehouseId && <form className="flex flex-wrap items-end gap-3" onSubmit={apply}>
      {["latitude", "longitude"].map(axis => <label key={axis} className="w-full text-xs font-medium capitalize text-slate-600 sm:w-36">Reference {axis}
        <input className={field} inputMode="decimal" maxLength={30} value={location[axis]} onChange={event => setLocation({ ...location, [axis]: event.target.value })} /></label>)}
      <button className={button} type="submit">Use this starting point</button>
    </form>}
    {positionError && <p role="alert" className="text-sm text-rose-700">{positionError}</p>}
    {reference && <p className="text-xs text-slate-500">Starting point {reference.latitude}, {reference.longitude}</p>}
    {ready && (!active ? <p role="status" className="text-sm text-slate-500">Loading nearest stores…</p> : active.error ? <div role="alert" className="space-y-2 text-sm text-rose-700"><p>{active.error}</p><button className={button} onClick={() => setRetry(value => value + 1)}>Retry</button></div> : <>
      {active.data.total === 0 && <p className="text-sm text-slate-500">No stores match the order filters.</p>}
      {active.data.missing > 0 && <p className="text-xs text-slate-500">{active.data.missing} {active.data.missing === 1 ? "store has" : "stores have"} no usable GPS in this workspace.</p>}
      {renderGroup("Stores by distance", active.data.stores.filter(store => !store.missingGps))}
      {renderGroup("Stores without usable GPS", active.data.stores.filter(store => store.missingGps))}
      {page > active.data.pages ? <button className={button} onClick={() => setPaging(null)}>Back to first page</button> : active.data.pages > 1 && <nav className="flex flex-wrap items-center gap-3 text-sm" aria-label="Nearest store pages">
        <button className={button} disabled={page <= 1} onClick={() => setPaging({ key: filterKey, page: page - 1 })}>Previous</button>
        <span>Page {page} of {active.data.pages}</span>
        <button className={button} disabled={page >= active.data.pages} onClick={() => setPaging({ key: filterKey, page: page + 1 })}>Next</button>
      </nav>}
    </>)}
  </div>;
}

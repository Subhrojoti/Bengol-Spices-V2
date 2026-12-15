import { useState } from "react";
import { changeWarehouseInventory } from "../../../../api/warehouses";
import { button, field, primary } from "../Stores/storeFields";
import WarehouseReadState from "./WarehouseReadState";
import useWarehouseData, { warehouseMessage } from "./useWarehouseData";

export default function WarehouseInventory({ id, admin, canManage, team = false }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [movement, setMovement] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useWarehouseData(id, "inventory", { page, search });
  const reset = () => { setMovement(null); setPreview(null); setError(""); };
  const save = async event => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      if (preview) {
        await changeWarehouseInventory(id, "confirm", { confirmationToken: preview.confirmationToken, requestId: preview.requestId });
        reset(); request.refresh();
      } else {
        const result = await changeWarehouseInventory(id, "preview", { ...movement, quantity: Number(movement.quantity) });
        setPreview({ ...result, requestId: crypto.randomUUID() });
      }
    } catch (failure) { setError(warehouseMessage(failure)); }
    finally { setBusy(false); }
  };
  return <section className="space-y-3">
    <h2 className="font-semibold text-slate-900">{team ? "Team stock" : "Warehouse inventory"}</h2>
    <label className="block max-w-sm text-sm text-slate-700">Search by product, pack size or SKU<input className={field} type="search" disabled={Boolean(movement)} value={search}
      onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
    {movement && <form className="space-y-3 rounded-xl border border-slate-200 bg-white p-4" onSubmit={save}>
      <h3 className="font-semibold text-slate-900">{movement.name}</h3>
      {preview ? <dl className="space-y-1 text-sm text-slate-700">
        <div><dt>Warehouse available</dt><dd>{preview.before.warehouse} → {preview.after.warehouse} {preview.uom}</dd></div>
        {Object.hasOwn(preview.before, "main") && <div><dt>Main Operations available</dt><dd>{preview.before.main} → {preview.after.main} {preview.uom}</dd></div>}
        <div><dt>Warehouse reserved</dt><dd>{preview.before.reserved} {preview.uom}</dd></div>
      </dl> : <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Movement<select className={field} value={movement.kind} onChange={event => setMovement({ ...movement, kind: event.target.value })}>
          {!team && <option value="ADJUST">Adjust this warehouse</option>}{admin && <><option value="ALLOCATE">Allocate from Main Operations</option><option value="RETURN_TO_MAIN">Transfer to Main Operations</option></>}
        </select></label>
        <label className="text-sm">Quantity ({movement.uom})<input className={field} type="number" step="any" required value={movement.quantity} onChange={event => setMovement({ ...movement, quantity: event.target.value })} /></label>
        <label className="text-sm sm:col-span-2">Reason<input className={field} required maxLength={500} value={movement.reason} onChange={event => setMovement({ ...movement, reason: event.target.value })} /></label>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex gap-2"><button className={primary} disabled={busy}>{preview ? "Confirm stock movement" : "Preview stock movement"}</button>
        {preview && <button type="button" className={button} disabled={busy} onClick={() => { setPreview(null); setError(""); }}>Back</button>}
        <button type="button" className={button} disabled={busy} onClick={reset}>Cancel</button></div>
    </form>}
    {!request.data ? <WarehouseReadState request={request} /> : <>
      {!request.data.items.length && <p className="text-sm text-slate-600">No products match this search.</p>}
      {request.data.items.map(item => <div key={item._id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div><p className="font-semibold text-slate-900">{item.name} · {item.sku}{item.variantBlocked && " · Blocked"}</p><p className="text-sm text-slate-600">{item.available} available · {item.reserved} reserved · {item.uom}{item.packetsPerChain ? ` · ${item.packetsPerChain} packets per chain` : ""}</p></div>
        {canManage && request.data.inventoryEnabled && <button className={button} disabled={Boolean(movement)}
          onClick={() => setMovement({ productId: item._id, name: item.name, uom: item.uom, kind: team ? "ALLOCATE" : "ADJUST", quantity: "", reason: "" })}>Review stock movement</button>}</div>)}
      {request.data.total > 25 && <div className="flex gap-2"><button className={button} onClick={() => setPage(page - 1)} disabled={page <= 1 || Boolean(movement)}>Previous</button>
        <button className={button} onClick={() => setPage(page + 1)} disabled={request.data.total <= page * 25 || Boolean(movement)}>Next</button></div>}
    </>}
  </section>;
}

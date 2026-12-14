import { useEffect, useRef, useState } from "react";
import { button, field } from "../Stores/storeFields";
import WarehouseReadState from "./WarehouseReadState";
import useWarehouseData from "./useWarehouseData";
import { downloadWarehouseInvoice } from "../../../../api/warehouses";
import NearestOrderStores, { DistanceSort } from "../Orders/NearestOrderStores";
import BulkConfirmationControls, { OrderSelection } from "../Orders/BulkConfirmationControls";
import useBulkOrderConfirmation from "../Orders/useBulkOrderConfirmation";
import ConfirmDialog from "../../../../components/common/ConfirmDialog";
import axiosInstance from "../../../../api/axiosInstance";
import { toast } from "sonner";
import { BillExportButtons, BillExportStatus } from "../Bills/BillExportControls";
import useBillExport from "../Bills/useBillExport";

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
export default function WarehouseRecords({ id, section, warehouseName, canConfirm, team = false, canAssignDelivery = false }) {
  const orders = section === "orders";
  const history = section === "order-history";
  const bills = section === "bills";
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [nearest, setNearest] = useState(false);
  const [download, setDownload] = useState("");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [revision, setRevision] = useState(0);
  const operation = useRef(null);
  useEffect(() => () => operation.current?.abort(), []);
  const billExport = useBillExport(id);
  const billFilters = { q: query.trim() };
  const request = useWarehouseData(id, section, { [orders || history || bills ? "q" : "search"]: query, page });
  const rows = request.data?.[history ? "orders" : section];
  const refreshOrders = () => { request.refresh(); setRevision(value => value + 1); };
  const bulk = useBulkOrderConfirmation({ enabled: orders && canConfirm, filters: { q: query },
    eligibleCount: request.data ? request.data.counts?.PLACED || 0 : undefined, warehouseId: id, onComplete: refreshOrders });
  const confirm = async () => {
    if (!confirmation || confirming) return;
    setConfirming(true);
    try {
      const { data } = await axiosInstance.put(`/api/warehouses/${encodeURIComponent(id)}/orders/${encodeURIComponent(confirmation.orderId)}/confirm`, { expectedRevision: confirmation.revision || 0 });
      setConfirmation(null); refreshOrders();
      toast.success(data.message);
      if (data.assignment?.warning) toast.warning(data.assignment.warning);
    } catch (failure) { toast.error(failure.response?.data?.message || "Could not confirm the order. Refresh and try again."); }
    finally { setConfirming(false); }
  };
  const invoice = async orderId => {
    const controller = new AbortController();
    operation.current = controller;
    setDownload(orderId); setError("");
    try { await downloadWarehouseInvoice(id, orderId, controller.signal); }
    catch { if (!controller.signal.aborted) setError("Could not download this invoice. Try again."); }
    finally { if (!controller.signal.aborted) setDownload(""); }
  };
  return <section className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="block w-full max-w-sm text-sm text-slate-700">Search {history ? "earlier orders" : section}<input className={field} type="search" value={query}
        disabled={Boolean(billExport.format)} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
      {bills && <BillExportButtons total={request.data?.total} disabled={Boolean(download)} buttonClass={button}
        billExport={billExport} filters={billFilters} />}
    </div>
    {bills && <>
      {request.data?.total > 0 && <p className="text-xs text-slate-500">{request.data.total} matching bills across all pages</p>}
      <BillExportStatus billExport={billExport} filters={billFilters} />
    </>}
    {orders && !team && <DistanceSort nearest={nearest} onChange={setNearest} />}
    <BulkConfirmationControls bulk={bulk} />
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {orders && nearest ? <NearestOrderStores bulk={bulk} filters={{ q: query }} warehouseId={id} warehouseName={warehouseName} revision={revision} /> : !rows ? <WarehouseReadState request={request} /> : <>
      {rows.length === 0 && <p className="text-sm text-slate-600">No matching {history ? "earlier orders" : section} in this {team ? "team" : "warehouse"}.</p>}
      {rows.map(row => <article key={row.id || row.orderId || row.consumerId} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
        <div className="flex items-center gap-2">{orders && <OrderSelection bulk={bulk} order={row} />}
          <h2 className="font-semibold text-slate-900">{row.storeName} · {row.invoiceNumber || row.orderId || row.consumerId}</h2></div>
        <p className="text-slate-700">{orders || history || bills ? `${row.status} · ${money.format(row.billAmount ?? row.totalAmount)} · ${money.format(row.dueAmount)} due` :
          `${row.ownerName} · ${row.phone} · ${row.storeType} · ${row.address?.city || ""} · ${row.currentAgentId}`}</p>
        {history && <p className="text-slate-600">{[row.agentName, row.createdAt && new Date(row.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })].filter(Boolean).join(" · ")}</p>}
        {bills && <button className={`${button} mt-2`} disabled={Boolean(download || billExport.format)} onClick={() => invoice(row.orderId)}>{download === row.orderId ? "Downloading…" : "Download invoice"}</button>}
        {orders && canConfirm && row.status === "PLACED" && <button className={`${button} mt-2`} disabled={confirming || bulk.busy} onClick={() => setConfirmation(row)}>Confirm order</button>}
        {orders && team && <TeamOrderActions id={id} row={row} canAssignDelivery={canAssignDelivery} refresh={refreshOrders} invoice={invoice} downloading={Boolean(download)} />}
      </article>)}
      {request.data.pages > 1 && <div className="flex items-center gap-3">
        <button className={button} disabled={request.data.page <= 1} onClick={() => setPage(request.data.page - 1)}>Previous</button>
        <span className="text-sm text-slate-600">Page {request.data.page} of {request.data.pages}</span>
        <button className={button} disabled={request.data.page >= request.data.pages} onClick={() => setPage(request.data.page + 1)}>Next</button>
      </div>}
    </>}
    {confirmation && <ConfirmDialog open title="Confirm this order?" description={confirmation.orderId} confirmLabel="Confirm order" busy={confirming}
      onConfirm={confirm} onClose={() => setConfirmation(null)} />}
  </section>;
}

function TeamOrderActions({ id, row, canAssignDelivery, refresh, invoice, downloading }) {
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const orderPath = `orders/${encodeURIComponent(row.orderId)}`;
  const details = useWarehouseData(id, orderPath, null, action === "details");
  const partners = useWarehouseData(id, "delivery-partners", null, action === "assign");
  const terminal = ["DELIVERED", "CANCELLED"].includes(row.status);
  const save = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      await axiosInstance.put(`/api/warehouses/${encodeURIComponent(id)}/${orderPath}/${action}`, action === "cancel" ? { reason } : { partnerId });
      setAction(""); refresh();
    } catch (failure) { setError(failure.response?.data?.message || "Could not update the order."); }
    finally { setBusy(false); }
  };
  return <div className="mt-2 space-y-2">
    <div className="flex flex-wrap gap-2">
      <button className={button} onClick={() => setAction(action === "details" ? "" : "details")}>Order details</button>
      {!["PLACED", "CANCELLED"].includes(row.status) && <button className={button} disabled={downloading} onClick={() => invoice(row.orderId)}>Download invoice</button>}
      {!terminal && <button className={button} onClick={() => { setAction("cancel"); setError(""); }}>Cancel order</button>}
      {canAssignDelivery && ["CONFIRMED", "ASSIGNED"].includes(row.status) && <button className={button} onClick={() => { setAction("assign"); setError(""); }}>Assign delivery</button>}
    </div>
    {action === "details" && (details.data ? <ul className="space-y-1">{details.data.order?.products?.map((item, index) => <li key={item._id || index}>{item.name} · {item.quantity} {item.uom}</li>)}</ul>
      : <WarehouseReadState request={details} />)}
    {["assign", "cancel"].includes(action) && <form className="max-w-sm space-y-2" onSubmit={save}>
      {action === "cancel" ? <label>Cancellation reason<input className={field} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        : <label>Delivery partner<select className={field} required value={partnerId} onChange={event => setPartnerId(event.target.value)}>
          <option value="">Choose a delivery partner</option>
          {partners.data?.partners?.map(partner => <option key={partner._id} value={partner._id}>{partner.name}</option>)}
        </select></label>}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <button className={button} disabled={busy}>{action === "cancel" ? "Confirm cancellation" : "Confirm assignment"}</button>
    </form>}
  </div>;
}

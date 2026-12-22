import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { BillExportButtons, BillExportStatus, BillSelectionCheckbox, BillSelectionControls } from "../Bills/BillExportControls";
import useBillExport from "../Bills/useBillExport";
import useBillSelection from "../Bills/useBillSelection";
import { saveOrderBlob } from "../../../../utils/orderWorkspace";
import OrderFilterLookup from "../Orders/OrderFilterLookup";

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
export default function WarehouseRecords({ id, section, warehouseName, canConfirm, team = false, canAssignDelivery = false, canCancel = false, canViewBills = false, filters, memberHistory = false, canModifyHistory = false }) {
  const orders = section === "orders";
  const deliveries = section === "deliveries";
  const history = section === "order-history";
  const bills = section === "bills";
  const [urlParams, setUrlParams] = useSearchParams();
  const linkedOrder = orders ? urlParams.get("q") || "" : "";
  const [query, setQuery] = useState(linkedOrder);
  const [agentId, setAgentId] = useState("");
  const registered = team && section === "stores" && urlParams.get("storeView") === "REGISTERED";
  const excludeDelivered = bills && urlParams.get("excludeDelivered") === "true";
  const [page, setPage] = useState(1);
  const [nearest, setNearest] = useState(false);
  const [download, setDownload] = useState("");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [revision, setRevision] = useState(0);
  const operation = useRef(null);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => { setQuery(linkedOrder); setPage(1); }, [linkedOrder]);
  const billExport = useBillExport(id);
  const showAgentPicker = !team && (orders || bills);
  const loadAgentOptions = useCallback(async (params, options) => (await axiosInstance.get(
    `/api/warehouses/${encodeURIComponent(id)}/${section}/options`, { ...options, params },
  )).data, [id, section]);
  const billFilters = { ...filters, ...(showAgentPicker && agentId && { agentId }),
    ...(bills && memberHistory && { billView: "MEMBER_HISTORY" }),
    q: query.trim(), ...(bills && excludeDelivered && { excludeDelivered: "true" }) };
  const billSelection = useBillSelection(billFilters, id);
  const orderFilters = { ...billFilters, ...(deliveries && { view: "DELIVERIES" }) };
  const request = useWarehouseData(id, deliveries ? "orders" : section, {
    ...(section === "stores" ? { ...filters, search: query, ...(registered && { storeView: "REGISTERED" }) } : orderFilters), page,
  });
  const rows = request.data?.[history || deliveries ? "orders" : section];
  const refreshOrders = () => { request.refresh(); setRevision(value => value + 1); };
  const bulk = useBulkOrderConfirmation({ enabled: orders && canConfirm, filters: orderFilters,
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
    try { await downloadWarehouseInvoice(id, orderId, controller.signal,
      history || memberHistory ? { agentId: filters.agentId, billView: "MEMBER_HISTORY" } : undefined); }
    catch { if (!controller.signal.aborted) setError("Could not download this invoice. Try again."); }
    finally { if (!controller.signal.aborted) setDownload(""); }
  };
  const exportOrders = async () => {
    const controller = new AbortController();
    operation.current = controller;
    setDownload("csv"); setError("");
    try {
      const reply = await axiosInstance.get(`/api/warehouses/${encodeURIComponent(id)}/orders/export`,
        { params: orderFilters, responseType: "blob", timeout: 120000, signal: controller.signal });
      if (!controller.signal.aborted) saveOrderBlob(reply.data, `${section}-${id}.csv`);
    } catch { if (!controller.signal.aborted) setError("Could not export these records. Try again."); }
    finally { if (!controller.signal.aborted) setDownload(""); }
  };
  return <section className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="block w-full max-w-sm text-sm text-slate-700">Search {history ? "earlier orders" : section}<input className={field} type="search" value={query}
        disabled={Boolean(billExport.format || download === "csv")} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
      {team && section === "stores" && <label className="text-sm text-slate-700">Store view
        <select className={field} value={registered ? "REGISTERED" : "ASSIGNED"} onChange={event => {
          const next = new URLSearchParams(urlParams);
          next.set("storeView", event.target.value);
          setUrlParams(next, { replace: true }); setPage(1);
        }}>
          <option value="ASSIGNED">Currently assigned to members</option>
          <option value="REGISTERED">Registered by members</option>
        </select>
      </label>}
      {showAgentPicker && <div className="w-full max-w-60">
        <OrderFilterLookup type="agent" filterAgentStatus value={agentId} loadOptions={loadAgentOptions}
          onChange={value => { setAgentId(value); setPage(1); }} />
      </div>}
      {bills && <BillExportButtons total={request.data?.eligibleTotal ?? request.data?.total} disabled={Boolean(download) || !request.data} buttonClass={button}
        billExport={billExport} filters={billFilters} selection={billSelection} />}
      {team && (orders || deliveries) && <button type="button" className={button} disabled={Boolean(download) || !request.data?.total}
        onClick={exportOrders}>{download === "csv" ? "Preparing export…" : "Export filtered CSV"}</button>}
    </div>
    {bills && <>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={excludeDelivered} disabled={Boolean(download || billExport.format)}
        onChange={event => {
          const next = new URLSearchParams(urlParams);
          if (event.target.checked) next.set("excludeDelivered", "true");
          else next.delete("excludeDelivered");
          setUrlParams(next, { replace: true });
          setPage(1);
        }} />Exclude delivered orders</label>
      <BillSelectionControls total={request.data?.eligibleTotal ?? request.data?.total} selection={billSelection}
        disabled={Boolean(download || billExport.format)} buttonClass={button} />
      {request.data?.total > 0 && <p className="text-xs text-slate-500">{request.data.total} matching bills across all pages</p>}
      <p className="text-xs text-slate-500">Bulk downloads exclude cancelled invoices.</p>
      <BillExportStatus billExport={billExport} filters={billFilters} />
    </>}
    {orders && !team && <DistanceSort nearest={nearest} onChange={setNearest} />}
    <BulkConfirmationControls bulk={bulk} />
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {orders && nearest ? <NearestOrderStores bulk={bulk} filters={orderFilters} warehouseId={id} warehouseName={warehouseName} revision={revision} /> : !rows ? <WarehouseReadState request={request} /> : <>
      {rows.length === 0 && <p className="text-sm text-slate-600">No matching {history ? "earlier orders" : section} in this {team ? "team" : "warehouse"}.</p>}
      {team && section === "stores" && rows.length > 0 && <p>{request.data.total} matching stores</p>}
      {rows.map(row => <article key={row.id || row.orderId || row.consumerId} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
        <div className="flex items-center gap-2">{orders && <OrderSelection bulk={bulk} order={row} />}
          {bills && <BillSelectionCheckbox bill={row} selection={billSelection} disabled={Boolean(download || billExport.format)} />}
          <h2 className="font-semibold text-slate-900">{row.storeName} · {row.invoiceNumber || row.orderId || row.consumerId}</h2></div>
        <p className="text-slate-700">{orders || history || bills || deliveries ? `${row.status} · ${money.format(row.billAmount ?? row.totalAmount)} · ${money.format(row.dueAmount)} due` :
          row.transferred ? "Transferred outside this team" : `${row.ownerName} · ${row.phone} · ${row.storeType} · ${row.address?.city || ""} · ${row.currentAgentId}`}</p>
        {registered && <p className="text-slate-600">Registered by {row.creatorName} · {row.registeredBy}</p>}
        {history && <p className="text-slate-600">{[row.agentName, row.createdAt && new Date(row.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })].filter(Boolean).join(" · ")}</p>}
        {deliveries && <p className="text-sm text-slate-600">{row.partnerName || "Delivery partner unavailable"}{row.reportDate && ` · Assigned ${new Date(row.reportDate).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}`}</p>}
        {bills && <button className={`${button} mt-2`} disabled={Boolean(download || billExport.format)} onClick={() => invoice(row.orderId)}>{download === row.orderId ? "Downloading…" : "Download invoice"}</button>}
        {orders && canConfirm && row.status === "PLACED" && <button className={`${button} mt-2`} disabled={confirming || bulk.busy} onClick={() => setConfirmation(row)}>Confirm order</button>}
        {team && (orders || (history && filters.agentId && row.agentId === filters.agentId)) && <TeamOrderActions id={id} row={row} history={history}
          canAssignDelivery={canAssignDelivery && (!history || canModifyHistory)} canCancel={canCancel && (!history || canModifyHistory)}
          canViewBills={canViewBills} refresh={refreshOrders} invoice={invoice} downloading={Boolean(download)} />}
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

function TeamOrderActions({ id, row, history, canAssignDelivery, canCancel, canViewBills, refresh, invoice, downloading }) {
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const orderPath = `${history ? "order-history/" + encodeURIComponent(row.agentId) : "orders"}/${encodeURIComponent(row.orderId)}`;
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
      {!history && <button className={button} onClick={() => setAction(action === "details" ? "" : "details")}>Order details</button>}
      {canViewBills && !["PLACED", "CANCELLED"].includes(row.status) && <button className={button} disabled={downloading} onClick={() => invoice(row.orderId)}>Download invoice</button>}
      {canCancel && !terminal && <button className={button} onClick={() => { setAction("cancel"); setError(""); }}>Cancel order</button>}
      {canAssignDelivery && (["CONFIRMED", "ASSIGNED"].includes(row.status) || (row.failedAttempt && ["SHIPPED", "OUT_FOR_DELIVERY"].includes(row.status))) &&
        <button className={button} onClick={() => { setAction("assign"); setError(""); }}>{row.status === "CONFIRMED" ? "Assign delivery" : "Reassign delivery"}</button>}
    </div>
    {action === "details" && (details.data ? <ul className="space-y-1">{details.data.order?.products?.map((item, index) => <li key={item._id || index}>{item.name} · {item.quantity} {item.uom}</li>)}</ul>
      : <WarehouseReadState request={details} />)}
    {["assign", "cancel"].includes(action) && <form className="max-w-sm space-y-2" onSubmit={save}>
      {action === "cancel" ? <label>Cancellation reason<input className={field} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        : <label>Delivery partner<select className={field} required value={partnerId} onChange={event => setPartnerId(event.target.value)}>
          <option value="">Choose a delivery partner</option>
          {partners.data?.partners?.map(partner => <option key={partner._id} value={partner._id}>{partner.name}</option>)}
        </select></label>}
      {action === "assign" && !partners.data && <WarehouseReadState request={partners} />}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <button className={button} disabled={busy}>{action === "cancel" ? "Confirm cancellation" : "Confirm assignment"}</button>
    </form>}
  </div>;
}

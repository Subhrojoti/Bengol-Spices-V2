import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCcw, Search } from "lucide-react";
import { getDeliveryCodeOptions } from "../../../../api/services";
import usePanelPermission from "../../../../hooks/usePanelPermission";
import usePanelBasePath from "../../../../hooks/usePanelBasePath";
import StoreReportBackLink from "../../../../components/common/StoreReportBackLink";
import OrderFilterLookup from "./OrderFilterLookup";
import { ORDER_STATUS_LABELS } from "../../../../utils/orderWorkspace";
import { adminRequestSession } from "../../../../utils/adminSession";
import DeliveryCodeResults from "./DeliveryCodeResults";

const statuses = ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"];
const card = "rounded-2xl border border-slate-200 bg-white shadow-sm";
const field = "mt-1 block h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700";
const button = "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 disabled:opacity-50";

export default function ActiveDeliveryCodes({ views, warehouseId, warehousePermissions, teamFilters, memberHistory = false }) {
  const [params, setParams] = useSearchParams();
  const admin = usePanelBasePath() === "/admin";
  const bulkPermission = usePanelPermission("canBulkRevealDeliveryCodes");
  const exportPermission = usePanelPermission("canExportUnmaskedDeliveryCodes");
  const mayBulkReveal = warehouseId ? admin || warehousePermissions?.canBulkRevealDeliveryCodes === true : bulkPermission;
  const mayExportUnmasked = warehouseId ? admin || warehousePermissions?.canExportUnmaskedDeliveryCodes === true : exportPermission;
  const search = params.get("codeQ") || "", agentId = teamFilters ? teamFilters.agentId || "" : params.get("codeAgent") || "", consumerId = params.get("codeStore") || "";
  const status = statuses.includes(params.get("codeStatus")) ? params.get("codeStatus") : "ALL";
  const page = Math.min(1000000, Math.max(1, Math.floor(Number(params.get("codePage"))) || 1));
  const [revision, setRevision] = useState(0);
  const readSession = useCallback(() => admin ? JSON.stringify(adminRequestSession()) : localStorage.getItem("employeeToken"), [admin]);
  const session = readSession();
  const currentSession = useCallback(() => readSession() === session, [readSession, session]);
  const loadOptions = useCallback((query, options) => getDeliveryCodeOptions({
    ...query, ...(memberHistory && { view: "MEMBER_HISTORY" }),
  }, options, warehouseId), [warehouseId, memberHistory]);
  const update = useCallback((patch, resetPage = true, replace = false) => setParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(patch)) { if (!value || value === "ALL") next.delete(key); else next.set(key, String(value)); }
    if (resetPage) next.delete("codePage");
    return next;
  }, { replace }), [setParams]);
  const filtersKey = JSON.stringify({ ...teamFilters, q: search, agentId, consumerId, status, ...(memberHistory && { view: "MEMBER_HISTORY" }) });
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    const events = ["focus", "live:order-placed", "live:delivery-alert", "admin:session-changed", "employee:session-changed"];
    const storage = event => { if ([null, "employeeToken", "permissions", "adminToken", "adminCookieSession"].includes(event.key)) refresh(); };
    events.forEach(event => window.addEventListener(event, refresh));
    window.addEventListener("storage", storage);
    return () => { events.forEach(event => window.removeEventListener(event, refresh)); window.removeEventListener("storage", storage); };
  }, [refresh]);
  return <div className={warehouseId ? "min-w-0 space-y-4" : "min-h-screen min-w-0 space-y-4 bg-slate-50 px-5 pb-8 pt-5 lg:px-8"}>
    {!warehouseId && <StoreReportBackLink />}
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-semibold text-slate-900">{teamFilters ? "Delivery Codes" : warehouseId ? "Warehouse orders" : "Orders"}</h1><p className="mt-1 text-sm text-slate-500">Find delivery codes for active orders</p></div><button className={button} onClick={refresh}><RefreshCcw size={15} />Refresh</button></div>
    {views}
    <div className={`${card} grid items-start gap-3 p-3 sm:grid-cols-2 ${teamFilters ? "xl:grid-cols-[minmax(240px,2fr)_1fr_1fr_auto]" : "xl:grid-cols-[minmax(240px,2fr)_1fr_1fr_1fr_auto]"}`}>
      <label className="min-w-0 text-xs font-medium text-slate-500">Search<div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Search active delivery codes" maxLength={100} value={search} onChange={e => update({ codeQ: e.target.value }, true, true)} placeholder="Order, store, phone or agent" className={`${field} pl-9`} /></div></label>
      {!teamFilters && <OrderFilterLookup type="agent" filterAgentStatus value={agentId} onChange={value => update({ codeAgent: value })} loadOptions={loadOptions} />}
      <OrderFilterLookup type="store" value={consumerId} onChange={value => update({ codeStore: value })} loadOptions={loadOptions} />
      <label className="text-xs font-medium text-slate-500">Status<select aria-label="Active delivery status" className={field} value={status} onChange={e => update({ codeStatus: e.target.value })}><option value="ALL">All active orders</option>{statuses.map(value => <option key={value} value={value}>{ORDER_STATUS_LABELS[value]}</option>)}</select></label>
      <button className="h-10 self-end rounded-lg px-3 text-sm text-blue-600 hover:bg-slate-50" onClick={() => update({ codeQ: "", codeAgent: "", codeStore: "", codeStatus: "" })}>{teamFilters ? "Clear search, store and status" : "Clear filters"}</button>
    </div>
    <DeliveryCodeResults key={JSON.stringify([warehouseId, session, filtersKey, revision, mayBulkReveal, mayExportUnmasked])}
      filtersKey={filtersKey} warehouseId={warehouseId} page={page} onPageChange={value => update({ codePage: value }, false)}
      onRefresh={refresh} mayBulkReveal={mayBulkReveal} mayExportUnmasked={mayExportUnmasked} currentSession={currentSession} />
  </div>;
}

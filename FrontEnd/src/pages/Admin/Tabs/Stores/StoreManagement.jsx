import { useCallback, useEffect, useState } from "react";
import { getOfficeStoreOptions, getOfficeStores } from "../../../../api/services";
import StorePhoto from "../../../../components/common/StorePhoto";
import { imageThumbnail } from "../../../../utils/image";
import useLatestRequest from "../../../../hooks/useLatestRequest";
import usePanelPermission from "../../../../hooks/usePanelPermission";
import StoreChanges from "../Agent/tabs/StoreChanges";
import StoreEditDialog from "./StoreEditDialog";
import StoreTransferDialog from "./StoreTransferDialog";
import { button, field, primary, storeTypes } from "./storeFields";

const emptyFilters = { search: "", location: "", creator: "", manager: "", storeType: "", status: "", pending: "" };
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const formatDate = value => value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : "—";

function StoreDirectory({ onRequests }) {
  const canEdit = usePanelPermission("canEditStores");
  const canChangeType = usePanelPermission("canChangeStoreType");
  const canTransfer = usePanelPermission("canTransferStores");
  const [filters, setFilters] = useState(emptyFilters);
  const [draft, setDraft] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [agents, setAgents] = useState([]);
  const [optionsError, setOptionsError] = useState(false);
  const [selected, setSelected] = useState([]);
  const [edit, setEdit] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const begin = useLatestRequest();
  const beginOptions = useLatestRequest();
  const canPickDestination = canTransfer && agents.some(agent => agent.eligible);

  const load = useCallback(async () => {
    const request = begin();
    setLoading(true);
    setError("");
    try {
      const result = await getOfficeStores({ ...filters, page }, { signal: request.signal });
      if (request.current()) setData(result);
    } catch (failure) {
      if (request.current()) setError(failure.response?.data?.message || "Could not load the stores.");
    } finally {
      if (request.current()) setLoading(false);
    }
  }, [begin, filters, page]);
  const loadOptions = useCallback(async () => {
    const request = beginOptions();
    setOptionsError(false);
    try {
      const result = await getOfficeStoreOptions({ signal: request.signal });
      if (request.current()) setAgents(result.agents);
    } catch {
      if (request.current()) setOptionsError(true);
    }
  }, [beginOptions]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadOptions(); }, [loadOptions]);

  const apply = next => {
    setPage(1);
    setSelected([]);
    setFilters({ ...next });
  };
  const agentOptions = Object.fromEntries(agents.map(agent => [agent.agentId, `${agent.name} · ${agent.agentId}`]));
  const change = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  const select = (key, label, options) => <label className="space-y-1 text-sm font-medium text-slate-700">{label}
    <select className={field} value={draft[key]} onChange={event => change(key, event.target.value)}>
      <option value="">All</option>
      {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </select>
  </label>;
  const toggle = id => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  const refreshed = () => { setEdit(null); setTransfer(null); setSelected([]); load(); };
  const changepage = next => { setPage(next); };
  return <section className="space-y-4">
    <form onSubmit={event => { event.preventDefault(); apply(draft); }} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-sm font-medium text-slate-700">Search stores
          <input className={field} type="search" placeholder="Store name, phone or ID" value={draft.search} onChange={event => change("search", event.target.value)} />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-700">Location
          <input className={field} type="search" placeholder="Street, city, state or pincode" value={draft.location} onChange={event => change("location", event.target.value)} />
        </label>
        {select("creator", "Registering Agent", agentOptions)}
        {select("manager", "Assigned Agent", agentOptions)}
        {select("storeType", "Store type", storeTypes)}
        {select("status", "Store status", { ACTIVE: "Active", INACTIVE: "Archived" })}
        {select("pending", "Pending requests", { YES: "Has pending request", NO: "No pending request" })}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary}>Apply filters</button>
        <button type="button" className={button} onClick={() => { setDraft(emptyFilters); apply(emptyFilters); }}>Clear filters</button>
      </div>
    </form>
    {optionsError && <div role="alert" className="rounded-xl border border-amber-200 p-3 text-sm text-slate-700">Could not load Agents for filters and transfers. <button type="button" className="font-medium text-blue-600" onClick={loadOptions}>Retry</button></div>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-sm text-slate-500">{loading ? "Loading stores…" : `${data?.total ?? 0} matching stores`}</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} onClick={load} disabled={loading}>Refresh</button>
        {canTransfer && <>
          <button className={button} disabled={!selected.length || !canPickDestination || loading || !!error}
            onClick={() => setTransfer({ consumerIds: selected })}>Transfer selected ({selected.length})</button>
          <button className={button} disabled={!data?.total || !canPickDestination || loading || !!error || JSON.stringify(filters) !== JSON.stringify(draft)}
            onClick={() => setTransfer({ all: true, filters })}>Transfer matching stores</button>
        </>}
      </div>
    </div>
    {error && <div role="alert" className="rounded-xl border border-rose-200 p-3 text-sm text-rose-700 dark:text-rose-300">{error}</div>}
    {!error && !loading && !data?.stores.length && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">No stores match these filters.</p>}
    {!error && <div aria-busy={loading} className="grid gap-3 xl:grid-cols-2">
      {data?.stores.map(store => <article key={store.consumerId} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
        <header className="flex flex-wrap items-start gap-3">
          {canTransfer && <input type="checkbox" aria-label={`Select ${store.storeName}`} checked={selected.includes(store.consumerId)}
            disabled={loading} onChange={() => toggle(store.consumerId)} className="mt-2" />}
          <StorePhoto src={imageThumbnail(store.image?.url)} fallbackSrc={store.image?.url} name={store.storeName} />
          <div className="min-w-0 flex-1">
            <h2 className="break-words font-semibold text-slate-900">{store.storeName}</h2>
            <p className="text-xs text-slate-500">{store.consumerId} · {storeTypes[store.storeType] || store.storeType} · {store.status === "INACTIVE" ? "Archived" : "Active"}</p>
          </div>
          {store.pendingRequest && (onRequests
            ? <button className={button} onClick={() => onRequests(store.consumerId)}>Pending request</button>
            : <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">Pending request</span>)}
        </header>
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          <div><dt className="text-xs text-slate-500">Owner</dt><dd className="break-words text-slate-800">{store.ownerName} · {store.phone}</dd></div>
          <div><dt className="text-xs text-slate-500">GST number</dt><dd className="text-slate-800">{store.gstNumber || "—"}</dd></div>
          <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Address</dt><dd className="break-words text-slate-800">
            {[store.address?.street, store.address?.city, store.address?.state, store.address?.pincode].filter(Boolean).join(", ")}
          </dd></div>
          <div><dt className="text-xs text-slate-500">Registering Agent</dt><dd className="text-slate-800">{store.creatorName} ({store.registeredBy})</dd></div>
          <div><dt className="text-xs text-slate-500">Assigned Agent</dt><dd className="text-slate-800">{store.assignedAgentName} ({store.currentAgentId})</dd></div>
          <div><dt className="text-xs text-slate-500">Registered</dt><dd className="text-slate-800">{formatDate(store.createdAt)}</dd></div>
        </dl>
        <footer className="flex flex-wrap gap-2">
          {(canEdit || canChangeType) && <button className={button} disabled={loading} onClick={() => setEdit(store)}>{canEdit ? "Edit store" : "Change store type"}</button>}
          {canTransfer && <button className={button} disabled={!canPickDestination || loading} onClick={() => setTransfer({ consumerIds: [store.consumerId] })}>Transfer store</button>}
        </footer>
      </article>)}
    </div>}
    {!error && data?.pages > 1 && <nav aria-label="Store pages" className="flex flex-wrap items-center justify-between gap-2">
      <button className={button} disabled={loading || data.page <= 1} onClick={() => changepage(data.page - 1)}>Previous</button>
      <span className="text-sm text-slate-500">Page {data.page} of {data.pages}</span>
      <button className={button} disabled={loading || data.page >= data.pages} onClick={() => changepage(data.page + 1)}>Next</button>
    </nav>}
    {edit && <StoreEditDialog store={edit} canEdit={canEdit} canChangeType={canChangeType} onClose={() => setEdit(null)} onSaved={refreshed} />}
    {transfer && <StoreTransferDialog selection={transfer} agents={agents} onClose={() => setTransfer(null)} onSaved={refreshed} />}
  </section>;
}

export default function StoreManagement() {
  const canView = usePanelPermission("canViewStores");
  const canReview = usePanelPermission("canReviewStoreChanges");
  const [tab, setTab] = useState(canView ? "stores" : "requests");
  const [requestedStore, setRequestedStore] = useState(null);
  const showDirectory = canView && (tab === "stores" || !canReview);
  return <section className="space-y-4 p-4 sm:p-6">
    <h1 className="text-xl font-semibold text-slate-900">Stores</h1>
    {canView && canReview && <nav aria-label="Stores sections" className="flex flex-wrap gap-2">
      <button className={showDirectory ? primary : button} onClick={() => setTab("stores")} aria-current={showDirectory ? "page" : undefined}>All stores</button>
      <button className={!showDirectory ? primary : button} onClick={() => { setRequestedStore(null); setTab("requests"); }} aria-current={!showDirectory ? "page" : undefined}>Pending requests</button>
    </nav>}
    {showDirectory ? <StoreDirectory onRequests={canReview ? id => { setRequestedStore(id); setTab("requests"); } : undefined} />
      : canReview && <>
        {requestedStore && <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>Requests for {requestedStore}</span><button className={button} onClick={() => setRequestedStore(null)}>Show all requests</button>
        </div>}
        <StoreChanges key={requestedStore || "all"} consumerId={requestedStore ?? undefined} />
      </>}
  </section>;
}

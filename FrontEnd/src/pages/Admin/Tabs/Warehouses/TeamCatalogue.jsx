import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { readWarehouse } from "../../../../api/warehouses";
import Pagination from "../../../../components/common/Pagination";
import CatalogueProductCard from "../CatalogueProductCard";
import { button, field, primary } from "../Stores/storeFields";
import WarehouseReadState from "./WarehouseReadState";
import { warehouseMessage } from "./useWarehouseData";

const REFRESH_INTERVAL_MS = 30_000;

export default function TeamCatalogue({ id, readOnly }) {
  const [draft, setDraft] = useState("");
  const [q, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [agentId, setAgent] = useState("");
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(value => value + 1);
  const key = JSON.stringify([id, q, page, agentId]);

  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    async function load() {
      if (document.hidden || reading) return;
      reading = true;
      try {
        const data = await readWarehouse(id, "catalogue", { q, page, agentId }, controller.signal);
        if (!Array.isArray(data?.products) || !Array.isArray(data.agents)) throw new Error("Incomplete catalogue response");
        if (!controller.signal.aborted) setResult({ key, data });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ key, error: error.response?.status === 403 ? "You do not have permission to view this team catalogue." : warehouseMessage(error) });
        }
      } finally {
        reading = false;
      }
    }
    void load();
    const interval = setInterval(load, REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("focus", load);
    };
  }, [id, q, page, agentId, key, revision]);

  const current = result?.key === key ? result : null;
  const agents = result?.data?.agents || [];
  const catalogue = current?.data;

  function search(event) {
    event.preventDefault();
    setSearch(draft.trim());
    setPage(1);
  }

  return <section className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Team Catalogue</h2>
        <p className="mt-1 text-sm text-slate-600">Rates and stock for this team. Location rates may apply for channels without a team or Agent override.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={refresh}>Refresh catalogue</button>
        {!readOnly && <Link className={button} to={`../${id}/rates`}>Manage rates</Link>}
      </div>
    </header>
    <form className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:grid-cols-[1fr_1fr_auto] lg:items-end" onSubmit={search}>
      <label className="min-w-0 text-sm text-slate-700">Rates for
        <select className={`${field} mt-1`} value={agentId} onChange={event => { setAgent(event.target.value); setPage(1); }}>
          <option value="">Whole team</option>
          {agentId && !agents.some(agent => agent.agentId === agentId) && <option value={agentId}>{agentId}</option>}
          {agents.map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.name} · {agent.agentId}</option>)}
        </select>
      </label>
      <label className="min-w-0 text-sm text-slate-700">Search team catalogue
        <input className={`${field} mt-1`} type="search" placeholder="Product, pack size or SKU" maxLength={100} value={draft}
          onChange={event => setDraft(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className={primary}>Search</button>
        {(draft || q) && <button type="button" className={button} onClick={() => { setDraft(""); setSearch(""); setPage(1); }}>Clear search</button>}
      </div>
    </form>
    {!catalogue ? <WarehouseReadState request={{ error: current?.error, refresh }} />
      : !catalogue.products.length ? <p role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
        {q ? "No matching products. Try a different name, pack size or SKU." : "No active products are in the catalogue."}
      </p> : <>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{catalogue.products.map(product => <CatalogueProductCard key={product._id} product={product} />)}</div>
        <Pagination page={catalogue.page} pageCount={catalogue.pages} total={catalogue.total} pageSize={catalogue.pageSize} pageSizeOptions={[catalogue.pageSize]}
          from={(catalogue.page - 1) * catalogue.pageSize + 1} to={(catalogue.page - 1) * catalogue.pageSize + catalogue.products.length}
          onPageChange={setPage} label="products" />
      </>}
  </section>;
}

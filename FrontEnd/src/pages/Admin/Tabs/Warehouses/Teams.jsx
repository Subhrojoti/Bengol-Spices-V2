import { useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import axios from "../../../../api/axiosInstance";
import { button, field, primary } from "../Stores/storeFields";
import ConfirmDialog from "../../../../components/common/ConfirmDialog";
import CashVerification from "../CashVerification/CashVerification";
import ProductSales from "../ProductSales/ProductSales";
import { WarehouseDashboard } from "./Warehouses";
import WarehouseInventory from "./WarehouseInventory";
import WarehouseRecords from "./WarehouseRecords";
import WarehouseStaff from "./WarehouseStaff";
import WarehouseReadState from "./WarehouseReadState";
import useWarehouseData, { warehouseMessage } from "./useWarehouseData";
import { teamSections } from "../../../../config/teamNavigation";
import DispatchMappings from "../Delivery/tabs/DispatchMappings";
import TeamFilters from "./TeamFilters";
import ActiveDeliveryCodes from "../Orders/ActiveDeliveryCodes";
import AgentDuty from "../Agent/AgentDuty";
import TeamLocations from "./TeamLocations";
import TeamCatalogue from "./TeamCatalogue";

const base = "/api/warehouses";
const path = id => `${base}/${encodeURIComponent(id)}`;
const card = "space-y-3 rounded-xl border border-slate-200 bg-white p-4";
const tiers = { retailerPrice: "Retailer", wholesalerPrice: "Wholesaler", distributorPrice: "Distributor", horecaPrice: "HoReCa" };
const storeTypes = { RETAILER: "retailerPrice", WHOLESALER: "wholesalerPrice", DISTRIBUTOR: "distributorPrice", HORECA: "horecaPrice" };
const leaderGrants = {
  canViewDashboardSummary: "View dashboard and leaderboard",
  canViewTeamMembers: "View team members",
  canGetAllOrders: "View team orders",
  canViewDeliveryCodes: "View and reveal individual team delivery codes",
  canBulkRevealDeliveryCodes: "Reveal team delivery codes in bulk",
  canExportUnmaskedDeliveryCodes: "Export unmasked team delivery codes",
  canViewDeliveryAttendance: "View team Delivery Partner attendance",
  canViewAgentAttendance: "View team Agent attendance",
  canTrackDeliveryLocations: "View team Delivery Partner duty locations",
  canTrackAgentLocations: "View team Agent duty locations",
  canViewTeamOrderHistory: "View current members’ earlier orders, sales, bills, delivery codes and cash history",
  canModifyTeamOrderHistory: "Modify current members’ earlier orders (includes history access, requires View team orders and the applicable cancel or assign permission)",
  canConfirmOrders: "Confirm team orders",
  canCancelOrders: "Cancel team orders",
  canAssignDelivery: "Assign team deliveries",
  canViewStores: "View team stores",
  canViewBills: "View bills and download invoices",
  canViewWarehouseReports: "View Product Sales",
  canManageTeamRates: "View team catalogue and manage rates",
  canManageTeamTargets: "Manage team targets",
  canViewWarehouseInventory: "View team stock",
};
const sensitiveGrants = new Set(["canViewDeliveryCodes", "canBulkRevealDeliveryCodes", "canExportUnmaskedDeliveryCodes", "canTrackAgentLocations", "canViewAgentAttendance", "canViewDeliveryAttendance", "canTrackDeliveryLocations", "canViewTeamOrderHistory", "canModifyTeamOrderHistory"]);
const filterKeys = { agentId: "teamAgent", partnerId: "teamPartner", from: "teamFrom", to: "teamTo" };
const teamFilterFields = {
  dashboard: { agent: true, paired: true, dateBasis: "Orders by placement date. Payment cards use the selected period. Staffing and stock show current counts." },
  leaderboard: { paired: true, dateBasis: "Orders by placement date and completed deliveries by delivery date." },
  orders: { agent: true, agentStatus: true, partner: true, dateBasis: "Order placement date" },
  "order-history": { agent: true, agentStatus: true, dateBasis: "Order placement date" },
  stores: { agent: true, dateBasis: "Store registration date. Choose current assignment or original registration below." },
  bills: { agent: true, agentStatus: true, dateBasis: "Invoice date" },
  cash: { agent: true, dateBasis: "Payment collection date" },
  deliveries: { agent: true, partner: true, dateBasis: "Delivery assignment date" },
  targets: { agent: true, dateBasis: "Targets active during the selected dates. Progress follows the original target period." },
  "delivery-codes": { agent: true, agentStatus: true, partner: true, dateBasis: "Order placement date" },
};

function TeamForm({ team, employees, saved }) {
  const [name, setName] = useState(team?.name || "");
  const [leaderId, setLeader] = useState(team?.teamLeader || "");
  const [verifyCash, setVerify] = useState(team?.teamCashVerification === true);
  const [teamGrants, setTeamGrants] = useState(() => Object.fromEntries(Object.keys(leaderGrants).map(key =>
    [key, team?.teamGrants == null ? !sensitiveGrants.has(key) : team.teamGrants[key] === true])));
  return <SaveForm label={team ? "Save team settings" : "Create team"} save={requestId => {
    const payload = { name, leaderId, verifyCash, teamGrants, expectedRevision: team?.revision || 0, requestId };
    return team ? axios.patch(path(team.warehouseId), payload) : axios.post(`${base}/teams`, payload);
  }} saved={saved}>
    <label>Team name<input className={field} required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
    <label>Team Leader<select className={field} required value={leaderId} onChange={event => setLeader(event.target.value)}>
      <option value="">Select an active employee</option>
      {employees.map(employee => <option key={employee._id} value={employee._id}>{employee.name} · {employee.employeeId}</option>)}
    </select></label>
    <fieldset className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:col-span-2 sm:grid-cols-2">
      <legend className="px-1 font-medium text-slate-800">Team Leader permissions</legend>
      {Object.entries(leaderGrants).map(([key, label]) => <label className="flex items-start gap-2 text-sm text-slate-700" key={key}>
        <input type="checkbox" className="mt-1" checked={teamGrants[key] || (key === "canViewTeamOrderHistory" && teamGrants.canModifyTeamOrderHistory)}
          disabled={key === "canViewTeamOrderHistory" && teamGrants.canModifyTeamOrderHistory}
          onChange={event => setTeamGrants(prev => ({ ...prev, [key]: event.target.checked }))} />{label}
      </label>)}
      <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="mt-1" checked={verifyCash} onChange={event => setVerify(event.target.checked)} />Allow this leader to verify agent cash</label>
    </fieldset>
  </SaveForm>;
}

function SaveForm({ label, save, saved, onCancel, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(null);
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    try { await save(requestId.current ??= crypto.randomUUID(), form); requestId.current = null; saved(); }
    catch (failure) { setError(warehouseMessage(failure)); }
    finally { setBusy(false); }
  };
  return <form onSubmit={submit} onChange={() => { requestId.current = null; }} className={card}>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">{children}</fieldset>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={primary} disabled={busy}>{busy ? "Saving…" : label}</button>
      {onCancel && <button type="button" className={button} disabled={busy} onClick={onCancel}>Cancel</button>}
    </div>
  </form>;
}

function TeamIndex() {
  const request = useWarehouseData(null, "teams", { summary: "1" });
  const [selected, setSelected] = useState("");
  if (!request.data) return <WarehouseReadState request={request} />;
  const { admin, warehouses, employees, viewer } = request.data;
  const visible = warehouses.filter(row => !selected || row.warehouseId === selected);
  const sum = key => visible.reduce((total, row) => total + (row.summary?.[key] || 0), 0);
  return <section className="space-y-4">
    <h1 className="text-xl font-semibold text-slate-900">Teams</h1>
    {(admin || viewer) && <div className={card}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 grow text-sm">Team<select className={field} value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">All teams</option>
          {warehouses.map(team => <option value={team.warehouseId} key={team.warehouseId}>{team.name}</option>)}
        </select></label>
        <button type="button" className={button} onClick={request.refresh}>Refresh</button>
      </div>
      <p className="text-sm text-slate-500">All time, excluding cancelled orders. Open a team below to view its records.</p>
      <div className="grid gap-3 sm:grid-cols-4">{[["Orders", sum("orders")], ["Delivered", sum("delivered")], ["Order value", rupees.format(sum("value"))], ["Due", rupees.format(sum("due"))]].map(([key, value]) =>
        <div key={key} className="min-w-0"><p className="text-sm text-slate-500">{key}</p><strong className="break-words text-lg">{value}</strong></div>)}</div>
    </div>}
    {admin && <TeamForm employees={employees} saved={request.refresh} />}
    <div className="grid gap-3 sm:grid-cols-2">{visible.map(team => <Link className={card} key={team.warehouseId} to={`${team.warehouseId}/dashboard`}>
      <strong>{team.name}</strong>
      {team.summary && <p className="text-sm">{team.summary.orders} orders | {rupees.format(team.summary.value)} | {rupees.format(team.summary.due)} due</p>}
      {admin && <p>{employees.find(employee => employee._id === team.teamLeader)?.name || "Leader inactive"}</p>}
    </Link>)}</div>
    {!warehouses.length && <p>No teams available.</p>}
  </section>;
}

function TeamRateEditor({ id, agentId, product, rows, saved }) {
  const existing = rows.find(row => row.agentId === agentId && row.product === product._id)?.prices || {};
  const inherited = agentId ? rows.find(row => !row.agentId && row.product === product._id)?.prices : null;
  const [prices, setPrices] = useState(existing);
  const blocked = new Set((product.blockedStoreTypes || []).map(type => storeTypes[type]));
  return <SaveForm label="Save rates" saved={saved} save={requestId => axios.put(`${path(id)}/rates/${product._id}`, {
    requestId, agentId, expectedVersion: product.rateVersion,
    prices: Object.fromEntries(Object.entries(prices).filter(([key, value]) => value !== "" && !blocked.has(key)).map(([key, value]) => [key, Number(value)])),
  })}>
    {Object.entries(tiers).map(([key, label]) => <label key={key}>{label}{blocked.has(key) && " · Blocked by Admin"}
      <input type="number" className={field} min=".01" max="10000000" step=".01" disabled={blocked.has(key)}
        value={blocked.has(key) ? "" : prices[key] ?? ""} onChange={event => setPrices({ ...prices, [key]: event.target.value })}
        placeholder={blocked.has(key) ? "Blocked" : inherited?.[key] != null ? `Team ${rupees.format(inherited[key])}` :
          product.defaultRates?.[key] != null ? `Admin ${rupees.format(product.defaultRates[key])}` : "Use inherited rate"} />
    </label>)}
  </SaveForm>;
}

function TeamRates({ id }) {
  const [q, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [agentId, setAgent] = useState("");
  const [editing, setEditing] = useState(false);
  const [productId, setProduct] = useState("");
  const request = useWarehouseData(id, "rates", { q, page, category, agentId });
  const product = request.data?.products.find(row => row._id === productId);
  const move = value => { setPage(value); setProduct(""); };
  const rates = new Map((request.data?.rates || []).map(row => [row.product + ":" + row.agentId, row.prices]));
  const price = amount => amount == null ? "—" : rupees.format(amount);
  return <section className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button className={primary} aria-pressed={editing} onClick={() => { setEditing(!editing); setProduct(""); }}>{editing ? "Done editing" : "Edit rates"}</button>
      <button className={button} onClick={() => { setProduct(""); request.refresh(); }}>Reload rates</button>
      <Link className={button} to={`../${id}/catalogue`}>Open team catalogue</Link>
    </div>
    <p className="text-sm text-slate-600">Prices are per order unit. Agent rates override team rates. Blank fields inherit the next applicable rate. Admin defaults appear below each rate.</p>
    <div className="grid gap-3 sm:grid-cols-3">
      <label>Rates for<select className={field} value={agentId} disabled={!request.data && !request.error} onChange={event => { setAgent(event.target.value); setProduct(""); }}>
        <option value="">Whole team</option>
        {agentId && !request.data?.agents.some(agent => agent.agentId === agentId) && <option value={agentId} hidden>{agentId}</option>}
        {request.data?.agents.map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.name} · {agent.agentId}</option>)}
      </select></label>
      <label>Category<select className={field} value={category} disabled={!request.data} onChange={event => { setCategory(event.target.value); move(1); }}>
        <option value="">All categories</option>
        {category && !request.data?.categories?.includes(category) && <option hidden>{category}</option>}
        {request.data?.categories?.map(name => <option key={name}>{name}</option>)}
      </select></label>
      <label>Search products<input className={field} type="search" maxLength={100} placeholder="Name, SKU or pack size" value={q} onChange={event => { setSearch(event.target.value); move(1); }} /></label>
    </div>
    {!request.data ? <WarehouseReadState request={request} /> : agentId && !request.data.agents.some(agent => agent.agentId === agentId) ?
      <p role="alert">This agent is no longer available. Choose another agent.</p> : <>
      {product && <div className={card}>
        <strong>{[product.name, product.packSize, product.sku, agentId || "Whole team"].filter(Boolean).join(" · ")}</strong>
        <p>Enter prices per {product.uom}{product.uom === "chain" && product.packetsPerChain > 0 ? ` (${product.packetsPerChain} packets per chain)` : ""}.</p>
        <TeamRateEditor key={productId} id={id} agentId={agentId} product={product} rows={request.data.rates} saved={() => { setProduct(""); request.refresh(); }} />
      </div>}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[650px] text-left text-sm text-slate-900">
          <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Product / unit</th>
            {Object.values(tiers).map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead>
          <tbody>{request.data.products.map(row => {
            const team = rates.get(row._id + ":");
            const personal = agentId && rates.get(row._id + ":" + agentId);
            const blocked = new Set(row.blockedStoreTypes?.map(type => storeTypes[type]));
            return <tr key={row._id} className="border-t border-slate-200">
              <td className="p-3"><strong>{row.name} {row.packSize}</strong>
                <p className="text-xs text-slate-600">{[row.sku, row.category, row.uom].filter(Boolean).join(" · ")}</p>
                {editing && !row.variantBlocked && blocked.size < 4 && <button className={button} onClick={event => {
                  setProduct(row._id);
                  event.currentTarget.closest("section").scrollIntoView({ block: "start" });
                }}>Edit</button>}</td>
              {Object.keys(tiers).map(key => <td className="p-3 tabular-nums" key={key}>
                {row.variantBlocked || blocked.has(key) ? "Blocked" : <>
                  {price(personal?.[key] ?? team?.[key] ?? row.defaultRates?.[key])}
                  <p className="text-xs text-slate-500">Admin {price(row.defaultRates?.[key])}</p>
                </>}
              </td>)}
            </tr>;
          })}</tbody>
        </table>
        {!request.data.total && <p className="p-4">No matching products.</p>}
      </div>
      <div className="flex items-center gap-2">
        <button className={button} disabled={page <= 1} onClick={() => move(page - 1)}>Previous</button>
        <span>Page {page} of {Math.max(1, Math.ceil(request.data.total / 25))}</span>
        <button className={button} disabled={page * 25 >= request.data.total} onClick={() => move(page + 1)}>Next</button>
      </div>
    </>}
  </section>;
}

const targetTypes = { ORDER: "Units ordered", PAYMENT: "Verified payment count", STORE_CREATION: "Stores registered", SALES: "Sales Target" };
const targetNumber = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const targetPercent = value => `${targetNumber.format(value)}%`;

function TeamTargetProgress({ target }) {
  const [showAgents, setShowAgents] = useState(false);
  if (!target.progress) return null;
  const { goalValue, achievedValue, remainingValue, achievementPercent } = target.progress;
  const amount = value => (target.type === "SALES" ? rupees : targetNumber).format(value);
  return <div className="space-y-2">
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[["Assigned goal", amount(goalValue)], ["Achieved", amount(achievedValue)],
        ["Remaining", amount(remainingValue)], ["Achievement", targetPercent(achievementPercent)]].map(([label, value]) =>
        <div key={label} className="min-w-0 rounded-lg border border-slate-200 px-3 py-2">
          <dt className="text-xs text-slate-600">{label}</dt>
          <dd className="break-words font-semibold tabular-nums text-slate-900">{value}</dd>
        </div>)}
    </dl>
    <progress aria-label="Overall goal achievement" value={Math.min(100, achievementPercent)} max={100} className="block h-2 w-full accent-blue-600" />
    {target.agentProgress.length > 1 && <p className="text-xs text-slate-600">Remaining and achievement count each agent’s goal separately.</p>}
    <details onToggle={event => setShowAgents(event.currentTarget.open)} className="rounded-lg border border-slate-200">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-slate-700">Progress by agent</summary>
      {showAgents && <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-700">
          <thead className="border-y border-slate-200 bg-slate-50">
            <tr>{["Agent", "Achieved", "Remaining", "Achievement"].map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-2">{label}</th>)}</tr>
          </thead>
          <tbody>{target.agentProgress.map(agent => <tr key={agent.agentId} className="border-b border-slate-200 last:border-0">
            <th scope="row" className="px-3 py-2 font-medium">{agent.name}{agent.name !== agent.agentId && <span className="block text-xs font-normal text-slate-500">{agent.agentId}</span>}</th>
            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{amount(agent.achievedValue)}</td>
            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{amount(agent.remainingValue)}</td>
            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{targetPercent(agent.achievementPercent)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </details>
  </div>;
}

function TeamTargetGoal({ type, value }) {
  const sales = type === "SALES";
  return <label>{sales ? "Goal (₹ per agent)" : "Goal per agent"}
    <input name="targetValue" className={field} defaultValue={value} type="number" required min={sales ? ".01" : "1"} step={sales ? ".01" : "1"} />
  </label>;
}

function TeamTargets({ id, filters, readOnly }) {
  const [page, setPage] = useState(1);
  const request = useWarehouseData(id, "targets", { ...filters, page });
  const [type, setType] = useState("ORDER");
  const [editing, setEditing] = useState(null);
  const [removal, setRemoval] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const targetsPath = `${path(id)}/targets`;
  const remove = async () => {
    if (!removal || busy) return;
    setBusy(true); setError("");
    try {
      await axios.delete(`${targetsPath}/${removal.target._id}`, { data: { expectedRevision: removal.target.teamRevision || 0, requestId: removal.requestId } });
      setRemoval(null); request.refresh();
    } catch (failure) { setError(warehouseMessage(failure)); }
    finally { setBusy(false); }
  };
  if (!request.data) return <WarehouseReadState request={request} />;
  return <section className="space-y-3">
    {!readOnly && <SaveForm label="Create target" saved={request.refresh} save={(requestId, form) =>
      axios.post(targetsPath, { ...Object.fromEntries(form), targetValue: Number(form.get("targetValue")), requestId })}>
      <label>Target name<input name="name" className={field} required maxLength={120} /></label>
      <label>Metric<select name="type" className={field} value={type} onChange={event => setType(event.target.value)}>{Object.entries(targetTypes).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
      <TeamTargetGoal type={type} />
      <label>Period<select name="period" className={field}><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option></select></label>
      <label>Assigned to<select name="agentId" className={field}><option value="">Current team agents</option>
        {request.data.agents.map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.name}</option>)}
      </select></label>
      {type === "SALES" && <p className="sm:col-span-2 text-sm text-slate-600">Counts verified sales from team orders placed in the target period. Each assigned agent has their own goal.</p>}
    </SaveForm>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold text-slate-900">Assigned targets</h2>
      <button type="button" className={button} onClick={request.refresh}>Refresh</button>
    </div>
    {!request.data.targets.length && <p className="text-sm text-slate-600">No team targets yet.</p>}
    {request.data.targets.map(target => <article className={card} key={target._id}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">{target.name}</h3>
          <p className="text-sm text-slate-600">{targetTypes[target.type]} · {target.type === "SALES" ? rupees.format(target.targetValue) : target.targetValue} per agent · {(target.period || "DAILY").toLowerCase()}</p>
          <p className="text-sm text-slate-600">{filters?.agentId ? "1 selected agent" : `${target.assignedAgentIds.length} assigned`} · {target.editable ? "Active" : "Ended"} · {target.completedAgents} reached their goal</p>
        </div>
        {!readOnly && <div className="flex gap-2">
          {target.editable && editing !== target._id && <button type="button" className={button} onClick={() => setEditing(target._id)}>Edit target</button>}
          <button type="button" className={`${button} text-rose-700`} disabled={editing === target._id} onClick={() => { setError(""); setRemoval({ target, requestId: crypto.randomUUID() }); }}>Delete target</button>
        </div>}
      </div>
      <TeamTargetProgress target={target} />
      {editing === target._id && target.editable && <SaveForm label="Save changes" onCancel={() => setEditing(null)} saved={() => { setEditing(null); request.refresh(); }}
        save={(requestId, form) => axios.patch(`${targetsPath}/${target._id}`, { name: form.get("name"), targetValue: Number(form.get("targetValue")), expectedRevision: target.teamRevision || 0, requestId })}>
        <label>Target name<input name="name" className={field} defaultValue={target.name} required maxLength={120} /></label>
        <TeamTargetGoal type={target.type} value={target.targetValue} />
      </SaveForm>}
    </article>)}
    {request.data.pages > 1 && <div className="flex items-center gap-3 text-sm text-slate-600">
      <button type="button" className={button} disabled={request.data.page <= 1} onClick={() => setPage(request.data.page - 1)}>Previous</button>
      <span>Page {request.data.page} of {request.data.pages}</span>
      <button type="button" className={button} disabled={request.data.page >= request.data.pages} onClick={() => setPage(request.data.page + 1)}>Next</button>
    </div>}
    <ConfirmDialog open={Boolean(removal)} title="Delete team target?" tone="danger" confirmLabel="Delete target" busy={busy}
      description={removal && `“${removal.target.name}” will be removed from the team’s target list. Its audit history and recorded progress will be kept.`}
      detail={error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      onConfirm={remove} onClose={() => setRemoval(null)} />
  </section>;
}

function TeamReturns({ id, readOnly }) {
  const request = useWarehouseData(id, "returns");
  const partners = useWarehouseData(id, "delivery-partners", null, !readOnly);
  const [selected, setSelected] = useState("");
  if (!request.data) return <WarehouseReadState request={request} />;
  return <section className="space-y-3">
    {!request.data.data.length && <p>No return requests for this team.</p>}
    {request.data.data.map(row => <article className={card} key={row.returnId}>
      <h2 className="font-semibold">{row.returnId} · {row.orderId}</h2>
      <p>{row.status.replaceAll("_", " ")}{row.pickup?.partnerId?.name && ` · ${row.pickup.partnerId.name}`}</p>
      {!readOnly && row.status === "INITIATED" && <button className={button} onClick={() => setSelected(selected === row.returnId ? "" : row.returnId)}>Review pickup assignment</button>}
      {selected === row.returnId && (partners.data ? <SaveForm label="Assign pickup" saved={() => { setSelected(""); request.refresh(); }}
        save={(_, form) => axios.put(`${path(id)}/returns/${encodeURIComponent(row.returnId)}/assign-pickup`, { partnerId: form.get("partnerId") })}>
        <label>Delivery partner<select required name="partnerId" className={field}><option value="">Choose a team delivery partner</option>
          {partners.data.partners.map(partner => <option key={partner._id} value={partner._id}>{partner.name}</option>)}
        </select></label>
      </SaveForm> : <WarehouseReadState request={partners} />)}
    </article>)}
  </section>;
}

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

function TeamLeaderboard({ id, filters }) {
  const request = useWarehouseData(id, "leaderboard", filters);
  if (!request.data) return <WarehouseReadState request={request} />;
  const groups = [
    { title: "Agents by sales", rows: request.data.agents, keyOf: row => row.agentId, metric: "Order value", valueOf: row => rupees.format(row.sales) },
    { title: "Delivery partners by completed deliveries", rows: request.data.partners, keyOf: row => row.id, metric: "Delivered", valueOf: row => row.delivered },
  ];
  return <section className="space-y-4">
    <p className="text-sm text-slate-600">{filters?.from && filters?.to ? `${filters.from} to ${filters.to}` : "Last 30 days"} for current members. Rankings use orders placed under this team.</p>
    <div className="grid gap-4 lg:grid-cols-2">{groups.map(({ title, rows, keyOf, metric, valueOf }) => <section className={card} key={title}>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {rows.length ? <table className="w-full text-left text-sm">
        <thead><tr className="text-slate-600"><th scope="col" className="p-2">Rank</th><th scope="col" className="p-2">Member</th><th scope="col" className="p-2 text-right">{metric}</th></tr></thead>
        <tbody>{rows.map(row => <tr className="border-t border-slate-200" key={keyOf(row)}>
          <td className="p-2">{row.rank}</td><td className="p-2">{row.name}</td><td className="p-2 text-right tabular-nums">{valueOf(row)}</td>
        </tr>)}</tbody>
      </table> : <p className="text-sm text-slate-600">No active members in this group.</p>}
    </section>)}</div>
  </section>;
}

function TeamWorkspace() {
  const { id, section = "dashboard" } = useParams();
  const [params, setParams] = useSearchParams();
  const leaderRequest = useOutletContext()?.teamRequest;
  const adminRequest = useWarehouseData(id, undefined, null, !leaderRequest);
  const request = leaderRequest || adminRequest;
  const roster = useWarehouseData(null, "teams", null, !leaderRequest && section === "settings");
  const sections = request.data ? teamSections(request.data) : [];
  const current = sections.find(item => item.path === section);
  const fields = current && teamFilterFields[section];
  const options = useWarehouseData(id, "team-filter-options", null, Boolean(fields?.agent || fields?.partner));
  const filters = Object.fromEntries(Object.entries(filterKeys).filter(([key, name]) => params.get(name) &&
    (key === "agentId" ? fields?.agent : key === "partnerId" ? fields?.partner : fields)).map(([key, name]) => [key, params.get(name)]));
  const filterKey = JSON.stringify(filters);
  const pickerStatus = fields?.agentStatus ? params.get("teamAgentStatus") || "ACTIVE" : "ACTIVE";
  const applyFilters = (values, reset = false) => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, name] of Object.entries(filterKeys)) {
      if (values[key]) next.set(name, values[key]); else next.delete(name);
    }
    if (fields?.agentStatus && values.agentStatus && values.agentStatus !== "ACTIVE") next.set("teamAgentStatus", values.agentStatus);
    else next.delete("teamAgentStatus");
    next.delete("codePage");
    if (reset || values.agentId !== filters.agentId) {
      next.delete("billView"); next.delete("codeView"); next.delete("codeStore");
    }
    if (reset && section === "delivery-codes") {
      for (const key of ["codeQ", "codeStore", "codeStatus", "codeAgent"]) next.delete(key);
    }
    return next;
  }, { replace: true });
  if (!request.data) return <WarehouseReadState request={request} />;
  const { admin, warehouse, permissions, viewer } = request.data;
  const allowed = key => admin || permissions?.[key] === true;
  const viewKey = { cash: "cashView", "delivery-codes": "codeView", bills: "billView" }[section];
  const showHistorySwitch = viewKey && allowed("canViewTeamOrderHistory") && (section !== "bills" || Boolean(filters.agentId));
  const historyView = Boolean(showHistorySwitch && (params.get(viewKey) ?? (section !== "cash" && filters.agentId ? "MEMBER_HISTORY" : "WORKSPACE")) === "MEMBER_HISTORY");
  const memberLink = (destination, key) => {
    const query = new URLSearchParams({ teamAgent: filters.agentId, [key]: "MEMBER_HISTORY" });
    if (pickerStatus !== "ACTIVE") query.set("teamAgentStatus", pickerStatus);
    if (filters.from) query.set("teamFrom", filters.from);
    if (filters.to) query.set("teamTo", filters.to);
    return `../${id}/${destination}?${query}`;
  };
  if (section === "dashboard" && !current && sections.length) return <Navigate to={`../${id}/${sections[0].path}`} replace />;
  return <section className="space-y-4">
    {leaderRequest ? <header className="rounded-xl border border-slate-200 border-l-4 border-l-violet-500 bg-white px-4 py-4 sm:px-6">
      <h1 className="break-words text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{warehouse.name}</h1>
    </header> : <>
      <Link className={button} to="..">All teams</Link>
      <h1 className="text-xl font-semibold text-slate-900">{warehouse.name}</h1>
      <nav className="flex flex-wrap gap-2" aria-label="Team sections">{sections.map(item => <Link key={item.path}
        to={`../${id}/${item.path}`} aria-current={item === current ? "page" : undefined} className={item === current ? primary : button}>{item.label}</Link>)}</nav>
    </>}
    {!current ? <p>This section is unavailable for your account.</p> : <>
      {fields && <TeamFilters key={`${id}:${section}:${filterKey}:${pickerStatus}:${Boolean(options.data)}`} fields={fields} options={options}
        filters={filters} onApply={applyFilters} initialAgentStatus={pickerStatus} />}
      {showHistorySwitch && <label className="inline-flex flex-wrap items-center gap-2 text-sm text-slate-700">Data scope
        <select className={field} value={historyView ? "MEMBER_HISTORY" : "WORKSPACE"} onChange={event => {
          const next = new URLSearchParams(params);
          next.set(viewKey, event.target.value);
          if (section === "delivery-codes") { next.delete("codeStore"); next.delete("codePage"); }
          setParams(next, { replace: true });
        }}>
          <option value="WORKSPACE">Current team</option>
          <option value="MEMBER_HISTORY">Current members · including earlier records</option>
        </select>
      </label>}
      {section === "dashboard" && <>
        {(viewer || allowed("canManageTeamRates")) && <Link className={`${button} inline-block`} to={`../${id}/catalogue`}>Open team catalogue</Link>}
        <WarehouseDashboard key={id} id={id} teamLeader={Boolean(leaderRequest)} filters={filters} />
      </>}
      {section === "leaderboard" && <TeamLeaderboard key={id} id={id} filters={filters} />}
      {section === "order-history" && <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <p>Earlier orders of current members. {filters.agentId ? "The assigned partner completes delivery at the store." : "Select an agent to see available actions."}</p>
        {filters.agentId && allowed("canViewBills") && <Link className={button} to={memberLink("bills", "billView")}>Member bills</Link>}
        {filters.agentId && allowed("canGetAllOrders") && allowed("canViewDeliveryCodes") && <Link className={button} to={memberLink("delivery-codes", "codeView")}>Member delivery codes</Link>}
      </div>}
      {section === "bills" && !filters.agentId && allowed("canViewTeamOrderHistory") && <p className="text-sm text-slate-600">Select an agent to include their earlier bills.</p>}
      {section === "product-sales" && <ProductSales key={id} warehouseId={id} warehouseName={warehouse.name}
        canViewMemberHistory={allowed("canViewTeamOrderHistory")} teamFiltersOnly={!admin} />}
      {section === "cash" && <CashVerification key={`${id}:${filterKey}:${historyView}`} workspaceId={id} agentsOnly={!admin && !viewer} readOnly={viewer} teamFilters={filters} memberHistory={historyView} />}
      {section === "agent-mapping" && <DispatchMappings key={id} teamId={id} />}
      {section === "delivery-codes" && <ActiveDeliveryCodes key={id} warehouseId={id} warehousePermissions={permissions} teamFilters={filters} memberHistory={historyView} />}
      {["orders", "order-history", "stores", "bills", "deliveries"].includes(section) && <WarehouseRecords key={`${id}:${section}:${filterKey}:${historyView}`} section={section} id={id} warehouseName={warehouse.name} team filters={filters}
        memberHistory={historyView} canModifyHistory={allowed("canModifyTeamOrderHistory") && allowed("canGetAllOrders")}
        canConfirm={allowed("canConfirmOrders")} canCancel={allowed("canCancelOrders")} canAssignDelivery={allowed("canAssignDelivery")} canViewBills={allowed("canViewBills")} />}
      {section === "inventory" && <WarehouseInventory key={id} id={id} admin={admin} canManage={admin} team />}
      {section === "returns" && <TeamReturns readOnly={viewer} key={id} id={id} />}
      {section === "staff" && <WarehouseStaff key={`${id}:${admin}`} id={id} team readOnly={!admin} />}
      {section === "attendance" && <AgentDuty key={id} warehouseId={id} warehouseName={warehouse.name} permissions={admin ? undefined : permissions} />}
      {section === "locations" && <TeamLocations key={id} id={id} />}
      {section === "rates" && <TeamRates key={id} id={id} />}
      {section === "catalogue" && <TeamCatalogue readOnly={viewer} key={id} id={id} />}
      {section === "targets" && <TeamTargets readOnly={viewer} key={`${id}:${filterKey}`} id={id} filters={filters} />}
      {section === "settings" && (roster.data ? <TeamForm key={`${id}:${warehouse.revision}`} team={warehouse} employees={roster.data.employees} saved={request.refresh} />
        : <WarehouseReadState request={roster} />)}
    </>}
  </section>;
}

export default function Teams() {
  return <div className="p-4 sm:p-6"><Routes><Route index element={<TeamIndex />} /><Route path=":id/:section?" element={<TeamWorkspace />} /></Routes></div>;
}

import { useRef, useState } from "react";
import { Link, Route, Routes, useParams } from "react-router-dom";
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

const base = "/api/warehouses";
const path = id => `${base}/${encodeURIComponent(id)}`;
const card = "space-y-3 rounded-xl border border-slate-200 bg-white p-4";
const tiers = { retailerPrice: "Retailer", wholesalerPrice: "Wholesaler", distributorPrice: "Distributor", horecaPrice: "HoReCa" };
const storeTypes = { RETAILER: "retailerPrice", WHOLESALER: "wholesalerPrice", DISTRIBUTOR: "distributorPrice", HORECA: "horecaPrice" };

function TeamForm({ team, employees, saved }) {
  const [name, setName] = useState(team?.name || "");
  const [leaderId, setLeader] = useState(team?.teamLeader || "");
  const [verifyCash, setVerify] = useState(team?.teamCashVerification === true);
  return <SaveForm label={team ? "Save team settings" : "Create team"} save={requestId => {
    const payload = { name, leaderId, verifyCash, expectedRevision: team?.revision || 0, requestId };
    return team ? axios.patch(path(team.warehouseId), payload) : axios.post(`${base}/teams`, payload);
  }} saved={saved}>
    <label>Team name<input className={field} required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
    <label>Team Leader<select className={field} required value={leaderId} onChange={event => setLeader(event.target.value)}>
      <option value="">Select an active employee</option>
      {employees.map(employee => <option key={employee._id} value={employee._id}>{employee.name} · {employee.employeeId}</option>)}
    </select></label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={verifyCash} onChange={event => setVerify(event.target.checked)} />Allow this leader to verify agent cash</label>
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
  const request = useWarehouseData(null, "teams");
  if (!request.data) return <WarehouseReadState request={request} />;
  const { admin, warehouses, employees } = request.data;
  return <section className="space-y-4">
    <h1 className="text-xl font-semibold text-slate-900">Teams</h1>
    {admin && <TeamForm employees={employees} saved={request.refresh} />}
    <div className="grid gap-3 sm:grid-cols-2">{warehouses.map(team => <Link className={card} key={team.warehouseId} to={`${team.warehouseId}/dashboard`}>
      <strong>{team.name}</strong>
      {admin && <p>{employees.find(employee => employee._id === team.teamLeader)?.name || "Leader inactive"}</p>}
    </Link>)}</div>
    {!warehouses.length && <p>No teams available.</p>}
  </section>;
}

function TeamRateEditor({ id, agentId, product, rows, saved }) {
  const existing = rows.find(row => row.agentId === agentId && row.product === product._id)?.prices || {};
  const [prices, setPrices] = useState(existing);
  const blocked = new Set((product.blockedStoreTypes || []).map(type => storeTypes[type]));
  return <SaveForm label="Save rates" saved={saved} save={requestId => axios.put(`${path(id)}/rates/${product._id}`, {
    requestId, agentId, prices: Object.fromEntries(Object.entries(prices).filter(([key, value]) => value !== "" && !blocked.has(key)).map(([key, value]) => [key, Number(value)])),
  })}>
    {Object.entries(tiers).map(([key, label]) => <label key={key}>{label}{blocked.has(key) && " · Blocked by Admin"}
      <input type="number" className={field} min=".01" max="10000000" step=".01" disabled={blocked.has(key)}
        value={blocked.has(key) ? "" : prices[key] ?? ""} onChange={event => setPrices({ ...prices, [key]: event.target.value })} placeholder="Use inherited rate" />
    </label>)}
  </SaveForm>;
}

function TeamRates({ id }) {
  const [q, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [agentId, setAgent] = useState("");
  const [productId, setProduct] = useState("");
  const request = useWarehouseData(id, "rates", { q, page });
  const product = request.data?.products.find(row => row._id === productId);
  return <section className="space-y-3">
    <p>Enter the price for the product’s configured selling unit. An agent rate overrides the team rate for that channel.</p>
    <label>Search products<input className={field} type="search" value={q} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
    {!request.data ? <WarehouseReadState request={request} /> : <>
      <label>Rates for<select className={field} value={agentId} onChange={event => setAgent(event.target.value)}>
        <option value="">Whole team</option>
        {request.data.agents.map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.name} · {agent.agentId}</option>)}
      </select></label>
      <label>Product<select className={field} value={productId} onChange={event => setProduct(event.target.value)}>
        <option value="">Choose a product</option>
        {request.data.products.map(row => <option key={row._id} value={row._id}>{[row.name, row.packSize, row.sku].filter(Boolean).join(" · ")}</option>)}
      </select></label>
      {product && <p>Pricing unit {product.uom === "chain" ? product.pricingUnit || "chain" : product.uom}</p>}
      {product && <TeamRateEditor key={`${agentId}:${productId}`} id={id} agentId={agentId} product={product} rows={request.data.rates} saved={request.refresh} />}
      <div className="flex gap-2">
        <button className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <button className={button} disabled={page * 25 >= request.data.total} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>}
  </section>;
}

const targetTypes = { ORDER: "Units ordered", PAYMENT: "Verified payment count", STORE_CREATION: "Stores registered", SALES: "Sales target" };

function TeamTargetGoal({ type, value }) {
  const sales = type === "SALES";
  return <label>{sales ? "Goal (₹ per agent)" : "Goal per agent"}
    <input name="targetValue" className={field} defaultValue={value} type="number" required min={sales ? ".01" : "1"} step={sales ? ".01" : "1"} />
  </label>;
}

function TeamTargets({ id }) {
  const request = useWarehouseData(id, "targets");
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
    <SaveForm label="Create target" saved={request.refresh} save={(requestId, form) =>
      axios.post(targetsPath, { ...Object.fromEntries(form), targetValue: Number(form.get("targetValue")), requestId })}>
      <label>Target name<input name="name" className={field} required maxLength={120} /></label>
      <label>Metric<select name="type" className={field} value={type} onChange={event => setType(event.target.value)}>{Object.entries(targetTypes).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
      <TeamTargetGoal type={type} />
      <label>Period<select name="period" className={field}><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option></select></label>
      <label>Assigned to<select name="agentId" className={field}><option value="">Current team agents</option>
        {request.data.agents.map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.name}</option>)}
      </select></label>
      {type === "SALES" && <p className="sm:col-span-2 text-sm text-slate-600">Counts verified sales from team orders placed in the target period. Each assigned agent has their own goal.</p>}
    </SaveForm>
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
          <p className="text-sm text-slate-600">{target.assignedAgentIds.length} assigned · {target.editable ? "Active" : "Ended"}{target.editable && target.type === "SALES" && ` · ${target.completedAgents} reached their goal`}</p>
        </div>
        <div className="flex gap-2">
          {target.editable && editing !== target._id && <button type="button" className={button} onClick={() => setEditing(target._id)}>Edit target</button>}
          <button type="button" className={`${button} text-rose-700`} disabled={editing === target._id} onClick={() => { setError(""); setRemoval({ target, requestId: crypto.randomUUID() }); }}>Delete target</button>
        </div>
      </div>
      {editing === target._id && target.editable && <SaveForm label="Save changes" onCancel={() => setEditing(null)} saved={() => { setEditing(null); request.refresh(); }}
        save={(requestId, form) => axios.patch(`${targetsPath}/${target._id}`, { name: form.get("name"), targetValue: Number(form.get("targetValue")), expectedRevision: target.teamRevision || 0, requestId })}>
        <label>Target name<input name="name" className={field} defaultValue={target.name} required maxLength={120} /></label>
        <TeamTargetGoal type={target.type} value={target.targetValue} />
      </SaveForm>}
    </article>)}
    <ConfirmDialog open={Boolean(removal)} title="Delete team target?" tone="danger" confirmLabel="Delete target" busy={busy}
      description={removal && `“${removal.target.name}” will be removed from the active list. Its audit history and recorded progress will be kept.`}
      detail={error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      onConfirm={remove} onClose={() => setRemoval(null)} />
  </section>;
}

function TeamReturns({ id }) {
  const request = useWarehouseData(id, "returns");
  const partners = useWarehouseData(id, "delivery-partners");
  const [selected, setSelected] = useState("");
  if (!request.data) return <WarehouseReadState request={request} />;
  return <section className="space-y-3">
    {!request.data.data.length && <p>No return requests for this team.</p>}
    {request.data.data.map(row => <article className={card} key={row.returnId}>
      <h2 className="font-semibold">{row.returnId} · {row.orderId}</h2>
      <p>{row.status.replaceAll("_", " ")}{row.pickup?.partnerId?.name && ` · ${row.pickup.partnerId.name}`}</p>
      {row.status === "INITIATED" && <button className={button} onClick={() => setSelected(selected === row.returnId ? "" : row.returnId)}>Review pickup assignment</button>}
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

function TeamLeaderboard({ id }) {
  const request = useWarehouseData(id, "leaderboard");
  if (!request.data) return <WarehouseReadState request={request} />;
  const groups = [
    { title: "Agents by sales", rows: request.data.agents, keyOf: row => row.agentId, metric: "Order value", valueOf: row => rupees.format(row.sales) },
    { title: "Delivery partners by completed deliveries", rows: request.data.partners, keyOf: row => row.id, metric: "Delivered", valueOf: row => row.delivered },
  ];
  return <section className="space-y-4">
    <p className="text-sm text-slate-600">Last 30 days for current members. Rankings use orders placed under this team.</p>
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
  const request = useWarehouseData(id);
  const roster = useWarehouseData(null, "teams", null, section === "settings");
  if (!request.data) return <WarehouseReadState request={request} />;
  const { admin, warehouse, permissions } = request.data;
  const sections = { dashboard: "Dashboard", leaderboard: "Leaderboard", orders: "Orders", "order-history": "Earlier orders", stores: "Stores", bills: "Bills", "product-sales": "Product Sales",
    rates: "Rates", targets: "Targets", inventory: "Stock",
    ...((admin || permissions.canVerifyPayments) && { cash: "Cash Verification" }),
    ...(admin && { returns: "Returns", staff: "Members", settings: "Team settings" }) };
  return <section className="space-y-4">
    <Link className={button} to="..">All teams</Link>
    <h1 className="text-xl font-semibold text-slate-900">{warehouse.name}</h1>
    <nav className="flex flex-wrap gap-2" aria-label="Team sections">{Object.entries(sections).map(([key, label]) => <Link key={key}
      to={`../${id}/${key}`} aria-current={key === section ? "page" : undefined} className={key === section ? primary : button}>{label}</Link>)}</nav>
    {!sections[section] ? <p>This section is unavailable for your account.</p> : <>
      {section === "dashboard" && <WarehouseDashboard key={id} id={id} />}
      {section === "leaderboard" && <TeamLeaderboard key={id} id={id} />}
      {section === "order-history" && <p className="text-sm text-slate-600">Earlier orders from current members. Manage them in their original workspace.</p>}
      {section === "product-sales" && <ProductSales key={id} warehouseId={id} warehouseName={warehouse.name} />}
      {section === "cash" && <CashVerification key={id} workspaceId={id} agentsOnly={!admin} />}
      {["orders", "order-history", "stores", "bills"].includes(section) && <WarehouseRecords key={`${id}:${section}`} section={section} id={id} warehouseName={warehouse.name} canConfirm team canAssignDelivery={admin || permissions.canAssignDelivery === true} />}
      {section === "inventory" && <WarehouseInventory key={id} id={id} admin={admin} canManage={admin} team />}
      {section === "returns" && <TeamReturns key={id} id={id} />}
      {section === "staff" && <WarehouseStaff key={id} id={id} team />}
      {section === "rates" && <TeamRates key={id} id={id} />}
      {section === "targets" && <TeamTargets key={id} id={id} />}
      {section === "settings" && (roster.data ? <TeamForm key={`${id}:${warehouse.revision}`} team={warehouse} employees={roster.data.employees} saved={request.refresh} />
        : <WarehouseReadState request={roster} />)}
    </>}
  </section>;
}

export default function Teams() {
  return <div className="p-4 sm:p-6"><Routes><Route index element={<TeamIndex />} /><Route path=":id/:section?" element={<TeamWorkspace />} /></Routes></div>;
}

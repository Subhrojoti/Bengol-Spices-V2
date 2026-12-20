import { lazy, Suspense, useRef, useState } from "react";
import { Link, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { saveWarehouse } from "../../../../api/warehouses";
import { button, primary, field } from "../Stores/storeFields";
import WarehouseStaff from "./WarehouseStaff";
import WarehouseInventory from "./WarehouseInventory";
import WarehouseRecords from "./WarehouseRecords";
import ActiveDeliveryCodes from "../Orders/ActiveDeliveryCodes";
import WarehouseReadState from "./WarehouseReadState";
import useWarehouseData, { warehouseMessage } from "./useWarehouseData";
import OrderActivityPanel from "../AdminDashboard/OrderActivityPanel";

const card = "rounded-xl border border-slate-200 bg-white p-4";
const ProductSales = lazy(() => import("../ProductSales/ProductSales"));
const AgentDuty = lazy(() => import("../Agent/AgentDuty"));
const attributes = { name: "Warehouse name", street: "Street address", state: "State", city: "City", pincode: "Pincode",
  latitude: "Latitude", longitude: "Longitude", contactName: "Contact name", phone: "Contact phone", email: "Contact email" };

function WarehouseEdit({ warehouse, onSaved, onClose }) {
  const [form, setForm] = useState(() => ({ ...warehouse, ...warehouse?.address, ...warehouse?.location, ...warehouse?.contact,
    name: warehouse?.name || "", contactName: warehouse?.contact?.name || "", status: warehouse?.status || "ACTIVE" }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef(null);
  const save = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      const details = { name: form.name, status: form.status, address: { street: form.street, state: form.state, city: form.city, pincode: form.pincode },
        location: { latitude: Number(form.latitude), longitude: Number(form.longitude) }, contact: { name: form.contactName, phone: form.phone, email: form.email || "" } };
      const key = JSON.stringify(details);
      if (attempt.current?.key !== key) attempt.current = { key, requestId: crypto.randomUUID() };
      await saveWarehouse(warehouse?.warehouseId, { requestId: attempt.current.requestId, expectedRevision: warehouse?.revision, warehouse: details });
      onSaved();
    } catch (failure) { setError(warehouseMessage(failure)); }
    finally { setBusy(false); }
  };
  return <form onSubmit={save} className={`${card} space-y-3`}>
    <h2 className="font-semibold text-slate-900">{warehouse ? "Edit warehouse" : "Create warehouse"}</h2>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(attributes).map(([key, label]) => <label key={key} className="text-sm text-slate-700">{label}
      <input className={field} required={key !== "email"} aria-label={label} type={key === "email" ? "email" : ["latitude", "longitude"].includes(key) ? "number" : "text"}
        step="any" value={form[key] ?? ""} disabled={busy} onChange={event => setForm({ ...form, [key]: event.target.value })} />
    </label>)}<label className="text-sm text-slate-700">Status<select className={field} value={form.status} disabled={busy}
      onChange={event => setForm({ ...form, status: event.target.value })}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label></div>
    {form.status === "INACTIVE" && <p className="text-sm text-slate-600">Inactive warehouses stay in history and cannot receive new stock.</p>}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy}>{busy ? "Saving…" : "Save warehouse"}</button>
      <button type="button" className={button} disabled={busy} onClick={onClose}>Cancel</button></div>
  </form>;
}

function WarehouseList() {
  const request = useWarehouseData();
  const [editing, setEditing] = useState(false);
  return <section className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-semibold text-slate-900">Warehouses</h1>
      {request.data?.admin && !editing && <button className={primary} onClick={() => setEditing(true)}>Create warehouse</button>}</header>
    {editing && <WarehouseEdit onSaved={() => { setEditing(false); request.refresh(); }} onClose={() => setEditing(false)} />}
    {!request.data ? <WarehouseReadState request={request} /> : request.data.warehouses.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {request.data.warehouses.map(item => <Link key={item.warehouseId} to={item.warehouseId} className={`${card} block hover:border-blue-400`}>
        <h2 className="font-semibold text-slate-900">{item.name}</h2><p className="mt-1 text-sm text-slate-600">{item.warehouseId} · {item.status === "ACTIVE" ? "Active" : "Inactive"}</p>
        <p className="mt-1 text-sm text-slate-600">{item.address.city}, {item.address.state}</p>
      </Link>)}</div> : <p className={card}>No warehouses {request.data.admin ? "have been created." : "are assigned to your account."}</p>}
  </section>;
}

const teamDashboardGroups = [
  ["Sales and collections", ["Sales value", "Verified collections", "Outstanding dues", "Pending verification"]],
  ["Orders and deliveries", ["Total orders", "Pending deliveries", "Placed", "Confirmed", "Assigned", "Shipped", "Out for delivery", "Delivered", "Cancelled", "Returns"]],
  ["Team and stock", ["Agents", "Delivery partners", "Stores", "Low-stock products"]],
];

export function WarehouseDashboard({ id, teamLeader = false, filters }) {
  const request = useWarehouseData(id, "dashboard", filters);
  if (!request.data) return <WarehouseReadState request={request} />;
  const { staff, stores, orders, sales, returns, lowStock } = request.data;
  const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
  const totals = Object.fromEntries(orders.map(row => [row._id, row.count]));
  const metrics = { Agents: staff.agents, "Delivery partners": staff.deliveryPartners, Employees: staff.employees, Stores: stores,
    "Total orders": orders.reduce((sum, row) => sum + row.count, 0), Placed: totals.PLACED || 0, Confirmed: totals.CONFIRMED || 0,
    Assigned: totals.ASSIGNED || 0, Shipped: totals.SHIPPED || 0, "Out for delivery": totals.OUT_FOR_DELIVERY || 0,
    Delivered: totals.DELIVERED || 0, Cancelled: totals.CANCELLED || 0,
    "Pending deliveries": orders.filter(row => !["DELIVERED", "CANCELLED"].includes(row._id)).reduce((sum, row) => sum + row.count, 0),
    "Sales value": money.format(sales.orderValue), "Verified collections": money.format(sales.collected),
    "Outstanding dues": money.format(sales.outstanding), "Pending verification": money.format(sales.awaitingVerification), Returns: returns, "Low-stock products": lowStock };
  const activity = <OrderActivityPanel key={id} warehouseId={id} initial={request.data.activity}
    agentId={filters?.agentId} lockedRange={Boolean(filters?.from || filters?.to)} />;
  const renderTeamGroup = ([title, labels]) => <section key={title} className="space-y-2">
    <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
    <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">{labels.map(label => <div key={label} className={`${card} min-w-0`}>
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="mt-1 break-words text-lg font-semibold tabular-nums text-slate-900 sm:text-xl">{metrics[label]}</dd>
    </div>)}</dl>
  </section>;
  if (teamLeader) {
    const [salesGroup, ...operations] = teamDashboardGroups;
    return <div className="space-y-6">{renderTeamGroup(salesGroup)}{activity}{operations.map(renderTeamGroup)}</div>;
  }
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Object.entries(metrics).map(([label, value]) => <div key={label} className={card}>
    <p className="text-sm text-slate-600">{label}</p><p className="text-xl font-semibold text-slate-900">{value}</p>
    </div>)}</div>
    {activity}
  </div>;
}

function WarehouseWorkspace({ id, section }) {
  const request = useWarehouseData(id);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const { pathname } = useLocation();
  const base = pathname.startsWith("/employee") ? "/employee/warehouses" : "/admin/warehouses";
  if (!request.data) return <><Link className={button} to={base}>Back to warehouses</Link><div className="mt-4"><WarehouseReadState request={request} /></div></>;
  const { admin, warehouse, permissions, permissionKeys } = request.data;
  const tabs = { overview: "Overview", ...((admin || permissions.canViewDashboardSummary) && { dashboard: "Dashboard" }),
    ...((admin || permissions.canViewStores) && { stores: "Stores" }), ...((admin || permissions.canGetAllOrders) && { orders: "Orders" }),
    ...((admin || permissions.canViewBills) && { bills: "Bills" }),
    ...((admin || permissions.canViewWarehouseReports) && { "product-sales": "Product Sales" }),
    ...((admin || permissions.canViewAgentAttendance || permissions.canViewDeliveryAttendance) && { "agent-duty": "Attendance & Live Tracking" }),
    ...((admin || permissions.canViewWarehouseInventory || permissions.canManageWarehouseInventory) && { inventory: "Inventory" }), ...(admin && { staff: "Staff" }) };
  const href = `${base}/${id}`;
  const canViewCodes = tabs.orders && (admin || permissions.canViewDeliveryCodes);
  const showCodes = section === "orders" && canViewCodes && params.get("view") === "codes";
  const orderViews = canViewCodes && <div role="group" aria-label="Warehouse order view" className="flex flex-wrap gap-2">
    {[["orders", "Orders list"], ["codes", "Delivery codes"]].map(([value, label]) => <button key={value} type="button"
      className={(showCodes ? "codes" : "orders") === value ? primary : button} aria-pressed={(showCodes ? "codes" : "orders") === value}
      onClick={() => setParams(current => { const next = new URLSearchParams(current); if (value === "codes") next.set("view", "codes"); else next.delete("view"); return next; })}>{label}</button>)}
  </div>;
  return <section className="space-y-4">
    <Link className={button} to={base}>Back to warehouses</Link>
    <header className="mt-3 flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-xl font-semibold text-slate-900">{warehouse.name}</h1>
      <p className="text-sm text-slate-600">{warehouse.warehouseId} · {warehouse.status === "ACTIVE" ? "Active" : "Inactive"}</p></div>
      {admin && <button className={button} onClick={() => { navigate(href); setEditing(true); }}>Edit warehouse</button>}</header>
    <nav className="flex flex-wrap gap-2" aria-label="Warehouse sections">{Object.entries(tabs).map(([key, label]) => <Link key={key}
      to={key === "overview" ? href : `${href}/${key}`} className={key === section ? primary : button} aria-current={key === section ? "page" : undefined}>{label}</Link>)}</nav>
    {section === "overview" && (editing ? <WarehouseEdit warehouse={warehouse} onSaved={() => { setEditing(false); request.refresh(); }} onClose={() => setEditing(false)} />
      : <div className={`${card} space-y-1 text-sm text-slate-700`}><p>{[warehouse.address.street, warehouse.address.city, warehouse.address.state, warehouse.address.pincode].join(", ")}</p>
        <p>{warehouse.contact.name} · {warehouse.contact.phone}{warehouse.contact.email && ` · ${warehouse.contact.email}`}</p>
        <p>GPS {warehouse.location.latitude}, {warehouse.location.longitude}</p></div>)}
    {section === "dashboard" && tabs.dashboard && <WarehouseDashboard id={id} />}
    {section === "product-sales" && tabs["product-sales"] && <Suspense fallback={<p role="status" className="text-sm text-slate-600">Loading product sales…</p>}>
      <ProductSales warehouseId={id} warehouseName={warehouse.name} />
    </Suspense>}
    {section === "agent-duty" && tabs["agent-duty"] && <Suspense fallback={<p role="status" className="text-sm text-slate-600">Loading attendance…</p>}>
      <AgentDuty permissions={admin ? null : permissions} warehouseId={id} warehouseName={warehouse.name} />
    </Suspense>}
    {section === "staff" && admin && <WarehouseStaff id={id} permissionKeys={permissionKeys} />}
    {showCodes && <ActiveDeliveryCodes views={orderViews} warehouseId={id} warehousePermissions={permissions} />}
    {!showCodes && ["orders", "stores", "bills"].includes(section) && tabs[section] && <>
      {section === "orders" && orderViews}
      <WarehouseRecords key={section} section={section} id={id} warehouseName={warehouse.name} canConfirm={admin || permissions.canConfirmOrders === true} />
    </>}
    {section === "inventory" && tabs.inventory && <WarehouseInventory id={id} admin={admin} canManage={admin || permissions.canManageWarehouseInventory} />}
    {!tabs[section] && <p role="alert" className={card}>This section is unavailable in this warehouse.</p>}
  </section>;
}

function WarehouseRoute() {
  const { warehouseId, section } = useParams();
  return <WarehouseWorkspace key={warehouseId} id={warehouseId} section={section ?? "overview"} />;
}

export default function Warehouses() {
  return <div className="p-4 sm:p-6"><Routes><Route index element={<WarehouseList />} />
    <Route path=":warehouseId/:section?" element={<WarehouseRoute />} /></Routes></div>;
}

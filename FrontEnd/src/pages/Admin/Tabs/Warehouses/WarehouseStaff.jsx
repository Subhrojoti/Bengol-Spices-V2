import { useState } from "react";
import { saveWarehouseStaff } from "../../../../api/warehouses";
import { PERMISSION_GROUPS } from "../../../../config/permissions";
import { button, field, primary } from "../Stores/storeFields";
import WarehouseReadState from "./WarehouseReadState";
import useWarehouseData, { warehouseMessage } from "./useWarehouseData";

const roles = { AGENT: "Agents", DELIVERY_PARTNER: "Delivery partners", EMPLOYEE: "Employees" };
const labels = Object.fromEntries(PERMISSION_GROUPS.flatMap(group => group.items.map(item => [item.key, item.label])));
Object.assign(labels, { canViewWarehouseInventory: "View warehouse inventory", canManageWarehouseInventory: "Manage warehouse inventory", canViewWarehouseReports: "View warehouse reports" });

export default function WarehouseStaff({ id, permissionKeys, team = false, readOnly = false }) {
  const [role, setRole] = useState("AGENT");
  const [view, setView] = useState(team && !readOnly ? "eligible" : "assigned");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useWarehouseData(id, "staff", { role, view, page, search });
  const open = (member, assigned) => { setError(""); setSelected({ member, assigned, permissions: assigned ? member.permissions || {} : {}, requestId: crypto.randomUUID() }); };
  const save = async () => {
    setBusy(true); setError("");
    try {
      await saveWarehouseStaff(id, role, selected.member.id, { assigned: selected.assigned, permissions: selected.permissions,
        requestId: selected.requestId, expectedRevision: selected.member.revision });
      setSelected(null); request.refresh();
    } catch (failure) { setError(warehouseMessage(failure)); }
    finally { setBusy(false); }
  };
  return <section className="space-y-3">
    <h2 className="font-semibold text-slate-900">{team ? "Team members" : "Warehouse staff"}</h2>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm text-slate-700">Staff type<select className={field} disabled={Boolean(selected)} value={role} onChange={event => { setRole(event.target.value); setPage(1); }}>
        {Object.entries(roles).filter(([key]) => !team || key !== "EMPLOYEE").map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      {!readOnly && <label className="text-sm text-slate-700">Staff list<select className={field} disabled={Boolean(selected)} value={view} onChange={event => { setView(event.target.value); setPage(1); }}>
        <option value="assigned">Assigned</option><option value="eligible">Eligible to assign</option>
      </select></label>}
      <label className="text-sm text-slate-700">Search staff<input className={field} type="search" disabled={Boolean(selected)} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
    </div>
    {selected && <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">{selected.assigned ? (role === "EMPLOYEE" && selected.member.assigned ? "Update access for" : "Assign") : "Remove warehouse assignment for"} {selected.member.name}</h3>
      {role !== "EMPLOYEE" && <p className="text-sm text-slate-600">Current assignment {selected.member.warehouseId || "Main Operations"}. Existing orders keep their original ownership.</p>}
      {team && <p className="text-sm text-slate-600">The change applies immediately. New orders use the new assignment. Existing deliveries stay with their assigned partner.</p>}
      {role === "EMPLOYEE" && selected.assigned && <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}><legend className="mb-2 text-sm">Warehouse permissions</legend>
        {permissionKeys.map(key => <label className="flex items-center gap-2 text-sm text-slate-700" key={key}>
          <input type="checkbox" checked={selected.permissions[key] === true} onChange={event => setSelected({ ...selected,
            requestId: crypto.randomUUID(), permissions: { ...selected.permissions, [key]: event.target.checked } })} />{labels[key] || key}</label>)}
      </fieldset>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex gap-2"><button className={primary} disabled={busy} onClick={save}>Confirm staff change</button>
        <button className={button} disabled={busy} onClick={() => setSelected(null)}>Cancel</button></div>
    </div>}
    {!request.data ? <WarehouseReadState request={request} /> : <>
      {request.data.staff.length === 0 && <p className="text-sm text-slate-600">No staff match this list.</p>}
      {request.data.staff.map(member => {
        const assigned = role === "EMPLOYEE" ? member.assigned : member.warehouseId === id;
        return <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3" key={member.id}>
          <div><p className="font-medium text-slate-900">{member.name}{member.code && ` · ${member.code}`}</p>
            <p className="text-sm text-slate-600">{role === "EMPLOYEE" ? (assigned ? "Assigned" : "Unassigned here") : member.warehouseId || "Main Operations"}</p></div>
          {!readOnly && <div className="flex flex-wrap gap-2">
            {(!assigned || role === "EMPLOYEE") && <button className={button} disabled={Boolean(selected)} onClick={() => open(member, true)}>{assigned ? "Edit permissions" : "Review assignment"}</button>}
            {assigned && <button className={button} disabled={Boolean(selected)} onClick={() => open(member, false)}>Review removal</button>}
          </div>}
        </div>;
      })}
      {request.data.total > 25 && <div className="flex gap-2"><button className={button} onClick={() => setPage(page - 1)} disabled={page <= 1 || Boolean(selected)}>Previous</button>
        <button className={button} onClick={() => setPage(page + 1)} disabled={request.data.total <= page * 25 || Boolean(selected)}>Next</button></div>}
    </>}
  </section>;
}

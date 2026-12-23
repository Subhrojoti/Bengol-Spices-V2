import { useSearchParams } from "react-router-dom";
import CashVerification from "../CashVerification/CashVerification";
import ProductSales from "../ProductSales/ProductSales";
import { field } from "../Stores/storeFields";
import useWarehouseData from "./useWarehouseData";

export function TeamCashReport() { return <TeamReports cash />; }

export default function TeamReports({ cash = false }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const id = searchParams.get("team") || "";
  const request = useWarehouseData(null, "teams");
  const teams = request.data?.warehouses || [];
  const team = teams.find(row => row.warehouseId === id);
  const selectTeam = nextId => {
    const params = new URLSearchParams(searchParams);
    if (nextId) params.set("team", nextId);
    else params.delete("team");
    params.delete("agent");
    setSearchParams(params, { replace: true });
  };
  // Never fetch Main data while resolving a saved team link.
  if (id && !team) {
    if (!request.data && !request.error) return <p role="status" className="p-6 text-slate-500">Loading team…</p>;
    return <div className="space-y-3 p-6 text-sm text-slate-700">
      <p role="alert">{request.error || "Selected team is unavailable."}</p>
      <button className="mr-4 text-blue-600" onClick={request.refresh}>Retry</button>
      <button className="text-blue-600" onClick={() => selectTeam("")}>Return to Main Operations</button>
    </div>;
  }
  return <>
    {teams.length > 0 && <label className="mx-4 mt-4 block max-w-xs text-sm text-slate-700 sm:mx-6">Sales workspace
      <select className={field} value={id} onChange={event => selectTeam(event.target.value)}>
        <option value="">Direct agents · Main Operations</option>
        {teams.map(row => <option key={row.warehouseId} value={row.warehouseId}>{row.name}</option>)}
      </select>
    </label>}
    {cash ? <CashVerification key={id} workspaceId={team?.warehouseId} />
      : <ProductSales key={id} warehouseId={team?.warehouseId} warehouseName={team?.name} />}
  </>;
}

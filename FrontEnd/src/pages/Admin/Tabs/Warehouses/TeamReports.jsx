import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import CashVerification from "../CashVerification/CashVerification";
import ProductSales from "../ProductSales/ProductSales";
import { field } from "../Stores/storeFields";
import useWarehouseData from "./useWarehouseData";

export function TeamCashReport() { return <TeamReports cash />; }

export default function TeamReports({ cash = false }) {
  const [id, setId] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const request = useWarehouseData(null, "teams");
  const teams = request.data?.warehouses || [];
  const team = teams.find(row => row.warehouseId === id);
  return <>
    {teams.length > 0 && <label className="mx-4 mt-4 block max-w-xs text-sm text-slate-700 sm:mx-6">Sales workspace
      <select className={field} value={id} onChange={event => {
        if (!cash && searchParams.has("agent")) {
          const params = new URLSearchParams(searchParams);
          params.delete("agent");
          setSearchParams(params, { replace: true });
        }
        setId(event.target.value);
      }}>
        <option value="">Direct agents · Main Operations</option>
        {teams.map(row => <option key={row.warehouseId} value={row.warehouseId}>{row.name}</option>)}
      </select>
    </label>}
    {cash ? <CashVerification key={id} workspaceId={team?.warehouseId} />
      : <ProductSales key={id} warehouseId={team?.warehouseId} warehouseName={team?.name} />}
  </>;
}

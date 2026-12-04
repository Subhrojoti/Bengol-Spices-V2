import { button } from "../Stores/storeFields";

export default function WarehouseReadState({ request }) {
  if (request.error) return <div role="alert" className="rounded-xl border border-slate-200 bg-white p-4">{request.error} <button className={button} onClick={request.refresh}>Retry</button></div>;
  return <p role="status" className="text-sm text-slate-600">Loading…</p>;
}

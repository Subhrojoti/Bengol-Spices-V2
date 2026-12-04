import { useRef, useState } from "react";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "@mui/material";
import { toast } from "sonner";
import { previewStoreTransfer, transferStores } from "../../../../api/services";
import { button, field, primary } from "./storeFields";

export default function StoreTransferDialog({ selection, agents, onClose, onSaved }) {
  const [destination, setDestination] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(null);
  const running = useRef(false);
  const run = async () => {
    if (!destination || running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      if (!preview) {
        setPreview(await previewStoreTransfer({ ...selection, destinationAgentId: destination }));
        requestId.current = crypto.randomUUID();
      } else {
        const response = await transferStores({ confirmationToken: preview.confirmationToken, requestId: requestId.current });
        toast.success(`${response.count} ${response.count === 1 ? "store" : "stores"} transferred`);
        onSaved();
      }
    } catch (failure) {
      if (failure.response?.status === 409) setPreview(null);
      setError(failure.response?.data?.message || "Could not complete the transfer. Please retry.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="transfer-stores-title">
    <DialogTitle id="transfer-stores-title">Transfer stores</DialogTitle>
    <DialogContent dividers className="space-y-4">
      <label className="block space-y-1 text-sm font-medium text-slate-700">Destination Agent
        <select className={field} value={destination} disabled={busy} onChange={event => { setDestination(event.target.value); setPreview(null); setError(""); }}>
          <option value="">Choose an eligible agent</option>
          {agents.filter(agent => agent.eligible).map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.name} · {agent.agentId}</option>)}
        </select>
      </label>
      {preview ? <section className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
        <p className="font-semibold text-slate-900">Transfer {preview.count} {preview.count === 1 ? "store" : "stores"} to {preview.destination.name}</p>
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto">
          {preview.stores.map(store => <li key={store.consumerId}>{store.storeName} · {store.consumerId} · {store.currentAgentId}</li>)}
        </ul>
        <p className="mt-2 text-slate-500">Original registration and historical transactions stay with their original Agents.</p>
      </section> : <p className="text-sm text-slate-500">{selection.all ? "Review all stores matching the applied filters before confirming." : `Review ${selection.consumerIds.length} selected store(s) before confirming.`}</p>}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    </DialogContent>
    <DialogActions>
      <button type="button" className={button} onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className={primary} onClick={run} disabled={busy || !destination}>
        {busy ? "Working…" : preview ? "Confirm transfer" : "Review transfer"}
      </button>
    </DialogActions>
  </Dialog>;
}

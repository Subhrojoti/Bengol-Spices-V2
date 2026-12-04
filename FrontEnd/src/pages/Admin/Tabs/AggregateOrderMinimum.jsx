import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { getAggregateOrderMinimum, saveAggregateOrderMinimum } from "../../../api/services";
import useLatestRequest from "../../../hooks/useLatestRequest";

const types = { RETAILER: "Retailer", WHOLESALER: "Wholesaler", DISTRIBUTOR: "Distributor", HORECA: "HoReCa" };
const field = "mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900";
const whole = value => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value));

function PacketField({ label, value, onChange }) {
  return <label className="text-sm font-medium text-slate-700">{label}
    <input type="number" min="0" step="1" inputMode="numeric" required value={value}
      onChange={event => onChange(event.target.value)} className={field} />
  </label>;
}

export default function AggregateOrderMinimum() {
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const beginRequest = useLatestRequest();
  const load = useCallback(async () => {
    const request = beginRequest();
    setForm(null);
    setError("");
    try {
      const settings = await getAggregateOrderMinimum({ signal: request.signal });
      if (request.current()) setForm(settings);
    } catch {
      if (request.current()) setError("Could not load the order minimum settings.");
    }
  }, [beginRequest]);
  useEffect(() => { load(); }, [load]);

  const save = async event => {
    event.preventDefault();
    if (busy) return;
    if (!whole(form.common) || !Object.values(form.byStoreType).every(whole)) {
      setError("Enter a non-negative whole number for each minimum.");
      return;
    }
    const { revision, enabled, mode, common, byStoreType } = form;
    setBusy(true);
    setError("");
    try {
      const updated = await saveAggregateOrderMinimum({ expectedRevision: revision, enabled, mode, common: Number(common),
        byStoreType: Object.fromEntries(Object.entries(byStoreType).map(([type, value]) => [type, Number(value)])) });
      setForm(updated);
      toast.success("Order minimum saved");
    } catch (failure) {
      setError(failure.response?.data?.message || "Could not save the order minimum settings.");
    } finally { setBusy(false); }
  };

  return <section className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
    <header>
      <h1 className="text-xl font-semibold text-slate-900">Aggregate Minimum Order Quantity</h1>
      <p className="mt-1 text-sm text-slate-500">Set how many physical packets an entire order must contain. Each product’s own minimum still applies.</p>
    </header>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-white p-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    {!form ? error ? <button type="button" onClick={load} className="text-sm font-medium text-blue-600">Try again</button>
      : <p role="status" className="text-sm text-slate-600">Loading order minimum…</p>
      : <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <fieldset disabled={busy} className="space-y-5">
          <label className="flex items-center gap-2 font-medium text-slate-900">
            <input type="checkbox" checked={form.enabled} onChange={event => setForm({ ...form, enabled: event.target.checked })} />
            Enable the aggregate minimum
          </label>
          <label className="block text-sm font-medium text-slate-700">Configuration mode
            <select value={form.mode} onChange={event => setForm({ ...form, mode: event.target.value })} className={field}>
              <option value="COMMON">Same minimum for all store types</option>
              <option value="STORE_TYPE">Different minimum by store type</option>
            </select>
          </label>
          {form.mode === "COMMON"
            ? <PacketField label="Minimum packets per order" value={form.common} onChange={common => setForm({ ...form, common })} />
            : <div className="grid gap-3 sm:grid-cols-2">
              {Object.entries(types).map(([key, label]) => <PacketField key={key} label={`${label} minimum packets`} value={form.byStoreType[key]}
                onChange={value => setForm({ ...form, byStoreType: { ...form.byStoreType, [key]: value } })} />)}
            </div>}
          <p className="text-sm text-slate-500">Use 0 for no aggregate minimum. Chains count by the packets they contain. Products sold by weight or volume contribute 0 packets.</p>
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" onClick={load} className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-700">Reload settings</button>
            <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save settings"}</button>
          </div>
        </fieldset>
      </form>}
  </section>;
}

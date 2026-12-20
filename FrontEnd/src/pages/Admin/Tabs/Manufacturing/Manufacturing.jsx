import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Boxes, Factory } from "lucide-react";
import api from "../../../../api/axiosInstance";

const endpoint = "/products/manufacturing";
const panel = "rounded-xl border border-slate-200 bg-white p-4 sm:p-5";
const input = "mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900";
const button = "rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const fields = "grid gap-3 sm:grid-cols-2 xl:grid-cols-4";
const quantity = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const date = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const amount = (value, unit) => `${quantity.format(value)} ${unit}`;
const price = value => rupees.format(value / 100);
const skuLabel = product => [product.name, product.packSize, product.sku].filter(Boolean).join(" · ");

function useRead(path, revision) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.get(endpoint + path, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResult({ path, revision, retry, data }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ path, revision, retry, error: true }); });
    return () => controller.abort();
  }, [path, revision, retry]);
  return { ...(result?.path === path && result.revision === revision && result.retry === retry ? result : {}),
    reload: () => setRetry(value => value + 1) };
}

function useWrite(onSaved) {
  const request = useRef(null);
  const saving = useRef(false);
  const [state, setState] = useState({});
  const save = async (path, payload, message, onSuccess, method = "post") => {
    if (saving.current) return;
    saving.current = true;
    const signature = JSON.stringify([method, path, payload]);
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    setState({ busy: true });
    try {
      await api[method](endpoint + path, { ...payload, requestId: request.current.id }, { timeout: 30000 });
      request.current = null;
      setState({ message });
      onSuccess();
      onSaved();
    } catch (error) {
      setState({ error: error.response?.data?.message || "Could not save the entry. Try again." });
    } finally {
      saving.current = false;
    }
  };
  return { ...state, save };
}

function ReadState({ result }) {
  if (result.error) return <p role="alert" className="py-3 text-sm text-rose-700">Could not load data.{" "}
    <button className="underline" onClick={result.reload}>Retry</button>
  </p>;
  if (!result.data) return <p role="status" className="py-3 text-sm text-slate-500">Loading…</p>;
  return null;
}

function SaveState({ state }) {
  if (state.error) return <p role="alert" className="text-sm text-rose-700">{state.error}</p>;
  if (state.message) return <p role="status" className="text-sm text-emerald-700">{state.message}</p>;
  return null;
}

function Field({ label, children }) {
  return <label className="block text-sm font-medium text-slate-700">{label}{children}</label>;
}

function Table({ headers, rows, empty }) {
  if (!rows.length) return <p className="py-4 text-sm text-slate-500">{empty}</p>;
  return <div className="mt-3 overflow-x-auto">
    <table className="w-full whitespace-nowrap text-left text-sm">
      <thead className="bg-slate-50 text-xs text-slate-600">
        <tr>{headers.map(header => <th key={header} scope="col" className="px-3 py-2.5 font-semibold">{header}</th>)}</tr>
      </thead>
      <tbody>{rows.map(({ id, cells }) => <tr key={id} className="border-t border-slate-100 text-slate-800">
        {cells.map((cell, index) => <td key={headers[index]} className="px-3 py-2.5">{cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function History({ production, revision }) {
  const [period, setPeriod] = useState("this-month");
  const [page, setPage] = useState(1);
  const result = useRead(`/${production ? "production" : "materials/history"}?period=${period}&page=${page}`, revision);
  const data = result.data;
  const headers = production ? ["Recorded (IST)", "Product / SKU", "Batch", "Produced", "Batch MRP", "Stock after entry"]
    : ["Recorded (IST)", "Material", "Movement", "Quantity", "Price per unit", "Purchase total", "Balance", "Note"];
  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold text-slate-900">{production ? "Production history" : "Raw material history"}</h2>
      <label className="text-sm text-slate-700">Period
        <select className="ml-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5" value={period}
          onChange={event => { setPeriod(event.target.value); setPage(1); }}>
          <option value="today">Today</option><option value="this-month">This month</option><option value="previous-month">Previous month</option>
        </select>
      </label>
    </div>
    <ReadState result={result} />
    {data && <>
      {production && data.totals.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
        {data.totals.map(total => <span key={total._id} className="rounded-lg bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-800">
          {amount(total.quantity, total._id)} produced
        </span>)}
      </div>}
      <Table headers={headers} empty="No entries in this period." rows={data.entries.map(row => ({
        id: row._id,
        cells: production
          ? [date.format(new Date(row.createdAt)), skuLabel(row), row.batchNumber, amount(row.quantity, row.unit), price(row.mrpPaise), amount(row.balance, row.unit)]
          : [date.format(new Date(row.createdAt)), row.name, row.kind === "PURCHASE" ? "Purchase" : "Usage", amount(row.quantity, row.unit),
            row.unitCostPaise == null ? "—" : price(row.unitCostPaise), row.totalCostPaise == null ? "—" : price(row.totalCostPaise), amount(row.balance, row.unit), row.note || "—"],
      }))} />
      <div className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-600">
        <button disabled={page === 1} className="disabled:opacity-40" onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} · {data.total} entries</span>
        <button disabled={page * data.pageSize >= data.total} className="disabled:opacity-40" onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>}
  </section>;
}

function Production({ revision, refresh }) {
  const dashboard = useRead("/dashboard", revision);
  const write = useWrite(refresh);
  const [selectedId, setSelectedId] = useState("");
  const data = dashboard.data;
  const selected = data?.products.find(product => product._id === selectedId);
  const record = event => {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const { quantity, batchNumber, mrp } = Object.fromEntries(new FormData(form));
    void write.save("/production", { productId: selectedId, unit: selected.uom, packetsPerChain: selected.packetsPerChain,
      quantity, batchNumber, mrp }, "Batch recorded and stock added.", () => form.reset());
  };
  return <>
    <section className={panel}>
      <h2 className="font-semibold text-slate-900">What to produce first</h2>
      <p className="mt-1 text-sm text-slate-500">Ranks active products by lowest stock coverage, using 30 days of non-cancelled orders in the current stock unit and pack configuration.</p>
      <ReadState result={dashboard} />
      {data && <Table headers={["Rank", "Product / SKU", "Available stock", "Ordered in 30 days", "Estimated days left"]}
        empty="No recent order demand in the current stock units." rows={data.priority.map((product, index) => ({
          id: product._id,
          cells: [index + 1, skuLabel(product), amount(product.stock, product.uom), amount(product.recentDemand, product.uom),
            product.coverageDays.toLocaleString("en-IN", { maximumFractionDigits: 1 })],
        }))} />}
    </section>
    <section className={panel}>
      <h2 className="font-semibold text-slate-900">Record a finished batch</h2>
      <p className="mt-1 text-sm text-slate-500">Stock goes into the main inventory. Record ingredients used in Raw materials.</p>
      <form className="mt-3 space-y-3" onSubmit={record}>
        <fieldset className={fields} disabled={write.busy}>
          <Field label="Product / SKU">
            <select className={input} required value={selectedId} onChange={event => setSelectedId(event.target.value)}>
              <option value="">Choose product</option>{data?.products.map(product => <option key={product._id} value={product._id}>{skuLabel(product)}</option>)}
            </select>
          </Field>
          <Field label={selected ? `Quantity (${selected.uom})` : "Quantity"}>
            <input className={input} name="quantity" required type="number" min={["chain", "packet"].includes(selected?.uom) ? 1 : 0.001}
              step={["chain", "packet"].includes(selected?.uom) ? 1 : 0.001} />
          </Field>
          <Field label="Batch number"><input className={input} name="batchNumber" required maxLength={80} /></Field>
          <Field label="Batch MRP (₹)"><input className={input} name="mrp" type="number" min="0.01" step="0.01" required /></Field>
        </fieldset>
        <SaveState state={write} />
        <button className={button} disabled={write.busy || !selected}>{write.busy ? "Saving…" : "Add batch to stock"}</button>
      </form>
    </section>
    <History production revision={revision} />
  </>;
}

function RawMaterials({ revision, refresh }) {
  const result = useRead("/materials", revision);
  const definitions = useWrite(refresh);
  const movements = useWrite(refresh);
  const [materialId, setMaterialId] = useState("");
  const [kind, setKind] = useState("PURCHASE");
  const [editingId, setEditingId] = useState("");
  const materials = result.data?.materials ?? [];
  const selected = materials.find(row => row._id === materialId);
  const editing = materials.find(row => row._id === editingId);
  const low = materials.filter(row => row.balanceMilli <= row.reorderMilli);

  const saveMaterial = event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const done = () => { form.reset(); setEditingId(""); };
    if (editing) void definitions.save(`/materials/${editingId}/threshold`, data, "Threshold updated.", done, "patch");
    else void definitions.save("/materials", data, "Raw material added.", done);
  };
  const recordMovement = event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (selected) void movements.save(`/materials/${materialId}/movements`, { ...Object.fromEntries(new FormData(form)), kind },
      kind === "PURCHASE" ? "Purchase recorded and balance updated." : "Usage recorded and balance updated.", () => form.reset());
  };
  return <>
    {low.length > 0 && <div role="status" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <AlertTriangle size={18} className="shrink-0" />
      <div><strong>{low.length} {low.length === 1 ? "material needs" : "materials need"} attention</strong>
        <p className="mt-1">{low.slice(0, 5).map(row => row.name).join(", ")}{low.length > 5 ? ` and ${low.length - 5} more` : ""}</p>
      </div>
    </div>}
    <section className={panel}>
      <h2 className="font-semibold text-slate-900">Raw material stock</h2>
      <ReadState result={result} />
      {result.data && <Table headers={["Material", "Available", "Low-stock threshold", "Status", "Action"]} empty="Add a material to start recording purchases."
        rows={materials.map(row => ({ id: row._id, cells: [
          row.name, amount(row.balanceMilli / 1000, row.unit), amount(row.reorderMilli / 1000, row.unit),
          row.balanceMilli <= row.reorderMilli ? <span className="font-semibold text-amber-800">{row.balanceMilli === 0 ? "Out of stock" : "Low stock"}</span> : "In stock",
          <button type="button" disabled={definitions.busy} className="font-medium text-blue-700" onClick={() => setEditingId(row._id)}>Edit threshold</button>,
        ] }))} />}
    </section>
    <section className={panel}>
      <h2 className="font-semibold text-slate-900">{editing ? `Low-stock threshold for ${editing.name}` : "Add a raw material"}</h2>
      <form key={editingId} className="mt-3 space-y-3" onSubmit={saveMaterial}>
        <fieldset className={fields} disabled={definitions.busy}>
          {!editing && <>
            <Field label="Material name"><input className={input} name="name" required maxLength={100} /></Field>
            <Field label="Stock unit"><select name="unit" className={input}><option>kg</option><option>g</option><option>L</option><option>pieces</option></select></Field>
          </>}
          <Field label="Low-stock threshold">
            <input className={input} name="reorderLevel" type="number" min="0" step="0.001" required defaultValue={editing ? editing.reorderMilli / 1000 : 0} />
          </Field>
        </fieldset>
        <SaveState state={definitions} />
        <div className="flex gap-3">
          <button className={button} disabled={definitions.busy}>{editing ? "Save threshold" : "Add material"}</button>
          {editing && <button type="button" disabled={definitions.busy} className="text-sm text-slate-600" onClick={() => setEditingId("")}>Cancel</button>}
        </div>
      </form>
    </section>
    <section className={panel}>
      <h2 className="font-semibold text-slate-900">Record a purchase or usage</h2>
      <form className="mt-3 space-y-3" onSubmit={recordMovement}>
        <fieldset className={fields} disabled={movements.busy}>
          <Field label="Raw material"><select className={input} required value={materialId} onChange={event => setMaterialId(event.target.value)}>
            <option value="">Choose material</option>{materials.map(row => <option key={row._id} value={row._id}>{row.name} ({row.unit})</option>)}
          </select></Field>
          <Field label="Movement"><select className={input} value={kind} onChange={event => setKind(event.target.value)}>
            <option value="PURCHASE">Purchase</option><option value="USAGE">Usage</option>
          </select></Field>
          <Field label={selected ? `Quantity (${selected.unit})` : "Quantity"}><input className={input} name="quantity" required type="number" min="0.001" step="0.001" /></Field>
          {kind === "PURCHASE" && <Field label={`Purchase price per ${selected?.unit ?? "unit"} (₹)`}>
            <input className={input} name="unitCost" required type="number" min="0" step="0.01" />
          </Field>}
          <Field label="Supplier, reference or note"><input className={input} name="note" maxLength={200} /></Field>
        </fieldset>
        <SaveState state={movements} />
        <button className={button} disabled={movements.busy || !selected}>{kind === "PURCHASE" ? "Record purchase" : "Deduct usage"}</button>
      </form>
    </section>
    <History revision={revision} />
  </>;
}

export default function Manufacturing() {
  const [section, setSection] = useState("production");
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(value => value + 1);
  return <section className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
    <header><h1 className="text-xl font-semibold text-slate-900">Manufacturing</h1></header>
    <div className="flex flex-wrap gap-2" aria-label="Manufacturing sections">
      {[["production", "Production"], ["materials", "Raw materials"]].map(([key, label]) =>
        <button key={key} type="button" aria-pressed={section === key} onClick={() => setSection(key)}
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium ${section === key ? "border-blue-700 bg-blue-700 text-white" : "border-slate-200 bg-white text-slate-700"}`}>
          {key === "production" ? <Factory size={16} aria-hidden="true" /> : <Boxes size={16} aria-hidden="true" />}{label}
        </button>)}
    </div>
    {section === "production" ? <Production revision={revision} refresh={refresh} /> : <RawMaterials revision={revision} refresh={refresh} />}
  </section>;
}

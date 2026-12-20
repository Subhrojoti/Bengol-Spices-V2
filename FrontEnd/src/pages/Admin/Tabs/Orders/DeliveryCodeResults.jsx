import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { exportActiveDeliveryCodes, getActiveDeliveryCodes, revealActiveOrderDeliveryCode, revealFilteredDeliveryCodes } from "../../../../api/services";
import useLatestRequest from "../../../../hooks/useLatestRequest";
import ConfirmDialog from "../../../../components/common/ConfirmDialog";
import Pagination from "../../../../components/common/Pagination";
import StatusPill from "../../../../components/common/StatusPill";
import { orderError, saveOrderBlob } from "../../../../utils/orderWorkspace";

const action = "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-blue-600 disabled:opacity-50";
const headings = ["No.", "Order number", "Placed date (IST)", "Store", "Store phone", "Address / locality", "Sales agent", "Delivery partner", "Status", "Delivery code", "Actions"];
const fileTypes = { pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
const validCode = value => typeof value === "string" && value.length === 6 && /^[0-9]{6}$/.test(value);
const placedDate = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });

function filename(headers, format) {
  const disposition = headers["content-disposition"] || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const plain = disposition.match(/filename="?([^";]+)"?/i)?.[1];
  let name = plain;
  if (encoded) { try { name = decodeURIComponent(encoded); } catch { /* fall back to plain name */ } }
  return name?.endsWith(`.${format}`) ? name.replace(/[\\/\r\n]/g, "-") : `delivery-codes.${format}`;
}

export default function DeliveryCodeResults({ filtersKey, warehouseId, page, onPageChange, onRefresh, mayBulkReveal, mayExportUnmasked, currentSession }) {
  const [result, setResult] = useState(null);
  const [bulkCodes, setBulkCodes] = useState(() => new Map());
  const [individual, setIndividual] = useState(null);
  const [busy, setBusy] = useState("");
  const [dialog, setDialog] = useState(null);
  const [format, setFormat] = useState("xlsx");
  const [unmasked, setUnmasked] = useState(false);
  const beginList = useLatestRequest(), beginAction = useLatestRequest();
  const loading = result?.requestedPage !== page;
  const error = !loading && result.error;
  const active = !loading && !error ? result : null;

  useEffect(() => {
    const request = beginList();
    const filters = JSON.parse(filtersKey);
    const timer = setTimeout(() => {
      getActiveDeliveryCodes({ ...filters, page, pageSize: 25 }, { signal: request.signal }, warehouseId)
        .then(data => {
          if (!Array.isArray(data.orders)) throw new Error("Incomplete delivery codes");
          if (request.current() && currentSession()) setResult({ ...data, requestedPage: page });
        }).catch(async failure => {
          const message = await orderError(failure, "Could not load active orders. Please retry.");
          if (request.current() && currentSession()) setResult({ requestedPage: page, error: message });
        });
    }, filters.q ? 250 : 0);
    return () => { clearTimeout(timer); beginList(); };
  }, [filtersKey, warehouseId, page, currentSession, beginList]);

  const codeFor = orderId => (individual?.page === page ? individual.codes.get(orderId) : undefined) ?? bulkCodes.get(orderId);
  const mayHide = bulkCodes.size > 0 || (individual?.page === page && individual.codes.size > 0);
  const hideAll = () => { setBulkCodes(new Map()); setIndividual(null); };
  const run = async (name, work) => {
    if (busy || !currentSession()) return;
    const request = beginAction();
    const current = () => request.current() && currentSession();
    setBusy(name);
    try { await work(request.signal, current); }
    catch (failure) {
      const message = await orderError(failure, "Could not complete the delivery-code request.");
      if (current()) { toast.error(message); if (failure.response?.status === 409) onRefresh(); }
    } finally {
      if (current()) { setBusy(""); setDialog(null); }
    }
  };
  const toggle = orderId => {
    if (codeFor(orderId)) {
      const withoutCode = codes => { const next = new Map(codes); next.delete(orderId); return next; };
      setBulkCodes(withoutCode);
      setIndividual(previous => previous && { ...previous, codes: withoutCode(previous.codes) });
      return;
    }
    void run(orderId, async (signal, current) => {
      const { view } = JSON.parse(filtersKey);
      const data = await revealActiveOrderDeliveryCode(orderId, { signal, ...(view && { params: { view } }) }, warehouseId);
      if (!validCode(data.deliveryCode)) throw new Error("Invalid delivery code");
      if (current()) {
        setIndividual(previous => ({ page, codes: new Map(previous?.page === page ? previous.codes : []).set(orderId, data.deliveryCode) }));
      }
    });
  };
  const confirm = () => {
    if (!active?.total || !dialog) return;
    const body = { filters: JSON.parse(filtersKey), confirmed: true, expectedCount: dialog.total };
    if (dialog.type === "reveal") {
      void run("reveal", async (signal, current) => {
        const data = await revealFilteredDeliveryCodes(body, { signal }, warehouseId);
        if (!Array.isArray(data.codes) || data.codes.length !== data.count || !data.codes.every(row => typeof row.orderId === "string" && validCode(row.deliveryCode))) throw new Error("Invalid delivery codes");
        if (current()) {
          setBulkCodes(new Map(data.codes.map(row => [row.orderId, row.deliveryCode])));
          setIndividual(null);
        }
      });
    } else {
      void run("export", async (signal, current) => {
        const response = await exportActiveDeliveryCodes({ ...body, format, unmasked }, { signal }, warehouseId);
        if (!response.data?.size || response.headers["content-type"]?.split(";")[0] !== fileTypes[format]) throw new Error("Invalid export file");
        if (current()) {
          saveOrderBlob(response.data, filename(response.headers, format));
          const count = Number(response.headers["x-delivery-code-count"]);
          toast.success(Number.isInteger(count) ? `Exported ${count} ${count === 1 ? "order" : "orders"}.` : "Delivery codes exported.");
        }
      });
    }
  };

  return <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Active order delivery codes" aria-busy={loading}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
      <div>
        <h2 className="font-semibold text-slate-900">Delivery codes</h2>
        <p className="mt-1 text-xs text-slate-500" aria-live="polite">{active ? `${active.total} active ${active.total === 1 ? "order" : "orders"}` : error ? "Could not load" : "Updating results…"}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {mayBulkReveal && <button className={action} type="button" disabled={!active?.total || Boolean(busy)} onClick={() => setDialog({ type: "reveal", total: active.total })}><Eye size={15} />Reveal all</button>}
        {mayHide && <button className={action} type="button" disabled={Boolean(busy)} onClick={hideAll}><EyeOff size={15} />Hide all</button>}
        <button className={action} type="button" disabled={!active?.total || Boolean(busy)} onClick={() => { setFormat("xlsx"); setUnmasked(false); setDialog({ type: "export", total: active.total }); }}><Download size={15} />Export</button>
      </div>
    </header>
    <p className="px-4 py-3 text-xs text-slate-500">Bulk actions apply to orders matching your filters across all pages. Code access and exports are recorded.</p>
    {active?.orders.length > 0 && <p className="px-4 pb-2 text-xs text-slate-500 xl:hidden">Scroll the table to see all columns and actions.</p>}
    {error ? <div role="alert" className="space-y-3 p-5 text-sm text-rose-600"><p>{error}</p><button className={action} onClick={onRefresh}>Retry active orders</button></div>
      : !active ? <p className="p-6 text-sm text-slate-500">Loading active orders…</p>
      : !active.orders.length ? <p className="p-6 text-sm text-slate-500">No active orders match these filters.</p>
      : <div tabIndex={0} className="overflow-x-auto focus-visible:outline focus-visible:outline-blue-500" role="region" aria-label="Delivery codes table">
        <table className="w-full min-w-[1140px] text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-600"><tr>{headings.map(heading => <th key={heading} scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">{heading}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {active.orders.map((order, index) => {
              const code = codeFor(order.orderId);
              const timestamp = Date.parse(order.createdAt);
              return <tr key={order.orderId} aria-label={`Delivery code for ${order.orderId}`}>
                <td className="px-3 py-3 align-top tabular-nums text-slate-500">{(active.page - 1) * active.pageSize + index + 1}</td>
                <th scope="row" className="whitespace-nowrap px-3 py-3 text-left align-top font-mono font-medium">
                  {warehouseId ? order.orderId : <Link className="text-blue-600 hover:underline" to={`?order=${encodeURIComponent(order.orderId)}`}>{order.orderId}</Link>}
                </th>
                <td className="whitespace-nowrap px-3 py-3 align-top text-slate-700">{Number.isFinite(timestamp) ? placedDate.format(timestamp) : "—"}</td>
                <td className="max-w-44 break-words px-3 py-3 align-top font-medium text-slate-900">{order.storeName}<span className="block text-xs font-normal text-slate-500">{order.consumerId}</span></td>
                <td className="whitespace-nowrap px-3 py-3 align-top text-slate-700">{order.phone || "—"}</td>
                <td className="max-w-52 break-words px-3 py-3 align-top text-xs text-slate-600">{order.address || "—"}</td>
                <td className="max-w-36 break-words px-3 py-3 align-top text-slate-700">{order.agentName || order.agentId || "—"}</td>
                <td className="max-w-36 break-words px-3 py-3 align-top text-slate-700">{order.partnerName || "Unassigned"}</td>
                <td className="whitespace-nowrap px-3 py-3 align-top"><StatusPill status={order.status} /></td>
                <td className="px-3 py-3 align-top font-mono font-semibold text-slate-900">{code || <span aria-label="Code masked" className="text-slate-500">••••••</span>}</td>
                <td className="px-3 py-2 align-top"><button type="button" className={`${action} whitespace-nowrap !text-xs`} disabled={Boolean(busy)} onClick={() => toggle(order.orderId)}>
                  {busy === order.orderId ? "Loading…" : code ? "Hide code" : "Reveal delivery code"}
                </button></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}
    {active && <Pagination page={active.page} pageCount={active.pages} total={active.total} from={active.total ? (active.page - 1) * active.pageSize + 1 : 0}
      to={Math.min(active.page * active.pageSize, active.total)} pageSize={active.pageSize} pageSizeOptions={[25]} onPageChange={value => { setIndividual(null); onPageChange(value); }}
      onPageSizeChange={() => {}} label="active orders" className="border-t border-slate-100 p-3" />}
    {dialog && <ConfirmDialog open tone={dialog.type === "reveal" || unmasked ? "warning" : "primary"} busy={Boolean(busy)} onClose={() => setDialog(null)} onConfirm={confirm}
      title={dialog.type === "reveal" ? "Reveal all filtered delivery codes?" : "Export filtered delivery codes"}
      description={dialog.type === "reveal" ? `Reveal ${dialog.total} ${dialog.total === 1 ? "code" : "codes"} across all matching pages. This access will be recorded.`
        : unmasked ? `The file will contain ${dialog.total} unmasked delivery ${dialog.total === 1 ? "code" : "codes"}. Keep it private.`
          : `Download ${dialog.total} matching ${dialog.total === 1 ? "order" : "orders"} with masked codes.`}
      confirmLabel={dialog.type === "reveal" ? "Reveal all codes" : unmasked ? "Export unmasked codes" : "Download masked export"}
      detail={dialog.type === "export" && <div className="space-y-3">
        <label className="block text-sm font-medium text-slate-700">File format
          <select className="mt-1 block w-full rounded-lg border border-slate-200 bg-white p-2" disabled={Boolean(busy)} value={format} onChange={event => setFormat(event.target.value)}>
            <option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF</option>
          </select>
        </label>
        {mayExportUnmasked && <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={unmasked} disabled={Boolean(busy)} onChange={event => setUnmasked(event.target.checked)} /> Include unmasked verification codes
        </label>}
      </div>} />}
  </section>;
}

import { useEffect, useId, useState } from "react";
import { Dialog } from "@mui/material";
import axiosInstance from "../../../../api/axiosInstance";
import ConfirmDialog from "../../../../components/common/ConfirmDialog";

const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50";
const primary = "rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50";
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function OrderSelection({ bulk, order }) {
  if (!bulk?.enabled || order.status !== "PLACED") return null;
  return <input type="checkbox" className="h-4 w-4 align-middle accent-blue-600" aria-label={`Select order ${order.orderId}`} checked={bulk.isSelected(order.orderId)}
    disabled={bulk.busy || Boolean(bulk.review)} onChange={() => bulk.toggle(order.orderId)} />;
}

function BatchResults({ endpoint, result, onClose }) {
  const titleId = useId();
  const [outcome, setOutcome] = useState(result.failed ? "FAILED" : result.skipped ? "SKIPPED" : "CONFIRMED");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState(null);
  const key = `${outcome}/${page}/${retry}`;
  useEffect(() => {
    const controller = new AbortController();
    axiosInstance.get(`${endpoint}/${result.batchId}`, { params: { outcome, page }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResponse({ key, data }); })
      .catch(error => { if (!controller.signal.aborted) setResponse({ key, error: error.response?.data?.message || "Could not load order results." }); });
    return () => controller.abort();
  }, [endpoint, result.batchId, outcome, page, key]);
  const current = response?.key === key ? response : null;
  return <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
    <div className="space-y-4 p-5">
      <h2 id={titleId} className="text-lg font-semibold text-slate-900">Order confirmation results</h2>
      <p className="text-sm text-slate-700">{result.confirmed} confirmed · {result.skipped} skipped · {result.failed} failed</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Result type">
        {[["CONFIRMED", "Confirmed"], ["SKIPPED", "Skipped"], ["FAILED", "Failed"]].map(([value, label]) => <button key={value} type="button"
          className={outcome === value ? primary : button} aria-pressed={outcome === value} onClick={() => { setOutcome(value); setPage(1); }}>{label}</button>)}
      </div>
      {!current ? <p role="status" className="text-sm text-slate-500">Loading order results…</p> : current.error ? <div role="alert" className="space-y-2 text-sm text-rose-700">
        <p>{current.error}</p><button type="button" className={button} onClick={() => setRetry(value => value + 1)}>Retry</button>
      </div> : <>
        {current.data.results.length ? <ul className="max-h-72 space-y-2 overflow-y-auto text-sm">{current.data.results.map(item => <li key={item.orderId} className="rounded-lg border border-slate-200 p-2">
          <strong className="font-mono text-slate-800">{item.orderId}</strong>{(item.reason || item.warning) && <p className="mt-0.5 text-slate-600">{item.reason || item.warning}</p>}</li>)}</ul>
          : <p className="text-sm text-slate-500">No orders in this result group.</p>}
        {current.data.pages > 1 && <div className="flex items-center gap-3 text-sm">
          <button type="button" className={button} disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {current.data.pages}</span>
          <button type="button" className={button} disabled={page >= current.data.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>}
      </>}
      <button type="button" className={button} onClick={onClose}>Close results</button>
    </div>
  </Dialog>;
}

export default function BulkConfirmationControls({ bulk }) {
  if (!bulk.enabled) return null;
  const { review } = bulk;
  return <section className="space-y-2" aria-label="Bulk order confirmation">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={button} onClick={bulk.selectAll} disabled={bulk.busy || !bulk.eligibleCount}>Select all filtered orders</button>
      {(bulk.count > 0 || bulk.all) && <button type="button" className={button} disabled={bulk.busy} onClick={bulk.clear}>Clear selection</button>}
      <p role="status" className="text-sm text-slate-600">{bulk.count} selected</p>
      <button type="button" className={primary} disabled={!bulk.count || bulk.busy || bulk.eligibleCount === undefined} onClick={bulk.preview}>
        {bulk.busy && !review ? "Reviewing selection…" : "Confirm selected orders"}
      </button>
      {bulk.saved && !review && <button type="button" className={button} disabled={bulk.busy} onClick={bulk.resume}>Resume saved batch</button>}
    </div>
    {bulk.error && !review && <p role="alert" className="text-sm text-rose-700">{bulk.error}</p>}
    {review && <ConfirmDialog open title="Confirm selected orders?" description="Orders that changed since review will be skipped. Eligible orders will follow the usual invoice and delivery assignment workflow."
      busy={bulk.busy} onConfirm={bulk.process} onClose={bulk.closeReview} confirmLabel={bulk.busy ? "Confirming…" : bulk.error ? "Retry confirmation" : "Confirm orders"}
      detail={<div className="space-y-2 text-sm text-slate-700">
        <p><strong>{review.count} selected {review.count === 1 ? "order" : "orders"}</strong> · {currency.format(review.totalAmount)}</p>
        {review.unavailable > 0 && <p>{review.unavailable} selected {review.unavailable === 1 ? "order is" : "orders are"} no longer eligible and will be left out.</p>}
        {(bulk.busy || review.processed > 0) && <p role="status">Processed {review.processed} of {review.count}</p>}
        {bulk.error && <p role="alert" className="text-rose-700">{bulk.error}</p>}
      </div>} />}
    {bulk.result && <BatchResults endpoint={bulk.endpoint} result={bulk.result} onClose={bulk.closeResults} />}
  </section>;
}

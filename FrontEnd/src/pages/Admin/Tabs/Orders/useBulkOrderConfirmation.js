import { useEffect, useRef, useState } from "react";
import axiosInstance from "../../../../api/axiosInstance";

const empty = { all: false, ids: [] };
const errorMessage = error => error.response?.data?.message || "The request was interrupted. Retry to check the saved batch progress.";
const readSaved = key => { try { return sessionStorage.getItem(key); } catch { return null; } };
const saveBatchId = (key, id) => {
  try { if (id) sessionStorage.setItem(key, id); else sessionStorage.removeItem(key); } catch { /* Batch can still be resumed in the open dialog. */ }
};

export default function useBulkOrderConfirmation({ enabled, filters, eligibleCount, warehouseId, onComplete }) {
  const endpoint = warehouseId ? `/api/warehouses/${encodeURIComponent(warehouseId)}/orders/bulk-confirmation` : "/admin/order-workspace/bulk-confirmation";
  const storageKey = `bulkConfirmation:${endpoint}`;
  const key = JSON.stringify([endpoint, filters]);
  const [choices, setChoices] = useState(null);
  const [reviewed, setReviewed] = useState(null);
  const [completed, setCompleted] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(() => readSaved(storageKey));
  const running = useRef(null);
  useEffect(() => {
    setChoices(null); setReviewed(null); setCompleted(null); setBusy(false); setError("");
    return () => { running.current?.abort(); running.current = null; };
  }, [key]);
  useEffect(() => { setSaved(readSaved(storageKey)); }, [storageKey]);

  const state = choices?.key === key ? choices : empty;
  const review = reviewed?.key === key ? reviewed.data : null;
  const result = completed?.key === key ? completed.data : null;
  const count = state.all ? Math.max(0, (eligibleCount ?? state.total) - state.ids.length) : state.ids.length;
  const isSelected = id => state.all !== state.ids.includes(id);
  const saveChoices = value => { setChoices({ ...value, key }); setError(""); };
  const clear = () => saveChoices(empty);
  const selectAll = () => saveChoices({ all: true, ids: [], total: eligibleCount });
  const toggle = id => saveChoices({ ...state, ids: state.ids.includes(id) ? state.ids.filter(value => value !== id) : [...state.ids, id] });

  const run = async work => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setError("");
    try { await work(controller.signal); }
    catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally {
      if (running.current === controller) { running.current = null; setBusy(false); }
    }
  };

  const preview = () => run(async signal => {
    const data = state.all ? { allFiltered: true, filters, excludedOrderIds: state.ids } : { orderIds: state.ids };
    const response = await axiosInstance.post(`${endpoint}/preview`, data, { signal, timeout: 30000 });
    if (!signal.aborted) setReviewed({ key, data: response.data });
  });

  const process = () => run(async signal => {
    if (!review) return;
    saveBatchId(storageKey, review.batchId); setSaved(review.batchId);
    let progress = review;
    while (!progress.complete && !signal.aborted) {
      const response = await axiosInstance.post(`${endpoint}/${review.batchId}/advance`, { offset: progress.processed }, { signal, timeout: 30000 });
      progress = response.data;
      if (signal.aborted) return;
      setReviewed({ key, data: progress });
      if (progress.busy) await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (signal.aborted) return;
    saveBatchId(storageKey, null); setSaved(null);
    setReviewed(null);
    setCompleted({ key, data: progress });
    clear();
    onComplete();
  });

  const resume = () => run(async signal => {
    try {
      const { data } = await axiosInstance.get(`${endpoint}/${encodeURIComponent(saved)}`, { signal });
      if (signal.aborted) return;
      if (data.complete) {
        saveBatchId(storageKey, null); setSaved(null); setCompleted({ key, data }); onComplete();
      } else setReviewed({ key, data });
    } catch (failure) {
      if (failure.response?.status === 404 && !signal.aborted) { saveBatchId(storageKey, null); setSaved(null); }
      throw failure;
    }
  });

  const closeReview = () => {
    if (review?.processed) { clear(); onComplete(); }
    setReviewed(null); setError("");
  };
  return { enabled, endpoint, eligibleCount, count, busy, error, review, result, saved, all: state.all, isSelected, toggle, clear, selectAll, preview, process, resume,
    closeReview, closeResults: () => setCompleted(null) };
}

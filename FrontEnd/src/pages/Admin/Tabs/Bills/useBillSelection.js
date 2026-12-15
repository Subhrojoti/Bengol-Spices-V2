import { useEffect, useRef, useState } from "react";
import { getSelectableBills } from "../../../../api/services";

const NO_SELECTION = new Set();
const MAX_SELECTED_INVOICES = 3000;

export default function useBillSelection(filters, warehouseId) {
  const key = JSON.stringify([warehouseId, filters]);
  const [state, setState] = useState(() => ({ key, ids: NO_SELECTION }));
  const active = useRef(null);
  const current = state.key === key ? state : null;
  if (!current) setState({ key, ids: NO_SELECTION });
  const ids = current?.ids || NO_SELECTION;

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [key]);

  function toggle(id) {
    if (active.current) return;
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else if (next.size >= MAX_SELECTED_INVOICES) {
      setState({ key, ids, error: "You can select up to 3,000 invoices at once. Deselect some invoices to continue." });
      return;
    } else next.add(id);
    setState({ key, ids: next });
  }

  async function selectAll() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setState({ key, ids, loading: true });
    try {
      const response = await getSelectableBills(filters, { signal: controller.signal }, warehouseId);
      if (!Array.isArray(response?.invoiceIds)) throw new Error("Incomplete invoice selection");
      if (!controller.signal.aborted) setState({ key, ids: new Set(response.invoiceIds) });
    } catch (error) {
      if (!controller.signal.aborted) setState({ key, ids, error: error.response?.data?.message || "Could not select the matching invoices. Try again." });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  function clear() {
    active.current?.abort();
    active.current = null;
    setState({ key, ids: NO_SELECTION });
  }

  return { ids, loading: current?.loading, error: current?.error, toggle, selectAll, clear };
}

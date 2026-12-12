import { useEffect, useState } from "react";
import { readWarehouse } from "../../../../api/warehouses";

export const warehouseMessage = error => error.response?.data?.message || "Could not complete the request. Try again.";

export default function useWarehouseData(id, section, params = null, enabled = true) {
  const [revision, refresh] = useState(0);
  const paramsKey = JSON.stringify(params);
  const key = JSON.stringify([id, section, paramsKey, revision]);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    readWarehouse(id, section, JSON.parse(paramsKey), controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key, error: warehouseMessage(error) });
    });
    return () => controller.abort();
  }, [id, section, paramsKey, key, enabled]);
  return { ...(result?.key === key ? result : {}), refresh: () => refresh(value => value + 1) };
}

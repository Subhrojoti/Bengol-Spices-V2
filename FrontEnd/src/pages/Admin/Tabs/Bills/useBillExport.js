import { useEffect, useRef, useState } from "react";
import { downloadBills } from "../../../../api/services";
import { orderError, saveOrderBlob } from "../../../../utils/orderWorkspace";

export default function useBillExport(warehouseId) {
  const active = useRef(null);
  const [format, setFormat] = useState("");
  const [result, setResult] = useState(null);
  useEffect(() => () => active.current?.abort(), []);

  const download = async (nextFormat, filters) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setFormat(nextFormat);
    setResult(null);
    try {
      const { data, headers } = await downloadBills({ ...filters, format: nextFormat }, { signal: controller.signal }, warehouseId);
      if (controller.signal.aborted) return;
      if (!data?.size || headers["content-type"]?.split(";")[0] !== `application/${nextFormat}`) {
        throw new Error("Unexpected invoice download");
      }
      const filename = headers["content-disposition"]?.match(/filename="?([a-zA-Z0-9._-]+)"?/i)?.[1];
      saveOrderBlob(data, filename || `bengol-invoices.${nextFormat}`);
      const included = Number(headers["x-invoices-included"]);
      const skipped = Number(headers["x-invoices-skipped"] || 0);
      setResult({ format: nextFormat, included, skipped, filters });
    } catch (error) {
      const message = await orderError(error, "Could not download invoices. Please try again.");
      if (!controller.signal.aborted) setResult({ error: message, filters });
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setFormat("");
    }
  };
  return { format, result, download };
}

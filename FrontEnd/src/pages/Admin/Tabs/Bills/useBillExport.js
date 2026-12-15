import { useEffect, useRef, useState } from "react";
import { downloadBills } from "../../../../api/services";
import { orderError, saveOrderBlob } from "../../../../utils/orderWorkspace";

export default function useBillExport(warehouseId) {
  const active = useRef(null);
  const [pending, setPending] = useState(null);
  const [result, setResult] = useState(null);
  useEffect(() => () => active.current?.abort(), []);

  const download = async (nextFormat, filters, invoiceIds) => {
    if (active.current || invoiceIds?.length === 0) return;
    const controller = new AbortController();
    active.current = controller;
    setPending({ format: nextFormat, selected: invoiceIds !== undefined });
    setResult(null);
    try {
      const { data, headers } = await downloadBills({ ...filters, format: nextFormat }, { signal: controller.signal }, warehouseId, invoiceIds);
      if (controller.signal.aborted) return;
      if (!data?.size || headers["content-type"]?.split(";")[0] !== `application/${nextFormat}`) {
        throw new Error("Unexpected invoice download");
      }
      const filename = headers["content-disposition"]?.match(/filename="?([a-zA-Z0-9._-]+)"?/i)?.[1];
      saveOrderBlob(data, filename || `bengol-invoices.${nextFormat}`);
      const included = Number(headers["x-invoices-included"]);
      const skipped = Number(headers["x-invoices-skipped"] || 0);
      setResult({ format: nextFormat, included, skipped, excluded: Number(headers["x-invoices-excluded"] || 0), filters });
    } catch (error) {
      const message = await orderError(error, "Could not download invoices. Please try again.");
      if (!controller.signal.aborted) setResult({ error: message, filters });
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  };
  return { format: pending?.format || "", selected: pending?.selected, result, download };
}

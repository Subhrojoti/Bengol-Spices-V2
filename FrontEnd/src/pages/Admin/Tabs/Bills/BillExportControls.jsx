import { Archive, FileText } from "lucide-react";

const formats = [
  { key: "pdf", label: "Combined PDF", icon: <FileText size={15} aria-hidden="true" /> },
  { key: "zip", label: "ZIP", icon: <Archive size={15} aria-hidden="true" /> },
];

export function BillExportButtons({ total, disabled, buttonClass, billExport, filters, selection }) {
  const selected = selection.ids.size > 0;
  return <div className="flex flex-wrap gap-2" role="group" aria-label={selected ? "Download selected invoices" : "Download all filtered invoices"}>
    {formats.map(({ key, label, icon }) => <button key={key} className={buttonClass}
      disabled={disabled || selection.loading || !(selected ? selection.ids.size : total) || Boolean(billExport.format)}
      onClick={() => billExport.download(key, filters, selected ? [...selection.ids] : undefined)}>
      {icon}
      {billExport.format === key ? `Preparing ${label}…` : `Download ${selected ? "selected" : "all"} as ${label}`}
    </button>)}
  </div>;
}

export function BillSelectionControls({ total, selection, buttonClass, disabled }) {
  const { ids, loading, error, selectAll, clear } = selection;
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={buttonClass} onClick={selectAll} disabled={disabled || loading || !total}>
        {loading ? "Selecting invoices…" : "Select all filtered invoices"}
      </button>
      <button type="button" className={buttonClass} onClick={clear} disabled={disabled || (!ids.size && !loading && !error)}>Deselect all</button>
      <p role="status" className="text-sm text-slate-600">{ids.size.toLocaleString("en-IN")} {ids.size === 1 ? "invoice" : "invoices"} selected</p>
    </div>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </div>;
}

export function BillSelectionCheckbox({ bill, selection, disabled }) {
  const eligible = bill.downloadEligible ?? ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"].includes(bill.status);
  const checked = selection.ids.has(bill.id);
  return <input type="checkbox" className="h-4 w-4 accent-blue-600 disabled:opacity-40"
    aria-label={`Select invoice ${bill.invoiceNumber}`} title={eligible ? undefined : "Unavailable for bulk download"}
    checked={checked} disabled={(!eligible && !checked) || disabled || selection.loading} onChange={() => selection.toggle(bill.id)} />;
}

export function BillExportStatus({ billExport, filters }) {
  const { format, result } = billExport;
  if (format) return <p role="status" className="text-sm text-slate-600">{billExport.selected ? "Preparing selected invoices…" : "Preparing all matching invoices…"}</p>;
  if (!result || JSON.stringify(result.filters) !== JSON.stringify(filters)) return null;
  if (result.error) return <p role="alert" className="text-sm text-rose-700">{result.error}</p>;
  const label = result.format === "pdf" ? "Combined PDF" : "ZIP";
  const count = result.included;
  return <p role="status" className="text-sm text-slate-700">
    {label} downloaded{Number.isInteger(count) && ` with ${count} ${count === 1 ? "invoice" : "invoices"}`}.
    {result.skipped > 0 && ` ${result.skipped} skipped. See skipped-invoices.txt in the ${result.format === "zip" ? "ZIP" : "PDF attachments"} for details.`}
    {result.excluded > 0 && ` ${result.excluded} selected ${result.excluded === 1 ? "invoice was" : "invoices were"} no longer eligible under these filters.`}
  </p>;
}

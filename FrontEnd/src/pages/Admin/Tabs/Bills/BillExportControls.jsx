import { Archive, FileText } from "lucide-react";

const formats = [
  { key: "pdf", label: "Combined PDF", icon: <FileText size={15} aria-hidden="true" /> },
  { key: "zip", label: "ZIP", icon: <Archive size={15} aria-hidden="true" /> },
];

export function BillExportButtons({ total, disabled, buttonClass, billExport, filters }) {
  return <div className="flex flex-wrap gap-2" role="group" aria-label="Download all filtered invoices">
    {formats.map(({ key, label, icon }) => <button key={key} className={buttonClass}
      disabled={disabled || !total || Boolean(billExport.format)} onClick={() => billExport.download(key, filters)}>
      {icon}
      {billExport.format === key ? `Preparing ${label}…` : `Download all as ${label}`}
    </button>)}
  </div>;
}

export function BillExportStatus({ billExport, filters }) {
  const { format, result } = billExport;
  if (format) return <p role="status" className="text-sm text-slate-600">Preparing all matching invoices…</p>;
  if (!result || JSON.stringify(result.filters) !== JSON.stringify(filters)) return null;
  if (result.error) return <p role="alert" className="text-sm text-rose-700">{result.error}</p>;
  const label = result.format === "pdf" ? "Combined PDF" : "ZIP";
  const count = result.included;
  return <p role="status" className="text-sm text-slate-700">
    {label} downloaded{Number.isInteger(count) && ` with ${count} ${count === 1 ? "invoice" : "invoices"}`}.
    {result.skipped > 0 && ` ${result.skipped} skipped. See skipped-invoices.txt in the ${result.format === "zip" ? "ZIP" : "PDF attachments"} for details.`}
  </p>;
}

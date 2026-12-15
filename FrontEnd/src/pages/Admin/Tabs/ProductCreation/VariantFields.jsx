import { Plus, X } from "lucide-react";
import { useId } from "react";
import ProductAvailability from "../../../../components/ProductAvailability";
import CategoryMinimums from "../../../../components/common/CategoryMinimums";
import { CATEGORY_MINIMUMS } from "../../../../utils/categoryMinimums";
import { variantErrors, variantRates } from "../../../../utils/productVariants";

const MAX_ADDITIONS = 19;
const input = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900";
const empty = () => ({ key: crypto.randomUUID(), packSize: "", sku: "", stock: "", price: "", uom: "packet", packetsPerChain: "",
  pricingUnit: "chain", gstPercentage: "", minOrderQty: "", blockedStoreTypes: "[]",
  ...Object.fromEntries([...variantRates, ...CATEGORY_MINIMUMS].map(([field]) => [field, ""])) });

function VariantRow({ row, position, set, remove, validate }) {
  const rowId = useId();
  const errors = validate ? variantErrors(row) : {};
  const change = key => event => set(key, event.target.value);
  const box = (key, label, attrs = {}) => <label key={key} className="text-sm font-medium text-slate-700">{label}
    <input {...attrs} className={input} value={row[key]} onChange={change(key)} aria-label={label}
      aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `${rowId}-${key}-error` : undefined} />
    {errors[key] && <span id={`${rowId}-${key}-error`} className="mt-1 block text-xs text-rose-700">{errors[key]}</span>}
  </label>;
  return <fieldset className="space-y-3 rounded-xl border border-slate-200 p-4">
    <legend className="px-2 text-sm font-semibold text-slate-800">Additional size {position}</legend>
    <div className="grid gap-3 sm:grid-cols-2">
      {box("packSize", "Pack size", { maxLength: 40, placeholder: "e.g. 250 g" })}
      {box("sku", "SKU", { maxLength: 100 })}
      <label className="text-sm font-medium text-slate-700">Unit of measure<select className={input} value={row.uom} onChange={change("uom")}>
        <option value="packet">Packet</option><option value="chain">Chain</option>
      </select></label>
      {box("stock", "Stock", { type: "number", min: 0, step: 1 })}
      {row.uom === "chain" && <>
        {box("packetsPerChain", "Packets per chain", { type: "number", min: 1, step: 1 })}
        <label className="text-sm font-medium text-slate-700">Prices entered per<select className={input} value={row.pricingUnit} onChange={change("pricingUnit")}>
          <option value="chain">Chain</option><option value="packet">Packet</option>
        </select></label>
      </>}
      {box("price", "Price (₹)", { type: "number", min: 0, step: "0.01" })}
      {box("minOrderQty", "Minimum quantity", { type: "number", min: 1, step: 1, placeholder: "1" })}
    </div>
    <details open={Object.keys(errors).some(key => variantRates.some(([field]) => field === key) || key === "gstPercentage" || key.endsWith("MinOrderQty")) || undefined}
      className="rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-slate-700">Channel prices, minimums and availability</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {variantRates.map(([field, label]) => box(field, label, { type: "number", min: 0, step: "0.01" }))}
        {box("gstPercentage", "GST (%)", { type: "number", min: 0, max: 100, step: "0.01", placeholder: "Use first size’s GST" })}
      </div>
      <CategoryMinimums form={row} onChange={change} errors={errors} />
      <div className="mt-3"><ProductAvailability value={row.blockedStoreTypes} onChange={value => set("blockedStoreTypes", value)} /></div>
    </details>
    <button type="button" className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-700" onClick={remove}>
      <X size={14} /> Remove size {position}
    </button>
  </fieldset>;
}

export default function VariantFields({ rows, onChange, validate, disabled }) {
  const update = (key, field, value) => onChange(rows.map(row => row.key === key ? { ...row, [field]: value } : row));
  return <fieldset disabled={disabled} className="space-y-3">
    {rows.map((row, index) => <VariantRow key={row.key} row={row} position={index + 1} validate={validate}
      set={(field, value) => update(row.key, field, value)} remove={() => onChange(rows.filter(item => item.key !== row.key))} />)}
    <button type="button" disabled={rows.length >= MAX_ADDITIONS} onClick={() => onChange([...rows, empty()])}
      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-blue-700 disabled:opacity-50">
      <Plus size={16} /> Add pack size
    </button>
  </fieldset>;
}

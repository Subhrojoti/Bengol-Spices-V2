const TYPES = [["RETAILER", "Retailer"], ["WHOLESALER", "Wholesaler"], ["DISTRIBUTOR", "Distributor"], ["HORECA", "HoReCa"]];

export default function ProductAvailability({ value = "[]", onChange }) {
  const blocked = JSON.parse(value);
  return <fieldset className="mb-5 rounded-xl border border-slate-200 p-4">
    <legend className="px-2 text-sm font-semibold text-slate-800">Store-type availability</legend>
    <p className="mb-3 text-sm text-slate-500">Select the store types that cannot order this product. Agents must remove a blocked item if they edit a placed order.</p>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {TYPES.map(([type, label]) => <label key={type} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={blocked.includes(type)} onChange={event => onChange(JSON.stringify(TYPES.map(([key]) => key).filter(key => key === type ? event.target.checked : blocked.includes(key))))} />
        Block for {label}
      </label>)}
    </div>
    {!blocked.length && <p className="mt-3 text-xs text-slate-500">Available to all store types.</p>}
  </fieldset>;
}

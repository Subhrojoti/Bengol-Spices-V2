import { useState } from "react";
import { convertPacketToChain, previewPacketToChain } from "../../../../api/services";

const priceLabels = {
  price: "Base", discountPrice: "Discount", retailerPrice: "Retailer",
  wholesalerPrice: "Wholesaler", distributorPrice: "Distributor", horecaPrice: "HoReCa",
};
const minimumLabels = {
  minOrderQty: "Product minimum", retailerMinOrderQty: "Retailer", wholesalerMinOrderQty: "Wholesaler",
  distributorMinOrderQty: "Distributor", horecaMinOrderQty: "HoReCa",
};
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 8 });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const rate = (amount, unit) => amount == null ? "Use fallback" : `${money.format(amount)} / ${unit}`;
const field = "block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900";
const button = "rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium disabled:opacity-50";

function RateTable({ before, after }) {
  return <dl className="divide-y divide-slate-100">
    {Object.entries(before).map(([key, value]) => (
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2" key={key}>
        <dt className="font-medium text-slate-700">{priceLabels[key]}</dt>
        <dd>{rate(value, "packet")} → {rate(after[key], "chain")}</dd>
      </div>
    ))}
  </dl>;
}

export default function PacketToChainConversion({ product, onBack, onSuccess, busy, setBusy }) {
  const [factor, setFactor] = useState("");
  const [pricingUnit, setPricingUnit] = useState("packet");
  const [review, setReview] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const packetsPerChain = Number(factor);
  const valid = Number.isSafeInteger(packetsPerChain) && packetsPerChain > 0;

  const clearReview = () => {
    setReview(null);
    setConfirmed(false);
    setError("");
  };

  const loadPreview = async () => {
    clearReview();
    setBusy(true);
    try {
      const result = await previewPacketToChain(product._id, { packetsPerChain, pricingUnit });
      setReview(result);
    } catch (failure) {
      setError(failure.response?.data?.message || "Could not load the conversion preview.");
    } finally {
      setBusy(false);
    }
  };

  const convert = async () => {
    setError("");
    setBusy(true);
    try {
      await convertPacketToChain(product._id, { packetsPerChain, pricingUnit, reviewToken: review.reviewToken, confirmed });
      onSuccess();
    } catch (failure) {
      if ([400, 409].includes(failure.response?.status)) setReview(null);
      setConfirmed(false);
      setError(failure.response?.data?.message || "Could not verify the conversion. Retry or refresh the product.");
    } finally {
      setBusy(false);
    }
  };

  const preview = review?.preview;
  return <>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm text-slate-700">
      <h3 className="text-base font-semibold text-slate-900">Convert Packet to Chain</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">Packets per chain
          <input type="number" min="1" step="1" value={factor} disabled={busy} className={field}
            onChange={event => { setFactor(event.target.value); clearReview(); }} />
        </label>
        <label className="space-y-1">Show prices per
          <select value={pricingUnit} disabled={busy} className={field}
            onChange={event => { setPricingUnit(event.target.value); clearReview(); }}>
            <option value="packet">Packet</option>
            <option value="chain">Chain</option>
          </select>
        </label>
      </div>
      <p>Stock and order quantities will be counted in whole chains. Location prices and default prices keep the same rate per packet.</p>
      <button type="button" onClick={loadPreview} disabled={!valid || busy} className={button}>
        {busy && !preview ? "Loading…" : "Preview conversion"}
      </button>
      {error && <p role="alert" className="rounded-lg border border-rose-300 p-3 text-rose-700 dark:text-rose-300">{error}</p>}
      {preview && <>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h4 className="font-semibold text-slate-900">Inventory</h4>
          <p>{number.format(preview.before.stock)} packets → {number.format(preview.after.stock)} chains of {number.format(preview.packetsPerChain)} packets</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h4 className="font-semibold text-slate-900">Minimum quantities</h4>
          <p className="text-slate-500">A minimum that falls between two chain quantities goes up to the next whole chain.</p>
          <dl className="divide-y divide-slate-100">
            {Object.entries(preview.before.minimums).map(([key, packets]) => {
              const chains = preview.after.minimums[key];
              const equivalent = chains * preview.packetsPerChain;
              return <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2" key={key}>
                <dt className="font-medium">{minimumLabels[key]}</dt>
                <dd>{packets == null ? "Use product minimum" : `${number.format(packets)} packets → ${number.format(chains)} chains (${number.format(equivalent)} packets)`}
                  {packets != null && packets !== equivalent && <span className="ml-2 font-medium text-amber-700 dark:text-amber-300">Increased</span>}
                </dd>
              </div>;
            })}
          </dl>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h4 className="font-semibold text-slate-900">Default prices</h4>
          <RateTable before={preview.before.prices} after={preview.after.prices} />
        </div>
        {preview.locationPrices.length > 0 && <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h4 className="font-semibold text-slate-900">Location prices</h4>
          {preview.locationPrices.map(location => <div key={location.id} className="mt-3">
            <h5 className="font-medium">{location.agentId} · {location.state}</h5>
            <RateTable before={location.before} after={location.after} />
          </div>)}
        </div>}
        <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-4">
          <input type="checkbox" checked={confirmed} disabled={busy} className="mt-1"
            onChange={event => setConfirmed(event.target.checked)} />
          I reviewed the chain stock, prices and minimum quantities.
        </label>
      </>}
    </div>
    <footer className="flex flex-wrap justify-end gap-3 border-t border-slate-200 bg-white px-5 py-4">
      <button type="button" disabled={busy} onClick={onBack} className={button}>Back to product edits</button>
      <button type="button" disabled={!preview || !confirmed || busy} onClick={convert}
        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Convert to Chain</button>
    </footer>
  </>;
}

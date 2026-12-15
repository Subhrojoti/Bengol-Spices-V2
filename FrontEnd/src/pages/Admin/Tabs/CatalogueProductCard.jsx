import { ImageOff } from "lucide-react";
import EntityAvatar from "../../../components/common/EntityAvatar";
import { chainRate } from "../../../utils/chainPricing";
import { imageThumbnail } from "../../../utils/image";
import { quantityWithUnit } from "../../../utils/uom";

const storeTypes = { RETAILER: "Retailer", WHOLESALER: "Wholesaler", DISTRIBUTOR: "Distributor", HORECA: "HoReCa" };
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const availabilityLabels = {
  VARIANT_BLOCKED: "Variant blocked", BLOCKED: "Blocked for this type", OUT_OF_STOCK: "Out of stock",
  BELOW_MINIMUM: "Stock below minimum", PRICE_UNAVAILABLE: "Price unavailable for ordering",
};
const rateSources = { TEAM: "Team rate", AGENT: "Agent rate", DEFAULT: "Catalogue rate" };

function StoreTypePrice({ label, quote, product }) {
  const { sellingPrice, minOrderQty, agentDisplayPrice, availability, rateSource } = quote;
  const { uom, pricingUnit, packetsPerChain } = product;
  const packetPrice = uom === "chain" && packetsPerChain > 0 && pricingUnit === "packet" && sellingPrice != null
    ? chainRate(sellingPrice, packetsPerChain, pricingUnit) : null;
  return <div className="rounded-lg bg-slate-50 p-2.5">
    <dt className="text-xs font-medium text-slate-600">{label}</dt>
    <dd className="mt-0.5 break-words font-semibold text-slate-900">
      {sellingPrice == null ? "Price unavailable" : `${money.format(sellingPrice)} / ${uom}`}
    </dd>
    {packetPrice != null && <dd className="text-xs text-slate-500">
      {Math.abs(packetPrice * 100 - Math.round(packetPrice * 100)) > 0.000001 ? "≈ " : ""}{money.format(packetPrice)} / packet
    </dd>}
    {rateSource && <dd className="text-xs text-slate-500">{rateSources[rateSource]}</dd>}
    <dd className="mt-1 text-xs text-slate-600">Min. {quantityWithUnit(minOrderQty, uom)}</dd>
    {availabilityLabels[availability] && <dd className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
      {availabilityLabels[availability]}
    </dd>}
    {agentDisplayPrice != null && <dd className="mt-1 text-xs text-slate-500">Agent catalogue shows {money.format(agentDisplayPrice)} / {uom}</dd>}
  </div>;
}

export default function CatalogueProductCard({ product }) {
  const { uom, packetsPerChain } = product;
  return <article className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex items-start gap-3">
      <EntityAvatar src={imageThumbnail(product.imageUrl, 192, "limit")} fallbackSrc={product.imageUrl}
        name={product.name} fallback={<ImageOff size={20} />} className="h-20 w-20 rounded-xl" imgClassName="bg-white object-contain p-1" />
      <div className="min-w-0 break-words">
        <h2 className="font-semibold text-slate-900">{product.name}{product.packSize && ` · ${product.packSize}`}</h2>
        {product.title && product.title !== product.name && <p className="text-sm text-slate-600">{product.title}</p>}
        <p className="mt-1 text-xs text-slate-500">{product.category || "Uncategorized"} · {product.sku}</p>
        {uom === "chain" && packetsPerChain > 0 && <p className="mt-1 text-xs text-slate-600">{packetsPerChain} packets per chain</p>}
        {product.stock != null && <p className="mt-1 text-xs text-slate-600">Team stock {quantityWithUnit(product.stock, uom)}</p>}
      </div>
    </div>
    <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-sm">
      {Object.entries(storeTypes).map(([type, label]) =>
        <StoreTypePrice key={type} label={label} quote={product.storeTypes[type]} product={product} />)}
    </dl>
  </article>;
}

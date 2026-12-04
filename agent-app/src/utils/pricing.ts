import type { PublicProduct, StoreType } from "@/types/api";
import { formatCurrency } from "./currency";

type TierField = "retailerPrice" | "wholesalerPrice" | "distributorPrice" | "horecaPrice";

// Which of a product's prices a store of each type pays
const TIER_FIELD: Record<StoreType, TierField> = {
  RETAILER: "retailerPrice",
  WHOLESALER: "wholesalerPrice",
  DISTRIBUTOR: "distributorPrice",
  HORECA: "horecaPrice",
};

const tierField = (storeType: StoreType): TierField => TIER_FIELD[storeType] ?? "retailerPrice";

export function resolveProductPrice(product: PublicProduct, storeType: StoreType): number {
  if (product.effectivePrice != null) return product.effectivePrice;
  // Tiered prices are optional per-product (stored as null if never set for
  // that product) — fall back to the base price, then 0, rather than ever
  // returning null/undefined into the UI.
  const tiered = product[tierField(storeType)];

  return tiered ?? product.discountPrice ?? product.price ?? 0;
}

export function resolveReferencePrice(product: PublicProduct, storeType: StoreType): number | null {
  const serverPrice = product.defaultOrderPrices?.[storeType];
  if (serverPrice !== undefined) return serverPrice;
  return [product[tierField(storeType)], product.discountPrice, product.price]
    .find(price => typeof price === "number" && Number.isFinite(price) && price > 0) ?? null;
}

/** True when the price shown for this store type was set by the admin for the territory. */
export function isLocationPrice(product: PublicProduct, storeType: StoreType): boolean {
  if (product.priceSource != null) return product.priceSource === "location";
  return product.locationPricing?.[tierField(storeType)] === true;
}

export function formatProductPrice(price: number, product: Pick<PublicProduct, "uom" | "pricingUnit" | "packetsPerChain">): string {
  const { uom, pricingUnit, packetsPerChain } = product;
  if (uom !== "chain" || !packetsPerChain) return `${formatCurrency(price)} / ${uom}`;
  const chain = `${formatCurrency(price)} / chain · ${packetsPerChain} packets per chain`;
  if (pricingUnit !== "packet") return chain;
  const packetPrice = price / packetsPerChain;
  const exact = Math.abs(packetPrice * 100 - Math.round(packetPrice * 100)) < 0.000001;
  return `${exact ? "" : "≈ "}${formatCurrency(packetPrice)} / packet · ${chain}`;
}

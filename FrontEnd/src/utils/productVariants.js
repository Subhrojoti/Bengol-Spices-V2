import { categoryMinimumErrors } from "./categoryMinimums";
import { chainErrors } from "./chainPricing";

export const variantRates = [["discountPrice", "Discount price"], ["retailerPrice", "Retailer price"], ["wholesalerPrice", "Wholesaler price"],
  ["distributorPrice", "Distributor price"], ["horecaPrice", "HoReCa price"]];

export function variantPayload(rows) {
  return rows.map(row => Object.fromEntries(Object.entries(row).filter(([key, value]) =>
    key !== "key" && String(value).trim() !== "" && (row.uom === "chain" || !["packetsPerChain", "pricingUnit"].includes(key)))));
}

export function variantErrors(row) {
  const errors = { ...categoryMinimumErrors(row), ...chainErrors(row) };
  if (!row.packSize.trim()) errors.packSize = "Enter a pack size";
  if (!row.sku.trim()) errors.sku = "Enter a unique SKU";
  if (row.stock === "" || !Number.isSafeInteger(Number(row.stock)) || Number(row.stock) < 0) errors.stock = "Enter a non-negative whole number";
  if (!(Number(row.price) > 0)) errors.price = "Enter a positive price";
  if (row.discountPrice !== "" && Number(row.discountPrice) > Number(row.price)) errors.discountPrice = "Cannot exceed the base price";
  if (row.minOrderQty !== "" && (!Number.isSafeInteger(Number(row.minOrderQty)) || Number(row.minOrderQty) < 1)) errors.minOrderQty = "Enter a positive whole number";
  if (row.gstPercentage !== "" && (Number(row.gstPercentage) < 0 || Number(row.gstPercentage) > 100)) errors.gstPercentage = "Enter a value between 0 and 100";
  for (const [field] of [["price"], ...variantRates]) {
    if (row[field] !== "" && (Number(row[field]) < 0 || Math.abs(Number(row[field]) * 100 - Math.round(Number(row[field]) * 100)) > 0.000001)) {
      errors[field] = "Enter a price with up to two decimal places";
    }
  }
  return errors;
}

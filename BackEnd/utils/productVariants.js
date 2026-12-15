import { CHAIN_PRICE_FIELDS, readChainProduct } from "./chainPricing.js";
import { CATEGORY_MINIMUM_FIELDS, parseCategoryMinimums } from "./orderMinimums.js";
import { productRestrictions } from "./productAvailability.js";
import { normalizeUnit } from "./uom.js";

export const MAX_VARIANTS_PER_SAVE = 19;
export const variantFields = ["packSize", "sku", "uom", "packetsPerChain", "pricingUnit", "stock", "gstPercentage", "minOrderQty",
  ...CHAIN_PRICE_FIELDS, ...Object.values(CATEGORY_MINIMUM_FIELDS), "blockedStoreTypes"];

export function readPackSize(value) {
  const packSize = typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
  if (!packSize || packSize.length > 40) throw new Error("Enter a pack size of up to 40 characters for each variant.");
  const variantSizeKey = packSize.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
  return { packSize, variantSizeKey };
}

const present = value => value !== undefined && value !== null && value !== "";
const number = value => (typeof value === "number" || typeof value === "string" && value.trim()) ? Number(value) : NaN;

export function readVariant(body, user) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !variantFields.includes(key))) {
    throw new Error("One or more variant fields are invalid.");
  }
  const { packSize, variantSizeKey } = readPackSize(body.packSize);
  const sku = typeof body.sku === "string" ? body.sku.trim() : "";
  const uom = normalizeUnit(body.uom);
  const stock = number(body.stock);
  if (!sku || sku.length > 100) throw new Error(`${packSize}: enter a SKU of up to 100 characters.`);
  if (!["packet", "chain"].includes(uom)) throw new Error(`${packSize}: choose Packet or Chain.`);
  if (!Number.isSafeInteger(stock) || stock < 0) throw new Error(`${packSize}: stock must be a non-negative whole number.`);
  const prices = {};
  for (const field of CHAIN_PRICE_FIELDS) {
    if (field !== "price" && !present(body[field])) continue;
    const price = number(body[field]);
    const paise = Math.round(price * 100);
    if ((field === "price" ? price <= 0 : price < 0) || !Number.isSafeInteger(paise) || Math.abs(price * 100 - paise) > 0.000001) {
      throw new Error(`${packSize}: enter a positive base price and valid prices with up to two decimal places.`);
    }
    prices[field] = price;
  }
  if (prices.discountPrice > prices.price) throw new Error(`${packSize}: discount price cannot exceed the price.`);
  const gstPercentage = present(body.gstPercentage) ? number(body.gstPercentage) : undefined;
  if (gstPercentage !== undefined && (!Number.isFinite(gstPercentage) || gstPercentage < 0 || gstPercentage > 100)) {
    throw new Error(`${packSize}: GST must be between 0 and 100.`);
  }
  const minOrderQty = present(body.minOrderQty) ? number(body.minOrderQty) : 1;
  if (!Number.isSafeInteger(minOrderQty) || minOrderQty < 1) throw new Error(`${packSize}: enter a positive whole minimum quantity.`);
  return { packSize, variantSizeKey, sku, uom, stock, ...prices, gstPercentage, minOrderQty,
    ...readChainProduct(body), ...parseCategoryMinimums(body), ...productRestrictions({ body, user }) };
}

export function readNewVariants(value, user) {
  let list = value;
  if (typeof value === "string") {
    try { list = JSON.parse(value); } catch { throw new Error("Invalid product variants."); }
  }
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_VARIANTS_PER_SAVE) {
    throw new Error(`Add between 1 and ${MAX_VARIANTS_PER_SAVE} additional sizes at a time.`);
  }
  return list.map(row => readVariant(row, user));
}

export function assertUniqueVariants(variants) {
  if (new Set(variants.map(row => row.variantSizeKey)).size !== variants.length) throw new Error("Each size in this product must be different.");
  if (new Set(variants.map(row => row.sku)).size !== variants.length) throw new Error("Each variant must have a different SKU.");
}

export function variantWriteMessage(error) {
  if (error.code !== 11000) return undefined;
  return error.keyPattern?.variantGroupId ? "This product already has that pack size." : "Product with this SKU already exists";
}

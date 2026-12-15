import Product from "../models/Product.js";
import { CATEGORY_MINIMUM_FIELDS, effectiveMinimum } from "../utils/orderMinimums.js";
import { isTeam, teamStock } from "./teamScope.service.js";
import { orderableProducts } from "../utils/productAvailability.js";

export const hasStockForMinimum = (product, minimum) =>
  Number.isFinite(product.stock) && product.stock >= minimum;

// Both the Agent store picker and the office preview use the same stock and
// store-type rules. Callers choose their display fields and pricing context.
export async function readAvailableProducts(storeType, fields, sort, warehouseId) {
  const rows = await Product.find({
    ...orderableProducts, ...(!isTeam(warehouseId) && { stock: { $gt: 0 } }), blockedStoreTypes: { $ne: storeType },
  }).select(`${fields} stock minOrderQty ${Object.values(CATEGORY_MINIMUM_FIELDS).join(" ")}`)
    .sort(sort).lean();
  return (await teamStock(warehouseId, rows)).filter(product => hasStockForMinimum(product, effectiveMinimum(product, storeType)));
}

export const PRODUCT_STORE_TYPES = ["RETAILER", "WHOLESALER", "DISTRIBUTOR", "HORECA"];
export const blockedForStore = (product, storeType) => product.blockedStoreTypes?.includes(storeType) === true;
export const orderableProducts = { status: "ACTIVE", variantBlocked: { $ne: true } };
export const isOrderableProduct = product => product?.status === "ACTIVE" && product.variantBlocked !== true;
export const productPackName = product => [product.name, product.packSize].filter(Boolean).join(" · ");

// Omission preserves existing restrictions; [] explicitly unblocks all types.
export function productRestrictions(req) {
  if (req.body?.blockedStoreTypes === undefined) return {};
  if (req.user?.role !== "ADMIN" && !(req.user?.role === "EMPLOYEE" && req.user.permissions?.canManageProducts === true)) {
    throw new Error("Product management permission is required to change store-type restrictions");
  }
  let values = req.body.blockedStoreTypes;
  if (typeof values === "string") {
    try { values = JSON.parse(values); } catch { throw new Error("Blocked store types must be a list of valid store categories"); }
  }
  if (!Array.isArray(values) || values.length > 4 || values.some(value => !PRODUCT_STORE_TYPES.includes(value))) {
    throw new Error("Blocked store types must be a list of valid store categories");
  }
  return { blockedStoreTypes: PRODUCT_STORE_TYPES.filter(type => values.includes(type)) };
}

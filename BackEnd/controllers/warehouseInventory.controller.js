import mongoose from "mongoose";
import Warehouse from "../models/Warehouse.js";
import WarehouseStock from "../models/WarehouseStock.js";
import WarehouseMembership from "../models/WarehouseMembership.js";
import Product from "../models/Product.js";
import { actorOf, confirmation, hash, readConfirmation, refuse, runAdminOperation } from "../services/adminManagement.service.js";
import { warehousePermission } from "../services/warehouseAccess.service.js";
import { warehouseHandler } from "./warehouse.controller.js";
import { productPackName } from "../utils/productAvailability.js";

export const warehouseInventory = warehouseHandler(async req => {
  const page = Number(req.query.page || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) refuse("Choose a valid page.");
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 80) : "";
  const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const query = { status: "ACTIVE", ...(search && { $or: [{ name: pattern }, { sku: pattern }, { packSize: pattern }] }) };
  const [products, total] = await Promise.all([
    Product.find(query).select("name sku packSize uom packetsPerChain variantBlocked").sort({ name: 1, _id: 1 }).skip((page - 1) * 25).limit(25).lean(), Product.countDocuments(query),
  ]);
  const balances = await WarehouseStock.find({ warehouseId: req.warehouseScope.warehouseId, product: { $in: products.map(item => item._id) } }).lean();
  const byProduct = new Map(balances.map(row => [String(row.product), row]));
  return { success: true, total, page, inventoryEnabled: req.warehouseScope.team || process.env.WAREHOUSE_INVENTORY_ENABLED === "true", items: products.map(product => {
    const row = byProduct.get(String(product._id));
    return { ...product, name: productPackName(product), available: row?.available || 0, reserved: row?.reserved || 0 };
  }) };
});

const decimals = (value, precision) => Math.round(value * precision);
const exact = (value, precision) => Number.isFinite(value) && Math.abs(value * precision - decimals(value, precision)) < 1e-6;
async function movement({ warehouseId, productId, kind, quantity, reason }, scope, session = null) {
  if (!scope.team && process.env.WAREHOUSE_INVENTORY_ENABLED !== "true") refuse("Warehouse stock movement is disabled.", 409);
  if (scope.team && kind === "ADJUST") refuse("Use a transfer between Main Operations and the team.");
  if (!['ALLOCATE', 'RETURN_TO_MAIN', 'ADJUST'].includes(kind) || !mongoose.isValidObjectId(productId) || !Number.isFinite(quantity)
    || !quantity || Math.abs(quantity) > 1000000 || (quantity < 0 && kind !== "ADJUST")
    || typeof reason !== "string" || !reason.trim() || reason.length > 500) refuse("Choose a valid product, quantity and reason.");
  if (!scope.admin && (kind !== "ADJUST" || !warehousePermission(scope, "canManageWarehouseInventory"))) refuse("You cannot make this stock movement.", 403);
  const product = await Product.findOne({ _id: productId, status: "ACTIVE" }).select("name sku packSize stock uom packetsPerChain").session(session).lean();
  if (!product) refuse("Product is no longer available.", 404);
  const row = await WarehouseStock.findOne({ warehouseId, product: productId }).session(session).lean();
  const precision = ["chain", "packet"].includes(String(product.uom).toLowerCase()) ? 1 : 1000;
  const touchesMain = kind !== "ADJUST";
  const before = { warehouse: row?.available || 0, reserved: row?.reserved || 0, ...(touchesMain && { main: product.stock }) };
  const delta = kind === "RETURN_TO_MAIN" ? -quantity : quantity;
  if (!exact(quantity, precision) || !exact(before.warehouse, precision) || (touchesMain && !exact(before.main, precision))) refuse(`Review the quantities in ${product.uom} before moving this stock.`);
  if (scope.warehouse.status === "INACTIVE" && delta > 0) refuse("The warehouse is inactive and cannot receive stock.", 409);
  const after = { ...before, warehouse: (decimals(before.warehouse, precision) + decimals(delta, precision)) / precision,
    ...(touchesMain && { main: (decimals(before.main, precision) - decimals(delta, precision)) / precision }) };
  if (after.warehouse < 0 || (touchesMain && after.main < 0)) refuse("There is not enough available stock in the source location.", 409);
  return { warehouseId, productId, kind, quantity, reason: reason.trim(), name: productPackName(product), sku: product.sku, uom: product.uom,
    packetsPerChain: product.packetsPerChain, before, after };
}

export const previewWarehouseMovement = warehouseHandler(async req => {
  const plan = await movement({ ...req.body, warehouseId: req.warehouseScope.warehouseId }, req.warehouseScope);
  return { success: true, ...plan, confirmationToken: confirmation({ kind: "WAREHOUSE_STOCK", plan, actor: actorOf(req.user).id }) };
});

export const confirmWarehouseMovement = warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const signed = readConfirmation(req.body?.confirmationToken);
  const actor = actorOf(req.user);
  if (signed.kind !== "WAREHOUSE_STOCK" || signed.plan?.warehouseId !== warehouseId || signed.actor !== actor.id) refuse("Preview the stock movement in this warehouse.", 409);
  return runAdminOperation({ requestId: req.body.requestId, input: { warehouseId, token: req.body.confirmationToken }, action: "WAREHOUSE_STOCK_MOVEMENT", actor, work: async session => {
    if (!req.warehouseScope.admin) {
      const grant = await WarehouseMembership.updateOne({ warehouseId, employee: req.user.id, active: true, "permissions.canManageWarehouseInventory": true },
        { $currentDate: { updatedAt: true } }, { session, timestamps: false });
      if (!grant.matchedCount) refuse("Stock management permission was removed.", 403);
    }
    const warehouse = await Warehouse.findOneAndUpdate({ warehouseId }, { $currentDate: { updatedAt: true } }, { new: true, session, timestamps: false }).lean();
    const fresh = await movement(signed.plan, { ...req.warehouseScope, warehouse }, session);
    if (hash(fresh) !== hash(signed.plan)) refuse("A stock balance or selling unit changed. Preview the movement again.", 409);
    const { before, after, productId } = fresh;
    const saved = await Product.updateOne({ _id: productId, uom: fresh.uom, ...(Object.hasOwn(after, "main") && { stock: before.main }) }, {
      $inc: { warehouseStockActivityVersion: 1 }, ...(Object.hasOwn(after, "main") && { $set: { stock: after.main } }),
    }, { session, timestamps: false });
    if (!saved.matchedCount) refuse("The product changed. Preview the movement again.", 409);
    await WarehouseStock.updateOne({ warehouseId, product: productId }, { $set: { available: after.warehouse }, $setOnInsert: { reserved: 0 } }, { upsert: true, session });
    return { result: { success: true, after }, details: fresh };
  } });
});

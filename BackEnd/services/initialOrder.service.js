import { effectivePrice, getLocationOverrides } from "../utils/pricing.js";
import mongoose from "mongoose";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import Product from "../models/Product.js";
import Agent from "../models/Agent.js";
import { warehouseManagementEnabled, warehouseError } from "./warehouseAccess.service.js";
import { blockedForStore, isOrderableProduct, orderableProducts, productPackName } from "../utils/productAvailability.js";
import { createInvoiceFromOrder } from "./invoice.service.js";
import { effectiveMinimum } from "../utils/orderMinimums.js";
import { needsVerification, pendingVerification } from "../utils/paymentVerification.js";
import { assertAggregateMinimum, requiredOrderPackets } from "./aggregateOrderMinimum.service.js";
import { normalizeUnit } from "../utils/uom.js";
import WarehouseStock from "../models/WarehouseStock.js";
import { guardTeam, isTeam } from "./teamScope.service.js";

export const createInitialOrderRecords = ({ fields, territory, stockLines, storeType, paymentMethod, gateway = {} }) => mongoose.connection.transaction(async session => {
  const warehouseId = fields.warehouseId ?? null;
  const team = isTeam(warehouseId);
  if (warehouseManagementEnabled() || team || territory) {
    // Serialize checkout with account access and warehouse changes.
    const agent = await Agent.updateOne({ agentId: fields.agentId, warehouseId, status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] } },
      { $inc: { managementVersion: 1 } }, { session, timestamps: false });
    if (!agent.matchedCount) throw Object.assign(warehouseError(409, "Your account access or warehouse assignment changed. Contact the office before starting a new order."), { expose: true });
  }
  await guardTeam(warehouseId, null, session);
  const current = territory ? await getLocationOverrides(fields.agentId, territory.address?.state, territory.address?.pincode ?? "", session) : new Map();
  if (territory) {
    for (const line of stockLines) {
      const id = String(line.productId);
      if (JSON.stringify(current.get(id)) !== JSON.stringify(territory.prices.get(id))) throw Object.assign(new Error("Your assigned rates changed. Refresh the order and review the prices."), { status: 409, expose: true });
    }
  }
  const quantities = new Map();
  const minimumPackets = await requiredOrderPackets(storeType, session);
  const trustedLines = [];
  for (const line of stockLines) quantities.set(String(line.productId), (quantities.get(String(line.productId)) || 0) + line.quantity);
  for (const [productId, quantity] of [...quantities].sort(([a], [b]) => a.localeCompare(b))) {
    const product = await Product.findById(productId).session(session);
    const minimum = product ? effectiveMinimum(product, storeType) : 1;
    if (!isOrderableProduct(product)) throw Object.assign(new Error("A product is no longer available. Refresh the catalogue."), { status: 400, expose: true });
    if (blockedForStore(product, storeType)) throw Object.assign(new Error(`${product.name} is not available for ${storeType} stores.`), { status: 400, expose: true });
    if (team || product.variantGroupId) {
      const { price } = effectivePrice(product, storeType, current.get(productId));
      if (price === null || fields.products.some(line => String(line.productId) === productId && Math.abs(line.unitPrice - price) > 0.005)) {
        throw Object.assign(new Error("Product prices changed. Refresh the cart and review the current rates."), { status: 409, expose: true });
      }
    }
    if (product.variantGroupId && fields.products.some(line => String(line.productId) === productId &&
        (line.sku !== product.sku || line.name !== productPackName(product)))) {
      throw Object.assign(new Error("A pack size was updated. Refresh the catalogue and review the cart."), { status: 409, expose: true });
    }
    if (product.uom === "chain" && fields.products.some(line => String(line.productId) === productId && line.packetsPerChain !== product.packetsPerChain)) {
      throw Object.assign(new Error(`${product.name}: the chain size changed. Refresh the catalogue and review your order.`), { status: 409, expose: true });
    }
    if ((team || minimumPackets > 0) && fields.products?.some(line =>
      String(line.productId) === productId && normalizeUnit(line.uom) !== normalizeUnit(product.uom))) {
      throw Object.assign(new Error(`${product.name}: the selling unit changed. Refresh the catalogue and review your order.`), { status: 409, expose: true });
    }
    if (quantity < minimum) throw Object.assign(new Error(`${product.name}: minimum order is ${minimum} ${product.uom} for this store category.`), { status: 400, expose: true });
    trustedLines.push({ productId, name: productPackName(product), uom: product.uom, packetsPerChain: product.packetsPerChain, quantity });
  }
  assertAggregateMinimum(minimumPackets, trustedLines);
  for (const { productId, quantity, name } of trustedLines) {
    // Write the product as well so a block or unit change cannot race a team reservation.
    const taken = await Product.updateOne({ _id: productId, ...orderableProducts, blockedStoreTypes: { $ne: storeType },
      ...(!team && { stock: { $gte: quantity } }) }, { $inc: team ? { warehouseStockActivityVersion: 1 } : { stock: -quantity } }, { session });
    const stocked = taken.matchedCount && (!team || (await WarehouseStock.updateOne({ warehouseId, product: productId, available: { $gte: quantity } },
      { $inc: { available: -quantity } }, { session })).matchedCount);
    if (!stocked) throw Object.assign(new Error(`Not enough stock for ${name}. Refresh the catalogue and retry.`), { status: 400, expose: true });
  }
  const [order] = await Order.create([fields], { session });
  const [payment = null] = order.paidAmount > 0 ? await Payment.create([{
    orderId: order.orderId, consumerId: order.consumerId, agentId: order.agentId,
    amount: order.paidAmount, method: paymentMethod, collectionKind: "INITIAL", ...gateway,
    collectedBy: { id: order.agentId, role: "AGENT" },
    ...(needsVerification(paymentMethod) && { verification: pendingVerification(order.agentId) }),
  }], { session }) : [];
  const invoice = order.invoicePolicy === "ON_CONFIRMATION" ? null : await createInvoiceFromOrder(order, { session, generatePdf: false, throwOnError: true, initialPayment: payment });
  return { order, payment, invoice };
});

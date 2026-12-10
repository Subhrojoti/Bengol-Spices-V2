import { getLocationOverrides } from "../utils/pricing.js";
import mongoose from "mongoose";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import Product from "../models/Product.js";
import Agent from "../models/Agent.js";
import { warehouseManagementEnabled, warehouseError } from "./warehouseAccess.service.js";
import { blockedForStore } from "../utils/productAvailability.js";
import { createInvoiceFromOrder } from "./invoice.service.js";
import { effectiveMinimum } from "../utils/orderMinimums.js";
import { needsVerification, pendingVerification } from "../utils/paymentVerification.js";
import { assertAggregateMinimum, requiredOrderPackets } from "./aggregateOrderMinimum.service.js";
import { normalizeUnit } from "../utils/uom.js";

export const createInitialOrderRecords = ({ fields, territory, stockLines, storeType, paymentMethod, gateway = {} }) => mongoose.connection.transaction(async session => {
  if (warehouseManagementEnabled()) {
    // An in-flight Main checkout must not commit after that Agent moves.
    const agent = await Agent.updateOne({ agentId: fields.agentId, warehouseId: null }, { $inc: { managementVersion: 1 } }, { session, timestamps: false });
    if (!agent.matchedCount) throw Object.assign(warehouseError(409, "Your warehouse assignment changed. Contact the office before starting a new order."), { expose: true });
  }
  if (territory) {
    const current = await getLocationOverrides(fields.agentId, territory.address?.state, territory.address?.pincode ?? "", session);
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
    if (!product || product.status !== "ACTIVE") throw Object.assign(new Error("A product is no longer available. Refresh the catalogue."), { status: 400, expose: true });
    if (blockedForStore(product, storeType)) throw Object.assign(new Error(`${product.name} is not available for ${storeType} stores.`), { status: 400, expose: true });
    if (product.uom === "chain" && fields.products.some(line => String(line.productId) === productId && line.packetsPerChain !== product.packetsPerChain)) {
      throw Object.assign(new Error(`${product.name}: the chain size changed. Refresh the catalogue and review your order.`), { status: 409, expose: true });
    }
    if (minimumPackets > 0 && fields.products?.some(line =>
      String(line.productId) === productId && normalizeUnit(line.uom) !== normalizeUnit(product.uom))) {
      throw Object.assign(new Error(`${product.name}: the selling unit changed. Refresh the catalogue and review your order.`), { status: 409, expose: true });
    }
    if (quantity < minimum) throw Object.assign(new Error(`${product.name}: minimum order is ${minimum} ${product.uom} for this store category.`), { status: 400, expose: true });
    trustedLines.push({ productId, name: product.name, uom: product.uom, packetsPerChain: product.packetsPerChain, quantity });
  }
  assertAggregateMinimum(minimumPackets, trustedLines);
  for (const { productId, quantity, name } of trustedLines) {
    const taken = await Product.findOneAndUpdate({ _id: productId, status: "ACTIVE", blockedStoreTypes: { $ne: storeType }, stock: { $gte: quantity } }, { $inc: { stock: -quantity } }, { new: true, session });
    if (!taken) throw Object.assign(new Error(`Not enough stock for ${name}. Refresh the catalogue and retry.`), { status: 400, expose: true });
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

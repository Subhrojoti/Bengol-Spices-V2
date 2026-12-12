import { notifyAgentRates } from "../services/rateNotification.service.js";
import mongoose from "mongoose";
import Product from "../models/Product.js";
import WarehouseStock from "../models/WarehouseStock.js";
import TeamRate from "../models/TeamRate.js";
import Order from "../models/Order.js";
import Return from "../models/Return.js";
import AgentSalesLocation from "../models/AgentSalesLocation.js";
import AdminAudit from "../models/AdminAudit.js";
import { actorOf, hash } from "../services/adminManagement.service.js";
import { CHAIN_PRICE_FIELDS } from "../utils/chainPricing.js";
import { CATEGORY_MINIMUM_FIELDS } from "../utils/orderMinimums.js";
import { TIER_FIELDS } from "../utils/pricing.js";
import { normalizeUnit } from "../utils/uom.js";

const minimumFields = ["minOrderQty", ...Object.values(CATEGORY_MINIMUM_FIELDS)];
const terminalOrders = ["DELIVERED", "CANCELLED"];
const terminalReturns = ["COMPLETED", "REFUND_PROCESSED", "CANCELLED"];
const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

function convertRates(source, fields, factor) {
  return Object.fromEntries(fields.map(field => {
    const value = source[field] ?? null;
    if (value === null) return [field, null];
    const paise = Math.round(value * 100);
    if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(paise * factor)
      || Math.abs(value * 100 - paise) > 0.000001) {
      refuse("A saved price cannot be converted exactly. Correct the packet price before converting.");
    }
    return [field, paise * factor / 100];
  }));
}

async function buildPreview(product, factor, pricingUnit, session = null) {
  if (!product) refuse("Product not found.", 404);
  if (normalizeUnit(product.uom) !== "packet") refuse("Only existing Packet products can be converted.", 409);
  if (await TeamRate.exists({ product: product._id }).session(session)) {
    refuse("Clear team rates before converting the product's selling unit.", 409);
  }
  if (await WarehouseStock.exists({ product: product._id, $or: [{ available: { $gt: 0 } }, { reserved: { $gt: 0 } }] }).session(session)) {
    refuse("Reconcile named-warehouse stock before changing this product’s unit.", 409);
  }
  if (!Number.isSafeInteger(product.stock) || product.stock < 0) refuse("Correct the stock to a whole number of packets first.");
  const remaining = product.stock % factor;
  if (remaining) refuse(`${product.stock} packets cannot be packed into chains of ${factor} without leaving ${remaining} loose packet(s). Choose a size that divides the stock exactly.`);

  const productLines = { $or: [
    { productId: product._id },
    { productId: null, $or: [{ sku: product.sku }, { name: product.name }] },
  ] };
  const orderProduct = { products: { $elemMatch: productLines } };
  if (await Order.exists({ ...orderProduct, status: { $nin: terminalOrders } }).session(session)) {
    refuse("Finish or cancel unfinished orders containing this product before converting.", 409);
  }
  const pendingReturns = { status: { $nin: terminalReturns } };
  if (await Return.exists({ ...pendingReturns, items: { $elemMatch: productLines } }).session(session)) {
    refuse("Resolve pending returns for this product before converting.", 409);
  }
  // Older return records cover the complete order and store no item snapshots.
  const legacyReturns = await Return.distinct("orderId", { ...pendingReturns, "items.0": { $exists: false } }).session(session);
  if (legacyReturns.length && await Order.exists({ ...orderProduct, orderId: { $in: legacyReturns } }).session(session)) {
    refuse("Resolve pending returns for this product before converting.", 409);
  }

  const minimums = {};
  for (const field of minimumFields) {
    const packets = product[field] ?? (field === "minOrderQty" ? 1 : null);
    if (packets !== null && (!Number.isFinite(packets) || packets < 1 || packets > Number.MAX_SAFE_INTEGER)) {
      refuse("Correct the saved minimum quantities before converting.");
    }
    minimums[field] = packets === null ? null : Math.ceil(packets / factor);
    if (minimums[field] !== null && !Number.isSafeInteger(minimums[field] * factor)) {
      refuse("The converted minimum is too large. Correct the saved minimum before converting.");
    }
  }
  const prices = convertRates(product, CHAIN_PRICE_FIELDS, factor);
  const locations = await AgentSalesLocation.find({ "priceOverrides.productId": product._id })
    .select("agentId state priceOverrides").sort({ _id: 1 }).session(session).lean();
  const tierFields = Object.values(TIER_FIELDS);
  const locationPrices = locations.flatMap(location => location.priceOverrides
    .filter(override => String(override.productId) === String(product._id))
    .map(override => ({
      id: String(location._id), agentId: location.agentId, state: location.state,
      before: convertRates(override, tierFields, 1), after: convertRates(override, tierFields, factor),
    })));
  if (new Set(locationPrices.map(row => row.id)).size !== locationPrices.length) {
    refuse("A territory has duplicate overrides for this product. Correct the location prices first.");
  }
  return {
    productId: String(product._id), sku: product.sku, packetsPerChain: factor,
    before: {
      uom: "packet", stock: product.stock, prices: convertRates(product, CHAIN_PRICE_FIELDS, 1),
      minimums: Object.fromEntries(minimumFields.map(field => [field, product[field] ?? (field === "minOrderQty" ? 1 : null)])),
    },
    after: { uom: "chain", pricingUnit, stock: product.stock / factor, prices, minimums },
    locationPrices,
  };
}

function handle(work) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const { productId } = req.params;
      const { packetsPerChain, pricingUnit } = req.body || {};
      if (!mongoose.isValidObjectId(productId)) refuse("Product not found.", 404);
      if (!Number.isSafeInteger(packetsPerChain) || packetsPerChain < 1) refuse("Enter a positive whole number of packets per chain.");
      if (!["packet", "chain"].includes(pricingUnit)) refuse("Choose how prices should be displayed.");
      return res.json({ success: true, ...await work(productId, packetsPerChain, pricingUnit, req) });
    } catch (error) {
      if (!error.status) console.error("PACKET TO CHAIN ERROR:", error);
      return res.status(error.status || 500).json({ success: false,
        message: error.status ? error.message : "Could not convert the product. Refresh and review its current details." });
    }
  };
}

export const previewPacketToChain = handle(async (id, factor, mode) => {
  const preview = await buildPreview(await Product.findById(id).lean(), factor, mode);
  return { preview, reviewToken: hash(preview) };
});

export const convertPacketToChain = handle(async (id, factor, mode, req) => {
  const { reviewToken, confirmed } = req.body;
  if (confirmed !== true || typeof reviewToken !== "string" || !/^[a-f0-9]{64}$/.test(reviewToken)) {
    refuse("Review and confirm the stock, prices and minimum quantities before converting.");
  }
  const actor = actorOf(req.user);
  const requestId = `packet-to-chain:${id}:${reviewToken}`;
  return mongoose.connection.transaction(async session => {
    const receipt = await AdminAudit.findOne({ requestId }).session(session).lean();
    if (receipt) {
      if (receipt.details?.packetsPerChain !== factor || receipt.details?.after?.pricingUnit !== mode) {
        refuse("The conversion details differ from the reviewed request.", 409);
      }
      return { message: "Product already converted", productId: id };
    }
    const product = await Product.findById(id).session(session);
    const preview = await buildPreview(product, factor, mode, session);
    if (hash(preview) !== reviewToken) refuse("Stock, prices or minimum quantities changed. Load a fresh preview and review it before saving.", 409);
    const { after } = preview;
    Object.assign(product, after.prices, after.minimums, {
      uom: after.uom, stock: after.stock, pricingUnit: mode, packetsPerChain: factor, packetToChainConvertedAt: new Date(),
    });
    await product.save({ session });
    await notifyAgentRates(product.name + ": pack pricing has changed. Review the new chain rate in your catalogue.", session);
    for (const row of preview.locationPrices) {
      await AgentSalesLocation.updateOne({ _id: row.id, "priceOverrides.productId": product._id },
        { $set: Object.fromEntries(Object.entries(row.after).map(([field, amount]) => [`priceOverrides.$.${field}`, amount])) }, { session });
    }
    await AdminAudit.create([{ requestId, requestHash: reviewToken, action: "CONVERT_PACKET_TO_CHAIN",
      actor, outcome: "COMPLETED", details: preview }], { session });
    return { message: "Product converted to Chain", productId: id };
  });
});

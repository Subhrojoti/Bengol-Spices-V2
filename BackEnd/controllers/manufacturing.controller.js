import mongoose from "mongoose";
import { ManufacturingMovement, RawMaterial } from "../models/Manufacturing.js";
import Order from "../models/Order.js";
import Product from "../models/Product.js";
import { actorOf, runAdminOperation } from "../services/adminManagement.service.js";
import { addMonths, dateKeyOf, dayRange, monthRange } from "../utils/salesTarget.js";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

const handle = handler => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const result = await handler(req);
    return res.status(req.method === "POST" ? 201 : 200).json(result);
  } catch (error) {
    if (!error.status && error.code !== 11000) console.error("Manufacturing request failed", error);
    return res.status(error.status || (error.code === 11000 ? 409 : 500)).json({
      message: error.status ? error.message : error.code === 11000 ? "A material with this name already exists." : "Manufacturing request failed. Try again.",
    });
  }
};

const cleanText = (value, length, label) => {
  if (typeof value !== "string" || !value.trim() || value.trim().length > length) fail(400, `Enter a valid ${label}.`);
  return value.trim();
};
const scaled = (value, scale, minimum, label) => {
  const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  // Validate decimal places before conversion, including sub-paise and fractional packet input.
  if (raw.length > 40) fail(400, `Enter a valid ${label}.`);
  const digits = Math.log10(scale);
  const [whole, decimals = ""] = raw.split(".");
  const fraction = decimals.replace(/0+$/, "");
  const rounded = Number(whole) * scale + Number(fraction.padEnd(digits, "0"));
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || fraction.length > digits ||
      !Number.isSafeInteger(rounded) || rounded < minimum || rounded > 1_000_000_000) {
    fail(400, `Enter a valid ${label}.`);
  }
  return rounded;
};
const objectId = value => {
  if (typeof value !== "string" || !mongoose.isObjectIdOrHexString(value)) fail(400, "Select a valid item.");
  return value.toLowerCase();
};

async function recordMovement(req, input, apply) {
  const requestId = req.body.requestId;
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) fail(400, "Invalid request identifier.");
  const actor = String(req.user.id ?? "ADMIN");
  const key = requestId.toLowerCase();
  const request = JSON.stringify(input);
  const replay = existing => {
    if (existing.request !== request) fail(409, "This request was already used. Refresh before recording another entry.");
    return { id: existing._id };
  };
  try {
    return await mongoose.connection.transaction(async session => {
      const existing = await ManufacturingMovement.findById(key).select("+request").session(session).lean();
      if (existing) return replay(existing);
      const entry = await apply(session);
      await ManufacturingMovement.create([{ ...entry, _id: key, actor, request }], { session });
      return { id: key };
    });
  } catch (error) {
    if (error.code === 11000) {
      const existing = await ManufacturingMovement.findById(key).select("+request").lean();
      if (existing) return replay(existing);
    }
    throw error;
  }
}

function periodRange(period) {
  const today = dateKeyOf(new Date());
  const month = today.slice(0, 7);
  if (period === "today") return dayRange(today);
  if (period === "previous-month") return monthRange(addMonths(month, -1));
  if (period === undefined || period === "this-month") return monthRange(month);
  fail(400, "Choose a valid report period.");
}

async function history(req, filter) {
  const { start, end } = periodRange(req.query.period);
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) fail(400, "Invalid history page.");
  const query = { ...filter, createdAt: { $gte: start, $lt: end } };
  const pageSize = 25;
  const [entries, total, totals] = await Promise.all([
    ManufacturingMovement.find(query).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    ManufacturingMovement.countDocuments(query),
    filter.kind === "PRODUCTION" ? ManufacturingMovement.aggregate([
      { $match: query },
      { $group: { _id: "$unit", quantity: { $sum: "$quantity" } } },
      { $sort: { _id: 1 } },
    ]) : [],
  ]);
  return { entries, page, pageSize, total, totals };
}

export const listMaterials = handle(async () => ({
  materials: await RawMaterial.find().select("-nameKey").sort({ nameKey: 1 }).lean(),
}));
function materialDetails(body) {
  const name = cleanText(body.name, 100, "material name").replace(/\s+/g, " ");
  const { unit } = body;
  if (!["kg", "g", "L", "pieces"].includes(unit)) fail(400, "Select a material unit.");
  const reorderMilli = scaled(body.reorderLevel, 1000, 0, "low-stock threshold (up to 3 decimal places)");
  return { name, nameKey: name.normalize("NFKC").toLowerCase(), unit, reorderMilli };
}

export const createMaterial = handle(req => RawMaterial.create(materialDetails(req.body ?? {})));

function convertBalance({ balanceMilli, unit }, nextUnit) {
  if (unit === nextUnit || balanceMilli === 0) return balanceMilli;
  if (unit === "kg" && nextUnit === "g") {
    const grams = balanceMilli * 1000;
    if (!Number.isSafeInteger(grams)) fail(409, "Stock is too large to convert safely.");
    return grams;
  }
  if (unit === "g" && nextUnit === "kg") {
    if (balanceMilli % 1000) fail(409, "Keep grams until stock is a whole number of grams. Kilograms support three decimal places.");
    return balanceMilli / 1000;
  }
  fail(409, "This unit change requires zero stock. Only kg and g can be converted with stock on hand.");
}

export const updateMaterial = handle(async req => {
  const itemId = objectId(req.params.materialId);
  const body = req.body ?? {};
  const details = materialDetails(body);
  const { expectedUpdatedAt, requestId } = body;
  if (typeof expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    fail(400, "Refresh the raw materials before editing.");
  }
  const actor = actorOf(req.user);
  return runAdminOperation({
    requestId, action: "EDIT_RAW_MATERIAL", actor, input: { itemId, ...details, expectedUpdatedAt, actorId: actor.id },
    work: async session => {
      const material = await RawMaterial.findById(itemId).session(session);
      if (!material) fail(404, "Raw material was not found.");
      if (+material.updatedAt !== Date.parse(expectedUpdatedAt)) fail(409, "Stock or details changed. Refresh and review the material again.");
      const previous = material.toObject();
      const balanceMilli = convertBalance(material, details.unit);
      if (material.unit !== details.unit || material.name !== details.name) material.detailsVersion += 1;
      material.set({ ...details, balanceMilli });
      await material.save({ session });
      return { details: { previous, updated: material.toObject() }, result: { success: true, itemId } };
    },
  });
});
export const updateMaterialThreshold = handle(async req => {
  const reorderMilli = scaled(req.body?.reorderLevel, 1000, 0, "low-stock threshold (up to 3 decimal places)");
  // Older forms cannot identify which stock unit they displayed.
  const material = await RawMaterial.findOneAndUpdate({ _id: objectId(req.params.materialId), detailsVersion: { $in: [0, null] } },
    { reorderMilli }, { returnDocument: "after" }).lean();
  if (!material) fail(409, "Refresh the page to edit the current material details.");
  return material;
});
export const materialHistory = handle(req => history(req, { kind: { $in: ["PURCHASE", "USAGE"] } }));
export const changeMaterialStock = handle(async req => {
  const itemId = objectId(req.params.materialId);
  const body = req.body ?? {};
  const { kind } = body;
  if (!["PURCHASE", "USAGE"].includes(kind)) fail(400, "Choose Purchase or Usage.");
  const quantityMilli = scaled(body.quantity, 1000, 1, "quantity (up to 3 decimal places)");
  const unitCostPaise = kind === "PURCHASE" ? scaled(body.unitCost, 100, 0, "purchase price per unit") : undefined;
  const note = body.note ? cleanText(body.note, 200, "note") : undefined;
  const detailsVersion = body.detailsVersion ?? 0;
  if (!Number.isSafeInteger(detailsVersion) || detailsVersion < 0) fail(400, "Invalid material version.");
  const movement = { itemId, kind, quantityMilli, unitCostPaise, note };
  if (detailsVersion) movement.detailsVersion = detailsVersion;
  return recordMovement(req, movement, async session => {
    const material = await RawMaterial.findById(itemId).session(session);
    if (!material) fail(404, "Raw material was not found.");
    if (material.detailsVersion !== detailsVersion) fail(409, "Material details changed. Refresh and check the unit and quantity before recording.");
    const purchase = kind === "PURCHASE";
    const balanceMilli = material.balanceMilli + (purchase ? quantityMilli : -quantityMilli);
    if (balanceMilli < 0) fail(409, "Usage exceeds available raw material stock.");
    if (!Number.isSafeInteger(balanceMilli)) fail(409, "The stock balance is too large.");
    material.balanceMilli = balanceMilli;
    await material.save({ session });
    return { kind, itemId, name: material.name, unit: material.unit, quantity: quantityMilli / 1000, balance: balanceMilli / 1000,
      unitCostPaise, totalCostPaise: purchase ? Number((BigInt(quantityMilli) * BigInt(unitCostPaise) + 500n) / 1000n) : undefined, note };
  });
});

export const productionHistory = handle(req => history(req, { kind: "PRODUCTION" }));
export const recordProduction = handle(async req => {
  const body = req.body ?? {};
  const itemId = objectId(body.productId);
  const unit = cleanText(body.unit, 40, "stock unit");
  const packetsPerChain = unit === "chain" ? scaled(body.packetsPerChain, 1, 1, "packets per chain") : undefined;
  const scale = ["packet", "chain"].includes(unit) ? 1 : 1000;
  const quantity = scaled(body.quantity, scale, 1, scale === 1 ? "whole number of stock units" : "quantity (up to 3 decimal places)") / scale;
  const mrpPaise = scaled(body.mrp, 100, 1, "batch MRP (up to 2 decimal places)");
  const batchNumber = cleanText(body.batchNumber, 80, "batch number");
  return recordMovement(req, { itemId, unit, packetsPerChain, quantity, mrpPaise, batchNumber }, async session => {
    const product = await Product.findById(itemId).session(session).lean();
    if (!product) fail(404, "Product was not found.");
    if (product.uom !== unit || (unit === "chain" && product.packetsPerChain !== packetsPerChain)) {
      fail(409, "The product’s stock unit changed. Refresh before recording this batch.");
    }
    const balance = product.stock + quantity;
    if (!Number.isFinite(balance) || balance > Number.MAX_SAFE_INTEGER) fail(409, "The stock balance is too large.");
    await Product.updateOne({ _id: itemId }, { $inc: { stock: quantity } }, { session });
    return { kind: "PRODUCTION", itemId, name: product.name, sku: product.sku, packSize: product.packSize,
      unit, packetsPerChain, quantity, balance, batchNumber, mrpPaise };
  });
});

export const productionDashboard = handle(async () => {
  const now = new Date();
  const since = new Date(+dayRange(dateKeyOf(now)).start - 29 * 86_400_000);
  const [products, demand] = await Promise.all([
    Product.find().select("name sku packSize uom packetsPerChain stock status variantBlocked").sort({ name: 1, sku: 1 }).lean(),
    Order.aggregate([
      { $match: { createdAt: { $gte: since, $lte: now }, status: { $ne: "CANCELLED" } } },
      { $unwind: "$products" },
      { $group: { _id: { productId: "$products.productId", unit: "$products.uom", packetsPerChain: "$products.packetsPerChain" },
        quantity: { $sum: "$products.quantity" } } },
    ]),
  ]);
  const byUnit = new Map(demand.map(({ _id, quantity }) =>
    [`${_id.productId}:${_id.unit}:${_id.packetsPerChain ?? ""}`, quantity]));
  const priority = products
    .filter(product => product.status !== "INACTIVE" && !product.variantBlocked)
    .flatMap(product => {
      const recentDemand = byUnit.get(`${product._id}:${product.uom}:${product.uom === "chain" ? product.packetsPerChain ?? "" : ""}`) ?? 0;
      return recentDemand > 0 ? [{ ...product, recentDemand, coverageDays: product.stock * 30 / recentDemand }] : [];
    })
    .sort((a, b) => a.coverageDays - b.coverageDays || b.recentDemand - a.recentDemand || a.sku.localeCompare(b.sku));
  return { products, priority };
});

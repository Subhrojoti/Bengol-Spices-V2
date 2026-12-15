import Agent from "../models/Agent.js";
import Product from "../models/Product.js";
import { CATEGORY_MINIMUM_FIELDS, effectiveMinimum } from "../utils/orderMinimums.js";
import { blockedForStore } from "../utils/productAvailability.js";
import { effectivePrice, STORE_TYPES, TIER_FIELDS } from "../utils/pricing.js";
import { refuse } from "./adminManagement.service.js";
import { hasStockForMinimum } from "./storeCatalogue.service.js";
import { mergeRates, teamRateLayers, teamStock } from "./teamScope.service.js";

const PAGE_SIZE = 24;
const DETAILS = "name title sku packSize variantGroupId category images.front.url uom pricingUnit packetsPerChain";
const RATE_FIELDS = Object.values(TIER_FIELDS).join(" ");
const MINIMUM_FIELDS = Object.values(CATEGORY_MINIMUM_FIELDS).join(" ");

function availabilityFor(product, type, minimum, price) {
  if (product.variantBlocked) return "VARIANT_BLOCKED";
  if (blockedForStore(product, type)) return "BLOCKED";
  if (price == null) return "PRICE_UNAVAILABLE";
  if (product.stock <= 0) return "OUT_OF_STOCK";
  return hasStockForMinimum(product, minimum) ? "AVAILABLE" : "BELOW_MINIMUM";
}

export async function readTeamCatalogue(warehouseId, { agentId = "", q = "", page: rawPage = "1" }) {
  const requestedPage = Number(rawPage);
  if (typeof rawPage !== "string" || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(requestedPage) || requestedPage < 1 || requestedPage > 10_000) {
    refuse("Choose a valid catalogue page.");
  }
  if (typeof q !== "string" || q.length > 100) refuse("Enter a search term of up to 100 characters.");
  if (typeof agentId !== "string" || agentId.length > 80) refuse("Choose an active agent assigned to this team.");
  const term = q.trim();
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const filter = { status: "ACTIVE", ...(term && { $or: ["name", "title", "sku", "packSize", "category"].map(key => ({ [key]: pattern })) }) };
  const [agents, total] = await Promise.all([
    Agent.find({ warehouseId, status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] } })
      .select("agentId name -_id").sort({ name: 1, agentId: 1 }).lean(),
    Product.countDocuments(filter),
  ]);
  if (agentId && !agents.some(agent => agent.agentId === agentId)) refuse("Choose an active agent assigned to this team.");
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, pages);
  const rows = await Product.find(filter).select(`${DETAILS} price discountPrice minOrderQty ${RATE_FIELDS} ${MINIMUM_FIELDS} variantBlocked blockedStoreTypes`)
    .sort({ name: 1, packSize: 1, _id: 1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean();
  const [products, layers] = await Promise.all([teamStock(warehouseId, rows), teamRateLayers(warehouseId, agentId, { productIds: rows.map(row => row._id) })]);
  const overrides = mergeRates(layers.team, layers.individual);
  return { success: true, agents, total, page, pages, pageSize: PAGE_SIZE, products: products.map(product => {
    const { _id, name, title, sku, packSize, variantGroupId, category, images, uom, pricingUnit, packetsPerChain, stock } = product;
    const key = String(_id);
    const storeTypes = Object.fromEntries(STORE_TYPES.map(type => {
      const { price, source } = effectivePrice(product, type, overrides.get(key));
      const minOrderQty = effectiveMinimum(product, type);
      const rateSource = source === "location" ? (layers.individual.get(key)?.[TIER_FIELDS[type]] > 0 ? "AGENT" : "TEAM") : source && "DEFAULT";
      return [type, { sellingPrice: price, rateSource, minOrderQty, availability: availabilityFor(product, type, minOrderQty, price) }];
    }));
    return { _id, name, title, sku, packSize, variantGroupId, category, imageUrl: images?.front?.url, uom, pricingUnit, packetsPerChain, stock, storeTypes };
  }) };
}

import { notifyAgentRates } from "../services/rateNotification.service.js";
import mongoose from "mongoose";
import AgentSalesLocation from "../models/AgentSalesLocation.js";
import { coverageForState, normalizeSalesState } from "../utils/salesLocation.js";
import Product from "../models/Product.js";
import WarehouseStock from "../models/WarehouseStock.js";
import TeamRate from "../models/TeamRate.js";
import { mergeRates, teamRates, teamStock } from "../services/teamScope.service.js";
import Order from "../models/Order.js";
import { readProductCategory } from "./productCategory.controller.js";
import cloudinary from "../config/cloudinary.js";
import { UNITS, isKnownUnit, normalizeUnit } from "../utils/uom.js";
import { sanitizeDescription } from "../utils/sanitizeHtml.js";
import { publicMessage } from "../utils/publicError.js";
import { CATEGORY_MINIMUM_FIELDS, parseCategoryMinimums } from "../utils/orderMinimums.js";
import { CHAIN_PRICE_FIELDS, readChainProduct } from "../utils/chainPricing.js";
import { blockedForStore, orderableProducts, productPackName, productRestrictions } from "../utils/productAvailability.js";
import { effectiveMinimum } from "../utils/orderMinimums.js";
import { effectivePrice, STORE_TYPES, TIER_FIELDS } from "../utils/pricing.js";
import { hasStockForMinimum, readAvailableProducts } from "../services/storeCatalogue.service.js";
import { assertUniqueVariants, readNewVariants, readPackSize, readVariant, variantFields, variantWriteMessage } from "../utils/productVariants.js";
import { actorOf, refuse, runAdminOperation } from "../services/adminManagement.service.js";

/* What the catalogue shows.

   The retailer, wholesaler, distributor and HoReCa prices are the company's trade
   terms. They used to be sent to anyone who asked this address, signed in
   or not, so a competitor could read the whole price list with one request.
   The agent app and the web panel always send their login with the
   request, so they receive everything exactly as before; a caller with no
   login gets the range and the listed prices, without the trade tiers. */
const PUBLIC_FIELDS =
  "name title packSize variantGroupId description category uom packetsPerChain pricingUnit price discountPrice images gstPercentage minOrderQty";
const TRADE_FIELDS = "retailerPrice wholesalerPrice distributorPrice horecaPrice";

function previewPricing(product, storeType) {
  const sellingPrice = effectivePrice(product, storeType).price;
  // The Agent catalogue can display a saved zero while ordering falls back
  // to a positive default. Include both when they differ.
  const agentDisplayPrice = product[TIER_FIELDS[storeType]] ?? product.discountPrice ?? product.price ?? 0;
  return {
    sellingPrice,
    minOrderQty: effectiveMinimum(product, storeType),
    ...(agentDisplayPrice !== sellingPrice && { agentDisplayPrice }),
  };
}

export const getCataloguePreview = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const { storeType } = req.query;
  if (storeType !== undefined && !STORE_TYPES.includes(storeType)) {
    return res.status(400).json({ success: false, message: "Select a valid store type." });
  }
  try {
    const details = "name title packSize variantGroupId sku category images.front.url uom packetsPerChain pricingUnit";
    const fields = `${details} price discountPrice`;
    const sort = { name: 1, _id: 1 };
    const products = storeType
      ? await readAvailableProducts(storeType, `${fields} ${TIER_FIELDS[storeType]}`, sort)
      : await Product.find({ ...orderableProducts, stock: { $gt: 0 } })
        .select(`${fields} ${TRADE_FIELDS} blockedStoreTypes stock minOrderQty ${Object.values(CATEGORY_MINIMUM_FIELDS).join(" ")}`)
        .sort(sort).lean();
    const rows = [];
    for (const product of products) {
      const row = {
        _id: product._id, name: product.name, title: product.title, sku: product.sku, packSize: product.packSize,
        ...(product.variantGroupId && { variantGroupId: product.variantGroupId }),
        category: product.category?.trim() || "", imageUrl: product.images?.front?.url,
        uom: product.uom, packetsPerChain: product.packetsPerChain, pricingUnit: product.pricingUnit,
      };
      if (storeType) {
        rows.push({ ...row, ...previewPricing(product, storeType) });
        continue;
      }
      const storeTypes = Object.fromEntries(STORE_TYPES.map(type => {
        const pricing = previewPricing(product, type);
        const availability = blockedForStore(product, type) ? "BLOCKED"
          : hasStockForMinimum(product, pricing.minOrderQty) ? "AVAILABLE" : "BELOW_MINIMUM";
        return [type, { ...pricing, availability }];
      }));
      if (Object.values(storeTypes).some(tier => tier.availability === "AVAILABLE")) {
        rows.push({ ...row, storeTypes });
      }
    }
    return res.json({ success: true, ...(storeType && { storeType }), products: rows });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load the catalogue preview." });
  }
};

const catalogueFields = (req) =>
  req.user ? `${PUBLIC_FIELDS} ${TRADE_FIELDS}` : PUBLIC_FIELDS;

// Agent reference catalogue: includes unavailable categories and out-of-stock
// products for price comparison, never used as an order authorization decision.
export const getAgentCatalogue = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const rowsOfProducts = await Product.find(orderableProducts)
      .select(`${PUBLIC_FIELDS} ${TRADE_FIELDS} sku stock blockedStoreTypes ${Object.values(CATEGORY_MINIMUM_FIELDS).join(" ")}`)
      .sort({ name: 1, _id: 1 }).lean();
    const [products, teamPrices] = await Promise.all([
      teamStock(req.user.warehouseId, rowsOfProducts),
      teamRates(req.user.warehouseId, req.user.agentId),
    ]);
    const locations = await AgentSalesLocation.find({ agentId: req.user.agentId }).select("state pincodes priceOverrides").sort({ state: 1, _id: 1 }).lean();
    const territories = new Map();
    for (const state of new Set(locations.map(row => normalizeSalesState(row.state)))) {
      const matches = coverageForState(locations, state);
      if (!matches.some(row => row.pincodes?.length)) continue;
      territories.set(state, mergeRates(new Map((matches[0].priceOverrides || []).map(entry => [String(entry.productId), entry])), teamPrices));
    }
    const rows = products.map(product => {
      const pricesFor = override => Object.fromEntries(STORE_TYPES.map(type => [type, effectivePrice(product, type, override).price]));
      const territoryPrices = Array.from(territories, ([state, overrides]) => ({ state, prices: pricesFor(overrides.get(String(product._id))) }));
      return {
        ...product, blockedStoreTypes: product.blockedStoreTypes || [],
        defaultOrderPrices: territoryPrices[0]?.prices ?? pricesFor(teamPrices.get(String(product._id))),
        territoryPrices,
        minimumOrderQuantities: Object.fromEntries(Object.keys(CATEGORY_MINIMUM_FIELDS).map(type => [type, effectiveMinimum(product, type)])),
      };
    });
    return res.json({ success: true, products: rows });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load the product catalogue" });
  }
};

/**
 * An optional price coming off a multipart form: absent, null or blank all
 * mean "not set", never zero.
 */
const toOptionalPrice = (value) => {
  if (value === undefined || value === null) return null;
  if (String(value).trim() === "") return null;

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/* The unit a product is sold by is one of a fixed few words (see
   utils/uom.js). It used to be saved exactly as sent, so a request made by
   hand could store anything, and every screen that prints "per <unit>"
   would print it. Throws with a message the panel shows. */
const readUnit = (value) => {
  const unit = normalizeUnit(value);

  if (!isKnownUnit(unit)) {
    throw new Error(`Unit of measure must be one of: ${UNITS.join(", ")}`);
  }

  return unit;
};

const destroyImage = async (publicId) => {
  if (!publicId) return;
  await cloudinary.uploader
    .destroy(publicId)
    .catch((error) => console.error("PRODUCT IMAGE CLEANUP FAILED:", error));
};

const destroyUnsharedImages = async (...publicIds) => {
  for (const publicId of new Set(publicIds.filter(Boolean))) {
    try {
      if (!await Product.exists({ $or: [{ "images.front.publicId": publicId }, { "images.back.publicId": publicId }] })) {
        await destroyImage(publicId);
      }
    } catch (error) {
      console.error("PRODUCT IMAGE REFERENCE CHECK FAILED:", error);
    }
  }
};

/* Fields an edit may change. Everything else (images, createdBy, _id…) used
   to be writable too, straight from the form body. */
const EDITABLE_FIELDS = [
  "name",
  "title",
  "packSize",
  "description",
  "brand",
  "sku",
  "uom",
  "price",
  "discountPrice",
  "retailerPrice",
  "wholesalerPrice",
  "distributorPrice",
  "horecaPrice",
  "gstPercentage",
  "stock",
  "minOrderQty",
  "status",
];

const categoryMinimums = (req, product) => {
  if (req.user?.role !== "ADMIN" && !(req.user?.role === "EMPLOYEE" && req.user.permissions?.canManageProducts === true) && Object.values(CATEGORY_MINIMUM_FIELDS).some(key => req.body[key] !== undefined)) {
    throw new Error("Product management permission is required to change category minimum quantities");
  }
  return parseCategoryMinimums(req.body, product);
};

export const createProduct = async (req, res) => {
  let frontPublicId = null;
  let backPublicId = null;

  try {
    const {
      name,
      title,
      description,
      category,
      sku,
      uom,
      price,
      discountPrice,
      gstPercentage,
      stock,
      minOrderQty,
      certificates,
      // ✅ NEW: Tiered pricing fields (all optional)
      retailerPrice,
      wholesalerPrice,
      distributorPrice,
      horecaPrice,
    } = req.body;

    // Taken first, so an upload of only one image is still cleaned up below
    frontPublicId = req.files?.frontImage?.[0]?.filename ?? null;
    backPublicId = req.files?.backImage?.[0]?.filename ?? null;

    if (!frontPublicId || !backPublicId) {
      throw new Error("Both front and back images are required");
    }

    // 🔥 FIX: trim before the duplicate check — same whitespace-bypass
    // class of bug already fixed for phone/email elsewhere. Without this,
    // " SKU123" and "SKU123" would be treated as different values.
    const trimmedSku = sku?.trim();

    const exists = await Product.findOne({ sku: trimmedSku });
    if (exists) {
      throw new Error("Product with this SKU already exists");
    }

    const input = {
      ...productRestrictions(req),
      ...categoryMinimums(req),
      name,
      title,
      packSize: req.body.packSize,
      // Only the formatting the editor offers is kept (utils/sanitizeHtml.js)
      description: sanitizeDescription(description),
      category: await readProductCategory(category),
      sku: trimmedSku,
      uom: readUnit(uom),
      price,
      discountPrice,
      gstPercentage,
      stock,
      minOrderQty,
      certificates: certificates ? certificates.split(",") : [],

      // Tiered prices are optional and must stay null when not supplied.
      // 🔥 FIX: this checked only for undefined, but multipart/form-data
      // sends an untouched field as an empty string. Number("") is 0, so
      // leaving a tier blank silently priced the product at ₹0 for that
      // store category — and the order controller treats a set tier price
      // as authoritative, so it would have been charged.
      retailerPrice: toOptionalPrice(retailerPrice),
      wholesalerPrice: toOptionalPrice(wholesalerPrice),
      distributorPrice: toOptionalPrice(distributorPrice),
      horecaPrice: toOptionalPrice(horecaPrice),
      ...readChainProduct(req.body),

      images: {
        front: {
          url: req.files.frontImage[0].path,
          publicId: req.files.frontImage[0].filename,
        },
        back: {
          url: req.files.backImage[0].path,
          publicId: req.files.backImage[0].filename,
        },
      },
      createdBy: req.user.role,
    };
    let products;
    if (req.body.variants !== undefined) {
      const first = readVariant(Object.fromEntries(variantFields.filter(key => req.body[key] !== undefined)
        .map(key => [key, req.body[key]])), req.user);
      const variants = [first, ...readNewVariants(req.body.variants, req.user)];
      assertUniqueVariants(variants);
      const variantGroupId = new mongoose.Types.ObjectId();
      const { name, title, description, category, certificates, images, createdBy } = input;
      const shared = { name, title, description, category, certificates, images, createdBy, variantGroupId };
      await Product.init();
      products = await mongoose.connection.transaction(session => Product.create(variants.map(variant => ({
        ...shared, ...variant, gstPercentage: variant.gstPercentage ?? first.gstPercentage,
      })), { session, ordered: true }));
    } else {
      products = [await Product.create(input)];
    }

    return res.status(201).json({
      success: true,
      message: "Product created successfully",
      productId: products[0]._id,
      ...(products.length > 1 && { productIds: products.map(product => product._id) }),
    });
  } catch (error) {
    // 🔥 CLEANUP CLOUDINARY FILES (a failed clean-up must not hide the reason)
    await destroyImage(frontPublicId);
    await destroyImage(backPublicId);

    return res.status(400).json({
      success: false,
      message: variantWriteMessage(error) ?? publicMessage(error, "The product could not be created. Check the details and try again."),
    });
  }
};

// Get All Products For Admin and Allowed Employees
export const getAllProductsInternal = async (req, res) => {
  try {
    const products = await Product.find().sort({ createdAt: -1 });

    return res.json({
      success: true,
      count: products.length,
      products,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch products",
    });
  }
};

// Admin and AllowedEmployee — get single product by ID
export const getProductById = async (req, res) => {
  try {
    const { productId } = req.params;

    // A malformed id used to reach the database and answer 500
    const product = mongoose.isValidObjectId(productId)
      ? await Product.findById(productId)
      : null;

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.json({
      success: true,
      product,
      ...(product.variantGroupId && { variants: await Product.find({ variantGroupId: product.variantGroupId })
        .select("packSize sku status variantBlocked").sort({ createdAt: 1, _id: 1 }).lean() }),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch product",
    });
  }
};

export const addProductVariants = async (req, res) => {
  const { productId } = req.params;
  try {
    if (!mongoose.isObjectIdOrHexString(productId)) refuse("Product not found.", 404);
    const additions = readNewVariants(req.body?.variants, req.user);
    assertUniqueVariants(additions);
    await Product.init();
    const result = await mongoose.connection.transaction(async session => {
      // Serialize with the source SKU's edit/delete before using its images and classification.
      const product = await Product.findOneAndUpdate({ _id: productId }, { $inc: { catalogueWriteVersion: 1 } },
        { session, timestamps: false, returnDocument: "after" }).lean();
      if (!product) refuse("Product not found.", 404);
      const variantGroupId = product.variantGroupId ?? product._id;
      if (!product.variantGroupId) {
        const current = readPackSize(product.packSize || req.body.currentPackSize);
        assertUniqueVariants([{ ...current, sku: product.sku }, ...additions]);
        await Product.updateOne({ _id: product._id }, { $set: { ...current, variantGroupId } }, { session });
      }
      const { name, title, description, category, brand, certificates, images, gstPercentage } = product;
      const created = await Product.create(additions.map(variant => ({ name, title, description, category, brand,
        certificates, images, variantGroupId, createdBy: req.user.role, ...variant,
        gstPercentage: variant.gstPercentage ?? gstPercentage })), { session, ordered: true });
      return { success: true, productIds: created.map(row => row._id) };
    });
    return res.status(201).json(result);
  } catch (error) {
    return res.status(error.status || (error.code === 11000 ? 409 : 400)).json({ success: false,
      message: variantWriteMessage(error) ?? publicMessage(error, "Could not add the variants. Refresh and try again.") });
  }
};

export const setProductVariantAvailability = async (req, res) => {
  const { productId } = req.params;
  const { blocked, requestId } = req.body || {};
  try {
    if (!mongoose.isObjectIdOrHexString(productId)) refuse("Product not found.", 404);
    if (typeof blocked !== "boolean") refuse("Choose whether to block or unblock this variant.");
    const result = await runAdminOperation({ requestId, action: "SET_PRODUCT_VARIANT_AVAILABILITY", actor: actorOf(req.user),
      input: { productId, blocked }, work: async session => {
        const before = await Product.findOneAndUpdate({ _id: productId }, { $set: { variantBlocked: blocked } },
          { session, returnDocument: "before" }).select("sku packSize variantBlocked").lean();
        if (!before) refuse("Product not found.", 404);
        return { result: { success: true, blocked }, details: { productId, sku: before.sku, packSize: before.packSize,
          previousBlocked: before.variantBlocked === true, blocked } };
      } });
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not change availability." });
  }
};

export const updateProduct = async (req, res) => {
  let newFrontId = req.files?.frontImage?.[0]?.filename || null;
  let newBackId = req.files?.backImage?.[0]?.filename || null;
  let imagesCommitted = false;
  // 🔥 FIX: these track the OLD images so they can be destroyed only
  // after product.save() succeeds — previously the old images were
  // destroyed immediately, before save() ran. If save() then threw (e.g.
  // a bad numeric field), the DB was left referencing images that were
  // already gone, while the newly-uploaded replacement sat orphaned in
  // Cloudinary (newFrontId/newBackId were declared but never actually
  // assigned, so the catch block's cleanup could never run either).
  let oldFrontId = null;
  let oldBackId = null;

  try {
    const { productId } = req.params;

    const persist = async (session = null) => {
      const product = await Product.findById(productId).session(session);
      if (!product) {
        throw new Error("Product not found");
      }
      const savedUnit = product.uom;
      const dimensionalFields = ["stock", "minOrderQty", ...Object.values(CATEGORY_MINIMUM_FIELDS), ...CHAIN_PRICE_FIELDS];
      if ((req.body.previousUom !== undefined && normalizeUnit(req.body.previousUom) !== normalizeUnit(savedUnit))
        || (product.packetToChainConvertedAt && req.body.previousUom !== "chain" && dimensionalFields.some(field => req.body[field] !== undefined))) {
        throw new Error("The product unit changed or needs confirmation. Refresh the product before editing quantities or prices.");
      }
      // Guard ordinary writes racing a conversion even when they loaded Packet first.
      product.$where = { uom: savedUnit, variantGroupId: product.variantGroupId ?? null };

      const chainFields = readChainProduct(req.body, product);
      const changesUnit = req.body.uom !== undefined && normalizeUnit(req.body.uom) !== normalizeUnit(savedUnit);
      const changesChainSize = savedUnit === "chain" && chainFields.packetsPerChain !== product.packetsPerChain;
      if ((changesUnit || changesChainSize || (req.body.pricingUnit !== undefined && chainFields.pricingUnit !== product.pricingUnit)) &&
        await TeamRate.exists({ product: product._id }).session(session)) {
        throw new Error("Clear the team rates before changing this product's selling unit, chain size or pricing unit.");
      }
      if ((changesUnit || changesChainSize) && await WarehouseStock.exists({ product: product._id,
        $or: [{ available: { $gt: 0 } }, { reserved: { $gt: 0 } }] }).session(session)) {
        throw new Error("Reconcile named-warehouse stock before changing this product’s selling unit or chain size.");
      }
      if (req.body.category !== undefined) {
        product.category = await readProductCategory(req.body.category, product.category, session);
      }
      if (req.body.previousPacketsPerChain !== undefined && Number(req.body.previousPacketsPerChain) !== product.packetsPerChain) {
        throw new Error("The chain size changed. Refresh the product and try again.");
      }
      if (product.uom === "chain" && chainFields.packetsPerChain !== product.packetsPerChain) {
        if (req.body.previousPacketsPerChain === undefined || Number(req.body.previousPacketsPerChain) !== product.packetsPerChain) {
          throw new Error("The chain size changed or needs confirmation. Refresh the product and try again.");
        }
        const unfinished = await Order.exists({
          status: { $nin: ["DELIVERED", "CANCELLED"] },
          "products.productId": product._id,
        }).session(session);
        if (unfinished) throw new Error("Finish or cancel all unfinished orders containing this product before changing packets per chain. You can create a separate SKU for a different pack size needed now.");
      }

      // FRONT IMAGE UPDATE
      if (req.files?.frontImage) {
        newFrontId = req.files.frontImage[0].filename;
        oldFrontId = product.images.front.publicId;
        product.images.front = {
          url: req.files.frontImage[0].path,
          publicId: newFrontId,
        };
      }

      // BACK IMAGE UPDATE
      if (req.files?.backImage) {
        newBackId = req.files.backImage[0].filename;
        oldBackId = product.images.back.publicId;
        product.images.back = {
          url: req.files.backImage[0].path,
          publicId: newBackId,
        };
      }

      // Update all scalar fields dynamically
      // ✅ Tiered pricing fields (retailerPrice, wholesalerPrice, distributorPrice)
      //    are handled naturally here since they're in req.body
      //    We just make sure to parse them as Numbers since multipart sends strings
      const numericFields = [
        "price",
        "discountPrice",
        "retailerPrice",
        "wholesalerPrice",
        "distributorPrice",
        "horecaPrice",
        "gstPercentage",
        "stock",
        "minOrderQty",
      ];

      /* 🔥 FIX: stock sent with an edit was written as an absolute number. The
         edit form sends the stock it showed when it was opened, so saving any
         change (a new description, a price) put back units that orders had
         taken in the meantime, and those units were sold twice. When the form
         also sends previousStock, the difference is applied to the current
         stock instead, and an unchanged stock is left alone. */
      let stockAdjustment = null;

      if (req.body.stock !== undefined && req.body.previousStock !== undefined) {
        const next = Number(req.body.stock);
        const previous = Number(req.body.previousStock);

        if (!Number.isFinite(next) || !Number.isFinite(previous) || next < 0) {
          throw new Error("Stock must be a number of 0 or more");
        }

        stockAdjustment = next - previous;
      }

      EDITABLE_FIELDS.forEach((key) => {
        if (req.body[key] === undefined) return;
        if (key === "stock" && stockAdjustment !== null) return; // applied below

        if (numericFields.includes(key)) {
          // ✅ Safely parse numeric fields — avoids string storage from multipart
          product[key] = req.body[key] !== "" ? Number(req.body[key]) : null;
        } else if (key === "description") {
          product.description = sanitizeDescription(req.body.description);
        } else if (key === "uom") {
          /* A product saved long ago with some other unit can still be edited
             without touching it; only a change has to be a known unit. */
          const unit = normalizeUnit(req.body.uom);
          if (unit !== normalizeUnit(product.uom)) product.uom = readUnit(unit);
        } else {
          product[key] = req.body[key];
        }
      });

      if (req.body.certificates) {
        product.certificates = req.body.certificates.split(",");
      }

      Object.assign(product, chainFields, categoryMinimums(req, product), productRestrictions(req));
      if (product.variantGroupId) {
        if (req.body.packSize !== undefined) Object.assign(product, readPackSize(req.body.packSize));
        if (req.body.price !== undefined && !(product.price > 0)) throw new Error("Enter a positive base price for the variant.");
        if (req.body.stock !== undefined && product.uom === "packet" && !Number.isSafeInteger(Number(req.body.stock))) {
          throw new Error("Packet stock must be a whole number.");
        }
      }
      const shared = product.variantGroupId && Object.fromEntries(["name", "category"].filter(key => product.isModified(key))
        .map(key => [key, product[key]]));
      const ratesChanged = CHAIN_PRICE_FIELDS.some(key => product.isModified(key));
      await product.save({ session });
      if (shared && Object.keys(shared).length) await Product.updateMany({ variantGroupId: product.variantGroupId, _id: { $ne: product._id } }, { $set: shared }, { session });
      if (ratesChanged) await notifyAgentRates(productPackName(product) + ": prices have changed. Open your catalogue for the current rates.", session);
      if (!session) imagesCommitted = true;

      if (stockAdjustment) {
        const adjusted = await Product.updateOne(
          { _id: product._id, uom: product.uom },
          { $inc: { stock: stockAdjustment } },
          { session },
        );
        if (!adjusted.matchedCount) throw new Error("The product unit changed. Refresh before changing stock.");
        // Orders may have taken more than the reduction left; never below zero
        await Product.updateOne(
          { _id: product._id, uom: product.uom, stock: { $lt: 0 } },
          { $set: { stock: 0 } },
          { session },
        );
      }

    };
    if ([...CHAIN_PRICE_FIELDS, "packetsPerChain", "uom", "pricingUnit", "name", "category", "packSize"].some(key => req.body[key] !== undefined)) {
      await mongoose.connection.transaction(persist);
    } else {
      await persist();
    }
    imagesCommitted = true;

    // Only clean up old images after the database work commits.
    await destroyUnsharedImages(oldFrontId, oldBackId);

    return res.json({
      success: true,
      message: "Product updated successfully",
    });
  } catch (error) {
    // Cleanup newly uploaded images on error (old images were never
    // touched in this path, so the product's existing data stays valid)
    if (!imagesCommitted) {
      await destroyImage(newFrontId);
      await destroyImage(newBackId);
    }

    return res.status(400).json({
      success: false,
      // Changing the SKU to one already in use answered with the raw
      // "E11000 duplicate key" database error
      message: variantWriteMessage(error) ?? publicMessage(error, "The product could not be updated. Refresh and try again."),
    });
  }
};

// Delete Product
export const deleteProduct = async (req, res) => {
  try {
    const { productId } = req.params;

    const product = mongoose.isValidObjectId(productId)
      ? await Product.findById(productId)
      : null;
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }
    const remove = async session => {
      const deleted = await Product.deleteOne({ _id: product._id, variantGroupId: null }, { session });
      if (!deleted.deletedCount) refuse("Use Block variant to remove this size from ordering and retain its stock and history.", 409);
    };

    // 🔥 FIX: delete the DB record FIRST, then clean up Cloudinary images.
    // Previously the images were destroyed before deleteOne() ran — if
    // that delete then failed, the product stayed visible with
    // permanently broken image links. Now, worst case on failure is an
    // orphaned Cloudinary file (wasted storage), not a broken product
    // still shown to users.
    const stockedWarehouse = { product: product._id, $or: [{ available: { $gt: 0 } }, { reserved: { $gt: 0 } }] };
    if (process.env.WAREHOUSE_INVENTORY_ENABLED === "true") {
      await mongoose.connection.transaction(async session => {
        if (await WarehouseStock.exists(stockedWarehouse).session(session)) throw Object.assign(new Error("Reconcile warehouse stock before deleting this product."), { status: 409 });
        await remove(session);
      });
    } else {
      if (await WarehouseStock.exists(stockedWarehouse)) return res.status(409).json({ success: false, message: "Reconcile warehouse stock before deleting this product." });
      await remove();
    }

    // The product is already gone; a failed image clean-up is only logged
    await destroyUnsharedImages(product.images?.front?.publicId, product.images?.back?.publicId);

    return res.json({
      success: true,
      message: "Product deleted successfully",
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Failed to delete product",
    });
  }
};

// ✅ All public products for agents/users
// Now includes tiered pricing fields so agent can display correct price per store type
export const getAllPublicProducts = async (req, res) => {
  try {
    // Keep the public showcase unchanged; an authenticated agent's ordering
    // catalogue must not offer products with no available inventory.
    if (req.user?.role === "AGENT") res.setHeader("Cache-Control", "no-store");
    const products = await Product.find({ ...orderableProducts, ...(req.user?.role === "AGENT" && { stock: { $gt: 0 } }) })
      .select(catalogueFields(req))
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      count: products.length,
      products,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch products",
    });
  }
};

// ✅ Single public product — also includes tiered pricing
export const getSinglePublicProduct = async (req, res) => {
  try {
    const { productId } = req.params;

    // A malformed id used to reach the database and answer 500
    const product = mongoose.isValidObjectId(productId)
      ? await Product.findOne({
          _id: productId,
          ...orderableProducts,
        }).select(catalogueFields(req))
      : null;

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.json({
      success: true,
      product,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch product",
    });
  }
};

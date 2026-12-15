import crypto from "crypto";
import Store from "../models/store.js";
import cloudinary from "../config/cloudinary.js";
import AgentTargetProgress from "../models/AgentTargetProgress.js";
import AgentSalesLocation from "../models/AgentSalesLocation.js";
import Counter from "../models/Counter.js";
import { readAvailableProducts } from "../services/storeCatalogue.service.js";
import { findManagedStore, managedStoreFilter } from "../services/storeAccess.service.js";
import { updateTargetProgress } from "../services/target.service.js";
import { publicMessage } from "../utils/publicError.js";
import { coverageForState, normalizePincode, normalizeSalesState } from "../utils/salesLocation.js";
import { effectiveMinimum } from "../utils/orderMinimums.js";
import { readGstNumber, registrationGps } from "../utils/storeDetails.js";
import { withStorePhoneLock } from "../services/storePhone.service.js";

import {
  STORE_TYPES,
  applyLocationPrices,
  effectivePrice,
  getLocationOverrides,
} from "../utils/pricing.js";

// Agent-owned registration choices. Never expose another agent's coverage,
// assignment audit or price overrides through the registration form.
export const getMySalesCoverage = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (typeof req.user.agentId !== "string" || !req.user.agentId.trim()) {
    return res.status(401).json({ success: false, message: "Agent identity missing" });
  }
  try {
    const locations = await AgentSalesLocation.find({ agentId: req.user.agentId })
      .select("state city pincodes -_id").sort({ state: 1, city: 1 }).lean();
    return res.json({ success: true, locations });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load your assigned coverage" });
  }
};
// The same fields the public catalogue exposes
const CATALOGUE_FIELDS =
  "name title packSize variantGroupId sku description category uom packetsPerChain pricingUnit price discountPrice retailerPrice wholesalerPrice distributorPrice horecaPrice images gstPercentage";

/**
 * THE CATALOGUE AS ONE STORE SEES IT (Agent, own store only)
 *
 * The public catalogue carries the default prices. This returns the same
 * products with the territory's location prices applied, so the apps show
 * exactly what the server will charge when the order is placed. Field names
 * match the public catalogue; `effectivePrice` is the single price for this
 * store's type and `priceSource` says where it came from.
 */
export const getStoreCatalog = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { consumerId } = req.params;

    const store = await findManagedStore(consumerId, req.user.agentId)
      .select("consumerId storeName storeType address.state address.pincode")
      .lean();

    if (!store) {
      return res.status(404).json({
        success: false,
        message: "Store not found",
      });
    }

    const [products, overrides] = await Promise.all([
      readAvailableProducts(store.storeType, CATALOGUE_FIELDS, { createdAt: -1 }, req.user.warehouseId),
      getLocationOverrides(req.user.agentId, store.address?.state, store.address?.pincode ?? ""),
    ]);

    // Existing clients need no update: unavailable products never enter their
    // picker. Transactional reservation still rechecks stale/concurrent carts.
    const priced = products.flatMap((product) => {
      const override = overrides.get(String(product._id));
      const { fromLocation, ...tierPrices } = applyLocationPrices(
        product,
        override,
      );
      const { price, source } = effectivePrice(
        product,
        store.storeType,
        override,
      );
      if (price == null) return [];

      return [{
        ...product,
        category: product.category ?? "", // Older ordering clients search this as a string.
        ...tierPrices,
        // Compute from the original product floor before replacing minOrderQty
        // with this store's minimum for compatibility with existing clients.
        minimumOrderQuantities: Object.fromEntries(
          STORE_TYPES.map(type => [type, effectiveMinimum(product, type)]),
        ),
        minOrderQty: effectiveMinimum(product, store.storeType),
        effectivePrice: price,
        priceSource: source,
        locationPricing: fromLocation,
      }];
    });

    return res.json({
      success: true,
      count: priced.length,
      store: {
        consumerId: store.consumerId,
        storeName: store.storeName,
        storeType: store.storeType,
        state: store.address?.state,
      },
      products: priced,
    });
  } catch (error) {
    if (error.expose) return res.status(error.status).json({ success: false, message: error.message });
    console.error("GET STORE CATALOG ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch products for this store",
    });
  }
};

//Store Creation - POST /api/stores
export const createStore = async (req, res) => {
  /* The delivery code is a credential, not just an identifier: the store
     owner reads it out at handover and the delivery partner types it in to
     confirm the order really arrived. Math.random is a predictable
     generator - its internal state can be recovered from a handful of
     outputs - so a partner who legitimately sees a few codes could work
     out other stores codes and confirm deliveries that never happened.
     crypto.randomInt draws on the same source as the other credentials
     here. The format is unchanged: six digits, 100000 to 999999. */
  const generateDeliveryCode = async () => {
    let code;
    let exists = true;

    while (exists) {
      code = String(crypto.randomInt(100000, 1000000));
      exists = await Store.findOne({ deliveryCode: code });
    }

    return code;
  };

  // Multer has already uploaded the photo, even if address/type validation fails.
  let uploadedImageId = req.file?.filename || null;

  try {
    const {
      storeName,
      ownerName,
      phone,
      state,
      city,
      street,
      pincode,
      latitude,
      longitude,
      storeType,
    } = req.body;

    if (
      !storeName ||
      !ownerName ||
      !phone ||
      !state ||
      !city ||
      !street ||
      !pincode ||
      latitude === undefined ||
      longitude === undefined ||
      !storeType
    ) {
      throw new Error("All fields including complete address are required");
    }

    /* Checked here, with words an agent can act on. An unknown type used to
       get as far as saving the store, which used up a consumer ID and
       answered with the database's own validation text. */
    const cleanStoreType = String(storeType).trim().toUpperCase();

    if (!STORE_TYPES.includes(cleanStoreType)) {
      throw new Error(
        "Store type must be Retailer, Wholesaler, Distributor or HoReCa",
      );
    }

    if (!req.file) {
      throw new Error("Store image is required");
    }

    uploadedImageId = req.file.filename;

    // 🔥 FIX: validate the captured GPS coordinate is a real, usable
    // location — not missing/garbage text (Number("abc") === NaN would
    // otherwise silently get stored), and not the (0,0) "Null Island"
    // value a device can send when it fails to get an actual GPS fix.
    const lat = Number(latitude);
    const lng = Number(longitude);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      (lat === 0 && lng === 0)
    ) {
      throw new Error(
        "A valid store location is required. Please enable location access on your device and try again.",
      );
    }

    // Rough bounding box for India — this business only operates within
    // India (see GSTIN/registered office/pincode format used elsewhere),
    // so a coordinate outside it almost always means location access
    // failed and a default/fallback value slipped through instead.
    if (lat < 6 || lat > 38 || lng < 68 || lng > 98) {
      throw new Error(
        "Store location looks incorrect (outside India). Please make sure location access is granted and try again.",
      );
    }

    // Stored trimmed, so compared trimmed: " 9831431018" slipped past the
    // duplicate check and then failed the unique index with a raw error,
    // and a stray space in state or pincode failed the location check below.
    const cleanPhone = String(phone).trim();
    const cleanState = normalizeSalesState(state);
    const cleanPincode = normalizePincode(pincode);
    if (!/^[0-9]{6}$/.test(cleanPincode)) {
      throw new Error("Pincode must be exactly 6 digits");
    }

    const exists = await Store.findOne({ phone: cleanPhone });
    if (exists) {
      throw new Error("Store already registered with this phone");
    }

    // GPS describes a position, not a unique shop. Separate stores can share
    // the same reported coordinates, including stores in one building/market.
    // Keep the phone duplicate check above and save the captured GPS unchanged.

    // ✅ CHECK AGENT LOCATION PERMISSION
    const agentId = req.user.agentId;

    const locations = await AgentSalesLocation.find({ agentId }).select("state pincodes").lean();
    const assignedLocations = coverageForState(locations, cleanState);

    if (!assignedLocations || assignedLocations.length === 0) {
      throw new Error(locations.length
        ? "State does not match your assigned coverage. Check the state spelling or ask admin to review Assign Location."
        : "No sales coverage is assigned to your account. Ask admin to assign your pincodes in Assign Location.");
    }

    const allowedPincodes = assignedLocations.flatMap((loc) =>
      (loc.pincodes || []).map(normalizePincode),
    );

    if (!allowedPincodes.includes(cleanPincode)) {
      throw new Error(`Pincode ${cleanPincode} is not assigned to your account in ${cleanState}. Ask admin to review Assign Location.`);
    }

    // 🔑 ✅ SAFE consumerId generation using Counter. Taken only once every
    // check has passed; it used to run first, so each refused attempt used
    // up a consumer ID and left a gap in the sequence.
    const year = new Date().getFullYear();

    const counter = await Counter.findByIdAndUpdate(
      `store-${year}`, // unique key per year
      { $inc: { seq: 1 } },
      { new: true, upsert: true },
    );

    const consumerId = `CS${year}-${String(counter.seq).padStart(4, "0")}`;

    const deliveryCode = await generateDeliveryCode();

    const gstNumber = readGstNumber(req.body.gstNumber);
    const gps = registrationGps(req.body);
    const store = await withStorePhoneLock(cleanPhone, async () => {
      if (await Store.exists({ phone: cleanPhone })) throw new Error("A store with this phone number is already registered");
      return Store.create({
      consumerId,
      deliveryCode,
      storeName: storeName.trim(),
      ownerName: ownerName.trim(),
      phone: cleanPhone,
      gstNumber,
      address: {
        state: cleanState,
        city: city.trim(),
        street: street.trim(),
        pincode: cleanPincode,
      },
      location: {
        ...gps,
        latitude: lat,
        longitude: lng,
      },
      storeType: cleanStoreType,
      registeredBy: req.user.agentId,
      currentAgentId: req.user.agentId,
      image: {
        url: req.file.path,
        publicId: req.file.filename,
      },
      status: "ACTIVE",
    });
    });
    // A persisted store now owns this photo; later failures must not delete it.
    uploadedImageId = null;

    await updateTargetProgress({
      workspaceId: req.user.warehouseId ?? null,
      agentId: req.user.agentId,
      type: "STORE_CREATION",
      value: 1,
    });
    return res.status(201).json({
      success: true,
      message: "Store registered successfully",
      consumerId: store.consumerId,
      deliveryCode: store.deliveryCode,
    });
  } catch (error) {
    if (uploadedImageId) {
      // A failed clean-up must not replace the real reason with a 500
      await cloudinary.uploader
        .destroy(uploadedImageId)
        .catch((cleanupError) =>
          console.error("STORE IMAGE CLEANUP FAILED:", cleanupError),
        );
    }

    const fallback = "The store could not be registered. Please check the details and try again.";
    const message = publicMessage(error, fallback);
    // Not one of this form's own refusals: worth a line in the log
    if (message === fallback) console.error("CREATE STORE ERROR:", error);

    return res.status(400).json({
      success: false,
      message,
    });
  }
};

// GET STORES REGISTERED BY LOGGED-IN AGENT
export const getMyStores = async (req, res) => {
  try {
    // 🔒 agentId comes from JWT
    const agentId = req.user.agentId;

    if (!agentId) {
      return res.status(401).json({
        success: false,
        message: "Agent identity missing in token",
      });
    }

    if (req.query.view === "registration-check") {
      const phone = req.query.phone;
      if (typeof phone !== "string" || !/^\d{10}$/.test(phone)) {
        return res.status(400).json({ success: false, message: "Enter a valid store phone number" });
      }
      res.setHeader("Cache-Control", "no-store");
      const stores = await Store.find({ ...managedStoreFilter(agentId), registeredBy: agentId, phone })
        .select("storeName phone").limit(10).lean();
      return res.json({ success: true, count: stores.length, stores });
    }

    const stores = await Store.find(managedStoreFilter(agentId)).sort({
      createdAt: -1,
    });

    return res.json({
      success: true,
      count: stores.length,
      stores,
    });
  } catch (error) {
    console.error("GET MY STORES ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch stores",
    });
  }
};

/**
 * LIST ALL STORES (Admin / Employee who can see all orders)
 *
 * Orders only embed a flattened delivery address — store name, owner, phone
 * and location — with no link back to the store record, so the admin panel
 * had no way to show a store's photo or type beside its orders.
 */
export const getAllStores = async (req, res) => {
  try {
    const stores = await Store.find()
      .select(
        "consumerId storeName ownerName phone address storeType image status registeredBy currentAgentId createdAt",
      )
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      count: stores.length,
      stores,
    });
  } catch (error) {
    console.error("GET ALL STORES ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch stores",
    });
  }
};

import express from "express";
import {
  addProductVariants,
  createProduct,
  getAgentCatalogue,
  getCataloguePreview,
  deleteProduct,
  getAllProductsInternal,
  getAllPublicProducts,
  getProductById,
  getSinglePublicProduct,
  setProductVariantAvailability,
  updateProduct,
} from "../controllers/product.controller.js";
import { optionalAuth, protect } from "../middleware/auth.js";
import { upload } from "../middleware/upload.js";
import { checkPermission } from "../middleware/permission.js";
import { isAdmin, isAgent } from "../middleware/role.js";
import { createProductCategory, listProductCategories } from "../controllers/productCategory.controller.js";
import { convertPacketToChain, previewPacketToChain } from "../controllers/productConversion.controller.js";
import * as manufacturing from "../controllers/manufacturing.controller.js";

const router = express.Router();
const factory = express.Router();
factory.use(protect, checkPermission("canManageManufacturing"));
factory.get("/dashboard", manufacturing.productionDashboard);
factory.get("/production", manufacturing.productionHistory);
factory.post("/production", manufacturing.recordProduction);
factory.get("/materials", manufacturing.listMaterials);
factory.post("/materials", manufacturing.createMaterial);
factory.get("/materials/history", manufacturing.materialHistory);
factory.patch("/materials/:materialId", manufacturing.updateMaterial);
factory.patch("/materials/:materialId/threshold", manufacturing.updateMaterialThreshold);
factory.post("/materials/:materialId/movements", manufacturing.changeMaterialStock);
router.use("/manufacturing", factory);
router.get("/agent/catalogue", protect, isAgent, getAgentCatalogue);
router.get("/catalogue-preview", protect, checkPermission("canViewCatalogue"), getCataloguePreview);
router.get("/categories", protect, checkPermission("canManageProducts"), listProductCategories);
router.post("/categories", protect, isAdmin, createProductCategory);
router.post("/:productId/packet-to-chain/preview", protect, checkPermission("canManageProducts"), previewPacketToChain);
router.post("/:productId/packet-to-chain", protect, checkPermission("canManageProducts"), convertPacketToChain);
router.post("/:productId/variants", protect, checkPermission("canManageProducts"), addProductVariants);
router.patch("/:productId/variant-availability", protect, checkPermission("canManageProducts"), setProductVariantAvailability);

router.post(
  "/create",
  protect,
  checkPermission("canManageProducts"),
  upload.fields([
    { name: "frontImage", maxCount: 1 },
    { name: "backImage", maxCount: 1 },
  ]),
  createProduct,
);
/* Reading the list is also open to whoever sets targets: a target's
   per-product commissions are chosen from it, and an employee allowed to
   set targets but not to manage products was refused here, leaving the
   commission picker empty. Changing a product still needs canManageProducts. */
router.get(
  "/all",
  protect,
  checkPermission(["canManageProducts", "canSetTargets"]),
  getAllProductsInternal,
);

router.get(
  "/single/:productId",
  protect,
  checkPermission("canManageProducts"),
  getProductById,
);
router.put(
  "/update/:productId",
  protect,
  checkPermission("canManageProducts"),
  upload.fields([
    { name: "frontImage", maxCount: 1 },
    { name: "backImage", maxCount: 1 },
  ]),
  updateProduct,
);

router.delete(
  "/delete/:productId",
  protect,
  checkPermission("canManageProducts"),
  deleteProduct,
);

//Public Route
// Open to everyone; trade prices are included only for a signed-in caller
router.get("/public/allProduct", optionalAuth, getAllPublicProducts);
router.get("/public/:productId", optionalAuth, getSinglePublicProduct);

export default router;

import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument } from "pdf-lib";
import { Writable } from "node:stream";
import mongoose from "mongoose";
import express from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Agent from "../models/Agent.js";
import { AgentDuty, AgentDutyPosition } from "../models/AgentDuty.js";
import Store from "../models/store.js";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import Return from "../models/Return.js";
import Invoice from "../models/Invoice.js";
import AdminAudit from "../models/AdminAudit.js";
import Employee from "../models/Employee.js";
import Product from "../models/Product.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import DispatchMapping from "../models/DispatchMapping.js";
import StoreChangeRequest from "../models/StoreChangeRequest.js";
import OrderModification from "../models/OrderModification.js";
import DeliveryEvent from "../models/DeliveryEvent.js";
import { createInitialOrderRecords } from "../services/initialOrder.service.js";
import { createInvoiceFromOrder } from "../services/invoice.service.js";
import { preflightInitialPayment } from "../services/orderPreflight.service.js";
import { readGstNumber, registrationGps } from "../utils/storeDetails.js";
import deliveryRoutes from "../routes/deliveryPartner.routes.js";
import deliveryQrWebhookRoutes from "../routes/deliveryQrWebhook.routes.js";
import { newOrderCredit, deliveredCredit } from "../utils/orderCredit.js";
import { effectiveMinimum, parseCategoryMinimums } from "../utils/orderMinimums.js";
import AgentSalesLocation from "../models/AgentSalesLocation.js";
import Counter from "../models/Counter.js";
import GatewayPayment from "../models/GatewayPayment.js";
import Notification from "../models/Notification.js";
import { razorpayInstance } from "../config/razorpay.js";
import { approveCashPayment, rejectCashPayment } from "../services/cashVerification.service.js";
import { withStoreLocks } from "../services/storeOperation.service.js";
import adminRoutes from "../routes/admin.routes.js";
import warehouseRoutes from "../routes/warehouse.routes.js";
import targetRoutes from "../routes/target.routes.js";
import WarehouseStock from "../models/WarehouseStock.js";
import Warehouse from "../models/Warehouse.js";
import WarehouseMembership from "../models/WarehouseMembership.js";
import Target from "../models/Target.js";
import AgentTargetProgress from "../models/AgentTargetProgress.js";
import AgentIncentiveLedger from "../models/AgentIncentiveLedger.js";
import { agentDashboardWindow } from "../utils/agentDashboardPeriods.js";
import orderRoutes from "../routes/order.routes.js";
import storeRoutes from "../routes/store.routes.js";
import returnRoutes from "../routes/return.routes.js";
import invoiceRoutes from "../routes/invoice.routes.js";
import incentiveRoutes from "../routes/incentive.routes.js";
import agentRoutes from "../routes/agent.routes.js";
import employeeRoutes from "../routes/employee.routes.js";
import productRoutes from "../routes/product.routes.js";
import notificationRoutes from "../routes/notification.routes.js";
import { applyAgent } from "../controllers/agent.controller.js";
import { agentLogin, employeeLogin } from "../controllers/auth.controller.js";
import { applyDuePayment, withLock } from "../services/payment.service.js";
import { getSalesOverview, salesRanges } from "../services/dashboardSales.service.js";
import { dashboardActivityRange, getDashboardActivity } from "../services/dashboardActivity.service.js";
import { productSales } from "../services/sales.service.js";
import { reapplyRejectedAgent } from "../services/agentApplication.service.js";
import cloudinary from "../config/cloudinary.js";
import { mediaAssetOf, assetIsReferenced } from "../services/mediaCleanup.service.js";
import { createStore } from "../controllers/store.controller.js";
import { createProduct, updateProduct } from "../controllers/product.controller.js";
import { getLocationOverrides } from "../utils/pricing.js";
import { guardPartnerAssignment } from "../services/deliveryPartnerActivity.service.js";
import { defaultTeamGrants } from "../services/teamScope.service.js";
import { eligibilityOf } from "../services/sales.service.js";

test("Admin creates categories, permitted employees assign them, and legacy products remain editable", async () => {
  const path = "/products/categories";
  const staff = await Employee.create({ employeeId: "CATEGORY-E", name: "Product editor", email: "category@test.invalid", password: "hash" });
  const employee = jwt.sign({ id: String(staff._id), role: "EMPLOYEE", employeeId: staff.employeeId }, process.env.JWT_SECRET);
  assert.equal((await fetch(`${origin}${path}`)).status, 401);
  assert.equal((await call(path, employee)).status, 403);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canManageProducts": true } });
  assert.deepEqual((await call(path, employee)).data.categories, ["Blended Spices", "Whole Spices", "Dry Fruits"]);
  assert.equal((await call(path, employee, "POST", { name: "Herbs" })).status, 403);
  assert.equal((await call(path, admin(), "POST", { name: "  Dried   Herbs " })).status, 201);
  assert.equal((await call(path, admin(), "POST", { name: "dried herbs" })).status, 409);
  assert.equal((await call(path, admin(), "POST", { name: "WHOLE SPICES" })).status, 409);
  assert.equal((await call(path, admin(), "POST", { name: "Retailer" })).status, 400);
  assert.equal((await call(path, admin(), "POST", { name: " " })).status, 400);
  assert((await call(path, employee)).data.categories.includes("Dried Herbs"));
  const product = await Product.create({ name: "Legacy spice", title: "Variant 250g", sku: "CATEGORY-LEGACY", uom: "packet", price: 15, stock: 50,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const updatePath = `/products/update/${product._id}`;
  const agent = await person("CATEGORY-A"), store = await shop("CATEGORY-S", agent);
  const storeCatalogue = await call(`/agent/store/${store.consumerId}/products`, token(agent));
  assert.deepEqual(storeCatalogue.data.products.map(row => [row.category, row.effectivePrice, row.sku, row.title]),
    [["", 15, "CATEGORY-LEGACY", "Variant 250g"]]);
  assert.equal((await call(updatePath, employee, "PUT", { title: "Variant 250g revised" })).status, 200);
  assert.equal((await Product.findById(product._id)).category, undefined);
  assert.equal((await call(updatePath, employee, "PUT", { category: "Unknown category" })).status, 400);
  assert.equal((await call(updatePath, employee, "PUT", { category: "dried herbs" })).status, 200);
  const updated = await Product.findById(product._id);
  assert.deepEqual([updated.category, updated.price, updated.stock, updated.uom], ["Dried Herbs", 15, 50, "packet"]);
  assert.equal((await call(updatePath, token(agent), "PUT", { category: "Whole Spices" })).status, 403);
  const catalogue = await call("/products/agent/catalogue", token(agent));
  assert.deepEqual(catalogue.data.products.map(row => [row.category, row.sku]), [["Dried Herbs", "CATEGORY-LEGACY"]]);
});

test("product variants save atomically and existing SKUs can gain sizes without merging unrelated products", async t => {
  const destroyed = [], destroy = cloudinary.uploader.destroy;
  cloudinary.uploader.destroy = async id => { destroyed.push(id); };
  t.after(() => { cloudinary.uploader.destroy = destroy; });
  const upload = (name, sku, variants) => {
    const request = { body: { name, sku, variants: JSON.stringify(variants), title: name, category: "Blended Spices", packSize: "50 g",
      uom: "packet", price: "10" }, user: { role: "ADMIN" }, files: {
      frontImage: [{ path: "https://test.invalid/front", filename: `${sku}-front` }], backImage: [{ path: "https://test.invalid/back", filename: `${sku}-back` }],
    } };
    const result = { code: 200, body: null };
    return createProduct(request, { status(code) { result.code = code; return this; }, json(body) { result.body = body; } }).then(() => result);
  };
  const row = (packSize, sku, fields = {}) => ({ packSize, sku, uom: "packet", price: 20, ...fields });
  const result = await upload("Turmeric", "VAR-50", [row("100g", "VAR-100", { retailerPrice: 18, retailerMinOrderQty: 2 }),
    row("1 kg", "VAR-1KG", { uom: "chain", packetsPerChain: 4, pricingUnit: "packet", price: 31.25 })]);
  assert.equal(result.code, 201, JSON.stringify(result.body));
  const [firstId, secondId, thirdId] = result.body.productIds.map(String);
  const products = await Product.find({}).sort({ sku: 1 }).lean();
  assert.equal(new Set(products.map(p => String(p.variantGroupId))).size, 1);
  assert.deepEqual(products.map(p => [p.sku, p.price, p.stock]), [["VAR-100", 20, 0], ["VAR-1KG", 125, 0], ["VAR-50", 10, 0]]);
  assert.equal((await call(`/products/single/${firstId}`, admin())).data.variants.length, 3);
  assert.equal((await upload("Duplicate", "DISTINCT", [row("9 g", "UNUSED"), row("11g", "VAR-100")])).code, 400);
  assert.equal(await Product.countDocuments(), 3);
  assert.deepEqual(destroyed, ["DISTINCT-front", "DISTINCT-back"]);

  const update = (productId, body) => call(`/products/update/${productId}`, admin(), "PUT", body);
  assert.equal((await update(thirdId, { packSize: "100 g" })).status, 400);
  assert.equal((await update(secondId, { stock: 16, previousStock: 0 })).status, 400);
  assert.equal((await update(secondId, { name: "Turmeric powder", packSize: "110 g", retailerPrice: 21 })).status, 200);
  assert.deepEqual(await Product.distinct("name"), ["Turmeric powder"]);
  assert.equal((await Product.findById(firstId)).stock, 0);
  const revised = await Product.findById(secondId);
  assert.deepEqual([revised.packSize, revised.stock, revised.retailerPrice], ["110 g", 0, 21]);
  await updateProduct({ params: { productId: firstId }, body: {}, files: { frontImage: [{ path: "https://test.invalid/updated", filename: "updated-front" }] } },
    { status() { return this; }, json() {} });
  assert.equal((await Product.findById(secondId)).images.front.publicId, "VAR-50-front");
  assert(!destroyed.includes("VAR-50-front"));
  assert.equal((await call(`/products/delete/${firstId}`, admin(), "DELETE")).status, 409);

  const legacy = await Product.create({ name: "Turmeric powder", title: "Legacy", sku: "LEGACY-VAR", uom: "packet", price: 3, stock: 18,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const append = (variants, currentPackSize = "99 g") => call(`/products/${legacy.id}/variants`, admin(), "POST", { variants, currentPackSize });
  assert.equal((await append([row("99g", "SAME-SIZE")])).status, 400);
  assert.equal((await Product.findById(legacy.id)).variantGroupId, undefined);
  assert.equal((await append([row("250 g", "LEGACY-250")])).status, 201);
  assert.deepEqual([(await Product.findById(legacy.id)).packSize, (await Product.findById(legacy.id)).stock], ["99 g", 18]);
  const concurrent = await Promise.all([append([row("500g", "LEGACY-500A")]), append([row("500 g", "LEGACY-500B")])]);
  assert.deepEqual(concurrent.map(item => item.status).sort(), [201, 409]);
  assert.equal((await call(`/products/single/${legacy.id}`, admin())).data.variants.length, 3);
});

test("blocking a product variant stops new orders, keeps sibling rates and stock, and preserves saved invoices and sales", async t => {
  const storage = storageFixture(); t.after(() => storage.restore());
  const a = await person("VAR-A"), s = await shop("VAR-S", a);
  const employee = await Employee.create({ employeeId: "VAR-E", name: "Product manager", email: "variants@test.invalid", password: "hash" });
  const staff = jwt.sign({ id: employee.id, role: "EMPLOYEE", employeeId: employee.employeeId }, process.env.JWT_SECRET);
  const agent = token(a);
  const size = await Product.create({ name: "Haldi", title: "Turmeric", sku: "HAL-50", packSize: "50 g", uom: "packet", price: 10, stock: 40,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const append = auth => call(`/products/${size.id}/variants`, auth, "POST", { variants: [{ packSize: "100 g", sku: "HAL-100", uom: "packet", price: 17 }] });
  const setAvailability = (auth, blocked, requestId = id()) => call(`/products/${size.id}/variant-availability`, auth, "PATCH", { blocked, requestId });
  assert.equal((await append(agent)).status, 403);
  assert.equal((await setAvailability(staff, true)).status, 403);
  assert.equal((await setAvailability(admin(), "true")).status, 400);
  await Employee.updateOne({ _id: employee.id }, { $set: { "permissions.canManageProducts": true } });
  const appended = await append(staff);
  assert.equal(appended.status, 201, JSON.stringify(appended.data));
  const [sibling] = appended.data.productIds;
  assert.equal((await recordTestBatch(sibling, 60)).status, 201);
  const body = { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0,
    products: [{ productId: size.id, name: size.name, uom: "packet", quantity: 2, unitPrice: 10 },
      { productId: sibling, name: size.name, uom: "packet", quantity: 3, unitPrice: 17 }] };
  const place = changes => call("/agent/orders", agent, "POST", { ...body, requestId: id(), ...changes });
  const placed = await place();
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const { orderId } = placed.data;
  const blockId = id();
  assert.equal((await setAvailability(staff, true, blockId)).status, 200);
  assert.equal((await setAvailability(staff, true, blockId)).data.alreadyProcessed, true);
  assert.equal(await AdminAudit.countDocuments({ action: "SET_PRODUCT_VARIANT_AVAILABILITY", requestId: blockId }), 1);
  assert.deepEqual([(await Product.findById(size.id)).stock, (await Product.findById(sibling)).stock], [38, 57]);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await place()).status, 400);
  await assert.rejects(preflightInitialPayment({ agentId: a.agentId, payload: body, amount: 1 }), /no longer available/);
  await assert.rejects(createInitialOrderRecords({ fields: {}, stockLines: [{ productId: size.id, quantity: 1 }], storeType: "RETAILER", paymentMethod: "CASH" }), /no longer available/);
  for (const [url, auth] of [["/products/agent/catalogue", agent], ["/products/catalogue-preview", admin()],
    [`/agent/store/${s.consumerId}/products`, agent], ["/products/public/allProduct", agent]]) {
    assert.deepEqual((await call(url, auth)).data.products.map(product => product._id), [sibling]);
  }
  assert.equal((await call(`/products/public/${size.id}`, agent)).status, 404);
  const edit = `/agent/orders/mine/${orderId}/edit`;
  assert.deepEqual((await call(edit, agent)).data.restrictedProducts, [{ productId: size.id, name: "Haldi · 50 g" }]);
  await waitForStoreRelease(s.consumerId);
  const editAttempt = await call(edit, agent, "PUT", { expectedRevision: 0, clientRequestId: id(), expectedTotal: 71,
    products: body.products.map(({ productId, quantity }) => ({ productId, quantity })) });
  assert.equal(editAttempt.status, 400, JSON.stringify(editAttempt.data));
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`/agent/orders/${orderId}/confirm`, admin(), "PUT", { expectedRevision: 0 })).status, 200);
  const order = await Order.findOne({ orderId }).lean(), invoice = await Invoice.findOne({ orderId }).lean();
  assert.deepEqual(order.products.map(item => [item.name, item.unitPrice]), [["Haldi · 50 g", 10], ["Haldi · 100 g", 17]]);
  assert.deepEqual(invoice.items.map(item => item.name), order.products.map(item => item.name));
  const report = await call("/admin/analytics/product-sales", admin());
  assert.deepEqual(new Set(report.data.data.products.filter(item => item.orderValue > 0).map(item => item.name)), new Set(["Haldi · 50 g", "Haldi · 100 g"]));
  assert.equal((await setAvailability(admin(), false)).status, 200);
  assert.equal((await call("/products/agent/catalogue", agent)).data.products.length, 2);
  assert.deepEqual(await Invoice.findOne({ orderId }).lean(), invoice);
  assert.deepEqual(await Order.findOne({ orderId }).lean(), order);
});

test("a team's stock and catalogue rates are independent for sibling variants", async () => {
  const a = await person("VTEAM-A"), s = await shop("VTEAM-S", a);
  const lead = await Employee.create({ employeeId: "VTEAM-E", name: "Team lead", email: "vteam@test.invalid", password: "hash" });
  const staff = jwt.sign({ id: lead.id, role: "EMPLOYEE", employeeId: lead.employeeId }, process.env.JWT_SECRET);
  const team = await call("/api/warehouses/teams", admin(), "POST", { name: "Variants team", leaderId: lead.id, verifyCash: false, requestId: id() });
  assert.equal(team.status, 200, JSON.stringify(team.data));
  const root = `/api/warehouses/${team.data.warehouseId}`;
  assert.equal((await call(root + "/staff/AGENT/" + a.id, admin(), "PUT", { assigned: true, expectedRevision: 0, requestId: id(), permissions: {} })).status, 200);
  const size = await Product.create({ name: "Spice pack", title: "Variants", sku: "VTEAM-50", packSize: "50 g", uom: "packet", price: 10, stock: 40,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const add = await call(`/products/${size.id}/variants`, admin(), "POST", { variants: [{ packSize: "500 g", sku: "VTEAM-500", uom: "packet", price: 27 }] });
  assert.equal(add.status, 201);
  const [large] = add.data.productIds;
  assert.equal((await recordTestBatch(large, 22)).status, 201);
  for (const [productId, quantity, price] of [[size.id, 12, 13], [large, 6, 32]]) {
    const preview = await call(root + "/inventory/preview", admin(), "POST", { productId, kind: "ALLOCATE", quantity, reason: "Test variant stock" });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.equal((await call(root + "/inventory/confirm", admin(), "POST", { confirmationToken: preview.data.confirmationToken, requestId: id() })).status, 200);
    assert.equal((await call(root + "/rates/" + productId, staff, "PUT", { prices: { retailerPrice: price }, requestId: id() })).status, 200);
  }
  const rates = await call(root + "/rates?q=500%20g", staff);
  assert.deepEqual(rates.data.products.map(product => product._id), [large]);
  const agent = token(a), products = `/agent/store/${s.consumerId}/products`;
  const sorted = rows => rows.map(({ sku, stock, effectivePrice }) => [sku, stock, effectivePrice]).sort();
  assert.deepEqual(sorted((await call(products, agent)).data.products), [["VTEAM-50", 12, 13], ["VTEAM-500", 6, 32]]);
  assert.equal((await call(`/products/${large}/variant-availability`, staff, "PATCH", { blocked: true, requestId: id() })).status, 403);
  assert.equal((await call(`/products/${large}/variant-availability`, admin(), "PATCH", { blocked: true, requestId: id() })).status, 200);
  const inventory = await call(root + "/inventory?search=500%20g", staff);
  assert.deepEqual(inventory.data.items.map(item => [item._id, item.available, item.variantBlocked]), [[large, 6, true]]);
  const placed = await call("/agent/orders", agent, "POST", { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0, requestId: id(),
    products: [{ productId: size.id, name: size.name, quantity: 2, unitPrice: 13, uom: "packet" }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  assert.deepEqual(sorted((await call(products, agent)).data.products), [["VTEAM-50", 10, 13]]);
  assert.deepEqual([(await Product.findById(size.id)).stock, (await Product.findById(large)).stock], [28, 16]);
  await waitForStoreRelease(s.consumerId);
});

test("team rates reject stale drafts, retain blocked prices and limit individual quotes to the selected member", async () => {
  const warehouseId = "TM-0000000000000511";
  const leader = await Employee.create({ employeeId: "RATE-E", name: "Leader", email: "rate@test.invalid", password: "hash" });
  await Warehouse.create({ warehouseId, name: "Rate shop", teamLeader: leader.id });
  const auth = jwt.sign({ id: leader.id, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const a = await person("RATE-A", { warehouseId }), b = await person("RATE-B", { warehouseId });
  const product = await Product.create({ name: "Test spice", title: "Spice", sku: "RATE-SPICE", price: 10, uom: "packet", stock: 2,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const root = "/api/warehouses/" + warehouseId + "/rates";
  const read = async (agent = "") => (await call(root + "?q=RATE-SPICE&agentId=" + agent, auth)).data;
  const version = async agent => (await read(agent)).products[0].rateVersion;
  const write = (agentId, prices, expectedVersion, requestId = id()) => call(root + "/" + product.id, auth, "PUT",
    { agentId, prices, expectedVersion, requestId });
  const original = await version("");
  const initial = { retailerPrice: 15, horecaPrice: 18 };
  const key = id();
  assert.equal((await write("", initial, original, key)).status, 200);
  assert.equal((await write("", initial, original, key)).data.alreadyProcessed, true);
  assert.equal((await write("", { retailerPrice: 9 }, original)).status, 409);
  assert.equal((await write(a.agentId, { retailerPrice: 16 }, await version(a.agentId))).status, 200);
  assert.equal((await write(b.agentId, { retailerPrice: 17 }, await version(b.agentId))).status, 200);
  assert.deepEqual((await read()).rates.map(row => row.agentId), [""]);
  assert.deepEqual((await read(a.agentId)).rates.map(row => row.agentId).sort(), ["", a.agentId]);
  const beforeBlock = await version("");
  await Product.updateOne({ _id: product._id }, { blockedStoreTypes: ["HORECA"] });
  assert.equal((await write("", { retailerPrice: 20 }, beforeBlock)).status, 409);
  assert.equal((await write("", { retailerPrice: 20 }, await version(""))).status, 200);
  const frozen = await version(a.agentId);
  await Product.updateOne({ _id: product._id }, { blockedStoreTypes: [] });
  assert.deepEqual((await read()).rates[0].prices, { retailerPrice: 20, horecaPrice: 18 });
  assert.equal((await write(a.agentId, { retailerPrice: 33 }, frozen)).status, 409);
  const prior = await version(a.agentId);
  await Agent.updateOne({ _id: a._id }, { accessStatus: "DEACTIVATED" });
  assert.equal((await write(a.agentId, { retailerPrice: 34 }, prior)).status, 404);
  assert.equal((await call(root + "?agentId=" + a.agentId, auth)).status, 400);
});

test("team catalogue quotes current scoped rates, variant availability and the same rate used in checkout", async () => {
  const salesAgent = await person("TCAT-AGENT"), otherAgent = await person("TCAT-OTHER");
  const store = await shop("TCAT-STORE", salesAgent);
  const leader = await Employee.create({ employeeId: "TCAT-E", name: "Catalogue leader", email: "tcat@test.invalid", password: "hash" });
  const outsider = await Employee.create({ employeeId: "TCAT-X", name: "Other leader", email: "tcat-x@test.invalid", password: "hash" });
  const employee = row => jwt.sign({ id: row.id, role: "EMPLOYEE", employeeId: row.employeeId }, process.env.JWT_SECRET);
  const createTeam = row => call("/api/warehouses/teams", admin(), "POST", { name: row.name, leaderId: row.id, verifyCash: false, requestId: id() });
  const [own, other] = [await createTeam(leader), await createTeam(outsider)];
  assert.deepEqual([own.status, other.status], [200, 200]);
  const warehouseId = own.data.warehouseId;
  const base = id => `/api/warehouses/${id}`;
  const root = base(warehouseId), catalogue = root + "/catalogue", auth = employee(leader);
  for (const [team, agent] of [[own, salesAgent], [other, otherAgent]]) {
    assert.equal((await call(`${base(team.data.warehouseId)}/staff/AGENT/${agent.id}`, admin(), "PUT", {
      assigned: true, expectedRevision: 0, permissions: {}, requestId: id(),
    })).status, 200);
  }

  const family = { name: "Turmeric", title: "Turmeric powder", category: "Whole Spices", uom: "packet", price: 21, stock: 100,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } };
  const [small, chain, blocked, empty, inactive] = await Product.insertMany([
    { ...family, sku: "TCAT-50", packSize: "50 g", horecaPrice: 20 },
    { ...family, sku: "TCAT-250", packSize: "250 g", price: 70, uom: "chain", pricingUnit: "packet", packetsPerChain: 4, distributorMinOrderQty: 8, blockedStoreTypes: ["HORECA"] },
    { ...family, sku: "TCAT-500", packSize: "500 g", variantBlocked: true },
    { ...family, sku: "TCAT-1KG", packSize: "1 kg" },
    { ...family, sku: "TCAT-2KG", packSize: "2 kg", status: "INACTIVE" },
  ]);
  await WarehouseStock.insertMany([small, chain, blocked].map(product => ({ warehouseId, product: product.id, available: 6 })));
  const rateList = await call(root + "/rates?q=TCAT&category=" + encodeURIComponent(small.category), auth);
  assert.equal(rateList.data.total, 4);
  assert.ok(rateList.data.categories.includes(small.category));
  const defaults = rateList.data.products.find(row => row.sku === small.sku).defaultRates;
  assert.equal(defaults.horecaPrice, 20);
  assert.equal(defaults.retailerPrice, 21);
  assert.equal((await call(root + "/rates?q=TCAT&category=Unknown", auth)).data.total, 0);
  const save = (root, auth, product, prices, agentId = "") => call(`${root}/rates/${product.id}`, auth, "PUT", { prices, agentId, requestId: id() });
  assert.equal((await save(root, auth, small, { retailerPrice: 19 })).status, 200);
  assert.equal((await save(root, auth, small, { wholesalerPrice: 16 }, salesAgent.agentId)).status, 200);
  assert.equal((await save(root, auth, chain, { retailerPrice: 60 })).status, 200);
  assert.equal((await save(base(other.data.warehouseId), employee(outsider), small, { retailerPrice: 97 })).status, 200);
  await AgentSalesLocation.create({ agentId: salesAgent.agentId, state: "WEST BENGAL", pincodes: ["700001"], assignedByModel: "Admin",
    priceOverrides: [{ productId: small.id, retailerPrice: 18, horecaPrice: 14 }] });

  const session = token(salesAgent);
  assert.equal((await fetch(origin + catalogue)).status, 401);
  assert.equal((await call(catalogue, session)).status, 403);
  assert.equal((await call(catalogue, employee(outsider))).status, 404);
  assert.equal((await call(`${base(other.data.warehouseId)}/catalogue`, auth)).status, 404);
  assert.equal((await call(`${catalogue}?agentId=${otherAgent.agentId}`, auth)).status, 400);
  assert.equal((await call(`${catalogue}?q=Turmeric&q=50`, auth)).status, 400);
  assert.equal((await call(`${catalogue}?page=0`, auth)).status, 400);
  const response = await fetch(origin + catalogue, { headers: { Authorization: `Bearer ${auth}` } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const result = await response.json();
  assert.deepEqual(result.agents.map(agent => agent.agentId), [salesAgent.agentId]);
  const bySku = rows => new Map(rows.map(row => [row.sku, row]));
  const quotes = bySku(result.products);
  assert.equal(quotes.size, 4);
  assert(!quotes.has(inactive.sku));
  assert.equal(quotes.get(empty.sku).storeTypes.RETAILER.availability, "OUT_OF_STOCK");
  assert.equal(quotes.get(blocked.sku).storeTypes.RETAILER.availability, "VARIANT_BLOCKED");
  assert.equal(quotes.get(chain.sku).storeTypes.HORECA.availability, "BLOCKED");
  assert.equal(quotes.get(chain.sku).storeTypes.DISTRIBUTOR.availability, "BELOW_MINIMUM");
  assert.equal(quotes.get(chain.sku).packSize, "250 g");
  assert.deepEqual(quotes.get(chain.sku).storeTypes.RETAILER, { sellingPrice: 60, rateSource: "TEAM", minOrderQty: 1, availability: "AVAILABLE" });
  assert.deepEqual(quotes.get(small.sku).storeTypes.WHOLESALER, { sellingPrice: 21, rateSource: "DEFAULT", minOrderQty: 1, availability: "AVAILABLE" });
  assert.equal((await call(`${base(other.data.warehouseId)}/catalogue?q=${small.sku}`, admin())).data.products[0].storeTypes.RETAILER.sellingPrice, 97);
  const agentQuote = async () => (await call(`${catalogue}?agentId=${salesAgent.agentId}&q=${small.sku}`, auth)).data.products[0];
  assert.equal((await agentQuote()).storeTypes.WHOLESALER.sellingPrice, 16);
  assert.equal((await agentQuote()).storeTypes.WHOLESALER.rateSource, "AGENT");
  assert.equal((await agentQuote()).storeTypes.HORECA.sellingPrice, 20);
  assert.equal((await getLocationOverrides(salesAgent.agentId, "WEST BENGAL", "700001")).get(small.id).horecaPrice, 14);

  const place = price => call("/agent/orders", session, "POST", { consumerId: store.consumerId, paidAmount: 0, paymentMode: "CASH",
    requestId: id(), products: [{ productId: small.id, name: small.name, uom: "packet", quantity: 1, unitPrice: price }] });
  const first = await place(19);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal((await save(root, auth, small, { retailerPrice: 23 })).status, 200);
  assert.equal((await agentQuote()).storeTypes.RETAILER.sellingPrice, 23);
  assert.equal((await call(`/agent/store/${store.consumerId}/products`, session)).data.products.find(row => row.sku === small.sku).effectivePrice, 23);
  await waitForStoreRelease(store.consumerId);
  assert.equal((await place(19)).status, 409);
  await waitForStoreRelease(store.consumerId);
  const second = await place(23);
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal((await Order.findOne({ orderId: first.data.orderId })).products[0].unitPrice, 19);
  assert.equal((await Order.findOne({ orderId: second.data.orderId })).products[0].unitPrice, 23);
  await waitForStoreRelease(store.consumerId);
  await Warehouse.updateOne({ warehouseId }, { $set: { teamGrants: { canViewDashboardSummary: true } } });
  assert.equal((await call(catalogue, auth)).status, 403);
  assert.equal((await call(catalogue, admin())).status, 200);
});

test("Agent catalogue exposes only active products to an active authenticated Agent", async () => {
  const agent = await person("CATALOGUE-A");
  const template = { name: "Catalogue spice", title: "Spice", category: "Spice", uom: "chain", packetsPerChain: 12,
    pricingUnit: "chain", price: 60, retailerPrice: 48, stock: 0, minOrderQty: 2, horecaMinOrderQty: 4,
    images: { front: { url: "https://example.invalid/front.png", publicId: "f" }, back: { url: "https://example.invalid/back.png", publicId: "b" } } };
  const product = await Product.create({ ...template, sku: "CATALOGUE-ACTIVE" });
  await Product.create({ ...template, sku: "CATALOGUE-INACTIVE", status: "INACTIVE" });
  const path = "/products/agent/catalogue";
  assert.equal((await fetch(`${origin}${path}`)).status, 401);
  assert.equal((await call(path, "invalid-session")).status, 401);
  assert.equal((await call(path, admin())).status, 403);
  const session = token(agent);
  const response = await fetch(`${origin}${path}`, { headers: { Authorization: `Bearer ${session}` } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { products } = await response.json();
  assert.equal(products.length, 1);
  const [row] = products;
  assert.deepEqual([row._id, row.images.front.url, row.retailerPrice, row.packetsPerChain, row.stock],
    [String(product._id), template.images.front.url, 48, 12, 0]);
  assert.deepEqual(row.minimumOrderQuantities, { RETAILER: 2, WHOLESALER: 2, DISTRIBUTOR: 2, HORECA: 4 });
  assert.deepEqual(row.defaultOrderPrices, { RETAILER: 48, WHOLESALER: 60, DISTRIBUTOR: 60, HORECA: 60 });
  const territory = { agentId: agent.agentId, state: "WEST BENGAL", pincodes: ["743503"] };
  const staleId = new mongoose.Types.ObjectId();
  await AgentSalesLocation.create({ ...territory, assignedByModel: "Admin", priceOverrides: [{ productId: staleId, retailerPrice: 99 }] });
  const rates = [{ productId: String(staleId), retailerPrice: 99 }, { productId: String(product._id), retailerPrice: 35 }];
  const assign = (changes) => call("/agent/store/assign-location", admin(), "POST", { ...territory, ...changes });
  assert.equal((await assign({ priceOverrides: rates })).status, 200);
  assert.equal((await call(path, session)).data.products[0].defaultOrderPrices.RETAILER, 35);
  assert.equal((await assign({ pincodes: [] })).status, 200);
  await assert.rejects(getLocationOverrides(agent.agentId, territory.state, "743503"), { status: 403 });
  assert.equal((await assign({ pincodes: ["743504"] })).status, 200);
  assert.equal((await getLocationOverrides(agent.agentId, territory.state, "743504")).get(String(product._id)).retailerPrice, 35);
  await Product.updateOne({ _id: product._id }, { $set: { status: "INACTIVE" } });
  assert.deepEqual((await call(path, session)).data, { success: true, products: [] });
  await Agent.updateOne({ _id: agent._id }, { $set: { accessStatus: "BLOCKED" } });
  assert.equal((await call(path, session)).status, 401);
});

test("office preview follows Agent store eligibility and defaults, without reserving stock or granting product writes", async () => {
  const path = "/products/catalogue-preview";
  const a = await person("PREVIEW-A");
  const employee = await Employee.create({ employeeId: "PREVIEW-E", name: "Viewer", email: "preview@test.invalid", password: "hash" });
  const staff = jwt.sign({ id: String(employee._id), role: "EMPLOYEE", employeeId: employee.employeeId }, process.env.JWT_SECRET);
  const retail = path + "?storeType=RETAILER";
  assert.equal((await fetch(origin + retail)).status, 401);
  assert.equal((await call(path, token(a))).status, 403);
  assert.equal((await call(path, staff)).status, 403);
  await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canManageProducts": true } });
  assert.equal((await call(retail, staff)).status, 403);
  const permissionPath = `/admin/${employee.employeeId}/permissions`;
  assert.equal((await call(permissionPath, staff, "PUT", { permissions: { canViewCatalogue: true } })).status, 403);
  assert.equal((await call(permissionPath, admin(), "PUT", { permissions: { canManageProducts: false, canViewCatalogue: true } })).status, 200);
  for (const query of ["?storeType=", "?storeType=UNKNOWN", "?storeType=HORECA&storeType=RETAILER"]) {
    assert.equal((await call(path + query, admin())).status, 400);
  }
  const template = { name: "Jeera", title: "100g", sku: "PREVIEW", uom: "chain", packetsPerChain: 12, pricingUnit: "packet",
    price: 60, discountPrice: 51, retailerPrice: 48, wholesalerPrice: 45, distributorPrice: 42, stock: 8,
    minOrderQty: 2, wholesalerMinOrderQty: 4, horecaMinOrderQty: 8, category: "Whole Spices",
    images: { front: { url: "front", publicId: "private-front" }, back: { url: "back", publicId: "private-back" } } };
  const product = await Product.create(template);
  await Product.create({ ...template, sku: "LEGACY", category: undefined, stock: 3, retailerPrice: 0, discountPrice: null, blockedStoreTypes: ["DISTRIBUTOR"] });
  await Product.create({ ...template, sku: "BLOCK", blockedStoreTypes: ["HORECA"] });
  await Product.create({ ...template, sku: "HORECA-ONLY", blockedStoreTypes: ["RETAILER", "WHOLESALER", "DISTRIBUTOR"] });
  await Product.create({ ...template, sku: "BLOCK-ALL", blockedStoreTypes: ["RETAILER", "WHOLESALER", "DISTRIBUTOR", "HORECA"] });
  await Product.create({ ...template, sku: "INACTIVE", status: "INACTIVE" });
  await Product.create({ ...template, sku: "EMPTY", stock: 0 });
  const before = await Product.find().sort({ _id: 1 }).lean();
  const combined = await call(path, staff);
  assert.equal(combined.status, 200);
  const combinedRows = combined.data.products;
  assert.deepEqual(combinedRows.map(row => row.sku).sort(), ["BLOCK", "HORECA-ONLY", "LEGACY", "PREVIEW"]);
  assert.deepEqual(combinedRows.find(row => row.sku === "BLOCK").storeTypes.HORECA,
    { sellingPrice: 51, minOrderQty: 8, availability: "BLOCKED" });
  assert.deepEqual(combinedRows.find(row => row.sku === "LEGACY").storeTypes.WHOLESALER,
    { sellingPrice: 45, minOrderQty: 4, availability: "BELOW_MINIMUM" });
  const read = type => call(path + "?storeType=" + type, staff);
  for (const [storeType, price, minimum] of [["RETAILER", 48, 2], ["WHOLESALER", 45, 4], ["DISTRIBUTOR", 42, 2], ["HORECA", 51, 8]]) {
    const store = await shop("PREVIEW-" + storeType, a, { storeType });
    const preview = await read(storeType);
    assert.equal(preview.status, 200);
    const rows = preview.data.products;
    const storeRows = (await call(`/agent/store/${store.consumerId}/products`, token(a))).data.products;
    assert.deepEqual(rows.map(p => p._id).sort(), storeRows.map(p => p._id).sort());
    assert.deepEqual(combinedRows.filter(row => row.storeTypes[storeType].availability === "AVAILABLE").map(row => row._id).sort(),
      storeRows.map(row => row._id).sort());
    assert.deepEqual(combinedRows.find(row => row.sku === "PREVIEW").storeTypes[storeType],
      { sellingPrice: price, minOrderQty: minimum, availability: "AVAILABLE" });
    assert.deepEqual(rows.find(p => p.sku === "PREVIEW"), {
      _id: String(product._id), name: "Jeera", title: "100g", sku: "PREVIEW", category: "Whole Spices",
      imageUrl: "front", uom: "chain", packetsPerChain: 12, pricingUnit: "packet", sellingPrice: price, minOrderQty: minimum,
    });
    assert.equal(rows.some(p => p.sku === "BLOCK"), storeType !== "HORECA");
    assert.equal(rows.some(p => p.sku === "LEGACY"), storeType === "RETAILER");
    if (storeType === "RETAILER") {
      const legacy = rows.find(p => p.sku === "LEGACY");
      assert.equal(legacy.sellingPrice, 60);
      assert.equal(legacy.agentDisplayPrice, 0);
    }
    assert(!rows.some(p => ["INACTIVE", "EMPTY"].includes(p.sku)));
  }
  await AgentSalesLocation.create({ agentId: a.agentId, state: "WEST BENGAL", pincodes: ["700001"], assignedByModel: "Admin", priceOverrides: [{ productId: product._id, retailerPrice: 39 }] });
  const actualStore = await call("/agent/store/PREVIEW-RETAILER/products", token(a));
  assert.equal(actualStore.data.products.find(p => p._id === String(product._id)).effectivePrice, 39);
  assert.equal((await call(retail, admin())).data.products.find(p => p.sku === "PREVIEW").sellingPrice, 48);
  assert.equal((await call(`/products/update/${product._id}`, staff, "PUT", { price: 1 })).status, 403);
  assert.equal((await call(permissionPath, admin(), "PUT", { permissions: { canViewCatalogue: false } })).status, 200);
  assert.equal((await call(path, staff)).status, 403);
  assert.deepEqual(await Product.find().sort({ _id: 1 }).lean(), before);
  for (const model of [Order, Invoice, Payment]) assert.equal(await model.countDocuments(), 0);
});

test("store-type blocking filters checkout, rejects stale orders before payment, and reference catalogue remains private", async () => {
  const a = await person("BLOCK-A"), h = await shop("BLOCK-H", a, { storeType: "HORECA" }), r = await shop("BLOCK-R", a);
  const p = await Product.create({ name: "Restricted spice", title: "Spice", category: "Spice", sku: "BLOCKED", uom: "packet", price: 10, stock: 100, minOrderQty: 10, horecaMinOrderQty: 20, blockedStoreTypes: ["HORECA"], images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const catalogue = await call("/products/agent/catalogue", token(a));
  assert.equal(catalogue.status, 200); assert.deepEqual(catalogue.data.products[0].blockedStoreTypes, ["HORECA"]);
  assert.deepEqual(catalogue.data.products[0].minimumOrderQuantities, { RETAILER: 10, WHOLESALER: 10, DISTRIBUTOR: 10, HORECA: 20 });
  assert.equal((await fetch(`${origin}/products/agent/catalogue`)).status, 401);
  assert.equal((await call("/products/agent/catalogue", admin())).status, 403);
  assert.equal((await call(`/agent/store/${h.consumerId}/products`, token(a))).data.products.length, 0);
  assert.equal((await call(`/agent/store/${r.consumerId}/products`, token(a))).data.products.length, 1);
  const body = { consumerId: h.consumerId, products: [{ productId: String(p._id), name: p.name, uom: p.uom, quantity: 20, unitPrice: 10 }], paymentMode: "CASH", paidAmount: 0, requestId: id() };
  const blocked = await call("/agent/orders", token(a), "POST", body);
  assert.equal(blocked.status, 400); assert.match(blocked.data.message, /not available for HORECA/);
  await assert.rejects(preflightInitialPayment({ agentId: a.agentId, payload: body, amount: 10 }), /not available for HORECA/);
  await preflightInitialPayment({ agentId: a.agentId, payload: { ...body, consumerId: r.consumerId }, amount: 10 });
  assert.equal(await Order.countDocuments(), 0); assert.equal(await Payment.countDocuments(), 0); assert.equal((await Product.findById(p._id)).stock, 100);
  await assert.rejects(createInitialOrderRecords({ fields: {}, stockLines: [{ productId: p._id, quantity: 20 }], storeType: "HORECA", paymentMethod: "CASH" }), /not available for HORECA/);
  assert.equal((await call(`/products/update/${p._id}`, token(a), "PUT", { blockedStoreTypes: [] })).status, 403);
  const employee = await Employee.create({ employeeId: "BLOCK-E", name: "Products", email: "products@test.invalid", password: "hash", permissions: { canManageProducts: false } });
  const staff = jwt.sign({ id: String(employee._id), role: "EMPLOYEE", employeeId: employee.employeeId }, process.env.JWT_SECRET);
  assert.equal((await call(`/products/update/${p._id}`, staff, "PUT", { blockedStoreTypes: [] })).status, 403);
  await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canManageProducts": true } });
  assert.equal((await call(`/products/update/${p._id}`, staff, "PUT", { blockedStoreTypes: ["HORECA"] })).status, 200);
  for (const value of ['bad', '["UNKNOWN"]', {}, null]) assert.equal((await call(`/products/update/${p._id}`, admin(), "PUT", { blockedStoreTypes: value })).status, 400);
  assert.deepEqual((await Product.findById(p._id)).blockedStoreTypes.toObject(), ["HORECA"]);
  assert.equal((await call(`/products/update/${p._id}`, admin(), "PUT", { title: "New title" })).status, 200);
  assert.deepEqual((await Product.findById(p._id)).blockedStoreTypes.toObject(), ["HORECA"]);
  assert.equal((await call(`/products/update/${p._id}`, admin(), "PUT", { blockedStoreTypes: "[]" })).status, 200);
  await waitForStoreRelease(h.consumerId);
  const placed = await call("/agent/orders", token(a), "POST", { ...body, requestId: id() });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  await waitForStoreRelease(h.consumerId);
});

test("draft edits must explicitly omit every restricted line, even when already reserved", async () => {
  const { a, s, p, q, orderId, body, editPath } = await draftFixture();
  const before = await Order.findOne({ orderId }).lean(), payments = await Payment.find({ orderId }).lean();
  const setBlocks = (product, types) => call(`/products/update/${product._id}`, admin(), "PUT", { blockedStoreTypes: types });
  assert.equal((await setBlocks(p, ["RETAILER"])).status, 200);
  assert.equal((await setBlocks(q, ["RETAILER"])).status, 200);
  assert.deepEqual(await Order.findOne({ orderId }).lean(), before);
  const details = await call(editPath, token(a));
  assert.deepEqual(details.data.products, []);
  assert.deepEqual(details.data.restrictedProducts, [{ productId: String(p._id), name: p.name }]);
  assert.equal((await call(editPath, token(a), "PUT", body)).status, 400);
  for (const quantity of [10, 20, 30]) {
    await waitForStoreRelease(s.consumerId);
    const rejected = await call(editPath, token(a), "PUT", { ...body, expectedTotal: 12 * quantity, products: [{ productId: String(p._id), quantity }] });
    assert.equal(rejected.status, 400);
    assert.match(rejected.data.message, /Remove it before saving/);
  }
  assert.deepEqual(await Order.findOne({ orderId }).lean(), before);
  assert.equal(await OrderModification.countDocuments(), 0);
  assert.equal((await Product.findById(p._id)).stock, 80);
  assert.equal((await setBlocks(q, [])).status, 200);
  const replaced = await call(editPath, token(a), "PUT", body);
  assert.equal(replaced.status, 200, JSON.stringify(replaced.data));
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(editPath, token(a), "PUT", body)).data.replayed, true);
  assert.deepEqual((await Order.findOne({ orderId }).lean()).products.map(line => String(line.productId)), [String(q._id)]);
  assert.deepEqual(await Payment.find({ orderId }).lean(), payments);
  assert.equal((await Product.findById(p._id)).stock, 100); assert.equal((await Product.findById(q._id)).stock, 90);
  assert.equal(await Invoice.countDocuments(), 0);
  await waitForStoreRelease(s.consumerId);
});

test("store-type blocks act independently for all four types and leave historical records intact", async () => {
  const { a, s, p, orderId } = await draftFixture();
  const storage = storageFixture();
  try {
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(`/agent/orders/${orderId}/confirm`, admin(), "PUT", { expectedRevision: 0 })).status, 200);
  } finally { storage.restore(); }
  const order = await Order.findOne({ orderId }).lean(), invoice = await Invoice.findOne({ orderId }).lean();
  const stock = (await Product.findById(p._id)).stock;
  const types = ["RETAILER", "WHOLESALER", "DISTRIBUTOR", "HORECA"];
  const stores = [];
  for (const storeType of types) stores.push(await shop("TYPE-" + storeType, a, { storeType }));
  await Product.collection.updateOne({ _id: p._id }, { $unset: { blockedStoreTypes: "" } });
  for (const blocked of [null, ["HORECA"], ["RETAILER", "DISTRIBUTOR"], types, []]) {
    if (blocked) assert.equal((await call(`/products/update/${p._id}`, admin(), "PUT", { blockedStoreTypes: blocked })).status, 200);
    for (const store of stores) {
      const response = await call(`/agent/store/${store.consumerId}/products`, token(a));
      assert.equal(response.status, 200);
      assert.equal(response.data.products.some(product => product._id === String(p._id)), !blocked?.includes(store.storeType));
    }
  }
  assert.deepEqual(await Order.findOne({ orderId }).lean(), order);
  assert.deepEqual(await Invoice.findOne({ orderId }).lean(), invoice);
  assert.equal((await Product.findById(p._id)).stock, stock);
});

test("aggregate minimum is independently enforced in checkout, payment preflight and PLACED edits", async () => {
  const a = await person("MOQ-A"), other = await person("MOQ-B");
  const store = await shop("MOQ-R", a), horeca = await shop("MOQ-H", a, { storeType: "HORECA" });
  const template = { title: "Spice", category: "Whole Spices", price: 10, stock: 100, minOrderQty: 5,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } };
  const packet = await Product.create({ ...template, name: "Haldi", sku: "MOQ-P", uom: "packet" });
  const chain = await Product.create({ ...template, name: "Jeera", sku: "MOQ-C", uom: "chain", packetsPerChain: 10, minOrderQty: 1, price: 30 });
  const line = (product, quantity) => ({ productId: String(product._id), name: product.name, uom: product.uom, quantity, unitPrice: product.price });
  const path = "/admin/order-minimum";
  const staff = await Employee.create({ employeeId: "MOQ-E", name: "Minimum manager", email: "moq@test.invalid", password: "hash", permissions: { canManageProducts: true } });
  const staffToken = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const agent = token(a);
  const read = shop => call(`/agent/store/${shop.consumerId}/order-minimum`, agent);
  assert.deepEqual((await read(store)).data, { success: true, requiredPackets: 0 });
  assert.equal((await call(`/agent/store/${store.consumerId}/order-minimum`, token(other))).status, 404);
  const body = { consumerId: store.consumerId, paidAmount: 0, paymentMode: "CASH", products: [line(packet, 10)], requestId: id() };
  const place = input => call("/agent/orders", agent, "POST", input);
  const existing = await place(body);
  assert.equal(existing.status, 201);
  await waitForStoreRelease(store.consumerId);

  const config = { enabled: true, mode: "COMMON", common: 30, expectedRevision: 0,
    byStoreType: { RETAILER: 0, WHOLESALER: 15, DISTRIBUTOR: 50, HORECA: 40 } };
  const save = (data, caller = admin()) => call(path, caller, "PUT", data);
  assert.equal((await save(config, staffToken)).status, 403);
  assert.equal((await call(path, agent)).status, 403);
  for (const common of [-1, 1.5, "30", null]) assert.equal((await save({ ...config, common })).status, 400);
  assert.equal((await save({ ...config, byStoreType: { ...config.byStoreType, HORECA: -1 } })).status, 400);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canManageOrderMinimum": true } });
  assert.equal((await save(config, staffToken)).data.settings.revision, 1);
  assert.equal((await save(config)).status, 409);
  assert.equal((await read(store)).data.requiredPackets, 30);
  assert.equal((await read(horeca)).data.requiredPackets, 30);
  const audit = await AdminAudit.findOne({ action: "UPDATE_AGGREGATE_ORDER_MINIMUM" }).lean();
  assert.deepEqual([audit.actor.id, audit.details.before.enabled, audit.details.after.common], [staff.employeeId, false, 30]);
  assert.equal((await place(body)).data.orderId, existing.data.orderId);
  await waitForStoreRelease(store.consumerId);

  const short = await place({ ...body, requestId: id(), packetCount: 999, products: [{ ...line(packet, 10), uom: "chain", packetsPerChain: 999 }] });
  assert.equal(short.status, 400);
  assert.match(short.data.message, /add 20 more packets/);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal(await Payment.countDocuments(), 0);
  assert.equal((await Product.findById(packet._id)).stock, 90);
  await waitForStoreRelease(store.consumerId);
  await assert.rejects(preflightInitialPayment({ agentId: a.agentId, payload: { ...body, products: [line(chain, 2)] }, amount: 10 }),
    /add 10 more packets/);
  const perProduct = await place({ ...body, requestId: id(), products: [line(packet, 4), line(chain, 3)] });
  assert.equal(perProduct.status, 400);
  assert.match(perProduct.data.message, /Haldi: minimum order is 5/);
  await waitForStoreRelease(store.consumerId);
  const accepted = await place({ ...body, requestId: id(), products: [line(packet, 10), line(chain, 2)] });
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data));
  await waitForStoreRelease(store.consumerId);

  const edit = `/agent/orders/mine/${accepted.data.orderId}/edit`;
  const change = { expectedRevision: 0, expectedTotal: 60, clientRequestId: id(),
    products: [{ productId: String(chain._id), quantity: 2 }] };
  assert.equal((await call(edit, agent)).data.requiredPackets, 30);
  assert.match((await call(edit, agent, "PUT", change)).data.message, /add 10 more packets/);
  assert.equal((await Product.findById(packet._id)).stock, 80);
  assert.equal(await OrderModification.countDocuments(), 0);
  await waitForStoreRelease(store.consumerId);
  assert.equal((await save({ ...config, mode: "STORE_TYPE", expectedRevision: 1 })).status, 200);
  assert.equal((await read(store)).data.requiredPackets, 0);
  assert.equal((await read(horeca)).data.requiredPackets, 40);
  assert.equal((await call(edit, agent, "PUT", change)).status, 200);
  await waitForStoreRelease(store.consumerId);
  const storage = storageFixture();
  try {
    assert.equal((await save({ ...config, expectedRevision: 2 })).status, 200);
    assert.equal((await call(`/agent/orders/${existing.data.orderId}/confirm`, admin(), "PUT", { expectedRevision: 0 })).status, 200);
  } finally { storage.restore(); }
  assert.equal((await save({ ...config, enabled: false, expectedRevision: 3 })).status, 200);
  assert.equal((await read(horeca)).data.requiredPackets, 0);
});

test("orders can start with zero advance without a fake payment; retries reserve stock once and later instalments still work", async () => {
  const a = await person("ZERO-A"), s = await shop("ZERO-S", a);
  const p = await Product.create({ name: "Zero advance spice", title: "Spice", category: "Spice", sku: "ZERO", uom: "packet", price: 10, stock: 100, minOrderQty: 10, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const body = { consumerId: s.consumerId, products: [{ productId: String(p._id), name: p.name, uom: p.uom, quantity: 10, unitPrice: 10 }], paymentMode: "CASH", paidAmount: 0, requestId: id() };
  const placed = await call("/agent/orders", token(a), "POST", body);
  assert.equal(placed.status, 201, JSON.stringify(placed.data)); assert.equal(placed.data.paymentVerification, null);
  const order = await Order.findOne({ orderId: placed.data.orderId }).lean();
  assert.equal(order.paidAmount, 0); assert.equal(order.dueAmount, 100); assert.equal(order.paymentStatus, "PENDING");
  assert.equal(await Payment.countDocuments(), 0); assert.equal(await Invoice.countDocuments(), 0); assert.equal((await Product.findById(p._id)).stock, 90);
  await waitForStoreRelease(s.consumerId);
  const retry = await call("/agent/orders", token(a), "POST", body);
  assert.equal(retry.data.orderId, placed.data.orderId); assert.equal(retry.data.paymentVerification, null); assert.equal(await Order.countDocuments(), 1); assert.equal((await Product.findById(p._id)).stock, 90);
  await waitForStoreRelease(s.consumerId);
  const changed = await call("/agent/orders", token(a), "POST", { ...body, paidAmount: 10 });
  assert.equal(changed.status, 409); assert.match(changed.data.message, /different cart/);
  await waitForStoreRelease(s.consumerId);
  const paid = await applyDuePayment({ orderId: order.orderId, agentId: a.agentId, amount: 30, method: "CASH", clientRequestId: id() });
  assert.equal(paid.ok, true);
  const updated = await Order.findById(order._id).lean(); assert.equal(updated.paidAmount, 30); assert.equal(updated.dueAmount, 70); assert.equal(await Payment.countDocuments(), 1);
});

test("advance validation rejects malformed, negative and over-total amounts before changing stock", async () => {
  const a = await person("INVALID-A"), s = await shop("INVALID-S", a);
  const p = await Product.create({ name: "Advance spice", title: "Spice", category: "Spice", sku: "INVALID", uom: "packet", price: 10, stock: 100, minOrderQty: 10, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const body = { consumerId: s.consumerId, products: [{ productId: String(p._id), name: p.name, uom: p.uom, quantity: 10, unitPrice: 10 }], paymentMode: "CASH" };
  for (const paidAmount of [null, false, [], {}, "", "-1", 101, "1.234"]) {
    await waitForStoreRelease(s.consumerId);
    const refused = await call("/agent/orders", token(a), "POST", { ...body, paidAmount });
    assert.equal(refused.status, 400, JSON.stringify(paidAmount));
  }
  assert.equal(await Order.countDocuments(), 0); assert.equal(await Payment.countDocuments(), 0); assert.equal((await Product.findById(p._id)).stock, 100);
});

test("item returns reserve exact order-line quantities, preserve money, and enforce ownership and replay integrity", async () => {
  const a = await person("ITEM-A"), b = await person("ITEM-B"), s = await shop("ITEM-S", a);
  const products = [{ name: "Spice", quantity: 10, uom: "packet", unitPrice: 5, totalPrice: 50 }, { name: "Other spice", quantity: 5, uom: "packet", unitPrice: 10, totalPrice: 50 }];
  await rawOrder("ITEM-O", s, a, { products, totalAmount: 100, paidAmount: 30, dueAmount: 70 });
  const input = { reason: "Damaged packets", requestId: id(), items: [{ lineIndex: 1, quantity: 2, unitPrice: 0.01, name: "tampered" }] };
  assert.equal((await call("/returns/ITEM-O/options", token(b))).status, 403);
  const created = await call("/returns/ITEM-O/initiate", token(a), "POST", input); assert.equal(created.status, 201, JSON.stringify(created.data));
  const record = await Return.findOne({ returnId: created.data.returnId }).lean();
  assert.equal(record.items.length, 1); assert.equal(record.items[0].quantity, 2); assert.equal(record.items[0].name, "Other spice"); assert.equal(record.items[0].totalPrice, 20); assert.equal(record.accountingPolicy, "OFFICE_REVIEW");
  const options = await call("/returns/ITEM-O/options", token(a)); assert.deepEqual(options.data.items.map(i => i.remainingQuantity), [10, 3]);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call("/returns/ITEM-O/initiate", token(a), "POST", input)).data.returnId, record.returnId); assert.equal(await Return.countDocuments(), 1);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call("/returns/ITEM-O/initiate", token(a), "POST", { ...input, items: [{ lineIndex: 1, quantity: 1 }] })).status, 409);
  const order = await Order.findOne({ orderId: "ITEM-O" }).lean(); assert.equal(order.totalAmount, 100); assert.equal(order.paidAmount, 30); assert.equal(order.dueAmount, 70); assert.deepEqual(order.products, products);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call("/returns/ITEM-O/initiate", token(a), "POST", { reason: "Too many", items: [{ lineIndex: 1, quantity: 4 }] })).status, 400);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call("/returns/ITEM-O/initiate", token(a), "POST", { reason: "Another item", items: [{ lineIndex: 0, quantity: 3 }] })).status, 201);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`/returns/${record.returnId}/cancel`, token(a), "PUT", {})).status, 200);
  assert.deepEqual((await call("/returns/ITEM-O/options", token(a))).data.items.map(i => i.remainingQuantity), [7, 5]);
});

test("return selection rejects invalid quantities, duplicate lines, stale IDs and unsupported stages", async () => {
  const a = await person("VALID-A"), s = await shop("VALID-S", a);
  await rawOrder("VALID-O", s, a, { products: [{ name: "Spice", quantity: 10, uom: "packet", unitPrice: 10, totalPrice: 100 }] });
  for (const items of [[], null, {}, [{ lineIndex: 0, quantity: -1 }], [{ lineIndex: 0, quantity: 0 }], [{ lineIndex: 0, quantity: 1.5 }], [{ lineIndex: 0, quantity: "1" }], [{ lineIndex: 99, quantity: 1 }], [{ lineIndex: 0, quantity: 1 }, { lineIndex: 0, quantity: 2 }], [{ lineIndex: 0, quantity: 1, orderLineId: "stale" }]]) {
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call("/returns/VALID-O/initiate", token(a), "POST", { reason: "Damaged", items })).status, 400, JSON.stringify(items));
  }
  for (const status of ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY", "CANCELLED"]) {
    await waitForStoreRelease(s.consumerId);
    await Order.updateOne({ orderId: "VALID-O" }, { $set: { status } });
    assert.equal((await call("/returns/VALID-O/initiate", token(a), "POST", { reason: "Damaged", items: [{ lineIndex: 0, quantity: 1 }] })).status, 400, status);
  }
  assert.equal(await Return.countDocuments(), 0);
});

test("delivery partner can take back selected items only on their current out-for-delivery order, with no price leak or automatic settlement", async () => {
  const a = await person("DELRET-A"), s = await shop("DELRET-S", a), p = await partner("DELRET-P"), other = await partner("DELRET-OTHER");
  await rawOrder("DELRET-O", s, a, { status: "OUT_FOR_DELIVERY", delivery: { partnerId: p._id }, products: [{ name: "Spice", quantity: 10, uom: "packet", unitPrice: 10, totalPrice: 100 }] });
  const path = "/returns/delivery/DELRET-O/initiate", input = { reason: "Two damaged packets", requestId: id(), items: [{ lineIndex: 0, quantity: 2 }] };
  assert.equal((await call(path, partnerToken(other), "POST", input)).status, 403);
  assert.equal((await call(path, token(a), "POST", input)).status, 403);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(path, partnerToken(p), "POST", { reason: "Damaged" })).status, 400);
  await waitForStoreRelease(s.consumerId);
  const recorded = await call(path, partnerToken(p), "POST", input); assert.equal(recorded.status, 201, JSON.stringify(recorded.data));
  const ret = await Return.findOne({ returnId: recorded.data.returnId }).lean(); assert.equal(ret.status, "PICKED_UP"); assert.equal(String(ret.pickup.partnerId), String(p._id)); assert.equal(ret.initiatedBy.role, "DELIVERY_PARTNER"); assert.equal(ret.source, "AT_DELIVERY"); assert.equal(ret.agentId, a.agentId);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(path, partnerToken(p), "POST", input)).data.returnId, ret.returnId);
  assert.equal((await Order.findOne({ orderId: "DELRET-O" })).status, "OUT_FOR_DELIVERY");
  const assigned = await call("/returns/delivery/assigned", partnerToken(p)); assert.equal(assigned.data.data[0].items[0].quantity, 2);
  assert(!JSON.stringify(assigned.data).includes("unitPrice")); assert(!JSON.stringify(assigned.data).includes("totalPrice"));
  const opts = await call("/returns/DELRET-O/options", partnerToken(p)); assert.equal(opts.data.items[0].remainingQuantity, 8); assert(!JSON.stringify(opts.data).includes("unitPrice"));
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`/returns/${ret.returnId}/cancel`, token(a), "PUT", {})).status, 400);
  for (const status of ["RECEIVED_AT_WAREHOUSE", "COMPLETED"]) {
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(`/returns/delivery/${ret.returnId}/status`, partnerToken(p), "PUT", { status })).status, 200);
  }
  const history = await call("/delivery-partner/history", partnerToken(p)); assert.equal(history.status, 200); assert(!JSON.stringify(history.data).includes("unitPrice"));
  await Order.updateOne({ orderId: "DELRET-O" }, { $set: { status: "DELIVERED" } });
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(path, partnerToken(p), "POST", { ...input, requestId: id() })).status, 400);
});

test("concurrent returns cannot reserve the same last quantities twice and legacy whole-order returns block item over-return", async () => {
  const a = await person("RACE-A"), s = await shop("RACE-S", a);
  await rawOrder("RACE-O", s, a, { products: [{ name: "Spice", quantity: 5, uom: "packet", unitPrice: 20, totalPrice: 100 }] });
  const results = await Promise.all([0, 1].map(() => call("/returns/RACE-O/initiate", token(a), "POST", { reason: "Damage", requestId: id(), items: [{ lineIndex: 0, quantity: 4 }] })));
  assert.equal(results.filter(r => r.status === 201).length, 1); assert.equal(await Return.countDocuments(), 1); assert(results.every(r => [201, 400, 409].includes(r.status)));
  await waitForStoreRelease(s.consumerId);
  await Return.deleteMany({});
  await Return.collection.insertOne({ returnId: "LEGACY", orderId: "RACE-O", status: "COMPLETED" });
  assert.equal((await call("/returns/RACE-O/options", token(a))).data.items[0].remainingQuantity, 0);
  assert.equal((await call("/returns/RACE-O/initiate", token(a), "POST", { reason: "Damage", items: [{ lineIndex: 0, quantity: 1 }] })).status, 400);
});

test("received item returns await office review without removing the entire collected sale from reports", async () => {
  const a = await person("REPORTRET-A"), s = await shop("REPORTRET-S", a);
  await rawOrder("REPORTRET-O", s, a);
  await Payment.create({ orderId: "REPORTRET-O", consumerId: s.consumerId, agentId: a.agentId, amount: 100, method: "RAZORPAY" });
  const ret = await call("/returns/REPORTRET-O/initiate", token(a), "POST", { reason: "Damaged item", items: [{ lineIndex: 0, quantity: 1 }] }); assert.equal(ret.status, 201);
  await Return.updateOne({ returnId: ret.data.returnId }, { $set: { status: "COMPLETED" } });
  assert.equal((await eligibilityOf(["REPORTRET-O"])).has("REPORTRET-O"), false);
  const overview = await getSalesOverview(new Date(Date.now() + 1000)); assert.equal(overview.allTime.collected, 100); assert.equal(overview.allTime.orderValue, 100);
  assert.equal((await Order.findOne({ orderId: "REPORTRET-O" })).totalAmount, 100);
});

// Never load dotenv/server.js or accept a configured database URL in this suite.
process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
delete process.env.RESEND_API_KEY;
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;
let replica, server, origin;
const id = () => crypto.randomUUID();

test("registration coverage exposes only the signed-in agent's address choices, without prices or assignment metadata", async () => {
  const a = await person("CHOICES-A"), b = await person("CHOICES-B");
  const product = new mongoose.Types.ObjectId();
  await AgentSalesLocation.create([
    { agentId: a.agentId, state: "WEST BENGAL", city: "Kolkata", pincodes: ["743503", "700001"], assignedByModel: "Admin", priceOverrides: [{ productId: product, retailerPrice: 25 }] },
    { agentId: b.agentId, state: "BIHAR", city: "Patna", pincodes: ["800001"], assignedByModel: "Admin" },
  ]);
  const own = await call(`/agent/store/my-coverage?agentId=${b.agentId}`, token(a));
  assert.equal(own.status, 200); assert.equal(own.data.locations.length, 1);
  assert.deepEqual(own.data.locations[0], { state: "WEST BENGAL", city: "Kolkata", pincodes: ["743503", "700001"] });
  assert.equal((await call("/agent/store/locations", token(a))).status, 403);
  assert.equal(await AgentSalesLocation.countDocuments(), 2);
});

test("registration coverage is Agent-only and an unassigned agent gets an empty list", async () => {
  const a = await person("NO-CHOICES"), p = await partner("CHOICES-PARTNER");
  assert.equal((await fetch(`${origin}/agent/store/my-coverage`)).status, 401);
  assert.equal((await call("/agent/store/my-coverage", admin())).status, 403);
  assert.equal((await call("/agent/store/my-coverage", partnerToken(p))).status, 403);
  const result = await call("/agent/store/my-coverage", token(a));
  assert.equal(result.status, 200); assert.deepEqual(result.data.locations, []);
});
const waitForStoreRelease = async consumerId => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (!await mongoose.model("OperationLock").exists({ key: `store-management:${consumerId}` })) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail("The completed request did not release its store lock");
};
const admin = () => jwt.sign({ role: "ADMIN" }, process.env.JWT_SECRET);
const token = (a) => jwt.sign({ id: String(a._id), agentId: a.agentId, role: "AGENT", sessionVersion: a.sessionVersion || 0 }, process.env.JWT_SECRET);
const call = async (url, auth, method = "GET", body) => {
  const response = await fetch(`${origin}${url}`, { method, headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }), redirect: "manual" });
  return { status: response.status, data: (response.headers.get("content-type") || "").includes("json") ? await response.json() : null, location: response.headers.get("location") };
};
const manufacturingPath = "/products/manufacturing";
const recordTestBatch = (productId, quantity, fields = {}) => call(`${manufacturingPath}/production`, admin(), "POST", {
  requestId: id(), productId, unit: "packet", quantity, batchNumber: "TEST-01", mrp: "30.50", ...fields,
});
const person = async (code, extra = {}) => Agent.create({ agentId: code, name: code, email: `${code}@test.invalid`, phone: code, documents: { aadhaar: "a", pan: "p", photo: "photo" }, status: "APPROVED", ...extra });
const shop = async (code, agent, extra = {}) => Store.create({ consumerId: code, storeName: code, deliveryCode: String(100000 + await Store.countDocuments()), ownerName: "Owner", phone: code, address: { state: "WEST BENGAL", city: "Kolkata", street: "Test", pincode: "700001" }, location: { latitude: 22.5, longitude: 88.3 }, storeType: "RETAILER", registeredBy: agent.agentId, ...extra });
const rawOrder = async (code, store, agent, extra = {}) => {
  const result = { orderId: code, consumerId: store.consumerId, store: store._id, agentId: agent.agentId, status: "DELIVERED", totalAmount: 100, paidAmount: 100, dueAmount: 0, paymentStatus: "COMPLETED", paymentMode: "CASH", dueDate: new Date(Date.now() + 86400000), orderLocation: { latitude: 22.5, longitude: 88.3 }, deliveryAddress: { storeName: store.storeName, ownerName: "Owner", phone: store.phone, state: "WEST BENGAL", city: "Kolkata", street: "Test", pincode: "700001" }, createdAt: new Date(), products: [{ name: "Spice", quantity: 1, unitPrice: 100, totalPrice: 100, uom: "packet" }], ...extra };
  await Order.collection.insertOne(result); return result;
};

test("manufacturing records batch stock once and ranks current stock against recent demand", async () => {
  const agent = await person("FACTORY-A");
  const store = await shop("FACTORY-S", agent);
  const images = { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } };
  const [first, second] = await Product.create(["FACTORY-LOW", "FACTORY-HIGH"].map((sku, index) =>
    ({ sku, name: sku, title: sku, uom: "packet", price: 10, stock: index ? 12 : 0, images })));
  const lines = [first, second].map(product => ({ productId: product._id, uom: "packet", quantity: 20 }));
  await rawOrder("FACTORY-ORDER", store, agent, { products: lines });
  await rawOrder("FACTORY-CANCELLED", store, agent, { products: lines, status: "CANCELLED" });
  assert.equal((await call(`${manufacturingPath}/dashboard`, token(agent))).status, 403);
  const dashboard = (await call(`${manufacturingPath}/dashboard`, admin())).data;
  assert.deepEqual(dashboard.priority.map(row => [row.sku, row.recentDemand]), [[first.sku, 20], [second.sku, 20]]);
  const requestId = id();
  assert.equal((await recordTestBatch(first.id, 2, { unit: "kg" })).status, 409);
  assert.equal((await recordTestBatch(first.id, 2, { batchNumber: "" })).status, 400);
  assert.equal((await recordTestBatch(first.id, 0)).status, 400);
  assert.equal((await recordTestBatch(first.id, 2, { mrp: "2.999" })).status, 400);
  for (const quantity of ["2.00000001", "0x10", "1e3"]) assert.equal((await recordTestBatch(first.id, quantity)).status, 400);
  const replies = await Promise.all([recordTestBatch(first.id, 4, { requestId }), recordTestBatch(first.id, 4, { requestId })]);
  assert.deepEqual(replies.map(reply => reply.status), [201, 201]);
  assert.equal((await recordTestBatch(first.id, 5, { requestId })).status, 409);
  assert.equal((await Product.findById(first.id)).stock, 4);
  assert.equal((await call(`/products/update/${first.id}`, admin(), "PUT", { stock: 50 })).status, 400);
  await Product.updateOne({ _id: first.id }, { $set: { name: "Renamed" } });
  const { entries, totals, total } = (await call(`${manufacturingPath}/production?period=today`, admin())).data;
  assert.equal(total, 1);
  assert.deepEqual(totals, [{ _id: "packet", quantity: 4 }]);
  assert.deepEqual([entries[0].name, entries[0].quantity, entries[0].batchNumber, entries[0].mrpPaise], [first.name, 4, "TEST-01", 3050]);
  assert.equal((await call(`${manufacturingPath}/production?period=this-month`, admin())).data.total, 1);
  assert.equal((await call(`${manufacturingPath}/production?period=previous-month`, admin())).data.total, 0);
});

test("Manufacturing and Teams grants save independently and apply on employee sign-in and revocation", async () => {
  const credentials = { employeeId: "FACTORY-E", password: "Test-Employee-123" };
  const staff = await Employee.create({ ...credentials, password: await bcrypt.hash(credentials.password, 4),
    name: "Operator", email: "operator@test.invalid", permissions: { canManageProducts: true } });
  const login = async () => {
    const result = await call("/auth/employee/login", "", "POST", credentials);
    assert.equal(result.status, 200);
    return result.data.token;
  };
  const grants = (permissions, auth = admin()) => call("/admin/" + staff.employeeId + "/permissions", auth, "PUT", { permissions });
  const route = manufacturingPath + "/materials";
  const teams = "/api/warehouses/teams?summary=1";
  const initial = await login();
  assert.equal((await call(route, initial)).status, 403);
  assert.equal((await grants({ canManageManufacturing: true }, initial)).status, 403);
  assert.equal((await grants({ canOperateTeamOrders: true })).status, 400);
  assert.equal((await grants({ canViewTeamDetails: true })).status, 200);
  assert.equal((await grants({ canOperateTeamOrders: true })).status, 200);
  assert.equal((await call(teams, initial)).data.viewer, true);
  assert.equal((await call(route, initial)).status, 403);
  assert.equal((await grants({ canManageManufacturing: true })).status, 200);
  const auth = await login();
  const permissions = (await call("/employee/profile", auth)).data.employee.permissions;
  for (const key of ["canManageProducts", "canViewTeamDetails", "canManageManufacturing"]) assert.equal(permissions[key], true);
  assert.equal((await call(teams, auth)).data.viewer, true);
  assert.equal((await call(manufacturingPath + "/dashboard", auth)).status, 200);
  const material = await call(route, auth, "POST", { name: "Labels", unit: "pieces", reorderLevel: 1 });
  assert.equal(material.status, 201);
  const path = route + "/" + material.data._id;
  const update = { requestId: id(), expectedUpdatedAt: material.data.updatedAt, name: "Bottle labels", unit: "kg", reorderLevel: 2 };
  assert.equal((await call(path, auth, "PATCH", update)).status, 200);
  assert.equal((await AdminAudit.findOne({ requestId: update.requestId })).actor.role, "EMPLOYEE");
  assert.equal((await grants({ canViewTeamDetails: false })).status, 200);
  assert.equal((await Employee.findById(staff._id)).permissions.canOperateTeamOrders, false);
  assert.equal((await call(teams, auth)).status, 403);
  assert.equal((await call(route, auth)).status, 200);
  assert.equal((await grants({ canManageManufacturing: false })).status, 200);
  assert.equal((await call(path, auth, "PATCH", update)).status, 403);
  assert.equal((await call(manufacturingPath + "/production", auth, "POST", {})).status, 403);
  await WarehouseMembership.create({ warehouseId: "WH-0000000000000082", employee: staff._id, active: true });
  const directory = await call("/employee/all", admin());
  assert.equal(directory.data.employees.find(row => row.employeeId === staff.employeeId).hasWarehouses, true);
  assert.equal((await grants({ canViewTeamDetails: true })).status, 409);
  assert.equal((await call(teams, auth)).status, 403);
});

test("raw material edits preserve stock and historical receipts and reject stale units", async () => {
  const route = manufacturingPath + "/materials", auth = admin();
  const create = name => call(route, auth, "POST", { name, unit: "kg", reorderLevel: 1 });
  const original = (await create("Cumin")).data;
  await create("Salt");
  const path = route + "/" + original._id;
  const purchase = { requestId: id(), kind: "PURCHASE", quantity: "1.125", unitCost: "100" };
  const move = body => call(path + "/movements", auth, "POST", body);
  const read = async () => (await call(route, auth)).data.materials.find(row => row._id === original._id);
  assert.equal((await move(purchase)).status, 201);
  const edit = (row, extra = {}) => call(path, auth, "PATCH", { name: "Cumin seeds", unit: "g", reorderLevel: 1000,
    expectedUpdatedAt: row.updatedAt, requestId: id(), ...extra });
  assert.equal((await edit(original)).status, 409);
  const current = await read();
  assert.equal((await edit(current, { unit: "L" })).status, 409);
  assert.equal((await edit(current, { name: "  SALT " })).status, 409);
  assert.equal((await edit(current, { unit: "invalid" })).status, 400);
  const requestId = id();
  assert.equal((await edit(current, { requestId })).status, 200);
  assert.equal((await edit(current, { requestId })).data.alreadyProcessed, true);
  const converted = await read();
  assert.deepEqual([converted.name, converted.unit, converted.balanceMilli, converted.reorderMilli], ["Cumin seeds", "g", 1125000, 1000000]);
  assert.equal((await move(purchase)).status, 201);
  assert.equal((await move({ ...purchase, requestId: id() })).status, 409);
  assert.equal((await call(path + "/threshold", auth, "PATCH", { reorderLevel: 1 })).status, 409);
  const [receipt] = (await call(route + "/history", auth)).data.entries;
  assert.deepEqual([receipt.name, receipt.unit, receipt.quantity, receipt.totalCostPaise], ["Cumin", "kg", 1.125, 11250]);
  assert.equal((await move({ kind: "USAGE", quantity: "0.125", requestId: id(), detailsVersion: converted.detailsVersion })).status, 201);
  assert.equal((await edit(await read(), { unit: "kg" })).status, 409);
  assert.equal((await read()).balanceMilli, 1124875);
});

test("manufacturing tracks purchase prices and prevents concurrent material overuse", async () => {
  const route = `${manufacturingPath}/materials`;
  const adminToken = admin();
  const material = { name: "Cumin seeds", unit: "kg", reorderLevel: 1 };
  const created = await call(route, adminToken, "POST", material);
  assert.equal(created.status, 201);
  assert.equal((await call(route, adminToken, "POST", { ...material, name: " CUMIN  SEEDS " })).status, 409);
  const endpoint = `${route}/${created.data._id}/movements`;
  const purchase = { kind: "PURCHASE", quantity: "2.125", unitCost: "120.50", requestId: id() };
  assert.equal((await call(endpoint, adminToken, "POST", purchase)).status, 201);
  assert.equal((await call(endpoint, adminToken, "POST", purchase)).status, 201);
  const use = () => call(endpoint, adminToken, "POST", { kind: "USAGE", quantity: 1.5, requestId: id() });
  const deductions = await Promise.all([use(), use()]);
  assert.deepEqual(deductions.map(result => result.status).sort(), [201, 409]);
  const [saved] = (await call(route, adminToken)).data.materials;
  assert.equal(saved.balanceMilli, 625);
  assert(saved.balanceMilli <= saved.reorderMilli);
  const { entries } = (await call(`${route}/history?period=today`, adminToken)).data;
  assert.deepEqual(entries.map(row => [row.kind, row.quantity, row.totalCostPaise]), [["USAGE", 1.5, undefined], ["PURCHASE", 2.125, 25606]]);
});

test("Agent dashboard buckets reconcile to India-time orders without changing lifetime figures", async () => {
  const agent = await person("DASH-A"), other = await person("DASH-B"), store = await shop("DASH-STORE", agent);
  const today = agentDashboardWindow("day").buckets.at(-1).start;
  await rawOrder("DASH-PREVIOUS", store, agent, { createdAt: new Date(+today - 1), totalAmount: 50, paidAmount: 10, dueAmount: 40 });
  await rawOrder("DASH-TODAY", store, agent, { createdAt: today, status: "PLACED", totalAmount: 120, paidAmount: 30, dueAmount: 90 });
  await rawOrder("DASH-CANCELLED", store, agent, { createdAt: today, status: "CANCELLED", totalAmount: 777, paidAmount: 77, dueAmount: 700 });
  await rawOrder("DASH-OTHER", store, other, { createdAt: today, totalAmount: 5000, paidAmount: 0, dueAmount: 5000 });
  await rawOrder("DASH-FUTURE", store, agent, { createdAt: new Date(Date.now() + 60_000), totalAmount: 9000 });
  await Return.collection.insertMany([
    { returnId: "DASH-RETURN-OWN", agentId: agent.agentId, createdAt: today },
    { returnId: "DASH-RETURN-OTHER", agentId: other.agentId, createdAt: today },
  ]);
  await AgentTargetProgress.create({ agentId: agent.agentId, targetId: new mongoose.Types.ObjectId(), isCompleted: true });
  await AgentIncentiveLedger.create([{ agentId: agent.agentId, amount: 15, type: "EARNING" }, { agentId: agent.agentId, amount: 7, type: "PAYOUT" }]);

  for (const [period, count] of [["day", 7], ["week", 8], ["month", 6]]) {
    const result = await call(`/agent/dashboard?period=${period}&agentId=DASH-B`, token(agent));
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const { summary, performance } = result.data.data;
    const { buckets } = performance;
    assert.equal(performance.unit, period);
    assert.equal(summary.totalReturns, 1);
    assert.equal(buckets.length, count);
    assert.deepEqual(buckets.map(bucket => bucket.partial), [...Array(count - 1).fill(false), true]);
    assert.deepEqual(
      [summary.totalOrdersPlaced, summary.totalOrdersDelivered, summary.totalCancelled, summary.totalSalesAmount,
        summary.totalCollected, summary.totalDue, summary.totalIncentive, summary.targetAchievedCount, summary.totalStoresCreated],
      [3, 1, 1, 170, 40, 130, 15, 1, 1],
    );
    assert.deepEqual(["ordersPlaced", "ordersDelivered", "sales", "collected", "due"].map(key => buckets.reduce((sum, row) => sum + row[key], 0)), [3, 1, 170, 40, 130]);
    if (period === "day") {
      assert.deepEqual(buckets.slice(-2).map(bucket => bucket.sales), [50, 120]);
      assert.equal(buckets[0].sales, 0);
    }
  }
  const legacy = await call("/agent/dashboard", token(agent));
  assert.equal(legacy.status, 200);
  assert.equal(legacy.data.data.performance, undefined);
  assert.ok(legacy.data.data.monthly.length);
  assert.equal((await call("/agent/dashboard?period=all", token(agent))).status, 400);
});

test("Agent duty requires fresh GPS, prevents overlap and scopes live/history access", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const warehouseId = "WH-0000000000000018";
  await Warehouse.create({ warehouseId, name: "Duty warehouse" });
  const a = await person("DUTY-A", { warehouseId }), other = await person("DUTY-B");
  const staff = await Employee.create({ employeeId: "DUTY-E", name: "Staff", email: "duty@test.invalid", password: "hash" });
  const membership = await WarehouseMembership.create({ warehouseId, employee: staff._id, permissions: { canViewAgentAttendance: true } });
  const employee = jwt.sign({ id: String(staff._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const device = crypto.randomUUID(), otherDevice = crypto.randomUUID();
  const duty = async (path, body, auth = token(a), deviceId = device) => {
    const response = await fetch(`${origin}/agent/duty${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${auth}`, "x-duty-device": deviceId, "content-type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  };
  const location = { latitude: 22.57, longitude: 88.36, accuracy: 12, capturedAt: Date.now() - 1_000 };
  assert.equal((await duty("/start", {})).status, 400);
  for (const update of [{ mocked: true }, { accuracy: 200 }, { capturedAt: Date.now() - 120_000 }]) {
    assert.equal((await duty("/start", { location: { ...location, ...update } })).status, 400);
  }
  const attempts = await Promise.all([duty("/start", { location }), duty("/start", { location }, token(a), otherDevice)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
  const winner = attempts.findIndex(result => result.status === 200);
  const selectedDevice = winner === 0 ? device : otherDevice;
  const { id: shift } = attempts[winner].data.shift;
  assert.equal((await duty("", undefined, token(a), selectedDevice)).data.shift.onThisDevice, true);
  assert.equal((await duty("/start", { location }, token(a), selectedDevice)).data.shift.id, shift);
  assert.equal((await duty(`/${shift}/locations`, { locations: [location] }, token(other))).status, 404);
  assert.equal((await call("/admin/agent-duty", employee)).status, 403);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canViewAgentAttendance": true } });
  assert.match((await call("/admin/agent-duty", employee)).data.message, /assigned warehouse/);
  const workspace = `/api/warehouses/${warehouseId}/agent-duty`;
  assert.equal((await call("/admin/agent-duty?status=on", admin())).data.total, 0);
  assert.equal((await call(workspace, employee)).data.shifts[0].lastLocation, null);
  assert.equal((await call(`${workspace}/${shift}/track`, employee)).status, 403);
  await WarehouseMembership.updateOne({ _id: membership._id }, { $set: { "permissions.canTrackAgentLocations": true } });
  const store = await shop("DUTY-STORE", a);
  await rawOrder("DUTY-ORDER", store, a, { warehouseId });
  await rawOrder("DUTY-MAIN-ORDER", store, a);
  await Payment.create([
    { orderId: "DUTY-ORDER", agentId: a.agentId, consumerId: store.consumerId, amount: 25, method: "RAZORPAY", collectedBy: { id: a.agentId, role: "AGENT" } },
    { orderId: "DUTY-ORDER", agentId: a.agentId, consumerId: store.consumerId, amount: 25, method: "CASH", verification: { status: "PENDING" }, collectedBy: { id: a.agentId, role: "AGENT" } },
    { orderId: "DUTY-MAIN-ORDER", agentId: a.agentId, consumerId: store.consumerId, amount: 50, method: "RAZORPAY", collectedBy: { id: a.agentId, role: "AGENT" } },
  ]);
  const report = (await call(workspace, employee)).data.shifts[0];
  assert.equal(report.lastLocation.latitude, location.latitude);
  assert.deepEqual(report.activity, { orders: 1, collections: 1 });
  assert.equal((await call(`${workspace}/${shift}/track`, employee)).data.points.length, 1);

  const endedAt = Date.now();
  const end = await duty(`/${shift}/end`, { endedAt }, token(a), selectedDevice);
  assert.equal(end.data.shift.open, false);
  assert.equal((await duty(`/${shift}/end`, { endedAt: endedAt + 1 }, token(a), selectedDevice)).data.shift.endedAt, end.data.shift.endedAt);
  const queued = { ...location, capturedAt: endedAt - 2 };
  const outside = { ...location, capturedAt: endedAt + 1 };
  await duty(`/${shift}/locations`, { locations: [queued, outside, queued] }, token(a), selectedDevice);
  await duty(`/${shift}/locations`, { locations: [queued] }, token(a), selectedDevice);
  assert.equal(await AgentDutyPosition.countDocuments({ shiftId: shift }), 2);
  assert.equal(await AgentDuty.countDocuments({ agentId: a.agentId, open: true }), 0);
  assert.equal((await call(workspace + "?status=off", employee)).data.shifts.length, 1);
  for (const offset of [-120_000, 120_000]) {
    const started = await duty("/start", { location: { ...location, capturedAt: Date.now() } }, token(a), selectedDevice);
    const endPath = `/${started.data.shift.id}/end`;
    const clockOut = { endedAt: Date.now() + offset };
    assert.equal((await duty(endPath, clockOut, token(other), selectedDevice)).status, 404);
    const closed = await duty(endPath, clockOut, token(a), selectedDevice);
    assert.equal(closed.status, 200);
    assert.equal(closed.data.shift.open, false);
    assert(Date.parse(closed.data.shift.endedAt) >= Date.parse(started.data.shift.startedAt));
    assert(Date.parse(closed.data.shift.endedAt) <= Date.now());
    assert.equal((await duty(endPath, clockOut, token(a), selectedDevice)).data.shift.endedAt, closed.data.shift.endedAt);
  }
  await Agent.updateOne({ _id: a._id }, { $set: { warehouseId: null } });
  assert.equal((await call(`${workspace}/${shift}/track`, employee)).status, 404);
});

test("Agent duty reports split an overnight shift at the India calendar-day boundary", async () => {
  const a = await person("DUTY-NIGHT");
  await AgentDuty.create({ agentId: a.agentId, deviceId: crypto.randomUUID(), open: false,
    startedAt: new Date("2026-11-15T16:30:00Z"), endedAt: new Date("2026-11-15T19:30:00Z") });
  const report = await call("/agent/duty/history?from=2026-11-15&to=2026-11-16", token(a));
  assert.deepEqual(report.data.shifts[0].daily, [{ date: "2026-11-15", seconds: 7200 }, { date: "2026-11-16", seconds: 3600 }]);
  assert.equal((await call("/agent/duty/history?from=2026-11-31", token(a))).status, 400);
});

test("archived stores can be restored only with an active responsible agent and keep their order history", async () => {
  const a = await person("RESTORE-A");
  const store = await shop("RESTORE-S", a, { status: "INACTIVE", archivedAt: new Date(), image: { url: "https://test.invalid/store.jpg" } });
  await rawOrder("RESTORE-O", store, a, { status: "CANCELLED" });
  const path = "/admin/store-management/RESTORE-S";
  assert.equal((await call(path + "/removal-preview", token(a))).status, 403);
  const preview = await call(path + "/removal-preview", admin());
  assert.equal(preview.data.options.find(item => item.key === "RESTORE")?.allowed, true);
  const command = { option: "RESTORE", confirmIdentifier: store.consumerId, requestId: id(), confirmationToken: preview.data.confirmationToken };
  await Agent.updateOne({ _id: a._id }, { $set: { accessStatus: "BLOCKED" } });
  assert.equal((await call(path + "/remove", admin(), "POST", command)).status, 409);
  assert.equal((await Store.findById(store._id)).status, "INACTIVE");
  await Agent.updateOne({ _id: a._id }, { $set: { accessStatus: "ACTIVE" } });
  const fresh = await call(path + "/removal-preview", admin());
  const valid = { ...command, requestId: id(), confirmationToken: fresh.data.confirmationToken };
  assert.equal((await call(path + "/remove", admin(), "POST", valid)).status, 200);
  assert.equal((await call(path + "/remove", admin(), "POST", valid)).data.alreadyProcessed, true);
  const restored = await Store.findById(store._id).lean();
  assert.equal(restored.status, "ACTIVE");
  assert.equal(restored.archivedAt, undefined);
  assert.equal(restored.image.url, store.image.url);
  assert.equal(await Order.countDocuments({ consumerId: store.consumerId }), 1);
  assert(await AdminAudit.exists({ action: "RESTORE_STORE", outcome: "COMPLETED", requestId: valid.requestId }));
});

test("per-packet Chain rates convert once and checkout reserves whole chains at the server price", async () => {
  const a = await person("CHAIN-A"), s = await shop("CHAIN-S", a);
  const request = { body: {
    name: "Chain spice", title: "Chain", category: "Whole Spices", sku: "CHAIN-12", uom: "chain",
    packetsPerChain: "12", pricingUnit: "packet", price: "5.50", discountPrice: "5", retailerPrice: "4.25", minOrderQty: "2",
  }, user: { role: "ADMIN" }, files: {
    frontImage: [{ filename: "front", path: "https://test.invalid/front" }], backImage: [{ filename: "back", path: "https://test.invalid/back" }],
  } };
  let status, result;
  const res = { status(code) { status = code; return this; }, json(body) { result = body; return this; } };
  await createProduct(request, res);
  assert.equal(status, 201, JSON.stringify(result));
  const p = await Product.findById(result.productId).lean();
  assert.deepEqual([p.price, p.discountPrice, p.retailerPrice, p.wholesalerPrice], [66, 60, 51, null]);
  assert.equal((await recordTestBatch(String(p._id), 15, { unit: "chain", packetsPerChain: 12 })).status, 201);
  const edit = body => {
    status = 200;
    return updateProduct({ body, params: { productId: String(p._id) }, user: request.user }, res);
  };
  await edit({ pricingUnit: "chain" });
  assert.equal(status, 200);
  assert.equal((await Product.findById(p._id)).price, 66);
  await edit({ price: "66", packetsPerChain: "24", pricingUnit: "chain" });
  assert.equal(status, 400);
  await edit({ pricingUnit: "packet" });
  assert.equal(result.success, true);
  const catalogue = await call(`/agent/store/${s.consumerId}/products`, token(a));
  assert.equal(catalogue.data.products[0].effectivePrice, 51);
  assert.equal(catalogue.data.products[0].pricingUnit, "packet");
  assert.equal(catalogue.data.products[0].packetsPerChain, 12);
  const body = { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0, products: [{ productId: String(p._id), name: p.name, uom: "chain", quantity: 2.5, unitPrice: 51 }] };
  assert.equal((await call("/agent/orders", token(a), "POST", body)).status, 400);
  await waitForStoreRelease(s.consumerId);
  body.products[0].quantity = 2;
  const placed = await call("/agent/orders", token(a), "POST", body);
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const order = await Order.findOne({ orderId: placed.data.orderId }).lean();
  assert.equal(order.totalAmount, 102);
  assert.equal(order.products[0].packetsPerChain, 12);
  assert.equal(order.products[0].sku, "CHAIN-12");
  assert.equal((await Product.findById(p._id)).stock, 13);
});

test("packet conversion previews, preserves stock and price bases, and retains order and invoice snapshots", async () => {
  const a = await person("CONVERT-A"), s = await shop("CONVERT-S", a);
  const p = await Product.create({ name: "Packet spice", title: "100g", category: "Whole Spices", sku: "CONVERT", uom: "packet",
    price: 5.25, discountPrice: 5, retailerPrice: 4.75, wholesalerPrice: 4, stock: 1000,
    minOrderQty: 7, retailerMinOrderQty: 12, horecaMinOrderQty: 20,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const path = `/products/${p._id}/packet-to-chain`;
  const config = { packetsPerChain: 10, pricingUnit: "packet" };
  const preview = (overrides = {}, auth = admin()) => call(`${path}/preview`, auth, "POST", { ...config, ...overrides });
  const commit = (reviewToken, overrides = {}, auth = admin()) => call(path, auth, "POST", { ...config, reviewToken, confirmed: true, ...overrides });
  assert.equal((await preview({}, token(a))).status, 403);
  const employee = await Employee.create({ employeeId: "CONVERT-E", name: "Stock Manager", email: "convert@test.invalid", password: "hash" });
  const staff = jwt.sign({ id: String(employee._id), employeeId: employee.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  assert.equal((await preview({}, staff)).status, 403);
  assert.equal((await commit("a".repeat(64), {}, staff)).status, 403);
  await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canManageProducts": true } });
  assert.equal((await preview({ packetsPerChain: 1.5 })).status, 400);
  const remainder = await preview({ packetsPerChain: 12 });
  assert.equal(remainder.status, 400);
  assert.match(remainder.data.message, /leaving 4 loose/);
  const line = { productId: p._id, sku: p.sku, name: p.name, quantity: 20, uom: "packet", unitPrice: 4, totalPrice: 80 };
  await rawOrder("CONVERT-OLD", s, a, { status: "PLACED", products: [line] });
  assert.equal((await preview()).status, 409);
  await Order.updateOne({ orderId: "CONVERT-OLD" }, { status: "DELIVERED" });
  await Return.create({ returnId: "CONVERT-RETURN", orderId: "CONVERT-OLD", consumerId: s.consumerId, agentId: a.agentId, reason: "Review" });
  assert.match((await preview()).data.message, /pending returns/);
  await Return.updateOne({ returnId: "CONVERT-RETURN" }, { status: "CANCELLED" });
  await Invoice.create({ orderId: "CONVERT-OLD", invoiceNumber: "CONVERT-INV", totalAmount: 80, items: [line] });
  const previousOrder = await Order.findOne({ orderId: "CONVERT-OLD" }).lean();
  const previousInvoice = await Invoice.findOne({ orderId: "CONVERT-OLD" }).lean();
  const location = await AgentSalesLocation.create({ agentId: a.agentId, state: "WEST BENGAL", pincodes: ["700001"], assignedByModel: "Admin",
    priceOverrides: [{ productId: p._id, retailerPrice: 3.75, horecaPrice: 4.2 }] });
  const review = await preview({}, staff);
  assert.equal(review.status, 200, JSON.stringify(review.data));
  const { reviewToken, preview: details } = review.data;
  assert.deepEqual([details.before.stock, details.after.stock, details.after.prices.price, details.after.minimums.minOrderQty,
    details.after.minimums.retailerMinOrderQty, details.after.minimums.horecaMinOrderQty], [1000, 100, 52.5, 1, 2, 2]);
  assert.equal(details.locationPrices[0].after.retailerPrice, 37.5);
  assert.equal((await commit(reviewToken, { confirmed: false })).status, 400);
  assert.equal((await commit(reviewToken, { pricingUnit: "chain" })).status, 409);
  await Product.updateOne({ _id: p._id }, { stock: 1010 });
  assert.equal((await commit(reviewToken)).status, 409);
  await Product.updateOne({ _id: p._id }, { stock: 1000 });
  const originalAudit = AdminAudit.create;
  try {
    AdminAudit.create = async () => { throw new Error("synthetic audit write failure"); };
    assert.equal((await commit(reviewToken)).status, 500);
  } finally { AdminAudit.create = originalAudit; }
  assert.equal((await Product.findById(p._id)).uom, "packet");
  assert.equal((await AgentSalesLocation.findById(location._id)).priceOverrides[0].retailerPrice, 3.75);
  assert.equal((await commit(reviewToken, {}, staff)).status, 200);
  assert.equal((await commit(reviewToken, {}, staff)).status, 200);
  const converted = await Product.findById(p._id).lean();
  assert.deepEqual([converted.uom, converted.stock, converted.sku, converted.price, converted.retailerPrice, converted.packetsPerChain], ["chain", 100, p.sku, 52.5, 47.5, 10]);
  const audit = await AdminAudit.findOne({ action: "CONVERT_PACKET_TO_CHAIN" }).lean();
  assert.equal(audit.actor.id, employee.employeeId);
  assert.deepEqual(audit.details, details);
  assert.equal(await AdminAudit.countDocuments({ action: "CONVERT_PACKET_TO_CHAIN" }), 1);
  assert.equal((await AgentSalesLocation.findById(location._id)).priceOverrides[0].retailerPrice, 37.5);
  assert.equal((await call(`/products/update/${p._id}`, admin(), "PUT", { stock: 1000 })).status, 400);
  const assignments = "/agent/store/assign-location";
  const assignment = { agentId: a.agentId, state: "WEST BENGAL", pincodes: ["700001"],
    priceOverrides: [{ productId: String(p._id), retailerPrice: 3.75 }] };
  assert.equal((await call(assignments, admin(), "POST", assignment)).status, 409);
  const savedLocation = await AgentSalesLocation.findById(location._id).lean();
  const updatedLocation = await call(assignments, admin(), "POST", { ...assignment,
    previousLocationUpdatedAt: savedLocation.updatedAt.toISOString(),
    priceOverrides: [{ productId: String(p._id), uom: "chain", packetsPerChain: 10, retailerPrice: 37.5 }],
  });
  assert.equal(updatedLocation.status, 200, JSON.stringify(updatedLocation.data));
  const body = { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0,
    products: [{ productId: String(p._id), name: p.name, quantity: 2, uom: "packet", unitPrice: 3.75 }] };
  assert.equal((await call("/agent/orders", token(a), "POST", body)).status, 409);
  await waitForStoreRelease(s.consumerId);
  body.products[0].uom = "chain";
  body.products[0].unitPrice = 37.5;
  const placed = await call("/agent/orders", token(a), "POST", body);
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  assert.equal((await Order.findOne({ orderId: placed.data.orderId })).totalAmount, 75);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(assignments, admin(), "POST", { agentId: a.agentId, state: "WEST BENGAL", pincodes: [] })).status, 200);
  assert.equal((await call("/agent/orders", token(a), "POST", body)).status, 403);
  assert.equal((await call("/agent/store/" + s.consumerId + "/products", token(a))).status, 403);
  assert.equal((await Order.findOne({ orderId: placed.data.orderId })).totalAmount, 75);
  assert.equal((await Product.findById(p._id)).stock, 98);
  assert.deepEqual(await Order.findOne({ orderId: "CONVERT-OLD" }).lean(), previousOrder);
  assert.deepEqual(await Invoice.findOne({ orderId: "CONVERT-OLD" }).lean(), previousInvoice);
  const sales = await productSales({ from: new Date("2000-01-01"), to: new Date("2100-01-01"), groupBy: "month" });
  assert.deepEqual(sales.products.find(row => row.productId === String(p._id)).quantityByUnit,
    [{ uom: "chain", quantity: 2 }, { uom: "packet", quantity: 20 }]);
  await waitForStoreRelease(s.consumerId);
  const cancel = () => call(`/agent/orders/${placed.data.orderId}/cancel`, admin(), "PUT", { reason: "Cancel sample order" });
  const originalStockUpdate = Product.updateOne;
  try {
    Product.updateOne = async () => { throw new Error("synthetic stock release failure"); };
    assert.equal((await cancel()).status, 500);
  } finally { Product.updateOne = originalStockUpdate; }
  assert.equal((await Order.findOne({ orderId: placed.data.orderId })).status, "PLACED");
  assert.equal((await Product.findById(p._id)).stock, 98);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await cancel()).status, 200);
  assert.equal((await Product.findById(p._id)).stock, 100);
  await waitForStoreRelease(s.consumerId);
});

test("chain size edits preserve historical orders and block unfinished orders and stale checkout", async () => {
  const a = await person("SIZE-A"), s = await shop("SIZE-S", a);
  const p = await Product.create({ name: "Chain spice", title: "Chain", category: "Spices", sku: "SIZE-12", uom: "chain",
    packetsPerChain: 12, pricingUnit: "chain", price: 60, retailerPrice: 48, stock: 15, minOrderQty: 2,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const edit = body => call(`/products/update/${p._id}`, admin(), "PUT", body);
  for (const packetsPerChain of [0, -1, 1.5, "invalid"]) {
    assert.equal((await edit({ packetsPerChain, previousPacketsPerChain: 12 })).status, 400);
  }
  assert.equal((await edit({ packetsPerChain: 24 })).status, 400);
  const line = { productId: p._id, sku: p.sku, name: p.name, quantity: 2, unitPrice: 48, totalPrice: 96, uom: "chain", packetsPerChain: 12 };
  await rawOrder("SIZE-ORDER", s, a, { products: [line], status: "PLACED" });
  for (const status of ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"]) {
    await Order.updateOne({ orderId: "SIZE-ORDER" }, { $set: { status } });
    const denied = await edit({ packetsPerChain: 24, previousPacketsPerChain: 12, price: 120 });
    assert.equal(denied.status, 400);
    assert.match(denied.data.message, /unfinished orders/);
    const unchanged = await Product.findById(p._id).lean();
    assert.deepEqual([unchanged.packetsPerChain, unchanged.price, unchanged.stock], [12, 60, 15]);
  }
  await Order.updateOne({ orderId: "SIZE-ORDER" }, { $set: { status: "DELIVERED" } });
  await Invoice.create({ orderId: "SIZE-ORDER", invoiceNumber: "SIZE-INV", pdfUrl: "https://test.invalid/old.pdf" });
  const invoiceBefore = await Invoice.findOne({ orderId: "SIZE-ORDER" }).lean();
  const changed = await edit({ packetsPerChain: 24, previousPacketsPerChain: 12 });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  let current = await Product.findById(p._id).lean();
  assert.deepEqual([current.packetsPerChain, current.price, current.retailerPrice, current.stock, current.minOrderQty], [24, 60, 48, 15, 2]);
  assert.equal((await Order.findOne({ orderId: "SIZE-ORDER" })).products[0].packetsPerChain, 12);
  assert.deepEqual(await Invoice.findOne({ orderId: "SIZE-ORDER" }).lean(), invoiceBefore);
  assert.equal((await edit({ packetsPerChain: 24, previousPacketsPerChain: 12 })).status, 400);
  await assert.rejects(createInitialOrderRecords({ fields: { products: [line] }, stockLines: [{ productId: p._id, quantity: 2 }], storeType: "RETAILER", paymentMethod: "CASH" }), /chain size changed/);
  assert.equal((await Product.findById(p._id)).stock, 15);
  assert.equal((await edit({ packetsPerChain: 10, previousPacketsPerChain: 24, pricingUnit: "packet", price: 5, retailerPrice: 4 })).status, 200);
  current = await Product.findById(p._id).lean();
  assert.deepEqual([current.packetsPerChain, current.price, current.retailerPrice], [10, 50, 40]);
  const body = { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0, products: [{ productId: String(p._id), name: p.name, uom: "chain", quantity: 2, unitPrice: 40 }] };
  const placed = await call("/agent/orders", token(a), "POST", body);
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  assert.equal((await Order.findOne({ orderId: placed.data.orderId })).products[0].packetsPerChain, 10);
  await waitForStoreRelease(s.consumerId);
});

test("checkout winning a concurrent chain-size edit leaves the reserved pack definition unchanged", async () => {
  const a = await person("SIZE-RACE-A"), s = await shop("SIZE-RACE-S", a);
  const p = await Product.create({ name: "Race chain", title: "Chain", category: "Spices", sku: "SIZE-RACE", uom: "chain",
    packetsPerChain: 12, pricingUnit: "chain", price: 60, stock: 15, minOrderQty: 1,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const originalSave = Product.prototype.save;
  let placed;
  Product.prototype.save = async function (...args) {
    if (String(this._id) === String(p._id) && this.packetsPerChain === 24 && !placed) {
      placed = await call("/agent/orders", token(a), "POST", { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0,
        products: [{ productId: String(p._id), name: p.name, uom: "chain", quantity: 2, unitPrice: 60 }] });
      assert.equal(placed.status, 201, JSON.stringify(placed.data));
    }
    return originalSave.apply(this, args);
  };
  try {
    const changed = await call(`/products/update/${p._id}`, admin(), "PUT", { packetsPerChain: 24, previousPacketsPerChain: 12 });
    assert.equal(changed.status, 400, JSON.stringify(changed.data));
    assert.match(changed.data.message, /unfinished orders/);
    const current = await Product.findById(p._id).lean();
    assert.deepEqual([current.packetsPerChain, current.stock], [12, 13]);
    assert.equal((await Order.findOne({ orderId: placed.data.orderId })).products[0].packetsPerChain, 12);
    await waitForStoreRelease(s.consumerId);
  } finally { Product.prototype.save = originalSave; }
});

test("delivery planning includes only the partner's assigned workload and subtracts returned quantities", async () => {
  const a = await person("LOAD-A"), b = await person("LOAD-B"), s = await shop("LOAD-S", a);
  const owner = await partner("LOAD-P"), other = await partner("LOAD-OTHER");
  const line = { name: "Variant", sku: "VAR-12", quantity: 4, uom: "chain", packetsPerChain: 12, unitPrice: 25 };
  await rawOrder("LOAD-RETURN", s, a, { status: "OUT_FOR_DELIVERY", products: [line, { name: "Legacy weighed spice", quantity: 1.5, uom: "kg", unitPrice: 20 }], delivery: { partnerId: owner._id } });
  await rawOrder("LOAD-ASSIGNED", s, b, { status: "ASSIGNED", products: [line], delivery: { partnerId: owner._id } });
  await rawOrder("LOAD-PRIVATE", s, b, { status: "ASSIGNED", products: [line], delivery: { partnerId: other._id } });
  const auth = partnerToken(owner);
  const path = "/returns/delivery/LOAD-RETURN/initiate";
  for (const quantity of [1, 3]) {
    const items = [{ lineIndex: 0, quantity }];
    if (quantity === 3) items.push({ lineIndex: 1, quantity: 1.5 });
    const result = await call(path, auth, "POST", { requestId: id(), reason: "Store refused goods", items });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    await waitForStoreRelease(s.consumerId);
    const plan = await call("/delivery-partner/orders?view=mobile-planning", auth);
    assert.equal(plan.status, 200);
    assert.deepEqual(plan.data.data.map(order => order.agentName).sort(), [a.name, b.name]);
    assert.equal(plan.data.data.find(order => order.orderId === "LOAD-RETURN").products[0].remainingDeliveryQuantity, quantity === 1 ? 3 : 0);
    assert(!JSON.stringify(plan.data).includes("unitPrice"));
    assert(!JSON.stringify(plan.data).includes("LOAD-PRIVATE"));
  }
  const refused = await call("/agent/orders/LOAD-RETURN/delivery-status", auth, "PUT", { status: "DELIVERED", deliveryCode: s.deliveryCode });
  assert.equal(refused.status, 409);
  assert.match(refused.data.message, /All items/);
  const order = await Order.findOne({ orderId: "LOAD-RETURN" }).lean();
  assert.equal(order.status, "OUT_FOR_DELIVERY");
  assert.equal(order.paidAmount, 100);
  assert.equal(await Return.countDocuments({ orderId: order.orderId, status: "PICKED_UP" }), 2);
  const detail = await call("/delivery-partner/orders?view=mobile-planning&orderId=LOAD-RETURN", auth);
  assert.deepEqual(detail.data.data.map(item => item.orderId), ["LOAD-RETURN"]);
  assert(detail.data.data[0].products.every(item => item.remainingDeliveryQuantity === 0));
  assert.deepEqual((await call("/delivery-partner/orders?view=mobile-planning&orderId=LOAD-PRIVATE", auth)).data.data, []);
  const pickup = await Return.findOne({ orderId: order.orderId });
  const pickupUrl = `/returns/delivery/assigned?returnId=${pickup.returnId}`;
  assert.deepEqual((await call(pickupUrl, auth)).data.data.map(item => item.returnId), [pickup.returnId]);
  assert.deepEqual((await call(pickupUrl, partnerToken(other))).data.data, []);
  await Return.updateOne({ _id: pickup._id }, { status: "COMPLETED" });
  const history = await call(`/delivery-partner/history?returnId=${pickup.returnId}`, auth);
  assert.deepEqual(history.data.data.completedReturns.map(item => item.returnId), [pickup.returnId]);
  assert.deepEqual(history.data.data.deliveredOrders, []);
  await Order.updateOne({ orderId: "LOAD-ASSIGNED" }, { status: "DELIVERED" });
  const delivered = await call("/delivery-partner/history?orderId=LOAD-ASSIGNED", auth);
  assert.deepEqual(delivered.data.data.deliveredOrders.map(item => item.orderId), ["LOAD-ASSIGNED"]);
  assert.deepEqual(delivered.data.data.completedReturns, []);
});

test("delivery store search sources enforce assignment and warehouse scope while preserving authorized history", async () => {
  const north = "WH-0000000000000001", south = "WH-0000000000000002";
  const a = await person("SEARCH-NORTH", { warehouseId: north }), b = await person("SEARCH-SOUTH", { warehouseId: south });
  const photoUrl = "https://example.invalid/north.jpg";
  const s = await shop("SEARCH-STORE", a, { storeName: "North Market", ownerName: "North Owner", phone: "9123456789",
    image: { url: photoUrl, publicId: "private-identifier" } });
  const foreign = await shop("SEARCH-OTHER", b, { storeName: "Private South Contact", phone: "9333333333" });
  const assigned = await partner("SEARCH-P"), other = await partner("SEARCH-OTHER-P");
  await DeliveryPartner.updateOne({ _id: assigned._id }, { $set: { warehouseId: north } });
  const delivery = { partnerId: assigned._id };
  const auth = partnerToken(assigned);
  await rawOrder("SEARCH-ONE", s, a, { status: "ASSIGNED", warehouseId: north, delivery });
  await rawOrder("SEARCH-TWO", s, a, { status: "SHIPPED", warehouseId: north, delivery });
  await rawOrder("SEARCH-OTHER-PARTNER", s, a, { status: "ASSIGNED", warehouseId: north, delivery: { partnerId: other._id } });
  await rawOrder("SEARCH-WRONG-WAREHOUSE", foreign, b, { status: "ASSIGNED", warehouseId: south, delivery });
  await rawOrder("SEARCH-FORMER", s, a, { status: "DELIVERED", warehouseId: south, delivery });
  await rawOrder("SEARCH-FORMER-PRIVATE", foreign, b, { status: "DELIVERED", warehouseId: south, delivery: { partnerId: other._id } });
  await rawOrder("SEARCH-PICKUP-ORDER", s, a, { status: "DELIVERED", warehouseId: north, delivery: { partnerId: other._id } });
  const pickup = (returnId, record, store, agent, status, person) =>
    Return.create({ returnId, orderId: record, consumerId: store.consumerId, agentId: agent.agentId,
      reason: "Synthetic", status, pickup: { partnerId: person._id } });
  await pickup("SEARCH-PICKUP", "SEARCH-PICKUP-ORDER", s, a, "PICKUP_ASSIGNED", assigned);
  await pickup("SEARCH-WRONG-PICKUP", "SEARCH-WRONG-WAREHOUSE", foreign, b, "PICKUP_ASSIGNED", assigned);
  await pickup("SEARCH-OTHER-PICKUP", "SEARCH-PICKUP-ORDER", s, a, "PICKUP_ASSIGNED", other);
  await pickup("SEARCH-COMPLETED", "SEARCH-FORMER", s, a, "COMPLETED", assigned);
  await pickup("SEARCH-PRIVATE-HISTORY", "SEARCH-FORMER-PRIVATE", foreign, b, "COMPLETED", other);

  const route = "/delivery-partner/orders?view=mobile-planning";
  const active = await call(route + `&warehouseId=${south}`, auth);
  assert.equal(active.status, 200);
  assert.deepEqual(active.data.data.map(row => row.orderId).sort(), ["SEARCH-ONE", "SEARCH-TWO"]);
  assert(active.data.data.every(row => row.store.ownerName === "North Owner"));
  assert(active.data.data.every(row => row.store.image.url === photoUrl));
  assert.doesNotMatch(JSON.stringify(active.data), /private-identifier|deliveryCode/);
  assert.deepEqual((await call(route + "&orderId=SEARCH-WRONG-WAREHOUSE", auth)).data.data, []);
  assert.deepEqual((await call(route + "&orderId=SEARCH-OTHER-PARTNER", auth)).data.data, []);
  const wrongHistory = "/delivery-partner/orders/SEARCH-WRONG-WAREHOUSE/payments";
  assert.equal((await call(wrongHistory, auth)).status, 404);
  assert.equal((await call(wrongHistory, auth, "POST", { amount: 1, method: "CASH", clientRequestId: id() })).status, 403);
  assert.equal(await Payment.countDocuments({ orderId: "SEARCH-WRONG-WAREHOUSE" }), 0);
  assert.equal((await call("/delivery-partner/orders/SEARCH-FORMER/payments", auth)).status, 200);
  assert.equal((await call("/admin/delivery/orders/SEARCH-WRONG-WAREHOUSE/trail", admin())).status, 404);
  const driverSummary = await call("/delivery-partner/dashboard", auth);
  assert.equal(driverSummary.status, 200);
  assert.equal(driverSummary.data.data.summary.totalPendingPickups, 1);
  assert.equal((await call("/agent/orders/SEARCH-WRONG-WAREHOUSE/delivery-status", auth, "PUT", { status: "SHIPPED" })).status, 404);
  assert.equal((await call("/returns/delivery/SEARCH-WRONG-PICKUP/status", auth, "PUT", { status: "PICKED_UP" })).status, 404);
  for (const path of ["/returns/active", "/returns/all"]) {
    const result = await call(path, admin());
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.returns || result.data.data, []);
  }
  assert.equal((await call(route, token(a))).status, 403);

  const returns = await call("/returns/delivery/assigned", auth);
  assert.deepEqual(returns.data.data.map(row => row.returnId), ["SEARCH-PICKUP"]);
  assert.equal(returns.data.data[0].storeDetails.phone, "9123456789");
  assert.equal(returns.data.data[0].storeDetails.photoUrl, photoUrl);
  assert.deepEqual((await call("/returns/delivery/assigned?returnId=SEARCH-WRONG-PICKUP", auth)).data.data, []);

  await Store.updateOne({ _id: s._id }, { $set: { currentAgentId: b.agentId, storeName: "New South Name", phone: "9444444444" } });
  const moved = await call(route + "&orderId=SEARCH-ONE", auth);
  assert.equal(moved.data.data[0].store, null);
  assert.equal(moved.data.data[0].storePhotoUrl, undefined);
  assert.equal((await call("/returns/delivery/assigned", auth)).data.data[0].storeDetails.photoUrl, undefined);
  assert.equal(moved.data.data[0].deliveryAddress.storeName, "North Market");
  const history = (await call("/delivery-partner/history", auth)).data.data;
  assert.deepEqual(history.deliveredOrders.map(row => row.orderId), ["SEARCH-FORMER"]);
  assert.equal(history.deliveredOrders[0].store, null);
  assert.deepEqual(history.completedReturns.map(row => row.returnId), ["SEARCH-COMPLETED"]);
  assert.deepEqual(history.completedReturns[0].storeDetails, {
    storeName: "North Market", ownerName: "Owner", phone: "9123456789", address: "Test, Kolkata, WEST BENGAL, 700001",
  });
  assert.doesNotMatch(JSON.stringify(history), /New South Name|Private South Contact|9444444444|unitPrice|deliveryCode/);
});

test("office dues group non-cancelled orders once, include archived/clear stores on request and expose no delivery codes", async () => {
  const a = await person("DUES-A"), s = await shop("DUES-S", a, { storeName: "Store [one]", status: "INACTIVE" }), clear = await shop("DUES-CLEAR", a);
  await rawOrder("DUES-1", s, a, { totalAmount: 100, paidAmount: 20, dueAmount: 80 });
  await rawOrder("DUES-2", s, a, { totalAmount: 50, paidAmount: 0, dueAmount: 50 });
  await rawOrder("DUES-CANCEL", s, a, { status: "CANCELLED", dueAmount: 999 });
  await rawOrder("DUES-CLEAR-O", clear, a);
  const list = await call("/admin/store-dues", admin()); assert.equal(list.status, 200, JSON.stringify(list.data));
  assert.equal(list.data.total, 1); assert.equal(list.data.summary.dueAmount, 130); assert.equal(list.data.summary.pendingOrders, 2);
  assert.equal(list.data.stores[0].billAmount, 150); assert.equal(list.data.stores[0].recordedAmount, 20); assert(!JSON.stringify(list.data).includes("deliveryCode"));
  assert.equal((await call("/admin/store-dues?balance=ALL", admin())).data.total, 2);
  assert.equal((await call("/admin/store-dues?q=%5Bone%5D", admin())).data.total, 1);
  assert.equal((await call("/admin/store-dues?q=%2E%2A", admin())).data.total, 0);
  const details = await call("/admin/store-dues/stores/DUES-S/orders", admin()); assert.equal(details.data.total, 2); assert(!JSON.stringify(details.data).includes("deliveryCode"));
  for (const query of ["?page=0", "?page[]=1", "?balance=wrong", "?q[x]=y"]) assert.equal((await call(`/admin/store-dues${query}`, admin())).status, 400);
});

test("office history pages only the rows while retaining totals across every receipt", async () => {
  const a = await person("HISTORY-A"), s = await shop("HISTORY-S", a);
  await rawOrder("HISTORY-O", s, a, { totalAmount: 100, paidAmount: 27.06, dueAmount: 72.94 });
  const paymentDate = new Date("2026-11-20T04:00:00Z");
  const input = { orderId: "HISTORY-O", consumerId: s.consumerId, agentId: a.agentId, method: "CASH", createdAt: paymentDate };
  const rows = await Payment.collection.insertMany([
    ...Array.from({ length: 20 }, () => ({ ...input, amount: 0.1 })),
    { ...input, amount: 21.05, verification: { status: "APPROVED" } },
    { ...input, amount: 2.01, verification: { status: "PENDING" } },
    { ...input, amount: 3.00, verification: { status: "REJECTED" } },
  ]);
  const url = "/admin/store-dues/orders/HISTORY-O/payments";
  const first = await call(url, admin()), second = await call(`${url}?page=2`, admin());
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.deepEqual([...first.data.payments, ...second.data.payments].map(row => row.id), Object.values(rows.insertedIds).reverse().map(String));
  for (const response of [first, second]) {
    const { total, pages, ledgerAmount, reconciliationDifference, verifiedAmount, pendingVerificationAmount, rejectedAmount } = response.data;
    assert.deepEqual({ total, pages, ledgerAmount, reconciliationDifference, verifiedAmount, pendingVerificationAmount, rejectedAmount },
      { total: 23, pages: 2, ledgerAmount: 28.06, reconciliationDifference: -1, verifiedAmount: 23.05, pendingVerificationAmount: 2.01, rejectedAmount: 3 });
  }
  assert.equal(first.data.payments.length, 20);
});

test("delivery dispatch receives contact details without identity documents or banking data", async () => {
  const account = await DeliveryPartner.collection.insertOne({
    name: "Dispatch fixture", phone: "9000000081", status: "ACTIVE",
    address: { city: "KOLKATA", state: "WEST BENGAL", street: "Private street" },
    documents: { idType: "AADHAAR", idNumber: "fixture-id", documentUrl: "https://example.invalid/private-document" },
    bankDetails: { accountNumber: "fixture-bank" }, password: "fixture-hash",
  });
  const staff = await Employee.create({ employeeId: "DISPATCH-STAFF", name: "Dispatch staff", email: "dispatch@test.invalid", password: "hash", permissions: { canAssignDelivery: true } });
  const auth = jwt.sign({ id: String(staff._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const url = "/delivery-partner/all";
  for (const [path, token] of [[url, auth], [`${url}?view=summary`, admin()]]) {
    const response = await call(path, token);
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.data[0], {
      _id: String(account.insertedId), name: "Dispatch fixture", phone: "9000000081", status: "ACTIVE",
      address: { city: "KOLKATA", state: "WEST BENGAL" },
    });
  }
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canManageDeliveryPartners": true } });
  const review = (await call(url, auth)).data.data[0];
  assert.equal(review.documents.idNumber, "fixture-id");
  assert.equal(review.bankDetails.accountNumber, "fixture-bank");
  assert.equal(review.password, undefined);
});

test("office collections require live verification permission and ignore spoofed collector, sales owner and approval", async () => {
  const a = await person("OFFICE-A"), s = await shop("OFFICE-S", a), p = await partner("OFFICE-P");
  await rawOrder("OFFICE-O", s, a, { paidAmount: 0, dueAmount: 100 });
  const employee = await Employee.create({ employeeId: "OFFICE-E", name: "Accounts employee", email: "office@test.invalid", password: "hash", permissions: { canSeePaymentInfo: true } });
  const auth = jwt.sign({ id: String(employee._id), role: "EMPLOYEE" }, process.env.JWT_SECRET), path = "/admin/store-dues/orders/OFFICE-O/payments";
  const input = { amount: 25.5, method: "BANK_TRANSFER", note: "Bank reference TEST-1", clientRequestId: id(), collector: { role: "AGENT", id: "fake" }, agentId: "fake", verification: { status: "APPROVED" } };
  for (const user of [auth, token(a), partnerToken(p)]) { assert.equal((await call("/admin/store-dues", user)).status, 403); assert.equal((await call(path, user, "POST", input)).status, 403); }
  assert.equal((await fetch(`${origin}/admin/store-dues`)).status, 401);
  await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canVerifyPayments": true } });
  const result = await call(path, auth, "POST", input); assert.equal(result.status, 201, JSON.stringify(result.data));
  const saved = await Payment.findOne({ orderId: "OFFICE-O" }).lean(); assert.equal(saved.agentId, a.agentId); assert.equal(saved.collectedBy.role, "EMPLOYEE"); assert.equal(saved.collectedBy.id, String(employee._id)); assert.equal(saved.collectedBy.name, "Accounts employee"); assert.equal(saved.verification.status, "PENDING"); assert.equal(saved.verification.history[0].note, "Recorded by the office");
  const history = await call(path, auth); assert.equal(history.data.recordedAmount, 25.5); assert.equal(history.data.verifiedAmount, 0); assert.equal(history.data.pendingVerificationAmount, 25.5); assert.equal(history.data.order.dueAmount, 74.5);
  const approval = await call(`/admin/cash-payments/${saved._id}/approve`, auth, "POST", { note: "Bank credited" }); assert.equal(approval.status, 200, JSON.stringify(approval.data));
  assert.equal((await call(path, auth)).data.verifiedAmount, 25.5);
  assert.equal((await call(`/admin/cash-payments/${saved._id}/approve`, auth, "POST", {})).status, 409);
  const all = await call("/admin/cash-payments?status=APPROVED", auth); assert.equal(all.data.data[0].collector.role, "EMPLOYEE");
  await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canVerifyPayments": false } });
  assert.equal((await call(path, auth)).status, 403); assert.equal((await call(path, auth, "POST", { ...input, clientRequestId: id() })).status, 403);
});

test("office receipt retries preserve balances and invoices exactly once; pending approval survives full settlement", async () => {
  const storage = storageFixture();
  try {
    const a = await person("RECEIPT-A"), s = await shop("RECEIPT-S", a);
    await rawOrder("RECEIPT-O", s, a, { paidAmount: 0, dueAmount: 100 });
    await Invoice.create({ orderId: "RECEIPT-O", invoiceNumber: "OFFICE-TEST", buyer: { name: "Original buyer" }, totalAmount: 100, paidAmount: 0, dueAmount: 100 });
    const path = "/admin/store-dues/orders/RECEIPT-O/payments", input = { amount: 100, method: "CASH", note: "Office cash receipt TEST", clientRequestId: id() };
    const first = await call(path, admin(), "POST", input); assert.equal(first.status, 201, JSON.stringify(first.data));
    const retry = await call(path, admin(), "POST", input); assert.equal(retry.status, 200); assert.equal(retry.data.replayed, true); assert.equal(retry.data.payment.id, first.data.payment.id);
    assert.equal(await Payment.countDocuments(), 1); const order = await Order.findOne({ orderId: "RECEIPT-O" }).lean(); assert.equal(order.dueAmount, 0); assert.equal(order.paidAmount, 100);
    const invoice = await Invoice.findOne({ orderId: "RECEIPT-O" }).lean(); assert.equal(invoice.invoiceNumber, "OFFICE-TEST"); assert.equal(invoice.buyer.name, "Original buyer"); assert.equal(invoice.paidAmount, 100); assert.equal(invoice.payments.length, 1);
    assert.equal((await call("/admin/store-dues", admin())).data.total, 0);
    assert.equal((await call(path, admin())).data.pendingVerificationAmount, 100);
    assert.equal((await call(path, admin(), "POST", { ...input, amount: 50 })).status, 409);
    assert.equal((await call(`/admin/cash-payments/${first.data.payment.id}/approve`, admin(), "POST", {})).status, 200);
    assert.equal((await call(path, admin())).data.verifiedAmount, 100);
  } finally { storage.restore(); }
});

test("office receipts reject overpayments, malformed input, unresolved gateway attempts and store-lock conflicts without writes", async () => {
  const a = await person("SAFE-A"), s = await shop("SAFE-S", a);
  await rawOrder("SAFE-O", s, a, { paidAmount: 0, dueAmount: 100 });
  const path = "/admin/store-dues/orders/SAFE-O/payments", input = { amount: 20, method: "UPI", note: "UTR test reference", clientRequestId: id() };
  for (const patch of [{ amount: 101 }, { amount: -1 }, { amount: true }, { amount: 0 }, { amount: "1.234" }, { amount: "1e1" }, { method: "RAZORPAY" }, { method: "CARD" }, { note: "" }, { clientRequestId: undefined }]) assert.equal((await call(path, admin(), "POST", { ...input, ...patch })).status, 400, JSON.stringify(patch));
  const gateway = await GatewayPayment.create({ key: "qr:office-test", purpose: "ORDER_DUE", orderId: "SAFE-O", status: "QR_OPEN" });
  assert.equal((await call(path, admin(), "POST", input)).status, 409); await GatewayPayment.deleteOne({ _id: gateway._id });
  const locked = await withStoreLocks([s.consumerId], () => call(path, admin(), "POST", input)); assert.equal(locked.status, 409);
  await Order.updateOne({ orderId: "SAFE-O" }, { status: "CANCELLED" }); assert.equal((await call(path, admin(), "POST", input)).status, 400);
  assert.equal(await Payment.countDocuments(), 0); assert.equal((await Order.findOne({ orderId: "SAFE-O" })).paidAmount, 0);
});

test("office and agent simultaneous collections cannot spend the same due and failed invoice writes roll the receipt back", async () => {
  const a = await person("ATOMIC-A"), s = await shop("ATOMIC-S", a);
  await rawOrder("ATOMIC-O", s, a, { paidAmount: 0, dueAmount: 100 });
  const path = "/admin/store-dues/orders/ATOMIC-O/payments", input = { amount: 70, method: "CASH", note: "Atomic receipt", clientRequestId: id() };
  const original = Invoice.updateOne;
  try { Invoice.updateOne = async () => { throw new Error("Synthetic invoice-write failure"); }; assert.equal((await call(path, admin(), "POST", input)).status, 500); }
  finally { Invoice.updateOne = original; }
  assert.equal(await Payment.countDocuments(), 0); assert.equal((await Order.findOne({ orderId: "ATOMIC-O" })).dueAmount, 100);
  const outcomes = await Promise.all([call(path, admin(), "POST", input), call("/agent/orders/ATOMIC-O/collect-payment", token(a), "POST", { amount: 70, method: "CASH", clientRequestId: id() })]);
  assert.equal(outcomes.filter(r => [200, 201].includes(r.status)).length, 1); assert.equal(await Payment.countDocuments(), 1); assert.equal((await Order.findOne({ orderId: "ATOMIC-O" })).dueAmount, 30);
});

test("delegated employees can use Admin workflows, while employee administration and revoked rights stay protected", async () => {
  const a = await person("DELEGATE-A"), s = await shop("DELEGATE-S", a), p = await partner("DELEGATE-P");
  const permissions = Object.fromEntries(Object.keys(Employee.schema.paths).filter(key => key.startsWith("permissions.")).map(key => [key.slice(12), true]));
  const employee = await Employee.create({ employeeId: "DELEGATE-E", name: "Delegated employee", email: "delegate@test.invalid", password: "hash", permissions });
  const auth = jwt.sign({ id: String(employee._id), employeeId: employee.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  for (const url of ["/admin/order-workspace", "/admin/order-workspace/options?type=agent", "/admin/order-workspace/export", "/admin/store-management", "/admin/management-audit", "/admin/dispatch-mappings", `/admin/agents/${a.agentId}/purge-preview`, `/admin/store-management/${s.consumerId}/purge-preview`, `/admin/delivery-partners/${p._id}/purge-preview`]) {
    assert.equal((await call(url, auth)).status, 200, url);
  }
  for (const [url, method, body] of [["/employee/create", "POST", {}], ["/employee/all", "GET"], ["/employee/delete/OTHER", "DELETE"], ["/admin/OTHER/permissions", "PUT", { permissions: { canManageAgents: true } }]]) assert.equal((await call(url, auth, method, body)).status, 403, url);
  assert.equal((await call(`/admin/agents/${a.agentId}/access`, auth, "POST", { action: "BLOCK", reason: "Delegated review", requestId: id() })).status, 200);
  assert.equal((await AdminAudit.findOne({ action: "AGENT_ACCESS" }).lean()).actor.role, "EMPLOYEE");
  const saved = await call("/admin/dispatch-mappings", auth, "PUT", { agentId: a.agentId, partnerId: String(p._id), enabled: true });
  assert.equal(saved.status, 400);
  assert.equal(await DispatchMapping.countDocuments(), 0);
  // Blocked agents cannot be mapped; restore before the mapping operation.
  assert.equal((await call(`/admin/agents/${a.agentId}/access`, auth, "POST", { action: "REACTIVATE", reason: "Reviewed", requestId: id() })).status, 200);
  const mapped = await call("/admin/dispatch-mappings", auth, "PUT", { agentId: a.agentId, partnerId: String(p._id), enabled: true });
  assert.equal(mapped.status, 200);
  assert.equal((await call(`/admin/dispatch-mappings/${a.agentId}`, auth, "DELETE", { partnerId: String(p._id), updatedAt: mapped.data.mapping.updatedAt })).status, 200);
  assert.equal((await call("/admin/delivery/settings", auth, "PUT", { radiusMetres: 100, blockFarDeliveries: false })).status, 200);
  const product = await Product.create({ name: "Delegated spice", title: "Spice", category: "Spice", sku: "DELEGATE", uom: "packet", price: 10, stock: 100, minOrderQty: 10, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  assert.equal((await call(`/products/update/${product._id}`, auth, "PUT", { retailerMinOrderQty: 20 })).status, 200);
  assert.equal((await Product.findById(product._id)).retailerMinOrderQty, 20);
  await Employee.updateOne({ _id: employee._id }, { $set: { permissions: {} } });
  for (const url of ["/admin/order-workspace", "/admin/store-management", "/admin/dispatch-mappings", `/admin/agents/${a.agentId}/purge-preview`, `/admin/delivery-partners/${p._id}/purge-preview`]) assert.equal((await call(url, auth)).status, 403, url);
  assert.equal((await call(`/products/update/${product._id}`, auth, "PUT", { retailerMinOrderQty: 30 })).status, 403);
  assert.equal((await call("/admin/delivery/settings", auth, "PUT", { radiusMetres: 200, blockFarDeliveries: false })).status, 403);
});

test("cleanup receipts and audit history stay scoped to the delegated management permission", async () => {
  const staff = await Employee.create({ employeeId: "SCOPE-E", name: "Scoped", email: "scope@test.invalid", password: "hash", permissions: { canManageDeliveryPartners: true } });
  const auth = jwt.sign({ id: String(staff._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const agentBatch = id(), partnerBatch = id();
  await AdminAudit.create([{ requestId: agentBatch, requestHash: "a", action: "PURGE_TEST_AGENT", outcome: "COMPLETED", actor: { role: "ADMIN" }, result: {} }, { requestId: partnerBatch, requestHash: "b", action: "PURGE_TEST_DELIVERY_PARTNER", outcome: "COMPLETED", actor: { role: "ADMIN" }, result: {} }]);
  assert.equal((await call(`/admin/data-cleanups/${agentBatch}`, auth)).status, 403);
  assert.equal((await call(`/admin/data-cleanups/${agentBatch}/retry-media`, auth, "POST", {})).status, 403);
  assert.equal((await call(`/admin/data-cleanups/${partnerBatch}`, auth)).status, 200);
  assert.deepEqual((await call("/admin/management-audit", auth)).data.data.map(row => row.action), ["PURGE_TEST_DELIVERY_PARTNER"]);
});

test("financial issue actions require a separate permission and record the actual employee before a gateway refund", async () => {
  const employee = await Employee.create({ employeeId: "FIN-E", name: "Finance", email: "finance@test.invalid", password: "hash", permissions: { canSeePaymentInfo: true } });
  const auth = jwt.sign({ id: String(employee._id), employeeId: employee.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const issue = await GatewayPayment.create({ key: "payment:pay_Delegated", purpose: "ORDER_INITIAL", status: "REFUND_FAILED", amount: 10, razorpayPaymentIds: ["pay_Delegated"], failureReason: "Synthetic failed checkout" });
  const path = `/agent/orders/payment-issues/${issue._id}`;
  assert.equal((await call(`${path}/refund`, auth, "POST", {})).status, 403);
  assert.equal((await call(`${path}/resolve`, auth, "POST", { note: "Review" })).status, 403);
  process.env.RAZORPAY_KEY_ID ||= "rzp_test_synthetic"; process.env.RAZORPAY_KEY_SECRET ||= "synthetic";
  const refund = razorpayInstance.payments.refund;
  let calls = 0;
  try {
    razorpayInstance.payments.refund = async () => {
      calls++;
      const recorded = await GatewayPayment.findById(issue._id).lean();
      assert.equal(recorded.officeActions.at(-1).actor.role, "EMPLOYEE");
      assert.equal(recorded.officeActions.at(-1).actor.id, employee.employeeId);
      return { id: "rfnd_Delegated" };
    };
    await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canResolvePaymentIssues": true } });
    assert.equal((await call(`${path}/refund`, auth, "POST", {})).status, 200);
    assert.equal((await call(`${path}/refund`, auth, "POST", {})).status, 404);
    assert.equal(calls, 1);
    const manual = await GatewayPayment.create({ key: "payment:pay_Manual", purpose: "ORDER_INITIAL", status: "REFUND_FAILED", amount: 5 });
    assert.equal((await call(`/agent/orders/payment-issues/${manual._id}/resolve`, auth, "POST", { note: "Settled through the office" })).status, 200);
    assert.equal((await GatewayPayment.findById(manual._id)).officeActions[0].note, "Settled through the office");
    await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canResolvePaymentIssues": false } });
    assert.equal((await call(`/agent/orders/payment-issues/${manual._id}/resolve`, auth, "POST", { note: "Again" })).status, 403);
  } finally { razorpayInstance.payments.refund = refund; }
});

test("location-only employees receive the agent picker without identity documents or management access", async () => {
  const a = await person("LOCATION-A");
  const employee = await Employee.create({ employeeId: "LOCATION-E", name: "Location staff", email: "locations@test.invalid", password: "hash", permissions: { canAssignLocations: true } });
  const auth = jwt.sign({ id: String(employee._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const response = await call("/admin/agents", auth);
  assert.equal(response.status, 200); assert.equal(response.data.agents[0].agentId, a.agentId);
  for (const key of ["documents", "password", "passwordSet", "phone", "email"]) assert(!Object.hasOwn(response.data.agents[0], key), key);
  assert.equal((await call("/admin/store-management", auth)).status, 403);
  assert.equal((await call(`/admin/agents/${a.agentId}/access`, auth, "POST", {})).status, 403);
});

test("out-of-stock catalogue and all new-order payment paths reject unavailable stock without recording an order or collection", async () => {
  const a = await person("STOCK-A"), s = await shop("STOCK-S", a), otherStore = await shop("STOCK-T", a);
  const make = (sku, stock) => Product.create({ name: sku, title: sku, category: "Spice", sku, uom: "packet", price: 10, stock, minOrderQty: 10, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const empty = await make("EMPTY", 0), low = await make("LOW", 9), ready = await make("READY", 20);
  const catalog = await call(`/agent/store/${s.consumerId}/products`, token(a));
  assert.deepEqual(catalog.data.products.map(row => row.name), ["READY"]);
  assert.equal(catalog.data.products[0].stock, 20);
  assert(!(await call("/products/public/allProduct", token(a))).data.products.some(row => row.name === "EMPTY"));
  // Public browsing remains unchanged; only the Agent ordering catalogue filters stock.
  assert((await (await fetch(`${origin}/products/public/allProduct`)).json()).products.some(row => row.name === "EMPTY"));
  const orderPayload = { consumerId: s.consumerId, paidAmount: 1, paymentMode: "CASH", products: [{ productId: String(empty._id), name: empty.name, uom: "packet", quantity: 10, unitPrice: 10 }] };
  process.env.RAZORPAY_KEY_ID ||= "rzp_test_synthetic"; process.env.RAZORPAY_KEY_SECRET ||= "synthetic";
  const originalOrder = razorpayInstance.orders.create, originalQr = razorpayInstance.qrCode.create;
  let gatewayCalls = 0;
  try {
    razorpayInstance.orders.create = razorpayInstance.qrCode.create = async () => { gatewayCalls++; throw new Error("Unavailable stock must be refused before gateway access"); };
    for (const product of [empty, low]) {
      orderPayload.products[0] = { productId: String(product._id), name: product.name, uom: "packet", quantity: 10, unitPrice: 10 };
      assert.equal((await call("/agent/orders", token(a), "POST", orderPayload)).status, 400);
      await waitForStoreRelease(s.consumerId);
      for (const endpoint of ["create-initial-payment", "create-initial-qr"]) {
        assert.equal((await call(`/agent/orders/razorpay/${endpoint}`, token(a), "POST", { amount: 1, orderPayload })).status, 400);
        await waitForStoreRelease(s.consumerId);
      }
    }
    assert.equal(gatewayCalls, 0); assert.equal(await Order.countDocuments(), 0); assert.equal(await Payment.countDocuments(), 0); assert.equal(await Invoice.countDocuments(), 0);
    // A stale cart may race another agent: the atomic reservation is the final guard.
    orderPayload.products[0] = { productId: String(ready._id), name: ready.name, uom: "packet", quantity: 20, unitPrice: 10 };
    const responses = await Promise.all([call("/agent/orders", token(a), "POST", { ...orderPayload, requestId: id() }), call("/agent/orders", token(a), "POST", { ...orderPayload, consumerId: otherStore.consumerId, requestId: id() })]);
    assert.equal(responses.filter(row => row.status === 201).length, 1, JSON.stringify(responses));
    assert.equal(responses.filter(row => [400, 409].includes(row.status)).length, 1, JSON.stringify(responses));
    await waitForStoreRelease(otherStore.consumerId);
    assert.equal((await call("/agent/orders", token(a), "POST", { ...orderPayload, consumerId: otherStore.consumerId, requestId: id() })).status, 400);
    assert.equal((await Product.findById(ready._id)).stock, 0); assert.equal(await Order.countDocuments(), 1); assert.equal(await Payment.countDocuments(), 1);
    assert.equal((await call(`/agent/store/${s.consumerId}/products`, token(a))).data.count, 0);
  } finally { razorpayInstance.orders.create = originalOrder; razorpayInstance.qrCode.create = originalQr; }
});

test("active delivery-code lookup pages only open orders and cannot be widened by caller-supplied filters", async () => {
  const a = await person("CODE-A"), s = await shop("CODE-S", a);
  const statuses = ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"];
  for (let i = 0; i < 28; i++) await rawOrder(`CODE-${i}`, s, a, { status: statuses[i % statuses.length] });
  await rawOrder("CODE-DONE", s, a, { status: "DELIVERED" }); await rawOrder("CODE-CANCELLED", s, a, { status: "CANCELLED" });
  const first = await call("/admin/delivery-codes", admin());
  assert.equal(first.status, 200); assert.equal(first.data.total, 28); assert.equal(first.data.orders.length, 25);
  assert(first.data.orders.every(row => statuses.includes(row.status) && !Object.hasOwn(row, "deliveryCode")));
  const second = await call("/admin/delivery-codes?page=2", admin());
  assert.equal(second.data.orders.length, 3); assert(!second.data.orders.some(row => first.data.orders.some(old => old.orderId === row.orderId)));
  assert.equal((await call("/admin/delivery-codes?status=DELIVERED&activeOnly=false", admin())).data.total, 0);
  assert.equal((await call("/admin/delivery-codes?status=CANCELLED", admin())).data.total, 0);
  assert.equal((await call("/admin/delivery-codes?status=ASSIGNED&agentId=CODE-A&consumerId=CODE-S", admin())).data.total, 6);
  assert.equal((await call("/admin/delivery-codes?q=CODE-DONE", admin())).data.total, 0);
  assert.equal((await call("/admin/delivery-codes?q=CODE-S", admin())).data.total, 28);
  assert.equal((await call("/admin/delivery-codes?page=-1", admin())).status, 400);
  assert.equal(await AdminAudit.countDocuments({ action: "REVEAL_STORE_DELIVERY_CODE" }), 0);
});

test("active delivery-code reads require both order/code rights and audit each deliberate reveal without saving the code", async () => {
  const a = await person("CODE-A"), s = await shop("CODE-S", a); await rawOrder("CODE-ORDER", s, a, { status: "ASSIGNED" });
  const staff = await Employee.create({ employeeId: "CODE-E", name: "Office", email: "code@test.invalid", password: "hash", permissions: { canGetAllOrders: true } });
  const auth = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const endpoint = "/admin/delivery-codes/CODE-ORDER/reveal";
  for (const credential of [auth, token(a)]) { assert.equal((await call("/admin/delivery-codes", credential)).status, 403); assert.equal((await call(endpoint, credential, "POST")).status, 403); }
  assert.equal((await call(endpoint, "", "POST")).status, 401);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canViewDeliveryCodes": true } });
  assert.equal((await call("/admin/delivery-codes", auth)).status, 200);
  const result = await call(endpoint, auth, "POST", { consumerId: "UNRELATED" });
  assert.equal(result.status, 200); assert.equal(result.data.consumerId, s.consumerId); assert.equal(result.data.deliveryCode, s.deliveryCode);
  const audit = await AdminAudit.findOne({ action: "REVEAL_STORE_DELIVERY_CODE" }).lean();
  assert.equal(audit.actor.id, "CODE-E"); assert.deepEqual(audit.consumerIds, [s.consumerId]); assert.equal(audit.details.orderId, "CODE-ORDER"); assert(!Object.hasOwn(audit.details, "deliveryCode"));
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canGetAllOrders": false } });
  assert.equal((await call(endpoint, auth, "POST")).status, 403); assert.equal((await call("/admin/delivery-codes", auth)).status, 403);
});

test("active-code reveal rechecks terminal status and refuses to disclose when its access audit cannot be saved", async () => {
  const a = await person("CODE-A"), s = await shop("CODE-S", a); await rawOrder("CODE-ORDER", s, a, { status: "ASSIGNED" });
  assert.equal((await call("/admin/delivery-codes", admin())).data.total, 1);
  for (const status of ["DELIVERED", "CANCELLED"]) {
    await Order.updateOne({ orderId: "CODE-ORDER" }, { $set: { status } });
    const response = await call("/admin/delivery-codes/CODE-ORDER/reveal", admin(), "POST");
    assert.equal(response.status, 409); assert.equal(response.data.deliveryCode, undefined);
  }
  assert.equal(await AdminAudit.countDocuments(), 0);
  assert.equal((await call("/admin/delivery-codes/MISSING/reveal", admin(), "POST")).status, 404);
  await Order.updateOne({ orderId: "CODE-ORDER" }, { $set: { status: "CONFIRMED" } });
  const original = AdminAudit.create;
  try {
    AdminAudit.create = async () => { throw new Error("Synthetic delivery-code audit failure"); };
    const response = await call("/admin/delivery-codes/CODE-ORDER/reveal", admin(), "POST");
    assert.equal(response.status, 500); assert.equal(response.data.deliveryCode, undefined);
  } finally { AdminAudit.create = original; }
});

function workbookParts(bytes) {
  const zip = Buffer.from(bytes), files = new Map();
  let position = zip.readUInt32LE(zip.length - 6);
  const entries = zip.readUInt16LE(zip.length - 12);
  for (let index = 0; index < entries; index++) {
    assert.equal(zip.readUInt32LE(position), 0x02014b50);
    const nameLength = zip.readUInt16LE(position + 28);
    const name = zip.subarray(position + 46, position + 46 + nameLength).toString();
    const offset = zip.readUInt32LE(position + 42);
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    const raw = zip.subarray(start, start + zip.readUInt32LE(position + 20));
    files.set(name, (zip.readUInt16LE(position + 10) === 8 ? inflateRawSync(raw) : raw).toString());
    position += 46 + nameLength + zip.readUInt16LE(position + 30) + zip.readUInt16LE(position + 32);
  }
  return files;
}

test("filtered code bulk actions honor lifecycle, explicit confirmation, separate grants and exact exported text", async () => {
  const a = await person("CODE-BULK-A");
  const s = await shop("CODE-BULK-S", a, { storeName: "=Formula-like name বাংলা", deliveryCode: "001234" });
  const invalid = await shop("CODE-BULK-INVALID", a, { deliveryCode: "012345\n" });
  const other = await shop("CODE-BULK-OTHER", a, { deliveryCode: "007890" });
  const p = await partner("CODE-BULK-P");
  const route = "/admin/delivery-codes", reveal = route + "/reveal-all", download = route + "/export";
  const filters = { q: "BULK-MATCH", agentId: a.agentId, status: "ASSIGNED", page: "2" };
  for (let index = 1; index <= 28; index++) await rawOrder(`BULK-MATCH-${index}`, s, a, { status: "ASSIGNED", delivery: { partnerId: p._id } });
  await rawOrder("BULK-MATCH-DELIVERED", s, a, { status: "DELIVERED" });
  await rawOrder("BULK-MATCH-CANCELLED", s, a, { status: "CANCELLED" });
  await rawOrder("BULK-MATCH-INVALID", invalid, a, { status: "ASSIGNED" });
  await rawOrder("BULK-NONMATCHING", other, a, { status: "ASSIGNED" });
  const staff = await Employee.create({ employeeId: "BULK-CODE-E", name: "Office", email: "bulk-code@test.invalid", password: "hash",
    permissions: { canGetAllOrders: true, canViewDeliveryCodes: true } });
  const auth = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const form = { filters, expectedCount: 28, confirmed: true };
  const postFile = (credential, body) => fetch(origin + download, { method: "POST",
    headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const list = await call(route + "?q=BULK-MATCH&status=ASSIGNED", auth);
  assert.equal(list.data.total, 28);
  assert.equal(list.data.orders.length, 25);
  assert(list.data.orders.every(row => row.partnerName === p.name && !Object.hasOwn(row, "deliveryCode")));
  assert.equal((await call(route + "/BULK-MATCH-INVALID/reveal", auth, "POST")).status, 409);
  assert.equal((await call(reveal, auth, "POST", form)).status, 403);
  assert.equal((await postFile(auth, { ...form, format: "xlsx", unmasked: true })).status, 403);
  assert.equal((await postFile(token(a), { filters, format: "pdf" })).status, 403);
  const masked = await postFile(auth, { filters, format: "xlsx" });
  assert.equal(masked.status, 200);
  assert.equal(masked.headers.get("x-delivery-code-count"), "28");
  const maskedStrings = workbookParts(await masked.arrayBuffer()).get("xl/sharedStrings.xml");
  assert.match(maskedStrings, /Masked/);
  assert.doesNotMatch(maskedStrings, /001234|007890|NONMATCHING|DELIVERED|CANCELLED/);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canBulkRevealDeliveryCodes": true } });
  assert.equal((await call(reveal, auth, "POST", { ...form, confirmed: false })).status, 400);
  assert.equal((await call(reveal, auth, "POST", { ...form, expectedCount: 27 })).status, 409);
  const revealed = await call(reveal, auth, "POST", form);
  assert.equal(revealed.status, 200);
  assert.equal(revealed.data.count, 28);
  assert(revealed.data.codes.every(row => /^BULK-MATCH-\d+$/.test(row.orderId) && row.deliveryCode === "001234"));
  assert.equal((await postFile(auth, { ...form, format: "xlsx", unmasked: true })).status, 403);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canExportUnmaskedDeliveryCodes": true } });
  assert.equal((await postFile(auth, { ...form, format: "xlsx", unmasked: true, confirmed: false })).status, 400);
  const workbook = await postFile(auth, { ...form, format: "xlsx", unmasked: true });
  assert.equal(workbook.status, 200);
  assert.match(workbook.headers.get("content-disposition"), /delivery-codes-Main-operations-\d{4}-\d{2}-\d{2}-unmasked\.xlsx/);
  assert.equal(workbook.headers.get("cache-control"), "no-store");
  const parts = workbookParts(await workbook.arrayBuffer());
  const sheet = parts.get("xl/worksheets/sheet1.xml"), strings = parts.get("xl/sharedStrings.xml");
  const match = sheet.match(/<c r="I2"[^>]*t="s"[^>]*><v>(\d+)<\/v>/);
  assert(match);
  assert.equal([...strings.matchAll(/<si><t[^>]*>(.*?)<\/t><\/si>/g)][Number(match[1])][1], "001234");
  assert.match(strings, /=Formula-like name/);
  assert.match(strings, /বাংলা/);
  assert.doesNotMatch(sheet, /<f[\s>]/);
  assert.match(parts.get("xl/styles.xml"), /formatCode="@"/);
  const pdf = await postFile(auth, { ...form, format: "pdf", unmasked: true });
  assert.equal(pdf.status, 200);
  const task = invoicePdf(await pdf.arrayBuffer());
  try {
    const document = await task.promise;
    assert(document.numPages > 1);
    for (let i = 1; i <= document.numPages; i++) {
      const text = (await (await document.getPage(i)).getTextContent()).items.map(item => item.str).join(" ");
      assert.match(text, /Order number/);
      assert.match(text, /Delivery code/);
      assert.match(text, /001234/);
      assert.match(text, /বাংলা/);
    }
  } finally { await task.destroy(); }
  const audits = await AdminAudit.find({ action: { $in: ["BULK_REVEAL_DELIVERY_CODES", "EXPORT_DELIVERY_CODES"] } }).lean();
  assert.equal(audits.length, 4);
  assert(audits.every(audit => audit.actor.id === staff.employeeId && audit.createdAt && audit.details.warehouseId === null && audit.details.count === 28));
  assert.doesNotMatch(JSON.stringify(audits), /001234|007890/);
  const original = AdminAudit.create;
  try {
    AdminAudit.create = async () => { throw new Error("Synthetic audit outage"); };
    assert.equal((await call(reveal, auth, "POST", form)).data.codes, undefined);
    const failure = await postFile(auth, { ...form, format: "xlsx", unmasked: true });
    assert.equal(failure.status, 500);
    assert.equal(failure.headers.get("content-disposition"), null);
  } finally { AdminAudit.create = original; }
});

test("warehouse code lists, choices, reveals and exports respect warehouse grants and ignore caller-supplied scope", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const id = "WH-0000000000000001", foreign = "WH-0000000000000002";
  await Warehouse.create([{ warehouseId: id, name: "North warehouse" }, { warehouseId: foreign, name: "South warehouse" }]);
  const a = await person("WAREHOUSE-CODE-A"), b = await person("WAREHOUSE-CODE-B");
  const s = await shop("NORTH-CODE-S", a, { deliveryCode: "001001" }), other = await shop("OTHER-CODE-S", b, { deliveryCode: "002002" });
  await rawOrder("NORTH-CODE-O", s, a, { warehouseId: id, status: "ASSIGNED" });
  await rawOrder("SOUTH-CODE-O", other, b, { warehouseId: foreign, status: "ASSIGNED" });
  await rawOrder("MAIN-CODE-O", other, b, { status: "ASSIGNED" });
  const staff = await Employee.create({ employeeId: "WH-CODE-E", name: "Office", email: "wh-code@test.invalid", password: "hash",
    permissions: { canGetAllOrders: true, canViewDeliveryCodes: true, canBulkRevealDeliveryCodes: true, canExportUnmaskedDeliveryCodes: true } });
  const auth = jwt.sign({ id: String(staff._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const grant = await WarehouseMembership.create({ warehouseId: id, employee: staff._id, active: true, permissions: {
    canGetAllOrders: true, canViewDeliveryCodes: true, canBulkRevealDeliveryCodes: true,
  } });
  const route = `/api/warehouses/${id}/delivery-codes`;
  const body = { filters: { warehouseId: foreign }, expectedCount: 1, confirmed: true };
  assert.deepEqual((await call(route, auth)).data.orders.map(row => row.orderId), ["NORTH-CODE-O"]);
  assert.deepEqual((await call(route + "?q=SOUTH", auth)).data.orders, []);
  assert.deepEqual((await call(route + "/options?type=store&selected=OTHER-CODE-S", auth)).data.options.map(row => row.value), ["NORTH-CODE-S"]);
  assert.equal((await call(route + "/MAIN-CODE-O/reveal", auth, "POST")).status, 404);
  assert.equal((await call(`/api/warehouses/${foreign}/delivery-codes`, auth)).status, 404);
  assert.deepEqual((await call(route + "/reveal-all", auth, "POST", body)).data.codes, [{ orderId: "NORTH-CODE-O", deliveryCode: "001001" }]);
  const exportFile = () => fetch(origin + route + "/export", { method: "POST",
    headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" }, body: JSON.stringify({ ...body, format: "xlsx", unmasked: true }) });
  assert.equal((await exportFile()).status, 403);
  await WarehouseMembership.updateOne({ _id: grant._id }, { $set: { "permissions.canExportUnmaskedDeliveryCodes": true } });
  const file = await exportFile();
  assert.equal(file.status, 200);
  assert.match(file.headers.get("content-disposition"), /North-warehouse/);
  const strings = workbookParts(await file.arrayBuffer()).get("xl/sharedStrings.xml");
  assert.match(strings, /001001/);
  assert.doesNotMatch(strings, /002002|SOUTH-CODE|MAIN-CODE/);
  await WarehouseMembership.updateOne({ _id: grant._id }, { $set: { active: false } });
  assert.equal((await exportFile()).status, 404);
  assert.deepEqual((await call("/admin/delivery-codes", admin())).data.orders.map(row => row.orderId), ["MAIN-CODE-O"]);
  assert.deepEqual((await call("/admin/delivery-codes/options?type=store&selected=NORTH-CODE-S", admin())).data.options.map(row => row.value), ["OTHER-CODE-S"]);
});

test("Bills permission, stable filtering, saved names and current balances remain independent of order access", async () => {
  const a = await person("BILL-A"), b = await person("BILL-B"), s = await shop("BILL-S", a), other = await shop("BILL-T", b);
  const issued = new Date("2026-10-31T18:30:00Z");
  for (let index = 0; index < 27; index++) {
    const code = `BILL-${index}`;
    await rawOrder(code, s, a, { paidAmount: 60, dueAmount: 40 });
    await Invoice.create({ orderId: code, invoiceNumber: `BS/26-27/${index}`, invoiceDate: issued, buyer: { name: "Original [Store]" }, totalAmount: 100, paidAmount: 0, dueAmount: 100 });
  }
  await rawOrder("BILL-CANCEL", s, a, { status: "CANCELLED", dueAmount: 999 });
  await Invoice.create({ orderId: "BILL-CANCEL", invoiceNumber: "BS/CANCEL", invoiceDate: issued, totalAmount: 100 });
  await rawOrder("BILL-OTHER", other, b);
  await Invoice.create({ orderId: "BILL-OTHER", invoiceNumber: "BS/OTHER", invoiceDate: issued });
  await rawOrder("BILL-DRAFT", s, a, { status: "PLACED", invoicePolicy: "ON_CONFIRMATION", statusHistory: [] });
  await Invoice.create({ orderId: "BILL-DRAFT", invoiceNumber: "BS/DRAFT", invoiceDate: issued });
  const staff = await Employee.create({ employeeId: "BILL-E", name: "Bills staff", email: "bills@test.invalid", phone: "bill-staff", password: "hash", status: "ACTIVE" });
  const auth = jwt.sign({ id: String(staff._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  assert.equal((await call("/admin/bills", auth)).status, 403);
  assert.equal((await call("/admin/bills", token(a))).status, 403);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canViewBills": true } });
  const query = "agentId=BILL-A&consumerId=BILL-S&from=2026-11-01&to=2026-11-01";
  const first = await call(`/admin/bills?${query}`, auth);
  assert.equal(first.status, 200); assert.equal(first.data.total, 28); assert.equal(first.data.bills.length, 25);
  assert.equal(first.data.summary.billAmount, 2800); assert.equal(first.data.summary.dueAmount, 1080);
  assert.deepEqual((await call(`/admin/bills?${query}`, auth)).data.bills, first.data.bills);
  const second = await call(`/admin/bills?${query}&page=2`, auth);
  assert.equal(second.data.bills.length, 3); assert(!second.data.bills.some(row => first.data.bills.some(previous => previous.id === row.id)));
  assert.deepEqual((await call(`/admin/bills?${query}&page=99`, auth)).data, second.data);
  const due = await call(`/admin/bills?${query}&balance=DUE&q=%5BStore%5D`, auth);
  assert.equal(due.data.total, 27); assert(due.data.bills.every(row => row.storeName === "Original [Store]" && row.dueAmount === 40 && row.paidAmount === 60));
  assert.equal((await call(`/admin/bills?${query}&from=2026-11-02&to=2026-11-01`, auth)).status, 400);
  assert.equal((await call("/admin/bills?dateBasis=INVALID", auth)).status, 400);
  assert.equal((await call("/admin/bills?agentId[$ne]=x", auth)).status, 200); // unknown keys cannot become Mongo operators
  const detail = await call(`/admin/bills/${due.data.bills[0].id}`, auth); assert.equal(detail.data.bill.storeName, "Original [Store]");
  assert.equal((await call("/admin/bills/options?type=agent", auth)).status, 200);
  assert.equal((await call("/admin/order-workspace", auth)).status, 403);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canViewBills": false } });
  assert.equal((await call(`/admin/bills/${due.data.bills[0].id}`, auth)).status, 403);
  assert.equal((await call("/admin/bills/download", auth)).status, 403);
  assert.equal((await call("/admin/bills/download?format=pdf", token(a))).status, 403);
  assert.equal((await call("/admin/bills/download?format=pdf", auth)).status, 403);
  assert.equal((await fetch(origin + "/admin/bills/download?format=pdf")).status, 401);
});

const invoicePdf = bytes => {
  const standardFontDataUrl = fileURLToPath(new URL("../node_modules/pdfjs-dist/standard_fonts/", import.meta.url)).replace(/\\/g, "/");
  return getDocument({ data: new Uint8Array(bytes), standardFontDataUrl });
};
const readInvoiceText = async bytes => {
  const task = invoicePdf(bytes);
  try { return (await (await (await task.promise).getPage(1)).getTextContent()).items.map(item => item.str).join(" "); }
  finally { await task.destroy(); }
};

test("new issued invoice snapshots reuse order prices and balances in the bill preview and PDF downloads", async t => {
  const previousLayoutSetting = process.env.GST_INCLUSIVE_INVOICE_ENABLED;
  process.env.GST_INCLUSIVE_INVOICE_ENABLED = "true";
  t.after(() => {
    if (previousLayoutSetting === undefined) delete process.env.GST_INCLUSIVE_INVOICE_ENABLED;
    else process.env.GST_INCLUSIVE_INVOICE_ENABLED = previousLayoutSetting;
  });
  const a = await person("INCLUSIVE-BILL-A"), s = await shop("INCLUSIVE-BILL-S", a);
  const products = [
    { name: "Turmeric 50g", quantity: 4, uom: "chain", packetsPerChain: 10, unitPrice: 143, totalPrice: 572, gstPercentage: 5 },
    { name: "Cardamom 20g", quantity: 3, uom: "packet", unitPrice: 17.55, totalPrice: 52.65, gstPercentage: 5 },
  ];
  const order = await rawOrder("NEW-INVOICE", s, a, { products, totalAmount: 624.65, paidAmount: 100, dueAmount: 524.65, status: "CONFIRMED",
    invoicePolicy: "ON_CONFIRMATION", statusHistory: [{ status: "CONFIRMED", changedAt: new Date() }] });
  const payment = { orderId: order.orderId, agentId: a.agentId, method: "CASH", amount: 100, createdAt: new Date() };
  await Payment.collection.insertOne(payment);
  const created = await createInvoiceFromOrder(order, { generatePdf: false, throwOnError: true });
  assert.equal(created.showInclusiveRates, true);
  assert.equal(created.totalAmount, order.totalAmount);
  assert.equal(created.dueAmount, order.dueAmount);
  assert.equal(created.payments[0].amount, payment.amount);
  assert.equal(created.items[0].packetsPerChain, 10);
  assert.equal(created.items[0].gstRate, 5);
  assert(created.items[0].gstAmount > 0);
  assert.deepEqual(created.items.map(item => [item.inclusiveUnitPrice, item.uom, item.totalAmount]),
    products.map(item => [item.unitPrice, item.uom, item.totalPrice]));

  // Download from the authenticated renderer without contacting file storage.
  await Invoice.updateOne({ _id: created._id }, { $set: { pdfUrl: "https://example.invalid/existing.pdf" } });
  const saved = await Invoice.findById(created._id).lean();
  const auth = admin();
  const preview = await call("/admin/bills/" + String(created._id), auth);
  assert.equal(preview.status, 200);
  assert.equal(preview.data.bill.billAmount, order.totalAmount);
  assert.equal(preview.data.bill.dueAmount, order.dueAmount);
  assert.equal(preview.data.bill.showInclusiveRates, true);
  assert.equal(preview.data.bill.adjustment, 0);
  assert.equal(preview.data.bill.items[0].inclusiveUnitPrice, 143);
  assert.equal(preview.data.bill.items[0].uom, "chain");
  assert.equal(preview.data.bill.items[0].unitPrice, saved.items[0].unitPrice);
  const options = { headers: { Authorization: `Bearer ${auth}` } };
  const individual = await fetch(origin + "/api/invoice/download/NEW-INVOICE", options);
  const combined = await fetch(origin + "/admin/bills/download?format=pdf&q=NEW-INVOICE", options);
  assert.equal(individual.status, 200);
  assert.equal(combined.status, 200);
  const individualText = await readInvoiceText(await individual.arrayBuffer());
  assert.match(individualText, /143\.00\s+chain\s+572\.00/);
  assert.match(individualText, /17\.55\s+packet\s+52\.65/);
  assert.match(individualText, /Total incl\. GST\s+Mixed units\s+624\.65/);
  assert.equal(await readInvoiceText(await combined.arrayBuffer()), individualText);
  assert.deepEqual(await Invoice.findById(created._id).lean(), saved);
  assert.equal(await Invoice.countDocuments({ orderId: order.orderId }), 1);
  assert.deepEqual(await Payment.collection.findOne({ _id: payment._id }), payment);
  assert.deepEqual(await Order.collection.findOne({ orderId: order.orderId }), order);
});

test("bulk Bills ZIP and combined PDF preserve filtered invoice pages and report incomplete snapshots without writes", async () => {
  const a = await person("ZIP-A"), s = await shop("ZIP-S", a);
  const item = { name: "Spice", quantity: 1, unitPrice: 100, totalAmount: 105, gstRate: 5, gstAmount: 5 };
  for (let index = 0; index < 26; index++) {
    const code = `ZIP-${index}`; await rawOrder(code, s, a);
    const items = index === 25 ? Array.from({ length: 65 }, (_, line) => ({ ...item, name: `Multi-page spice ${line + 1}` })) : [item];
    await Invoice.create({ orderId: code, invoiceNumber: `BS/26-27/${index}`, invoiceDate: new Date("2026-11-01T06:00:00Z"), buyer: { name: "Original store", address: "Saved address", phone: "9123456789", gstin: "ORIGINALGST" },
      ...(index === 0 && { showStorePhone: true, showInclusiveRates: true }), items, totalAmount: items.length * 105, totalGST: items.length * 5, paidAmount: 100 });
  }
  await rawOrder("ZIP-SKIP", s, a);
  await Invoice.create({ orderId: "ZIP-SKIP", invoiceNumber: "BS/INCOMPLETE", invoiceDate: new Date("2026-11-01T06:00:00Z") });
  await rawOrder("ZIP-EXCLUDED", s, a);
  await Invoice.create({ orderId: "ZIP-EXCLUDED", invoiceNumber: "BS/OLD-DATE", invoiceDate: new Date("2026-10-01T06:00:00Z"), items: [item], totalAmount: 105 });
  const before = await Invoice.find().sort({ orderId: 1 }).lean();
  const url = origin + "/admin/bills/download?consumerId=ZIP-S&agentId=ZIP-A&from=2026-11-01&to=2026-11-01&page=2";
  const options = { headers: { Authorization: `Bearer ${admin()}` } };
  const response = await fetch(url, options);
  assert.equal(response.status, 200); assert.match(response.headers.get("content-disposition"), /bengol-invoices-.*-individual\.zip/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-invoices-included"), "26");
  assert.equal(response.headers.get("x-invoices-skipped"), "1");
  const zip = Buffer.from(await response.arrayBuffer()), names = [];
  // Read ZIP central-directory entries and validate each referenced PDF, not
  // just the archive magic or a browser's download event.
  let position = zip.readUInt32LE(zip.length - 6);
  let checkedPhoneLayouts = 0;
  let multiPageInvoice;
  const entries = zip.readUInt16LE(zip.length - 12);
  for (let index = 0; index < entries; index++) {
    assert.equal(zip.readUInt32LE(position), 0x02014b50);
    const nameLength = zip.readUInt16LE(position + 28), extraLength = zip.readUInt16LE(position + 30), commentLength = zip.readUInt16LE(position + 32);
    const size = zip.readUInt32LE(position + 20), offset = zip.readUInt32LE(position + 42), method = zip.readUInt16LE(position + 10);
    const name = zip.subarray(position + 46, position + 46 + nameLength).toString();
    names.push(name);
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    const bytes = zip.subarray(start, start + size), pdf = method === 8 ? inflateRawSync(bytes) : bytes;
    position += 46 + nameLength + extraLength + commentLength;
    if (name === "skipped-invoices.txt") {
      assert.match(pdf.toString(), /BS\/INCOMPLETE \(order ZIP-SKIP\)/);
      continue;
    }
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    if (name.startsWith("BS-26-27-25-")) multiPageInvoice = pdf;
    const phoneLayout = name.match(/^BS-26-27-([01])-/);
    if (phoneLayout) {
      const text = await readInvoiceText(pdf);
      if (phoneLayout[1] === "0") {
        assert.match(text, /Store Phone\s*:\s*9123456789/);
        assert.match(text, /Total incl\. GST/);
      } else assert.doesNotMatch(text, /Store Phone|9123456789|Total incl\. GST/);
      checkedPhoneLayouts++;
    }
  }
  assert.equal(entries, 27); assert.equal(new Set(names).size, 27); assert(names.every(name => !name.includes("/") && !name.includes("\\")));
  assert.equal(checkedPhoneLayouts, 2);

  const combined = await fetch(url + "&format=pdf", options);
  assert.equal(combined.status, 200);
  assert.match(combined.headers.get("content-type"), /application\/pdf/);
  assert.match(combined.headers.get("content-disposition"), /bengol-invoices-.*-combined\.pdf/);
  assert.match(combined.headers.get("access-control-expose-headers"), /X-Invoices-Included/);
  assert.equal(combined.headers.get("x-invoices-included"), "26");
  assert.equal(combined.headers.get("x-invoices-skipped"), "1");
  const mergedTask = invoicePdf(await combined.arrayBuffer()), originalTask = invoicePdf(multiPageInvoice);
  try {
    const merged = await mergedTask.promise, original = await originalTask.promise;
    assert(original.numPages > 1);
    assert.equal(merged.numPages, 25 + original.numPages);
    assert((await merged.getAttachments()).has("skipped-invoices.txt"));
    assert.match(Buffer.from(await merged.getAttachmentContent("skipped-invoices.txt")).toString(), /BS\/INCOMPLETE/);
    const positionedText = async page => (await page.getTextContent()).items.map(({ str, transform, width, height }) => ({ str, transform, width, height }));
    for (let page = 1; page <= original.numPages; page++) {
      const expected = await original.getPage(page), actual = await merged.getPage(page);
      assert.deepEqual(actual.view, expected.view);
      assert.deepEqual(await positionedText(actual), await positionedText(expected));
    }
    assert.match((await positionedText(await merged.getPage(original.numPages + 1))).map(item => item.str).join(" "), /BS\/26-27\/24\b/);
    assert.match((await positionedText(await merged.getPage(merged.numPages))).map(item => item.str).join(" "), /Store Phone\s*:\s*9123456789/);
  } finally {
    await Promise.all([mergedTask.destroy(), originalTask.destroy()]);
  }
  assert.deepEqual(await Invoice.find().sort({ orderId: 1 }).lean(), before); assert.equal(await Counter.countDocuments(), 0);
  assert.equal((await call("/admin/bills/download?consumerId=NO-MATCH", admin())).status, 404);
  assert.equal((await call("/admin/bills/download?format=csv", admin())).status, 400);
  const allSkipped = await call("/admin/bills/download?format=pdf&q=INCOMPLETE", admin());
  assert.equal(allSkipped.status, 422);
  assert.equal(allSkipped.data.skipped, 1);
});

test("Main cash cards and row filters agree across collection dates, agents and warehouse boundaries", async () => {
  const first = await person("FILTER-A"), other = await person("FILTER-B"), outside = await person("FILTER-W");
  for (const [agent, amount, createdAt, warehouseId] of [
    [first, 11, "2026-10-01T18:29:59Z"], [first, 12, "2026-10-01T18:30:00Z"],
    [other, 13, "2026-10-02T18:29:59Z"], [outside, 14, "2026-10-02T10:00:00Z", "WH-0000000000000017"],
  ]) {
    const store = await shop("F-" + amount, agent);
    const order = await rawOrder("CASH-" + amount, store, agent, { warehouseId: warehouseId || null });
    await Payment.collection.insertOne({ orderId: order.orderId, consumerId: store.consumerId, agentId: agent.agentId,
      amount, method: "CASH", verification: { status: "PENDING" }, createdAt: new Date(createdAt) });
  }
  const path = "/admin/cash-payments?from=2026-10-02&to=2026-10-02";
  const all = await call(path, admin());
  assert.equal(all.data.summary.pending.amount, 25);
  const one = await call(path + "&agentId=FILTER-A", admin());
  assert.deepEqual(one.data.data.map(row => row.amount), [12]);
  assert.equal(one.data.summary.pending.amount, 12);
  assert.equal(one.data.summary.pending.count, 1);
  assert.deepEqual(one.data.agentOptions.map(row => row.agentId).sort(), ["FILTER-A", "FILTER-B"]);
});

test("cash verification collector scopes filter rows and summary together without changing sales ownership", async () => {
  const a = await person("COLLECT-A"), s = await shop("COLLECT-S", a); await rawOrder("COLLECT-O", s, a);
  for (const [amount, collectedBy] of [[10, { id: "COLLECT-A", role: "AGENT" }], [20, { id: "delivery-test", role: "DELIVERY_PARTNER" }], [5, undefined]]) await Payment.create({ orderId: "COLLECT-O", consumerId: s.consumerId, agentId: a.agentId, amount, method: "CASH", ...(collectedBy && { collectedBy }), verification: { status: "PENDING" } });
  const all = await call("/admin/cash-payments", admin()); assert.equal(all.status, 200); assert.equal(all.data.summary.pending.amount, 35);
  const agents = await call("/admin/cash-payments?collectorRole=AGENT", admin()); assert.equal(agents.data.data.length, 1); assert.equal(agents.data.summary.pending.amount, 10);
  const delivery = await call("/admin/cash-payments?collectorRole=DELIVERY_PARTNER", admin()); assert.equal(delivery.data.data.length, 1); assert.equal(delivery.data.summary.pending.amount, 20); assert.equal(delivery.data.data[0].agentId, "COLLECT-A");
  assert.equal((await call("/admin/cash-payments?collectorRole=INVALID", admin())).status, 400);
  assert.equal(await Payment.countDocuments({ "verification.status": "PENDING" }), 3);
  await rawOrder("COLLECT-WH", s, a, { warehouseId: "WH-0000000000000017" });
  const foreign = await Payment.create({ orderId: "COLLECT-WH", consumerId: s.consumerId, agentId: a.agentId, amount: 40, method: "CASH", verification: { status: "PENDING" } });
  const main = await call("/admin/cash-payments", admin());
  assert.equal(main.data.summary.pending.amount, 35);
  assert.equal(main.data.data.length, 3);
  assert.equal((await call(`/admin/cash-payments/${foreign._id}`, admin())).status, 404);
  assert.equal((await call(`/admin/cash-payments/${foreign._id}/approve`, admin(), "POST", {})).status, 404);
  assert.equal((await Payment.findById(foreign._id)).verification.status, "PENDING");
});

test("Admin order workspace filters globally, pages stably, counts other statuses and retains full legacy responses", async () => {
  const a = await person("A"), s = await shop("S", a), statuses = ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"];
  for (let i = 0; i < 70; i++) await rawOrder(`PAGE-${String(i).padStart(3, "0")}`, s, a, { status: statuses[i % 7], createdAt: new Date("2026-10-28T18:30:00Z") });
  await rawOrder("EARLY", s, a, { status: "DELIVERED", createdAt: new Date("2026-10-28T18:29:59.999Z") });
  const first = await call("/admin/order-workspace?from=2026-10-29&to=2026-10-29", admin());
  assert.equal(first.status, 200); assert.equal(first.data.total, 70); assert.equal(first.data.orders.length, 25); assert.equal(first.data.counts.ALL, 70); assert.equal(first.data.counts.IN_TRANSIT, 30); assert(first.data.orders.every(o => !Object.hasOwn(o, "products")));
  const second = await call("/admin/order-workspace?from=2026-10-29&to=2026-10-29&page=2", admin());
  assert.equal(second.data.orders.length, 25); assert(!second.data.orders.some(o => first.data.orders.some(p => p.orderId === o.orderId)));
  assert.deepEqual((await call("/admin/order-workspace?from=2026-10-29&to=2026-10-29", admin())).data.orders, first.data.orders);
  const delivered = await call("/admin/order-workspace?status=DELIVERED&from=2026-10-29&to=2026-10-29&page=999&pageSize=10", admin());
  assert.equal(delivered.data.total, 10); assert.equal(delivered.data.page, 1); assert.equal(delivered.data.counts.ALL, 70); assert(delivered.data.orders.every(o => o.status === "DELIVERED"));
  const transit = await call("/admin/order-workspace?status=IN_TRANSIT&consumerId=S&agentId=A", admin()); assert.equal(transit.data.total, 30);
  const old = await call("/agent/orders/all", admin()); assert.equal(old.data.orders.length, 71); assert(old.data.orders[0].products);
});

test("order date basis uses actual transitions with India boundaries, including exports", async () => {
  const a = await person("A"), s = await shop("S", a);
  const createdAt = new Date("2026-10-25T00:00:00Z");
  await rawOrder("CONF", s, a, { createdAt, status: "CONFIRMED", statusHistory: [{ status: "PLACED", changedAt: createdAt }, { status: "CONFIRMED", changedAt: new Date("2026-10-28T18:30:00Z") }] });
  // Returning to dispatch on the 29th is not another sale confirmation.
  await rawOrder("RELEASED", s, a, { createdAt, status: "CONFIRMED", statusHistory: [
    { status: "CONFIRMED", changedAt: createdAt }, { status: "ASSIGNED", changedAt: createdAt },
    { status: "CONFIRMED", changedAt: new Date("2026-10-29T09:30:00Z") },
  ] });
  assert.deepEqual((await call("/admin/order-workspace?dateBasis=CONFIRMED&from=2026-10-25&to=2026-10-25", admin())).data.orders.map(o => o.orderId), ["RELEASED"]);
  await rawOrder("DEL", s, a, { createdAt, delivery: { deliveredAt: new Date("2026-10-29T18:29:59Z") } });
  await rawOrder("LEGACY", s, a, { createdAt, statusHistory: [{ status: "DELIVERED", changedAt: new Date("2026-10-29T00:00:00Z") }] });
  await rawOrder("OUTSIDE", s, a, { createdAt, delivery: { deliveredAt: new Date("2026-10-29T18:30:00Z") } });
  const suffix = "from=2026-10-29&to=2026-10-29";
  assert.equal((await call(`/admin/order-workspace?${suffix}`, admin())).data.total, 0);
  assert.deepEqual((await call(`/admin/order-workspace?dateBasis=CONFIRMED&${suffix}`, admin())).data.orders.map(o => o.orderId), ["CONF"]);
  assert.equal((await call(`/admin/order-workspace?dateBasis=DELIVERED&${suffix}`, admin())).data.total, 2);
  const visible = await call(`/admin/order-workspace?dateBasis=CONFIRMED&${suffix}`, admin());
  assert.equal(visible.data.orders[0].reportDate, "2026-10-28T18:30:00.000Z");
  assert(!Object.hasOwn(visible.data.orders[0], "statusHistory"));
  assert.equal((await call(`/admin/order-workspace?dateBasis=DELIVERED&q=LEGACY&${suffix}`, admin())).data.total, 1);
  assert.equal((await call("/admin/order-workspace?dateBasis=unknown", admin())).status, 400);
  const csv = await (await fetch(`${origin}/admin/order-workspace/export?dateBasis=DELIVERED&${suffix}`, { headers: { Authorization: `Bearer ${admin()}` } })).text();
  assert(csv.includes("LEGACY")); assert(csv.includes("DEL,")); assert(!csv.includes("OUTSIDE")); assert(!csv.includes("CONF,"));
});

test("store reports count original creation, page results, and separately guard and audit code access", async () => {
  const a = await person("A"), b = await person("B");
  for (let i = 0; i < 27; i++) await shop(`S${i}`, a, { currentAgentId: b.agentId, createdAt: new Date("2026-10-28T18:30:00Z"), ...(i === 0 && { status: "INACTIVE", storeName: "Store [one]" }) });
  await shop("EARLY", a, { createdAt: new Date("2026-10-28T18:29:59Z") });
  const employee = await Employee.create({ employeeId: "STORE-E", name: "Employee", email: "store@test.invalid", password: "hash", permissions: { canManageAgents: true } });
  const auth = jwt.sign({ role: "EMPLOYEE", id: String(employee._id), employeeId: employee.employeeId }, process.env.JWT_SECRET);
  for (const key of ["canViewStoreReports", "canViewDeliveryCodes", "canReviewStoreChanges", "canExtendDueDates"]) assert.equal(employee.permissions[key], false);
  assert.equal((await call("/agent/store/reports", auth)).status, 403);
  assert.equal((await call("/agent/store/reports", token(a))).status, 403);
  await Employee.updateOne({ _id: employee._id }, { "permissions.canViewStoreReports": true });
  const result = await call("/agent/store/reports?agentId=A&from=2026-10-29&to=2026-10-29", auth);
  assert.equal(result.status, 200); assert.equal(result.data.total, 27); assert.equal(result.data.retainedTotal, 28); assert.equal(result.data.stores.length, 25);
  assert(result.data.stores.every(s => s.managerId === "B" && s.registeredBy === "A" && !Object.hasOwn(s, "deliveryCode")));
  assert.equal((await call("/agent/store/reports?agentId=B", auth)).data.total, 0);
  assert.equal((await call("/agent/store/reports?q=%5Bone%5D", auth)).data.total, 1);
  assert.equal((await call("/agent/store/S0/delivery-code", auth, "POST")).status, 403);
  await Employee.updateOne({ _id: employee._id }, { "permissions.canViewDeliveryCodes": true });
  const code = await call("/agent/store/S0/delivery-code", auth, "POST");
  assert.equal(code.status, 200); assert.equal(code.data.deliveryCode, (await Store.findOne({ consumerId: "S0" })).deliveryCode);
  const audit = await AdminAudit.findOne({ action: "REVEAL_STORE_DELIVERY_CODE" }).lean();
  assert.equal(audit.actor.id, "STORE-E"); assert(!JSON.stringify(audit).includes(code.data.deliveryCode));
  await Employee.updateOne({ _id: employee._id }, { "permissions.canViewDeliveryCodes": false });
  assert.equal((await call("/agent/store/S0/delivery-code", auth, "POST")).status, 403);
  for (const query of ["from=2026-02-30", "page=-1", "agentId=A&agentId=B", "status=OTHER"]) assert.equal((await call(`/agent/store/reports?${query}`, admin())).status, 400);
});

test("workspace search and lookups resolve current names, literal punctuation and stored legacy addresses", async () => {
  const a = await person("A", { name: "Agent New Name" }), b = await person("B"), s = await shop("S", a, { storeName: "Shop [one] renamed", phone: "9998877665" }), other = await shop("OTHER", b);
  await rawOrder("FIND", s, a); await rawOrder("OTHER", other, b);
  for (const q of ["Agent New Name", "[one]", "FIND", s.phone]) { const response = await call(`/admin/order-workspace?q=${encodeURIComponent(q)}`, admin()); assert.equal(response.data.total, 1, q); assert.equal(response.data.orders[0].orderId, "FIND"); }
  const options = await call("/admin/order-workspace/options?type=store&q=%5Bone%5D", admin()); assert.equal(options.data.options.length, 1); assert.equal(options.data.options[0].value, "S");
  await Invoice.create({ orderId: "FIND", invoiceNumber: "WORKSPACE-1" });
  const detail = await call("/admin/order-workspace/FIND", admin()); assert.equal(detail.data.order.invoiceNumber, "WORKSPACE-1"); assert.equal(detail.data.order.agentName, "Agent New Name"); assert.equal(detail.data.order.storeName, "Shop [one] renamed"); assert(detail.data.order.products); assert(!Object.hasOwn(detail.data.order, "documents"));
  await Store.deleteOne({ consumerId: "S" }); const legacy = await call("/admin/order-workspace?q=FIND", admin()); assert.equal(legacy.data.orders[0].storeName, s.storeName);
});

test("workspace rejects unauthorized reads and invalid filters, including export requests", async () => {
  const a = await person("A"); const staff = await Employee.create({ employeeId: "WORK-E", name: "Employee", email: "work@test.invalid", phone: "work-staff", password: "hash", status: "ACTIVE", permissions: { canSeePaymentInfo: true } });
  const employee = jwt.sign({ role: "EMPLOYEE", id: String(staff._id), employeeId: staff.employeeId }, process.env.JWT_SECRET);
  for (const path of ["/admin/order-workspace", "/admin/order-workspace/options?type=agent", "/admin/order-workspace/export", "/admin/order-workspace/MISSING"]) {
    assert.equal((await call(path, token(a))).status, 403); assert.equal((await call(path, employee)).status, 403); assert.equal((await call(path, "")).status, 401);
  }
  for (const query of ["status=UNKNOWN", "page=-1", "page=1.5", "pageSize=1000", "from=2026-02-30", "from=2026-10-30&to=2026-10-01", "q=A&q=B", `q=${"a".repeat(101)}`]) assert.equal((await call(`/admin/order-workspace?${query}`, admin())).status, 400, query);
  assert.equal((await call("/admin/order-workspace/options?type=wrong", admin())).status, 400);
  const invalid = await fetch(origin + "/admin/order-workspace/export?status=UNKNOWN", { headers: { Authorization: `Bearer ${admin()}` } }); assert.equal(invalid.status, 400); assert.match(invalid.headers.get("content-type"), /application\/json/); assert.equal(invalid.headers.get("content-disposition"), null);
  assert.equal((await call("/admin/order-workspace/MISSING", admin())).status, 404);
});

test("filtered CSV exports every matching row across batches with formula escaping and no data mutation", async () => {
  const a = await person("A"), s = await shop("S", a);
  for (let i = 0; i < 127; i++) await rawOrder(`EXPORT-${i}`, s, a, { status: "CANCELLED", dueAmount: 99, deliveryAddress: { storeName: "=1+1", ownerName: 'Owner, "quoted"', street: "Road" } });
  await rawOrder("KEEP-OUT", s, a, { status: "DELIVERED" }); await Invoice.create({ orderId: "EXPORT-1", invoiceNumber: "CSV-1" });
  const before = await Order.find().sort({ orderId: 1 }).lean();
  const response = await fetch(origin + "/admin/order-workspace/export?status=CANCELLED&pageSize=10", { headers: { Authorization: `Bearer ${admin()}` } });
  assert.equal(response.status, 200); assert.match(response.headers.get("content-type"), /text\/csv/); assert.equal(response.headers.get("cache-control"), "no-store");
  const text = await response.text(); assert.equal(text.trim().split("\r\n").length, 128); assert(text.includes("'=1+1")); assert(text.includes('"Owner, ""quoted"""')); assert(text.includes("CSV-1")); assert(!text.includes("KEEP-OUT")); assert(!text.includes(",99,"));
  assert.deepEqual(await Order.find().sort({ orderId: 1 }).lean(), before); assert.equal(await Counter.countDocuments(), 0);
});

test("paged workspace substantially reduces order payload versus the unchanged full-list API", async () => {
  const a = await person("A"), s = await shop("S", a);
  const sample = await rawOrder("SEED", s, a);
  await Order.collection.insertMany(Array.from({ length: 999 }, (_, i) => ({ ...sample, _id: new mongoose.Types.ObjectId(), orderId: `MEASURE-${i}`, products: Array.from({ length: 4 }, () => ({ name: "Sample spice", quantity: 10, unitPrice: 10, totalPrice: 100, uom: "packet" })) })));
  const measure = async path => { const start = performance.now(), response = await fetch(origin + path, { headers: { Authorization: `Bearer ${admin()}` } }), body = await response.text(); assert.equal(response.status, 200); return { bytes: Buffer.byteLength(body), milliseconds: performance.now() - start }; };
  const before = await measure("/agent/orders/all"), after = await measure("/admin/order-workspace");
  assert(after.bytes < before.bytes * 0.1);
  console.log("ORDER_WORKSPACE_MEASUREMENT", JSON.stringify({ fixtureOrders: 1000, before, after, note: "Isolated fixture measurement; not production latency" }));
});

test("Agent mobile order lists lower payload without leaking other stores or changing existing history", async () => {
  const agent = await person("MOBILE-A");
  const outsider = await person("MOBILE-B");
  const store = await shop("MOBILE-S", agent);
  const privateStore = await shop("PRIVATE-S", outsider);
  const sample = await rawOrder("MOBILE-0", store, agent, {
    products: Array.from({ length: 4 }, (_, index) => ({
      name: `Spice ${index + 1}`, uom: "packet", quantity: 10, unitPrice: 2.5, totalPrice: 25, image: "https://test.invalid/product.jpg",
    })),
    statusHistory: [{ status: "CONFIRMED", changedAt: new Date(), changedBy: { id: "staff", role: "ADMIN" } }],
  });
  await Order.collection.insertMany(Array.from({ length: 999 }, (_, index) => ({
    ...sample, _id: new mongoose.Types.ObjectId(), orderId: `MOBILE-${index + 1}`,
    ...(index % 2 === 0 && { paidAmount: 10, dueAmount: 90 }),
    ...(index === 1 && { status: "CANCELLED" }),
  })));
  await rawOrder("PRIVATE-O", privateStore, outsider);
  await Payment.create({ orderId: sample.orderId, consumerId: store.consumerId, agentId: agent.agentId, amount: 30, method: "CASH", verification: { status: "PENDING" } });

  const auth = token(agent);
  const history = await call("/agent/orders/my-orders", auth);
  const completed = await call("/agent/orders/my-orders?view=mobile-completed", auth);
  const due = await call("/agent/orders/due-orders?view=mobile", auth);
  const legacyStore = await call(`/agent/orders/store/${store.consumerId}`, auth);
  const mobileStore = await call(`/agent/orders/store/${store.consumerId}?view=mobile`, auth);
  for (const result of [history, completed, due, legacyStore, mobileStore]) assert.equal(result.status, 200);
  assert.equal(history.data.orders.length, 1000);
  assert.equal(completed.data.orders.length, 499);
  assert.equal(due.data.data.length, 500);
  assert.equal(mobileStore.data.orders.length, 1000);
  const listed = completed.data.orders.find(order => order.orderId === sample.orderId);
  assert.deepEqual(listed.products[0], { name: "Spice 1", image: "https://test.invalid/product.jpg" });
  assert.equal(listed.cashVerification.pending, 30);
  assert.equal(listed.deliveryAddress.phone, undefined);
  assert.equal(listed.statusHistory, undefined);
  assert.equal((await call(`/agent/orders/mine/${sample.orderId}`, auth)).data.order.statusHistory.length, 1);
  assert.equal((await call("/agent/orders/mine/PRIVATE-O", auth)).status, 404);
  await Return.collection.insertMany([
    { returnId: "EARLIER", orderId: sample.orderId, consumerId: store.consumerId, createdAt: new Date(1) },
    { returnId: "LATEST", orderId: sample.orderId, consumerId: store.consumerId, createdAt: new Date(2) },
    { returnId: "PRIVATE", orderId: "PRIVATE-O", consumerId: privateStore.consumerId, createdAt: new Date() },
  ]);
  const returnHistory = await call(`/returns/my-returns?orderId=${sample.orderId}`, auth);
  assert.deepEqual(returnHistory.data.data.map(row => row.returnId), ["LATEST"]);
  assert.deepEqual((await call("/returns/my-returns?orderId=PRIVATE-O", auth)).data.data, []);
  assert.equal((await call("/returns/my-returns", auth)).data.count, 2);

  const bytes = result => Buffer.byteLength(JSON.stringify(result.data));
  const measurement = { history: [bytes(history), bytes(completed)], store: [bytes(legacyStore), bytes(mobileStore)] };
  assert(measurement.history[1] < measurement.history[0] / 2);
  assert(measurement.store[1] < measurement.store[0] / 2);
  console.log("AGENT_ORDER_PAYLOAD_BYTES", JSON.stringify(measurement));
});

test("Agent compact profile and unread summary only return requested personal data", async () => {
  const agent = await person("MOBILE-A", { bankDetails: { accountNumber: "1234" }, applicationHistory: [{ version: 1 }] });
  const outsider = await person("MOBILE-B");
  const auth = token(agent);
  const legacy = await call("/agent/profile", auth);
  const mobile = await call("/agent/profile?view=mobile", auth);
  assert.equal(legacy.data.agent.documents.aadhaar, "a");
  assert.equal(mobile.data.agent._id, String(agent._id));
  assert.deepEqual(mobile.data.agent.documents, { photo: "photo" });
  assert.equal(mobile.data.agent.bankDetails, undefined);
  assert.equal(mobile.data.agent.applicationHistory, undefined);
  await Notification.collection.insertMany([
    ...Array.from({ length: 301 }, (_, index) => ({
      recipientId: agent._id, recipientModel: "Agent", title: "Fixture", message: "Example notification",
      isRead: index % 2 === 0 && index !== 0, createdAt: new Date(1_000 + index),
    })),
    { recipientId: outsider._id, recipientModel: "Agent", title: "Private", message: "Another agent", isRead: false, createdAt: new Date() },
  ]);
  const notifications = await call("/api/notifications", auth);
  const unread = await call("/api/notifications?view=unread", auth);
  assert.equal(notifications.data.length, 300);
  assert.equal(notifications.data.filter(item => !item.isRead).length, 150);
  assert.deepEqual(unread.data, { unreadCount: 150 });
  console.log("AGENT_NOTIFICATION_PAYLOAD_BYTES", Buffer.byteLength(JSON.stringify(notifications.data)), Buffer.byteLength(JSON.stringify(unread.data)));
  assert.equal((await call("/agent/dashboard?from=1900-01-01&to=2100-01-01", auth)).status, 400);
});

before(async () => {
  // No PDF upload in this suite may reach the real file service.
  cloudinary.uploader.upload_stream = (options, callback) => new Writable({ write(chunk, encoding, done) { done(); }, final(done) { callback(null, { secure_url: "https://example.invalid/synthetic-invoice.pdf" }); done(); } });
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" }, binary: { version: "7.0.14" } });
  await mongoose.connect(replica.getUri(), { dbName: "isolated-enhancement-tests" });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  const app = express();
  app.use("/webhooks/razorpay", deliveryQrWebhookRoutes);
  app.use(express.json());
  app.post("/auth/employee/login", employeeLogin);
  app.use("/api/warehouses", warehouseRoutes);
  app.use("/admin", adminRoutes); app.use("/agent/orders", orderRoutes); app.use("/agent/store", storeRoutes);
  app.use("/returns", returnRoutes); app.use("/api/invoice", invoiceRoutes); app.use("/agent", agentRoutes);
  app.use("/delivery-partner", deliveryRoutes); app.use("/employee", employeeRoutes); app.use("/products", productRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/targets", targetRoutes);
  app.use("/api/incentives", incentiveRoutes);
  app.use((err, req, res, next) => res.status(err.status || 500).json({ success: false, message: err.message }));
  server = app.listen(0, "127.0.0.1"); await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
}, { timeout: 180000 });
beforeEach(async () => { for (const model of Object.values(mongoose.models)) await model.deleteMany({}); });
after(async () => { if (server) await new Promise((resolve) => server.close(resolve)); await mongoose.disconnect(); await replica?.stop(); });

test("bulk confirmation freezes a filtered selection across pages and excludes deselected orders", async () => {
  const a = await person("BULK-A"), s = await shop("BULK-S", a), p = await partner("BULK-P");
  const stock = await Product.create({ name: "Bulk spice", sku: "BULK-PROD", title: "Spice", category: "Spices", uom: "packet", stock: 100, price: 10,
    images: { front: { url: "front", publicId: "front" }, back: { url: "back", publicId: "back" } } });
  await DispatchMapping.create({ agentId: a.agentId, partnerId: p._id, enabled: true });
  const orders = Array.from({ length: 25 }, (_, index) => `BULK-${index + 1}`);
  const excluded = [orders[0], orders[12], orders[24]];
  for (const orderId of orders) await rawOrder(orderId, s, a, { status: "PLACED", paidAmount: 0, dueAmount: 100,
    ...(orderId === orders[1] && { invoicePolicy: "ON_CONFIRMATION" }) });
  await rawOrder("BULK-CANCELLED", s, a, { status: "CANCELLED" });
  const path = "/admin/order-workspace/bulk-confirmation";
  const jwtToken = token(a);
  const selection = { allFiltered: true, filters: { consumerId: s.consumerId, status: "PLACED" }, excludedOrderIds: excluded };
  assert.equal((await call(`${path}/preview`, jwtToken, "POST", selection)).status, 403);
  const preview = await call(`${path}/preview`, admin(), "POST", selection);
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.deepEqual([preview.data.count, preview.data.totalAmount, preview.data.processed], [22, 2200, 0]);
  await rawOrder("BULK-NEW", s, a, { status: "PLACED" });
  const batch = `${path}/${preview.data.batchId}`;
  for (let offset = 0; offset < preview.data.count; offset += 1) {
    const result = await call(`${batch}/advance`, admin(), "POST", { offset });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.processed, offset + 1, JSON.stringify(result.data));
    if (offset === 0) assert.equal((await call(`${batch}/advance`, admin(), "POST", { offset })).data.processed, 1);
  }
  const result = await call(batch, admin());
  assert.deepEqual([result.data.confirmed, result.data.skipped, result.data.failed], [22, 0, 0]);
  assert.deepEqual(new Set(result.data.results.map(item => item.orderId)), new Set(orders.filter(orderId => !excluded.includes(orderId))));
  assert.deepEqual(new Set(await Order.distinct("orderId", { status: "PLACED" })), new Set([...excluded, "BULK-NEW"]));
  assert.equal(await Invoice.countDocuments({ orderId: orders[1] }), 1);
  assert.equal(await Notification.countDocuments({ recipientId: p._id }), 22);
  assert.equal((await Order.findOne({ orderId: orders[1] })).statusHistory.filter(entry => entry.status === "CONFIRMED").length, 1);
  assert.equal((await Product.findById(stock._id)).stock, 100);
});

test("bulk confirmation reports stale and failed orders independently and enforces warehouse permissions on every advance", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const north = "WH-0000000000000001", south = "WH-0000000000000002";
  await Warehouse.create([{ warehouseId: north, name: "North" }, { warehouseId: south, name: "South" }]);
  const a = await person("BULK-WH-A"), s = await shop("BULK-WH-S", a), p = await partner("BULK-MAIN-P");
  await DispatchMapping.create({ agentId: a.agentId, partnerId: p._id, enabled: true });
  const staff = await Employee.create({ employeeId: "BULK-E", name: "Bulk reviewer", email: "bulk-employee@test.invalid", password: "hash",
    permissions: { canGetAllOrders: true } });
  await WarehouseMembership.create([{ employee: staff._id, warehouseId: north, permissions: { canGetAllOrders: true, canConfirmOrders: true } },
    { employee: staff._id, warehouseId: south, permissions: { canGetAllOrders: true, canConfirmOrders: true } }]);
  const auth = jwt.sign({ role: "EMPLOYEE", id: String(staff._id), employeeId: staff.employeeId }, process.env.JWT_SECRET);
  for (const orderId of ["WH-CHANGED", "WH-FAILED", "WH-OK", "WH-INDIVIDUAL"]) await rawOrder(orderId, s, a, { status: "PLACED", warehouseId: north, invoicePolicy: "ON_CONFIRMATION" });
  await rawOrder("WH-REMOTE", s, a, { status: "PLACED", warehouseId: south });
  const path = `/api/warehouses/${north}/orders/bulk-confirmation`;
  const selection = { orderIds: ["WH-CHANGED", "WH-FAILED", "WH-OK", "WH-INDIVIDUAL", "WH-REMOTE"] };
  assert.equal((await call("/admin/order-workspace/bulk-confirmation/preview", auth, "POST", selection)).status, 403);
  const preview = await call(`${path}/preview`, auth, "POST", selection);
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.deepEqual([preview.data.count, preview.data.unavailable], [4, 1]);
  const batch = `${path}/${preview.data.batchId}`;
  assert.equal((await call(`/api/warehouses/${south}/orders/bulk-confirmation/${preview.data.batchId}`, auth)).status, 404);
  await Order.updateOne({ orderId: "WH-CHANGED" }, { $inc: { revision: 1 } });
  const individual = await call(`/api/warehouses/${north}/orders/WH-INDIVIDUAL/confirm`, auth, "PUT", { expectedRevision: 0 });
  assert.equal(individual.status, 200, JSON.stringify(individual.data));
  await waitForStoreRelease(s.consumerId);
  const advance = offset => call(`${batch}/advance`, auth, "POST", { offset });
  assert.equal((await advance(0)).data.skipped, 1);
  await WarehouseMembership.updateOne({ employee: staff._id, warehouseId: north }, { $set: { "permissions.canConfirmOrders": false } });
  assert.equal((await advance(1)).status, 403);
  await WarehouseMembership.updateOne({ employee: staff._id, warehouseId: north }, { $set: { "permissions.canConfirmOrders": true } });
  const create = Invoice.create;
  Invoice.create = function (documents, ...args) {
    if (documents[0]?.orderId === "WH-FAILED") throw new Error("Synthetic invoice failure");
    return create.call(this, documents, ...args);
  };
  try { assert.equal((await advance(1)).data.failed, 1); }
  finally { Invoice.create = create; }
  const concurrent = await Promise.all([advance(2), advance(2)]);
  assert(concurrent.every(reply => reply.status === 200));
  const completed = await advance(3);
  assert.equal(completed.data.complete, true, JSON.stringify(completed.data));
  assert.deepEqual([completed.data.confirmed, completed.data.skipped, completed.data.failed], [1, 2, 1]);
  const failed = (await call(`${batch}?outcome=FAILED`, auth)).data.results;
  assert.deepEqual(failed.map(item => item.orderId), ["WH-FAILED"]);
  assert.match(failed[0].reason, /Confirmation failed/);
  const skipped = (await call(`${batch}?outcome=SKIPPED`, auth)).data.results;
  assert.deepEqual(skipped.map(item => item.orderId), ["WH-CHANGED", "WH-INDIVIDUAL"]);
  assert.equal((await Order.findOne({ orderId: "WH-FAILED" })).status, "PLACED");
  assert.equal((await Order.findOne({ orderId: "WH-REMOTE" })).status, "PLACED");
  assert.equal((await Order.findOne({ orderId: "WH-OK" })).status, "CONFIRMED");
  assert.equal(await Invoice.countDocuments(), 2);
  assert.equal(await Notification.countDocuments({ recipientId: p._id }), 0);
});

test("nearest orders group by store before pagination and obey date, status and warehouse boundaries", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const a = await person("DIST-A"), b = await person("DIST-B"), c = await person("DIST-C");
  const north = "WH-0000000000000001", south = "WH-0000000000000002";
  await Warehouse.create([{ warehouseId: north, name: "North", location: { latitude: 22.5, longitude: 88.5 } },
    { warehouseId: south, name: "South", location: { latitude: 22, longitude: 88.5 } }]);
  await Agent.updateOne({ _id: b._id }, { $set: { warehouseId: north } });
  await Agent.updateOne({ _id: c._id }, { $set: { warehouseId: south } });
  const makeStore = (key, person, latitude) => shop(key, person, { location: { latitude, longitude: latitude === 0 ? 0 : 88.5 } });
  const near = await makeStore("NEAR", a, 22.5), far = await makeStore("FAR", a, 22.6), absent = await makeStore("MISSING", a, 0);
  const northern = await makeStore("NORTH", b, 22.5), southern = await makeStore("SOUTH", c, 22);
  const date = new Date("2026-10-30T12:00:00Z");
  const record = (id, store, person, extra = {}) => rawOrder(id, store, person, { status: "ASSIGNED", createdAt: date, ...extra });
  await record("N1", near, a); await record("N2", near, a); await record("F1", far, a); await record("M1", absent, a);
  await record("OLD", near, a, { createdAt: new Date("2026-10-01T12:00:00Z") });
  await record("OTHER-STATUS", near, a, { status: "CANCELLED" });
  await record("W1", northern, b, { warehouseId: north });
  await record("W2", southern, c, { warehouseId: south });
  await record("MOVED", southern, b, { warehouseId: north });
  const base = "/admin/order-workspace/nearest";
  const filters = "latitude=22.5&longitude=88.5&status=ASSIGNED&from=2026-10-30&to=2026-10-30&pageSize=1";
  assert.equal((await call(`${base}?latitude=0&longitude=0`, admin())).status, 400);
  assert.equal((await call(`${base}?${filters}`, token(a))).status, 403);
  const main = await call(`${base}?${filters}`, admin());
  assert.equal(main.status, 200, JSON.stringify(main.data));
  assert.deepEqual([main.data.total, main.data.missing, main.data.stores[0].orderCount, main.data.stores[0].distanceKm], [3, 1, 2, 0]);
  assert.deepEqual(new Set(main.data.stores[0].orders.map(order => order.orderId)), new Set(["N1", "N2"]));
  const second = (await call(`${base}?${filters}&page=2`, admin())).data.stores[0];
  assert.equal(second.consumerId, "FAR"); assert(Math.abs(second.distanceKm - 11.119) < 0.01);
  assert.equal((await call(`${base}?${filters}&page=3`, admin())).data.stores[0].distanceKm, null);
  const scoped = await call(`/api/warehouses/${north}/orders/nearest?latitude=22&longitude=88.5`, admin());
  assert.equal(scoped.status, 200, JSON.stringify(scoped.data));
  assert.deepEqual(scoped.data.stores.map(row => [row.consumerId, row.distanceKm, row.orders[0].orderId]), [["NORTH", 0, "W1"], ["SOUTH", null, "MOVED"]]);
  const user = await Employee.create({ employeeId: "DIST-E", name: "Test employee", email: "distance@test.invalid", password: "hash", permissions: { canGetAllOrders: true } });
  const jwtToken = jwt.sign({ id: String(user._id), employeeId: user.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  assert.equal((await call(`/api/warehouses/${north}/orders/nearest`, jwtToken)).status, 404);
});

test("warehouse setup isolates office access, preserves order ownership, and keeps checkout closed for assigned agents", async t => {
  assert.equal((await call("/api/warehouses", admin())).status, 404);
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const create = name => call("/api/warehouses", admin(), "POST", { requestId: id(), warehouse: {
    name, status: "ACTIVE", address: { street: "Test road", city: "Kolkata", state: "West Bengal", pincode: "700001" },
    location: { latitude: 22.5, longitude: 88.3 }, contact: { name: "Contact", phone: "9123456789", email: "" },
  } });
  const one = await create("Warehouse 1"), two = await create("Warehouse 2");
  assert.equal(one.status, 200, JSON.stringify(one.data)); assert.equal(two.status, 200);
  const a = one.data.warehouse.warehouseId, b = two.data.warehouse.warehouseId;
  const aPath = `/api/warehouses/${a}`, bPath = `/api/warehouses/${b}`;
  const fieldAgent = await person("WH-AGENT"), store = await shop("WH-STORE", fieldAgent);
  await rawOrder("WH-MAIN-ORDER", store, fieldAgent);
  await rawOrder("WH-ORDER", store, fieldAgent, { warehouseId: a });
  const items = [{ name: "Spice", quantity: 1, unitPrice: 100, totalAmount: 100, gstRate: 0 }];
  const warehouseInvoice = await Invoice.create({ orderId: "WH-ORDER", invoiceNumber: "WH-INVOICE", buyer: { name: "Warehouse buyer" }, items, totalAmount: 100 });
  await Invoice.create({ orderId: "WH-MAIN-ORDER", invoiceNumber: "MAIN-INVOICE", buyer: { name: "Main buyer" }, items, totalAmount: 100 });
  const staff = await Employee.create({ employeeId: "WH-E", name: "Warehouse staff", email: "warehouse@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const assign = (path, role, personId, options) => call(`${path}/staff/${role}/${personId}`, admin(), "PUT", { requestId: id(), assigned: true, expectedRevision: 0, ...options });
  assert.equal((await call(aPath, auth)).status, 404);
  assert.equal((await assign(aPath, "EMPLOYEE", staff._id, { permissions: { canGetAllOrders: true, canViewStores: true, canViewBills: true } })).status, 200);
  assert.equal((await assign(bPath, "EMPLOYEE", staff._id, { permissions: { canViewDashboardSummary: true } })).status, 200);
  assert.equal((await call("/admin/order-workspace", auth)).status, 403);
  assert.equal((await call(`${aPath}/staff?role=EMPLOYEE`, auth)).status, 403);
  assert.deepEqual((await call(`${aPath}/orders`, auth)).data.orders.map(order => order.orderId), ["WH-ORDER"]);
  assert.equal((await call(`${bPath}/orders`, auth)).status, 403);
  assert.equal((await call(`${bPath}/orders/export`, auth)).status, 403);
  assert.deepEqual((await call(`${aPath}/bills`, auth)).data.bills.map(bill => bill.invoiceNumber), ["WH-INVOICE"]);
  assert.deepEqual((await call("/admin/bills", admin())).data.bills.map(bill => bill.invoiceNumber), ["MAIN-INVOICE"]);
  await Invoice.create({ orderId: "NO-LINKED-ORDER", invoiceNumber: "ORPHAN-INVOICE", items, totalAmount: 100 });
  const exportPdf = async (route, credential) => {
    const response = await fetch(`${origin}${route}?format=pdf&warehouseId=${b}`, { headers: { Authorization: `Bearer ${credential}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-invoices-included"), "1");
    return readInvoiceText(await response.arrayBuffer());
  };
  const scoped = await exportPdf(`${aPath}/bills/download`, auth);
  assert.match(scoped, /WH-INVOICE/);
  assert.doesNotMatch(scoped, /MAIN-INVOICE|ORPHAN-INVOICE/);
  const main = await exportPdf("/admin/bills/download", admin());
  assert.match(main, /MAIN-INVOICE/);
  assert.doesNotMatch(main, /WH-INVOICE|ORPHAN-INVOICE/);
  assert.equal((await call(`${bPath}/bills/download?format=pdf`, auth)).status, 403);
  assert.equal((await call(`${aPath}/bills/download?format=zip&q=MAIN-INVOICE`, auth)).status, 404);
  assert.equal((await call(`/admin/bills/${warehouseInvoice._id}`, admin())).status, 404);
  assert.equal((await call("/api/invoice/download/WH-ORDER", admin())).status, 404);
  assert.equal((await call(`${bPath}/dashboard`, auth)).data.sales.orderValue, 0);
  assert.equal((await call(`${aPath}/orders/WH-MAIN-ORDER`, auth)).status, 404);
  assert.equal((await call("/admin/order-workspace/WH-ORDER", admin())).status, 404);
  assert.equal((await call("/agent/orders/WH-ORDER/cancel", admin(), "PUT", { reason: "Wrong scope" })).status, 404);
  assert.equal((await call("/agent/orders/all", admin())).data.orders.some(order => order.orderId === "WH-ORDER"), false);
  assert.equal((await call(`${aPath}/stores`, auth)).data.total, 0);
  assert.equal((await assign(aPath, "AGENT", fieldAgent._id)).status, 200);
  assert.equal((await call(`${aPath}/stores`, auth)).data.total, 1);
  assert.equal((await call("/agent/orders", token(fieldAgent), "POST", { consumerId: store.consumerId,
    paymentMode: "CASH", paidAmount: 0, products: [{ name: "Test" }] })).status, 409);
  assert.equal((await assign(bPath, "AGENT", fieldAgent._id, { expectedRevision: 1 })).status, 200);
  assert.equal((await call(`${aPath}/stores`, auth)).data.total, 0);
  assert.equal((await Order.findOne({ orderId: "WH-ORDER" })).warehouseId, a);
  assert.equal((await Order.findOne({ orderId: "WH-MAIN-ORDER" })).warehouseId, undefined);
  const removed = await assign(aPath, "EMPLOYEE", staff._id, { assigned: false, expectedRevision: 1 });
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  assert.equal((await call(`${aPath}/orders`, auth)).status, 404);
  assert.equal((await call(`${aPath}/bills/download?format=pdf`, auth)).status, 404);
  const driver = await partner("WH-P");
  await rawOrder("WH-ACTIVE", store, fieldAgent, { status: "CONFIRMED" });
  assert.equal((await assign(aPath, "DELIVERY_PARTNER", driver._id)).status, 200);
  assert.equal((await call("/agent/orders/WH-ACTIVE/assign", admin(), "PUT", { partnerId: String(driver._id) })).status, 404);
});

test("warehouse stock transfer previews scope, reconcile Main stock and reject stale confirmations", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  process.env.WAREHOUSE_INVENTORY_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; delete process.env.WAREHOUSE_INVENTORY_ENABLED; });
  const product = await Product.create({ name: "Warehouse spice", sku: "WH-SPICE", title: "Warehouse spice", category: "Spices", uom: "packet", stock: 100, price: 10, images: { front: { url: "front", publicId: "front" }, back: { url: "back", publicId: "back" } } });
  const { warehouse } = (await call("/api/warehouses", admin(), "POST", { requestId: id(), warehouse: {
    name: "Warehouse stock", status: "ACTIVE", address: { street: "Test road", city: "Kolkata", state: "West Bengal", pincode: "700001" },
    location: { latitude: 22.5, longitude: 88.3 }, contact: { name: "Contact", phone: "9123456789", email: "" },
  } })).data;
  const inventory = `/api/warehouses/${warehouse.warehouseId}/inventory`;
  assert.equal((await call(inventory, admin())).data.items[0].available, 0);
  const preview = quantity => call(`${inventory}/preview`, admin(), "POST", { kind: "ALLOCATE", productId: String(product._id), quantity, reason: "Physical transfer" });
  const first = await preview(30), stale = await preview(20);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.deepEqual([first.data.before.main, first.data.after.main, first.data.after.warehouse], [100, 70, 30]);
  const command = { requestId: id(), confirmationToken: first.data.confirmationToken };
  const confirm = body => call(`${inventory}/confirm`, admin(), "POST", body);
  const committed = await confirm(command); assert.equal(committed.status, 200, JSON.stringify(committed.data));
  assert.equal((await confirm(command)).data.alreadyProcessed, true);
  assert.equal((await confirm({ requestId: id(), confirmationToken: stale.data.confirmationToken })).status, 409);
  assert.equal((await preview(1000)).status, 409);
  assert.equal((await preview(1.5)).status, 400);
  const balance = await WarehouseStock.findOne({ warehouseId: warehouse.warehouseId, product: product._id }).lean();
  assert.equal(balance.available + (await Product.findById(product._id)).stock, 100);
  assert.equal(await AdminAudit.countDocuments({ action: "WAREHOUSE_STOCK_MOVEMENT", outcome: "COMPLETED" }), 1);
});

test("block/deactivate revoke tokens; reactivate needs a fresh login; management requires permission", async () => {
  const a = await person("A"); const old = token(a);
  assert.equal((await call("/agent/profile", old)).status, 200);
  assert.equal((await call("/admin/agents/A/access", old, "POST", { action: "BLOCK", reason: "Test", requestId: id() })).status, 403);
  const operation = { action: "BLOCK", reason: "Test block", requestId: id() };
  assert.equal((await call("/admin/agents/A/access", admin(), "POST", operation)).status, 200);
  assert.equal((await call("/admin/agents/A/access", admin(), "POST", operation)).data.alreadyProcessed, true);
  assert.equal((await call("/agent/profile", old)).status, 401);
  assert.equal((await call("/admin/agents/A/access", admin(), "POST", { action: "REACTIVATE", reason: "Back", requestId: id() })).status, 200);
  assert.equal((await call("/agent/profile", old)).status, 401);
  const fresh = await Agent.findById(a._id);
  assert.equal((await call("/agent/profile", token(fresh))).status, 200);
  await call("/admin/agents/A/access", admin(), "POST", { action: "DEACTIVATE", reason: "Resigned", requestId: id() });
  assert.equal((await call("/agent/profile", token(fresh))).status, 401);
  assert.equal(await AdminAudit.countDocuments({ outcome: "COMPLETED" }), 3);
});

test("office store edits require field-specific rights and stale requests cannot overwrite them", async () => {
  const { a, s, p, q, orderId, body, editPath } = await draftFixture();
  await waitForStoreRelease(s.consumerId);
  const original = await Order.findOne({ orderId }).lean();
  const staff = await Employee.create({ employeeId: "STORE-EDIT-E", name: "Store editor", email: "store-edit@test.invalid", password: "hash",
    permissions: { canViewStores: true, canEditStores: true } });
  const staffToken = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const path = `/admin/stores/${s.consumerId}`;
  const patch = (changes, expectedDetailsVersion = 0, auth = staffToken) =>
    call(path, auth, "PATCH", { changes, expectedDetailsVersion, expectedOwnershipVersion: 0 });
  assert.equal((await call("/admin/stores", token(a))).status, 403);
  assert.equal((await patch({ storeType: "WHOLESALER" })).status, 403);
  assert.equal((await patch({ currentAgentId: "B" })).status, 400);
  assert.equal((await patch({ location: { latitude: 45, longitude: 88 } })).status, 400);
  assert.equal((await patch({ gstNumber: "bad GST" })).status, 400);
  const submitted = await call(`/agent/store/${s.consumerId}/change-requests`, token(a), "POST", {
    changes: { storeName: "Old proposed name" }, clientRequestId: id(),
  });
  assert.equal(submitted.status, 201);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call("/admin/stores?pending=YES&creator=A&manager=A&location=700001", staffToken)).data.total, 1);
  assert.equal((await patch({ storeName: "Office name", phone: "9123456789", location: { latitude: 22.6, longitude: 88.4 } })).status, 200);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await patch({ storeName: "Stale direct edit" })).status, 409);
  await waitForStoreRelease(s.consumerId);
  const pending = await call(`/agent/store/change-requests?consumerId=${s.consumerId}`, admin());
  assert.equal(pending.data.requests[0].approvalStale, true);
  const decisionPath = `/agent/store/change-requests/${submitted.data.request._id}`;
  assert.equal((await call(decisionPath, staffToken, "PUT", { decision: "APPROVED", reason: "Review" })).status, 403);
  const stale = await call(decisionPath, admin(), "PUT", { decision: "APPROVED", reason: "Review" });
  assert.equal(stale.status, 409);
  assert.match(stale.data.message, /stale request/);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(decisionPath, admin(), "PUT", { decision: "REJECTED", reason: "Already corrected by office" })).status, 200);
  await waitForStoreRelease(s.consumerId);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canEditStores": false, "permissions.canChangeStoreType": true } });
  assert.equal((await patch({ storeName: "No permission" }, 1)).status, 403);
  assert.equal((await patch({ storeType: "WHOLESALER" }, 1)).status, 200);
  await waitForStoreRelease(s.consumerId);
  assert.deepEqual(await Order.findOne({ orderId }).lean(), original);
  const result = await call("/admin/stores?search=9123456&storeType=WHOLESALER&pending=NO", staffToken);
  const [view] = result.data.stores;
  assert.deepEqual([view.storeName, view.registeredBy, view.currentAgentId, view.storeType, view.pendingRequest], ["Office name", "A", "A", "WHOLESALER", false]);
  assert.equal(view.deliveryCode, undefined);
  assert.equal(await AdminAudit.countDocuments({ action: "EDIT_STORE_DETAILS" }), 2);
  await Product.updateOne({ _id: p._id }, { blockedStoreTypes: ["WHOLESALER"] });
  await Product.updateOne({ _id: q._id }, { wholesalerPrice: 15, wholesalerMinOrderQty: 10 });
  const catalogue = await call(`/agent/store/${s.consumerId}/products`, token(a));
  assert.equal(catalogue.data.store.storeType, "WHOLESALER");
  assert.deepEqual(catalogue.data.products.map(item => [item.sku, item.effectivePrice]), [[q.sku, 15]]);
  const draft = (await call(editPath, token(a))).data;
  assert.equal(draft.pricingReview.storeType, "WHOLESALER");
  assert.equal(draft.pricingReview.previousStoreType, "RETAILER");
  assert.equal(draft.restrictedProducts[0].name, p.name);
  assert.equal((await call(editPath, token(a), "PUT", { ...body, expectedTotal: 150 })).status, 409);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(editPath, token(a), "PUT", { ...body, expectedTotal: 150, reviewedStoreTypeVersion: draft.pricingReview.version })).status, 200);
  await waitForStoreRelease(s.consumerId);
  const edited = await Order.findOne({ orderId }).lean();
  assert.equal(edited.totalAmount, 150);
  assert.deepEqual([edited.dueDate, edited.creditPolicy, edited.deliveryAddress, edited.agentId],
    [original.dueDate, original.creditPolicy, original.deliveryAddress, original.agentId]);
  const placed = await call("/agent/orders", token(a), "POST", { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0, requestId: id(),
    products: [{ productId: String(q._id), name: q.name, uom: q.uom, quantity: 10, unitPrice: 15 }],
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  assert.equal((await Order.findOne({ orderId: placed.data.orderId })).creditPolicy.days, 10);
  await waitForStoreRelease(s.consumerId);
});

test("store photo upload checks edit permission before opening the upload stream and audits the replacement", async () => {
  const a = await person("PHOTO-A");
  const oldPhoto = { url: "https://example.invalid/old.png", publicId: "old-store-photo" };
  const s = await shop("PHOTO-S", a, { image: oldPhoto });
  const staff = await Employee.create({ employeeId: "STORE-PHOTO-E", name: "Store type editor", email: "store-photo@test.invalid", password: "hash",
    permissions: { canChangeStoreType: true } });
  const staffToken = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const photo = { url: "https://example.invalid/store.png", publicId: "new-store-photo" };
  let uploads = 0;
  const upload = cloudinary.uploader.upload_stream;
  cloudinary.uploader.upload_stream = (options, callback) => {
    uploads += 1;
    assert.deepEqual(options.allowed_formats, ["jpg", "jpeg", "png"]);
    return new Writable({ write(chunk, encoding, done) { done(); }, final(done) { callback(null, { secure_url: photo.url, public_id: photo.publicId }); done(); } });
  };
  const sendPhoto = async auth => {
    const body = new FormData();
    body.set("changes", "{}"); body.set("expectedDetailsVersion", "0"); body.set("expectedOwnershipVersion", "0");
    body.set("image", new Blob(["test photo"], { type: "image/png" }), "store.png");
    const response = await fetch(`${origin}/admin/stores/${s.consumerId}`, { method: "PATCH", headers: { Authorization: `Bearer ${auth}` }, body });
    await response.json();
    return response.status;
  };
  try {
    assert.equal(await sendPhoto(staffToken), 403);
    assert.equal(uploads, 0);
    assert.equal(await sendPhoto(admin()), 200);
    assert.equal(uploads, 1);
    assert.deepEqual((await Store.findById(s._id).lean()).image, photo);
    const audit = await AdminAudit.findOne({ consumerIds: s.consumerId, action: "EDIT_STORE_DETAILS" }).lean();
    assert.deepEqual(audit.details, { before: { image: oldPhoto }, after: { image: photo } });
  } finally { cloudinary.uploader.upload_stream = upload; }
});

test("filtered store transfer handles several original Agents and requires current destination coverage", async () => {
  const a = await person("STORE-A"), b = await person("STORE-B"), c = await person("STORE-C");
  const first = await shop("ST-1", a), second = await shop("ST-2", b), outside = await shop("ST-3", a, { storeType: "HORECA" });
  await rawOrder("ST-HISTORY", first, a);
  const original = await Order.findOne({ orderId: "ST-HISTORY" }).lean();
  const options = { all: true, filters: { storeType: "RETAILER", location: "700001" }, destinationAgentId: c.agentId };
  const staff = await Employee.create({ employeeId: "STORE-TRANSFER-E", name: "Store transfer staff", email: "store-transfer@test.invalid", password: "hash",
    permissions: { canManageAgents: true } });
  const staffToken = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const preview = () => call("/admin/store-transfers/preview", staffToken, "POST", options);
  assert.equal((await preview()).status, 403);
  await Employee.updateOne({ _id: staff._id }, { $set: { "permissions.canTransferStores": true } });
  assert.match((await preview()).data.message, /does not cover 2 stores?/i);
  const assigned = await AgentSalesLocation.create({ agentId: c.agentId, state: "WEST BENGAL", pincodes: ["700001"], assignedByModel: "Admin" });
  const reviewed = await preview();
  assert.equal(reviewed.data.count, 2);
  const submit = response => call("/admin/store-transfers", staffToken, "POST", { requestId: id(), confirmationToken: response.data.confirmationToken });
  await AgentSalesLocation.updateOne({ _id: assigned._id }, { pincodes: ["700002"] });
  assert.equal((await submit(reviewed)).status, 409);
  assert.equal(await Store.countDocuments({ currentAgentId: c.agentId }), 0);
  await AgentSalesLocation.updateOne({ _id: assigned._id }, { pincodes: ["700001"] });
  assert.equal((await submit(await preview())).data.count, 2);
  assert.equal((await Store.findById(outside._id)).currentAgentId, undefined);
  for (const store of [first, second]) {
    const saved = await Store.findById(store._id);
    assert.equal(saved.registeredBy, store.registeredBy);
    assert.equal(saved.currentAgentId, c.agentId);
  }
  assert.deepEqual(await Order.findOne({ orderId: "ST-HISTORY" }).lean(), original);
  const audit = await AdminAudit.findOne({ action: "TRANSFER_STORES", outcome: "COMPLETED" }).lean();
  assert.equal(audit.details.previousAssignments.length, 2);
});

test("selected transfer preserves creator and all transaction IDs, and moves every store access path", async () => {
  const a = await person("A"), b = await person("B"); const s = await shop("S1", a); await shop("S2", a);
  await AgentSalesLocation.create({ agentId: "B", state: "WEST BENGAL", pincodes: ["700001"], assignedByModel: "Admin" });
  await rawOrder("O1", s, a);
  const payment = await Payment.create({ orderId: "O1", consumerId: s.consumerId, agentId: "A", amount: 100, method: "RAZORPAY" });
  await Return.collection.insertOne({ returnId: "R1", orderId: "O1", consumerId: "S1", agentId: "A", status: "CANCELLED", createdAt: new Date() });
  await Invoice.create({ orderId: "O1", invoiceNumber: "TEST-1", pdfUrl: "https://example.invalid/existing.pdf" });
  const p = await call("/admin/store-transfers/preview", admin(), "POST", { sourceAgentId: "A", destinationAgentId: "B", consumerIds: ["S1"] });
  assert.equal(p.status, 200); assert.equal(p.data.counts.orders, 1); assert.equal(p.data.counts.payments, 1);
  const command = { requestId: id(), confirmationToken: p.data.confirmationToken };
  assert.equal((await call("/admin/store-transfers", token(a), "POST", command)).status, 403);
  const results = await Promise.all([call("/admin/store-transfers", admin(), "POST", command), call("/admin/store-transfers", admin(), "POST", command)]);
  assert(results.some((r) => r.status === 200));
  assert.equal((await call("/admin/store-transfers", admin(), "POST", command)).data.alreadyProcessed, true);
  assert.equal((await Store.findOne({ consumerId: "S1" })).registeredBy, "A");
  assert.equal((await Store.findOne({ consumerId: "S1" })).currentAgentId, "B");
  assert.equal((await Store.findOne({ consumerId: "S2" })).currentAgentId, undefined);
  assert.equal((await Order.findOne({ orderId: "O1" })).agentId, "A");
  assert.equal((await Payment.findById(payment._id)).agentId, "A");
  assert.equal((await Return.findOne({ returnId: "R1" })).agentId, "A");
  assert.equal((await Invoice.findOne({ orderId: "O1" })).invoiceNumber, "TEST-1");
  for (const route of ["/agent/orders/store/S1", "/agent/orders/mine/O1", "/agent/store/S1/products", "/api/invoice/download/O1"]) {
    assert.equal((await call(route, token(a))).status, 404, route);
    assert([200, 302].includes((await call(route, token(b))).status), route);
  }
  assert.equal((await call("/agent/store/my-stores", token(a))).data.stores.length, 1);
  assert.equal((await call("/agent/orders/my-orders", token(a))).data.orders.length, 0);
  assert.equal((await call("/returns/my-returns", token(a))).data.count, 0);
  assert.equal((await call("/returns/my-returns", token(b))).data.count, 1);
  assert.equal(await AdminAudit.countDocuments({ action: "TRANSFER_STORES", outcome: "COMPLETED" }), 1);
  assert.equal((await call("/returns/O1/initiate", token(a), "POST", { reason: "Return" })).status, 403);
  const returned = await call("/returns/O1/initiate", token(b), "POST", { reason: "Return" });
  assert.equal(returned.status, 201);
  const entry = await Return.findOne({ returnId: returned.data.returnId });
  assert.equal(entry.agentId, "A"); assert.equal(entry.initiatedBy.id, "B");
  assert.equal((await call(`/returns/${entry.returnId}/cancel`, token(a), "PUT", {})).status, 403);
  // HTTP replies may arrive just before the middleware's finally releases its
  // DB lease. An immediate next action can legitimately receive retryable 409.
  let cancelled = await call(`/returns/${entry.returnId}/cancel`, token(b), "PUT", {});
  if (cancelled.status === 409) {
    assert.match(cancelled.data.message, /store is being updated/i);
    const deadline = Date.now() + 2000;
    while (await mongoose.model("OperationLock").exists({ key: "store-management:S1" })) {
      assert(Date.now() < deadline, "Store lease was not released after the previous response");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    cancelled = await call(`/returns/${entry.returnId}/cancel`, token(b), "PUT", {});
  }
  assert.equal(cancelled.status, 200);
});

test("new orders use the current manager, server prices and existing cash-verification contracts", async () => {
  const a = await person("A"), b = await person("B"); await shop("S", a, { currentAgentId: "B" });
  const p = await Product.create({ name: "Spice", title: "Spice", category: "Spice", sku: "TEST", uom: "packet", price: 100, retailerPrice: 80, stock: 10, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const year = new Date().getFullYear();
  await Counter.create({ _id: `order_${year}`, seq: 999 });
  // Existing synthetic invoice avoids any Cloudinary call; no PDF upload is under test here.
  await Invoice.create({ invoiceNumber: "SYNTHETIC", orderId: `ORD${year}-1000`, pdfUrl: "https://example.invalid/synthetic.pdf" });
  const body = { consumerId: "S", products: [{ productId: String(p._id), name: "Spice", quantity: 2, unitPrice: 1, uom: "packet" }], paidAmount: 1, paymentMode: "CASH", requestId: id() };
  assert.equal((await call("/agent/orders", token(a), "POST", body)).status, 403);
  await waitForStoreRelease("S");
  const placed = await call("/agent/orders", token(b), "POST", body); assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const order = await Order.findOne({ orderId: placed.data.orderId });
  assert.equal(order.agentId, "B"); assert.equal(order.totalAmount, 160); assert.equal(order.dueAmount, 159);
  assert.equal((await Product.findById(p._id)).stock, 8);
  assert.equal((await Payment.findOne({ orderId: order.orderId })).verification.status, "PENDING");
  await waitForStoreRelease("S");
  assert.equal((await call("/agent/orders", token(b), "POST", body)).data.alreadyPlaced, true);
  assert.equal((await Product.findById(p._id)).stock, 8);
});

test("failed audit write rolls the entire transfer back; busy stores cannot transfer", async () => {
  const a = await person("A"); await person("B"); await shop("S1", a); await shop("S2", a);
  await AgentSalesLocation.create({ agentId: "B", state: "WEST BENGAL", pincodes: ["700001"], assignedByModel: "Admin" });
  const p = await call("/admin/store-transfers/preview", admin(), "POST", { sourceAgentId: "A", destinationAgentId: "B", all: true });
  const blocked = await withStoreLocks(["S1"], () => call("/admin/store-transfers", admin(), "POST", { requestId: id(), confirmationToken: p.data.confirmationToken }));
  assert.equal(blocked.status, 409); assert.equal(await Store.countDocuments({ currentAgentId: "B" }), 0);
  const create = AdminAudit.create;
  try {
    AdminAudit.create = async () => { throw new Error("Injected audit storage failure"); };
    const failed = await call("/admin/store-transfers", admin(), "POST", { requestId: id(), confirmationToken: p.data.confirmationToken });
    assert.equal(failed.status, 500);
  } finally { AdminAudit.create = create; }
  assert.equal(await Store.countDocuments({ currentAgentId: "B" }), 0);
  assert.equal(await AdminAudit.countDocuments({ action: "TRANSFER_STORES", outcome: "COMPLETED" }), 0);
});

test("new manager collects old dues with original sales attribution and actual collector", async () => {
  const a = await person("A"), b = await person("B"); const s = await shop("S", a, { currentAgentId: "B" });
  await rawOrder("O", s, a, { dueAmount: 40, paidAmount: 60, paymentStatus: "PENDING" });
  assert.equal((await applyDuePayment({ orderId: "O", agentId: "A", amount: 10, method: "CASH" })).ok, false);
  const paid = await applyDuePayment({ orderId: "O", agentId: "B", amount: 10, method: "CASH" });
  assert.equal(paid.ok, true); assert.equal(paid.payment.agentId, "A"); assert.equal(paid.payment.collectedBy.id, "B");
  assert.equal(paid.payment.verification.status, "PENDING"); assert.equal(paid.order.dueAmount, 30);
  assert.equal((await call("/agent/orders/razorpay/create", token(a), "POST", { orderId: "O" })).status, 403);
  assert.equal((await call("/agent/cash-payments", token(a))).data.payments.length, 0);
  assert.equal((await call("/agent/cash-payments", token(b))).data.payments.length, 1);
  // The lock comes from the stored order, never a client-supplied consumerId.
  const spoofed = await withStoreLocks(["S"], () => call("/agent/orders/O/collect-payment", token(b), "POST", { consumerId: "FAKE", amount: 1, method: "CASH" }));
  assert.equal(spoofed.status, 409);
  assert.equal((await rejectCashPayment({ paymentId: String(paid.payment._id), reason: "Deposit mismatch", actor: { id: "admin", role: "ADMIN", name: "Admin" } })).ok, true);
  assert.equal((await approveCashPayment({ paymentId: String(paid.payment._id), actor: { id: "admin", role: "ADMIN", name: "Admin" } })).ok, true);
  assert.equal(await Notification.countDocuments({ recipientCode: "A" }), 0);
  assert.equal(await Notification.countDocuments({ recipientCode: "B" }), 2);
  assert.equal((await Payment.findById(paid.payment._id)).agentId, "A");
});

test("gateway replay and QR polling cannot disclose a transferred order to its former manager (mock gateway)", async () => {
  const a = await person("A"), b = await person("B"), s = await shop("S", a, { currentAgentId: "B" });
  await rawOrder("O", s, a);
  await GatewayPayment.create({ key: "payment:pay_synthetic", purpose: "ORDER_DUE", status: "APPLIED", orderId: "O", agentId: "A", amount: 10 });
  process.env.RAZORPAY_KEY_ID = "synthetic-local-only"; process.env.RAZORPAY_KEY_SECRET = "synthetic-local-secret";
  const payments = razorpayInstance.payments, qr = razorpayInstance.qrCode;
  const fetchPayment = payments.fetch, fetchQr = qr.fetch;
  try {
    let gatewayReads = 0;
    payments.fetch = async () => { gatewayReads++; return { order_id: "order_synthetic", status: "captured", currency: "INR", amount: 1000 }; };
    qr.fetch = async () => ({ notes: { agentId: "A", orderId: "O" }, status: "closed", close_reason: "paid", payments_count_received: 1 });
    const body = { orderId: "O", razorpay_order_id: "order_synthetic", razorpay_payment_id: "pay_synthetic", razorpay_signature: crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update("order_synthetic|pay_synthetic").digest("hex") };
    assert.equal((await call("/agent/orders/razorpay/verify", token(a), "POST", body)).status, 404);
    await waitForStoreRelease(s.consumerId);
    const replay = await call("/agent/orders/razorpay/verify", token(b), "POST", body);
    assert.equal(replay.status, 200, JSON.stringify(replay.data));
    assert.equal(replay.data.alreadyProcessed, true);
    await waitForStoreRelease(s.consumerId);
    const initial = { ...body, orderPayload: { consumerId: "FAKE" } };
    assert.equal((await call("/agent/orders/razorpay/verify-initial-payment", token(a), "POST", initial)).status, 404);
    assert.equal(gatewayReads, 0);
    assert.equal((await call("/agent/orders/razorpay/qr-status/qr_synthetic", token(a))).status, 404);
    assert.equal(await Payment.countDocuments(), 0);
  } finally {
    payments.fetch = fetchPayment; qr.fetch = fetchQr;
    delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET;
  }
});

test("all-store transfer, stale previews and partial failures cannot silently transfer a subset", async () => {
  const a = await person("A"), b = await person("B"); await shop("S1", a); await shop("S2", a);
  await AgentSalesLocation.create({ agentId: "B", state: "WEST BENGAL", pincodes: ["700001"], assignedByModel: "Admin" });
  const p = await call("/admin/store-transfers/preview", admin(), "POST", { sourceAgentId: "A", destinationAgentId: "B", all: true });
  await Store.updateOne({ consumerId: "S2" }, { $inc: { ownershipVersion: 1 } });
  assert.equal((await call("/admin/store-transfers", admin(), "POST", { requestId: id(), confirmationToken: p.data.confirmationToken })).status, 409);
  assert.equal(await Store.countDocuments({ currentAgentId: "B" }), 0);
  const current = await call("/admin/store-transfers/preview", admin(), "POST", { sourceAgentId: "A", destinationAgentId: "B", all: true });
  assert.equal((await call("/admin/store-transfers", admin(), "POST", { requestId: id(), confirmationToken: current.data.confirmationToken })).data.count, 2);
});

test("store removal options preserve history; permanent deletion only for unused stores; audit and duplicate guards", async () => {
  const a = await person("A"); const s = await shop("S", a, { image: { url: "https://example.invalid/photo", publicId: "fake" } });
  await rawOrder("O", s, a); await Invoice.create({ orderId: "O", invoiceNumber: "PRESERVED", pdfUrl: "https://example.invalid/pdf" });
  const p = await call("/admin/store-management/S/removal-preview", admin());
  assert.equal(p.data.options[2].allowed, false);
  assert.equal((await call("/admin/store-management/S/remove", admin(), "POST", { requestId: id(), confirmationToken: p.data.confirmationToken, option: "PERMANENT", confirmIdentifier: "S" })).status, 409);
  const refused = await AdminAudit.findOne({ action: "REMOVE_STORE", outcome: "REFUSED" });
  assert.deepEqual(refused.consumerIds, ["S"]); assert.equal(refused.details.option, "PERMANENT");
  const command = { requestId: id(), confirmationToken: p.data.confirmationToken, option: "ARCHIVE_OPERATIONAL", confirmIdentifier: "S" };
  assert.equal((await call("/admin/store-management/S/remove", token(a), "POST", command)).status, 403);
  assert.equal((await call("/admin/store-management/S/remove", admin(), "POST", command)).status, 200);
  assert.equal((await call("/admin/store-management/S/remove", admin(), "POST", command)).data.alreadyProcessed, true);
  const archived = await Store.findOne({ consumerId: "S" }); assert.equal(archived.status, "INACTIVE"); assert.equal(archived.image?.url, undefined);
  assert.equal(await Order.countDocuments({ orderId: "O" }), 1); assert.equal(await Invoice.countDocuments({ orderId: "O" }), 1);
  assert.equal((await call("/api/invoice/download/O", token(a))).status, 200);
  await shop("EMPTY", a);
  const empty = await call("/admin/store-management/EMPTY/removal-preview", admin());
  const bad = { requestId: id(), confirmationToken: empty.data.confirmationToken, option: "PERMANENT", confirmIdentifier: "wrong" };
  assert.equal((await call("/admin/store-management/EMPTY/remove", admin(), "POST", bad)).status, 400);
  assert.equal((await call("/admin/store-management/EMPTY/remove", admin(), "POST", { ...bad, requestId: id(), confirmIdentifier: "EMPTY" })).status, 200);
  assert.equal(await Store.countDocuments({ consumerId: "EMPTY" }), 0);
  await shop("ARCHIVE", a);
  const archiveOnly = await call("/admin/store-management/ARCHIVE/removal-preview", admin());
  assert.equal((await call("/admin/store-management/ARCHIVE/remove", admin(), "POST", { requestId: id(), confirmationToken: archiveOnly.data.confirmationToken, option: "ARCHIVE", confirmIdentifier: "ARCHIVE" })).status, 200);
});

test("unsettled orders block removal; soft-delete agent requires reassignment and retains identity", async () => {
  const a = await person("A"); const s = await shop("S", a);
  await rawOrder("O", s, a, { dueAmount: 10 });
  const p = await call("/admin/store-management/S/removal-preview", admin());
  assert(p.data.options.every((o) => !o.allowed));
  assert.equal((await call("/admin/agents/A/access", admin(), "POST", { action: "DELETE", reason: "Leave", requestId: id(), confirmIdentifier: "A" })).status, 409);
  await Store.updateOne({ consumerId: "S" }, { status: "INACTIVE" });
  assert.equal((await call("/admin/agents/A/access", admin(), "POST", { action: "DELETE", reason: "Leave", requestId: id(), confirmIdentifier: "A" })).status, 200);
  assert.equal((await Agent.findOne({ agentId: "A" })).accessStatus, "DELETED");
  assert.equal(await Order.countDocuments({ agentId: "A" }), 1);
});

const capture = () => { const result = { code: 200 }; return { result, res: { status(code) { result.code = code; return this; }, json(data) { result.data = data; return this; } } }; };

const draftFixture = async () => {
  const a = await person("A"), b = await person("B"), s = await shop("S", a);
  const make = sku => Product.create({ name: sku, title: sku, category: "Spice", sku, uom: "packet", price: 10, retailerPrice: 12, minOrderQty: 10, stock: 100, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const p = await make("EDIT-A"), q = await make("EDIT-B");
  const placed = await call("/agent/orders", token(a), "POST", { consumerId: s.consumerId, products: [{ productId: String(p._id), name: p.name, quantity: 20, unitPrice: 12, uom: "packet" }], paidAmount: 50, paymentMode: "CASH", requestId: id() });
  assert.equal(placed.status, 201);
  const orderId = placed.data.orderId;
  const body = { expectedRevision: 0, clientRequestId: id(), expectedTotal: 120, products: [{ productId: String(q._id), quantity: 10 }] };
  return { a, b, s, p, q, orderId, body, editPath: `/agent/orders/mine/${orderId}/edit` };
};
test("new drafts edit server-priced products, preserve payments and snapshots, replay safely, and invoice only at confirmation", async () => {
  const { a, b, s, p, q, orderId, body, editPath } = await draftFixture();
  const before = await Order.findOne({ orderId }).lean(), payments = await Payment.find({ orderId }).lean();
  assert.equal(before.invoicePolicy, "ON_CONFIRMATION"); assert.equal(await Invoice.countDocuments(), 0);
  assert.equal((await call(`/api/invoice/download/${orderId}`, token(a))).status, 409); assert.equal(await Invoice.countDocuments(), 0);
  assert.equal((await call(editPath, token(b))).status, 404);
  const details = await call(editPath, token(a));
  const choice = details.data.products.find(item => item.productId === String(p._id));
  assert.deepEqual([choice.availableStock, choice.sku, choice.title, choice.category], [100, p.sku, p.title, p.category]);
  await waitForStoreRelease(s.consumerId);
  const edited = await call(editPath, token(a), "PUT", body); assert.equal(edited.status, 200); assert.equal(edited.data.revision, 1);
  assert.equal((await Product.findById(p._id)).stock, 100); assert.equal((await Product.findById(q._id)).stock, 90);
  assert.deepEqual(await Payment.find({ orderId }).lean(), payments); assert.equal(await Invoice.countDocuments(), 0);
  const after = await Order.findOne({ orderId }).lean(); assert.equal(after.totalAmount, 120); assert.equal(after.dueAmount, 70); assert.equal(after.agentId, before.agentId); assert.deepEqual(after.deliveryAddress, before.deliveryAddress); assert.deepEqual(after.creditPolicy, before.creditPolicy);
  const changes = await call(`/agent/orders/mine/${orderId}/modifications`, token(a)); assert.equal(changes.data.history.length, 1); assert.equal(changes.data.history[0].before.totalAmount, 240); assert.equal(changes.data.history[0].after.totalAmount, 120); assert.equal(changes.data.history[0].agentId, a.agentId);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(editPath, token(a), "PUT", body)).data.replayed, true);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(editPath, token(a), "PUT", { ...body, expectedTotal: 121 })).status, 409);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`/agent/orders/${orderId}/confirm`, admin(), "PUT", { expectedRevision: 0 })).status, 409); assert.equal(await Invoice.countDocuments(), 0);
  const storage = storageFixture();
  try {
    const collect = await applyDuePayment({ orderId, agentId: a.agentId, amount: 10, method: "CASH", clientRequestId: id() }); assert.equal(collect.ok, true); assert.equal(await Invoice.countDocuments(), 0);
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(`/agent/orders/${orderId}/confirm`, admin(), "PUT", { expectedRevision: 1 })).status, 200);
    const invoice = await Invoice.findOne({ orderId }).lean(); assert.equal(invoice.totalAmount, 120); assert.equal(invoice.items[0].name, q.name); assert.equal(invoice.payments.length, 2); assert.equal(invoice.paidAmount, 60); assert.equal(invoice.dueAmount, 60);
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(editPath, token(a), "PUT", { ...body, clientRequestId: id(), expectedRevision: 1 })).status, 409);
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(editPath, token(a), "PUT", body)).data.replayed, true);
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(`/api/invoice/download/${orderId}`, token(a))).status, 200);
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(`/agent/orders/${orderId}/confirm`, admin(), "PUT", { expectedRevision: 1 })).status, 400); assert.equal(await Invoice.countDocuments(), 1);
    assert.deepEqual(await Invoice.findOne({ orderId }).lean(), invoice);
  } finally { storage.restore(); }
  await Store.updateOne({ _id: s._id }, { currentAgentId: b.agentId });
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(editPath, token(a), "PUT", body)).status, 404);
});
test("draft edit rejects tampering, minima, stale price, overpayment and stock conflicts without mutations", async () => {
  const { a, p, q, orderId, body, editPath } = await draftFixture();
  const before = await Order.findOne({ orderId }).lean(), stock = (await Product.findById(p._id)).stock;
  for (const [command, status] of [
    [{ ...body, products: [{ productId: String(q._id), quantity: 10, unitPrice: 1 }] }, 400],
    [{ ...body, expectedRevision: 9 }, 409],
    [{ ...body, products: [{ productId: String(q._id), quantity: 9 }], expectedTotal: 108 }, 400],
    [{ ...body, expectedTotal: 10 }, 409],
    [{ ...body, products: [{ productId: String(q._id), quantity: 101 }], expectedTotal: 1212 }, 409],
  ]) assert.equal((await call(editPath, token(a), "PUT", command)).status, status);
  await Product.updateOne({ _id: q._id }, { retailerPrice: 2 });
  assert.equal((await call(editPath, token(a), "PUT", { ...body, expectedTotal: 20 })).status, 400);
  assert.deepEqual(await Order.findOne({ orderId }).lean(), before); assert.equal((await Product.findById(p._id)).stock, stock); assert.equal((await Product.findById(q._id)).stock, 100); assert.equal(await OrderModification.countDocuments(), 0);
});
test("draft audit failure and confirmation invoice failure roll back all business changes", async () => {
  const { a, p, q, orderId, body, editPath } = await draftFixture();
  const originalAudit = OrderModification.create, originalInvoice = Invoice.create;
  const before = await Order.findOne({ orderId }).lean();
  try { OrderModification.create = async () => { throw new Error("Synthetic edit audit failure"); }; assert.equal((await call(editPath, token(a), "PUT", body)).status, 500); }
  finally { OrderModification.create = originalAudit; }
  assert.deepEqual(await Order.findOne({ orderId }).lean(), before); assert.equal((await Product.findById(p._id)).stock, 80); assert.equal((await Product.findById(q._id)).stock, 100);
  try { Invoice.create = async () => { throw new Error("Synthetic confirmation invoice failure"); }; assert.equal((await call(`/agent/orders/${orderId}/confirm`, admin(), "PUT", { expectedRevision: 0 })).status, 500); }
  finally { Invoice.create = originalInvoice; }
  assert.deepEqual(await Order.findOne({ orderId }).lean(), before); assert.equal(await Invoice.countDocuments(), 0); assert.equal(await OrderModification.countDocuments(), 0);
});
test("legacy invoices cannot enter the draft edit workflow and edit/confirm races cannot change issued contents", async () => {
  const { a, s, p, orderId, body, editPath } = await draftFixture();
  const old = await Order.findOne({ orderId }).lean();
  await rawOrder("LEGACY-ISSUED", await Store.findOne({ consumerId: "S" }), a, { status: "PLACED", products: old.products });
  const legacy = await Invoice.create({ orderId: "LEGACY-ISSUED", invoiceNumber: "LEGACY-ISSUED", totalAmount: 100, buyer: { name: "Original" } });
  assert.equal((await call("/agent/orders/mine/LEGACY-ISSUED/edit", token(a), "PUT", body)).status, 409);
  assert.deepEqual(await Invoice.findById(legacy._id).lean(), legacy.toObject());
  await waitForStoreRelease(s.consumerId);
  const storage = storageFixture();
  try {
    const [edit, confirm] = await Promise.all([call(editPath, token(a), "PUT", body), call(`/agent/orders/${orderId}/confirm`, admin(), "PUT", { expectedRevision: 0 })]);
    assert([200, 409].includes(edit.status)); assert([200, 409].includes(confirm.status));
    assert.equal(Number(edit.status === 200) + Number(confirm.status === 200), 1);
    if (confirm.status === 200) { const invoice = await Invoice.findOne({ orderId }).lean(); assert.equal(invoice.totalAmount, 240); assert.equal(invoice.items[0].name, p.name); }
    else { assert.equal(await Invoice.countDocuments({ orderId }), 0); assert.equal((await Order.findOne({ orderId })).revision, 1); }
  } finally { storage.restore(); }
});

const partner = async (name) => DeliveryPartner.create({ name, phone: name, password: "hash", status: "ACTIVE", address: { state: "WEST BENGAL", city: "Kolkata", street: "Test", pincode: "700001" }, documents: { idType: "AADHAAR", idNumber: "synthetic", documentUrl: "https://example.invalid/doc" } });
const partnerToken = p => jwt.sign({ id: String(p._id), role: "DELIVERY_PARTNER", sessionVersion: p.sessionVersion }, process.env.JWT_SECRET);

const stubDeliveryQr = t => {
  process.env.RAZORPAY_KEY_ID ||= "rzp_test_synthetic"; process.env.RAZORPAY_KEY_SECRET ||= "synthetic";
  let qr, created = 0, items = [], refunds = 0, fetched = 0;
  t.mock.method(razorpayInstance.qrCode, "create", async fields => { created++; qr = { ...fields, id: `qr_DeliveryTest${created}`, image_url: "https://example.invalid/qr.png", status: "active", payments_amount_received: 0 }; return qr; });
  t.mock.method(razorpayInstance.qrCode, "fetch", async value => { fetched++; if (value !== qr?.id) throw Object.assign(new Error("Not found"), { statusCode: 404 }); return qr; });
  t.mock.method(razorpayInstance.qrCode, "fetchAllPayments", async () => ({ items }));
  t.mock.method(razorpayInstance.qrCode, "close", async () => { qr.status = "closed"; qr.close_reason = "on_demand"; return qr; });
  t.mock.method(razorpayInstance.payments, "refund", async () => { refunds++; return { id: "rfnd_DeliveryTest" }; });
  return { get qr() { return qr; }, get created() { return created; }, get refunds() { return refunds; }, get fetched() { return fetched; },
    setItems: value => { items = value; }, paid: () => { qr.status = "closed"; qr.close_reason = "paid"; qr.payments_amount_received = qr.payment_amount; items = [{ id: `pay_DeliveryTest${created}`, status: "captured", method: "upi", currency: "INR", amount: qr.payment_amount }]; } };
};

test("Agent due QR survives a lost reply and blocks conflicting collection until captured or closed", async t => {
  const gateway = stubDeliveryQr(t), a = await person("AGENT-QR"), other = await person("OTHER-QR"), s = await shop("AGENT-QR-S", a), p = await partner("AGENT-QR-DP");
  await rawOrder("AGENT-QR-O", s, a, { status: "ASSIGNED", paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  const orderId = "AGENT-QR-O", auth = token(a), api = "/agent/orders/razorpay", recovery = `/agent/orders/mine/${orderId}/payment-qr`;
  const start = () => call(`${api}/create-due-qr`, auth, "POST", { orderId, amount: 20 });
  const created = await start(); assert.equal(created.status, 200); const qrCodeId = created.data.qrCodeId;
  await waitForStoreRelease(s.consumerId);
  const recovered = await call(recovery, auth);
  assert.equal(recovered.data.qr.qrCodeId, qrCodeId);
  assert.equal((await call(recovery, token(other))).status, 404);
  assert.equal((await start()).data.reused, true); assert.equal(gateway.created, 1);
  await waitForStoreRelease(s.consumerId);
  const rejected = await call(`/delivery-partner/orders/${orderId}/payments`, partnerToken(p), "POST", { amount: 10, method: "CASH", clientRequestId: id() });
  assert.equal(rejected.status, 409); assert.match(rejected.data.message, /unresolved online payment/);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`${api}/create`, auth, "POST", { orderId, amount: 10 })).status, 409);
  await waitForStoreRelease(s.consumerId);

  gateway.paid(); gateway.setItems([{ id: "pay_TestPending", status: "authorized", method: "upi", currency: "INR", amount: 2000 }]);
  const verify = () => call(`${api}/verify-due-qr`, auth, "POST", { orderId, qrCodeId });
  assert.equal((await verify()).status, 409);
  assert.equal(await Payment.countDocuments(), 0);
  await waitForStoreRelease(s.consumerId);
  gateway.paid();
  assert.equal((await verify()).status, 200);
  await waitForStoreRelease(s.consumerId);
  const fetched = gateway.fetched;
  assert.equal((await verify()).status, 200); assert.equal(gateway.fetched, fetched);
  assert.equal(await Payment.countDocuments(), 1);
  assert.equal((await Order.findOne({ orderId })).dueAmount, 80);
  assert.equal((await call(recovery, auth)).data.qr, null);
  await waitForStoreRelease(s.consumerId);
  const second = await start(); assert.equal(second.status, 200);
  gateway.setItems([]);
  await waitForStoreRelease(s.consumerId);
  const closed = await call(`${recovery}/${second.data.qrCodeId}/close`, auth, "POST", {});
  assert.equal(closed.data.closed, true); assert.equal(closed.data.paid, false);
});

test("Agent online collection waits for INR gateway capture before recording a receipt", async t => {
  process.env.RAZORPAY_KEY_ID ||= "rzp_test_synthetic";
  process.env.RAZORPAY_KEY_SECRET ||= "synthetic";
  const agent = await person("CARD-A"), store = await shop("CARD-S", agent);
  const orderId = "CARD-O", razorpayOrderId = "order_CardFixture", paymentId = "pay_CardFixture";
  await rawOrder(orderId, store, agent, { paidAmount: 0, dueAmount: 100 });
  let status = "authorized", currency = "INR";
  t.mock.method(razorpayInstance.payments, "fetch", async () => ({ order_id: razorpayOrderId, status, currency, amount: 2000 }));
  const signature = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${razorpayOrderId}|${paymentId}`).digest("hex");
  const verify = () => call("/agent/orders/razorpay/verify", token(agent), "POST", {
    orderId, razorpay_order_id: razorpayOrderId, razorpay_payment_id: paymentId, razorpay_signature: signature,
  });
  assert.equal((await verify()).status, 409);
  assert.equal(await Payment.countDocuments(), 0);
  await waitForStoreRelease(store.consumerId);
  status = "captured"; currency = "USD";
  assert.equal((await verify()).status, 400);
  await waitForStoreRelease(store.consumerId);
  currency = "INR";
  assert.equal((await verify()).status, 200);
  assert.equal(await Payment.countDocuments(), 1);
  assert.equal((await Order.findOne({ orderId })).dueAmount, 80);
});

test("delivery UPI QR is scoped, durable, reused and credits its original agent exactly once", async t => {
  const gateway = stubDeliveryQr(t), a = await person("QR-A"), s = await shop("QR-S", a), p = await partner("QR-DP"), other = await partner("QR-OTHER");
  await rawOrder("QR-O", s, a, { status: "ASSIGNED", paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  const url = "/delivery-partner/orders/QR-O/payment-qr", auth = partnerToken(p);
  assert.equal((await call(url, token(a), "POST", { amount: 25.5 })).status, 403);
  assert.equal((await call(url, partnerToken(other), "POST", { amount: 25.5 })).status, 404);
  for (const amount of [null, "", 0, 0.5, 101, "1.234", {}, "1e2"]) {
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(url, auth, "POST", { amount })).status, 400);
  }
  assert.equal(gateway.created, 0);
  await waitForStoreRelease(s.consumerId);
  const created = await call(url, auth, "POST", { amount: 25.5 }); assert.equal(created.status, 200); assert.equal(created.data.amount, 25.5);
  assert.equal(gateway.qr.type, "upi_qr"); assert.equal(gateway.qr.usage, "single_use"); assert.equal(gateway.qr.payment_amount, 2550);
  assert.equal((await call(url, auth)).data.qr.qrCodeId, created.data.qrCodeId);
  assert.equal((await call(url, partnerToken(other))).data.qr, null);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(url, auth, "POST", { amount: 10 })).data.reused, true); assert.equal(gateway.created, 1);
  const endpoint = `${url}/${created.data.qrCodeId}`;
  assert.equal((await call(endpoint, partnerToken(other))).status, 404);
  assert.equal(gateway.fetched, 0);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(endpoint + "/verify", auth, "POST", {})).status, 400);
  gateway.paid(); gateway.setItems([{ id: "pay_FailedTest1", status: "failed", amount: 2550 }, { id: "pay_DeliveryTest1", status: "captured", method: "upi", currency: "INR", amount: 2550 }]);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(endpoint + "/verify", auth, "POST", { amount: 100, method: "CASH" })).status, 200);
  const payment = await Payment.findOne({ orderId: "QR-O" }).lean();
  assert.equal(payment.amount, 25.5); assert.equal(payment.agentId, a.agentId); assert.equal(payment.collectedBy.id, String(p._id)); assert.equal(payment.collectedBy.role, "DELIVERY_PARTNER"); assert.equal(payment.method, "RAZORPAY"); assert.equal(payment.verification, undefined);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(endpoint + "/verify", auth, "POST", {})).status, 200); assert.equal(await Payment.countDocuments(), 1);
  const fetched = gateway.fetched;
  assert.equal((await call(endpoint, auth)).data.paid, true);
  assert.equal(gateway.fetched, fetched);
  assert.equal((await Order.findOne({ orderId: "QR-O" })).dueAmount, 74.5);
  assert.equal((await call(url, auth)).data.qr, null); assert.equal((await GatewayPayment.findOne()).status, "APPLIED");
});

const deliveryQrEvent = async (qrCodeId, { event = "qr_code.credited", authentic = true } = {}) => {
  const body = JSON.stringify({ event, payload: { qr_code: { entity: { id: qrCodeId } } } }, null, 2);
  const signature = crypto.createHmac("sha256", authentic ? process.env.RAZORPAY_DELIVERY_QR_WEBHOOK_SECRET : "wrong-credential").update(body).digest("hex");
  const reply = await fetch(`${origin}/webhooks/razorpay/delivery-qr`, {
    method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": signature }, body,
  });
  await reply.arrayBuffer();
  return reply.status;
};

test("signed delivery QR callback settles offline, records instalments once and updates office reports", async t => {
  process.env.RAZORPAY_DELIVERY_QR_WEBHOOK_SECRET = "isolated-delivery-qr-webhook";
  t.after(() => { delete process.env.RAZORPAY_DELIVERY_QR_WEBHOOK_SECRET; });
  const gateway = stubDeliveryQr(t), a = await person("QR-OFFICE-A"), s = await shop("QR-OFFICE-S", a), p = await partner("QR-OFFICE-P");
  const orderId = "QR-OFFICE-ORDER", auth = partnerToken(p);
  const target = await Target.create({ name: "QR test collections", type: "PAYMENT", targetValue: 3, rewardAmount: 0,
    assignedAgentIds: [a.agentId], startDate: new Date(Date.now() - 60_000), endDate: new Date(Date.now() + 60_000) });
  await rawOrder(orderId, s, a, { paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  await Invoice.collection.insertOne({ orderId, invoiceNumber: "QR-OFFICE-INV", invoiceDate: new Date(), totalAmount: 100, paidAmount: 0, dueAmount: 100 });
  const base = `/delivery-partner/orders/${orderId}/payment-qr`;
  const first = (await call(base, auth, "POST", { amount: 25.25 })).data.qrCodeId;
  assert(first);
  await waitForStoreRelease(s.consumerId);
  assert.equal(await deliveryQrEvent(first, { authentic: false }), 401);
  assert.equal(await deliveryQrEvent(first, { event: "qr_code.closed" }), 204);
  assert.equal(await deliveryQrEvent("qr_UnknownElsewhere"), 204);
  assert.equal(await deliveryQrEvent(first), 503);
  assert.equal(await Payment.countDocuments(), 0);
  assert.equal((await Order.findOne({ orderId })).dueAmount, 100);

  gateway.paid();
  gateway.setItems([{ id: "pay_DeliveryTest1", status: "authorized", method: "upi", currency: "INR", amount: 2525 }]);
  assert.equal(await deliveryQrEvent(first), 503);
  assert.equal(await Payment.countDocuments(), 0);
  gateway.paid();
  assert.equal(await deliveryQrEvent(first), 204);
  assert.equal(await deliveryQrEvent(first), 204);
  assert.equal((await call(`${base}/${first}/verify`, auth, "POST", {})).data.alreadyProcessed, true);
  await waitForStoreRelease(s.consumerId);
  assert.equal(await Payment.countDocuments(), 1);
  const paymentSummary = await call("/agent/orders/complete-payment-summary", admin());
  const [summary] = paymentSummary.data.data;
  assert.deepEqual([summary.verifiedAmount, summary.pendingVerificationAmount, summary.dueAmount], [25.25, 0, 74.75]);
  assert.equal(summary.payments[0].collectorName, p.name);
  assert.equal(summary.payments[0].collectorRole, "DELIVERY_PARTNER");
  const officeHistory = await call(`/admin/store-dues/orders/${orderId}/payments`, admin());
  assert.equal(officeHistory.data.payments[0].collector.id, String(p._id));
  const openDues = await call(`/admin/store-dues/stores/${s.consumerId}/orders`, admin());
  assert.equal(openDues.data.orders[0].dueAmount, 74.75);
  const orderDetails = await call(`/admin/order-workspace/${orderId}`, admin());
  assert.equal(orderDetails.data.order.paidAmount, 25.25);
  assert.equal((await call("/admin/bills", admin())).data.bills[0].dueAmount, 74.75);
  assert.equal((await call("/admin/cash-payments", admin())).data.data.length, 0);

  const last = (await call(base, auth, "POST", { amount: 74.75 })).data.qrCodeId;
  assert(last && last !== first);
  await waitForStoreRelease(s.consumerId);
  gateway.paid();
  const concurrent = await Promise.all([
    deliveryQrEvent(last),
    call(`${base}/${last}/verify`, auth, "POST", {}),
  ]);
  assert([204, 503].includes(concurrent[0]));
  assert([200, 409].includes(concurrent[1].status));
  await waitForStoreRelease(s.consumerId);
  assert.equal(await deliveryQrEvent(last), 204);
  const history = await call(`/delivery-partner/orders/${orderId}/payments`, auth);
  assert.deepEqual([history.data.dueAmount, history.data.verifiedAmount, history.data.payments.length], [0, 100, 2]);
  assert(history.data.payments.every(row => row.collector.id === String(p._id)));
  assert.equal(await Payment.countDocuments({ orderId, agentId: a.agentId }), 2);
  assert.equal((await AgentTargetProgress.findOne({ targetId: target._id, agentId: a.agentId })).achievedValue, 2);
  assert.equal((await Invoice.findOne({ orderId })).payments.length, 2);
  assert.equal((await call("/admin/bills", admin())).data.bills[0].dueAmount, 0);
  assert.equal((await call(`/admin/store-dues/stores/${s.consumerId}/orders`, admin())).data.total, 0);
  assert.equal((await getSalesOverview()).allTime.collected, 100);
  assert.equal((await call(base, auth, "POST", { amount: 1 })).status, 400);
});

test("delivery QR preserves the order warehouse and scopes new active collection and office totals", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  process.env.RAZORPAY_DELIVERY_QR_WEBHOOK_SECRET = "isolated-delivery-qr-webhook";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; delete process.env.RAZORPAY_DELIVERY_QR_WEBHOOK_SECRET; });
  const gateway = stubDeliveryQr(t);
  const north = "WH-0000000000000021", south = "WH-0000000000000022";
  await Warehouse.create([{ warehouseId: north, name: "North QR" }, { warehouseId: south, name: "South QR" }]);
  const a = await person("QR-WH-A"), s = await shop("QR-WH-S", a), p = await partner("QR-WH-P");
  await DeliveryPartner.updateOne({ _id: p._id }, { warehouseId: north });
  const orderId = "QR-WH-O", auth = partnerToken(p);
  await rawOrder(orderId, s, a, { warehouseId: south, status: "ASSIGNED", paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  const base = `/delivery-partner/orders/${orderId}/payment-qr`;
  assert.equal((await call(base, auth, "POST", { amount: 20 })).status, 404);
  await waitForStoreRelease(s.consumerId);
  await Order.updateOne({ orderId }, { status: "DELIVERED" });
  await Invoice.collection.insertOne({ orderId, invoiceNumber: "QR-WH-INV", invoiceDate: new Date(), totalAmount: 100, paidAmount: 0, dueAmount: 100 });
  const created = await call(base, auth, "POST", { amount: 20 });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  await waitForStoreRelease(s.consumerId);
  gateway.paid();
  assert.equal(await deliveryQrEvent(created.data.qrCodeId), 204);
  assert.equal((await Order.findOne({ orderId })).warehouseId, south);
  assert.equal((await call("/agent/orders/complete-payment-summary", admin())).data.count, 0);
  assert.equal((await call(`/admin/store-dues/orders/${orderId}/payments`, admin())).status, 404);
  assert.equal((await call(`/admin/store-dues/stores/${s.consumerId}/orders`, admin())).data.total, 0);
  assert.equal((await call("/admin/bills", admin())).data.total, 0);
  assert.equal((await call(`/api/warehouses/${north}/bills`, admin())).data.total, 0);
  assert.equal((await call(`/api/warehouses/${south}/bills`, admin())).data.bills[0].dueAmount, 80);
  const report = await call(`/api/warehouses/${south}/dashboard`, admin());
  assert.equal(report.data.sales.collected, 20);
  assert.equal((await call(`/api/warehouses/${north}/dashboard`, admin())).data.sales.collected, 0);
});

test("an open delivery QR blocks new offline receipts across clients and allows replay of already-recorded receipts", async t => {
  const gateway = stubDeliveryQr(t), a = await person("QR-A"), s = await shop("QR-S", a), p = await partner("QR-DP"), nextPartner = await partner("NEXT-DP");
  await rawOrder("QR-O", s, a, { status: "ASSIGNED", paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  const url = "/delivery-partner/orders/QR-O", auth = partnerToken(p);
  const recorded = { amount: 10, method: "CASH", clientRequestId: id() };
  assert.equal((await call(`${url}/payments`, auth, "POST", recorded)).status, 200);
  await waitForStoreRelease(s.consumerId);
  const created = await call(`${url}/payment-qr`, auth, "POST", { amount: 25 });
  assert.equal(created.status, 200);
  await waitForStoreRelease(s.consumerId);
  const replay = await call(`${url}/payments`, auth, "POST", recorded);
  assert.equal(replay.status, 200); assert.equal(replay.data.replayed, true);
  await waitForStoreRelease(s.consumerId);
  const next = { amount: 15, method: "UPI", note: "Reference", clientRequestId: id() };
  const blocked = await call(`${url}/payments`, auth, "POST", next);
  assert.equal(blocked.status, 409); assert.match(blocked.data.message, /unresolved online payment/);
  assert.equal(await Payment.countDocuments(), 1); assert.equal(gateway.created, 1);
  gateway.setItems([{ status: "authorized" }]);
  const close = await call(`${url}/payment-qr/${created.data.qrCodeId}/close`, auth, "POST", {});
  assert.equal(close.data.paid, false); assert.equal(close.data.closed, false);
  await GatewayPayment.updateOne({ qrCodeId: created.data.qrCodeId }, { qrCloseBy: 1 });
  await Order.updateOne({ orderId: "QR-O" }, { "delivery.partnerId": nextPartner._id });
  const nextAuth = partnerToken(nextPartner);
  assert.equal((await call(`${url}/payment-qr`, nextAuth)).data.qr, null);
  assert.equal((await GatewayPayment.findOne()).status, "QR_OPEN");
  gateway.setItems([{ status: "failed" }]);
  assert.equal((await call(`${url}/payment-qr`, nextAuth)).data.qr, null);
  assert.equal((await GatewayPayment.findOne()).status, "QR_CLOSED");
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`${url}/payments`, nextAuth, "POST", next)).status, 200);
  assert.equal(await Payment.countDocuments(), 2);
});

test("delivery QR rejects wrong gateway evidence and offline clients cannot self-verify", async t => {
  const gateway = stubDeliveryQr(t), a = await person("QR-A"), s = await shop("QR-S", a), p = await partner("QR-DP");
  await rawOrder("QR-O", s, a, { status: "DELIVERED", paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  const url = "/delivery-partner/orders/QR-O/payment-qr", auth = partnerToken(p);
  const qr = (await call(url, auth, "POST", { amount: 20 })).data.qrCodeId; gateway.paid();
  for (const patch of [{ amount: 1999 }, { currency: "USD" }, { method: "card" }, { status: "authorized" }]) {
    gateway.setItems([{ id: "pay_DeliveryTest1", status: "captured", currency: "INR", method: "upi", amount: 2000, ...patch }]);
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(`${url}/${qr}/verify`, auth, "POST", {})).status, 409);
  }
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call("/delivery-partner/orders/QR-O/payments", auth, "POST", { amount: 20, method: "RAZORPAY", gatewayVerified: true, razorpayPaymentId: "pay_DeliveryTest1", clientRequestId: id() })).status, 400);
  assert.equal(await Payment.countDocuments(), 0); assert.equal((await Order.findOne({ orderId: "QR-O" })).dueAmount, 100);
  gateway.qr.notes.collectorId = "someone-else";
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`${url}/${qr}/verify`, auth, "POST", {})).status, 404);
});

test("paid delivery QR after reassignment is tracked and refunded only once", async t => {
  const gateway = stubDeliveryQr(t), a = await person("QR-A"), s = await shop("QR-S", a), p = await partner("QR-DP"), other = await partner("QR-OTHER");
  await rawOrder("QR-O", s, a, { status: "ASSIGNED", paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  const url = "/delivery-partner/orders/QR-O/payment-qr", auth = partnerToken(p), qr = (await call(url, auth, "POST", { amount: 20 })).data.qrCodeId;
  // The response can arrive before the create request releases its store lock.
  await waitForStoreRelease(s.consumerId);
  gateway.paid(); await Order.updateOne({ orderId: "QR-O" }, { "delivery.partnerId": other._id });
  const result = await call(`${url}/${qr}/verify`, auth, "POST", {});
  assert.equal(result.status, 400); assert.equal(result.data.refunded, true); assert.equal(gateway.refunds, 1);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`${url}/${qr}/verify`, auth, "POST", {})).data.refunded, true); assert.equal(gateway.refunds, 1);
  assert.equal(await Payment.countDocuments(), 0); assert.equal((await Order.findOne({ orderId: "QR-O" })).dueAmount, 100);
  assert.equal((await GatewayPayment.findOne()).status, "REFUNDED");
});

test("unpaid delivery QR closes safely, expiry releases recovery and test cleanup preserves gateway traces", async t => {
  const gateway = stubDeliveryQr(t), a = await person("QR-A"), s = await shop("QR-S", a), p = await partner("QR-DP");
  await rawOrder("QR-O", s, a, { status: "ASSIGNED", paidAmount: 0, dueAmount: 100, delivery: { partnerId: p._id } });
  const url = "/delivery-partner/orders/QR-O/payment-qr", auth = partnerToken(p), qr = (await call(url, auth, "POST", { amount: 20 })).data.qrCodeId;
  assert.equal((await call(`${url}/${qr}/close`, auth, "POST", {})).data.paid, false);
  assert.equal((await GatewayPayment.findOne()).status, "QR_CLOSED"); assert.equal((await call(url, auth)).data.qr, null);
  const next = await call(url, auth, "POST", { amount: 25 }); assert.notEqual(next.data.qrCodeId, qr); assert.equal(gateway.created, 2);
  gateway.qr.status = "closed"; gateway.qr.close_reason = "expired";
  assert.equal((await call(`${url}/${next.data.qrCodeId}`, auth)).data.closed, true); assert.equal((await call(url, auth)).data.qr, null);
  await Order.updateOne({ orderId: "QR-O" }, { status: "CANCELLED", dueAmount: 0 });
  const preview = await call(`/admin/delivery-partners/${p._id}/purge-preview`, admin()); assert.equal(preview.status, 200); assert.equal(preview.data.allowed, false); assert(preview.data.blockers.some(text => /Online payment/.test(text)));
  await Agent.updateOne({ _id: a._id }, { accessStatus: "BLOCKED" });
  assert.equal((await call(`/admin/agents/${a.agentId}/purge-preview`, admin())).data.allowed, false);
});

const partnerPurgeCommand = preview => ({ requestId: id(), confirmationToken: preview.data.confirmationToken, confirmIdentifier: preview.data.partner.id, confirmPhrase: "DELETE TEST DELIVERY DATA", testDataConfirmed: true });
test("partner access review lists active work and safely releases a pre-dispatch order", async () => {
  const a = await person("ACCESS-OWNER"), s = await shop("ACCESS-STORE", a), p = await partner("ACCESS-COURIER");
  const url = `/admin/delivery-partners/${p._id}`;
  const warehouseId = "WH-0000000000000042";
  await Warehouse.create({ warehouseId, name: "Access review warehouse" });
  const order = await rawOrder("ACCESS-ORDER", s, a, { warehouseId, status: "ASSIGNED", delivery: { partnerId: p._id }, dueAmount: 90 });
  const manager = await Employee.create({ employeeId: "ACCESS-E", name: "Manager", email: "access-manager@test.invalid", password: "hash", phone: "1234", status: "ACTIVE", permissions: { canManageDeliveryPartners: true } });
  const credential = jwt.sign({ id: String(manager._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const access = (action, user = admin(), extras = {}) => call(`${url}/access`, user, "POST", { requestId: id(), reason: "Test access review", action, ...extras });
  const release = (user = admin(), requestId = id()) => call(`${url}/orders/${order.orderId}/unassign`, user, "POST", { requestId });
  assert.equal((await call(`${url}/access-review`, token(a))).status, 403);
  const review = await call(`${url}/access-review`, credential);
  assert.equal(review.status, 200);
  assert.equal(review.data.allowed, false);
  assert.equal(review.data.restricted, true);
  assert.deepEqual(review.data.orders.rows, []);
  const restrictedPreview = await call(`${url}/purge-preview`, credential);
  assert.deepEqual(restrictedPreview.data.orders, []);
  assert.equal(restrictedPreview.data.confirmationToken, undefined);
  assert.deepEqual(restrictedPreview.data.work.orders.rows, []);
  assert.equal((await access("DEACTIVATE", credential)).status, 409);
  assert.equal((await release(credential)).status, 403);
  await Employee.updateOne({ _id: manager._id }, { "permissions.canAssignDelivery": true });
  assert.equal((await release(credential)).status, 404);
  const membership = await WarehouseMembership.create({ warehouseId, employee: manager._id, active: true, permissions: { canGetAllOrders: true } });
  const readOnlyReview = await call(`${url}/access-review`, credential);
  assert.equal(readOnlyReview.data.orders.rows[0].canUnassign, false);
  assert.equal((await release(credential)).status, 403);
  await WarehouseMembership.updateOne({ _id: membership._id }, { $set: { "permissions.canAssignDelivery": true } });
  const authorizedReview = await call(`${url}/access-review`, credential);
  assert.equal(authorizedReview.data.orders.rows[0].canUnassign, true);
  assert.deepEqual(authorizedReview.data.orders.rows.map(row => row.orderId), [order.orderId]);
  await Order.updateOne({ orderId: order.orderId }, { status: "SHIPPED" });
  assert.equal((await release()).status, 409);
  await Order.updateOne({ orderId: order.orderId }, { status: "ASSIGNED" });
  await GatewayPayment.create({ key: "qr:access123", purpose: "ORDER_DUE", status: "QR_OPEN", orderId: order.orderId, collectedBy: { role: "DELIVERY_PARTNER", id: String(p._id) } });
  const qrReview = await call(`${url}/access-review`, admin());
  assert.equal(qrReview.data.orders.rows[0].canUnassign, false);
  assert.match(qrReview.data.orders.rows[0].unassignBlocker, /QR/);
  const qrLimited = await call(`${url}/access-review`, credential);
  assert.equal(qrLimited.data.orders.rows[0].canUnassign, false);
  assert.equal(qrLimited.data.payments.rows.length, 0);
  assert.doesNotMatch(qrLimited.data.orders.rows[0].unassignBlocker, /QR/);
  assert.equal((await release()).status, 409);
  await GatewayPayment.updateOne({ key: "qr:access123" }, { status: "QR_CLOSED" });
  const releaseId = id();
  const unassigned = await release(credential, releaseId);
  assert.equal(unassigned.status, 200, JSON.stringify(unassigned.data));
  const updated = await Order.findOne({ orderId: order.orderId }).lean();
  assert.equal(updated.status, "CONFIRMED");
  assert.equal(updated.delivery, undefined);
  assert.equal(updated.dueAmount, 90);
  assert.equal(String(updated.assignmentHistory.at(-1).previousPartnerId), String(p._id));
  assert.equal((await release(credential, releaseId)).data.alreadyProcessed, true);
  assert.equal(await DeliveryEvent.countDocuments({ orderId: order.orderId, action: "UNASSIGNED" }), 1);
  assert.equal((await call(`${url}/purge-preview`, admin())).data.allowed, false);
  assert.equal((await access("DEACTIVATE", credential)).data.status, "INACTIVE");
  const delivered = await rawOrder("ACCESS-DELIVERED", s, a, { status: "DELIVERED", delivery: { partnerId: p._id }, paidAmount: 10, dueAmount: 90 });
  const lateReceipt = await applyDuePayment({ orderId: delivered.orderId, amount: 10, method: "CASH",
    collector: { role: "DELIVERY_PARTNER", id: String(p._id) } });
  assert.equal(lateReceipt.code, 403);
  assert.equal(await Payment.countDocuments({ orderId: delivered.orderId }), 0);
  assert.equal((await call("/delivery-partner/profile", partnerToken(p))).status, 401);
  assert.equal((await access("REACTIVATE", credential)).data.status, "ACTIVE");
  const confirmation = { confirmIdentifier: String(p._id), testDataConfirmed: true };
  assert.equal((await access("DELETE_TEST_ACCOUNT", credential)).status, 400);
  assert.equal((await access("DELETE_TEST_ACCOUNT", credential, confirmation)).data.status, "DELETED");
  assert.equal(await DeliveryPartner.exists({ _id: p._id }), null);
  assert(await Order.exists({ orderId: order.orderId }));
  assert(await DeliveryEvent.exists({ orderId: order.orderId, action: "UNASSIGNED" }));
  assert.equal(await AdminAudit.countDocuments({ action: "DELIVERY_PARTNER_ACCESS", sourcePartnerId: String(p._id), outcome: "COMPLETED" }), 3);
  const performance = await call("/admin/delivery-performance", admin());
  assert.equal(performance.data.partners.find(row => row.partnerId === String(p._id)).status, "DELETED");
  const history = await call(`/admin/delivery-performance/${p._id}/orders?scope=ALL`, admin());
  const released = history.data.orders.find(row => row.orderId === order.orderId);
  assert.equal(released.assignmentHistory.at(-1).previousPartner.name, p.name);
  assert.equal(released.assignmentHistory.at(-1).partner, null);
  assert.equal(history.data.orders.find(row => row.orderId === delivered.orderId).deliveredBy.name, p.name);
  assert.equal((await call(`/admin/delivery-performance/${String(p._id).toUpperCase()}/orders`, admin())).status, 200);
});

test("partner removal and performance respect workspace access after account deletion", async () => {
  const a = await person("SCOPE-OWNER"), s = await shop("SCOPE-STORE", a), p = await partner("SCOPE-DRIVER");
  const warehouseId = "WH-0000000000000099";
  await Warehouse.create({ warehouseId, name: "Restricted dispatch" });
  const staff = await Employee.create({ employeeId: "SCOPE-STAFF", name: "Scoped", email: "scoped@test.invalid", password: "hash",
    permissions: { canGetAllDeliveryPartners: true, canManageDeliveryPartners: true } });
  const auth = jwt.sign({ id: String(staff._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const url = `/admin/delivery-partners/${p._id}`;
  const report = `/admin/delivery-performance/${p._id}`;
  const order = await rawOrder("RESTRICTED-DISPATCH", s, a, { warehouseId, status: "ASSIGNED", delivery: { partnerId: p._id } });
  await rawOrder("MAIN-DISPATCH", s, a, { delivery: { partnerId: p._id } });
  await Payment.create({ orderId: order.orderId, consumerId: s.consumerId, agentId: a.agentId, amount: 10, method: "CASH",
    collectedBy: { role: "DELIVERY_PARTNER", id: String(p._id) }, verification: { status: "APPROVED" } });
  assert.equal((await call(`${url}/orders/${order.orderId}/unassign`, admin(), "POST", { requestId: id() })).status, 200);
  assert.equal((await call(`${url}/access`, admin(), "POST", { requestId: id(), action: "DELETE_TEST_ACCOUNT", reason: "Test",
    confirmIdentifier: String(p._id), testDataConfirmed: true })).status, 200);
  const audit = await call("/admin/management-audit", auth);
  assert(!JSON.stringify(audit.data).includes(order.orderId));
  const stats = (await call("/admin/delivery-performance", auth)).data;
  assert.equal(stats.unassignedPending, 0);
  assert.equal(stats.partners.find(row => row.partnerId === String(p._id)).historicalOrders, 1);
  assert.equal(stats.partners.find(row => row.partnerId === String(p._id)).recordedAmount, 0);
  assert.deepEqual((await call(`${report}/orders?scope=ALL`, auth)).data.orders.map(row => row.orderId), ["MAIN-DISPATCH"]);
  assert.equal((await call(`${report}/collections`, auth)).data.total, 0);
  await WarehouseMembership.create({ warehouseId, employee: staff._id, active: true, permissions: { canGetAllDeliveryPartners: true } });
  assert.equal((await call(`${report}/orders?scope=ALL`, auth)).data.total, 2);
  assert.equal((await call(`${report}/collections`, auth)).data.total, 1);
});

test("agent account removal cannot race store registration", async () => {
  const a = await person("REGISTERING-AGENT");
  const remove = () => call(`/admin/agents/${a.agentId}/access`, admin(), "POST", {
    action: "DELETE", confirmIdentifier: a.agentId, reason: "Review", requestId: id(),
  });
  const locked = await withLock(`agent-management:${a.agentId}`, remove);
  assert.equal(locked.value.status, 409);
  assert.match(locked.value.data.message, /registration/);
  assert.equal((await Agent.findById(a._id)).accessStatus, "ACTIVE");
  assert.equal((await remove()).data.accessStatus, "DELETED");
});

test("agent access review blocks removal for outstanding work and lists stores for account deletion", async () => {
  const a = await person("AGENT-ACCESS"), s = await shop("AGENT-ACCESS-STORE", a);
  const url = `/admin/agents/${a.agentId}`;
  const order = await rawOrder("AGENT-ACCESS-ORDER", s, a, { status: "PLACED" });
  const collected = await Payment.create({ orderId: order.orderId, consumerId: s.consumerId, agentId: "ORIGINAL-SELLER", amount: 10, method: "CASH",
    collectedBy: { id: a.agentId, role: "AGENT" }, verification: { status: "PENDING" } });
  const access = action => call(`${url}/access`, admin(), "POST", { requestId: id(), reason: "Test review", action, confirmIdentifier: a.agentId });
  const review = await call(`${url}/access-review?action=DELETE`, admin());
  assert.equal(review.status, 200);
  assert.equal(review.data.orders.rows[0].orderId, order.orderId);
  assert.equal(review.data.stores.rows[0].consumerId, s.consumerId);
  assert.equal(review.data.cash.rows[0].orderId, order.orderId);
  assert.equal((await access(["DELETE"])).status, 400);
  assert.equal((await Agent.findById(a._id)).accessStatus, "ACTIVE");
  assert.equal((await access("DEACTIVATE")).status, 409);
  await Order.updateOne({ orderId: order.orderId }, { status: "DELIVERED" });
  assert.equal((await access("DEACTIVATE")).status, 409);
  await Payment.updateOne({ _id: collected._id }, { "verification.status": "APPROVED" });
  const deactivated = await access("DEACTIVATE");
  assert.equal(deactivated.status, 200, JSON.stringify(deactivated.data));
  await Order.updateOne({ orderId: order.orderId }, { paidAmount: 10, dueAmount: 90 });
  const lateReceipt = await applyDuePayment({ orderId: order.orderId, agentId: a.agentId, amount: 10, method: "CASH" });
  assert.equal(lateReceipt.code, 403);
  assert.equal((await access("DELETE")).status, 409);
  assert(await Order.exists({ orderId: order.orderId }));
});

test("test delivery cleanup deletes only reviewed cancelled history, keeps stores/agents/unrelated business, and replays safely", async () => {
  const a = await person("PARTNER-OWNER"), s = await shop("PARTNER-STORE", a), p = await partner("TEST-COURIER"), other = await partner("REAL-COURIER");
  const order = await rawOrder("FAKE-PARTNER-ORDER", s, a, { status: "CANCELLED", delivery: { partnerId: p._id }, paidAmount: 10, dueAmount: 90 });
  await rawOrder("KEEP-ORDER", s, a, { delivery: { partnerId: other._id } });
  await Payment.create({ orderId: order.orderId, consumerId: s.consumerId, agentId: a.agentId, amount: 10, method: "CASH", collectedBy: { id: String(p._id), role: "DELIVERY_PARTNER", name: p.name } });
  await Invoice.collection.insertOne({ orderId: order.orderId, invoiceNumber: "FAKE-COURIER-INV" });
  await DeliveryEvent.create({ orderId: order.orderId, action: "CANCELLED", partnerId: p._id });
  await DispatchMapping.create({ agentId: a.agentId, partnerId: p._id });
  await Notification.create({ title: "Test", message: "Test", recipientId: p._id, recipientModel: "DeliveryPartner", meta: { orderId: order.orderId } });
  const url = `/admin/delivery-partners/${p._id}`, preview = await call(`${url}/purge-preview`, admin());
  assert.equal(preview.status, 200); assert.equal(preview.data.allowed, true); assert.equal(preview.data.counts.orders, 1); assert.equal(preview.data.counts.payments, 1);
  const command = partnerPurgeCommand(preview);
  assert.equal((await call(`${url}/purge`, admin(), "POST", { ...command, confirmPhrase: "wrong" })).status, 400);
  const done = await call(`${url}/purge`, admin(), "POST", command); assert.equal(done.status, 200, JSON.stringify(done.data));
  for (const model of [Order, Payment, Invoice, DeliveryEvent, Notification]) assert.equal(await model.countDocuments({ orderId: order.orderId }), 0);
  assert.equal(await DeliveryPartner.countDocuments({ _id: p._id }), 0); assert.equal(await DispatchMapping.countDocuments({ partnerId: p._id }), 0);
  assert.equal(await Store.countDocuments(), 1); assert.equal(await Agent.countDocuments(), 1); assert.equal(await Order.countDocuments({ orderId: "KEEP-ORDER" }), 1); assert.equal(await DeliveryPartner.countDocuments({ _id: other._id }), 1);
  assert.equal((await call(`${url}/purge`, admin(), "POST", command)).data.alreadyProcessed, true);
  const receipt = await AdminAudit.findOne({ requestId: command.requestId }).lean(); assert.equal(receipt.action, "PURGE_TEST_DELIVERY_PARTNER"); assert.equal(receipt.sourcePartnerId, String(p._id)); assert.equal(receipt.details.removed.orders, 1);
  assert.equal((await call("/delivery-partner/profile", partnerToken(p))).status, 401);
});

test("delivery cleanup requires management permission and rejects stale previews, active work, shared partners, gateways and reward accounting", async () => {
  const a = await person("CLEANUP-A"), s = await shop("CLEANUP-S", a), p = await partner("CLEANUP-P"), second = await partner("CLEANUP-OTHER");
  const url = `/admin/delivery-partners/${p._id}`;
  const employee = await Employee.create({ employeeId: "CLEANUP-E", name: "Employee", email: "cleanup@test.invalid", password: "hash", phone: "1234", status: "ACTIVE", permissions: { canGetAllDeliveryPartners: true } });
  const employeeToken = jwt.sign({ id: String(employee._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  for (const credential of [token(a), partnerToken(p), employeeToken]) assert.equal((await call(`${url}/purge-preview`, credential)).status, 403);
  const preview = await call(`${url}/purge-preview`, admin()), command = partnerPurgeCommand(preview);
  assert.equal((await call(`${url}/purge`, employeeToken, "POST", command)).status, 403);
  assert.equal((await call(`/admin/delivery-partners/${second._id}/purge`, admin(), "POST", command)).status, 400);
  assert.equal((await call(`${url}/purge`, admin(), "POST", { ...command, testDataConfirmed: false })).status, 400);
  await DeliveryPartner.updateOne({ _id: p._id }, { $set: { name: "Changed after preview" } });
  const stale = await call(`${url}/purge`, admin(), "POST", command); assert.equal(stale.status, 409); assert.match(stale.data.message, /data changed/);
  await rawOrder("AFTER-PREVIEW", s, a, { status: "ASSIGNED", delivery: { partnerId: p._id } });
  assert.equal((await call(`${url}/purge`, admin(), "POST", command)).status, 409);
  let review = await call(`${url}/purge-preview`, admin()); assert.equal(review.data.allowed, false); assert(review.data.blockers.some(x => /Cancel all/.test(x)));
  await Order.updateOne({ orderId: "AFTER-PREVIEW" }, { $set: { status: "CANCELLED", assignmentHistory: [{ partnerId: p._id, previousPartnerId: second._id }] } });
  review = await call(`${url}/purge-preview`, admin()); assert(review.data.blockers.some(x => /another delivery partner/.test(x)));
  await Order.updateOne({ orderId: "AFTER-PREVIEW" }, { $set: { assignmentHistory: [], paymentMode: "RAZORPAY" } });
  review = await call(`${url}/purge-preview`, admin()); assert(review.data.blockers.some(x => /Online payment/.test(x)));
  await Order.updateOne({ orderId: "AFTER-PREVIEW" }, { $set: { paymentMode: "CASH" } });
  const target = await mongoose.model("Target").create({ name: "Shared goal", rewardAmount: 0, type: "ORDER", period: "MONTHLY", startDate: new Date(0), endDate: new Date(Date.now() + 86400000), targetValue: 10, assignedAgentIds: [a.agentId] });
  await mongoose.model("AgentTargetProgress").create({ agentId: a.agentId, targetId: target._id, type: "ORDER" });
  review = await call(`${url}/purge-preview`, admin()); assert(review.data.blockers.some(x => /target progress/.test(x)));
  assert.equal((await call(`${url}/purge`, admin(), "POST", partnerPurgeCommand(review))).status, 409);
  assert.equal(await DeliveryPartner.countDocuments({ _id: p._id }), 1); assert.equal(await Order.countDocuments(), 1);
  await mongoose.model("AgentTargetProgress").deleteMany({});
  await Return.collection.insertOne({ returnId: "TEST-ACTIVE-PICKUP", orderId: "AFTER-PREVIEW", consumerId: s.consumerId, agentId: a.agentId, status: "PICKUP_ASSIGNED", pickup: { partnerId: p._id } });
  review = await call(`${url}/purge-preview`, admin()); assert(review.data.blockers.some(x => /return pickups/.test(x)));
});

test("partner assignment fence prevents new work from racing a test cleanup", async () => {
  const a = await person("RACE-PARTNER-A"), s = await shop("RACE-PARTNER-S", a), p = await partner("RACE-PARTNER");
  const url = `/admin/delivery-partners/${p._id}`, preview = await call(`${url}/purge-preview`, admin());
  await rawOrder("RACE-CONFIRMED", s, a, { status: "CONFIRMED", delivery: {} });
  const [assignment, cleanup] = await Promise.all([
    call("/agent/orders/RACE-CONFIRMED/assign", admin(), "PUT", { partnerId: String(p._id) }),
    call(`${url}/purge`, admin(), "POST", partnerPurgeCommand(preview)),
  ]);
  assert([200, 404, 409].includes(assignment.status), JSON.stringify(assignment));
  assert([200, 409].includes(cleanup.status), JSON.stringify(cleanup));
  const active = await Order.findOne({ orderId: "RACE-CONFIRMED" }).lean(), exists = await DeliveryPartner.exists({ _id: p._id });
  assert(!active.delivery?.partnerId || exists, JSON.stringify({ assignment, cleanup }));
  if (!exists) await assert.rejects(mongoose.connection.transaction(session => guardPartnerAssignment(p._id, session)), /no longer available/);
});

test("partner cleanup rolls back on audit failure and retries durable file jobs while retaining shared documents", async () => {
  const storage = storageFixture(), originalAuditCreate = AdminAudit.create;
  try {
    const a = await person("FILE-PARTNER-A"), s = await shop("FILE-PARTNER-S", a), p = await partner("FILE-PARTNER"), other = await partner("FILE-KEEP");
    const documentUrl = "https://res.cloudinary.com/synthetic-storage/image/upload/v1/bengol_spices/delivery_partners/shared-id.jpg";
    await DeliveryPartner.updateMany({ _id: { $in: [p._id, other._id] } }, { $set: { "documents.documentUrl": documentUrl } });
    await rawOrder("FILE-PARTNER-ORDER", s, a, { status: "CANCELLED", delivery: { partnerId: p._id } });
    await Invoice.collection.insertOne({ orderId: "FILE-PARTNER-ORDER", invoiceNumber: "BS-FILE-TEST", pdfUrl: "https://res.cloudinary.com/synthetic-storage/image/upload/v1/bengol_spices/invoices/BS-FILE-TEST.pdf" });
    const url = `/admin/delivery-partners/${p._id}`, review = await call(`${url}/purge-preview`, admin());
    let command = partnerPurgeCommand(review);
    assert.equal(review.data.allowed, true); assert.equal(review.data.counts.sharedFiles, 1);
    AdminAudit.create = async () => { throw new Error("Synthetic audit failure"); };
    assert.equal((await call(`${url}/purge`, admin(), "POST", command)).status, 500);
    assert(await DeliveryPartner.exists({ _id: p._id })); assert(await Order.exists({ orderId: "FILE-PARTNER-ORDER" })); assert.equal(await mongoose.model("MediaDeletionJob").countDocuments(), 0);
    AdminAudit.create = originalAuditCreate;
    assert.equal((await call(`${url}/purge`, admin(), "POST", command)).status, 409);
    command = partnerPurgeCommand(await call(`${url}/purge-preview`, admin()));
    cloudinary.uploader.destroy = async () => { throw new Error("Synthetic storage outage"); };
    const deleted = await call(`${url}/purge`, admin(), "POST", command);
    assert.equal(deleted.status, 200, JSON.stringify(deleted.data)); assert(deleted.data.cleanup.failed > 0); assert.equal(deleted.data.cleanup.shared, 1);
    cloudinary.uploader.destroy = async publicId => { storage.calls.push({ publicId }); return { result: "ok" }; };
    const retry = await call(`/admin/data-cleanups/${command.requestId}/retry-media`, admin(), "POST");
    assert.equal(retry.status, 200); assert.equal(retry.data.cleanup.failed, 0); assert.equal(retry.data.cleanup.shared, 1);
    assert(!storage.calls.some(item => item.publicId === "bengol_spices/delivery_partners/shared-id"));
    assert.equal((await DeliveryPartner.findById(other._id)).documents.documentUrl, documentUrl);
  } finally { AdminAudit.create = originalAuditCreate; storage.restore(); }
});

test("agent collection report reconciles partial payments, verification, cancellation, returns and original-agent attribution", async () => {
  const a = await person("REPORT-A"), b = await person("REPORT-B"); await person("NO-ORDERS"); const s = await shop("REPORT-S", a, { currentAgentId: b.agentId });
  const paidAt = new Date(Date.now() - 60000);
  const payment = (orderId, amount, verification, extra = {}) => Payment.create({ orderId, consumerId: s.consumerId, agentId: a.agentId, amount, method: verification ? "CASH" : "RAZORPAY", createdAt: paidAt, ...(verification && { verification: { status: verification, countedAt: paidAt } }), ...extra });
  await rawOrder("PARTIAL", s, a, { totalAmount: 10000, paidAmount: 6000, dueAmount: 4000 });
  await payment("PARTIAL", 2000, "APPROVED", { collectedBy: { id: "delivery-collector", role: "DELIVERY_PARTNER" } });
  await payment("PARTIAL", 3000, "PENDING"); await payment("PARTIAL", 1000, null, { agentId: b.agentId });
  await rawOrder("RETURNED", s, a, { totalAmount: 300, paidAmount: 300, dueAmount: 0 }); await payment("RETURNED", 300, "APPROVED");
  await Return.collection.insertOne({ returnId: "REPORT-R1", orderId: "RETURNED", status: "COMPLETED" });
  await rawOrder("PART-RETURN", s, a, { totalAmount: 200, paidAmount: 200, dueAmount: 0 }); await payment("PART-RETURN", 200, "APPROVED");
  await Return.collection.insertOne({ returnId: "REPORT-R2", orderId: "PART-RETURN", status: "REFUND_PROCESSED", refund: { amount: 50 } });
  await rawOrder("CANCELLED-REPORT", s, a, { status: "CANCELLED", paidAmount: 50 }); await payment("CANCELLED-REPORT", 50, "APPROVED");
  await payment("MISSING-ORDER", 9000, "APPROVED");
  await rawOrder("REJECTED-REPORT", s, b, { paidAmount: 100 }); await payment("REJECTED-REPORT", 100, "REJECTED", { agentId: b.agentId });
  const result = await call("/agent/orders/agent-collection-performance", admin()); assert.equal(result.status, 200); assert.equal(result.data.calculation, "VERIFIED_ELIGIBLE_V2"); assert.equal(result.data.data.length, 2);
  const first = result.data.data.find(row => row._id === a.agentId), second = result.data.data.find(row => row._id === b.agentId);
  assert.equal(first.totalCollected, 3150); assert.equal(first.transactions, 3); assert.equal(first.recordedAmount, 6500); assert.equal(first.recordedTransactions, 5);
  assert.equal(first.pendingVerificationAmount, 3000); assert.equal(first.excludedVerifiedAmount, 350); assert.equal(first.unreconciledOrders, 0); assert.equal(first.attributionMismatchCount, 1);
  assert.equal(second.totalCollected, 0); assert.equal(second.transactions, 0); assert.equal(second.recordedAmount, 100); assert.equal(second.rejectedAmount, 100);
  assert.equal((await getSalesOverview()).allTime.collected, 3150);
  assert.equal((await call("/agent/orders/agent-collection-performance", token(a))).status, 403);
});

test("agent report flags unreconciled ledgers, defers future dates and never mutates financial records", async () => {
  const a = await person("RECON-A"), s = await shop("RECON-S", a), now = new Date(), past = new Date(now.getTime() - 60000), future = new Date(now.getTime() + 86400000);
  for (const [orderId, paid] of [["UNBALANCED", 100], ["FUTURE", 100], ["UNDATED", 10], ["PAISE", 1]]) await rawOrder(orderId, s, a, { paidAmount: paid });
  for (const [orderId, amount, at] of [["UNBALANCED", 150, past], ["FUTURE", 100, future], ["PAISE", 0.33, past], ["PAISE", 0.33, past], ["PAISE", 0.34, past]]) await Payment.create({ orderId, consumerId: s.consumerId, agentId: a.agentId, amount, method: "CASH", createdAt: at, verification: { status: "APPROVED", countedAt: at } });
  await Payment.collection.insertOne({ orderId: "UNDATED", consumerId: s.consumerId, agentId: a.agentId, amount: 10, method: "CASH", verification: { status: "APPROVED", countedAt: past } });
  const beforeOrders = await Order.find().sort({ orderId: 1 }).lean(), beforePayments = await Payment.find().sort({ _id: 1 }).lean();
  const result = await call("/agent/orders/agent-collection-performance", admin()); assert.equal(result.status, 200);
  const row = result.data.data[0]; assert.equal(row.totalCollected, 1); assert.equal(row.transactions, 3); assert.equal(row.recordedAmount, 211);
  assert.equal(row.unreconciledOrders, 1); assert.equal(row.ledgerDifference, -50); assert.equal(row.unreconciledVerifiedAmount, 150); assert.equal(row.deferredVerifiedAmount, 110);
  assert.deepEqual(await Order.find().sort({ orderId: 1 }).lean(), beforeOrders); assert.deepEqual(await Payment.find().sort({ _id: 1 }).lean(), beforePayments);
});

test("store report agent selector is report-permission scoped and exposes only name email and ID", async () => {
  const a = await person("SELECT-A"), b = await person("SELECT-B", { accessStatus: "DEACTIVATED" });
  const employee = await Employee.create({ employeeId: "SELECT-E", name: "Staff", email: "selector@test.invalid", password: "hash" });
  const auth = jwt.sign({ role: "EMPLOYEE", id: String(employee._id), employeeId: employee.employeeId }, process.env.JWT_SECRET);
  const path = "/agent/store/reports/agents";
  assert.equal((await call(path, auth)).status, 403); assert.equal((await call(path, token(a))).status, 403);
  await Employee.updateOne({ _id: employee._id }, { "permissions.canViewStoreReports": true });
  const result = await call(path, auth); assert.equal(result.status, 200); assert.equal(result.data.agents.length, 2);
  assert.deepEqual(Object.keys(result.data.agents[0]).sort(), ["agentId", "email", "name"]);
  assert(result.data.agents.some(agent => agent.agentId === b.agentId));
});

test("mapping revocation requires delivery assignment permission, stale guarded, audited and leaves existing orders unchanged", async () => {
  const a = await person("REVOKE-A"), s = await shop("REVOKE-S", a), p = await partner("REVOKE-DP");
  await rawOrder("REVOKE-ASSIGNED", s, a, { status: "ASSIGNED", delivery: { partnerId: p._id, assignedAt: new Date() } });
  const existing = await Order.findOne({ orderId: "REVOKE-ASSIGNED" }).lean();
  const saved = await call("/admin/dispatch-mappings", admin(), "PUT", { agentId: a.agentId, partnerId: String(p._id), enabled: true });
  const body = { partnerId: String(p._id), updatedAt: saved.data.mapping.updatedAt }, path = `/admin/dispatch-mappings/${a.agentId}`;
  assert.equal((await call(path, token(a), "DELETE", body)).status, 403);
  const employee = await Employee.create({ employeeId: "REVOKE-E", name: "Staff", email: "revoke@test.invalid", password: "hash", permissions: { canGetAllDeliveryPartners: true } });
  const auth = jwt.sign({ role: "EMPLOYEE", id: String(employee._id), employeeId: employee.employeeId }, process.env.JWT_SECRET);
  assert.equal((await call(path, auth, "DELETE", body)).status, 403);
  assert.equal((await call(path, admin(), "DELETE", { ...body, updatedAt: "2000-01-01T00:00:00Z" })).status, 409);
  assert.equal(await DispatchMapping.countDocuments(), 1);
  assert.equal((await call(path, admin(), "DELETE", body)).status, 200);
  assert.equal(await DispatchMapping.countDocuments(), 0); assert.deepEqual(await Order.findOne({ orderId: existing.orderId }).lean(), existing);
  assert.equal((await call(path, admin(), "DELETE", body)).data.alreadyRevoked, true);
  assert.equal(await AdminAudit.countDocuments({ action: "REVOKE_DISPATCH_MAPPING" }), 1);
  await rawOrder("REVOKE-NEXT", s, a, { status: "PLACED" });
  const confirmed = await call("/agent/orders/REVOKE-NEXT/confirm", admin(), "PUT", {});
  assert.equal(confirmed.status, 200); assert.equal(confirmed.data.assignment.assigned, false);
  const again = await call("/admin/dispatch-mappings", admin(), "PUT", { agentId: a.agentId, partnerId: String(p._id), enabled: true });
  const original = AdminAudit.create;
  try { AdminAudit.create = async () => { throw new Error("Synthetic revoke audit failure"); }; assert.equal((await call(path, admin(), "DELETE", { ...body, updatedAt: again.data.mapping.updatedAt })).status, 500); }
  finally { AdminAudit.create = original; }
  assert.equal(await DispatchMapping.countDocuments(), 1);
});

test("one Main order reconciles across catalogue, placement, confirmation, handover, collection and office review", async t => {
  const storage = storageFixture();
  t.after(() => storage.restore());
  const a = await person("FLOW-A"), s = await shop("FLOW-S", a, { phone: "9000000017" }), driver = await partner("FLOW-D");
  const product = await Product.create({ name: "Test spice", title: "Small", sku: "FLOW-01", category: "Whole Spices",
    uom: "packet", price: 10, retailerPrice: 10, gstPercentage: 5, minOrderQty: 2, stock: 30,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  await DispatchMapping.create({ agentId: a.agentId, partnerId: driver._id, enabled: true });
  const agent = token(a), partnerAuth = partnerToken(driver);
  assert.equal((await call(`/agent/store/${s.consumerId}/products`, agent)).data.products[0].sku, product.sku);
  const placed = await call("/agent/orders", agent, "POST", { consumerId: s.consumerId, paymentMode: "CASH", paidAmount: 0, requestId: id(),
    products: [{ productId: String(product._id), name: product.name, uom: "packet", quantity: 10, unitPrice: 10 }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const orderId = placed.data.orderId, path = `/agent/orders/${orderId}`;
  await waitForStoreRelease(s.consumerId);
  const confirmed = await call(path + "/confirm", admin(), "PUT", { expectedRevision: 0 });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
  assert.equal(confirmed.data.assignment.assigned, true);
  for (const status of ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"]) {
    await waitForStoreRelease(s.consumerId);
    const step = await call(path + "/delivery-status", partnerAuth, "PUT", { status, deliveryCode: s.deliveryCode });
    assert.equal(step.status, 200, JSON.stringify(step.data));
  }
  await waitForStoreRelease(s.consumerId);
  const paymentPath = `/delivery-partner/orders/${orderId}/payments`;
  const collected = await call(paymentPath, partnerAuth, "POST", { amount: 25, method: "CASH", clientRequestId: id() });
  assert.equal(collected.status, 200, JSON.stringify(collected.data));
  assert.equal((await call(paymentPath, partnerAuth)).data.pendingVerificationAmount, 25);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(`/admin/cash-payments/${collected.data.payment.id}/approve`, admin(), "POST", {})).status, 200);
  const ledger = (await call(paymentPath, partnerAuth)).data;
  assert.deepEqual([ledger.totalAmount, ledger.verifiedAmount, ledger.dueAmount, ledger.agentId], [100, 25, 75, a.agentId]);
  assert.equal(ledger.payments[0].collector.id, String(driver._id));
  assert.equal(await Invoice.countDocuments({ orderId }), 1);
  const issued = await Invoice.findOne({ orderId }).lean();
  assert.equal(issued.buyer.phone, s.phone);
  assert.equal(issued.showInclusiveRates, process.env.GST_INCLUSIVE_INVOICE_ENABLED === "true");
  assert.equal(issued.totalGST, 4.76);
  const detail = await call(`/admin/bills/${issued._id}`, admin());
  assert.equal(detail.status, 200);
  const { bill } = detail.data;
  assert.deepEqual([bill.billAmount, bill.paidAmount, bill.dueAmount], [100, 25, 75]);
  assert.equal(issued.items[0].inclusiveUnitPrice * bill.items[0].quantity, bill.billAmount);
  const { totals } = await productSales({ agentId: a.agentId, from: new Date(+issued.createdAt - 86400000), to: new Date(Date.now() + 86400000) });
  const { reconciliation } = totals;
  assert.deepEqual([reconciliation.orderValue, reconciliation.collected, reconciliation.deliveredBalance],
    [bill.billAmount, ledger.verifiedAmount, bill.dueAmount]);
  assert.equal((await Product.findById(product._id)).stock, 20);
});

test("wallet, office payouts and history reconcile to paise under competing payout requests", async () => {
  const a = await person("LEDGER-A"), b = await person("LEDGER-B");
  await AgentIncentiveLedger.create([{ agentId: a.agentId, type: "EARNING", amount: 60.50 },
    { agentId: b.agentId, type: "EARNING", amount: 100 }]);
  const payout = { agentId: a.agentId, amount: 60.50 };
  const path = "/api/incentives/payout";
  assert.equal((await call(path, token(a), "POST", payout)).status, 403);
  const results = await Promise.all([call(path, admin(), "POST", payout), call(path, admin(), "POST", payout)]);
  assert.equal(results.filter(result => result.status === 200).length, 1);
  assert.ok(results.every(result => [200, 400, 409].includes(result.status)));
  const { totalEarned, totalCredited, pending } = (await call("/api/incentives/summary", token(a))).data;
  assert.deepEqual([totalEarned, totalCredited, pending], [60.50, 60.50, 0]);
  assert.equal((await call("/api/incentives/summary", token(b))).data.pending, 100);
  const rows = (await call("/api/incentives/history", token(a))).data.data;
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.agentId === a.agentId && !row.recordedBy));
});

test("initial order failure rolls back stock, order, payment and invoice metadata together", async () => {
  const a = await person("A"), s = await shop("S", a);
  const product = await Product.create({ name: "Spice", title: "Spice", category: "Spice", sku: "ATOMIC", uom: "packet", price: 10, stock: 100, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const fields = await rawOrder("ATOMIC", s, a, { status: "PLACED", paidAmount: 1, dueAmount: 99, paymentStatus: "PENDING", ...newOrderCredit("RETAILER") });
  await Order.deleteOne({ orderId: fields.orderId });
  const args = { fields, stockLines: [{ productId: product._id, quantity: 10 }], storeType: "RETAILER", paymentMethod: "CASH" };
  for (const target of [Payment, Invoice]) {
    const original = target.create;
    try { target.create = async () => { throw new Error("Synthetic initial record failure"); }; await assert.rejects(createInitialOrderRecords(args)); }
    finally { target.create = original; }
    assert.equal(await Order.countDocuments(), 0); assert.equal(await Payment.countDocuments(), 0); assert.equal(await Invoice.countDocuments(), 0); assert.equal((await Product.findById(product._id)).stock, 100);
  }
  const created = await createInitialOrderRecords(args);
  assert.equal(created.payment.collectionKind, "INITIAL"); assert.equal(created.payment.verification.status, "PENDING"); assert.equal(created.invoice.payments.length, 1); assert.equal(created.invoice.paidAmount, 1); assert.equal((await Product.findById(product._id)).stock, 90);
});

test("store proposals require scoped access, whitelist fields and preserve historical order/invoice snapshots", async () => {
  const a = await person("A"), b = await person("B"), s = await shop("S", a); await shop("OTHER", b);
  await rawOrder("OLD-SNAPSHOT", s, a); await Invoice.create({ orderId: "OLD-SNAPSHOT", invoiceNumber: "OLD-SNAPSHOT", buyer: { name: "Original store", address: "Original address" } });
  const historicalOrder = await Order.findOne({ orderId: "OLD-SNAPSHOT" }).lean(), historicalInvoice = await Invoice.findOne({ orderId: "OLD-SNAPSHOT" }).lean();
  const body = { clientRequestId: id(), changes: { storeName: "Corrected Store", gstNumber: "19ABCDE1234F1Z5" } };
  assert.equal((await call("/agent/store/OTHER/change-requests", token(a), "POST", body)).status, 404);
  for (const changes of [{ storeType: "DISTRIBUTOR" }, { currentAgentId: "B" }, { image: { url: "https://example.invalid/injected" } }, { gstNumber: "bad" }]) assert.equal((await call("/agent/store/S/change-requests", token(a), "POST", { ...body, changes })).status, 400);
  const requested = await call("/agent/store/S/change-requests", token(a), "POST", body); assert.equal(requested.status, 201);
  const requestId = requested.data.request._id;
  assert.equal((await Store.findOne({ consumerId: "S" })).storeName, "S");
  assert.equal((await call("/agent/store/S/change-requests", token(a), "POST", { ...body, clientRequestId: id() })).status, 409);
  assert.equal((await call("/agent/store/S/change-requests", token(a), "POST", body)).data.replayed, true);
  const employee = await Employee.create({ employeeId: "REVIEW-E", name: "Reviewer", email: "review@test.invalid", password: "hash", permissions: { canManageAgents: true } });
  const auth = jwt.sign({ role: "EMPLOYEE", id: String(employee._id), employeeId: employee.employeeId }, process.env.JWT_SECRET);
  const review = { decision: "APPROVED", reason: "Verified with store owner" };
  assert.equal((await call("/agent/store/change-requests", auth)).status, 403);
  assert.equal((await call(`/agent/store/change-requests/${requestId}`, auth, "PUT", review)).status, 403);
  await Employee.updateOne({ _id: employee._id }, { "permissions.canReviewStoreChanges": true });
  assert.equal((await call(`/agent/store/change-requests/${requestId}`, auth, "PUT", review)).status, 200);
  const changed = await Store.findOne({ consumerId: "S" }); assert.equal(changed.storeName, "Corrected Store"); assert.equal(changed.gstNumber, "19ABCDE1234F1Z5"); assert.equal(changed.detailsVersion, 1);
  assert.deepEqual(await Order.findOne({ orderId: "OLD-SNAPSHOT" }).lean(), historicalOrder); assert.deepEqual(await Invoice.findOne({ orderId: "OLD-SNAPSHOT" }).lean(), historicalInvoice);
  const old = await StoreChangeRequest.findById(requestId).lean(); assert.equal(old.before.storeName, "S"); assert.equal(old.reviewedBy.role, "EMPLOYEE"); assert(!JSON.stringify(old).includes("deliveryCode"));
  assert.equal((await call(`/agent/store/change-requests/${requestId}`, auth, "PUT", review)).status, 409);
  const pending = await call("/agent/store/S/change-requests", token(a), "POST", { clientRequestId: id(), changes: { ownerName: "New owner" } });
  await Store.updateOne({ consumerId: "S" }, { currentAgentId: "B", $inc: { ownershipVersion: 1 } });
  assert.equal((await call(`/agent/store/change-requests/${pending.data.request._id}`, auth, "PUT", review)).status, 409);
  assert.equal((await call(`/agent/store/change-requests/${pending.data.request._id}`, auth, "PUT", { decision: "REJECTED", reason: "Ownership changed" })).status, 200);
  assert.equal((await Store.findOne({ consumerId: "S" })).ownerName, "Owner");
});

test("GST stays optional and new-mobile GPS rejects poor, stale or photo-mismatched readings while preserving old clients", () => {
  assert.equal(readGstNumber(undefined), ""); assert.equal(readGstNumber(""), ""); assert.equal(readGstNumber(" 19abcde1234f1z5 "), "19ABCDE1234F1Z5"); assert.throws(() => readGstNumber({}));
  const now = Date.now(), metadata = { registrationVersion: "2", locationAccuracy: "50", locationCapturedAt: String(now), photoTakenAt: String(now - 1000) };
  assert.equal(registrationGps(metadata, now).accuracy, 50); assert.deepEqual(registrationGps({}, now), {});
  for (const extra of [{ locationAccuracy: "51" }, { locationAccuracy: "" }, { locationCapturedAt: String(now - 120001) }, { photoTakenAt: String(now + 3000) }, { locationMocked: "true" }]) assert.throws(() => registrationGps({ ...metadata, ...extra }, now));
});

test("new mobile store registration records optional GST and accurate photo GPS, and concurrent phones cannot duplicate", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"), b = await person("B");
    for (const agent of [a, b]) await AgentSalesLocation.create({ agentId: agent.agentId, state: "WEST BENGAL", city: "Kolkata", pincodes: ["743503"], assignedByModel: "Admin" });
    const now = Date.now();
    const body = { storeName: "Mobile store", ownerName: "Owner", phone: "9000000555", state: "WEST BENGAL", city: "Kolkata", street: "Test", pincode: "743503", latitude: "22.5", longitude: "88.3", storeType: "RETAILER", registrationVersion: "2", locationAccuracy: "20", locationCapturedAt: String(now), photoTakenAt: String(now - 500), gstNumber: "19ABCDE1234F1Z5" };
    const results = await Promise.all([a, b].map(async (agent, i) => { const c = capture(); await createStore({ user: { agentId: agent.agentId }, body: { ...body }, file: { path: "https://example.invalid/photo.png", filename: `synthetic-concurrent-${i}` } }, c.res); return c.result; }));
    assert.equal(results.filter(r => r.code === 201).length, 1); assert.equal(await Store.countDocuments({ phone: body.phone }), 1);
    const stored = await Store.findOne({ phone: body.phone }); assert.equal(stored.gstNumber, body.gstNumber); assert.equal(stored.location.accuracy, 20); assert.equal(stored.location.capturedAt.getTime(), now);
    const bad = capture(); await createStore({ user: { agentId: a.agentId }, body: { ...body, phone: "9000000556", locationAccuracy: "51" }, file: { path: "https://example.invalid/photo.png", filename: "synthetic-poor-gps" } }, bad.res);
    assert.equal(bad.result.code, 400); assert.equal(await Store.countDocuments({ phone: "9000000556" }), 0);
    const optional = capture(); await createStore({ user: { agentId: a.agentId }, body: { ...body, phone: "9000000557", gstNumber: "" }, file: { path: "https://example.invalid/photo.png", filename: "synthetic-optional-gst" } }, optional.res);
    assert.equal(optional.result.code, 201); assert.equal((await Store.findOne({ phone: "9000000557" })).gstNumber, "");
  } finally { storage.restore(); }
});

test("concurrent different-order requests cannot reuse one payment identity or overpay an order", async () => {
  const a = await person("A"), s = await shop("S", a);
  for (const code of ["ONE", "TWO"]) await rawOrder(code, s, a, { paidAmount: 1, dueAmount: 99, paymentStatus: "PENDING" });
  const request = id();
  const results = await Promise.all(["ONE", "TWO"].map(orderId => applyDuePayment({ orderId, agentId: "A", amount: 20, method: "CASH", clientRequestId: request })));
  assert.equal(results.filter(r => r.ok).length, 1); assert.equal(results.filter(r => !r.ok && r.code === 409).length, 1); assert.equal(await Payment.countDocuments({ clientRequestId: request }), 1);
  const success = results.find(r => r.ok), due = success.order.dueAmount;
  const attempts = await Promise.all([id(), id()].map(clientRequestId => applyDuePayment({ orderId: success.order.orderId, agentId: "A", amount: due, method: "CASH", clientRequestId })));
  assert.equal(attempts.filter(r => r.ok).length, 1); assert.equal((await Order.findOne({ orderId: success.order.orderId })).dueAmount, 0);
  assert.equal((await applyDuePayment({ orderId: "TWO", agentId: "A", amount: true, method: "CASH" })).code, 400);
});

test("delivery performance separates reassigned history, current responsibility, failed attempts and collection history", async () => {
  const a = await person("A"), s = await shop("S", a), first = await partner("FIRST"), second = await partner("SECOND");
  const by = { id: "admin", role: "ADMIN", name: "Admin" };
  await rawOrder("MOVED", s, a, { delivery: { partnerId: second._id, deliveredAt: new Date() }, assignmentHistory: [{ partnerId: first._id, at: new Date(), mode: "MANUAL", by }, { partnerId: second._id, at: new Date(), mode: "MANUAL", by }] });
  await DeliveryEvent.create({ orderId: "MOVED", action: "ASSIGNED", partnerId: first._id, by });
  for (let i = 0; i < 3; i++) await DeliveryEvent.create({ orderId: "MOVED", action: "COULD_NOT_DELIVER", partnerId: first._id, by });
  await rawOrder("PENDING", s, a, { status: "SHIPPED", delivery: { partnerId: first._id } });
  await rawOrder("DONE", s, a, { status: "DELIVERED", delivery: { partnerId: first._id, deliveredAt: new Date() } });
  await rawOrder("CANCELLED", s, a, { status: "CANCELLED", delivery: { partnerId: first._id } });
  await rawOrder("UNASSIGNED", s, a, { status: "CONFIRMED" });
  await Payment.create({ orderId: "MOVED", consumerId: "S", agentId: "A", amount: 20, method: "CASH", collectedBy: { id: String(first._id), role: "DELIVERY_PARTNER" }, verification: { status: "PENDING" } });
  const report = await call("/admin/delivery-performance", admin()); assert.equal(report.status, 200);
  const row = report.data.partners.find(row => row.partnerId === String(first._id));
  assert.equal(row.historicalOrders, 4); assert.equal(row.currentOrders, 3); assert.equal(row.pending, 1); assert.equal(row.delivered, 1); assert.equal(row.cancelled, 1); assert.equal(row.reassignedAway, 1); assert.equal(row.failedAttempts, 3); assert.equal(row.distinctFailedOrders, 1); assert.equal(row.completionRate, 50); assert.equal(row.recordedAmount, 20); assert.equal(row.pendingVerificationAmount, 20); assert.equal(report.data.unassignedPending, 1);
  const ledger = await call("/delivery-partner/collections", partnerToken(first)); assert.equal(ledger.status, 200); assert.equal(ledger.data.total, 1); assert.equal(ledger.data.payments[0].canOpenOrder, false); assert.equal(ledger.data.recordedAmount, 20); assert(!JSON.stringify(ledger.data).includes("deliveryCode"));
  const failed = await call(`/admin/delivery-performance/${first._id}/orders?scope=FAILED`, admin()); assert.equal(failed.data.total, 1); assert.equal(failed.data.orders[0].failedAttempts, 3); assert.equal(failed.data.orders[0].responsible, false);
  assert.equal((await call(`/admin/delivery-performance/${first._id}/orders?scope=PENDING`, admin())).data.total, 1);
  assert.equal((await call(`/admin/delivery-performance/${first._id}/orders?scope=CANCELLED`, admin())).data.total, 1);
  assert.equal((await call("/delivery-partner/collections", partnerToken(second))).data.total, 0);
  assert.equal((await call("/admin/delivery-performance?dateBasis=invalid", admin())).status, 400);
});

test("delivery report retains legacy previous partners and collector-only receipts without inventing assignments", async () => {
  const a = await person("A"), s = await shop("S", a), first = await partner("FIRST"), second = await partner("SECOND"), collector = await partner("COLLECTOR");
  const at = new Date("2026-10-29T06:00:00Z"), by = { id: "admin", role: "ADMIN", name: "Admin" };
  const move = { partnerId: second._id, previousPartnerId: first._id, at, mode: "MANUAL", by };
  await rawOrder("LEGACY-MOVE", s, a, { createdAt: at, delivery: { partnerId: second._id, deliveredAt: at }, assignmentHistory: [move, move], deliveryOtp: { code: "SECRET-OTP" } });
  await rawOrder("OWN", s, a, { createdAt: at, delivery: { partnerId: first._id, deliveredAt: at } });
  await rawOrder("COLLECTION-ONLY", s, a, { createdAt: at, delivery: { partnerId: second._id, deliveredAt: at } });
  for (const [amount, status] of [[10.11, "PENDING"], [2.22, "REJECTED"], [3.33, "APPROVED"]]) await Payment.create({ orderId: "LEGACY-MOVE", consumerId: "S", agentId: "A", amount, method: "CASH", collectedBy: { id: String(first._id), role: "DELIVERY_PARTNER" }, verification: { status } });
  await Payment.create({ orderId: "COLLECTION-ONLY", consumerId: "S", agentId: "A", amount: 5, method: "CASH", collectedBy: { id: String(collector._id), role: "DELIVERY_PARTNER" }, verification: { status: "APPROVED" } });
  const report = await call("/admin/delivery-performance", admin()); assert.equal(report.status, 200);
  const row = report.data.partners.find(p => p.partnerId === String(first._id));
  assert.equal(row.historicalOrders, 2); assert.equal(row.reassignedAway, 1); assert.equal(row.delivered, 1); assert.equal(row.completionRate, 100);
  assert.equal(row.recordedAmount, 15.66); assert.equal(row.verifiedAmount, 3.33); assert.equal(row.pendingVerificationAmount, 10.11); assert.equal(row.rejectedAmount, 2.22);
  const collectorRow = report.data.partners.find(p => p.partnerId === String(collector._id)); assert.equal(collectorRow.recordedAmount, 5); assert.equal(collectorRow.historicalOrders, 0); assert.equal(collectorRow.delivered, 0);
  const base = `/admin/delivery-performance/${first._id}/orders`;
  const all = await call(base + "?scope=ALL", admin()); assert.equal(all.status, 200); assert.equal(all.data.total, 2); assert.equal(all.data.orders.length, 2);
  const moved = await call(base + "?scope=REASSIGNED", admin()); assert.equal(moved.data.total, 1); assert.equal(moved.data.orders[0].orderId, "LEGACY-MOVE"); assert.equal(moved.data.orders[0].currentPartner.id, String(second._id)); assert.equal(moved.data.orders[0].assignmentHistory[0].previousPartner.id, String(first._id));
  const delivered = await call(base, admin()); assert.equal(delivered.data.total, 1); assert.equal(delivered.data.orders[0].orderId, "OWN"); assert.equal(delivered.data.orders[0].products[0].name, "Spice"); assert.equal(delivered.data.orders[0].products[0].quantity, 1); assert.equal(delivered.data.orders[0].deliveredBy.source, "ORDER_RECORD");
  assert(!JSON.stringify(all.data).includes("SECRET-OTP")); assert(!JSON.stringify(all.data).includes("unitPrice")); assert(!JSON.stringify(all.data).includes("deliveryCode"));
  const excluded = await call(base + "?dateBasis=DELIVERED&from=2026-10-30&to=2026-10-30", admin()); assert.equal(excluded.data.total, 0);
  const ledger = await call(`/admin/delivery-performance/${first._id}/collections`, admin()); assert.equal(ledger.data.total, 3); assert.equal(Math.round(ledger.data.recordedAmount * 100), 1566);
});

test("partner items page stably, filter literal product names, preserve delivery evidence and enforce live employee permissions", async () => {
  const a = await person("A"), s = await shop("S", a), p = await partner("PARTNER"), at = new Date("2026-10-29T06:00:00Z");
  for (let i = 0; i < 28; i++) await rawOrder(`ITEM-${String(i).padStart(3, "0")}`, s, a, { createdAt: at, delivery: { partnerId: p._id }, products: [{ name: i === 0 ? "Spice [one]" : "Spice plain", quantity: 10, uom: "packet", unitPrice: 10, totalPrice: 100 }] });
  await DeliveryEvent.create({ orderId: "ITEM-000", action: "DELIVERED", partnerId: p._id, partnerName: "Recorded handover name", by: { id: String(p._id), role: "DELIVERY_PARTNER", name: "Recorded handover name" } });
  const base = `/admin/delivery-performance/${p._id}/orders`;
  const first = await call(base, admin()), second = await call(base + "?page=2", admin()); assert.equal(first.status, 200); assert.equal(first.data.total, 28); assert.equal(first.data.orders.length, 25); assert.equal(second.data.orders.length, 3); assert(!second.data.orders.some(o => first.data.orders.some(row => row.orderId === o.orderId)));
  assert.equal((await call(`/admin/delivery-performance/${String(p._id).toUpperCase()}/orders`, admin())).data.total, 28);
  assert.equal((await call(base + "?page=999", admin())).data.page, 2);
  const named = await call(base + "?q=%5Bone%5D", admin()); assert.equal(named.data.total, 1); assert.equal(named.data.orders[0].deliveredBy.name, "Recorded handover name"); assert.equal(named.data.orders[0].deliveredBy.source, "DELIVERY_TRAIL");
  const employee = await Employee.create({ employeeId: "DP-E", name: "Delivery reports", email: "delivery-reports@test.invalid", password: "hash", status: "ACTIVE", permissions: { canGetAllDeliveryPartners: true } });
  const auth = jwt.sign({ role: "EMPLOYEE", id: String(employee._id), employeeId: employee.employeeId }, process.env.JWT_SECRET);
  assert.equal((await call(base, auth)).status, 200); assert.equal((await call("/admin/delivery-performance", auth)).status, 200);
  assert.equal((await call("/admin/delivery/orders/ITEM-000/trail", auth)).status, 403);
  await Employee.updateOne({ _id: employee._id }, { "permissions.canGetAllOrders": true }); assert.equal((await call("/admin/delivery/orders/ITEM-000/trail", auth)).status, 200);
  await Employee.updateOne({ _id: employee._id }, { "permissions.canGetAllDeliveryPartners": false }); assert.equal((await call(base, auth)).status, 403);
  assert.equal((await call(base, token(a))).status, 403); assert.equal((await call(base, partnerToken(p))).status, 403);
  for (const suffix of ["?page=0", "?page=1.5", "?scope=unknown", "?q[]=bad", "?dateBasis[]=PLACED", "?from=2026-11-01&to=2026-10-01"]) assert.equal((await call(base + suffix, admin())).status, 400, suffix);
  assert.equal((await call("/admin/delivery-performance/not-an-id/orders", admin())).status, 400);
  assert.equal((await call(`/admin/delivery-performance/${new mongoose.Types.ObjectId()}/orders`, admin())).status, 404);
});

test("category minimums inherit the current floor and prevent undersized orders before stock or payments", async () => {
  assert.equal(effectiveMinimum({ minOrderQty: 10 }, "WHOLESALER"), 10);
  assert.equal(effectiveMinimum({ minOrderQty: 10, wholesalerMinOrderQty: 20 }, "WHOLESALER"), 20);
  assert.equal(effectiveMinimum({ minOrderQty: 30, wholesalerMinOrderQty: 20 }, "WHOLESALER"), 30);
  assert.throws(() => parseCategoryMinimums({ wholesalerMinOrderQty: 5 }, { minOrderQty: 10 }));
  assert.throws(() => parseCategoryMinimums({ wholesalerMinOrderQty: [] }, { minOrderQty: 10 }));
  const a = await person("A"), s = await shop("S", a, { storeType: "WHOLESALER" });
  const p = await Product.create({ name: "Spice", title: "Spice", category: "Spice", sku: "MIN", uom: "packet", price: 10, stock: 100, minOrderQty: 10, wholesalerMinOrderQty: 20, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const body = { consumerId: s.consumerId, products: [{ productId: String(p._id), name: "Spice", uom: "packet", quantity: 19, unitPrice: 10 }], paymentMode: "CASH", paidAmount: 1 };
  const small = await call("/agent/orders", token(a), "POST", body);
  assert.equal(small.status, 400); assert.match(small.data.message, /minimum order is 20/);
  assert.equal((await Product.findById(p._id)).stock, 100); assert.equal(await Payment.countDocuments(), 0);
  const catalog = await call("/agent/store/S/products", token(a)); assert.equal(catalog.data.products[0].minOrderQty, 20);
  assert.deepEqual(catalog.data.products[0].minimumOrderQuantities, { RETAILER: 10, WHOLESALER: 20, DISTRIBUTOR: 10, HORECA: 10 });
  const otherAgent = await person("OTHER");
  assert.equal((await call("/agent/store/S/products", token(otherAgent))).status, 404);
});

test("new mobile checkout and QR validate cart minimums/prices before gateway creation and retain amount-only clients", async () => {
  const a = await person("A"); await shop("S", a, { storeType: "WHOLESALER" });
  const product = await Product.create({ name: "Spice", title: "Spice", category: "Spice", sku: "PREFLIGHT", uom: "packet", price: 10, stock: 100, minOrderQty: 10, wholesalerMinOrderQty: 20, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const orderPayload = { consumerId: "S", products: [{ productId: String(product._id), name: product.name, quantity: 19, unitPrice: 10, uom: "packet" }] };
  process.env.RAZORPAY_KEY_ID ||= "rzp_test_synthetic"; process.env.RAZORPAY_KEY_SECRET ||= "synthetic";
  const createOrder = razorpayInstance.orders.create, createQr = razorpayInstance.qrCode.create;
  let calls = 0;
  try {
    razorpayInstance.orders.create = async body => { calls++; return { id: "order_synthetic", amount: body.amount }; };
    razorpayInstance.qrCode.create = async body => { calls++; return { id: "qr_synthetic", image_url: "https://example.invalid/qr", payment_amount: body.payment_amount }; };
    for (const endpoint of ["create-initial-payment", "create-initial-qr"]) {
      const path = `/agent/orders/razorpay/${endpoint}`;
      assert.equal((await call(path, token(a), "POST", { amount: 1, orderPayload })).status, 400); assert.equal(calls, 0);
    }
    orderPayload.products[0].quantity = 20; orderPayload.products[0].unitPrice = 1;
    assert.equal((await call("/agent/orders/razorpay/create-initial-payment", token(a), "POST", { amount: 1, orderPayload })).status, 409); assert.equal(calls, 0);
    orderPayload.products[0].unitPrice = 10;
    assert.equal((await call("/agent/orders/razorpay/create-initial-payment", token(a), "POST", { amount: 1, orderPayload })).status, 200);
    assert.equal((await call("/agent/orders/razorpay/create-initial-qr", token(a), "POST", { amount: 1, orderPayload })).status, 200);
    assert.equal((await call("/agent/orders/razorpay/create-initial-payment", token(a), "POST", { amount: 1 })).status, 200);
    assert.equal(calls, 3); assert.equal((await Product.findById(product._id)).stock, 100); assert.equal(await Payment.countDocuments(), 0);
  } finally { razorpayInstance.orders.create = createOrder; razorpayInstance.qrCode.create = createQr; }
});

test("GST and store phone are snapshotted into newly issued invoices and survive later store changes", async () => {
  const a = await person("A"), s = await shop("S", a, { gstNumber: "19ABCDE1234F1Z5", phone: "9123456789" });
  const product = await Product.create({ name: "Spice", title: "Spice", category: "Spice", sku: "GST", uom: "packet", price: 10, stock: 100, minOrderQty: 10, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const upload = cloudinary.uploader.upload_stream;
  try {
    cloudinary.uploader.upload_stream = (options, callback) => new Writable({ write(chunk, encoding, done) { done(); }, final(done) { callback(null, { secure_url: "https://example.invalid/synthetic-invoice.pdf" }); done(); } });
    const result = await call("/agent/orders", token(a), "POST", { consumerId: s.consumerId, products: [{ productId: String(product._id), name: product.name, quantity: 10, unitPrice: 10, uom: "packet" }], paidAmount: 1, paymentMode: "CASH", requestId: id() });
    assert.equal(result.status, 201);
    assert.equal(await Invoice.countDocuments({ orderId: result.data.orderId }), 0);
    await waitForStoreRelease(s.consumerId);
    assert.equal((await call(`/agent/orders/${result.data.orderId}/confirm`, admin(), "PUT", { expectedRevision: 0 })).status, 200);
    const order = await Order.findOne({ orderId: result.data.orderId }).lean(), invoice = await Invoice.findOne({ orderId: result.data.orderId }).lean();
    assert.equal(order.deliveryAddress.gstNumber, "19ABCDE1234F1Z5"); assert.equal(invoice.buyer.gstin, "19ABCDE1234F1Z5"); assert.equal(invoice.payments.length, 1);
    assert.equal(order.deliveryAddress.phone, "9123456789"); assert.equal(invoice.buyer.phone, order.deliveryAddress.phone); assert.equal(invoice.showStorePhone, true);
    await Store.updateOne({ _id: s._id }, { gstNumber: "19ABCDE1234F1Z6", phone: "9333333333" });
    await waitForStoreRelease(s.consumerId);
    const response = await fetch(`${origin}/api/invoice/download/${order.orderId}`, { headers: { Authorization: `Bearer ${admin()}` } });
    assert.equal(response.status, 200);
    const text = await readInvoiceText(await response.arrayBuffer());
    assert.match(text, /Store Phone\s*:\s*9123456789/); assert.doesNotMatch(text, /9333333333/);
    assert.deepEqual(await Order.findOne({ orderId: order.orderId }).lean(), order); assert.deepEqual(await Invoice.findOne({ orderId: order.orderId }).lean(), invoice);
  } finally { cloudinary.uploader.upload_stream = upload; }
});

test("new credit policy snapshots differ by category, leave legacy dates alone and initialise once on delivery", async () => {
  const now = new Date("2026-10-31T08:00:00Z");
  for (const type of ["RETAILER", "WHOLESALER", "HORECA"]) {
    const policy = newOrderCredit(type, now); assert.equal(policy.dueDate, null);
    assert.equal(policy.creditPolicy.days, type === "WHOLESALER" ? 10 : 7);
    assert.equal(deliveredCredit(policy, now).dueDate.getTime(), now.getTime() + policy.creditPolicy.days * 86400000);
    assert.deepEqual(deliveredCredit({ creditPolicy: { ...policy.creditPolicy, startedAt: now } }, now), {});
  }
  assert.equal(newOrderCredit("DISTRIBUTOR", now).dueDate.getTime(), now.getTime() + 7 * 86400000);
  assert.deepEqual(deliveredCredit({ dueDate: now }, now), {});
  const a = await person("A"), s = await shop("S", a), p = await partner("DP");
  const original = new Date("2026-10-20T00:00:00Z");
  for (const [code, credit] of [["NEW", newOrderCredit("WHOLESALER", now)], ["OLD", { dueDate: original }]]) {
    await rawOrder(code, s, a, { status: "OUT_FOR_DELIVERY", paidAmount: 1, dueAmount: 99, delivery: { partnerId: p._id }, ...credit });
    await Invoice.create({ orderId: code, invoiceNumber: code, dueDate: credit.dueDate });
    const result = await call(`/agent/orders/${code}/delivery-status`, partnerToken(p), "PUT", { status: "DELIVERED", deliveryCode: s.deliveryCode });
    assert.equal(result.status, 200);
    const order = await Order.findOne({ orderId: code });
    if (code === "OLD") assert.equal(order.dueDate.getTime(), original.getTime());
    else { assert.equal(order.dueDate.getTime() - order.delivery.deliveredAt.getTime(), 10 * 86400000); assert.equal((await Invoice.findOne({ orderId: code })).dueDate.getTime(), order.dueDate.getTime()); }
  }
  const employee = await Employee.create({ employeeId: "DUE-E", name: "Staff", email: "due@test.invalid", password: "hash" });
  const staff = jwt.sign({ id: String(employee._id), role: "EMPLOYEE", employeeId: employee.employeeId }, process.env.JWT_SECRET);
  const body = { dueDate: "2026-12-01", previousDueDate: original.toISOString(), reason: "Approved extension" };
  assert.equal((await call("/agent/orders/OLD/due-date", staff, "PUT", body)).status, 403);
  await Employee.updateOne({ _id: employee._id }, { "permissions.canExtendDueDates": true });
  assert.equal((await call("/agent/orders/OLD/due-date", staff, "PUT", body)).status, 200);
  assert.equal((await call("/agent/orders/OLD/due-date", staff, "PUT", body)).status, 409);
  const updated = await Order.findOne({ orderId: "OLD" }); assert.equal(updated.dueDateExtensions.length, 1);
  assert.equal((await Invoice.findOne({ orderId: "OLD" })).dueDate.getTime(), updated.dueDate.getTime());
});

test("delivery collections are scoped, idempotent, atomic and credit the original sales agent only after verification", async () => {
  const a = await person("A"), s = await shop("S", a), p = await partner("DP"), other = await partner("OTHER-DP");
  await rawOrder("O", s, a, { totalAmount: 100, paidAmount: 1, dueAmount: 99, paymentStatus: "PENDING", delivery: { partnerId: p._id } });
  await Payment.create({ orderId: "O", consumerId: "S", agentId: "A", amount: 1, method: "CASH", verification: { status: "PENDING" } });
  const auth = partnerToken(p), body = { amount: 20, method: "UPI", clientRequestId: id(), note: "Reference synthetic" };
  assert.equal((await call("/delivery-partner/orders/O/payments", partnerToken(other))).status, 404);
  assert.equal((await call("/delivery-partner/orders/O/payments", auth, "POST", { ...body, method: "CARD" })).status, 400);
  const locks = mongoose.model("OperationLock");
  const deleteLock = locks.deleteOne;
  try {
    locks.deleteOne = async function (filter, ...args) {
      if (filter.key === "store-management:S") await new Promise(resolve => setTimeout(resolve, 100));
      return deleteLock.call(this, filter, ...args);
    };
    const first = await call("/delivery-partner/orders/O/payments", auth, "POST", body);
    assert.equal(first.status, 200); assert.equal(first.data.dueAmount, 79);
    assert.equal(await locks.exists({ key: "store-management:S" }), null);
  } finally { locks.deleteOne = deleteLock; }
  const replay = await call("/delivery-partner/orders/O/payments", auth, "POST", body); assert.equal(replay.data.replayed, true); assert.equal(replay.data.dueAmount, 79);
  assert.equal((await call("/delivery-partner/orders/O/payments", auth, "POST", { ...body, amount: 21 })).status, 409);
  const payment = await Payment.findOne({ clientRequestId: body.clientRequestId }); assert.equal(payment.agentId, "A"); assert.equal(payment.collectedBy.role, "DELIVERY_PARTNER"); assert.equal(payment.verification.status, "PENDING");
  const history = await call("/delivery-partner/orders/O/payments", auth); assert.equal(history.data.recordedAmount, 21); assert.equal(history.data.pendingVerificationAmount, 21); assert.equal(history.data.verifiedAmount, 0); assert(!JSON.stringify(history.data).includes("deliveryCode"));
  await approveCashPayment({ paymentId: String(payment._id), actor: { id: "admin", role: "ADMIN", name: "Admin" } });
  assert.equal((await call("/delivery-partner/orders/O/payments", auth)).data.verifiedAmount, 20);
  const performance = await call("/agent/orders/agent-collection-performance", admin());
  assert.equal(performance.data.data.find(row => row._id === "A").totalCollected, 20);
  assert.equal(performance.data.data.find(row => row._id === "A").recordedAmount, 21);
  assert.equal(await Notification.countDocuments({ recipientId: p._id, recipientModel: "DeliveryPartner" }), 1);
  const update = Invoice.updateOne;
  try {
    Invoice.updateOne = async () => { throw new Error("Synthetic invoice ledger failure"); };
    await assert.rejects(applyDuePayment({ orderId: "O", agentId: "A", amount: 10, method: "CASH", clientRequestId: id() }));
  } finally { Invoice.updateOne = update; }
  assert.equal((await Order.findOne({ orderId: "O" })).dueAmount, 79); assert.equal(await Payment.countDocuments(), 2);
  for (const amount of [10, 10, 10, 10, 10, 10, 10, 9]) assert.equal((await call("/delivery-partner/orders/O/payments", auth, "POST", { amount, method: "CASH", clientRequestId: id() })).status, 200);
  assert.equal((await call("/delivery-partner/orders/O/payments", auth, "POST", { amount: 1, method: "CASH", clientRequestId: id() })).status, 400);
  assert.equal((await Order.findOne({ orderId: "O" })).dueAmount, 0);
  await Order.updateOne({ orderId: "O" }, { "delivery.partnerId": other._id });
  assert.equal((await call("/delivery-partner/orders/O/payments", auth)).status, 404);
});

test("confirmation auto-assigns only active mappings, preserves valid manual assignments and supports authorised employees", async () => {
  const a = await person("A"), s = await shop("S", a), p = await partner("DP"), manual = await partner("MANUAL");
  const result = await call("/admin/dispatch-mappings", admin(), "PUT", { agentId: "A", partnerId: String(p._id), enabled: true }); assert.equal(result.status, 200);
  const employee = await Employee.create({ employeeId: "CONF-E", name: "Staff", email: "conf@test.invalid", password: "hash", permissions: { canConfirmOrders: true } });
  const staff = jwt.sign({ id: String(employee._id), role: "EMPLOYEE", employeeId: employee.employeeId }, process.env.JWT_SECRET);
  assert.equal((await call("/admin/dispatch-mappings", staff)).status, 403);
  await rawOrder("AUTO", s, a, { status: "PLACED" });
  const confirmed = await call("/agent/orders/AUTO/confirm", staff, "PUT", {}); assert.equal(confirmed.status, 200); assert.equal(confirmed.data.assignment.assigned, true);
  const auto = await Order.findOne({ orderId: "AUTO" }); assert.equal(String(auto.delivery.partnerId), String(p._id)); assert.equal(auto.status, "ASSIGNED"); assert.equal(auto.assignmentHistory[0].by.role, "EMPLOYEE");
  assert.equal((await call("/agent/orders/AUTO/confirm", staff, "PUT", {})).status, 400);
  await rawOrder("MANUAL", s, a, { status: "PLACED", delivery: { partnerId: manual._id } });
  assert.equal((await call("/agent/orders/MANUAL/confirm", admin(), "PUT", {})).status, 200); assert.equal(String((await Order.findOne({ orderId: "MANUAL" })).delivery.partnerId), String(manual._id));
  const originalAt = new Date("2026-10-20T00:00:00Z");
  await rawOrder("KEPT", s, a, { status: "PLACED", delivery: { partnerId: manual._id, assignedAt: originalAt, assignedBy: "original-assigner" } });
  assert.equal((await call("/agent/orders/KEPT/confirm", admin(), "PUT", {})).status, 200);
  const kept = await Order.findOne({ orderId: "KEPT" }); assert.equal(kept.delivery.assignedAt.getTime(), originalAt.getTime()); assert.equal(kept.delivery.assignedBy, "original-assigner");
  await DeliveryPartner.updateOne({ _id: p._id }, { status: "REJECTED" });
  await rawOrder("NO-PARTNER", s, a, { status: "PLACED" });
  const missing = await call("/agent/orders/NO-PARTNER/confirm", admin(), "PUT", {}); assert.equal(missing.status, 200); assert(missing.data.assignment.warning); assert.equal((await Order.findOne({ orderId: "NO-PARTNER" })).status, "CONFIRMED");
  assert.equal(await DispatchMapping.countDocuments(), 1);
});

test("store creation accepts assigned pins with West Bangal/spacing variants and saves canonical state for every agent", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"), b = await person("B");
    for (const agent of [a, b]) {
      const assigned = await call("/agent/store/assign-location", admin(), "POST", {
        agentId: ` ${agent.agentId} `, state: " west   bangal ", pincodes: [" 743503 ", "743503", "743377"], city: "KOLKATA",
      });
      assert.equal(assigned.status, 200);
      assert.equal(assigned.data.data.state, "WEST BENGAL");
      assert.deepEqual(assigned.data.data.pincodes, ["743503", "743377"]);
    }
    let index = 0;
    for (const agent of [a, b]) for (const state of ["WEST BANGAL", "west   bengal", "W.B.", "WESTBENGAL"]) {
      index++;
      const c = capture();
      await createStore({ user: { agentId: agent.agentId }, body: {
        storeName: `Store ${index}`, ownerName: "Owner", phone: String(9000000000 + index),
        state, city: "Kolkata", street: "Test", pincode: " 743503 ",
        latitude: 22.5 + index / 10000, longitude: 88.3, storeType: "RETAILER",
      }, file: { path: "https://example.invalid/synthetic.png", filename: `synthetic-${index}` } }, c.res);
      assert.equal(c.result.code, 201, c.result.data.message);
      const store = await Store.findOne({ consumerId: c.result.data.consumerId }).lean();
      assert.equal(store.address.state, "WEST BENGAL");
      assert.equal(store.address.pincode, "743503");
      assert.equal(store.registeredBy, agent.agentId);
    }
    assert.equal(await Store.countDocuments(), 8);
    assert.equal(storage.calls.length, 0);
  } finally { storage.restore(); }
});

test("distinct stores can share captured GPS with active or archived stores belonging to another agent", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"), b = await person("B");
    await AgentSalesLocation.create({ agentId: "B", state: "WEST BENGAL", pincodes: ["743503"], assignedByModel: "Admin" });
    let index = 0;
    for (const status of ["ACTIVE", "INACTIVE"]) {
      const location = { latitude: 22.5 + index / 100, longitude: 88.3 };
      await shop(`EXISTING-${status}`, a, { status, location });
      const c = capture();
      await createStore({ user: { agentId: b.agentId }, body: {
        storeName: `Separate shop ${status}`, ownerName: "Different owner", phone: String(9000000000 + index),
        state: "WEST BENGAL", city: "Kolkata", street: "Different shop in the same market", pincode: "743503",
        ...location, storeType: "RETAILER",
      }, file: { path: "https://example.invalid/shared-gps.png", filename: `synthetic-shared-${index}` } }, c.res);
      assert.equal(c.result.code, 201, c.result.data.message);
      const saved = await Store.findOne({ consumerId: c.result.data.consumerId }).lean();
      assert.deepEqual(saved.location, location);
      assert.equal(saved.registeredBy, "B");
      assert.equal(saved.currentAgentId, "B");
      index++;
    }
    assert.equal(await Store.countDocuments(), 4);
    assert.equal(storage.calls.length, 0);
  } finally { storage.restore(); }
});

test("shared GPS still enforces duplicate phones, valid coordinates and assigned pincodes without consuming IDs", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"), b = await person("B");
    await shop("EXISTING", a, { phone: "9000000000" });
    await AgentSalesLocation.create({ agentId: "B", state: "WEST BENGAL", pincodes: ["743503"], assignedByModel: "Admin" });
    const cases = [
      [{ phone: " 9000000000 " }, /already registered with this phone/],
      [{ latitude: 0, longitude: 0 }, /valid store location/],
      [{ latitude: "not-a-coordinate" }, /valid store location/],
      [{ latitude: 53 }, /outside India/],
      [{ pincode: "743377" }, /Pincode 743377 is not assigned/],
    ];
    for (const [overrides, message] of cases) {
      const c = capture();
      await createStore({ user: { agentId: b.agentId }, body: {
        storeName: "New shop", ownerName: "Owner", phone: "9000000001", state: "WEST BENGAL", city: "Kolkata",
        street: "Test", pincode: "743503", latitude: 22.5, longitude: 88.3, storeType: "RETAILER", ...overrides,
      }, file: { path: "https://example.invalid/refused.png", filename: "synthetic-refused" } }, c.res);
      assert.equal(c.result.code, 400);
      assert.match(c.result.data.message, message);
    }
    assert.equal(await Store.countDocuments(), 1);
    assert.equal(await Counter.countDocuments(), 0);
    assert.equal(storage.calls.length, cases.length);
  } finally { storage.restore(); }
});

test("store coverage still rejects unassigned pins, different states and other agents; no IDs or stores consumed", async () => {
  const storage = storageFixture();
  try {
    await person("A"); await person("B");
    await AgentSalesLocation.create({ agentId: "A", state: "WEST BENGAL", pincodes: ["743503"], assignedByModel: "Admin" });
    await AgentSalesLocation.create({ agentId: "B", state: "WEST BENGAL", pincodes: ["700082"], assignedByModel: "Admin" });
    const cases = [
      ["A", "WEST BANGAL", "700082", /Pincode 700082 is not assigned/],
      ["A", "BIHAR", "743503", /State does not match/],
      ["B", "WEST BENGAL", "743503", /Pincode 743503 is not assigned/],
      ["NONE", "WEST BENGAL", "743503", /No sales coverage/],
      ["A", "WEST BENGAL", "74350", /exactly 6 digits/],
      ["A", "WEST BENGL", "743503", /State does not match/],
    ];
    for (const [agentId, state, pincode, message] of cases) {
      const c = capture();
      await createStore({ user: { agentId }, body: {
        storeName: "Refused", ownerName: "Owner", phone: "9000000000", state, pincode,
        city: "Kolkata", street: "Test", latitude: 22.5, longitude: 88.3, storeType: "RETAILER",
      }, file: { path: "https://example.invalid/refused.png", filename: "synthetic-refused" } }, c.res);
      assert.equal(c.result.code, 400);
      assert.match(c.result.data.message, message);
    }
    assert.equal(await Store.countDocuments(), 0);
    assert.equal(await Counter.countDocuments(), 0);
    assert.equal(storage.calls.length, cases.length);
  } finally { storage.restore(); }
});

test("normalized legacy coverage preserves location prices and assignment saves retain omitted overrides", async () => {
  await person("A");
  const productId = new mongoose.Types.ObjectId();
  await AgentSalesLocation.collection.insertOne({ agentId: "A", state: "west   bangal", pincodes: ["743503"], priceOverrides: [{ productId, retailerPrice: 75 }] });
  assert.equal((await getLocationOverrides("A", "WEST BENGAL")).get(String(productId)).retailerPrice, 75);
  const storage = storageFixture();
  try {
    const c = capture();
    await createStore({ user: { agentId: "A" }, body: {
      storeName: "Legacy coverage", ownerName: "Owner", phone: "9000000000", state: "WEST BENGAL", pincode: "743503",
      city: "Kolkata", street: "Test", latitude: 22.5, longitude: 88.3, storeType: "RETAILER",
    }, file: { path: "https://example.invalid/legacy.png", filename: "synthetic-legacy" } }, c.res);
    assert.equal(c.result.code, 201, c.result.data.message);
  } finally { storage.restore(); }
  // Existing canonical territory is edited in place and keeps its prices.
  await AgentSalesLocation.create({ agentId: "A", state: "WEST BENGAL", pincodes: ["743503"], assignedByModel: "Admin", priceOverrides: [{ productId, retailerPrice: 65 }] });
  const saved = await call("/agent/store/assign-location", admin(), "POST", { agentId: "A", state: "WEST BANGAL", pincodes: ["743377"] });
  assert.equal(saved.status, 200);
  assert.equal(await AgentSalesLocation.countDocuments({ agentId: "A", state: "WEST BENGAL" }), 1);
  assert.equal((await getLocationOverrides("A", "W.B.")).get(String(productId)).retailerPrice, 65);
  assert.deepEqual(saved.data.data.pincodes, ["743377"]);
});

test("legacy accounts retain login; blocking denies login; employees cannot use the admin management APIs", async () => {
  const a = await person("A", { password: await bcrypt.hash("Secret123", 4) });
  await Agent.collection.updateOne({ _id: a._id }, { $unset: { accessStatus: "", sessionVersion: "" } });
  const legacy = jwt.sign({ id: String(a._id), agentId: "A", role: "AGENT" }, process.env.JWT_SECRET);
  assert.equal((await call("/agent/profile", legacy)).status, 200);
  const login = capture(); await agentLogin({ body: { agentId: "a", password: "Secret123" } }, login.res); assert.equal(login.result.code, 200);
  await call("/admin/agents/A/access", admin(), "POST", { action: "BLOCK", reason: "Disabled", requestId: id() });
  const disabled = capture(); await agentLogin({ body: { agentId: "A", password: "Secret123" } }, disabled.res); assert.equal(disabled.result.code, 403);
  const employee = await Employee.create({ employeeId: "E", name: "Employee", email: "employee@test.invalid", password: "synthetic", permissions: { canManageAgents: true } });
  const staff = jwt.sign({ id: String(employee._id), employeeId: "E", role: "EMPLOYEE" }, process.env.JWT_SECRET);
  assert.equal((await call("/admin/agents", staff)).status, 200);
  assert.equal((await call("/admin/store-management", staff)).status, 200);
  assert.equal((await call("/admin/agents/A/access", staff, "POST", { action: "REACTIVATE", reason: "Owner delegated agent management", requestId: id() })).status, 200);
});

test("reject, reapply and approve keep application history and the existing password setup process", async () => {
  const a = await person("A", { status: "PENDING", phone: "9876543210", email: "applicant@test.invalid" });
  assert.equal((await call("/admin/agents/A/reject", admin(), "POST", { reason: "Please provide clear documents" })).status, 200);
  const c = capture();
  await applyAgent({ body: { name: "Applicant", email: a.email, phone: a.phone, address: "Test", state: "WEST BENGAL", city: "Kolkata", street: "Test", pincode: "700001" }, files: { aadhaar: [{ path: "new-a" }], pan: [{ path: "new-p" }], photo: [{ path: "new-photo" }] } }, c.res);
  assert.equal(c.result.code, 201);
  assert.equal((await call("/admin/agents/A/approve", admin(), "POST", {})).status, 200);
  const latest = await Agent.findById(a._id);
  assert.equal(latest.status, "APPROVED"); assert.equal(latest.applicationVersion, 2);
  assert.equal(latest.applicationHistory[0].reason, "Please provide clear documents");
  assert.equal(latest.applicationHistory[0].decidedBy.role, "ADMIN");
  assert.equal(latest.password, undefined); assert(latest.passwordResetToken); assert(latest.passwordResetExpires > new Date());
  assert.equal((await call("/admin/agents/A/approve", admin(), "POST", {})).status, 200);
  assert.equal((await call("/admin/agents/A/reject", admin(), "POST", { reason: "Cannot reject an approved account" })).status, 400);
});
test("concurrent rejected reapplications reuse identity, preserve rejection and never restore access", async () => {
  const a = await person("A", { status: "REJECTED", phone: "9876543210", email: "Reapply@Test.invalid", rejectionReason: "Document unclear", password: "old hash", applicationDecidedAt: new Date() });
  const req = () => ({ body: { name: "Applicant", email: "reapply@test.invalid", phone: "9876543210", address: "Test", state: "WEST BENGAL", city: "Kolkata", street: "Test", pincode: "700001" }, files: { aadhaar: [{ path: "new-a" }], pan: [{ path: "new-p" }], photo: [{ path: "new-photo" }] } });
  const responses = await Promise.all([0,1].map(async () => { const c = capture(); await applyAgent(req(), c.res); return c.result; }));
  assert.equal(responses.filter((r) => r.code === 201).length, 1); assert.equal(responses.filter((r) => r.code === 409).length, 1);
  const latest = await Agent.findById(a._id); assert.equal(latest.status, "PENDING"); assert.equal(latest.password, undefined); assert.equal(latest.agentId, "A");
  assert.equal(latest.applicationVersion, 2); assert.equal(latest.applicationHistory.length, 1); assert.equal(latest.applicationHistory[0].reason, "Document unclear");
  assert.equal((await call("/agent/profile", token(a))).status, 401);
  const duplicate = capture(); await applyAgent(req(), duplicate.res); assert.equal(duplicate.result.code, 409);
  // An older request must not overwrite a later application that was also rejected.
  await Agent.updateOne({ _id: a._id }, { status: "REJECTED" });
  assert.equal(await reapplyRejectedAgent(a, { name: "Stale request", status: "PENDING" }), null);
  assert.equal((await Agent.findById(a._id)).applicationHistory.length, 1);
  await Agent.updateOne({ _id: a._id }, { status: "APPROVED" });
  const approved = capture(); await applyAgent(req(), approved.res); assert.equal(approved.result.code, 409);
  assert.equal(await Agent.countDocuments(), 1);
});

test("sales quantities follow placement dates, keep gross delivery and separate completed post-delivery returns", async () => {
  const a = await person("SALE-Q-A"), s = await shop("SALE-Q-S", a);
  const product = await Product.create({ name: "Mixed pack spice", title: "Mixed pack spice", category: "SPICES", sku: "SALE-Q",
    uom: "chain", packetsPerChain: 50, price: 100, stock: 50,
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const oldest = new Date("2026-11-10T14:00:00Z"), completed = new Date("2026-11-12T08:00:00Z");
  const history = [{ status: "ASSIGNED", changedAt: oldest }, { status: "OUT_FOR_DELIVERY", changedAt: oldest },
    { status: "DELIVERED", changedAt: completed }, { status: "DELIVERED", changedAt: new Date("2026-11-20") }];
  const physicalLine = (quantity, uom, packetsPerChain) => ({
    _id: new mongoose.Types.ObjectId(), productId: product._id, name: product.name, quantity, uom, packetsPerChain,
    totalPrice: quantity * 10, unitPrice: 10,
  });
  const packet = physicalLine(100, "packet"), shortChain = physicalLine(2, "chain", 10), longChain = physicalLine(3, "chain", 12);
  const unknownChain = physicalLine(1, "chain");
  const delivered = { createdAt: oldest, status: "DELIVERED", statusHistory: history, delivery: { deliveredAt: completed } };
  await rawOrder("SALE-Q-DELIVERED", s, a, { ...delivered, products: [packet], paidAmount: 0, dueAmount: 1000 });
  await rawOrder("SALE-Q-SHORT", s, a, { ...delivered, products: [shortChain] });
  await rawOrder("SALE-Q-LONG", s, a, { ...delivered, products: [longChain] });
  await rawOrder("SALE-Q-UNKNOWN", s, a, { ...delivered, products: [unknownChain] });
  await rawOrder("SALE-Q-FAILED", s, a, { createdAt: oldest, status: "OUT_FOR_DELIVERY", statusHistory: history.slice(0, 2),
    delivery: { couldNotDeliver: { at: oldest } }, products: [physicalLine(8, "packet")] });
  await rawOrder("SALE-Q-CANCELLED", s, a, { ...delivered, status: "CANCELLED", products: [physicalLine(999, "packet")] });
  await rawOrder("SALE-Q-OTHER-DATE", s, a, { ...delivered, createdAt: new Date("2026-11-09"), products: [physicalLine(777, "packet")] });
  await rawOrder("SALE-Q-LEGACY", s, a, { ...delivered, products: [{ name: "Legacy flour", quantity: 4, uom: "kg", totalPrice: 90 }] });
  const recordReturn = (suffix, orderId, values) => Return.create({ returnId: `SALE-RET-${suffix}`, orderId, consumerId: s.consumerId, agentId: a.agentId,
    reason: "Fixture", ...values });
  const selected = (line, quantity) => [{ lineIndex: 0, orderLineId: String(line._id), productId: line.productId, name: line.name, quantity, uom: line.uom }];
  await recordReturn("HANDOVER", "SALE-Q-DELIVERED", { source: "AT_DELIVERY", status: "COMPLETED", accountingPolicy: "OFFICE_REVIEW", items: selected(packet, 20) });
  await recordReturn("POST", "SALE-Q-DELIVERED", { source: "AGENT", status: "COMPLETED", accountingPolicy: "OFFICE_REVIEW", items: selected(packet, 5),
    pickup: { pickedUpAt: new Date("2026-11-13") } });
  await recordReturn("PENDING", "SALE-Q-DELIVERED", { source: "AGENT", status: "PICKED_UP", accountingPolicy: "OFFICE_REVIEW", items: selected(packet, 7),
    pickup: { pickedUpAt: new Date("2026-11-14") } });
  await recordReturn("CANCELLED", "SALE-Q-DELIVERED", { source: "AT_DELIVERY", status: "CANCELLED", accountingPolicy: "OFFICE_REVIEW", items: selected(packet, 19) });
  await recordReturn("CHAIN", "SALE-Q-SHORT", { source: "AGENT", status: "REFUND_PROCESSED", accountingPolicy: "OFFICE_REVIEW", items: selected(shortChain, 1) });
  await recordReturn("UNKNOWN-PRE", "SALE-Q-UNKNOWN", { source: "AT_DELIVERY", status: "PICKED_UP", accountingPolicy: "OFFICE_REVIEW", items: selected(unknownChain, 1) });
  await recordReturn("LEGACY", "SALE-Q-LEGACY", { status: "COMPLETED" });

  const query = "from=2026-11-10&to=2026-11-10";
  const result = await call(`/admin/analytics/product-sales?${query}&productId=${product._id}`, admin());
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const report = result.data.data;
  const expected = [
    { uom: "chain", packetsPerChain: null, soldQuantity: 1, deliveredQuantity: 0, returnedQuantity: 0, netDeliveredQuantity: 0 },
    { uom: "chain", packetsPerChain: 10, soldQuantity: 2, deliveredQuantity: 2, returnedQuantity: 1, netDeliveredQuantity: 1 },
    { uom: "chain", packetsPerChain: 12, soldQuantity: 3, deliveredQuantity: 3, returnedQuantity: 0, netDeliveredQuantity: 3 },
    { uom: "packet", packetsPerChain: null, soldQuantity: 108, deliveredQuantity: 80, returnedQuantity: 5, netDeliveredQuantity: 75 },
  ];
  assert.deepEqual(report.totals.quantitiesByUnit, expected);
  assert.deepEqual(report.products.find(row => row.productId === String(product._id)).quantitiesByUnit, expected);
  assert.deepEqual(report.agents[0].quantitiesByUnit, expected);
  assert.equal(report.trend[0].period, "2026-11-10");
  assert.deepEqual(report.trend[0].quantitiesByUnit, expected);
  assert.equal(report.totals.quantity, 114);
  assert.equal(report.totals.orderValue, 1140);
  assert.equal(report.totals.collected, 0);
  assert.deepEqual(report.products.find(row => row.name === "Legacy flour").quantitiesByUnit, [
    { uom: "kg", packetsPerChain: null, soldQuantity: 0, deliveredQuantity: 4, returnedQuantity: 4, netDeliveredQuantity: 0 },
  ]);
  const agent = await call(`/agent/sales/products?${query}&agentId=OTHER-AGENT`, token(a));
  assert.deepEqual(agent.data.data.products.find(row => row.productId === String(product._id)).quantitiesByUnit, expected);
});

test("warehouse product sales restrict quantities and financial rows to authorized order scope", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const north = "WH-0000000000000001", south = "WH-0000000000000002";
  await Warehouse.create([{ warehouseId: north, name: "North" }, { warehouseId: south, name: "South" }]);
  const a = await person("SALE-WH-A", { warehouseId: north }), s = await shop("SALE-WH-S", a);
  const createdAt = new Date("2026-11-10T08:00:00Z");
  for (const [label, warehouseId, quantity] of [["NORTH", north, 3], ["SOUTH", south, 9], ["MAIN", null, 5]]) {
    const orderId = `SALE-WH-${label}`;
    await rawOrder(orderId, s, a, { warehouseId, createdAt, products: [{ name: label, uom: "packet", quantity, totalPrice: quantity * 10 }] });
    await Payment.collection.insertOne({ orderId, agentId: a.agentId, amount: quantity * 10, paymentMethod: "CASH", createdAt, verification: { status: "APPROVED", verifiedAt: createdAt } });
  }
  const staff = await Employee.create({ employeeId: "SALE-WH-E", name: "Office", email: "sales-warehouse@test.invalid", password: "hash",
    permissions: { canViewDashboardSummary: true } });
  const auth = jwt.sign({ id: String(staff._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  await WarehouseMembership.create({ warehouseId: north, employee: staff._id, active: true, permissions: { canViewWarehouseReports: true } });
  await WarehouseMembership.create({ warehouseId: south, employee: staff._id, active: true, permissions: { canViewDashboardSummary: true } });
  const query = "from=2026-11-10&to=2026-11-10";
  const reports = await call(`/api/warehouses/${north}/product-sales?${query}&warehouseId=${south}`, auth);
  assert.equal(reports.status, 200, JSON.stringify(reports.data));
  assert.deepEqual(reports.data.data.products.map(product => product.name), ["NORTH"]);
  assert.equal(reports.data.data.totals.quantitiesByUnit[0].deliveredQuantity, 3);
  assert.equal(reports.data.data.totals.collected, 30);
  assert.equal((await call(`/api/warehouses/${south}/product-sales?${query}`, auth)).status, 403);
  const main = await call(`/admin/analytics/product-sales?${query}&warehouseId=${north}`, auth);
  assert.deepEqual(main.data.data.products.map(product => product.name), ["MAIN"]);
  assert.equal(main.data.data.totals.collected, 50);
  const mine = await call(`/agent/sales/products?${query}&warehouseId=${south}`, token(a));
  assert.deepEqual(mine.data.data.products.map(product => product.name), ["NORTH"]);
  assert.equal(mine.data.data.totals.quantity, 3);
});

test("Dashboard stock totals cover all active variants regardless of the preview limit and respect permissions", async () => {
  await Product.collection.insertMany([0, 0, 0, 0, 0, 0, 0, 1, 9, 10, 100, 0].map((stock, index) => ({
    sku: "CHECK-" + index, name: "Test spice", packSize: (index + 1) * 10 + "g",
    status: index === 11 ? "INACTIVE" : "ACTIVE", stock, uom: "packet",
  })));
  const response = await call("/admin/attention", admin());
  assert.equal(response.status, 200);
  const { lowStock } = response.data.data;
  assert.equal(lowStock.count, 9);
  assert.equal(lowStock.outOfStock, 7);
  assert.equal(lowStock.products.length, 5);
  assert.ok(lowStock.products.every(product => product.packSize && product.stock === 0));
  const employee = await Employee.create({ employeeId: "STOCK-CHECK", name: "Stock check", email: "stock-check@test.invalid",
    password: "hash", permissions: { canViewDashboardSummary: true } });
  const staff = jwt.sign({ id: String(employee._id), role: "EMPLOYEE", employeeId: employee.employeeId }, process.env.JWT_SECRET);
  const restricted = await call("/admin/attention", staff);
  assert.equal(restricted.status, 200);
  assert.equal(restricted.data.data.lowStock, undefined);
  await Employee.updateOne({ _id: employee._id }, { $set: { "permissions.canManageProducts": true } });
  assert.equal((await call("/admin/attention", staff)).data.data.lowStock.outOfStock, 7);
});

test("Main dashboard excludes team stores with warehouses disabled and counts returned deliveries once", async t => {
  const previous = process.env.WAREHOUSE_MANAGEMENT_ENABLED;
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "false";
  t.after(() => {
    if (previous === undefined) delete process.env.WAREHOUSE_MANAGEMENT_ENABLED;
    else process.env.WAREHOUSE_MANAGEMENT_ENABLED = previous;
  });
  const team = "TM-0000000000000100";
  const a = await person("BOARD-A"), b = await person("BOARD-B");
  await Agent.updateOne({ agentId: b.agentId }, { warehouseId: team });
  const s = await shop("BOARD-MAIN", b, { currentAgentId: a.agentId });
  await shop("BOARD-MOVED", a, { currentAgentId: b.agentId });
  await shop("BOARD-ARCHIVED", a, { status: "INACTIVE" });
  await rawOrder("BOARD-DONE", s, a, { paymentStatus: "PENDING", dueAmount: 0 });
  await rawOrder("BOARD-DONE2", s, a);
  await rawOrder("BOARD-OPEN", s, a, { status: "ASSIGNED", paidAmount: 80, dueAmount: 20 });
  await rawOrder("BOARD-CANCEL", s, a, { status: "CANCELLED", paidAmount: 0, dueAmount: 100 });
  await rawOrder("BOARD-TEAM", s, b, { warehouseId: team });
  for (const [index, [orderId, status]] of [
    ["BOARD-DONE", "COMPLETED"], ["BOARD-DONE", "RECEIVED_AT_WAREHOUSE"],
    ["BOARD-DONE2", "PICKED_UP"], ["BOARD-DONE2", "CANCELLED"],
    ["BOARD-OPEN", "COMPLETED"], ["BOARD-TEAM", "COMPLETED"],
  ].entries()) await Return.collection.insertOne({ returnId: "BOARD-" + index, orderId, status,
    accountingPolicy: "OFFICE_REVIEW", createdAt: new Date() });
  const response = await call("/admin/dashboard-summary", admin());
  assert.equal(response.status, 200);
  const { counts, orderStats, salesOverview } = response.data.data;
  assert.equal(counts.stores, 2);
  assert.equal(salesOverview.activeStores, 1);
  assert.equal(orderStats.pendingPayments, 1);
  assert.equal(orderStats.totalReturns, 1);
  assert.equal(orderStats.returnRate, 50);
  assert.equal(salesOverview.allTime.ordersPlaced, 4);
  assert.equal(salesOverview.allTime.eligibleOrders, 3);
  assert.equal(salesOverview.allTime.recordedPayments, 280);
  assert.equal(salesOverview.allTime.returnedOrderValue, 0);
  assert.equal(salesOverview.allTime.returnedDues, 0);
  assert.equal(salesOverview.allTime.outstanding, 20);
  assert.equal(salesOverview.allTime.orderValue, 300);
});

test("daily/weekly/monthly/all-time sales reconcile with product report and verification/return rules", async () => {
  const now = new Date("2026-10-25T12:00:00Z"), today = new Date("2026-10-25T06:00:00Z");
  const a = await person("A"), s = await shop("S", a);
  const entries = [
    ["GOOD", 100, "RAZORPAY"], ["PENDING", 70, "CASH", "PENDING"], ["REJECTED", 80, "CASH", "REJECTED"],
    ["APPROVED", 30, "CASH", "APPROVED"], ["CANCELLED", 50, "RAZORPAY"], ["RETURNED", 60, "RAZORPAY"], ["PARTIAL", 40, "RAZORPAY"], ["LEGACY", 5, "CASH"],
  ];
  for (const [code, amount, method, verification] of entries) {
    await rawOrder(code, s, a, { createdAt: today, totalAmount: amount, paidAmount: amount, products: [{ name: "Spice", quantity: 1, unitPrice: amount, totalPrice: amount, uom: "packet" }], status: code === "CANCELLED" ? "CANCELLED" : "DELIVERED" });
    await Payment.collection.insertOne({ orderId: code, consumerId: "S", agentId: "A", amount, method, createdAt: today, ...(verification && { verification: { status: verification, ...(verification === "APPROVED" && { countedAt: today }) } }) });
  }
  await Return.collection.insertMany([{ returnId: "RT1", orderId: "RETURNED", status: "COMPLETED", agentId: "A" }, { returnId: "RT2", orderId: "PARTIAL", status: "REFUND_PROCESSED", agentId: "A", refund: { amount: 10 } }]);
  const overview = await getSalesOverview(now);
  assert.equal(overview.daily.returnedOrderValue, 60);
  assert.equal(overview.daily.returnedDues, 0);
  assert.equal(overview.daily.collected, 165); assert.equal(overview.daily.awaitingVerification, 70); assert.equal(overview.daily.rejected, 80);
  const report = await productSales({ from: salesRanges(now).daily.start, to: now });
  assert.equal(overview.daily.collected, report.totals.collected); assert.equal(overview.daily.orderValue, report.totals.orderValue);
  assert.equal(overview.weekly.collected, 165); assert.equal(overview.monthly.collected, 165); assert.equal(overview.allTime.collected, 165);
  assert.equal(overview.weekly.from.toISOString(), "2026-10-18T18:30:00.000Z");
  assert.equal(overview.activeAgents, 1); assert.equal(overview.activeStores, 1);
});

test("India-time boundaries and verified older collections land in the right periods", async () => {
  const now = new Date("2026-11-02T00:30:00Z");
  const a = await person("A"), s = await shop("S", a);
  for (const [code, date, amount] of [["OLD", "2026-09-01T00:00:00Z", 10], ["OCT", "2026-10-31T12:00:00Z", 20], ["SUN", "2026-11-01T12:00:00Z", 30], ["MON", "2026-11-01T18:30:00Z", 40]]) {
    await rawOrder(code, s, a, { createdAt: new Date(date) });
    await Payment.collection.insertOne({ orderId: code, consumerId: "S", agentId: "A", amount, method: "RAZORPAY", createdAt: new Date(date) });
  }
  const totals = await getSalesOverview(now);
  assert.equal(totals.daily.collected, 40); assert.equal(totals.weekly.collected, 40); assert.equal(totals.monthly.collected, 70); assert.equal(totals.allTime.collected, 100);
  await Payment.collection.insertOne({ orderId: "OLD", agentId: "A", amount: 15, method: "RAZORPAY", createdAt: now });
  const withDues = await getSalesOverview(now);
  assert.equal(withDues.daily.earlierCollections, 15);
  assert.equal(withDues.monthly.earlierCollections, 15);
  assert.equal(withDues.allTime.earlierCollections, 0);
  assert.equal(withDues.daily.collected, 55);
});

test("office dashboard periods preserve scoped recorded balances, true zeros and India-time boundaries", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const north = "WH-0000000000000019", south = "WH-000000000000001A";
  await Warehouse.create([{ warehouseId: north, name: "North" }, { warehouseId: south, name: "South" }]);
  const agent = await person("CHART-A"), store = await shop("CHART-S", agent);
  const staff = await Employee.create({ employeeId: "CHART-E", name: "Staff", email: "chart@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(staff._id), role: "EMPLOYEE", employeeId: staff.employeeId }, process.env.JWT_SECRET);
  await WarehouseMembership.create({ warehouseId: north, employee: staff._id, active: true, permissions: { canViewDashboardSummary: true } });
  const now = new Date("2026-10-07T08:00:00Z");
  const midnight = new Date("2026-09-30T18:30:00.000Z");
  await rawOrder("SEP", store, agent, { createdAt: new Date(+midnight - 1), totalAmount: 100, paidAmount: 3 });
  await rawOrder("OCT", store, agent, { createdAt: midnight, totalAmount: 200.25, paidAmount: 75.50 });
  await rawOrder("CANCEL", store, agent, { createdAt: midnight, status: "CANCELLED", totalAmount: 900, paidAmount: 90 });
  await rawOrder("FUTURE", store, agent, { createdAt: new Date(+now + 1), totalAmount: 900, paidAmount: 90 });
  await rawOrder("NORTH", store, agent, { createdAt: midnight, warehouseId: north, totalAmount: 700, paidAmount: 95 });
  await rawOrder("SOUTH", store, agent, { createdAt: midnight, warehouseId: south, totalAmount: 800, paidAmount: 85 });
  await Payment.collection.insertMany([
    { orderId: "OCT", agentId: agent.agentId, amount: 50, method: "RAZORPAY", createdAt: midnight },
    { orderId: "OCT", agentId: agent.agentId, amount: 25.50, method: "CASH", verification: { status: "PENDING" }, createdAt: midnight },
    { orderId: "NORTH", agentId: agent.agentId, amount: 95, method: "CASH", verification: { status: "PENDING" }, createdAt: midnight },
    { orderId: "UNLINKED", agentId: agent.agentId, amount: 80, method: "CASH", verification: { status: "PENDING" }, createdAt: midnight },
  ]);
  await Return.collection.insertOne({ returnId: "CHART-RETURN", orderId: "NORTH", status: "INITIATED", createdAt: midnight, refund: { amount: 40 } });
  const monthly = await getDashboardActivity({ chartRange: "last-3-months" }, null, now);
  assert.deepEqual(monthly.buckets.map(row => [row.from, row.through, row.orderValue, row.recordedPayments, row.partial, row.current]), [
    ["2026-08-01", "2026-08-31", 0, 0, false, false],
    ["2026-09-01", "2026-09-30", 100, 3, false, false],
    ["2026-10-01", "2026-10-07", 200.25, 75.50, true, true],
  ]);
  const overview = await getSalesOverview(now);
  assert.equal(overview.monthly.collected, 50);
  assert.equal(overview.monthly.awaitingVerification, 25.50);
  const custom = await getDashboardActivity({ chartRange: "custom", from: "2026-08-07", to: "2026-10-01" }, null, now);
  assert.equal(custom.unit, "week");
  assert.equal(custom.buckets[0].from, "2026-08-07");
  assert.equal(custom.buckets[1].from, "2026-08-10");
  assert.equal(custom.buckets.at(-1).through, "2026-10-01");
  assert.deepEqual(custom.buckets.at(-1).recordedPayments, 78.50);
  const today = { "last-7-days": 7, "last-30-days": 30, "this-month": 7, "last-6-months": 6, "this-year": 10 };
  for (const [chartRange, size] of Object.entries(today)) {
    const activity = await getDashboardActivity({ chartRange }, null, now);
    assert.equal(activity.buckets.length, size);
    assert.equal(activity.through, "2026-10-07");
  }
  assert.throws(() => dashboardActivityRange({ chartRange: "custom", from: "2026-02-30", to: "2026-10-01" }, now), /valid date range/);
  assert.throws(() => dashboardActivityRange({ chartRange: "custom", from: "2026-10-01", to: "2026-10-08" }, now), /today or earlier/);
  assert.throws(() => dashboardActivityRange({ chartRange: "custom", from: "2024-10-01", to: "2026-10-01" }, now), /366 days/);

  const range = "chartRange=custom&from=2026-10-01&to=2026-10-01";
  const path = "/admin/dashboard-summary";
  assert.equal((await fetch(origin + path + "?" + range)).status, 401);
  assert.equal((await call(path + "?" + range, auth)).status, 403);
  assert.equal((await call(path + "?chartRange=invalid", admin())).status, 400);
  const main = await call(path + "?" + range + "&warehouseId=" + north, admin());
  assert.equal(main.data.activity.buckets[0].orderValue, 200.25);
  const dashboard = await call(path + "?year=2026", admin());
  assert.equal(dashboard.data.data.counts.orders, 4);
  assert.equal(dashboard.data.data.orderStats.totalReturns, 0);
  assert.equal(dashboard.data.data.financials.totalRefund, 0);
  assert.equal(dashboard.data.data.insights.topAgents[0].sales, 1200.25);
  assert.equal((await call("/admin/attention", admin())).data.data.cashToVerify.amount, 25.50);
  const warehouse = await call(`/api/warehouses/${north}/dashboard?${range}&warehouseId=${south}`, auth);
  assert.equal(warehouse.data.activity.buckets[0].recordedPayments, 95);
  assert.equal((await call(`/api/warehouses/${south}/dashboard?${range}`, auth)).status, 404);
  await WarehouseMembership.updateOne({ warehouseId: north, employee: staff._id }, { $set: { "permissions.canViewDashboardSummary": false } });
  assert.equal((await call(`/api/warehouses/${north}/dashboard?${range}`, auth)).status, 403);
});

const model = (name) => mongoose.model(name);
const storageFixture = () => {
  const configuration = { ...cloudinary.config() }, destroy = cloudinary.uploader.destroy;
  cloudinary.config({ cloud_name: "synthetic-storage", api_key: "synthetic", api_secret: "synthetic" });
  const calls = [];
  cloudinary.uploader.destroy = async (publicId, options) => { calls.push({ publicId, options }); return { result: "ok" }; };
  return { calls, restore: () => { cloudinary.uploader.destroy = destroy; cloudinary.config(configuration); } };
};
const assetUrl = (file) => `https://res.cloudinary.com/synthetic-storage/image/upload/v1/bengol_spices/agents/${file}.png`;
const purgeCommand = (preview, agentId = "A", extra = {}) => ({ requestId: id(), confirmationToken: preview.data.confirmationToken, confirmIdentifier: agentId, confirmPhrase: "DELETE TEST DATA", testDataConfirmed: true, restoreStock: false, ...extra });
const storePurgeCommand = (preview, consumerId = "S", extra = {}) => ({ requestId: id(), confirmationToken: preview.data.confirmationToken, confirmIdentifier: consumerId, confirmPhrase: "DELETE TEST STORE", testDataConfirmed: true, ...extra });

test("test-store cleanup removes only cancelled store history and unshared files, preserving its active agent and other stores", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"), b = await person("B");
    const s = await shop("S", a, { image: { url: assetUrl("only-this-store") } }), keep = await shop("KEEP", a), other = await shop("OTHER", b);
    const product = await Product.create({ name: "Spice", title: "Spice", category: "Spice", sku: "STORE-PURGE", uom: "packet", price: 10, stock: 9, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
    await rawOrder("CANCELLED", s, a, { status: "CANCELLED", products: [{ productId: product._id, quantity: 2 }] });
    await rawOrder("KEEP-ORDER", keep, a); await rawOrder("OTHER-ORDER", other, b);
    const payment = await Payment.create({ orderId: "CANCELLED", consumerId: "S", agentId: "A", amount: 1, method: "CASH" });
    await Payment.create({ orderId: "KEEP-ORDER", consumerId: "KEEP", agentId: "A", amount: 3, method: "CASH" });
    await Invoice.create({ orderId: "CANCELLED", invoiceNumber: "STORE-FAKE-1", pdfUrl: "https://res.cloudinary.com/synthetic-storage/image/upload/v1/bengol_spices/invoices/STORE-FAKE-1-older-key.pdf" });
    await Invoice.create({ orderId: "KEEP-ORDER", invoiceNumber: "KEEP-INVOICE" });
    await Return.collection.insertOne({ returnId: "R", orderId: "CANCELLED", consumerId: "S", agentId: "A", status: "CANCELLED" });
    await model("DeliveryEvent").create({ orderId: "CANCELLED", action: "CANCELLED" });
    await Notification.create([{ title: "Store", message: "test", recipientModel: "Agent", recipientId: a._id, meta: { consumerId: "S" } }, { title: "Return", message: "test", recipientModel: "Employee", recipientId: new mongoose.Types.ObjectId(), meta: { returnId: "R" } }, { title: "Payment", message: "test", recipientModel: "Agent", recipientId: a._id, meta: { paymentId: String(payment._id) } }, { title: "Keep", message: "keep", recipientModel: "Agent", recipientId: a._id }]);
    await model("AgentSalesLocation").create({ agentId: "A", state: "WEST BENGAL", assignedByModel: "Admin" });
    await model("SalesTargetConfig").create({ scope: "AGENT", agentId: "A" });
    await model("AgentIncentiveLedger").create({ agentId: "A", amount: 5, source: "MANUAL", type: "EARNING" });
    const retained = await Agent.findById(a._id).lean();
    const normal = await call("/admin/store-management/S/removal-preview", admin());
    assert.equal(normal.data.options.find((option) => option.key === "PERMANENT").allowed, false);
    const preview = await call("/admin/store-management/S/purge-preview", admin());
    assert.equal(preview.status, 200); assert.equal(preview.data.allowed, true); assert.equal(preview.data.counts.orders, 1); assert.equal(preview.data.counts.payments, 1); assert.equal(preview.data.counts.notifications, 3);
    const command = storePurgeCommand(preview), deleted = await call("/admin/store-management/S/purge", admin(), "POST", command);
    assert.equal(deleted.status, 200); assert.equal(deleted.data.cleanup.failed, 0); assert.equal(deleted.data.removed.stores, 1);
    for (const name of ["Store", "Order", "Payment", "Return", "Invoice", "DeliveryEvent"]) {
      const filter = name === "Store" ? { consumerId: "S" } : name === "Return" ? { returnId: "R" } : { orderId: "CANCELLED" };
      assert.equal(await model(name).countDocuments(filter), 0, name);
    }
    assert.deepEqual(await Agent.findById(a._id).lean(), retained); assert.equal(await Agent.countDocuments(), 2);
    assert.equal(await Store.countDocuments(), 2); assert.equal(await Order.countDocuments(), 2); assert.equal(await Invoice.countDocuments(), 1); assert.equal(await Payment.countDocuments(), 1); assert.equal(await Notification.countDocuments(), 1);
    for (const name of ["AgentSalesLocation", "SalesTargetConfig", "AgentIncentiveLedger"]) assert.equal(await model(name).countDocuments({ agentId: "A" }), 1, name);
    assert.equal((await Product.findById(product._id)).stock, 9); assert.equal(await Counter.countDocuments(), 0);
    const calls = storage.calls.length; assert(calls >= 2);
    assert(storage.calls.some(({ publicId }) => publicId === "bengol_spices/invoices/STORE-FAKE-1-older-key.pdf"));
    assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", command)).data.alreadyProcessed, true);
    assert.equal(storage.calls.length, calls); assert.equal(await AdminAudit.countDocuments({ action: "PURGE_TEST_STORE", outcome: "COMPLETED" }), 1);
    assert.equal((await call(`/admin/data-cleanups/${command.requestId}`, admin())).status, 200);
    const keepPreview = await call("/admin/store-management/KEEP/purge-preview", admin());
    assert.equal((await call("/admin/store-management/KEEP/purge", admin(), "POST", storePurgeCommand(keepPreview, "KEEP", { requestId: command.requestId }))).status, 409);
  } finally { storage.restore(); }
});

test("test-store cleanup requires management permission and its store-specific, expiring, typed test confirmation", async () => {
  const a = await person("A"), s = await shop("S", a); await rawOrder("C", s, a, { status: "CANCELLED" });
  const employee = await Employee.create({ employeeId: "E", name: "Employee", email: "e@test.invalid", phone: "staff", password: "hash", status: "ACTIVE", permissions: { canGetAllOrders: true } });
  const staff = jwt.sign({ role: "EMPLOYEE", id: String(employee._id), employeeId: "E" }, process.env.JWT_SECRET);
  const preview = await call("/admin/store-management/S/purge-preview", admin());
  for (const user of [token(a), staff]) {
    assert.equal((await call("/admin/store-management/S/purge-preview", user)).status, 403);
    assert.equal((await call("/admin/store-management/S/purge", user, "POST", storePurgeCommand(preview))).status, 403);
  }
  assert.equal((await call("/admin/store-management/S/purge-preview", "")).status, 401);
  for (const extra of [{ confirmIdentifier: "OTHER" }, { confirmPhrase: "DELETE TEST DATA" }, { testDataConfirmed: false }]) assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(preview, "S", extra))).status, 400);
  const normal = await call("/admin/store-management/S/removal-preview", admin());
  assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(normal))).status, 400);
  assert.equal((await call("/admin/store-management/OTHER/purge", admin(), "POST", storePurgeCommand(preview, "OTHER"))).status, 400);
  const expired = jwt.sign({ purpose: "admin-management-preview", kind: "PURGE_STORE", consumerIds: ["S"] }, process.env.JWT_SECRET, { expiresIn: -1 });
  assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(preview, "S", { confirmationToken: expired }))).status, 409);
  assert(await Store.exists({ consumerId: "S" })); assert(await Order.exists({ orderId: "C" }));
});

test("store cleanup refuses active history, online payments, open returns, transfers and inconsistent cross-store links", async () => {
  const a = await person("A"), b = await person("B"), s = await shop("S", a), keep = await shop("KEEP", a); await rawOrder("C", s, a, { status: "PLACED" }); await rawOrder("KEEP", keep, a);
  const blocked = async (reason) => { const preview = await call("/admin/store-management/S/purge-preview", admin()); assert.equal(preview.data.allowed, false); assert(preview.data.blockers.some((message) => message.includes(reason)), JSON.stringify(preview.data.blockers)); assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(preview))).status, 409); assert(await Store.exists({ consumerId: "S" })); };
  await blocked("Cancel all test orders"); await Order.updateOne({ orderId: "C" }, { status: "DELIVERED" }); await blocked("Cancel all test orders"); await Order.updateOne({ orderId: "C" }, { status: "CANCELLED" });
  await Return.collection.insertOne({ returnId: "R", orderId: "C", consumerId: "S", agentId: "A", status: "INITIATED" }); await blocked("Close or cancel"); await Return.deleteMany({});
  const gateway = await GatewayPayment.create({ key: "payment:test-store", orderId: "C", agentId: "A", status: "PROCESSING", purpose: "ORDER_DUE" }); await blocked("Online payment"); await GatewayPayment.updateOne({ _id: gateway._id }, { status: "APPLIED" }); await blocked("Online payment"); await GatewayPayment.deleteMany({});
  const payment = await Payment.create({ orderId: "C", consumerId: "S", agentId: "A", amount: 1, method: "RAZORPAY" }); await blocked("Online payment"); await Payment.updateOne({ _id: payment._id }, { method: "CASH", consumerId: "KEEP" }); await blocked("another store"); await Payment.deleteMany({});
  await Store.updateOne({ consumerId: "S" }, { currentAgentId: b.agentId }); await blocked("Transferred"); await Store.updateOne({ consumerId: "S" }, { currentAgentId: a.agentId });
  await Notification.create({ title: "Shared", message: "test", recipientModel: "Agent", recipientId: a._id, meta: { consumerId: "S", orderId: "KEEP" } }); await blocked("shared with another store");
  assert.equal(await Order.countDocuments(), 2); assert.equal(await model("MediaDeletionJob").countDocuments(), 0);
});

test("store cleanup protects overlapping target/reward accounting but preserves unrelated target periods", async () => {
  const a = await person("A"), s = await shop("S", a); await rawOrder("C", s, a, { status: "CANCELLED" });
  await Payment.create({ orderId: "C", consumerId: "S", agentId: "A", amount: 1, method: "CASH" });
  const target = await model("Target").create({ name: "Old target", type: "STORE_CREATION", targetValue: 1, rewardAmount: 5, startDate: new Date("2020-01-01"), endDate: new Date("2020-01-02") });
  await model("AgentTargetProgress").create({ agentId: "A", targetId: target._id, type: "STORE_CREATION", achievedValue: 1 });
  assert.equal((await call("/admin/store-management/S/purge-preview", admin())).data.allowed, true);
  await model("Target").updateOne({ _id: target._id }, { startDate: new Date(s.createdAt.getTime() - 1000), endDate: new Date(s.createdAt.getTime() + 1000) });
  const blocked = await call("/admin/store-management/S/purge-preview", admin()); assert.equal(blocked.data.allowed, false); assert.equal(blocked.data.counts.targetProgressConflicts, 1);
  assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(blocked))).status, 409);
  await model("Target").updateOne({ _id: target._id }, { startDate: new Date("2020-01-01"), endDate: new Date("2020-01-02") });
  const period = await model("AgentSalesPeriod").create({ agentId: "A", month: new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7), closedAt: new Date() });
  const monthly = await call("/admin/store-management/S/purge-preview", admin()); assert.equal(monthly.data.allowed, false); assert.equal(monthly.data.counts.salesPeriodConflicts, 1);
  await model("AgentSalesPeriod").updateOne({ _id: period._id }, { closedAt: null });
  const preview = await call("/admin/store-management/S/purge-preview", admin()); assert.equal(preview.data.allowed, true);
  assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(preview))).status, 200);
  assert.equal(await model("AgentTargetProgress").countDocuments(), 1); assert.equal(await model("AgentSalesPeriod").countDocuments(), 1); assert.equal(await model("Target").countDocuments(), 1);
});

test("stale store-cleanup previews and transaction failure never remove records or queue files", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"), s = await shop("S", a, { image: { url: assetUrl("rollback-store") } }); await rawOrder("C", s, a, { status: "CANCELLED" });
    const old = await call("/admin/store-management/S/purge-preview", admin()); await Order.updateOne({ orderId: "C" }, { paidAmount: 7 });
    assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(old))).status, 409);
    const fresh = await call("/admin/store-management/S/purge-preview", admin()), create = AdminAudit.create;
    try { AdminAudit.create = async () => { throw new Error("Injected store cleanup audit failure"); }; assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(fresh))).status, 500); }
    finally { AdminAudit.create = create; }
    assert(await Store.exists({ consumerId: "S" })); assert(await Order.exists({ orderId: "C" })); assert.equal(await model("MediaDeletionJob").countDocuments(), 0); assert.equal(storage.calls.length, 0);
  } finally { storage.restore(); }
});

test("store cleanup uses shared locks with invoice recovery and cash verification", async () => {
  const a = await person("A"), s = await shop("S", a); await rawOrder("C", s, a, { status: "CANCELLED" });
  const payment = await Payment.create({ orderId: "C", consumerId: "S", agentId: "A", amount: 1, method: "CASH", verification: { status: "PENDING" } });
  const preview = await call("/admin/store-management/S/purge-preview", admin());
  await withStoreLocks(["S"], async () => {
    assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(preview))).status, 409);
    assert.equal((await call("/api/invoice/download/C", admin())).status, 409);
    assert.equal((await approveCashPayment({ paymentId: String(payment._id), actor: { role: "ADMIN" } })).code, 409);
    assert.equal((await rejectCashPayment({ paymentId: String(payment._id), reason: "test", actor: { role: "ADMIN" } })).code, 409);
  });
  assert.equal((await Payment.findById(payment._id)).verification.status, "PENDING");
  assert.equal((await call("/admin/store-management/S/purge", admin(), "POST", storePurgeCommand(preview))).status, 200);
});

test("test-store file failures remain retryable and shared photos are retained", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"), s = await shop("S", a, { image: { url: assetUrl("shared-store-photo") } }); await shop("KEEP", a, { image: { url: assetUrl("shared-store-photo") } });
    await rawOrder("C", s, a, { status: "CANCELLED" }); await Invoice.create({ orderId: "C", invoiceNumber: "STORE-RETRY", pdfUrl: "https://res.cloudinary.com/synthetic-storage/image/upload/v1/bengol_spices/invoices/STORE-RETRY.pdf" });
    const preview = await call("/admin/store-management/S/purge-preview", admin()); assert.equal(preview.data.counts.sharedFiles, 1);
    cloudinary.uploader.destroy = async () => { throw new Error("Synthetic file outage"); };
    const command = storePurgeCommand(preview), result = await call("/admin/store-management/S/purge", admin(), "POST", command);
    assert.equal(result.status, 200); assert(result.data.cleanup.failed > 0); assert.equal(result.data.cleanup.shared, 1); assert.equal(await Store.exists({ consumerId: "S" }), null);
    cloudinary.uploader.destroy = async (publicId) => { storage.calls.push({ publicId }); return { result: "not found" }; };
    const retry = await call(`/admin/data-cleanups/${command.requestId}/retry-media`, admin(), "POST", {});
    assert.equal(retry.status, 200); assert.equal(retry.data.cleanup.failed, 0); assert(!storage.calls.some(({ publicId }) => publicId.includes("shared-store-photo"))); assert(await Store.exists({ consumerId: "KEEP" }));
  } finally { storage.restore(); }
});

test("complete test-agent deletion removes its whole graph and files, restores optional stock once, and preserves other accounts", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A", { accessStatus: "BLOCKED", documents: { aadhaar: assetUrl("aadhaar"), pan: assetUrl("pan"), photo: assetUrl("photo") }, applicationHistory: [{ version: 1, documents: { photo: assetUrl("old-photo") } }] });
    const b = await person("B");
    const store = await shop("S", a, { image: { url: assetUrl("store"), publicId: "bengol_spices/agents/store" } }); await shop("KEEP", b);
    const product = await Product.create({ name: "Spice", title: "Spice", category: "Spice", sku: "PURGE", uom: "packet", price: 100, stock: 3, images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
    const line = { productId: product._id, name: "Spice", quantity: 2, unitPrice: 50, totalPrice: 100, uom: "packet" };
    await rawOrder("O", store, a, { status: "PLACED", products: [line] });
    await rawOrder("CANCELLED", store, a, { status: "CANCELLED", products: [{ ...line, quantity: 9 }] });
    await Payment.create({ orderId: "O", consumerId: "S", agentId: "A", amount: 1, method: "CASH" });
    await Return.collection.insertOne({ returnId: "R", orderId: "O", consumerId: "S", agentId: "A", status: "INITIATED" });
    await Invoice.create({ orderId: "O", invoiceNumber: "FAKE-1", pdfUrl: "https://res.cloudinary.com/synthetic-storage/image/upload/v1/bengol_spices/invoices/FAKE-1.pdf" });
    await model("DeliveryEvent").create({ orderId: "O", action: "ASSIGNED" });
    await GatewayPayment.create({ key: "payment:fake", agentId: "A", orderId: "O", status: "APPLIED", purpose: "ORDER_DUE" });
    await model("AgentSalesLocation").create({ agentId: "A", state: "WEST BENGAL", assignedByModel: "Admin" });
    const target = async (name, assignedAgentIds) => model("Target").create({ name, type: "ORDER", targetValue: 1, rewardAmount: 1, startDate: new Date(), endDate: new Date(Date.now() + 86400000), assignedAgentIds });
    const global = await target("Global", []), shared = await target("Shared", ["A", "B"]), own = await target("Agent only", ["A"]);
    const progress = await model("AgentTargetProgress").create({ agentId: "A", targetId: global._id, type: "ORDER" });
    await model("AgentIncentiveLedger").create({ agentId: "A", amount: 5, type: "EARNING", referenceId: progress._id });
    await model("AgentSalesPeriod").create({ agentId: "A", month: "2026-10" });
    await model("SalesTargetConfig").create([{ scope: "AGENT", agentId: "A" }, { scope: "DEFAULT" }]);
    await model("SalesTargetChange").create({ scope: "AGENT", agentId: "A", effectiveMonth: "2026-10", applyFrom: "THIS_MONTH" });
    await Notification.create([{ title: "Agent", message: "test", recipientModel: "Agent", recipientId: a._id }, { title: "Office order", message: "test", recipientModel: "Employee", recipientId: new mongoose.Types.ObjectId(), meta: { orderId: "O" } }, { title: "Keep", message: "keep", recipientModel: "Agent", recipientId: b._id }]);
    const blocked = await call("/admin/agents/A/purge-preview", admin());
    assert.equal(blocked.data.allowed, false);
    assert.deepEqual(blocked.data.work.orders.rows.map(row => row.orderId), ["O"]);
    assert.deepEqual(blocked.data.work.returns.rows.map(row => row.returnId), ["R"]);
    await Order.updateOne({ orderId: "O" }, { status: "DELIVERED" });
    await Return.updateOne({ returnId: "R" }, { status: "COMPLETED" });
    const preview = await call("/admin/agents/A/purge-preview", admin());
    assert.equal(preview.status, 200); assert.equal(preview.data.allowed, true); assert.equal(preview.data.counts.orders, 2);
    const command = purgeCommand(preview, "A", { restoreStock: true });
    const deleted = await call("/admin/agents/A/purge", admin(), "POST", command);
    assert.equal(deleted.status, 200); assert.equal(deleted.data.cleanup.failed, 0); assert(storage.calls.length >= 6);
    for (const name of ["AgentSalesLocation", "AgentTargetProgress", "AgentIncentiveLedger", "AgentSalesPeriod", "SalesTargetChange"]) assert.equal(await model(name).countDocuments({ agentId: "A" }), 0, name);
    assert.equal(await Agent.countDocuments({ agentId: "A" }), 0); assert.equal(await Agent.countDocuments({ agentId: "B" }), 1);
    assert.equal(await Store.countDocuments({ consumerId: "S" }), 0); assert.equal(await Store.countDocuments({ consumerId: "KEEP" }), 1);
    for (const name of ["Order", "Payment", "Return", "Invoice", "DeliveryEvent", "GatewayPayment"]) assert.equal(await model(name).countDocuments(), 0, name);
    assert.equal((await Product.findById(product._id)).stock, 5);
    assert.equal(await model("SalesTargetConfig").countDocuments({ scope: "DEFAULT" }), 1);
    assert(await model("Target").exists({ _id: global._id })); assert.equal(await model("Target").exists({ _id: own._id }), null);
    assert.deepEqual((await model("Target").findById(shared._id)).assignedAgentIds, ["B"]);
    assert.equal(await Notification.countDocuments(), 1);
    const callsBefore = storage.calls.length;
    assert.equal((await call("/admin/agents/A/purge", admin(), "POST", command)).data.alreadyProcessed, true);
    assert.equal(storage.calls.length, callsBefore); assert.equal((await Product.findById(product._id)).stock, 5);
    assert.equal(await AdminAudit.countDocuments({ action: "PURGE_TEST_AGENT", outcome: "COMPLETED" }), 1);
    assert.equal((await call(`/admin/data-cleanups/${command.requestId}`, token(b))).status, 403);
  } finally { storage.restore(); }
});

test("permanent agent deletion requires admin, disabled access and explicit test confirmation; shared transfers are blocked", async () => {
  const a = await person("A"), b = await person("B"); await shop("S", a);
  assert.equal((await call("/admin/agents/A/purge-preview", token(a))).status, 403);
  const active = await call("/admin/agents/A/purge-preview", admin()); assert.equal(active.data.allowed, false);
  assert.equal((await call("/admin/agents/A/purge", admin(), "POST", purgeCommand(active))).status, 409);
  await Agent.updateOne({ _id: a._id }, { accessStatus: "BLOCKED" });
  const disabled = await call("/admin/agents/A/purge-preview", admin());
  for (const extra of [{ confirmIdentifier: "WRONG" }, { confirmPhrase: "delete" }, { testDataConfirmed: false }, { restoreStock: "false" }]) assert.equal((await call("/admin/agents/A/purge", admin(), "POST", purgeCommand(disabled, "A", extra))).status, 400);
  await Store.updateOne({ consumerId: "S" }, { currentAgentId: b.agentId });
  const transferred = await call("/admin/agents/A/purge-preview", admin()); assert.equal(transferred.data.allowed, false);
  assert.equal((await call("/admin/agents/A/purge", admin(), "POST", purgeCommand(transferred))).status, 409);
  assert.equal((await Store.findOne({ consumerId: "S" })).currentAgentId, "B");
  assert.equal(await Agent.countDocuments(), 2);
});

test("stale purge previews and an audit failure leave all records and media untouched", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A", { accessStatus: "BLOCKED", documents: { aadhaar: assetUrl("a"), pan: assetUrl("p"), photo: assetUrl("f") } });
    const s = await shop("S", a); await rawOrder("O", s, a);
    const old = await call("/admin/agents/A/purge-preview", admin());
    await Order.updateOne({ orderId: "O" }, { paidAmount: 20 });
    assert.equal((await call("/admin/agents/A/purge", admin(), "POST", purgeCommand(old))).status, 409);
    const fresh = await call("/admin/agents/A/purge-preview", admin());
    const create = AdminAudit.create;
    try { AdminAudit.create = async () => { throw new Error("Injected purge audit failure"); }; assert.equal((await call("/admin/agents/A/purge", admin(), "POST", purgeCommand(fresh))).status, 500); }
    finally { AdminAudit.create = create; }
    assert(await Agent.exists({ agentId: "A" })); assert(await Store.exists({ consumerId: "S" })); assert(await Order.exists({ orderId: "O" }));
    assert.equal(await model("MediaDeletionJob").countDocuments(), 0); assert.equal(storage.calls.length, 0);
  } finally { storage.restore(); }
});

test("failed cloud cleanup is retryable after DB commit and never deletes shared media", async () => {
  const storage = storageFixture();
  try {
    await person("A", { accessStatus: "DEACTIVATED", documents: { aadhaar: assetUrl("a"), pan: assetUrl("p"), photo: assetUrl("shared") } });
    await person("B", { documents: { aadhaar: "a", pan: "p", photo: assetUrl("shared") } });
    const preview = await call("/admin/agents/A/purge-preview", admin()); assert.equal(preview.data.counts.sharedFiles, 1);
    cloudinary.uploader.destroy = async () => { throw new Error("Synthetic storage outage"); };
    const command = purgeCommand(preview);
    const deleted = await call("/admin/agents/A/purge", admin(), "POST", command);
    assert.equal(deleted.status, 200); assert.equal(deleted.data.cleanup.failed, 2); assert.equal(deleted.data.cleanup.shared, 1);
    assert.equal(await Agent.exists({ agentId: "A" }), null);
    cloudinary.uploader.destroy = async (publicId) => { storage.calls.push(publicId); return { result: "ok" }; };
    const retry = await call(`/admin/data-cleanups/${command.requestId}/retry-media`, admin(), "POST", {});
    assert.equal(retry.status, 200); assert.equal(retry.data.cleanup.failed, 0); assert.equal(retry.data.cleanup.deleted, 2);
    assert(!storage.calls.some((p) => p.includes("shared"))); assert(await Agent.exists({ agentId: "B" }));
    assert.equal(mediaAssetOf("https://example.invalid/image.png"), null);
    assert.equal(mediaAssetOf("https://res.cloudinary.com/other-cloud/image/upload/v1/bengol_spices/agents/file.png"), null);
    assert.equal(mediaAssetOf("https://res.cloudinary.com/synthetic-storage/image/upload/v1/bengol_spices/products/file.png"), null);
    await Agent.updateOne({ agentId: "B" }, { "documents.pan": assetUrl("shared%20space") });
    assert.equal(await assetIsReferenced(mediaAssetOf(assetUrl("shared%20space"))), true);
    assert.equal(mediaAssetOf("https://res.cloudinary.com/synthetic-storage/image/upload/bengol_spices/agents/v2/file.png").publicId, "bengol_spices/agents/v2/file");
  } finally { storage.restore(); }
});

test("store directory filters are literal, and permanent unused-store deletion also removes its unshared image", async () => {
  const storage = storageFixture();
  try {
    const a = await person("A"); await shop("S1", a, { storeName: "Demo [one]", image: { url: assetUrl("store") } }); await shop("S2", a, { status: "INACTIVE" });
    assert.equal((await call("/admin/store-management?search=%5Bone%5D&status=ACTIVE", admin())).data.total, 1);
    assert.equal((await call("/admin/store-management?status=INACTIVE", admin())).data.total, 1);
    const preview = await call("/admin/store-management/S1/removal-preview", admin());
    const command = { requestId: id(), confirmationToken: preview.data.confirmationToken, option: "PERMANENT", confirmIdentifier: "S1" };
    const deleted = await call("/admin/store-management/S1/remove", admin(), "POST", command);
    assert.equal(deleted.status, 200); assert.equal(deleted.data.cleanup.deleted, 1);
    assert.equal(storage.calls[0].publicId, "bengol_spices/agents/store");
    assert(await Store.exists({ consumerId: "S2" }));
  } finally { storage.restore(); }
});

test("placement-period reconciliation separates earlier dues, later payments and advances on undelivered orders", async () => {
  const a = await person("RECON"), store = await shop("RECON-S", a);
  const from = new Date("2026-10-10T00:00:00Z"), to = new Date("2026-10-20T00:00:00Z");
  const earlier = new Date("2026-10-02T00:00:00Z");
  await rawOrder("CURRENT", store, a, { createdAt: from, paidAmount: 50, dueAmount: 50 });
  await rawOrder("IN-TRANSIT", store, a, { createdAt: from, status: "ASSIGNED", paidAmount: 10, dueAmount: 90 });
  await rawOrder("EARLIER", store, a, { createdAt: earlier });
  for (const [orderId, amount, createdAt, pending] of [
    ["CURRENT", 20, from], ["CURRENT", 5, from, true], ["CURRENT", 25, to],
    ["IN-TRANSIT", 10, from], ["EARLIER", 35, from],
  ]) await Payment.collection.insertOne({ orderId, agentId: a.agentId, amount, createdAt, method: pending ? "CASH" : "RAZORPAY", ...(pending && { verification: { status: "PENDING" } }) });
  const { totals } = await productSales({ from, to, agentId: a.agentId });
  const r = totals.reconciliation;
  assert.deepEqual([totals.orderValue, r.delivered, r.undelivered, r.collected, r.earlierDues, totals.collected], [200, 100, 100, 30, 35, 65]);
  assert.deepEqual([r.pendingVerification, r.deliveredBalance, r.pendingBalance, r.pendingAdvances], [5, 75, 90, 10]);
  assert.equal(r.pendingUnits[0].soldQuantity, 1);
});

const reconciledValue = r => r.collected + r.prePeriodCollections + r.pendingVerification + r.deliveredBalance +
  r.pendingBalance + r.returnReviewBalance + r.unfundedRefunds - r.refundsPaid - r.excessCollections;

test("office sales reconciles the requested example using the real verification decision at the cutoff", async () => {
  const agent = await person("RC-OFFICE"), other = await person("RC-OTHER"), store = await shop("RC-S", agent);
  // Inclusive dates in India, including the final second of the selected period.
  const from = new Date("2026-10-09T18:30:00Z"), to = new Date("2026-10-19T18:30:00Z");
  const within = new Date(+to - 1000), later = new Date(+to + 1000);
  const order = (code, value, extra) => rawOrder(code, store, agent, { totalAmount: value, paidAmount: value, dueAmount: 0,
    createdAt: from, products: [{ name: "Office spice", quantity: 200, uom: "packet", totalPrice: value, unitPrice: value / 200 }], ...extra });
  await order("RC-DELIVERED", 45000, { delivery: { deliveredAt: within } });
  await order("RC-PENDING", 5000, { delivery: { deliveredAt: to } });
  await order("RC-OLD", 5000, { createdAt: new Date(+from - 1) });
  await order("RC-CANCELLED", 500, { status: "CANCELLED", cancellation: { cancelledAt: within } });
  await order("RC-TEAM", 900, { warehouseId: "TM-00000000000000B1", delivery: { deliveredAt: within } });
  await rawOrder("RC-OTHER", store, other, { createdAt: from, delivery: { deliveredAt: within } });
  const receipt = (orderId, amount, createdAt, verification) => ({ orderId, agentId: agent.agentId, amount, createdAt,
    method: verification ? "CASH" : "RAZORPAY", ...(verification && { verification }) });
  await Payment.collection.insertMany([
    receipt("RC-DELIVERED", 10000, within), receipt("RC-DELIVERED", 999, to), receipt("RC-OLD", 4000, within),
    receipt("RC-TEAM", 900, within), receipt("RC-CANCELLED", 200, within),
    receipt("RC-DELIVERED", 2000, from, { status: "APPROVED", decidedAt: later, countedAt: within,
      history: [{ status: "PENDING", at: from }, { status: "APPROVED", at: later }] }),
    receipt("RC-DELIVERED", 13, from, { status: "REJECTED", decidedAt: within, history: [{ status: "REJECTED", at: within }] }),
  ]);
  const path = `/admin/analytics/product-sales?from=2026-10-10&to=2026-10-19&agentId=${agent.agentId}`;
  const result = await call(path, admin());
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const r = result.data.data.totals.reconciliation;
  assert.deepEqual([r.orderValue, r.delivered, r.undelivered, r.collected, r.pendingVerification, r.deliveredBalance,
    r.earlierDues, r.totalVerifiedCollected, r.pendingUnits[0].soldQuantity], [50000, 45000, 5000, 10000, 2000, 33000, 4000, 14000, 200]);
  assert.equal(r.cutoff, to.toISOString());
  assert.equal(reconciledValue(r), r.netOrderValue);
  const team = await productSales({ from, to, warehouseId: "TM-00000000000000B1", agentIds: [agent.agentId] });
  assert.deepEqual([team.totals.reconciliation.orderValue, team.totals.reconciliation.collected], [900, 900]);
});

test("historical sales accounts for returns at handover, dated refunds, amended orders and product discounts", async () => {
  const a = await person("RC-RET"), s = await shop("RC-RET-S", a);
  const from = new Date("2026-10-10T00:00:00Z"), to = new Date("2026-10-20T00:00:00Z");
  const delivered = new Date("2026-10-12"), returned = new Date("2026-10-14"), refunded = new Date("2026-10-16");
  const products = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const lines = products.map((productId, index) => ({ productId, name: `Item ${index}`, quantity: 10, uom: "packet", totalPrice: 600 }));
  await rawOrder("RC-RET-ORDER", s, a, { createdAt: from, totalAmount: 1000, products: lines, delivery: { deliveredAt: delivered } });
  const entry = (returnId, createdAt, lineIndex, extra) => ({ returnId, orderId: "RC-RET-ORDER", agentId: a.agentId, consumerId: s.consumerId,
    accountingPolicy: "OFFICE_REVIEW", createdAt, items: [{ lineIndex, quantity: 2 }], ...extra });
  await Return.collection.insertMany([
    entry("RC-DOOR", delivered, 0, { source: "AT_DELIVERY", status: "PICKED_UP", pickup: { pickedUpAt: delivered } }),
    entry("RC-FIN", returned, 1, { status: "REFUND_PROCESSED", statusHistory: [{ status: "COMPLETED", changedAt: returned }], refund: { method: "CASH", amount: 80, processedAt: refunded } }),
    entry("RC-FUTURE", returned, 1, { status: "REFUND_PROCESSED", statusHistory: [{ status: "COMPLETED", changedAt: to }], refund: { method: "ADJUSTMENT", amount: 50, processedAt: to } }),
  ]);
  await Payment.collection.insertMany([
    { orderId: "RC-RET-ORDER", agentId: a.agentId, amount: 300, createdAt: from },
    { orderId: "RC-RET-ORDER", agentId: a.agentId, amount: 50, createdAt: from, verification: { status: "PENDING" } },
  ]);
  const run = async (productId, end = to) => (await productSales({ from, to: end, agentId: a.agentId, productId })).totals.reconciliation;
  const r = await run();
  assert.deepEqual([r.orderValue, r.delivered, r.handoverReturns, r.credits, r.netOrderValue, r.refundsPaid, r.deliveredBalance, r.returnReviewBalance],
    [1000, 900, 100, 80, 920, 80, 550, 100]);
  assert.deepEqual(r.quantitiesByUnit[0], { uom: "packet", packetsPerChain: null, soldQuantity: 20, deliveredQuantity: 18, returnedQuantity: 4, netDeliveredQuantity: 16 });
  assert.equal(reconciledValue(r), 920);
  assert.equal((await run(null, refunded)).credits, 0);
  const filtered = await Promise.all(products.map(product => run(String(product))));
  assert.deepEqual(filtered.map(value => [value.orderValue, value.credits, value.deliveredBalance]), [[500, 0, 268.29], [500, 80, 281.71]]);
  assert.deepEqual(filtered.map(value => Number(reconciledValue(value).toFixed(2))), [500, 420]);

  await rawOrder("RC-AMENDED", s, a, { createdAt: from, status: "CANCELLED", cancellation: { cancelledAt: to }, totalAmount: 300,
    products: [{ ...lines[0], quantity: 30, totalPrice: 300 }] });
  await OrderModification.collection.insertOne({ orderId: "RC-AMENDED", revision: 1, createdAt: to, before: { totalAmount: 90,
    products: [{ ...lines[0], quantity: 9, totalPrice: 90 }] } });
  const amended = await run();
  assert.deepEqual([amended.orderValue, amended.undelivered, amended.pendingBalance, amended.pendingUnits[0].soldQuantity], [1090, 90, 90, 9]);
  assert.equal(reconciledValue(amended), amended.netOrderValue);
  const afterCredit = await run(null, new Date(+to + 1));
  assert.deepEqual([afterCredit.orderValue, afterCredit.credits, afterCredit.refundsPaid, afterCredit.netOrderValue, afterCredit.deliveredBalance],
    [1000, 130, 80, 870, 500]);
  assert.equal(reconciledValue(afterCredit), 870);

  await Payment.collection.insertOne({ orderId: "RC-RET-ORDER", agentId: a.agentId, amount: 800, createdAt: refunded });
  const settled = await run();
  assert.deepEqual([settled.deliveredBalance, settled.returnReviewBalance, settled.excessCollections], [0, 0, 150]);
  assert.equal(reconciledValue(settled), 1010);
});

test("product sales combines only selected agents within the authorized workspace", async () => {
  const a = await person("FILTER-A"), b = await person("FILTER-B"), other = await person("FILTER-C");
  const store = await shop("FILTER-STORE", a);
  const workspace = "TM-00000000000000A1";
  await Warehouse.create({ warehouseId: workspace, name: "Filter team" });
  await rawOrder("FILTER-TEAM", store, a, { warehouseId: workspace });
  for (const [index, agent] of [a, b, other].entries()) {
    const orderId = `FILTER-MAIN-${index}`;
    await rawOrder(orderId, store, agent);
    await Payment.collection.insertOne({ orderId, agentId: agent.agentId, amount: 10 + index, method: "RAZORPAY", createdAt: new Date() });
  }
  const params = `agentIds=${a.agentId},${b.agentId},${a.agentId}`;
  const combined = await call(`/admin/analytics/product-sales?${params}`, admin());
  assert.equal(combined.status, 200);
  assert.deepEqual(combined.data.agentIds, [a.agentId, b.agentId]);
  assert.deepEqual(combined.data.data.agents.map(row => row.agentId).sort(), [a.agentId, b.agentId]);
  assert.deepEqual([combined.data.data.totals.orderValue, combined.data.data.totals.collected], [200, 21]);
  assert.equal(combined.data.data.trend[0].orderValue, 200);
  const single = await call(`/admin/analytics/product-sales?agentId=${a.agentId}`, admin());
  assert.equal(single.data.agentId, a.agentId);
  assert.equal(single.data.data.totals.orderValue, 100);
  const team = await call(`/api/warehouses/${workspace}/product-sales?${params}`, admin());
  assert.equal(team.data.data.totals.orderValue, 100);
  assert.equal(team.data.data.totals.collected, 0);
  assert.equal((await call(`/admin/analytics/product-sales?${params}&agentId=${a.agentId}`, admin())).status, 400);
  assert.equal((await call(`/admin/analytics/product-sales?${params}`, token(a))).status, 403);
});

test("member sales follow the current team without changing order ownership or duplicating payments", async () => {
  const source = "TM-00000000000000C1", destination = "TM-00000000000000C2";
  const namedWarehouse = "WH-00000000000000C3";
  const makeLeader = suffix => Employee.create({
    employeeId: `HIST-E-${suffix}`, name: `Leader ${suffix}`, email: `history-${suffix}@test.invalid`, password: "hash",
  });
  const [first, second] = await Promise.all([makeLeader("first"), makeLeader("second")]);
  const grants = { canViewWarehouseReports: true, canViewTeamOrderHistory: true };
  await Warehouse.create([{ warehouseId: source, name: "First team", teamLeader: first._id, teamGrants: grants },
    { warehouseId: destination, name: "Second team", teamLeader: second._id, teamGrants: grants }]);
  const leaderToken = employee => jwt.sign({ id: String(employee._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const moved = await person("HISTORY-A"), peer = await person("HISTORY-B", { warehouseId: source });
  const store = await shop("HISTORY-S", moved);
  const createdAt = new Date("2026-11-12T04:00:00Z");
  const receipts = [
    ["OLD-MAIN", moved, null, 11], ["OLD-TEAM", moved, source, 22],
    ["WAREHOUSE", moved, namedWarehouse, 44], ["PEER", peer, source, 88],
  ];
  for (const [id, agent, warehouseId, amount] of receipts) {
    await rawOrder(id, store, agent, { createdAt, warehouseId });
    await Payment.collection.insertOne({ orderId: id, agentId: agent.agentId, amount, method: "RAZORPAY", createdAt });
  }
  const period = "?from=2026-11-01&to=2026-11-30";
  const read = (team, credential, history = true) => call(
    `/api/warehouses/${team}/product-sales${period}${history ? "&view=MEMBER_HISTORY" : ""}`, credential
  );
  const totals = result => {
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const { orderValue, collected, orders } = result.data.data.totals;
    return [orderValue, collected, orders];
  };
  const before = await read(destination, leaderToken(second));
  assert.deepEqual(totals(before), [0, 0, 0]);
  assert.deepEqual(before.data.agentOptions, []);
  assert.deepEqual(totals(await read(source, leaderToken(first))), [100, 88, 1]);

  for (const [expectedRevision, team] of [[0, source], [1, destination]]) {
    const changed = await call(`/api/warehouses/${team}/staff/AGENT/${moved._id}`, admin(), "PUT",
      { assigned: true, expectedRevision, requestId: id() });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
  }
  await rawOrder("NEW-TEAM", store, moved, { createdAt, warehouseId: destination });
  await Payment.collection.insertOne({ orderId: "NEW-TEAM", agentId: moved.agentId, amount: 33, method: "RAZORPAY", createdAt });

  const after = await read(destination, leaderToken(second));
  assert.deepEqual(totals(after), [300, 66, 3]);
  assert.deepEqual(after.data.agentOptions.map(agent => agent.agentId), [moved.agentId]);
  assert.deepEqual(totals(await read(source, leaderToken(first))), [100, 88, 1]);
  assert.deepEqual(totals(await read(source, leaderToken(first), false)), [200, 110, 2]);
  assert.deepEqual(totals(await read(destination, admin(), false)), [100, 33, 1]);
  assert.deepEqual(totals(await call("/admin/analytics/product-sales" + period, admin())), [100, 11, 1]);
  assert.equal((await read(destination, leaderToken(first))).status, 404);
  assert.equal((await call(`/api/warehouses/${destination}/product-sales${period}&view=MEMBER_HISTORY&agentId=${peer.agentId}`, leaderToken(second))).status, 400);
  assert.equal((await call("/admin/analytics/product-sales" + period + "&view=MEMBER_HISTORY", admin())).status, 403);
  assert.equal((await Order.findOne({ orderId: "OLD-TEAM" }).lean()).warehouseId, source);
  assert.equal(await Payment.countDocuments({ orderId: { $in: receipts.map(([orderId]) => orderId) } }), receipts.length);
  assert.equal(await AdminAudit.countDocuments({ action: "CHANGE_WAREHOUSE_STAFF", outcome: "COMPLETED" }), 2);
  await Warehouse.updateOne({ warehouseId: destination }, { $set: { teamGrants: { canViewWarehouseReports: true } } });
  assert.equal((await read(destination, leaderToken(second))).status, 403);
});

test("team search and export filters use current members while preserving access to team records", async () => {
  const team = "TM-00000000000000C4", otherTeam = "TM-00000000000000C5";
  const leader = await Employee.create({
    employeeId: "ROSTER-LEAD", name: "Roster leader", email: "roster-lead@test.invalid", password: "hash",
    permissions: { canGetAllOrders: true, canViewBills: true },
  });
  const credential = jwt.sign({ id: String(leader._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  await Warehouse.create({ warehouseId: team, name: "Roster test", teamLeader: leader._id, teamCashVerification: true,
    teamGrants: { ...defaultTeamGrants, canViewTeamOrderHistory: true },
    location: { latitude: 22.5, longitude: 88.3 } });
  const [current, departed] = await Promise.all([
    person("ROSTER-A", { name: "Current sales person", warehouseId: team }),
    person("ROSTER-B", { name: "Departed sales person", warehouseId: otherTeam }),
  ]);
  const [assigned, external] = await Promise.all([partner("Assigned driver"), partner("External driver")]);
  await DeliveryPartner.updateOne({ _id: assigned._id }, { $set: { warehouseId: team } });
  await DeliveryPartner.updateOne({ _id: external._id }, { $set: { warehouseId: otherTeam } });
  const store = await shop("ROSTER-STORE", departed, { currentAgentId: current.agentId });
  await rawOrder("TEAM-INVOICE", store, departed, { warehouseId: team, status: "CONFIRMED" });
  await rawOrder("TEAM-DRAFT", store, current, { warehouseId: team, status: "PLACED" });
  await Invoice.collection.insertOne({ orderId: "TEAM-INVOICE", invoiceNumber: "TEAM-INV-1", totalAmount: 100, invoiceDate: new Date() });
  await Payment.collection.insertOne({ orderId: "TEAM-INVOICE", agentId: departed.agentId, method: "CASH", amount: 10,
    createdAt: new Date(), collectedBy: { id: departed.agentId, role: "AGENT" }, verification: { status: "PENDING" } });

  const prefix = `/api/warehouses/${team}`;
  const read = (path, user = credential) => call(prefix + path, user);
  assert.equal((await read("/orders")).data.total, 2);
  assert.equal((await read("/orders?q=Current%20sales")).data.total, 1);
  assert.equal((await read("/orders?q=Departed%20sales")).data.total, 0);
  assert.equal((await read(`/orders?q=${departed.agentId}`)).data.total, 0);
  assert.equal((await read("/orders?q=TEAM-INVOICE")).data.total, 1);
  assert.equal((await read(`/orders?agentId=${departed.agentId}`, admin())).data.total, 1);
  assert.equal((await read("/bills")).data.total, 1);
  assert.equal((await read(`/bills?q=${departed.agentId}`)).data.total, 0);

  const invalidAgent = `agentId=${departed.agentId}`;
  for (const path of ["/orders", "/orders/export", "/orders/nearest", "/order-history", "/bills", "/bills/download", "/cash-payments", "/product-sales", "/stores"]) {
    assert.equal((await read(`${path}?${invalidAgent}`)).status, 400, path);
  }
  const bulk = await call(prefix + "/orders/bulk-confirmation/preview", credential, "POST",
    { allFiltered: true, filters: { agentId: departed.agentId } });
  assert.equal(bulk.status, 400);
  const sales = await read("/product-sales");
  assert.deepEqual(sales.data.agentOptions.map(agent => agent.agentId), [current.agentId]);
  const cash = await read("/cash-payments");
  assert.deepEqual(cash.data.agentOptions.map(agent => agent.agentId), [current.agentId]);
  assert.equal(cash.data.data[0].orderId, "TEAM-INVOICE");
  assert.deepEqual((await read("/delivery-partners")).data.partners.map(row => row.name), [assigned.name]);
  assert.deepEqual((await read("/staff?role=DELIVERY_PARTNER&search=External")).data.staff, []);
  assert.equal((await read("/staff?role=DELIVERY_PARTNER&view=eligible")).status, 403);
  assert.equal((await call("/admin/order-workspace/options?type=agent", credential)).status, 403);
  assert.equal((await read(`/orders?agentId=${departed.agentId}`, admin())).status, 200);
});

test("team member and India date filters apply to dashboard, records, collections and exports", async () => {
  const warehouseId = "TM-00000000000000F4", otherTeam = "TM-00000000000000F5";
  const leader = await Employee.create({ employeeId: "TEAM-FILTER", name: "Team filter lead", email: "team-filter@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(leader._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  await Warehouse.create({ warehouseId, name: "Filter team", teamLeader: leader._id, teamCashVerification: true,
    teamGrants: { canViewDashboardSummary: true, canGetAllOrders: true, canViewStores: true, canViewBills: true,
      canViewWarehouseReports: true, canManageTeamTargets: true, canViewDeliveryCodes: true } });
  const [a, b, outsider] = await Promise.all([person("FILTER-MEMBER-A", { warehouseId }), person("FILTER-MEMBER-B", { warehouseId }),
    person("FILTER-OUTSIDER", { warehouseId: otherTeam })]);
  const [driver, otherDriver] = await Promise.all([partner("Team filter driver"), partner("External filter driver")]);
  await DeliveryPartner.updateOne({ _id: driver._id }, { $set: { warehouseId } });
  await DeliveryPartner.updateOne({ _id: otherDriver._id }, { $set: { warehouseId: otherTeam } });
  const aStore = await shop("FILTER-STORE-A", a, { createdAt: new Date("2026-11-12T10:00:00Z") });
  const bStore = await shop("FILTER-STORE-B", b, { createdAt: new Date("2026-11-13T10:00:00Z") });
  const date = new Date("2026-11-12T10:00:00Z");
  const nextDay = new Date("2026-11-12T18:30:00Z");
  await rawOrder("VISIBLE-ORDER", aStore, a, { warehouseId, status: "ASSIGNED", createdAt: date, delivery: { partnerId: driver._id, assignedAt: date } });
  await rawOrder("OTHER-MEMBER", bStore, b, { warehouseId, status: "ASSIGNED", createdAt: date, delivery: { partnerId: driver._id, assignedAt: date } });
  await rawOrder("OUTSIDE-DATE", aStore, a, { warehouseId, status: "ASSIGNED", createdAt: nextDay, delivery: { partnerId: driver._id, assignedAt: nextDay } });
  await rawOrder("OUTSIDE-TEAM", aStore, outsider, { warehouseId: otherTeam, status: "ASSIGNED", createdAt: date });
  await Invoice.collection.insertMany([
    { orderId: "VISIBLE-ORDER", invoiceNumber: "BILL-VISIBLE", totalAmount: 100, invoiceDate: date },
    { orderId: "OUTSIDE-DATE", invoiceNumber: "BILL-LATER", totalAmount: 100, invoiceDate: nextDay },
  ]);
  await Payment.collection.insertMany([
    { orderId: "VISIBLE-ORDER", method: "CASH", amount: 15, agentId: a.agentId, createdAt: date, collectedBy: { id: a.agentId, role: "AGENT" }, verification: { status: "PENDING" } },
    { orderId: "OTHER-MEMBER", method: "CASH", amount: 25, agentId: b.agentId, createdAt: date, collectedBy: { id: b.agentId, role: "AGENT" }, verification: { status: "PENDING" } },
  ]);
  await Target.collection.insertMany([
    { name: "Target included", teamWorkspaceId: warehouseId, type: "ORDER", assignedAgentIds: [a.agentId], startDate: date, endDate: nextDay, targetValue: 2 },
    { name: "Target excluded", teamWorkspaceId: warehouseId, type: "ORDER", assignedAgentIds: [b.agentId], startDate: date, endDate: nextDay, targetValue: 2 },
  ]);
  const base = `/api/warehouses/${warehouseId}`;
  const dates = "&from=2026-11-12&to=2026-11-12";
  const filters = `?agentId=${a.agentId}${dates}`;
  const options = await call(base + "/team-filter-options", auth);
  assert.deepEqual(options.data.agents.map(row => row.agentId), [a.agentId, b.agentId]);
  assert.deepEqual(options.data.partners.map(row => row.id), [String(driver._id)]);
  const dashboard = (await call(base + "/dashboard" + filters, auth)).data;
  assert.equal(dashboard.orders[0].count, 1);
  assert.equal(dashboard.sales.orderValue, 100);
  assert.equal(dashboard.activity.buckets[0].orders, 1);
  assert.equal(dashboard.stores, 1);
  assert.equal((await call(base + "/product-sales" + filters, auth)).data.data.totals.orderValue, 100);
  assert.equal((await call(base + "/stores" + filters, auth)).data.total, 1);
  assert.equal((await call(base + "/bills" + filters, auth)).data.total, 1);
  const cash = (await call(base + "/cash-payments" + filters, auth)).data;
  assert.equal(cash.count, 1);
  assert.equal(cash.summary.pending.amount, 15);
  assert.deepEqual((await call(base + "/targets" + filters, auth)).data.targets.map(row => row.name), ["Target included"]);
  const deliveries = await call(base + "/orders" + filters + `&view=DELIVERIES&partnerId=${driver._id}`, auth);
  assert.deepEqual(deliveries.data.orders.map(row => row.orderId), ["VISIBLE-ORDER"]);
  assert.equal(deliveries.data.orders[0].partnerName, driver.name);
  const forCodes = `${filters}&partnerId=${driver._id}`;
  assert.deepEqual((await call(base + "/delivery-codes" + forCodes, auth)).data.orders.map(row => row.orderId), ["VISIBLE-ORDER"]);
  assert.equal((await call(base + "/delivery-codes/reveal-all", auth, "POST", { filters: { agentId: a.agentId }, confirmed: true, expectedCount: 1 })).status, 403);
  const csv = await fetch(origin + base + "/orders/export" + filters, { headers: { Authorization: `Bearer ${auth}` } });
  assert.equal(csv.status, 200);
  const text = await csv.text();
  assert.match(text, /VISIBLE-ORDER/);
  assert.doesNotMatch(text, /OTHER-MEMBER|OUTSIDE-DATE|OUTSIDE-TEAM/);
  assert.equal((await call(base + "/orders" + filters + `&partnerId=${otherDriver._id}`, auth)).status, 400);
  assert.equal((await call(base + "/dashboard?agentId=" + outsider.agentId + dates, auth)).status, 400);
});

test("office agent pickers default to active accounts while preserving inactive orders, bills and sales", async t => {
  process.env.WAREHOUSE_MANAGEMENT_ENABLED = "true";
  t.after(() => { delete process.env.WAREHOUSE_MANAGEMENT_ENABLED; });
  const warehouseId = "WH-0000000000000039", teamId = "TM-00000000000000D1", otherTeam = "TM-00000000000000D2";
  const leader = await Employee.create({ employeeId: "STATUS-LEADER", name: "Status lead", email: "status-lead@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(leader._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const grants = { canViewBills: true, canGetAllOrders: true, canViewWarehouseReports: true };
  await Warehouse.create([{ warehouseId, name: "Status warehouse" }, { warehouseId: teamId, name: "Status team", teamLeader: leader._id, teamGrants: grants },
    { warehouseId: otherTeam, name: "Other status team" }]);
  const [active, legacy, blocked, restricted, deactivated, deleted, pending, moved, foreign, localWarehouse, teamActive, teamBlocked] = await Promise.all([
    person("PICK-ACTIVE"), person("PICK-LEGACY"), person("PICK-BLOCKED", { accessStatus: "BLOCKED" }), person("PICK-RESTRICTED"),
    person("PICK-DEACTIVATED", { accessStatus: "DEACTIVATED" }), person("PICK-DELETED", { accessStatus: "DELETED" }),
    person("PICK-PENDING", { status: "PENDING" }), person("PICK-MOVED", { warehouseId: otherTeam, accessStatus: "BLOCKED" }),
    person("PICK-FOREIGN", { warehouseId: otherTeam, accessStatus: "BLOCKED" }), person("PICK-WH", { warehouseId, accessStatus: "DEACTIVATED" }),
    person("PICK-TEAM-ACTIVE", { warehouseId: teamId }), person("PICK-TEAM-BLOCKED", { warehouseId: teamId, accessStatus: "BLOCKED" }),
  ]);
  await Agent.collection.updateOne({ _id: legacy._id }, { $unset: { accessStatus: "" } });
  await Agent.collection.updateOne({ _id: restricted._id }, { $set: { accessStatus: "RESTRICTED" } });
  const store = await shop("PICK-STORE", active);
  const createdAt = new Date("2026-12-04T10:00:00Z");
  for (const [agent, scope] of [[active, null], [blocked, null], [restricted, null], [deactivated, null], [deleted, null], [moved, null], [moved, teamId], [teamBlocked, teamId], [foreign, otherTeam], [localWarehouse, warehouseId]]) {
    const orderId = `ORDER-${agent.agentId}-${scope || "MAIN"}`;
    await rawOrder(orderId, store, agent, { warehouseId: scope, status: "CONFIRMED", createdAt, paidAmount: 30, dueAmount: 70 });
    await Invoice.create({ orderId, invoiceNumber: orderId, totalAmount: 100, invoiceDate: createdAt });
  }

  const root = "/admin", team = `/api/warehouses/${teamId}`, named = `/api/warehouses/${warehouseId}`;
  const credentials = admin();
  const values = result => {
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data.options.map(option => option.value).sort();
  };
  const ids = (...agents) => agents.map(agent => agent.agentId).sort();
  for (const path of ["/order-workspace/options", "/bills/options"]) {
    const options = root + path + "?type=agent";
    assert.deepEqual(values(await call(options + `&selected=${blocked.agentId}`, credentials)), ids(active, legacy));
    assert.deepEqual(values(await call(options + "&agentStatus=BLOCKED", credentials)), ids(blocked, moved));
    assert.deepEqual(values(await call(options + "&agentStatus=RESTRICTED", credentials)), ids(restricted));
    assert.deepEqual(values(await call(options + "&agentStatus=DEACTIVATED", credentials)), ids(deactivated));
    assert.deepEqual(values(await call(options + "&agentStatus=ALL", credentials)), ids(active, legacy, blocked, restricted, deactivated, pending, moved));
    assert.equal((await call(options + "&agentStatus=UNSUPPORTED", credentials)).status, 400);
  }
  assert.deepEqual(values(await call(root + "/delivery-codes/options?type=agent", credentials)), ids(active));
  assert.deepEqual(values(await call(root + "/delivery-codes/options?type=agent&agentStatus=BLOCKED", credentials)), ids(blocked, moved));
  for (const path of ["/orders/options", "/bills/options"]) {
    const options = team + path + "?type=agent";
    assert.deepEqual(values(await call(options, auth)), ids(teamActive));
    assert.deepEqual(values(await call(options + `&agentStatus=BLOCKED&selected=${moved.agentId}`, auth)), ids(teamBlocked));
    assert.equal((await call(`/api/warehouses/${otherTeam}` + path + "?type=agent&agentStatus=ALL", auth)).status, 404);
    assert.deepEqual(values(await call(named + path + "?type=agent&agentStatus=DEACTIVATED", credentials)), ids(localWarehouse));
    assert.equal((await call(named + path + "?type=store", credentials)).status, 400);
  }
  const roster = await call(team + "/team-filter-options", auth);
  assert.deepEqual(roster.data.agents.map(agent => [agent.agentId, agent.agentStatus]), [
    [teamActive.agentId, "ACTIVE"], [teamBlocked.agentId, "BLOCKED"],
  ]);

  const date = "from=2026-12-04&to=2026-12-04";
  const sales = await call(root + "/analytics/product-sales?" + date + "&agentStatus=ACTIVE", credentials);
  assert.equal(sales.data.data.totals.orderValue, 600);
  assert.equal(sales.data.agentOptions.find(agent => agent.agentId === restricted.agentId).agentStatus, "RESTRICTED");
  assert.equal(sales.data.agentOptions.find(agent => agent.agentId === foreign.agentId), undefined);
  const teamSales = await call(team + "/product-sales?" + date, auth);
  assert.equal(teamSales.data.data.totals.orderValue, 200);
  assert.deepEqual(teamSales.data.agentOptions.map(agent => agent.agentId), [teamActive.agentId, teamBlocked.agentId]);
  assert.equal((await call(root + "/order-workspace?agentStatus=ACTIVE", credentials)).data.total, 6);
  const bills = (await call(root + "/bills?agentStatus=ACTIVE", credentials)).data;
  assert.equal(bills.total, 6);
  assert.equal(bills.summary.dueAmount, 420);
  for (const endpoint of ["/order-workspace", "/bills"]) {
    assert.equal((await call(root + endpoint + "?agentId=" + blocked.agentId, credentials)).data.total, 1);
  }
  assert.equal(await Order.countDocuments(), 10);
  assert.equal(await Invoice.countDocuments(), 10);
});

test("team delivery code reads and downloads apply India placement dates, current membership and saved order scope", async () => {
  const warehouseId = "TM-00000000000000D8", otherTeam = "TM-00000000000000D9";
  const leader = await Employee.create({ employeeId: "TEAM-CODES", name: "Code lead", email: "team-codes@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(leader._id), employeeId: leader.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const grants = { canGetAllOrders: true, canViewDeliveryCodes: true, canBulkRevealDeliveryCodes: true };
  await Warehouse.create([{ warehouseId, name: "Code team", teamLeader: leader._id, teamGrants: grants },
    { warehouseId: otherTeam, name: "Other code team" }]);
  const [a, b, moved] = await Promise.all(["CODES-A", "CODES-B", "CODES-MOVED"].map(code => person(code, { warehouseId })));
  const [aStore, bStore, movedStore] = await Promise.all([
    shop("CODES-A-S", a, { deliveryCode: "010011" }),
    shop("CODES-B-S", b, { deliveryCode: "020022" }),
    shop("CODES-MOVED-S", moved, { deliveryCode: "030033" }),
  ]);
  const createdAt = new Date("2026-11-11T18:30:00Z");
  const order = { warehouseId, status: "ASSIGNED", createdAt };
  await rawOrder("CODES-SELECTED", aStore, a, order);
  await rawOrder("CODES-SECOND-AGENT", bStore, b, order);
  await rawOrder("CODES-LATER", aStore, a, { ...order, createdAt: new Date("2026-11-12T18:30:00Z") });
  await rawOrder("CODES-MOVED-AGENT", movedStore, moved, order);
  await rawOrder("CODES-FOREIGN", aStore, a, { ...order, warehouseId: otherTeam });
  await rawOrder("CODES-DELIVERED", aStore, a, { ...order, status: "DELIVERED" });
  await Agent.updateOne({ _id: moved._id }, { $set: { warehouseId: otherTeam } });

  const base = `/api/warehouses/${warehouseId}/delivery-codes`;
  const dates = { from: "2026-11-12", to: "2026-11-12" };
  const list = ({ user = auth, ...query } = {}) => call(`${base}?${new URLSearchParams(query)}`, user);
  const reveal = (orderId, user = auth) => call(`${base}/${orderId}/reveal`, user, "POST");
  const ids = result => result.data.orders.map(row => row.orderId).sort();
  const filters = { ...dates, agentId: a.agentId };
  assert.deepEqual(ids(await list(dates)), ["CODES-SECOND-AGENT", "CODES-SELECTED"]);
  const selected = await list({ ...filters, dateBasis: "CONFIRMED", view: "DELIVERIES" });
  assert.deepEqual(ids(selected), ["CODES-SELECTED"]);
  assert.equal(selected.data.orders[0].createdAt, createdAt.toISOString());
  assert.equal(Object.hasOwn(selected.data.orders[0], "deliveryCode"), false);
  assert.equal((await list({ ...dates, agentId: moved.agentId })).status, 400);
  assert.equal((await list({ ...dates, from: "2026-11-13" })).status, 400);
  assert.deepEqual(ids(await list({ ...dates, user: admin() })), ["CODES-MOVED-AGENT", "CODES-SECOND-AGENT", "CODES-SELECTED"]);
  assert.deepEqual((await call(base + "/options?type=store&selected=CODES-MOVED-S", auth)).data.options.map(row => row.value).sort(), [aStore.consumerId, bStore.consumerId]);
  assert.equal((await reveal("CODES-SELECTED")).data.deliveryCode, "010011");
  assert.equal((await reveal("CODES-DELIVERED")).status, 409);
  assert.equal((await reveal("CODES-MOVED-AGENT")).status, 404);
  assert.equal((await reveal("CODES-FOREIGN")).status, 404);
  const history = { ...filters, view: "MEMBER_HISTORY" };
  assert.equal((await list(history)).status, 403);
  await Warehouse.updateOne({ warehouseId }, { $set: { "teamGrants.canViewTeamOrderHistory": true } });
  assert.deepEqual(ids(await list(history)), ["CODES-FOREIGN", "CODES-SELECTED"]);
  assert.equal((await call(base + "/CODES-FOREIGN/reveal?view=MEMBER_HISTORY", auth, "POST")).data.deliveryCode, "010011");
  assert.equal((await call(base + "/CODES-DELIVERED/reveal?view=MEMBER_HISTORY", auth, "POST")).status, 409);
  assert.equal((await call(base + "/CODES-MOVED-AGENT/reveal?view=MEMBER_HISTORY", auth, "POST")).status, 404);
  assert.equal((await call(`/api/warehouses/${otherTeam}/delivery-codes`, auth)).status, 404);
  assert.equal((await reveal("CODES-MOVED-AGENT", admin())).data.deliveryCode, "030033");

  const bulk = await call(base + "/reveal-all", auth, "POST", { filters: dates, confirmed: true, expectedCount: 2 });
  assert.deepEqual(bulk.data.codes.map(row => row.orderId).sort(), ["CODES-SECOND-AGENT", "CODES-SELECTED"]);
  const download = (format, unmasked) => fetch(origin + base + "/export", { method: "POST",
    headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify({ filters, format, unmasked, confirmed: true, expectedCount: 1 }) });
  assert.equal((await download("xlsx", true)).status, 403);
  const masked = await download("xlsx", false);
  assert.equal(masked.status, 200);
  assert.equal(masked.headers.get("x-delivery-code-count"), "1");
  const strings = workbookParts(await masked.arrayBuffer()).get("xl/sharedStrings.xml");
  assert.match(strings, /CODES-SELECTED/);
  assert.match(strings, /12 Nov 2026/);
  assert.match(strings, /Masked/);
  assert.doesNotMatch(strings, /CODES-(SECOND-AGENT|LATER|MOVED-AGENT|FOREIGN|DELIVERED)|010011|020022|030033/);
  await Warehouse.updateOne({ warehouseId }, { $set: { "teamGrants.canExportUnmaskedDeliveryCodes": true } });
  const pdf = await download("pdf", true);
  assert.equal(pdf.status, 200);
  const task = invoicePdf(await pdf.arrayBuffer());
  try {
    const document = await task.promise;
    const text = (await (await document.getPage(1)).getTextContent()).items.map(item => item.str).join(" ");
    for (const expected of ["CODES-SELECTED", "010011", "12 Nov 2026", "Placed date (IST)"]) assert(text.includes(expected), text);
    assert.doesNotMatch(text, /CODES-(SECOND-AGENT|LATER|MOVED-AGENT|FOREIGN|DELIVERED)|020022|030033/);
  } finally { await task.destroy(); }
  const audits = await AdminAudit.find({ "actor.id": leader.employeeId }).lean();
  assert.equal(audits.filter(row => row.action === "EXPORT_DELIVERY_CODES" && row.details.warehouseId === warehouseId && row.details.count === 1).length, 2);
  assert.doesNotMatch(JSON.stringify(audits), /010011|020022|030033/);
  await Warehouse.updateOne({ warehouseId }, { $set: { "teamGrants.canViewDeliveryCodes": false } });
  assert.equal((await list()).status, 403);
  assert.equal((await reveal("CODES-SELECTED")).status, 403);
  assert.equal((await download("xlsx", false)).status, 403);
});

test("team member cash history uses collection dates and stays read-only outside the current workspace", async () => {
  const warehouseId = "TM-00000000000002A1";
  const leader = await Employee.create({ employeeId: "HISTCASH-E", name: "Lead", email: "histcash@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(leader._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  await Warehouse.create({ warehouseId, name: "Cash team", teamLeader: leader._id, teamCashVerification: true });
  const a = await person("HISTCASH-A", { warehouseId }), outsider = await person("HISTCASH-B");
  const store = await shop("HISTCASH-S", a);
  const date = new Date("2026-11-12T05:00:00Z");
  const entries = [
    ["CASH-TEAM", a, warehouseId, date],
    ["CASH-EARLIER", a, null, date],
    ["CASH-OTHER", outsider, null, date],
    ["CASH-WAREHOUSE", a, "WH-00000000000002A2", date],
    ["CASH-NEXT-DAY", a, null, new Date("2026-11-13T05:00:00Z")],
  ];
  for (const [orderId, agent, workspace, createdAt] of entries) {
    await rawOrder(orderId, store, agent, { warehouseId: workspace, createdAt });
    await Payment.create({ orderId, agentId: agent.agentId, consumerId: store.consumerId, method: "CASH", amount: 10, createdAt,
      collectedBy: { id: agent.agentId, role: "AGENT" }, verification: { status: "PENDING" } });
  }
  const path = `/api/warehouses/${warehouseId}/cash-payments`;
  const dates = "?from=2026-11-12&to=2026-11-12";
  const read = query => call(path + dates + query, auth);
  assert.equal((await read("&view=MEMBER_HISTORY")).status, 403);
  assert.deepEqual((await read("")).data.data.map(row => row.orderId), ["CASH-TEAM"]);
  await Warehouse.updateOne({ warehouseId }, { $set: { teamGrants: { canViewTeamOrderHistory: true } } });
  const history = (await read("&view=MEMBER_HISTORY")).data;
  assert.deepEqual(history.data.map(row => row.orderId).sort(), ["CASH-EARLIER", "CASH-TEAM"]);
  assert.equal(history.summary.pending.amount, 20);
  const paymentId = history.data.find(row => row.orderId === "CASH-EARLIER").id;
  assert.equal((await call(`${path}/${paymentId}?view=MEMBER_HISTORY`, auth)).status, 200);
  assert.equal((await call(`${path}/${paymentId}/approve`, auth, "POST", {})).status, 404);
  assert.equal((await Payment.findById(paymentId)).verification.status, "PENDING");
});

test("Main dispatch can assign team delivery partners without exposing direct-agent orders to the team leader", async () => {
  const warehouseId = "TM-00000000000002B1";
  const leader = await Employee.create({ employeeId: "SHARE-E", name: "Lead", email: "share@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(leader._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  await Warehouse.create({ warehouseId, name: "Dispatch team", teamLeader: leader._id, teamGrants: { canViewTeamOrderHistory: true } });
  const a = await person("SHARE-DIRECT");
  const photoUrl = "https://res.cloudinary.com/demo/image/upload/v1/shared-store.jpg";
  const store = await shop("SHARE-STORE", a, {
    image: { url: " " + photoUrl.replace("https:", "http:") + " ", publicId: "shared-private-id" },
  });
  const driver = await partner("SHARE-TEAM-DRIVER");
  const warehouseDriver = await partner("SHARE-WAREHOUSE-DRIVER");
  await DeliveryPartner.updateOne({ _id: driver._id }, { $set: { warehouseId } });
  await DeliveryPartner.updateOne({ _id: warehouseDriver._id }, { $set: { warehouseId: "WH-00000000000002B2" } });
  const map = partnerId => call("/admin/dispatch-mappings", admin(), "PUT", { agentId: a.agentId, partnerId, enabled: true });
  assert.equal((await map(warehouseDriver.id)).status, 400);
  assert.equal((await map(driver.id)).status, 200);
  await rawOrder("SHARE-AUTO", store, a, { status: "PLACED" });
  const confirmed = await call("/agent/orders/SHARE-AUTO/confirm", admin(), "PUT", {});
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.assignment.partnerId, driver.id);
  await waitForStoreRelease(store.consumerId);
  await rawOrder("SHARE-MANUAL", store, a, { status: "CONFIRMED" });
  assert.equal((await call("/agent/orders/SHARE-MANUAL/assign", admin(), "PUT", { partnerId: warehouseDriver.id })).status, 404);
  await waitForStoreRelease(store.consumerId);
  const assigned = await call("/agent/orders/SHARE-MANUAL/assign", admin(), "PUT", { partnerId: driver.id });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  const delivered = await call("/delivery-partner/orders?view=mobile-planning", partnerToken(driver));
  assert.deepEqual(delivered.data.data.map(row => row.orderId).sort(), ["SHARE-AUTO", "SHARE-MANUAL"]);
  assert.equal((await call(`/api/warehouses/${warehouseId}/order-history`, auth)).data.total, 0);
  assert.equal(await Order.countDocuments({ agentId: a.agentId, warehouseId: null, "delivery.partnerId": driver._id }), 2);
  const photoOnly = { image: { url: photoUrl } };
  for (const row of delivered.data.data) {
    assert.deepEqual(row.store, photoOnly);
    assert.equal(row.storePhotoUrl, photoUrl);
  }
  const legacy = await call("/delivery-partner/orders", partnerToken(driver));
  assert.equal(legacy.data.data.length, 2);
  for (const row of legacy.data.data) assert.deepEqual(row.store, photoOnly);
  assert.doesNotMatch(JSON.stringify(delivered.data), /shared-private-id|deliveryCode/);
  const detailRoute = "/delivery-partner/orders?view=mobile-planning&orderId=SHARE-MANUAL";
  assert.deepEqual((await call(detailRoute, partnerToken(driver))).data.data[0].store, photoOnly);
  const replacement = await partner("SHARE-NEW-DRIVER");
  await Order.updateOne({ orderId: "SHARE-MANUAL" }, { $set: { "delivery.partnerId": replacement._id } });
  assert.deepEqual((await call(detailRoute, partnerToken(driver))).data.data, []);
  assert.equal((await call(detailRoute, partnerToken(replacement))).data.data[0].store.image.url, photoUrl);
  await Order.updateOne({ orderId: "SHARE-AUTO" }, { $set: { status: "DELIVERED" } });
  const history = await call("/delivery-partner/history?orderId=SHARE-AUTO", partnerToken(driver));
  assert.equal(history.data.data.deliveredOrders[0].store, null);
  assert.equal(history.data.data.deliveredOrders[0].storePhotoUrl, undefined);
  const otherStore = await shop("SHARE-UNRELATED", a, { image: { url: "https://example.invalid/private.jpg" } });
  await rawOrder("SHARE-MISMATCH", store, a, { store: otherStore._id, status: "ASSIGNED", delivery: { partnerId: driver._id } });
  const mismatch = await call("/delivery-partner/orders?view=mobile-planning&orderId=SHARE-MISMATCH", partnerToken(driver));
  assert.equal(mismatch.data.data[0].store, null);
  assert.equal(mismatch.data.data[0].storePhotoUrl, undefined);
});

test("team location monitoring is opt-in and only shows retained fixes for the current team roster", async () => {
  const warehouseId = "TM-00000000000000F6", otherTeam = "TM-00000000000000F7";
  const leader = await Employee.create({ employeeId: "LOCATION-LEAD", name: "Location lead", email: "locations@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: String(leader._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  await Warehouse.create([{ warehouseId, name: "Location team", teamLeader: leader._id }, { warehouseId: otherTeam, name: "Unrelated" }]);
  const [live, stale, closed, departed, moved, blocked, expired] = await Promise.all([
    person("LOC-LIVE", { warehouseId }), person("LOC-STALE", { warehouseId }), person("LOC-CLOSED", { warehouseId }),
    person("LOC-DEPARTED", { warehouseId: otherTeam }), person("LOC-MOVED", { warehouseId }),
    person("LOC-BLOCKED", { warehouseId, accessStatus: "BLOCKED" }), person("LOC-EXPIRED", { warehouseId }),
  ]);
  const driver = await partner("Location delivery partner");
  await DeliveryPartner.updateOne({ _id: driver._id }, { $set: { warehouseId } });
  const now = Date.now(), recent = new Date(now - 60_000), old = new Date(now - 7_200_000);
  for (const [agent, scope, open, capturedAt] of [
    [live, warehouseId, true, recent], [stale, warehouseId, true, old], [closed, warehouseId, false, recent],
    [departed, warehouseId, true, recent], [moved, otherTeam, true, recent],
    [blocked, warehouseId, true, recent], [expired, warehouseId, true, old],
  ]) {
    const shift = await AgentDuty.create({ agentId: agent.agentId, warehouseId: scope, open, startedAt: old, ...(open ? {} : { endedAt: new Date(now) }), deviceId: id() });
    await AgentDutyPosition.create({ shiftId: shift._id, latitude: 22.51, longitude: 88.31, accuracy: 20, capturedAt,
      expiresAt: new Date(now + (agent === expired ? -1000 : 86_400_000)) });
  }
  const url = `/api/warehouses/${warehouseId}/team-locations`;
  assert.equal((await call(url, auth)).status, 403);
  await Warehouse.updateOne({ warehouseId }, { $set: { teamGrants: { canTrackAgentLocations: true } } });
  const result = await call(url, auth);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const rows = new Map(result.data.members.map(row => [row.id, row]));
  assert.equal(rows.get(live.agentId).locationState, "LIVE");
  const track = url + "/AGENT/" + rows.get(live.agentId).shiftId + "/track";
  assert.equal((await call(track, auth)).data.points.length, 1);
  assert.equal((await call(track.replace("/AGENT/", "/DELIVERY_PARTNER/"), auth)).status, 403);
  assert.equal((await call(track, admin())).status, 200);
  const hidden = await AgentDuty.findOne({ agentId: departed.agentId });
  assert.equal((await call(url + "/AGENT/" + hidden.id + "/track", auth)).status, 404);
  assert.equal(rows.get(stale.agentId).locationState, "LAST_KNOWN");
  assert.equal(rows.get(closed.agentId).availability, "OFF_DUTY");
  assert.equal(rows.get(closed.agentId).locationState, "LAST_KNOWN");
  for (const agent of [moved, blocked, expired]) assert.equal(rows.get(agent.agentId).lastLocation, null);
  assert.equal(rows.has(departed.agentId), false);
  assert.equal(rows.get(String(driver._id)).locationState, "NOT_TRACKED");
  assert.equal((await call(`/api/warehouses/${otherTeam}/team-locations`, auth)).status, 404);
  assert.equal((await call(`/api/warehouses/${warehouseId}/agent-duty`, auth)).status, 403);
  await Warehouse.updateOne({ warehouseId }, { $set: { teamGrants: {} } });
  assert.equal((await call(track, auth)).status, 403);
  assert.equal((await call(url, auth)).status, 403);
});

test("team sales targets use verified team receipts and can be edited or removed with an audit trail", async () => {
  const workspace = "TM-00000000000000B1", otherWorkspace = "TM-00000000000000B2";
  const a = await person("GOAL-A", { warehouseId: workspace });
  const b = await person("GOAL-ZERO", { warehouseId: workspace });
  const other = await person("GOAL-B", { warehouseId: otherWorkspace });
  const store = await shop("GOAL-STORE", a);
  const employee = await Employee.create({ employeeId: "GOAL-LEAD", name: "Lead", email: "goal-lead@test.invalid", password: "hash" });
  const office = await Employee.create({ employeeId: "GOAL-OFFICE", name: "Office", email: "goal-office@test.invalid", password: "hash", permissions: { canSetTargets: true } });
  await Warehouse.create([{ warehouseId: workspace, name: "Goal team", teamLeader: employee._id }, { warehouseId: otherWorkspace, name: "Another team" }]);
  const login = user => jwt.sign({ id: String(user._id), employeeId: user.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const auth = login(employee), base = `/api/warehouses/${workspace}/targets`;
  const command = { name: "New sales goal", type: "SALES", targetValue: 150.50, period: "DAILY" };
  assert.equal((await call(base, auth, "POST", { ...command, agentId: other.agentId, requestId: id() })).status, 400);
  const saved = await call(base, auth, "POST", { ...command, requestId: id() });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const targetId = saved.data.target._id, url = `${base}/${targetId}`;
  const now = new Date();
  for (const [key, warehouseId, status] of [["OWN", workspace, "DELIVERED"], ["OTHER", otherWorkspace, "DELIVERED"], ["CANCEL", workspace, "CANCELLED"]]) {
    const orderId = `GOAL-${key}`;
    await rawOrder(orderId, store, a, { warehouseId, status, createdAt: now });
    await Payment.collection.insertOne({ orderId, agentId: a.agentId, amount: 100, method: "RAZORPAY", createdAt: now });
  }
  await Payment.collection.insertOne({ orderId: "GOAL-OWN", agentId: a.agentId, amount: 50, method: "CASH", createdAt: now, verification: { status: "PENDING" } });
  const today = "/targets/agent/today-target";
  assert.equal((await call(today, token(a))).data.targets, undefined);
  assert.equal((await call(today + "?includeTeamSales=true", token(other))).data.targets, undefined);
  const read = () => call(today + "?includeTeamSales=true", token(a));
  assert.equal((await read()).data.progress[0].achievedValue, 100);
  const progress = async (query = "") => (await call(base + query, auth)).data.targets[0];
  const before = await progress("?page=1");
  assert.deepEqual(before.progress, {
    goalValue: 301, achievedValue: 100, remainingValue: 201, achievementPercent: 33.22, completedAgents: 0,
  });
  assert.equal(before.agentProgress.find(row => row.agentId === b.agentId).remainingValue, 150.50);
  assert.equal((await progress(`?agentId=${a.agentId}`)).progress.remainingValue, 50.50);
  assert.equal((await call(base + "?page=1&page=2", auth)).status, 400);
  const edit = { name: "Revised sales goal", targetValue: 85.25, expectedRevision: 0, requestId: id() };
  assert.equal((await call(`/api/warehouses/${otherWorkspace}/targets/${targetId}`, auth, "PATCH", edit)).status, 404);
  assert.equal((await call(base, login(office))).status, 404);
  assert.equal((await call(`/targets/admin/${targetId}`, login(office), "PATCH", edit)).status, 404);
  assert.equal((await call(url, auth, "PATCH", edit)).status, 200);
  assert.equal((await call(url, auth, "PATCH", { ...edit, requestId: id() })).status, 409);
  assert.equal((await read()).data.progress[0].isCompleted, true);
  const lowered = await progress();
  assert.deepEqual(lowered.progress, {
    goalValue: 170.50, achievedValue: 100, remainingValue: 85.25, achievementPercent: 50, completedAgents: 1,
  });
  assert.equal(lowered.agentProgress.find(row => row.agentId === a.agentId).achievementPercent, 117.30);
  const raised = await call(url, auth, "PATCH", { ...edit, targetValue: 125, expectedRevision: 1, requestId: id() });
  assert.equal(raised.status, 200);
  assert.equal((await read()).data.progress[0].isCompleted, false);
  assert.equal((await progress()).progress.remainingValue, 150);
  assert.equal(await AgentIncentiveLedger.countDocuments(), 0);
  await Warehouse.updateOne({ warehouseId: workspace }, { $set: { teamGrants: { canManageTeamTargets: false } } });
  assert.equal((await call(url, auth, "PATCH", { ...edit, expectedRevision: 2, requestId: id() })).status, 403);
  assert.equal((await call(url, auth, "DELETE", { expectedRevision: 2, requestId: id() })).status, 403);
  await Warehouse.updateOne({ warehouseId: workspace }, { $set: { teamGrants: { canManageTeamTargets: true } } });
  assert.equal((await call(url, auth, "DELETE", { expectedRevision: 2, requestId: id() })).status, 200);
  assert.equal((await call(base, auth)).data.targets.length, 0);
  assert.equal((await read()).data.targets, undefined);
  assert.ok((await Target.findById(targetId)).teamDeletedAt);
  const auditScope = { action: { $in: ["UPDATE_TEAM_TARGET", "DELETE_TEAM_TARGET"] }, "actor.id": employee.employeeId };
  assert.equal(await AdminAudit.countDocuments({ ...auditScope, outcome: "COMPLETED" }), 3);
  assert.equal(await AdminAudit.countDocuments({ ...auditScope, outcome: "REFUSED" }), 1);
});

test("closed sales goals keep their own receipt cutoff and raising other team goals preserves completion history", async () => {
  const workspace = "TM-00000000000000B3", otherWorkspace = "TM-00000000000000B4";
  const a = await person("GOAL-HIST", { warehouseId: workspace });
  const shopA = await shop("GOAL-HIST-S", a);
  const user = await Employee.create({ employeeId: "GOAL-HIST-LEAD", name: "History lead", email: "history-goal@test.invalid", password: "hash" });
  await Warehouse.create({ warehouseId: workspace, name: "History goals", teamLeader: user._id });
  const auth = jwt.sign({ id: String(user._id), role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const base = `/api/warehouses/${workspace}/targets`;
  const early = new Date("2026-11-12T08:00:00Z"), start = new Date("2026-11-12T09:00:00Z");
  const middle = new Date("2026-11-12T10:00:00Z"), late = new Date("2026-11-12T11:00:00Z");
  const setup = { teamWorkspaceId: workspace, assignedAgentIds: [a.agentId], rewardAmount: 0, period: "DAILY" };
  const [first, second, foreign] = await Target.create([
    { ...setup, type: "SALES", name: "Early window", targetValue: 100, startDate: early, endDate: middle, isActive: false },
    { ...setup, type: "SALES", name: "Later window", targetValue: 100, startDate: start, endDate: late, isActive: false },
    { ...setup, teamWorkspaceId: otherWorkspace, type: "SALES", name: "Other team", targetValue: 100, startDate: start, endDate: late },
  ]);
  await rawOrder("TARGET-BOUNDARY", shopA, a, { warehouseId: workspace, createdAt: start });
  await Payment.collection.insertMany([
    { orderId: "TARGET-BOUNDARY", agentId: a.agentId, amount: 25, method: "RAZORPAY", createdAt: start },
    { orderId: "TARGET-BOUNDARY", agentId: a.agentId, amount: 35, method: "RAZORPAY", createdAt: middle },
    { orderId: "TARGET-BOUNDARY", agentId: a.agentId, amount: 40, method: "RAZORPAY", createdAt: late },
  ]);
  const history = (await call(base + "?from=2026-11-12&to=2026-11-12&page=1", auth)).data.targets;
  assert.deepEqual(history.map(row => [row.name, row.progress.achievedValue, row.editable]).sort(), [
    ["Early window", 25, false], ["Later window", 60, false],
  ]);
  const edit = { expectedRevision: 0, name: "Edit attempt", targetValue: 105, requestId: id() };
  assert.equal((await call(`${base}/${second.id}`, auth, "PATCH", edit)).status, 409);
  assert.equal((await call(`${base}/${foreign.id}`, auth, "DELETE", { expectedRevision: 0, requestId: id() })).status, 404);
  assert.equal((await Target.findById(foreign.id)).isActive, true);

  const saved = await call(base, auth, "POST", { ...setup, type: "ORDER", name: "Units goal", targetValue: 5, requestId: id() });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const targetId = saved.data.target._id;
  const original = await AgentTargetProgress.create({ targetId, agentId: a.agentId, type: "ORDER", achievedValue: 8, isCompleted: true });
  assert.equal((await call(`${base}/${targetId}`, auth, "PATCH",
    { ...edit, name: "Raised units goal", targetValue: 12, requestId: id() })).status, 200);
  const active = (await call(base, auth)).data.targets.find(record => record._id === targetId);
  assert.equal(active.progress.remainingValue, 4);
  assert.equal(active.progress.completedAgents, 0);
  const mobile = (await call("/targets/agent/today-target", token(a))).data.progress.find(row => row.targetId === targetId);
  assert.equal(mobile.isCompleted, false);
  assert.equal((await AgentTargetProgress.findById(original._id)).isCompleted, true);
  assert.equal(await AgentIncentiveLedger.countDocuments(), 0);
  assert.equal((await Target.findById(first.id)).targetValue, 100);
});

test("phone rate alerts use the authenticated recipient and omit private rates from the lock screen", async () => {
  const { notifyAgentRates } = await import("../services/rateNotification.service.js");
  const { deliverMobilePush } = await import("../services/mobilePush.service.js");
  const agent = await person("PUSH-A");
  await person("PUSH-B");
  const device = { token: "ExpoPushToken[abcdefghijk123]" };
  const auth = jwt.sign({ role: "AGENT", id: String(agent._id), agentId: agent.agentId }, process.env.JWT_SECRET, { expiresIn: "1h" });
  assert.equal((await call("/api/notifications/device", admin(), "PUT", device)).status, 403);
  assert.equal((await call("/api/notifications/device", auth, "PUT", device)).status, 204);
  await notifyAgentRates("Private pricing details", null, agent.agentId);
  const notes = await Notification.find().select("+pushAt").lean();
  assert.equal(notes.length, 1);
  assert.ok(notes[0].pushAt);
  let calls = 0;
  const mock = async (_, request) => {
    calls++;
    const [message] = JSON.parse(request.body);
    assert.equal(message.to, device.token);
    assert.equal(message.title, "Catalogue rates updated");
    assert.ok(!message.body.includes("Private"));
    return { ok: true, json: async () => ({ data: [{ status: "ok" }] }) };
  };
  await deliverMobilePush(notes[0], mock);
  await Agent.updateOne({ _id: agent._id }, { $inc: { sessionVersion: 1 } });
  await deliverMobilePush(notes[0], mock);
  assert.equal(calls, 1);
});

test("team leaders are scoped to their team across catalogue pricing, stock, orders, bills and cash", async t => {
  const storage = storageFixture();
  t.after(() => storage.restore());
  const a = await person("TEAM-A"), b = await person("TEAM-B"), mainAgent = await person("TEAM-MAIN");
  const s = await shop("TEAM-STORE", a);
  const mainShop = await shop("TEAM-MAIN-STORE", mainAgent);
  const leader = await Employee.create({ employeeId: "TEAM-LEAD", name: "Leader", email: "leader@test.invalid", password: "hash",
    permissions: { canGetAllOrders: true, canAssignLocations: true, canManageProducts: true } });
  const other = await Employee.create({ employeeId: "TEAM-OTHER", name: "Other leader", email: "otherleader@test.invalid", password: "hash" });
  const login = employee => jwt.sign({ id: String(employee._id), employeeId: employee.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const create = (employee, suffix) => call("/api/warehouses/teams", admin(), "POST", { name: "Team " + suffix, leaderId: String(employee._id), verifyCash: false, requestId: id() });
  assert.equal((await call("/api/warehouses/teams", login(leader), "POST", {})).status, 403);
  const one = await create(leader, "One"), two = await create(other, "Two");
  assert.equal(one.status, 200, JSON.stringify(one.data));
  assert.equal(two.status, 200, JSON.stringify(two.data));
  const first = "/api/warehouses/" + one.data.warehouseId, second = "/api/warehouses/" + two.data.warehouseId, auth = login(leader);
  assert.equal((await call("/admin/order-workspace", auth)).status, 403);
  assert.equal((await call(second + "/orders", auth)).status, 404);
  assert.equal((await call(first + "/cash-payments", auth)).status, 403);
  const assign = (url, role, member) => call(url + "/staff/" + role + "/" + member._id, admin(), "PUT", { assigned: true, expectedRevision: 0, requestId: id(), permissions: {} });
  assert.equal((await assign(first, "AGENT", a)).status, 200);
  assert.equal((await assign(second, "AGENT", b)).status, 200);
  await Employee.updateOne({ _id: leader._id }, { $set: { "permissions.canAssignLocations": true } });
  const coverage = { agentId: a.agentId, state: "West Bengal", city: "Kolkata", pincodes: ["700001"] };
  assert.equal((await call("/agent/store/assign-location", auth, "POST", coverage)).status, 403);
  const driver = await partner("TEAM-DRIVER");
  assert.equal((await assign(first, "DELIVERY_PARTNER", driver)).status, 200);
  const product = await Product.create({ name: "Team spice", title: "Small", sku: "TEAM-01", category: "Whole Spices",
    uom: "packet", price: 10, retailerPrice: 10, minOrderQty: 2, stock: 30, blockedStoreTypes: ["HORECA"],
    images: { front: { url: "f", publicId: "f" }, back: { url: "b", publicId: "b" } } });
  const productId = String(product._id);
  assert.equal((await call(first + "/inventory/preview", auth, "POST", {})).status, 403);
  const preview = await call(first + "/inventory/preview", admin(), "POST", { productId, kind: "ALLOCATE", quantity: 12, reason: "Test allocation" });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const allocation = await call(first + "/inventory/confirm", admin(), "POST", { requestId: id(), confirmationToken: preview.data.confirmationToken });
  assert.equal(allocation.status, 200, JSON.stringify(allocation.data));
  const rate = (agentId, prices) => call(first + "/rates/" + productId, auth, "PUT", { agentId, prices, requestId: id() });
  assert.equal((await rate("", { retailerPrice: 14, wholesalerPrice: 11 })).status, 200);
  assert.equal((await rate(a.agentId, { retailerPrice: 16 })).status, 200);
  assert.equal((await rate(b.agentId, { retailerPrice: 1 })).status, 404);
  assert.equal((await rate("", { horecaPrice: 1 })).status, 400);
  assert.equal(await Notification.countDocuments({ recipientId: a._id, title: "Catalogue rates updated" }), 2);
  assert.equal(await Notification.countDocuments({ recipientId: { $in: [mainAgent._id, b._id] }, title: "Catalogue rates updated" }), 0);
  const target = await call(first + "/targets", auth, "POST", { name: "Packets", type: "ORDER", period: "DAILY", targetValue: 12, requestId: id() });
  assert.equal(target.status, 200, JSON.stringify(target.data));
  assert.deepEqual(target.data.target.assignedAgentIds, [a.agentId]);

  const reference = await call("/products/agent/catalogue", token(a));
  assert.deepEqual(reference.data.products[0].defaultOrderPrices, { RETAILER: 16, WHOLESALER: 11, DISTRIBUTOR: 10, HORECA: 10 });
  const catalogue = async (agent, shop) => (await call("/agent/store/" + shop.consumerId + "/products", token(agent))).data.products[0];
  assert.equal((await catalogue(a, s)).effectivePrice, 16);
  assert.equal((await catalogue(a, s)).stock, 12);
  assert.equal((await catalogue(mainAgent, mainShop)).stock, 18);
  const place = (quantity, paidAmount = 0, unitPrice = 16) => call("/agent/orders", token(a), "POST", { consumerId: s.consumerId,
    paymentMode: "CASH", paidAmount, requestId: id(), products: [{ productId, name: product.name, uom: "packet", unitPrice, quantity }] });
  assert.equal((await place(7, 10, 14)).status, 409);
  await waitForStoreRelease(s.consumerId);
  assert.equal(await Payment.countDocuments({}), 0);
  assert.equal((await catalogue(a, s)).stock, 12);
  const placed = await place(7, 10);
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const orderId = placed.data.orderId;
  await waitForStoreRelease(s.consumerId);
  assert.equal((await Order.findOne({ orderId })).warehouseId, one.data.warehouseId);
  assert.equal((await place(6)).status, 400);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await call(first + "/invoice/" + orderId, auth)).status, 404);
  await waitForStoreRelease(s.consumerId);
  const confirmed = await call(first + "/orders/" + orderId + "/confirm", auth, "PUT", { expectedRevision: 0 });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
  assert.equal(confirmed.data.assignment.assigned, false);
  await waitForStoreRelease(s.consumerId);
  const outsideDriver = await partner("TEAM-OTHER-DRIVER");
  assert.equal((await assign(second, "DELIVERY_PARTNER", outsideDriver)).status, 200);
  const assignOrder = partnerId => call(first + "/orders/" + orderId + "/assign", auth, "PUT", { partnerId: String(partnerId) });
  assert.equal((await assignOrder(outsideDriver._id)).status, 404);
  await waitForStoreRelease(s.consumerId);
  assert.equal((await assignOrder(driver._id)).status, 200);
  await waitForStoreRelease(s.consumerId);
  const assignedOrders = await call("/delivery-partner/orders", partnerToken(driver));
  assert(assignedOrders.data.data.some(row => row.orderId === orderId));
  const invoice = await call(first + "/bills", auth);
  assert.equal(invoice.data.bills[0].orderId, orderId);
  const download = await fetch(origin + first + "/invoice/" + orderId, { headers: { Authorization: "Bearer " + auth } });
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-type"), /application\/pdf/);
  await download.arrayBuffer();
  assert.equal((await call(first + "/orders/" + orderId, login(other))).status, 404);
  assert.equal((await call("/admin/order-workspace/" + orderId, admin())).status, 404);
  const cash = await Payment.findOne({ orderId });
  assert.equal((await call(first + "/cash-payments/" + cash._id + "/approve", auth, "POST", {})).status, 403);
  assert.equal((await call(first, admin(), "PATCH", { name: "Team One", leaderId: String(leader._id), verifyCash: true, expectedRevision: 0, requestId: id() })).status, 200);
  assert.equal((await call(first + "/cash-payments", auth)).data.count, 1);
  assert.equal((await call("/admin/cash-payments", admin())).data.count, 0);
  assert.equal((await call(second + "/cash-payments/" + cash._id + "/approve", admin(), "POST", {})).status, 404);
  assert.equal((await call(first + "/cash-payments/" + cash._id + "/approve", auth, "POST", {})).status, 200);
  await waitForStoreRelease(s.consumerId);
  const cancelled = await call(first + "/orders/" + orderId + "/cancel", auth, "PUT", { reason: "Test cancellation" });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
  assert.equal((await catalogue(a, s)).stock, 12);
  assert.equal((await Product.findById(productId)).stock, 18);
  assert.equal((await call(first + "/bills/download?format=pdf", auth)).status, 404);
  assert.equal((await call(first + "/bills/download?format=zip", auth)).status, 404);
  const move = await call(second + "/staff/AGENT/" + a._id, admin(), "PUT",
    { assigned: true, expectedRevision: 1, requestId: id(), permissions: {} });
  assert.equal(move.status, 200, JSON.stringify(move.data));
  assert.equal((await Order.findOne({ orderId })).warehouseId, one.data.warehouseId);
  assert.equal((await call(second + "/orders/" + orderId, login(other))).status, 404);
});

test("Admin team grants control team actions, roster reads and cross-team access", async () => {
  const leader = await Employee.create({ employeeId: "GRANT-LEAD", name: "Team lead", email: "grant-lead@test.invalid", password: "hash",
    permissions: { canGetAllOrders: true, canSetTargets: true } });
  const staff = await Employee.create({ employeeId: "GRANT-STAFF", name: "Office staff", email: "grant-staff@test.invalid", password: "hash",
    permissions: { canGetAllOrders: true } });
  const login = employee => jwt.sign({ id: String(employee._id), employeeId: employee.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const leaderToken = login(leader);
  const data = { name: "Permission test team", leaderId: String(leader._id), verifyCash: false,
    teamGrants: { canGetAllOrders: true, canViewTeamMembers: true } };
  const created = await call("/api/warehouses/teams", admin(), "POST", { ...data, requestId: id() });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const warehouseId = created.data.warehouseId, otherTeam = "TM-00000000000000AA";
  await Warehouse.create({ warehouseId: otherTeam, name: "Private operations" });
  const a = await person("GRANT-A", { warehouseId }), b = await person("GRANT-B", { warehouseId: otherTeam });
  const store = await shop("GRANT-STORE", a);
  await rawOrder("GRANT-OWN", store, a, { status: "PLACED", warehouseId });
  await rawOrder("GRANT-OTHER", store, b, { warehouseId: otherTeam });
  const path = `/api/warehouses/${warehouseId}`;
  const roster = `${path}/staff?role=AGENT&view=assigned`;
  assert.equal((await call("/employee/profile", leaderToken)).data.teamWorkspaceId, warehouseId);
  assert.deepEqual((await call(roster, leaderToken)).data.staff.map(row => row.code), [a.agentId]);
  assert.equal((await call(`${path}/staff?role=AGENT&view=eligible`, leaderToken)).status, 403);
  assert.equal((await call(roster, login(staff))).status, 404);
  assert.equal((await call(`/api/warehouses/${otherTeam}/orders`, leaderToken)).status, 404);
  assert.equal((await call("/admin/order-workspace", leaderToken)).status, 403);
  assert.deepEqual((await call(`${path}/orders`, leaderToken)).data.orders.map(row => row.orderId), ["GRANT-OWN"]);
  assert.equal((await call(`${path}/order-history`, leaderToken)).status, 403);
  assert.equal((await call(`${path}/rates`, leaderToken)).status, 403);
  assert.equal((await call(`${path}/targets`, leaderToken)).status, 403);
  assert.equal((await call(`${path}/orders/GRANT-OWN/confirm`, leaderToken, "PUT", {})).status, 403);
  assert.equal((await call(`${path}/orders/GRANT-OWN/cancel`, leaderToken, "PUT", { reason: "Test" })).status, 403);
  assert.equal((await call(path, leaderToken, "PATCH", { ...data, requestId: id() })).status, 403);
  assert.equal((await call(path, admin(), "PATCH", { ...data, teamGrants: { canManageProducts: true }, requestId: id() })).status, 400);
  const changed = await call(path, admin(), "PATCH", { ...data, teamGrants: { canManageTeamTargets: true }, requestId: id() });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal((await call(`${path}/orders`, leaderToken)).status, 403);
  assert.equal((await call(roster, leaderToken)).status, 403);
  assert.equal((await call(`${path}/targets`, leaderToken, "POST", { requestId: id(), name: "Granted goal", type: "ORDER", period: "DAILY", targetValue: 10 })).status, 200);
  assert.equal((await call(`${path}/orders`, admin())).status, 200);
  assert.equal((await Order.findOne({ orderId: "GRANT-OWN" })).status, "PLACED");
});

test("main bulk billing skips cancelled invoices while preserving bill history", async () => {
  const agent = await person("VOID-A"), shopRow = await shop("VOID-S", agent);
  for (const [id, status] of [["VOID-CANCELLED", "CANCELLED"], ["VOID-ISSUED", "CONFIRMED"]]) {
    await rawOrder(id, shopRow, agent, { status });
    await Invoice.create({ orderId: id, invoiceNumber: id, buyer: { name: "Test shop" }, totalAmount: 100,
      items: [{ name: "Spice", quantity: 1, unitPrice: 100, totalAmount: 100 }] });
  }
  await rawOrder("VOID-INVOICE-ONLY", shopRow, agent, { status: "CONFIRMED" });
  await Invoice.collection.insertOne({ orderId: "VOID-INVOICE-ONLY", invoiceNumber: "VOID-INVOICE-ONLY", status: "voided", totalAmount: 100,
    items: [{ name: "Voided spice", quantity: 1, unitPrice: 100, totalAmount: 100 }] });
  const history = await call("/admin/bills", admin());
  assert.equal(history.data.total, 3);
  assert.equal(history.data.eligibleTotal, 1);
  assert.deepEqual(history.data.bills.filter(row => row.downloadEligible).map(row => row.orderId), ["VOID-ISSUED"]);
  const staff = await Employee.create({ employeeId: "VOID-E", name: "Billing", email: "billing@test.invalid", password: "hash", permissions: { canViewBills: true } });
  const staffToken = jwt.sign({ id: String(staff._id), employeeId: staff.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  for (const format of ["zip", "pdf"]) {
    const response = await fetch(origin + "/admin/bills/download?format=" + format, { headers: { Authorization: "Bearer " + (format === "zip" ? admin() : staffToken) } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-invoices-included"), "1");
    await response.arrayBuffer();
  }
});

test("selected invoice exports recheck all filters and permissions across pages in Main and team workspaces", async () => {
  const agent = await person("SELECT-BILL-A"), outsider = await person("SELECT-BILL-X");
  const store = await shop("SELECT-BILL-S", agent), otherStore = await shop("SELECT-BILL-T", outsider);
  const billStaff = await Employee.create({ employeeId: "SELECT-BILL-E", name: "Bills staff", email: "selection@test.invalid", password: "hash", permissions: { canViewBills: true } });
  const leader = await Employee.create({ employeeId: "SELECT-TEAM-E", name: "Billing leader", email: "selection-team@test.invalid", password: "hash" });
  const team = "TM-00000000000000B2", otherTeam = "TM-00000000000000B3";
  await Warehouse.create({ warehouseId: team, name: "Selection team", teamLeader: leader._id });
  await Warehouse.create({ warehouseId: otherTeam, name: "Other team" });
  await Agent.updateOne({ _id: agent._id }, { $set: { warehouseId: team } });
  const tokenOf = employee => jwt.sign({ id: employee.id, role: "EMPLOYEE", employeeId: employee.employeeId }, process.env.JWT_SECRET);
  const auth = tokenOf(billStaff), teamAuth = tokenOf(leader);
  const issuedOn = new Date("2026-11-01T06:00:00Z");
  const create = async (id, status, owner = agent, shopRow = store, extra = {}, date = issuedOn) => {
    await rawOrder(id, shopRow, owner, { status, ...extra });
    return (await Invoice.create({ orderId: id, invoiceNumber: id, invoiceDate: date, totalAmount: 100,
      items: [{ name: id, quantity: 1, unitPrice: 100, totalAmount: 100 }] })).id;
  };
  const first = await create("SEL-FIRST", "CONFIRMED"), second = await create("SEL-SECOND", "SHIPPED");
  const delivered = await create("SEL-DELIVERED", "DELIVERED"), cancelled = await create("SEL-CANCELLED", "CANCELLED");
  const outside = await create("SEL-OUTSIDE", "CONFIRMED", outsider, otherStore);
  const earlier = await create("SEL-EARLIER", "CONFIRMED", agent, store, {}, new Date("2026-10-01T06:00:00Z"));
  const teamBill = await create("SEL-TEAM", "CONFIRMED", agent, store, { warehouseId: team });
  const hiddenTeamBill = await create("SEL-OTHER-TEAM", "DELIVERED", outsider, otherStore, { warehouseId: otherTeam });
  const filters = "consumerId=SELECT-BILL-S&agentId=SELECT-BILL-A&q=SEL&from=2026-11-01&to=2026-11-01&excludeDelivered=true";
  const base = "/admin/bills";
  const list = await call(`${base}?${filters}&pageSize=1`, auth);
  assert.equal(list.data.total, 3); assert.equal(list.data.eligibleTotal, 2);
  assert.equal(list.data.pages, 3); assert.equal(list.data.bills.length, 1);
  const exactSelection = await call(`${base}/selection?${filters}&page=2`, auth);
  assert.deepEqual(new Set(exactSelection.data.invoiceIds), new Set([first, second]));
  assert.equal((await call(`${base}/selection`, token(agent))).status, 403);
  assert.equal((await call(`${base}/selection?excludeDelivered=maybe`, auth)).status, 400);
  assert.equal((await call(`${base}/download?${filters}`, auth, "POST", { invoiceIds: [] })).status, 400);
  assert.equal((await call(`${base}/download?${filters}`, auth, "POST", { invoiceIds: [{ $ne: null }] })).status, 400);
  assert.equal((await call(`${base}/download?${filters}`, token(agent), "POST", { invoiceIds: [first] })).status, 403);

  // It was eligible when selected and cancelled before the export request.
  await Order.updateOne({ orderId: "SEL-SECOND" }, { $set: { status: "CANCELLED" } });
  const download = (path, auth, invoiceIds) => fetch(`${origin}${path}`, { method: "POST", headers: {
    Authorization: `Bearer ${auth}`, "Content-Type": "application/json",
  }, body: JSON.stringify({ invoiceIds }) });
  const selected = await download(`${base}/download?${filters}&format=pdf&page=2`, auth, [first, first.toUpperCase(), second, delivered, cancelled, outside, earlier, teamBill]);
  assert.equal(selected.status, 200); assert.equal(selected.headers.get("x-invoices-included"), "1");
  assert.equal(selected.headers.get("x-invoices-excluded"), "6");
  const content = await readInvoiceText(await selected.arrayBuffer());
  assert.match(content, /SEL-FIRST/);
  assert.doesNotMatch(content, /SEL-SECOND|SEL-DELIVERED|SEL-CANCELLED|SEL-OUTSIDE|SEL-EARLIER|SEL-TEAM/);
  assert.equal((await call(`${base}/download?${filters}&format=zip`, auth, "POST", { invoiceIds: [cancelled] })).status, 404);

  const scoped = `/api/warehouses/${team}/bills`;
  assert.deepEqual((await call(`${scoped}/selection`, teamAuth)).data.invoiceIds, [teamBill]);
  assert.equal((await call(`/api/warehouses/${otherTeam}/bills/selection`, teamAuth)).status, 404);
  const teamZip = await download(`${scoped}/download?format=zip`, teamAuth, [teamBill, first, hiddenTeamBill]);
  assert.equal(teamZip.status, 200); assert.equal(teamZip.headers.get("x-invoices-included"), "1");
  assert.equal(teamZip.headers.get("x-invoices-excluded"), "2");
  const archive = Buffer.from(await teamZip.arrayBuffer());
  assert.match(archive.toString("latin1"), /SEL-TEAM/);
  assert.doesNotMatch(archive.toString("latin1"), /SEL-OTHER-TEAM|SEL-FIRST/);
  const history = "billView=MEMBER_HISTORY&agentId=" + agent.agentId;
  assert.equal((await call(scoped + "?" + history, teamAuth)).status, 403);
  await Warehouse.updateOne({ warehouseId: team }, { teamGrants: { canViewBills: true, canViewTeamOrderHistory: true } });
  assert.equal((await call(scoped + "?billView=MEMBER_HISTORY", teamAuth)).status, 400);
  assert.equal((await call(scoped + "?billView=MEMBER_HISTORY&agentId=" + outsider.agentId, teamAuth)).status, 400);
  const oldBills = await call(scoped + "/selection?" + history, teamAuth);
  assert.deepEqual(new Set(oldBills.data.invoiceIds), new Set([teamBill, first, earlier, delivered]));
  const historyZip = await download(scoped + "/download?format=zip&" + history, teamAuth, [first, teamBill, hiddenTeamBill, cancelled]);
  assert.equal(historyZip.headers.get("x-invoices-included"), "2");
  await historyZip.arrayBuffer();
  const individual = "/api/warehouses/" + team + "/invoice/";
  assert.equal((await call(individual + "SEL-FIRST?" + history, teamAuth)).status, 200);
  assert.equal((await call(individual + "SEL-OUTSIDE?" + history, teamAuth)).status, 404);
  assert.equal((await call(individual + "SEL-CANCELLED?" + history, teamAuth)).status, 404);

  const copyPages = PDFDocument.prototype.copyPages;
  PDFDocument.prototype.copyPages = async function (...args) {
    const pages = await copyPages.apply(this, args);
    await Order.updateOne({ orderId: "SEL-FIRST" }, { $set: { status: "CANCELLED" } });
    return pages;
  };
  try {
    const changed = await download(`${base}/download?${filters}&format=pdf`, auth, [first]);
    assert.equal(changed.status, 409);
    assert.match((await changed.json()).message, /changed while the download was prepared/);
  } finally { PDFDocument.prototype.copyPages = copyPages; }
});

test("team moves preserve pending orders, pickups and store access and leaderboard counts team orders only", async () => {
  const a = await person("MOVE-A"), outsider = await person("MOVE-OUTSIDE");
  const ownedStore = await shop("MOVE-STORE", a), outsideStore = await shop("MOVE-OTHER", outsider);
  const driver = await partner("MOVE-DRIVER"), otherDriver = await partner("MOVE-OTHER-DRIVER");
  const employee = await Employee.create({ employeeId: "MOVE-E", name: "Team leader", email: "move@test.invalid", password: "hash" });
  const employeeToken = jwt.sign({ id: String(employee._id), employeeId: employee.employeeId, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const oldOrder = await rawOrder("MOVE-OPEN", ownedStore, a, {
    status: "ASSIGNED", paidAmount: 0, dueAmount: 100, paymentStatus: "PENDING", delivery: { partnerId: driver._id },
  });
  await rawOrder("MOVE-UNRELATED", outsideStore, outsider, { status: "ASSIGNED", delivery: { partnerId: otherDriver._id } });
  await Return.collection.insertOne({ returnId: "MOVE-PICKUP", orderId: oldOrder.orderId, consumerId: ownedStore.consumerId,
    agentId: a.agentId, status: "PICKUP_ASSIGNED", pickup: { partnerId: driver._id } });
  await GatewayPayment.create({ key: "qr:qr_moveFixture", agentId: a.agentId, status: "QR_OPEN", purpose: "ORDER_INITIAL" });

  const created = await call("/api/warehouses/teams", admin(), "POST",
    { name: "Move test", leaderId: String(employee._id), verifyCash: false,
      teamGrants: { canViewTeamOrderHistory: true, canViewStores: true, canGetAllOrders: true, canCancelOrders: true, canViewDashboardSummary: true },
      requestId: id() });
  assert.equal(created.status, 200);
  const { warehouseId } = created.data;
  const path = "/api/warehouses/" + warehouseId;
  for (const [role, member] of [["AGENT", a], ["DELIVERY_PARTNER", driver]]) {
    const result = await call(path + "/staff/" + role + "/" + member._id, admin(), "PUT",
      { assigned: true, expectedRevision: 0, requestId: id(), permissions: {} });
    assert.equal(result.status, 200, JSON.stringify(result.data));
  }
  assert.equal((await Order.findOne({ orderId: oldOrder.orderId })).warehouseId, undefined);
  assert.equal((await call(path + "/stores", employeeToken)).data.total, 1);
  assert.equal((await call("/agent/store/my-stores", token(a))).status, 200);
  assert.deepEqual((await call(path + "/order-history", employeeToken)).data.orders.map(row => row.orderId), [oldOrder.orderId]);
  assert.equal((await call(path + "/orders/" + oldOrder.orderId + "/cancel", employeeToken, "PUT", { reason: "Scoped history" })).status, 404);
  await waitForStoreRelease(ownedStore.consumerId);
  assert.equal((await call(path + "/order-history", token(a))).status, 403);
  const credential = partnerToken(driver);
  assert.deepEqual((await call("/delivery-partner/orders?view=mobile-planning", credential)).data.data.map(row => row.orderId), [oldOrder.orderId]);
  assert.deepEqual((await call("/returns/delivery/assigned", credential)).data.data.map(row => row.returnId), ["MOVE-PICKUP"]);
  const status = await call("/agent/orders/" + oldOrder.orderId + "/delivery-status", credential, "PUT", { status: "SHIPPED" });
  assert.equal(status.status, 200, JSON.stringify(status.data));
  await waitForStoreRelease(ownedStore.consumerId);
  const receipt = await call("/delivery-partner/orders/" + oldOrder.orderId + "/payments", credential, "POST", { amount: 25, method: "CASH", clientRequestId: id() });
  assert.equal(receipt.status, 200, JSON.stringify(receipt.data));
  assert.equal((await Order.findOne({ orderId: oldOrder.orderId })).paidAmount, 25);
  await rawOrder("MOVE-NEW-TEAM", ownedStore, a, { warehouseId, createdAt: new Date(Date.now() - 1000),
    delivery: { partnerId: driver._id, deliveredAt: new Date(Date.now() - 1000) }, totalAmount: 125 });
  await rawOrder("MOVE-CANCELLED", ownedStore, a, { warehouseId, status: "CANCELLED", totalAmount: 999, createdAt: new Date(Date.now() - 1000) });
  const ranking = await call(path + "/leaderboard", employeeToken);
  assert.equal(ranking.status, 200, JSON.stringify(ranking.data));
  assert.deepEqual(ranking.data.agents.map(row => [row.agentId, row.sales]), [[a.agentId, 125]]);
  assert.deepEqual(ranking.data.partners.map(row => [row.id, row.delivered]), [[String(driver._id), 1]]);
});

test("team earlier order changes require separate grants, use current members and release the original stock once", async () => {
  const warehouseId = "TM-00000000000004E1", previous = "TM-00000000000004E2";
  const lead = await Employee.create({ employeeId: "PAST-E", name: "Leader", email: "past@test.invalid", password: "hash" });
  const auth = jwt.sign({ id: lead.id, role: "EMPLOYEE", employeeId: lead.employeeId }, process.env.JWT_SECRET);
  const grants = { canViewTeamOrderHistory: true, canGetAllOrders: true, canAssignDelivery: true, canCancelOrders: true, canViewStores: true };
  await Warehouse.create({ warehouseId, name: "Current", teamLeader: lead.id, teamGrants: grants });
  const a = await person("PAST-A", { warehouseId }), b = await person("PAST-B", { warehouseId: previous });
  const store = await shop("PAST-S", a);
  await shop("PAST-TRANSFER", a, { currentAgentId: b.agentId });
  const driver = await partner("PAST-DRIVER");
  await DeliveryPartner.updateOne({ _id: driver._id }, { warehouseId });
  const product = new mongoose.Types.ObjectId();
  await WarehouseStock.create({ warehouseId: previous, product, available: 3 });
  await rawOrder("PAST-ORDER", store, a, { warehouseId: previous, status: "CONFIRMED",
    products: [{ productId: product, name: "Spice", quantity: 2, unitPrice: 50, totalPrice: 100, uom: "packet" }] });
  await rawOrder("PAST-WH", store, a, { warehouseId: "WH-0000000000000001", status: "CONFIRMED" });
  const root = "/api/warehouses/" + warehouseId;
  const stores = await call(root + "/stores?storeView=REGISTERED", auth);
  assert.equal(stores.data.total, 2);
  assert.equal(stores.data.stores.find(row => row.consumerId === "PAST-TRANSFER").phone, undefined);
  const path = root + "/order-history/" + a.agentId + "/PAST-ORDER";
  const assign = url => call(url + "/assign", auth, "PUT", { partnerId: driver.id });
  const cancel = () => call(path + "/cancel", auth, "PUT", { reason: "Office cancellation" });
  assert.equal((await assign(path)).status, 403);
  assert.equal((await cancel()).status, 403);
  await Warehouse.updateOne({ warehouseId }, { teamGrants: { ...grants, canModifyTeamOrderHistory: true } });
  assert.equal((await assign(path.replace("PAST-ORDER", "PAST-WH"))).status, 404);
  assert.equal((await assign(path.replace(a.agentId, b.agentId))).status, 404);
  const alien = await partner("PAST-OTHER");
  assert.equal((await call(path + "/assign", auth, "PUT", { partnerId: alien.id })).status, 404);
  const result = await assign(path);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  await waitForStoreRelease(store.consumerId);
  await Agent.updateOne({ _id: a._id }, { warehouseId: previous });
  assert.equal((await cancel()).status, 404);
  assert.equal((await call(root + "/order-history", auth)).data.total, 0);
  assert.equal((await call(root + "/stores?storeView=REGISTERED", auth)).data.total, 0);
  assert.equal((await WarehouseStock.findOne({ warehouseId: previous, product })).available, 3);
  await Agent.updateOne({ _id: a._id }, { warehouseId });
  await waitForStoreRelease(store.consumerId);
  assert.equal((await cancel()).status, 200);
  await waitForStoreRelease(store.consumerId);
  assert.equal((await cancel()).status, 400);
  assert.equal((await WarehouseStock.findOne({ warehouseId: previous, product })).available, 5);
  assert.equal((await Order.findOne({ orderId: "PAST-ORDER" })).warehouseId, previous);
});

test("team mapping is roster-bound, controls confirmation and stays separate from Main and viewers", async () => {
  const warehouseId = "TM-00000000000004D1", other = "TM-00000000000004D2";
  const staff = async (name, permissions = {}) => Employee.create({ employeeId: name, name, email: name + "@test.invalid", password: "hash", permissions });
  const login = row => jwt.sign({ id: row.id, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const leader = await staff("MAP-LEAD", { canViewTeamDetails: true }), second = await staff("MAP-OTHER");
  const viewer = await staff("MAP-VIEWER", { canViewTeamDetails: true }), ordinary = await staff("MAP-ORDINARY");
  await Warehouse.create([{ warehouseId, name: "Team A", teamLeader: leader.id },
    { warehouseId: other, name: "Team B", teamLeader: second.id }]);
  const a = await person("MAP-A", { warehouseId }), b = await person("MAP-B", { warehouseId: other });
  const driver = await partner("Team mapped"), outsider = await partner("Not in team");
  await DeliveryPartner.updateOne({ _id: driver._id }, { warehouseId });
  const root = "/api/warehouses/" + warehouseId, path = root + "/dispatch-mappings";
  const body = { agentId: a.agentId, partnerId: driver.id, enabled: true };
  const auth = login(leader), read = login(viewer);
  assert.equal((await call(root, login(ordinary))).status, 404);
  assert.equal((await call("/api/warehouses/" + other, auth)).status, 404);
  assert.equal((await call(path, login(second))).status, 404);
  assert.equal((await call(path, auth, "PUT", { ...body, partnerId: outsider.id })).status, 400);
  assert.equal((await call(path, auth, "PUT", { ...body, agentId: b.agentId })).status, 400);
  const saved = await call(path, auth, "PUT", body);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  for (const expectedUpdatedAt of [null, "2020-01-01T00:00:00.000Z"]) {
    assert.equal((await call(path, auth, "PUT", { ...body, enabled: false, expectedUpdatedAt })).status, 409);
  }
  assert.equal((await call(path, auth, "PUT", { ...body, expectedUpdatedAt: "invalid" })).status, 400);
  assert.equal((await call(path, auth, "PUT", {})).status, 400);
  const roster = (await call(path, auth)).data;
  assert.deepEqual(roster.agents.map(row => row.agentId), [a.agentId]);
  assert.deepEqual(roster.partners.map(row => row._id), [driver.id]);
  assert.equal(roster.mappings.length, 1);
  assert.equal((await call("/admin/dispatch-mappings", admin())).data.mappings.length, 0);
  const store = await shop("MAP-SHOP", a);
  await rawOrder("MAP-ORDER", store, a, { warehouseId, status: "PLACED" });
  await rawOrder("MAP-CANCELLED", store, a, { warehouseId, status: "CANCELLED" });
  await rawOrder("MAP-MAIN", store, a, { status: "PLACED" });
  const teams = await call("/api/warehouses/teams?summary=1", read);
  assert.equal(teams.data.viewer, true);
  assert.equal((await call("/api/warehouses/teams", login(ordinary))).status, 403);
  assert.equal(teams.data.warehouses[0].teamLeader, undefined);
  assert.equal((await call(root, read)).data.warehouse.teamCashVerification, undefined);
  assert.equal(teams.data.employees, undefined);
  assert.equal(teams.data.warehouses.length, 2);
  assert.equal(teams.data.warehouses.find(t => t.warehouseId === warehouseId).summary.orders, 1);
  for (const route of ["", "/dashboard", "/orders", "/staff?role=AGENT", "/catalogue", "/cash-payments", "/returns", "/targets"]) {
    const result = await call(root + route, read);
    assert.equal(result.status, 200, route + JSON.stringify(result.data));
  }
  assert.equal((await call("/api/warehouses/" + other + "/orders", read)).status, 200);
  for (const [route, method] of [["/dispatch-mappings", "PUT"], ["/team-locations"], ["/delivery-codes"], ["/targets", "POST"],
    ["/orders/MAP-ORDER/confirm", "PUT"], ["/cash-payments/approve", "POST"], ["/rates/test", "PUT"]]) {
    assert.equal((await call(root + route, read, method, method ? body : undefined)).status, 403, route);
  }
  const confirmed = await call(root + "/orders/MAP-ORDER/confirm", auth, "PUT", {});
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
  assert.equal(confirmed.data.assignment.partnerId, driver.id);
  const revoke = { partnerId: driver.id, updatedAt: saved.data.mapping.updatedAt };
  assert.equal((await call(path + "/" + a.agentId, auth, "DELETE", revoke)).status, 200);
  assert.equal((await call(path, auth)).data.mappings.length, 0);
  assert.equal((await call(path, auth, "PUT", { ...body, expectedUpdatedAt: revoke.updatedAt })).status, 409);
  const remap = await call(path, auth, "PUT", { ...body, expectedUpdatedAt: null });
  assert.equal(remap.status, 200);
  assert.equal((await call(path, auth, "PUT", { ...body, enabled: false, expectedUpdatedAt: remap.data.mapping.updatedAt })).status, 200);
  assert.equal((await call(root + "/staff/DELIVERY_PARTNER/" + driver.id, admin(), "PUT",
    { assigned: false, expectedRevision: 0, requestId: id() })).status, 200);
  assert.deepEqual((await call(path, auth)).data.mappings, []);
  assert.equal(String((await Order.findOne({ orderId: "MAP-ORDER" })).delivery.partnerId), driver.id);
  await Employee.updateOne({ _id: viewer.id }, { "permissions.canConfirmOrders": true, "permissions.canViewDeliveryCodes": true });
  assert.equal((await call(root + "/delivery-codes", read)).status, 403);
  await Employee.updateOne({ _id: viewer.id }, { "permissions.canOperateTeamOrders": true });
  assert.equal((await call(root + "/delivery-codes", read)).status, 200);
  assert.equal((await call(root + "/dispatch-mappings", read)).status, 403);
  await rawOrder("MAP-DELEGATED", store, a, { warehouseId, status: "PLACED" });
  const delegated = await call(root + "/orders/MAP-DELEGATED/confirm", read, "PUT", {});
  assert.equal(delegated.status, 200, JSON.stringify(delegated.data));
  assert.equal((await call(root + "/orders/MAP-DELEGATED/cancel", read, "PUT", { reason: "No grant" })).status, 403);
  await Warehouse.updateOne({ warehouseId }, { teamGrants: { canGetAllOrders: true } });
  assert.equal((await call(path, auth, "PUT", body)).status, 403);
  await Employee.updateOne({ _id: viewer.id }, { "permissions.canViewTeamDetails": false });
  assert.equal((await call(root, read)).status, 404);
});

test("delivery duty protects identity, GPS, office location grants, team scope and clock-out retries", async () => {
  const driver = await partner("Duty Driver"), outsider = await partner("Duty Other");
  const a = await person("DUTY-OFFICE");
  const auth = partnerToken(driver), device = crypto.randomUUID();
  const duty = async (url, body, key = auth, phone = device) => {
    const response = await fetch(origin + "/delivery-partner/duty" + url, {
      method: body ? "POST" : "GET", headers: { authorization: "Bearer " + key, "x-duty-device": phone, "content-type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  };
  const location = { latitude: 22.55, longitude: 88.33, accuracy: 10, capturedAt: Date.now() - 200 };
  assert.equal((await duty("", null, token(a))).status, 403);
  assert.equal((await duty("/start", { location: { ...location, accuracy: 180 } })).status, 400);
  const started = await duty("/start", { location, agentId: a.agentId });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  const shift = started.data.shift;
  assert.equal(shift.agentId, "DP:" + driver.id);
  assert.equal((await duty("")).data.shift.id, shift.id);
  assert.equal((await duty("/start", { location }, auth, crypto.randomUUID())).status, 409);
  const path = "/" + shift.id;
  const end = () => ({ endedAt: Date.now() });
  assert.equal((await duty(path + "/end", end(), partnerToken(outsider))).status, 404);
  const uploaded = await duty(path + "/locations", { locations: [{ ...location, capturedAt: Date.now() }] });
  assert.equal(uploaded.status, 200);
  assert.equal(uploaded.data.open, true);
  const staff = await Employee.create({ employeeId: "DUTY-VIEW", name: "Viewer", email: "duty-view@test.invalid", password: "hash",
    permissions: { canViewAgentAttendance: true, canTrackAgentLocations: true } });
  const read = jwt.sign({ id: staff.id, role: "EMPLOYEE" }, process.env.JWT_SECRET);
  const store = await shop("DUTY-DRIVER-STORE", a);
  await rawOrder("DUTY-DELIVERED", store, a, { status: "DELIVERED", delivery: { partnerId: driver._id, deliveredAt: new Date() } });
  await rawOrder("DUTY-LEGACY", store, a, { status: "DELIVERED", delivery: { partnerId: driver.id, deliveredAt: new Date() } });
  await rawOrder("DUTY-PREVIOUS", store, a, { status: "DELIVERED", delivery: { partnerId: driver._id, deliveredAt: new Date(Date.now() - 86400000) } });
  await rawOrder("DUTY-OTHER", store, a, { status: "DELIVERED", delivery: { partnerId: outsider._id, deliveredAt: new Date() } });
  await Payment.create([
    { orderId: "DUTY-DELIVERED", agentId: a.agentId, consumerId: store.consumerId, amount: 25, method: "RAZORPAY", collectedBy: { id: driver.id, role: "DELIVERY_PARTNER" } },
    { orderId: "DUTY-DELIVERED", agentId: a.agentId, consumerId: store.consumerId, amount: 15, method: "CASH", verification: { status: "PENDING" }, collectedBy: { id: driver.id, role: "DELIVERY_PARTNER" } },
  ]);
  const office = "/admin/delivery-duty";
  assert.equal((await call(office, read)).status, 403);
  assert.equal((await call("/admin/agent-duty" + path + "/track", read)).status, 404);
  await Employee.updateOne({ _id: staff.id }, { "permissions.canViewDeliveryAttendance": true });
  const report = await call(office, read);
  assert.equal(report.status, 200, JSON.stringify(report.data));
  assert.equal(report.data.shifts[0].lastLocation, null);
  assert.deepEqual(report.data.shifts[0].activity, { orders: 2, collections: 1 });
  assert.equal((await call(office + path + "/track", read)).status, 403);
  await Employee.updateOne({ _id: staff.id }, { "permissions.canTrackDeliveryLocations": true });
  assert.equal((await call(office, read)).data.shifts[0].lastLocation.latitude, location.latitude);
  assert.equal((await call(office + path + "/track", read)).status, 200);
  await DeliveryPartner.updateOne({ _id: driver.id }, { status: "REJECTED" });
  assert.equal((await call(office + path + "/track", read)).status, 404);
  await DeliveryPartner.updateOne({ _id: driver.id }, { status: "ACTIVE" });
  for (let n = 0; n < 2; n++) assert.equal((await duty(path + "/end", end())).status, 200);
  assert.equal((await duty("")).data.shift, null);
  assert.equal((await duty(path + "/locations", { locations: [location] })).data.open, false);
  assert.equal((await duty("/history")).data.shifts.length, 1);
  const warehouseId = "TM-00000000000004D3";
  await Warehouse.create({ warehouseId, name: "Delivery team", teamLeader: staff.id, teamGrants: { canTrackDeliveryLocations: true } });
  await DeliveryPartner.updateOne({ _id: driver.id }, { warehouseId });
  assert.equal((await duty("/start", { location })).status, 200);
  const members = (await call("/api/warehouses/" + warehouseId + "/team-locations", read)).data.members;
  assert.deepEqual(members.map(row => row.id), [driver.id]);
  assert.equal(members[0].locationState, "LIVE");
  const driverTrack = "/api/warehouses/" + warehouseId + "/team-locations/DELIVERY_PARTNER/" + members[0].shiftId + "/track";
  assert.equal((await call(driverTrack, read)).data.points.length, 1);
  assert.equal((await call(driverTrack, admin())).status, 200);
  const teamDuty = "/api/warehouses/" + warehouseId + "/delivery-duty";
  assert.equal((await call(teamDuty, read)).status, 403);
  await Warehouse.updateOne({ warehouseId }, { teamGrants: { canViewDeliveryAttendance: true } });
  const attendance = (await call(teamDuty, read)).data;
  assert.equal(attendance.total, 1);
  assert.equal(attendance.shifts[0].lastLocation, null);
  assert.equal((await call(teamDuty + "/" + attendance.shifts[0].id + "/track", read)).status, 403);
  assert.equal((await call(office, admin())).data.total, 0);
});

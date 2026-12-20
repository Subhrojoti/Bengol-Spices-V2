import {
  auditDeliveryCodeAccess, deliveryCodeOptions, listActiveDeliveryCodes, readActiveOrderCode,
  readFilteredDeliveryCodes, refuse, DELIVERY_CODE_LIMIT,
} from "../services/activeDeliveryCodes.service.js";
import { deliveryCodesPdf, deliveryCodesWorkbook } from "../utils/deliveryCodeExport.js";
import { warehousePermission } from "../services/warehouseAccess.service.js";
import { restrictTeamFilters, teamHistoryView } from "../services/teamScope.service.js";

const handle = work => async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { await work(req, res); }
  catch (error) {
    if (!error.status) console.error("Delivery-code request failed");
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not complete the delivery-code request. Please retry." });
  }
};
const scope = req => req.warehouseScope?.warehouseId ?? null;
const formatDate = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const scopedPermission = (req, key) => req.warehouseScope
  ? warehousePermission(req.warehouseScope, key)
  : req.user.role === "ADMIN" || req.user.permissions?.[key] === true;
const filters = body => {
  const input = body?.filters;
  if (!input || typeof input !== "object" || Array.isArray(input)) refuse(400, "Send the active delivery-code filters.");
  return Object.fromEntries(["q", "agentId", "consumerId", "status", "from", "to", "dateBasis", "partnerId", "view"]
    .filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
};
const confirmedCount = body => {
  if (body?.confirmed !== true || !Number.isInteger(body.expectedCount) || body.expectedCount < 1) refuse(400, "Confirm how many delivery codes you want to disclose.");
  if (body.expectedCount > DELIVERY_CODE_LIMIT) refuse(422, `Narrow your filters to ${DELIVERY_CODE_LIMIT.toLocaleString("en-IN")} orders or fewer and try again.`);
  return body.expectedCount;
};

const access = (req, view = req.query.view) => ({
  rosterOnly: restrictTeamFilters(req.warehouseScope),
  memberHistory: teamHistoryView(req.warehouseScope, view === "DELIVERIES" ? undefined : view),
});
export const getActiveDeliveryCodes = handle(async (req, res) => {
  const { rosterOnly, memberHistory } = access(req);
  res.json(await listActiveDeliveryCodes(req.query, scope(req), rosterOnly, memberHistory));
});
export const getDeliveryCodeOptions = handle(async (req, res) => {
  const { rosterOnly, memberHistory } = access(req);
  res.json(await deliveryCodeOptions(req.query, scope(req), rosterOnly, memberHistory));
});
export const revealActiveOrderDeliveryCode = handle(async (req, res) => {
  const { rosterOnly, memberHistory } = access(req);
  const code = await readActiveOrderCode(req.params.orderId, scope(req), rosterOnly, memberHistory);
  await auditDeliveryCodeAccess(req.user, "REVEAL_STORE_DELIVERY_CODE", { orderId: code.orderId, warehouseId: scope(req), memberHistory }, [code.consumerId]);
  res.json({ success: true, ...code });
});
export const revealFilteredDeliveryCodes = handle(async (req, res) => {
  const warehouseId = scope(req), expectedCount = confirmedCount(req.body);
  const query = filters(req.body), permissions = access(req, query.view);
  const codes = await readFilteredDeliveryCodes(query, { warehouseId, includeCode: true, expectedCount, revealOnly: true, ...permissions });
  await auditDeliveryCodeAccess(req.user, "BULK_REVEAL_DELIVERY_CODES", { warehouseId, count: codes.length, memberHistory: permissions.memberHistory });
  res.json({ success: true, codes, count: codes.length });
});
export const exportDeliveryCodes = handle(async (req, res) => {
  const { format, unmasked = false } = req.body ?? {};
  if (!["xlsx", "pdf"].includes(format) || typeof unmasked !== "boolean") refuse(400, "Choose Excel or PDF and whether the codes should be masked.");
  if (unmasked && !scopedPermission(req, "canExportUnmaskedDeliveryCodes")) refuse(403, "You do not have permission to export unmasked delivery codes.");
  const warehouseId = scope(req), expectedCount = unmasked ? confirmedCount(req.body) : undefined;
  const date = formatDate(), warehouseName = req.warehouseScope?.warehouse.name || "Main operations";
  const query = filters(req.body), permissions = access(req, query.view);
  const rows = await readFilteredDeliveryCodes(query, { warehouseId, includeCode: unmasked, expectedCount, ...permissions });
  const bytes = format === "pdf" ? await deliveryCodesPdf(rows, { unmasked, warehouseName, date }) : await deliveryCodesWorkbook(rows, unmasked);
  await auditDeliveryCodeAccess(req.user, "EXPORT_DELIVERY_CODES", { warehouseId, count: rows.length, format, unmasked, memberHistory: permissions.memberHistory });
  const fileScope = warehouseName.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 70) || warehouseId || "main";
  res.attachment(`delivery-codes-${fileScope}-${date}-${unmasked ? "unmasked" : "masked"}.${format}`);
  res.set({ "X-Content-Type-Options": "nosniff", "X-Delivery-Code-Count": String(rows.length),
    "Access-Control-Expose-Headers": "Content-Disposition, X-Delivery-Code-Count" });
  res.send(bytes);
});

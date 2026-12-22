import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setImmediate } from "node:timers/promises";
import ZipStream from "zip-stream";
import { PDFDocument } from "pdf-lib";
import Invoice from "../models/Invoice.js";
import { billHistoryAgent, billsPipeline, listBills, billDetail, bulkBillEligibility, listSelectableBillIds, selectedBillIds } from "../services/bills.service.js";
import { workspaceOptions } from "../services/orderWorkspace.service.js";
import { generateInvoicePDFBuffer } from "../utils/generateInvoicePdf.js";
import { invoiceFileName } from "../utils/invoiceNumber.js";
import { restrictTeamFilters, teamAgentRoster } from "../services/teamScope.service.js";
import { resolveWarehouseScope, warehousePermission } from "../services/warehouseAccess.service.js";

const respond = work => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try { res.json(await work(req)); }
  catch (error) { res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not load bills" }); }
};
const filterRoster = req => restrictTeamFilters(req.warehouseScope) && (req.query.agentId || req.query.q)
  ? teamAgentRoster(req.warehouseScope.warehouseId) : null;
export const getBills = respond(async req => listBills(req.query, req.warehouseScope?.warehouseId, await filterRoster(req), await billHistoryAgent(req)));
export const getBill = respond(async req => billDetail(req.params.invoiceId, req.warehouseScope?.warehouseId, await billHistoryAgent(req)));
export const getBillOptions = respond(req => workspaceOptions(req.query, req.warehouseScope));
export const getSelectableBills = respond(async req => listSelectableBillIds(req.query, req.warehouseScope?.warehouseId, await filterRoster(req), await billHistoryAgent(req)));

const downloads = new Set();
const mergeLimit = 32 * 1024 * 1024;
// Finish preparation before the existing API proxy's 120-second timeout.
const preparationTime = 100_000;
const timeoutMessage = "This export is taking too long. Narrow the filters and try again.";
const tooLarge = message => Object.assign(new Error(message), { status: 422 });
const hasInvoiceSnapshot = row => typeof row.invoiceNumber === "string" && row.invoiceNumber.trim() &&
  Number.isFinite(row.totalAmount) && Array.isArray(row.items) && row.items.length > 0;

export const downloadBills = async (req, res) => {
  const format = req.query.format ?? "zip";
  res.set("Cache-Control", "no-store");
  if (format !== "pdf" && format !== "zip") return res.status(400).json({ message: "Choose PDF or ZIP for the invoice download." });
  const actor = `${req.user.role}:${req.user.id || req.user._id || "admin"}`;
  if (downloads.has(actor) || downloads.size >= 2) return res.status(429).set("Retry-After", "30").json({ message: "An invoice download is already being prepared. Try again shortly." });
  downloads.add(actor);
  const abort = new AbortController();
  const disconnected = () => { if (!res.writableFinished) abort.abort(); };
  const deadline = Date.now() + preparationTime;
  const checkPreparation = () => {
    abort.signal.throwIfAborted();
    if (Date.now() >= deadline) throw tooLarge(timeoutMessage);
  };
  res.on("close", disconnected);
  let folder, cursor, zip, writing;
  try {
    const selected = req.method === "POST" ? selectedBillIds(req.body?.invoiceIds) : null;
    const warehouseId = req.warehouseScope?.warehouseId;
    const historyAgent = await billHistoryAgent(req);
    const stages = billsPipeline(req.query, warehouseId, await filterRoster(req), historyAgent);
    cursor = Invoice.aggregate([
      ...(selected ? [{ $match: { _id: { $in: selected } } }] : []), ...stages, bulkBillEligibility, { $sort: { invoiceDate: -1, _id: -1 } },
    ])
      .allowDiskUse(true).option({ timeoutMS: preparationTime }).cursor({ batchSize: 10 });
    let row = await cursor.next();
    checkPreparation();
    if (!row) return res.status(404).json({ message: selected ? "None of the selected invoices are eligible under these filters." : "No issued invoices match these filters in this workspace." });

    let combined, file;
    const addEntry = (bytes, name) => Promise.race([
      new Promise((resolve, reject) => zip.entry(bytes, { name }, error => error ? reject(error) : resolve())),
      writing,
    ]);
    if (format === "pdf") {
      combined = await PDFDocument.create();
      combined.setTitle("Bengol Spices - Combined Invoices");
    } else {
      folder = await mkdtemp(path.join(os.tmpdir(), "bengol-bills-"));
      file = path.join(folder, "invoices.zip");
      zip = new ZipStream({ zlib: { level: 1 } });
      writing = pipeline(zip, fs.createWriteStream(file, { mode: 0o600 }), { signal: abort.signal });
      // A stream error can occur while an invoice is still rendering.
      writing.catch(() => {});
    }

    let included = 0, mergeBytes = 0;
    const includedIds = [];
    const skipped = [];
    do {
      checkPreparation();
      const label = `${row.invoiceNumber || "No invoice number"} (order ${row.orderId})`.replace(/[\r\n\t]/g, " ");
      let pdf, pages;
      if (!hasInvoiceSnapshot(row)) {
        skipped.push(`${label} - the saved invoice details are incomplete.`);
      } else {
        try {
          // Use the same stored invoice and order snapshots as the individual
          // download. Bulk exports never recover files by writing to storage.
          pdf = await generateInvoicePDFBuffer(row, row.order);
          if (combined) {
            mergeBytes += pdf.byteLength;
            if (mergeBytes > mergeLimit) throw tooLarge("The combined PDF is too large. Choose ZIP or narrow the filters and try again.");
            const source = await PDFDocument.load(pdf);
            pages = await combined.copyPages(source, source.getPageIndices());
            if (!pages.length) throw new Error("PDF has no pages");
          }
        } catch (error) {
          if (error.status === 422) throw error;
          pdf = null;
          skipped.push(`${label} - the PDF could not be prepared.`);
        }
      }
      if (pdf) {
        if (combined) {
          for (const page of pages) combined.addPage(page);
        } else {
          const name = invoiceFileName(row.invoiceNumber).replace(/[^a-zA-Z0-9._-]/g, "_");
          await addEntry(pdf, `${name}-${row._id}.pdf`);
        }
        includedIds.push(row._id);
        included++;
      }
      await setImmediate();
      row = await cursor.next();
    } while (row);
    checkPreparation();
    if (!included) return res.status(422).json({ message: `No invoices could be downloaded. ${skipped.length} skipped. ${skipped.slice(0, 3).join(" ")}`, skipped: skipped.length });
    const excluded = selected ? selected.length - included - skipped.length : 0;

    if (skipped.length) {
      const report = Buffer.from([`Included: ${included}. Skipped: ${skipped.length}.`, "", ...skipped].join("\r\n"));
      if (combined) await combined.attach(report, "skipped-invoices.txt", { mimeType: "text/plain" });
      else await addEntry(report, "skipped-invoices.txt");
    }
    let bytes, length;
    if (combined) {
      bytes = await combined.save({ addDefaultPage: false });
      length = bytes.byteLength;
    } else {
      zip.finish();
      await writing;
      length = (await stat(file)).size;
    }
    checkPreparation();
    // A long export may overlap a cancellation or delivery. Recheck before
    // sending any bytes so an already-rendered invoice cannot slip through.
    const [latest] = await Invoice.aggregate([{ $match: { _id: { $in: includedIds } } }, ...stages, bulkBillEligibility,
      { $count: "total" }]).option({ timeoutMS: Math.max(1, deadline - Date.now()) });
    if (latest?.total !== included) return res.status(409).json({ message: "Some invoices changed while the download was prepared. Refresh and try again." });
    if (historyAgent) {
      const scope = await resolveWarehouseScope(req.user, warehouseId);
      if (!warehousePermission(scope, "canViewBills") ||
          await billHistoryAgent({ query: req.query, warehouseScope: scope }) !== historyAgent) {
        return res.status(403).json({ message: "Access to earlier bills changed. Refresh and try again." });
      }
    }
    checkPreparation();
    const suffix = combined ? "combined.pdf" : "individual.zip";
    const exportDate = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    res.attachment(`bengol-invoices-${exportDate}-${randomUUID().slice(0, 8)}-${suffix}`);
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Invoices-Included": String(included),
      "X-Invoices-Skipped": String(skipped.length),
      "X-Invoices-Excluded": String(excluded),
      "Access-Control-Expose-Headers": "Content-Disposition, X-Invoices-Included, X-Invoices-Skipped, X-Invoices-Excluded",
      "Content-Length": String(length),
    });
    const output = combined ? Readable.from([bytes]) : fs.createReadStream(file);
    await pipeline(output, res, { signal: abort.signal });
  } catch (error) {
    if (!abort.signal.aborted && !res.destroyed) {
      if (res.headersSent) res.destroy();
      else if (error.name === "MongoOperationTimeoutError" || error.code === 50) res.status(422).json({ message: timeoutMessage });
      else res.status(error.status || 500).json({ message: error.status ? error.message : "Could not prepare invoices. Please try again." });
    }
  } finally {
    downloads.delete(actor);
    abort.abort(); zip?.destroy();
    await writing?.catch(() => {});
    await cursor?.close().catch(() => {});
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
    res.off("close", disconnected);
  }
};

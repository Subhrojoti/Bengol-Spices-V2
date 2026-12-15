import PDFDocument from "pdfkit";
import writeExcelFile from "write-excel-file/node";
import { fileURLToPath } from "node:url";

const columns = [
  ["No.", 7, 27], ["Order number", 23, 88], ["Store", 28, 91], ["Store phone", 18, 68],
  ["Address / locality", 54, 132], ["Sales agent", 30, 81], ["Delivery partner", 27, 82],
  ["Order status", 23, 74], ["Delivery code", 19, 73], ["Placed date (IST)", 19, 75],
];
const labels = { PLACED: "Awaiting confirmation", CONFIRMED: "Confirmed", ASSIGNED: "Assigned", SHIPPED: "Shipped", OUT_FOR_DELIVERY: "Out for delivery" };
const placedDate = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
const clean = value => String(value ?? "").replace(/[\x00-\x1f\x7f]/g, " ");
const bengaliFont = fileURLToPath(new URL("../assets/fonts/NotoSansBengali.ttf", import.meta.url));
const bodyTypeface = value => /[\u0980-\u09FF]/.test(value) ? "NotoBengali" : "Helvetica";

function tableRows(rows, unmasked) {
  return rows.map((row, index) => [
    index + 1, row.orderId, row.storeName, row.phone, row.address, row.agentName, row.partnerName || "Unassigned",
    labels[row.status] || row.status, unmasked ? row.deliveryCode : "Masked",
    row.createdAt instanceof Date && Number.isFinite(row.createdAt.getTime()) ? placedDate.format(row.createdAt) : "",
  ]);
}

export async function deliveryCodesWorkbook(rows, unmasked) {
  const headings = columns.map(([value]) => ({ value, type: String, fontWeight: "bold", backgroundColor: "#172B45", textColor: "#FFFFFF" }));
  const records = tableRows(rows, unmasked).map(cells => cells.map((value, index) => index === 0
    ? { value, type: Number }
    : { value: clean(value), type: String, ...(index === 8 && { format: "@" }), wrap: index === 4 }));
  return writeExcelFile([headings, ...records], { columns: columns.map(([, width]) => ({ width })), stickyRowsCount: 1 }).toBuffer();
}

export function deliveryCodesPdf(rows, { unmasked, warehouseName, date }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 30, autoFirstPage: false, info: { Title: "Delivery Codes" } });
    doc.registerFont("NotoBengali", bengaliFont);
    const chunks = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const widths = columns.map(([, , width]) => width), tableWidth = widths.reduce((sum, width) => sum + width, 0);
    const left = 30, pad = 5, bodyFont = 8.5;
    const draw = (cells, y, height, heading, stripe) => {
      doc.rect(left, y, tableWidth, height).fill(heading ? "#172B45" : stripe ? "#F0F4F8" : "#FFFFFF");
      doc.fontSize(heading ? 8 : bodyFont).fillColor(heading ? "#FFFFFF" : "#172B45");
      let x = left;
      cells.forEach((value, index) => {
        doc.font(heading ? "Helvetica-Bold" : bodyTypeface(value))
          .text(value, x + pad, y + pad, { width: widths[index] - 2 * pad, height: height - 2 * pad, ellipsis: true });
        x += widths[index];
      });
    };
    let page = 0;
    const startPage = () => {
      doc.addPage();
      doc.fillColor("#172B45").font("Helvetica-Bold").fontSize(17).text("Delivery Codes", left, 29);
      doc.font("Helvetica").fontSize(9).text(`Page ${++page}`, 730, 34, { width: 81, align: "right" });
      doc.font(bodyTypeface(warehouseName)).text(`${clean(warehouseName)}  |  ${date} (IST)  |  ${rows.length} orders  |  ${unmasked ? "Contains verification codes" : "Codes masked"}`, left, 56, { width: tableWidth, height: 20, ellipsis: true });
      draw(columns.map(([label]) => label), 78, 23, true, false);
      return 101;
    };
    let y = startPage();
    for (const [index, cells] of tableRows(rows, unmasked).entries()) {
      const values = cells.map(clean);
      doc.fontSize(bodyFont);
      const heights = values.map((value, column) => doc.font(bodyTypeface(value)).heightOfString(value, { width: widths[column] - 2 * pad }));
      const height = Math.min(200, Math.max(24, Math.ceil(Math.max(...heights)) + 2 * pad + 2));
      if (y + height > doc.page.height - 30) y = startPage();
      draw(values, y, height, false, index % 2 === 1);
      y += height;
    }
    doc.end();
  });
}

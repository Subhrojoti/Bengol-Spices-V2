// A saved invoice may carry an order-level discount or rounding adjustment.
// Use its issued total even when the sum of the saved line amounts differs.
export function invoiceAdjustment(invoice, total = invoice.totalAmount) {
  const paise = value => Math.round(Number(value) * 100);
  const linePaise = (invoice.items || []).reduce((sum, item) => sum + paise(item.totalAmount), 0);
  const difference = paise(total) - linePaise;
  return Number.isFinite(difference) ? difference / 100 : 0;
}

export function invoiceInclusiveRate(item) {
  if (Number.isFinite(item.inclusiveUnitPrice)) return item.inclusiveUnitPrice;
  return item.quantity > 0 && Number.isFinite(item.totalAmount) ? item.totalAmount / item.quantity : 0;
}

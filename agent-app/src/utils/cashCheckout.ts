import { File, Paths } from "expo-file-system";
import type { PlaceOrderInput } from "@/api/order.api";

export type CashCheckout = PlaceOrderInput & { requestId: string; paymentMode: "CASH" };

const checkoutFile = (actorId: string, consumerId: string) =>
  new File(Paths.document, `cash-order-${encodeURIComponent(actorId)}-${encodeURIComponent(consumerId)}.json`);

export function readCashCheckout(actorId: string, consumerId: string): CashCheckout | null {
  const file = checkoutFile(actorId, consumerId);
  if (!file.exists) return null;
  const saved = JSON.parse(file.textSync()) as CashCheckout;
  if (saved?.consumerId !== consumerId || saved.paymentMode !== "CASH" ||
    !/^[A-Za-z0-9_-]{16,100}$/.test(saved.requestId) || !Number.isFinite(saved.paidAmount) || saved.paidAmount < 0 ||
    !Array.isArray(saved.products) || !saved.products.length || saved.products.some(line =>
      !line || typeof line.productId !== "string" || typeof line.name !== "string" || typeof line.uom !== "string" ||
      !Number.isInteger(line.quantity) || line.quantity < 1 || !Number.isFinite(line.unitPrice))) {
    throw new Error("The saved order could not be read. Contact the office before placing it again.");
  }
  return saved;
}

export async function saveCashCheckout(actorId: string, attempt: CashCheckout) {
  const target = checkoutFile(actorId, attempt.consumerId);
  if (target.exists) {
    if (readCashCheckout(actorId, attempt.consumerId)?.requestId !== attempt.requestId) {
      throw new Error("A different order is already awaiting confirmation for this store. Reopen checkout to recover it.");
    }
    return;
  }
  const temporary = new File(Paths.document, `${target.name}.${attempt.requestId}.tmp`);
  try {
    temporary.create({ overwrite: true });
    temporary.write(JSON.stringify(attempt));
    await temporary.move(target);
  } catch (error) {
    if (temporary.uri !== target.uri && temporary.exists) temporary.delete();
    throw error;
  }
}

export function clearCashCheckout(actorId: string, attempt: CashCheckout) {
  if (readCashCheckout(actorId, attempt.consumerId)?.requestId === attempt.requestId) {
    checkoutFile(actorId, attempt.consumerId).delete();
  }
}

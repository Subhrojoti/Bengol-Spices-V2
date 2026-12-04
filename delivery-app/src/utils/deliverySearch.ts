import type { AssignedOrder, AssignedReturn, CompletedReturn } from "@/types/api";

type SearchFields = (string | null | undefined)[];

function normalize(text: unknown): string {
  return typeof text === "string" ? text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim() : "";
}

export const hasDeliverySearch = (query: string) => Boolean(normalize(query));

function addressFields(address?: Partial<AssignedOrder["deliveryAddress"]> | null): SearchFields {
  return [address?.street, address?.city, address?.state, address?.pincode];
}

const compactPhone = (phone?: string) => typeof phone === "string" ? phone.replace(/\D/g, "") : "";
const compactId = (id?: string) => normalize(id).replace(/ /g, "");

export function orderSearchFields(order: AssignedOrder): SearchFields {
  const { store, deliveryAddress: saved, orderId } = order;
  return [orderId, compactId(orderId), store?.storeName, saved?.storeName, store?.ownerName, saved?.ownerName,
    compactPhone(store?.phone), compactPhone(saved?.phone), ...addressFields(store?.address), ...addressFields(saved)];
}

export function pickupSearchFields(item: AssignedReturn | CompletedReturn): SearchFields {
  const { orderId, returnId, storeDetails } = item;
  return [orderId, compactId(orderId), returnId, compactId(returnId), storeDetails?.storeName, storeDetails?.ownerName,
    compactPhone(storeDetails?.phone), storeDetails?.address, "pickupLocation" in item ? item.pickupLocation?.address : null];
}

export function buildDeliverySearch<T>(rows: T[], fields: (row: T) => SearchFields) {
  return rows.map(row => ({ row, text: fields(row).map(normalize).filter(Boolean).join(" ") }));
}

export function searchDeliveries<T>(rows: T[], index: ReturnType<typeof buildDeliverySearch<T>>, query: string): T[] {
  const text = normalize(query);
  if (!text) return rows;
  const tokens = text.split(" ");
  const matches: T[] = [];
  for (const entry of index) {
    if (tokens.every(token => entry.text.includes(token))) matches.push(entry.row);
  }
  return matches;
}

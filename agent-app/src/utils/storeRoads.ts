import type { Store } from "../types/api";
const clean = (value?: string) => (value || "").trim().replace(/\s+/g, " ");
export const normalizeRoad = (value?: string) => clean(value).toLocaleLowerCase("en-IN");
export const storeRoadKey = (store: Pick<Store, "address">) => JSON.stringify([store.address?.street, store.address?.city, store.address?.state].map(normalizeRoad));
export function roadChoices(stores: Store[]) {
  const groups = new Map<string, { key: string; label: string }>();
  for (const store of stores) {
    if (!clean(store.address?.street)) continue;
    const key = storeRoadKey(store);
    if (!groups.has(key)) groups.set(key, { key, label: [store.address.street, store.address.city, store.address.state].map(clean).filter(Boolean).join(" · ") });
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}
export function suggestedRoads(stores: Store[], state: string, city: string) {
  if (!normalizeRoad(state) || !normalizeRoad(city)) return [];
  const values = new Map<string, string>();
  for (const store of stores) {
    if (normalizeRoad(store.address?.state) !== normalizeRoad(state) || normalizeRoad(store.address?.city) !== normalizeRoad(city)) continue;
    const street = clean(store.address?.street);
    if (street && !values.has(normalizeRoad(street))) values.set(normalizeRoad(street), street);
  }
  return [...values.values()].sort((a, b) => a.localeCompare(b));
}

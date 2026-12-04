import { useDeferredValue, useMemo } from "react";
import { buildDeliverySearch, searchDeliveries } from "@/utils/deliverySearch";

export function useDeliverySearch<T>(rows: T[], fields: Parameters<typeof buildDeliverySearch<T>>[1], query: string): T[] {
  const deferredQuery = useDeferredValue(query);
  const index = useMemo(() => buildDeliverySearch(rows, fields), [rows, fields]);
  return useMemo(() => searchDeliveries(rows, index, deferredQuery), [rows, index, deferredQuery]);
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { orderApi, type PlaceOrderInput } from "@/api/order.api";

export function useCompletedOrders({ enabled = true }: { enabled?: boolean } = {}) {
  const focused = useIsFocused();
  return useQuery({
    queryKey: ["orders", "completed"],
    queryFn: ({ signal }) => orderApi.getCompletedOrders(signal),
    enabled: focused && enabled,
  });
}

export function useOrdersByStore(consumerId: string) {
  const focused = useIsFocused();
  return useQuery({
    queryKey: ["orders", "store", consumerId],
    queryFn: ({ signal }) => orderApi.getOrdersByStore(consumerId, signal),
    gcTime: 60 * 1000,
    enabled: !!consumerId && focused,
  });
}

export function useDueOrders({ enabled = true }: { enabled?: boolean } = {}) {
  const focused = useIsFocused();
  return useQuery({
    queryKey: ["orders", "due"],
    queryFn: ({ signal }) => orderApi.getDueOrders(signal),
    enabled: focused && enabled,
  });
}

const SETTLED = ["DELIVERED", "CANCELLED"];

export function useOrder(orderId: string, { live = false }: { live?: boolean } = {}) {
  const focused = useIsFocused();

  return useQuery({
    queryKey: ["orders", "one", orderId],
    queryFn: ({ signal }) => orderApi.getOrder(orderId, signal),
    enabled: !!orderId && focused,
    refetchInterval: (query) => (live && query.state.data && !SETTLED.includes(query.state.data.status) ? 30 * 1000 : false),
  });
}

// Placing an order or taking a payment moves order totals, target progress
// and (once a target completes) the wallet. Those tabs stay mounted, so
// without this they kept showing the old numbers until pulled to refresh.
export function useRefreshAfterOrderActivity() {
  const queryClient = useQueryClient();
  return () => {
    // "sales" is the agent's product-wise sales, which an order changes too
    for (const key of ["orders", "dashboard", "targets", "wallet", "sales"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

export function usePlaceOrder() {
  const refreshAfterOrderActivity = useRefreshAfterOrderActivity();
  return useMutation({
    mutationFn: (input: PlaceOrderInput) => orderApi.placeOrder(input),
    onSuccess: refreshAfterOrderActivity,
  });
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { returnApi } from "@/api/return.api";
import type { ReturnStatus } from "@/types/api";
import { useIsFocused } from "expo-router";

export function useAssignedReturns(returnId?: string) {
  const focused = useIsFocused();
  return useQuery({
    queryKey: returnId ? ["returns", "assigned", returnId] : ["returns", "assigned"],
    queryFn: ({ signal }) => returnApi.getAssignedReturns(signal, returnId),
    enabled: focused,
    // Once a minute while the app is open, as the delivery list is (it was every 20 seconds)
    refetchInterval: 60 * 1000,
  });
}

export function useUpdateReturnStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ returnId, status }: { returnId: string; status: ReturnStatus }) =>
      returnApi.updateReturnStatus(returnId, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["returns"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });
}

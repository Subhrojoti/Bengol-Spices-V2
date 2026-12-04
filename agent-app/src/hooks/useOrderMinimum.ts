import { useIsFocused } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { api } from "@/api/client";

export function useOrderMinimum(consumerId: string) {
  const focused = useIsFocused();
  return useQuery({
    queryKey: ["order-minimum", consumerId],
    enabled: focused && !!consumerId,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      try {
        const { data } = await api.get(`/agent/store/${encodeURIComponent(consumerId)}/order-minimum`, { signal });
        if (data?.success !== true || !Number.isSafeInteger(data.requiredPackets) || data.requiredPackets < 0) {
          throw new Error("Invalid order minimum response");
        }
        return data.requiredPackets as number;
      } catch (error) {
        // Older servers have no store minimum endpoint. A real store 404 is different.
        if (isAxiosError(error) && error.response?.status === 404 && error.response.data?.message === "Route not found") return 0;
        throw error;
      }
    },
  });
}

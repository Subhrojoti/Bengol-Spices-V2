import { QueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failures, error) => {
        if (failures > 0 || !isAxiosError(error) || error.code === "ERR_CANCELED") return false;
        const status = error.response?.status;
        return status === undefined || status === 408 || status >= 500;
      },
      retryDelay: () => 1000 + Math.random() * 1000,
      staleTime: 30 * 1000,
      refetchOnReconnect: true,
    },
    mutations: {
      retry: 0,
    },
  },
});

import { api } from "./client";
import { unwrapList } from "./unwrap";
import type { ReturnRequest } from "@/types/api";

export interface ReturnableItem {
  lineIndex: number;
  orderLineId?: string;
  name: string;
  uom: string;
  orderedQuantity: number;
  remainingQuantity: number;
}
export interface ItemReturnInput {
  reason: string;
  requestId: string;
  items: { lineIndex: number; orderLineId?: string; quantity: number }[];
}

export const returnApi = {
  getReturnOptions: (orderId: string, signal?: AbortSignal): Promise<ReturnableItem[]> => api.get(`/returns/${encodeURIComponent(orderId)}/options`, { signal }).then(r => r.data.items),
  initiateItemsReturn: (orderId: string, input: ItemReturnInput): Promise<{ returnId: string }> => api.post(`/returns/${encodeURIComponent(orderId)}/initiate`, input).then(r => r.data),
  getMyReturns: (signal?: AbortSignal): Promise<ReturnRequest[]> => api.get("/returns/my-returns", { signal }).then((r) => unwrapList<ReturnRequest>(r.data)),
  getLatestForOrder: async (orderId: string, signal?: AbortSignal): Promise<ReturnRequest | null> => {
    const { data } = await api.get("/returns/my-returns", { params: { orderId }, signal });
    return unwrapList<ReturnRequest>(data).find(request => request.orderId === orderId) ?? null;
  },

  // Backend route: POST /returns/:orderId/initiate  { reason }
  // Responds with { success, message, returnId } (no full return object).
  initiateReturn: (orderId: string, reason: string): Promise<{ returnId: string; message: string }> =>
    api
      .post<{ success: boolean; message: string; returnId: string }>(`/returns/${encodeURIComponent(orderId)}/initiate`, { reason })
      .then((r) => ({ returnId: r.data.returnId, message: r.data.message })),

  // 🔥 FIX: backend route is PUT /returns/:returnId/cancel and requires a
  // reason. This sent a POST with no body, which was answered "Route not
  // found", so Cancel Return never worked.
  cancelReturn: (returnId: string, reason = "Cancelled by agent") =>
    api
      .put<{ success: true; message: string }>(`/returns/${encodeURIComponent(returnId)}/cancel`, { reason })
      .then((r) => r.data),
};

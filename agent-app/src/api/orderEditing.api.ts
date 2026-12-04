import { api } from "./client";
import type { Order, OrderProduct, StoreType } from "@/types/api";
export interface EditProduct {
  productId: string;
  name: string;
  title?: string;
  sku?: string;
  category?: string;
  uom: string;
  unitPrice: number;
  minOrderQty: number;
  availableStock: number;
  packetsPerChain?: number;
  pricingUnit?: "chain" | "packet";
}
export interface EditDetails {
  order: Order;
  products: EditProduct[];
  requiredPackets?: number;
  restrictedProducts?: { productId: string; name: string }[];
  pricingReview?: { version: number; previousStoreType?: StoreType; storeType: StoreType } | null;
}
export interface EditAttempt {
  clientRequestId: string;
  expectedRevision: number;
  expectedTotal: number;
  reviewedStoreTypeVersion?: number;
  products: { productId: string; quantity: number }[];
}
export interface OrderChange { _id: string; revision: number; agentId: string; createdAt: string; before: { products: OrderProduct[]; totalAmount: number }; after: { products: OrderProduct[]; totalAmount: number } }
export const orderEditingApi = {
  details: (orderId: string) => api.get<EditDetails>(`/agent/orders/mine/${encodeURIComponent(orderId)}/edit`).then(r => r.data),
  save: (orderId: string, body: EditAttempt) => api.put(`/agent/orders/mine/${encodeURIComponent(orderId)}/edit`, body).then(r => r.data),
  history: (orderId: string, page: number, signal?: AbortSignal) => api.get<{ history: OrderChange[]; pages: number }>(`/agent/orders/mine/${encodeURIComponent(orderId)}/modifications`, { params: { page }, signal }).then(r => r.data),
};

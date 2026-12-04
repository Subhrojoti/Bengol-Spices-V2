import { api } from "./client";
import { unwrapList } from "./unwrap";
import type { Order, OrderListEntry } from "@/types/api";

export interface RazorpaySessionResponse {
  razorpayOrderId: string;
  amount: number;
  key: string;
}

export interface QrSessionResponse {
  qrCodeId: string;
  imageUrl: string;
  amount: number;
}

export interface QrStatusResponse {
  paid: boolean;
  status: "active" | "closed";
  amountReceived: number;
  awaitingSettlement?: boolean;
}

export interface PlaceOrderInput {
  consumerId: string;
  products: { productId: string; name: string; uom: string; quantity: number; unitPrice: number }[];
  paymentMode: "CASH" | "ONLINE" | "QR";
  paidAmount: number;
  latitude?: number;
  longitude?: number;
  /** For a cash order: the same value on a retry gets the order already placed, not a second one. */
  requestId?: string;
}

function orderList(data: unknown): OrderListEntry[] {
  const orders = unwrapList<OrderListEntry>(data);
  if (orders.some(order => typeof order.orderId !== "string" || typeof order.status !== "string" ||
    !Array.isArray(order.products) || order.products.some(product => typeof product?.name !== "string"))) {
    throw new Error("The server returned incomplete order data. Please refresh and try again.");
  }
  return orders;
}

export const orderApi = {
  getCompletedOrders: (signal?: AbortSignal): Promise<OrderListEntry[]> =>
    api.get("/agent/orders/my-orders", { params: { view: "mobile-completed" }, signal })
      .then((r) => orderList(r.data).filter(order => order.dueAmount === 0 && order.status !== "CANCELLED")),

  getOrdersByStore: (consumerId: string, signal?: AbortSignal): Promise<OrderListEntry[]> =>
    api.get(`/agent/orders/store/${encodeURIComponent(consumerId)}`, { params: { view: "mobile" }, signal }).then((r) => orderList(r.data)),

  getDueOrders: (signal?: AbortSignal): Promise<OrderListEntry[]> =>
    api.get("/agent/orders/due-orders", { params: { view: "mobile" }, signal }).then((r) => orderList(r.data)),

  /** One of the agent's own orders, without downloading the whole list. */
  getOrder: (orderId: string, signal?: AbortSignal): Promise<Order> =>
    api.get<{ success: true; order: Order }>(`/agent/orders/mine/${encodeURIComponent(orderId)}`, { signal }).then((r) => {
      const order = r.data?.order;
      if (order?.orderId !== orderId || typeof order.status !== "string" ||
        !Array.isArray(order.products) || order.products.some(product => typeof product?.name !== "string")) {
        throw new Error("Couldn't load the order details. Please try again.");
      }
      return Array.isArray(order.statusHistory) ? order : { ...order, statusHistory: [] };
    }),

  placeOrder: (input: PlaceOrderInput) =>
    api.post<{ success: true; orderId: string }>("/agent/orders", input).then((r) => r.data),

  // ---------- Existing Razorpay checkout flow ----------

  createInitialPayment: (amount: number, orderPayload?: PlaceOrderInput) =>
    api
      .post<{ success: true } & RazorpaySessionResponse>("/agent/orders/razorpay/create-initial-payment", { amount, orderPayload })
      .then((r) => r.data),

  createDuePayment: (orderId: string, amount: number) =>
    api
      .post<{ success: true } & RazorpaySessionResponse>("/agent/orders/razorpay/create", { orderId, amount })
      .then((r) => r.data),

  verifyInitialPaymentAndPlaceOrder: (params: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
    amount: number;
    orderPayload: PlaceOrderInput;
  }) =>
    api
      .post<{ success: true; orderId: string }>("/agent/orders/razorpay/verify-initial-payment", params)
      .then((r) => r.data),

  verifyRazorpayDuePayment: (params: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string; orderId: string; amount: number }) =>
    api.post<{ success: true; message: string }>("/agent/orders/razorpay/verify", params).then((r) => r.data),

  // ---------- QR Code payment flow ----------

  createInitialPaymentQr: (amount: number, orderPayload?: PlaceOrderInput) =>
    api
      .post<{ success: true } & QrSessionResponse>("/agent/orders/razorpay/create-initial-qr", { amount, orderPayload })
      .then((r) => r.data),

  createDuePaymentQr: (orderId: string, amount?: number) =>
    api
      .post<{ success: true } & QrSessionResponse>("/agent/orders/razorpay/create-due-qr", { orderId, amount })
      .then((r) => r.data),

  recoverDuePaymentQr: (orderId: string, signal?: AbortSignal) =>
    api.get<{ qr: QrSessionResponse | null; blocked: boolean }>(`/agent/orders/mine/${encodeURIComponent(orderId)}/payment-qr`, { signal }).then(r => r.data),

  closeDuePaymentQr: (orderId: string, qrCodeId: string) =>
    api.post<{ closed: boolean; paid: boolean }>(`/agent/orders/mine/${encodeURIComponent(orderId)}/payment-qr/${encodeURIComponent(qrCodeId)}/close`).then(r => r.data),

  checkQrPaymentStatus: (qrCodeId: string, signal?: AbortSignal) =>
    api
      .get<{ success: true } & QrStatusResponse>(`/agent/orders/razorpay/qr-status/${encodeURIComponent(qrCodeId)}`, { signal })
      .then((r) => r.data),

  verifyQrAndPlaceOrder: (qrCodeId: string, amount: number, orderPayload: PlaceOrderInput) =>
    api
      .post<{ success: true; orderId: string }>("/agent/orders/razorpay/verify-qr-and-place-order", {
        qrCodeId,
        amount,
        orderPayload,
      })
      .then((r) => r.data),

  verifyDueQrPayment: (qrCodeId: string, orderId: string) =>
    api
      .post<{ success: true; message: string }>("/agent/orders/razorpay/verify-due-qr", { qrCodeId, orderId })
      .then((r) => r.data),

  updateDeliveryStatus: (orderId: string, status: string) =>
    api.put<{ success: true; message: string }>(`/agent/orders/${encodeURIComponent(orderId)}/delivery-status`, { status }).then((r) => r.data),

  collectCashPayment: (orderId: string, amount: number, clientRequestId?: string) =>
    api
      .post<{ success: true; message: string }>(`/agent/orders/${encodeURIComponent(orderId)}/collect-payment`, {
        amount,
        clientRequestId,
        method: "CASH",
        paymentMode: "CASH",
      })
      .then((r) => r.data),
};

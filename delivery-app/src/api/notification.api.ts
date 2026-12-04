import { api } from "./client";
import type { AppNotification } from "@/types/api";
import { record, records } from "@/utils/responseData";

export const notificationApi = {
  getMyNotifications: (signal?: AbortSignal) => api.get<AppNotification[]>("/api/notifications", { signal }).then((r) => records<AppNotification>(r.data)),
  getUnreadCount: async (signal?: AbortSignal) => {
    const { data } = await api.get<unknown>("/api/notifications", { params: { view: "unread" }, signal });
    if (Array.isArray(data)) return records<AppNotification>(data).filter(row => !row.isRead).length;
    const count = record(data).unreadCount;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      throw new Error("Couldn't load the unread count. Please refresh.");
    }
    return count;
  },
  markAsRead: (id: string) => api.patch<{ message: string }>(`/api/notifications/${encodeURIComponent(id)}/read`).then((r) => r.data),
};

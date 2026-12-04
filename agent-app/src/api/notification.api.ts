import { api } from "./client";
import { unwrapList } from "./unwrap";
import type { AppNotification } from "@/types/api";

export const notificationApi = {
  // This endpoint returns a bare array (not wrapped in {success, data}) —
  // unwrapList handles both shapes safely either way.
  getMyNotifications: (signal?: AbortSignal): Promise<AppNotification[]> =>
    api.get("/api/notifications", { signal }).then((r) => unwrapList<AppNotification>(r.data)),
  getUnreadCount: async (signal?: AbortSignal): Promise<number> => {
    const { data } = await api.get("/api/notifications", { params: { view: "unread" }, signal });
    // Older servers return the notification list even when given the view parameter.
    if (Array.isArray(data)) return unwrapList<AppNotification>(data).filter(notification => !notification.isRead).length;
    if (!Number.isSafeInteger(data?.unreadCount) || data.unreadCount < 0) throw new Error("Couldn't load unread notifications.");
    return data.unreadCount;
  },
  markAsRead: (id: string) => api.patch<{ message: string }>(`/api/notifications/${encodeURIComponent(id)}/read`).then((r) => r.data),
};

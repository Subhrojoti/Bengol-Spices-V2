import Constants from "expo-constants";
import { AppState, Platform } from "react-native";
import { API_URL } from "@/api/baseUrl";
import { tokenStorage } from "@/utils/tokenStorage";

export function subscribeMobilePush() {
  let disposed = false;
  let pending = false;
  let registered = false;
  let listener: { remove(): void } | undefined;
  async function register() {
    if (pending || registered || disposed || Platform.OS === "web" || Constants.executionEnvironment === "storeClient") return;
    pending = true;
    try {
      const session = await tokenStorage.get();
      if (!session) return;
      const notifications = await import("expo-notifications");
      if (Platform.OS === "android") await notifications.setNotificationChannelAsync("updates", {
        name: "Business updates", importance: notifications.AndroidImportance.DEFAULT,
      });
      const permission = await notifications.getPermissionsAsync();
      if (!permission.granted && (!permission.canAskAgain || !(await notifications.requestPermissionsAsync()).granted)) return;
      const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
      if (!projectId || disposed) return;
      const { data } = await notifications.getExpoPushTokenAsync({ projectId });
      if (disposed || await tokenStorage.get() !== session) return;
      const response = await fetch(API_URL + "/api/notifications/device", { method: "PUT",
        headers: { Authorization: "Bearer " + session, "Content-Type": "application/json" },
        body: JSON.stringify({ token: data }) });
      registered = response.ok;
      if (!disposed && !listener) listener = notifications.addPushTokenListener(() => { registered = false; void register(); });
    } catch { /* Inbox stays available offline. Retry when the app returns to the foreground. */ }
    finally { pending = false; }
  }
  void register();
  const state = AppState.addEventListener("change", value => { if (value === "active") void register(); });
  return () => { disposed = true; state.remove(); listener?.remove(); };
}

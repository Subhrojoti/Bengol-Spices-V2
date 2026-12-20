import { useEffect, useRef, useState } from "react";
import { Alert, AppState, Pressable, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { api, getErrorMessage } from "@/api/client";
import { dutyAvailable, readDuty, startDuty, endDuty, type DutyView } from "@/utils/dutyTracking";

const key = ["delivery-duty"] as const;
const read = async () => await dutyAvailable() ? readDuty() : null;
const india = { timeZone: "Asia/Kolkata" };
const localDay = (date: Date) => new Intl.DateTimeFormat("en-CA", india).format(date);

function DutyHistory() {
  const history = useQuery({
    queryKey: ["delivery-duty-history"],
    queryFn: async () => {
      const from = localDay(new Date(Date.now() - 6 * 86_400_000));
      const to = localDay(new Date());
      return (await api.get<{ shifts: (NonNullable<DutyView["shift"]> & { seconds: number })[] }>("/delivery-partner/duty/history", { params: { from, to } })).data;
    },
    retry: false,
  });
  if (history.isError) return <Pressable accessibilityRole="button" onPress={() => void history.refetch()}><Text className="font-sans text-xs text-chili-700">Could not load history. Tap to retry.</Text></Pressable>;
  if (history.isPending) return <Text className="font-sans text-xs text-ink-500">Loading duty history…</Text>;
  if (!history.data.shifts.length) return <Text className="font-sans text-xs text-ink-500">No shifts recorded in the last seven days.</Text>;
  return <View className="gap-1">
    {history.data.shifts.map(shift => <View key={shift.id} className="border-t border-sand py-2">
      <Text className="font-sans-semibold text-xs text-ink">{new Date(shift.startedAt).toLocaleString("en-IN", { ...india, dateStyle: "medium", timeStyle: "short" })}</Text>
      <Text className="font-sans text-xs text-ink-500">{shift.open ? "On duty" : `${Math.floor(shift.seconds / 3600)}h ${Math.floor(shift.seconds / 60) % 60}m · Ended ${new Date(shift.endedAt!).toLocaleString("en-IN", { ...india, dateStyle: "medium", timeStyle: "short" })}`}</Text>
    </View>)}
  </View>;
}

export function DutyLifecycle() {
  const { isAuthenticated } = useAuth();
  const client = useQueryClient();
  useEffect(() => {
    if (!isAuthenticated) return;
    const refresh = () => { void client.fetchQuery({ queryKey: key, queryFn: read, retry: false }).catch(() => {}); };
    refresh();
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") return;
      refresh();
    });
    return () => subscription.remove();
  }, [client, isAuthenticated]);
  return null;
}

function DutyTimer({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const text = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
  return <Text className="font-sans-semibold text-sm text-ink">{text}</Text>;
}

export function DeliveryDutyCard() {
  const client = useQueryClient();
  const focused = useIsFocused();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const running = useRef(false);
  const query = useQuery({
    queryKey: key,
    queryFn: read,
    retry: false,
    refetchInterval: query => focused && (query.state.data?.shift || query.state.data?.pendingClockOut) && !running.current ? 30_000 : false,
  });
  const data = query.data;
  const on = !!data?.shift && !data.pendingClockOut;
  const stale = data?.lastLocation && Date.now() - data.lastLocation.capturedAt > Math.max(180, data.intervalSeconds * 3) * 1000;
  const run = async (change: () => Promise<DutyView>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    // Cancel a foreground read before replacing its state with a user action.
    await client.cancelQueries({ queryKey: key });
    try {
      client.setQueryData(key, await change());
      void client.invalidateQueries({ queryKey: ["delivery-duty-history"] });
    }
    catch (error) {
      setMessage(getErrorMessage(error, "Could not update duty. Try again."));
      void client.invalidateQueries({ queryKey: key });
    } finally { running.current = false; setBusy(false); }
  };
  const confirmStart = () => Alert.alert(
    "Share location while on duty?",
    "Bengol Delivery shares your location with authorised office staff while you are on duty, including with the screen locked or the app in the background. Go off duty to stop sharing.",
    [{ text: "Cancel", style: "cancel" }, { text: "Start duty", onPress: () => void run(startDuty) }],
  );

  if (data === null) return null;
  return <View className="mx-5 mb-3 gap-2 rounded-2xl border border-sand bg-white px-4 py-3.5">
    <View className="flex-row flex-wrap items-center justify-between gap-2">
      <Text className="font-display-bold text-base text-ink">Duty status</Text>
      {on && focused && <DutyTimer startedAt={data!.shift!.startedAt} />}
    </View>
    <View className="flex-row rounded-xl bg-cream p-1" accessibilityLabel="Duty status">
      <Pressable accessibilityRole="button" accessibilityState={{ selected: on, disabled: busy || !data || on || data.pendingClockOut }} onPress={confirmStart}
        disabled={busy || !data || on || data.pendingClockOut} className={`flex-1 items-center rounded-lg p-2.5 ${on ? "bg-cardamom-700" : ""}`}>
        <Text className={`font-sans-bold text-sm ${on ? "text-white" : "text-cardamom-700"}`}>On Duty</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: !on, disabled: busy || !on || data?.shift?.onThisDevice !== true }}
        onPress={() => void run(() => endDuty())} disabled={busy || !on || data?.shift?.onThisDevice !== true}
        className={`flex-1 items-center rounded-lg p-2.5 ${data && !on ? "bg-maroon-700" : ""}`}>
        <Text className={`font-sans-bold text-sm ${data && !on ? "text-white" : "text-maroon-700"}`}>Off Duty</Text>
      </Pressable>
    </View>
    <Text className="font-sans text-xs text-ink-500">
      {busy ? "Updating duty status…" : query.isPending ? "Checking duty status…" :
        data?.pendingClockOut ? "Tracking stopped. Clock-out will sync when you’re online." :
        on && !data?.shift?.onThisDevice ? "Duty is active on another device. Use that device to clock out." :
        on && !data?.tracking ? "GPS updates are paused. Check location permissions and reopen the app." :
        on && data?.pendingLocations ? `${data.pendingLocations} GPS updates saved for sync.` :
        on && stale ? "Waiting for a recent, accurate GPS reading." :
        on ? `Sharing location while on duty${data?.lastLocation ? ` · Last fix ${new Date(data.lastLocation.capturedAt).toLocaleTimeString()}` : ""}` :
        query.isError ? "Could not check duty status. Try again." : "Location permission is required to start duty."}
    </Text>
    {message && <Text accessibilityRole="alert" className="font-sans text-xs text-chili-700">{message}</Text>}
    {(query.isError || data?.pendingClockOut || (on && data?.shift?.onThisDevice && !data?.tracking)) && <Pressable accessibilityRole="button"
      onPress={() => void query.refetch()} disabled={query.isFetching}>
      <Text className="py-1.5 font-sans-bold text-xs text-maroon-700">Retry duty sync</Text>
    </Pressable>}
    {data && <Pressable accessibilityRole="button" accessibilityState={{ expanded: historyExpanded }} onPress={() => setHistoryExpanded(value => !value)}>
      <Text className="py-1.5 font-sans-bold text-xs text-maroon-700">{historyExpanded ? "Hide duty history" : "Duty history · Last 7 days"}</Text>
    </Pressable>}
    {historyExpanded && <DutyHistory />}
  </View>;
}

import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Image, Modal, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import { useQueryClient } from "@tanstack/react-query";
import { api, getErrorMessage } from "@/api/client";
import { Button } from "@/components/ui/Button";
import { qrAmount, savedQr, type DeliveryQr } from "@/utils/qrPayment";
import { toast } from "@/utils/toast";
import { useIsFocused } from "expo-router";

interface Props { actorId?: string; orderId: string; amountText: string; dueAmount: number; disabled: boolean; onBlocked: (blocked: boolean) => void; onRecorded: () => void }
const money = (amount: number) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export function DeliveryQrCollection({ actorId, orderId, amountText, dueAmount, disabled, onBlocked, onRecorded }: Props) {
  const focused = useIsFocused();
  const [qr, setQr] = useState<DeliveryQr | null>(null), [visible, setVisible] = useState(false), [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [revision, setRevision] = useState(0), [ratio, setRatio] = useState(0.77);
  const [imageState, setImageState] = useState<"loading" | "ready" | "failed">("loading");
  const [imageRetry, setImageRetry] = useState(0);
  const alive = useRef(true), running = useRef(false), client = useQueryClient(), window = useWindowDimensions();
  const statusRead = useRef<AbortController | null>(null);
  const localOnlyQrId = useRef<string | null>(null);
  const key = `delivery-qr.${actorId || "unknown"}.${orderId}`.replace(/[^A-Za-z0-9._-]/g, "_");
  const base = `/delivery-partner/orders/${encodeURIComponent(orderId)}/payment-qr`;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    onBlocked(true); setReady(false); setQr(null); localOnlyQrId.current = null;
    if (actorId) Promise.all([SecureStore.getItemAsync(key), api.get<{ qr: DeliveryQr | null }>(base, { signal: controller.signal })]).then(async ([value, response]) => {
      if (controller.signal.aborted) return;
      if (response.data?.qr === undefined) throw new Error("Incomplete QR recovery response");
      const recovered = response.data.qr ? savedQr(JSON.stringify(response.data.qr)) : value ? savedQr(value) : null;
      if (recovered) await SecureStore.setItemAsync(key, JSON.stringify(recovered));
      if (controller.signal.aborted) return;
      if (recovered && !response.data.qr) localOnlyQrId.current = recovered.qrCodeId;
      setQr(recovered); setReady(true); onBlocked(Boolean(recovered));
    }).catch(() => { if (!controller.signal.aborted) setError("Could not restore QR recovery. Retry before collecting another payment."); });
    return () => controller.abort();
  }, [actorId, key, base, revision, onBlocked]);
  useEffect(() => {
    let current = true; setRatio(0.77); setImageState("loading");
    if (qr?.imageUrl) Image.getSize(qr.imageUrl, (width, height) => { if (current && alive.current && width > 0 && height > 0) setRatio(width / height); }, () => {});
    return () => { current = false; };
  }, [qr?.imageUrl]);
  const invalidate = useCallback(() => Promise.all(["collections", "orders", "dashboard", "history"].map(query => client.invalidateQueries({ queryKey: [query] }))), [client]);
  const remove = async () => {
    await SecureStore.deleteItemAsync(key);
    if (alive.current) { setQr(null); setVisible(false); setError(""); onBlocked(true); setReady(false); setRevision(n => n + 1); }
  };
  const reconcile = async (currentQr: DeliveryQr) => {
    const controller = new AbortController();
    statusRead.current = controller;
    try {
      const response = await api.get<{ paid: boolean; closed: boolean; hasFunds?: boolean; awaitingSettlement?: boolean }>(`${base}/${currentQr.qrCodeId}`, { signal: controller.signal });
      if (controller.signal.aborted) return false;
      if (typeof response.data?.paid !== "boolean" || typeof response.data.closed !== "boolean") {
        throw new Error("Could not confirm this QR. Retry it before collecting again.");
      }
      // Only the status read follows screen visibility. Finish verification
      // once funds have been observed, even if the phone goes inactive.
      statusRead.current = null;
      if (response.data.paid || response.data.hasFunds) {
        await api.post(`${base}/${currentQr.qrCodeId}/verify`);
        await invalidate(); await remove();
        if (alive.current) { onRecorded(); toast.success("UPI payment confirmed", `${money(currentQr.amount)} verified by the payment gateway`); }
      } else if (response.data.closed) {
        await remove();
        if (alive.current) setError("This QR closed without payment. Check the outstanding balance before generating another.");
      } else if (response.data.awaitingSettlement) {
        if (alive.current) {
          setVisible(false);
          setError("The gateway is still checking this QR. Wait and check again before collecting.");
        }
      } else return true;
    } catch (e) {
      if (controller.signal.aborted) return false;
      const body = (e as { response?: { data?: { refunded?: boolean; terminal?: boolean } } }).response?.data;
      let message = getErrorMessage(e, "Could not confirm this QR. Retry it; do not collect again.");
      if (body?.refunded === true || body?.terminal === true) {
        try { await remove(); await invalidate(); }
        catch { message = "Could not clear the saved QR. Retry this QR before collecting again."; }
      }
      if (alive.current) setError(message);
    } finally { if (statusRead.current === controller) statusRead.current = null; }
    return false;
  };
  const check = async () => {
    if (!qr || running.current || !focused || AppState.currentState !== "active") return;
    running.current = true; setBusy(true); setError("");
    try { await reconcile(qr); }
    finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const checkRef = useRef(check); checkRef.current = check;
  useEffect(() => {
    if (!focused) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => { clearInterval(timer); timer = undefined; statusRead.current?.abort(); };
    const start = () => {
      // A callback may have already settled the QR while this device was off.
      // Check the stored attempt once before asking the collector to resume it.
      if (qr && qr.qrCodeId === localOnlyQrId.current && !running.current) {
        localOnlyQrId.current = null;
        void checkRef.current();
      }
      if (visible && qr && timer === undefined) timer = setInterval(() => void checkRef.current(), 3000);
    };
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") start(); else stop();
    });
    return () => { subscription.remove(); stop(); };
  }, [visible, qr, focused]);
  const open = async () => {
    if (!actorId || running.current || !ready || !focused || AppState.currentState !== "active") return;
    if (!qr && (disabled || qrAmount(amountText, dueAmount) === null)) return;
    running.current = true; setBusy(true); setError(""); onBlocked(true);
    let created = qr;
    try {
      if (created) {
        if (await reconcile(created) && alive.current) setVisible(true);
        return;
      }
      const response = await api.post<DeliveryQr & { reused?: boolean }>(base, { amount: qrAmount(amountText, dueAmount) });
      created = response.data;
      // Persist before displaying a payable image. Resume/retry this identifier
      // after uncertain replies instead of asking the customer to pay twice.
      const validated = savedQr(JSON.stringify(created));
      if (alive.current) setQr(validated);
      await SecureStore.setItemAsync(key, JSON.stringify(validated));
      if (!response.data.reused && alive.current) setVisible(true);
    } catch (e) {
      // A timed-out create may already have produced a payable QR. Reconcile
      // server/local recovery before allowing Cash, another QR or recorded UPI.
      if (alive.current) { setError(getErrorMessage(e)); onBlocked(true); setReady(false); setRevision(n => n + 1); }
    }
    finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const closeUnpaid = async () => {
    if (!qr || running.current) return;
    running.current = true; setBusy(true); setError("");
    try {
      const result = await api.post<{ paid: boolean; closed: boolean }>(`${base}/${qr.qrCodeId}/close`);
      if (result.data.paid) { if (alive.current) setError("A payment reached this QR. Use Check payment to finish recording it; do not collect again."); }
      else if (result.data.closed) await remove();
      else if (alive.current) setError("The gateway is still checking this QR. Wait and check again before collecting.");
    } catch (e) { if (alive.current) setError(getErrorMessage(e)); }
    finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const width = Math.max(160, Math.min(280, window.width - 80, window.height * 0.48 * ratio));
  return <View className="mb-3 gap-2">
    {!ready ? error ? <Button label="Retry QR recovery" variant="outline" disabled={!actorId} onPress={() => { setError(""); setRevision(n => n + 1); }} /> : <Text className="font-sans text-xs text-ink-500">Loading QR recovery…</Text> : (qr || dueAmount >= 1) && <Button label={qr ? `Resume UPI QR (${money(qr.amount)})` : "Collect using UPI QR"} variant="secondary" loading={busy} disabled={!qr && (disabled || qrAmount(amountText, dueAmount) === null)} onPress={() => void open()} fullWidth />}
    {!qr && ready && dueAmount > 0 && <Text className="font-sans text-xs text-ink-500">QR payments start at ₹1 and are verified automatically after the gateway confirms payment.</Text>}
    {qr && <Text className="font-sans-semibold text-xs text-saffron-700">A QR is pending. Resume it or close it safely before recording another collection.</Text>}
    {error && !visible && <Text accessibilityRole="alert" className="font-sans text-xs text-chili-700">{error}</Text>}
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setVisible(false)}><SafeAreaView className="flex-1 bg-cream" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between gap-3 px-5 py-3"><Text className="shrink font-display-bold text-xl text-ink">UPI QR collection</Text><Button label="Hide QR" size="sm" variant="outline" onPress={() => setVisible(false)} /></View>
      <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16 }}>
        <Text className="text-center font-sans text-sm text-ink-500">{orderId}</Text><Text className="font-display-bold text-3xl text-ink">{money(qr?.amount || 0)}</Text>
        {qr && imageState !== "failed" && <Image key={imageRetry} accessibilityLabel="UPI payment QR code" source={{ uri: qr.imageUrl }} resizeMode="contain" style={{ width, aspectRatio: ratio, backgroundColor: "white" }}
          onLoadStart={() => setImageState("loading")} onLoad={() => setImageState("ready")} onError={() => setImageState("failed")} />}
        {qr && imageState === "loading" && <ActivityIndicator accessibilityLabel="Loading payment QR code" />}
        {qr && imageState === "failed" && <>
          <Text accessibilityRole="alert" className="text-center font-sans text-sm text-chili-700">Could not load the QR image. Check your connection and reload the same code.</Text>
          <Button label="Reload QR image" variant="outline" onPress={() => { setImageState("loading"); setImageRetry(n => n + 1); }} />
        </>}
        <Text className="text-center font-sans text-sm text-ink-500">Ask the customer to scan with their UPI app. Payment is recorded only after gateway confirmation.</Text>
        {busy && <ActivityIndicator />}{error && <Text accessibilityRole="alert" className="text-center font-sans text-sm text-chili-700">{error}</Text>}
        <Button label="Check payment" loading={busy} onPress={() => void check()} fullWidth />
        <Button label="Close unpaid QR" variant="outline" disabled={busy} onPress={() => void closeUnpaid()} fullWidth />
        <Text className="text-center font-sans text-xs text-ink-500">Hiding keeps this QR saved. If the customer already paid, retry this same QR instead of collecting again.</Text>
      </ScrollView>
    </SafeAreaView></Modal>
  </View>;
}

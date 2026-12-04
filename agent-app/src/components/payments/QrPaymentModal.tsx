import { useEffect, useRef, useState } from "react";
import { AppState, View, Text, Image, Modal, Pressable, ActivityIndicator, ScrollView, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { X, CheckCircle2, QrCode as QrCodeIcon, RotateCw } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import { orderApi } from "@/api/order.api";
import { formatCurrency } from "@/utils/currency";
import { getErrorMessage } from "@/api/client";
import { colors } from "@/theme/colors";

const POLL_INTERVAL_MS = 3000;
// Razorpay's branded QR image is a tall portrait card (logo header, QR
// pattern, UPI app icons, business name) — this is a reasonable default
// aspect ratio (width/height) used until the real image loads and reports
// its actual dimensions, at which point it's corrected automatically.
const DEFAULT_QR_ASPECT_RATIO = 0.56;
/* The card is tall (a portrait image), so on a small phone, or with large
   text, the screen could not hold it with the amount above and the
   instructions below: they ran over the title and off the bottom. It is
   kept to about half the screen's height, and the screen scrolls if what
   is left still does not fit. */
const qrWidthFor = (window: { width: number; height: number }, aspectRatio: number) =>
  Math.max(160, Math.min(300, window.width - 80, Math.round(window.height * 0.5 * aspectRatio)));

interface QrPaymentModalProps {
  visible: boolean;
  qrCodeId: string | null;
  imageUrl: string | null;
  amount: number;
  /** Shown under the amount — customize per flow (e.g. "for this order" vs "remaining balance"). */
  subtitle?: string;
  checkBeforeShowing?: boolean;
  onClose: () => void;
  /**
   * Called once polling confirms the QR has been paid, to record the payment.
   * Resolves true when it was recorded; false leaves a "Try again" button.
   */
  onPaid: () => Promise<boolean>;
}

interface Confirmation {
  id: string;
  record: () => Promise<boolean>;
  running: boolean;
  started: boolean;
  done: boolean;
}

export function QrPaymentModal({ visible, qrCodeId, imageUrl, amount, subtitle, checkBeforeShowing = false, onClose, onPaid }: QrPaymentModalProps) {
  const [paid, setPaid] = useState(false);
  const [pollError, setPollError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmFailed, setConfirmFailed] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(DEFAULT_QR_ASPECT_RATIO);
  const QR_WIDTH = qrWidthFor(useWindowDimensions(), aspectRatio);
  // Set the moment a poll first reports the QR paid, so it is acted on once
  const paidHandledRef = useRef(false);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;
  const currentQr = useRef(qrCodeId);
  currentQr.current = qrCodeId;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const confirmation = useRef<Confirmation | null>(null);
  const [expired, setExpired] = useState(false);
  const [scanReady, setScanReady] = useState(!checkBeforeShowing);

  const confirmPayment = async (attempt = confirmation.current) => {
    if (!attempt || attempt.running || attempt.done) return;
    attempt.running = true; attempt.started = true;
    const isCurrent = () => mounted.current && currentQr.current === attempt.id;
    if (isCurrent()) { setConfirming(true); setConfirmFailed(false); }
    // Bind the callback to the paid QR. A newer session must never replace it
    // while the success display or a slow confirmation is in progress.
    const recorded = await Promise.resolve().then(attempt.record).catch(() => false);
    attempt.running = false; attempt.done = recorded;
    if (isCurrent()) { setConfirming(false); setConfirmFailed(!recorded); }
  };

  useEffect(() => {
    let active = true;
    setAspectRatio(DEFAULT_QR_ASPECT_RATIO);
    if (!imageUrl) return;
    Image.getSize(
      imageUrl,
      (width, height) => {
        if (active && width > 0 && height > 0) setAspectRatio(width / height);
      },
      () => {
        // Keep the default ratio if this fails — still looks reasonable.
      },
    );
    return () => { active = false; };
  }, [imageUrl]);

  useEffect(() => {
    if (!visible || !qrCodeId) {
      if (checkBeforeShowing) setScanReady(false);
      return;
    }

    setPollError(null);
    setExpired(false);
    const saved = confirmation.current;
    if (saved?.id === qrCodeId) {
      // Hiding/reopening a paid QR keeps its in-flight confirmation and retry.
      setPaid(true); paidHandledRef.current = true;
      setConfirming(saved.running);
      setConfirmFailed(saved.started && !saved.running && !saved.done);
      return;
    }
    confirmation.current = null;
    setPaid(false); setConfirmFailed(false); setConfirming(false);
    paidHandledRef.current = false;

    // 🔥 FIX: a status check slower than the 3s interval overlapped the next
    // one, and both could report "paid" — recording the payment twice, which
    // for a new order could place the order twice. One check runs at a time
    // now, and only the first "paid" is acted on.
    let stopped = false;
    let interval: ReturnType<typeof setInterval> | undefined;
    let request: AbortController | undefined;
    const stopPolling = () => {
      clearInterval(interval);
      interval = undefined;
      request?.abort();
    };
    const checkPayment = async () => {
      if (request || stopped || paidHandledRef.current || AppState.currentState === "background" || AppState.currentState === "inactive") return;
      const check = new AbortController();
      request = check;
      try {
        const result = await orderApi.checkQrPaymentStatus(qrCodeId, check.signal);
        if (stopped || check.signal.aborted || paidHandledRef.current) return;
        setPollError(null);
        if (!result.paid) {
          if (checkBeforeShowing && result.status !== "active" && result.status !== "closed") {
            setScanReady(false);
            setPollError("Could not confirm this QR. Wait and check again before collecting.");
            return;
          }
          if (result.awaitingSettlement) {
            setScanReady(false);
            setPollError("Razorpay is still checking this payment. Wait before collecting again.");
            return;
          }
          if (result.status === "closed") {
            stopped = true;
            stopPolling();
            setExpired(true);
          } else setScanReady(true);
          return;
        }
        paidHandledRef.current = true;
        const attempt: Confirmation = { id: qrCodeId, record: onPaidRef.current, running: false, started: false, done: false };
        confirmation.current = attempt;
        stopPolling();
        setPaid(true);
        // Brief pause so the person sees the "Paid" confirmation before we move on.
        // Not cancelled by closing the modal: the money has been received and
        // still has to be recorded.
        setTimeout(() => void confirmPayment(attempt), 900);
      } catch (e) {
        // Transient network hiccups shouldn't stop polling — just surface a
        // quiet hint and keep trying on the next tick.
        if (!stopped && !check.signal.aborted) setPollError(getErrorMessage(e, "Having trouble checking payment status."));
      } finally {
        request = undefined;
      }
    };
    const startPolling = () => {
      if (!interval && !stopped && !paidHandledRef.current) {
        interval = setInterval(checkPayment, POLL_INTERVAL_MS);
        if (checkBeforeShowing) void checkPayment();
      }
    };
    if (AppState.currentState !== "background" && AppState.currentState !== "inactive") startPolling();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") startPolling();
      else stopPolling();
    });

    return () => {
      stopped = true;
      stopPolling();
      subscription.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, qrCodeId, checkBeforeShowing]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-cream" edges={["top", "bottom"]}>
        <View className="flex-row items-center justify-between px-5 pt-3">
          <Text className="font-display-bold text-xl text-ink">Scan to Pay</Text>
          <Pressable onPress={onClose} className="h-9 w-9 items-center justify-center rounded-full bg-white" hitSlop={8}>
            <X size={18} color={colors.ink.DEFAULT} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, paddingVertical: 16 }}>
          {paid ? (
            <View className="items-center">
              <View className="h-20 w-20 items-center justify-center rounded-full bg-cardamom-100">
                <CheckCircle2 size={40} color={colors.cardamom[600]} />
              </View>
              <Text className="mt-4 font-display-bold text-xl text-ink">Payment Received</Text>
              <Text className="mt-1 font-sans text-sm text-ink-500">{formatCurrency(amount)} confirmed</Text>
              {confirming ? (
                <View className="mt-4 flex-row items-center gap-2">
                  <ActivityIndicator size="small" color={colors.saffron[600]} />
                  <Text className="font-sans-medium text-sm text-ink-500">Recording the payment…</Text>
                </View>
              ) : confirmFailed ? (
                <>
                  <Text className="mt-4 text-center font-sans text-xs text-chili-600">
                    The money was received but couldn't be recorded yet. Don't generate a new QR — try again here.
                  </Text>
                  <Button
                    label="Try again"
                    icon={<RotateCw size={15} color={colors.white} />}
                    onPress={() => void confirmPayment()}
                    className="mt-3"
                  />
                </>
              ) : null}
            </View>
          ) : (
            <>
              <Text className="font-sans-semibold text-sm text-ink-500">Amount to pay</Text>
              <Text className="mt-1 font-display-black text-4xl text-ink">{formatCurrency(amount)}</Text>
              {subtitle ? <Text className="mt-1 font-sans text-xs text-ink-500">{subtitle}</Text> : null}

              {scanReady && !expired && <View
                className="mt-6 items-center justify-center rounded-3xl border border-sand bg-white p-4"
                style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, elevation: 2 }}
              >
                {imageUrl ? (
                  <Image
                    source={{ uri: imageUrl }}
                    style={{ width: QR_WIDTH, aspectRatio, borderRadius: 12 }}
                    resizeMode="contain"
                  />
                ) : (
                  <View style={{ width: QR_WIDTH, aspectRatio }} className="items-center justify-center">
                    <QrCodeIcon size={48} color={colors.ink[300]} />
                  </View>
                )}
              </View>}

              {!expired && <View className="mt-5 flex-row items-center gap-2">
                <ActivityIndicator size="small" color={colors.saffron[600]} />
                <Text className="font-sans-medium text-sm text-ink-500">{scanReady ? "Waiting for payment…" : "Checking QR status…"}</Text>
              </View>}
              <Text className="mt-2 text-center font-sans text-xs text-ink-500">
                {expired ? "This QR has expired or closed without payment. Close it and generate a new code." : scanReady ? "Ask the store owner to scan this with any UPI app (Google Pay, PhonePe, Paytm). This updates automatically the moment they pay — no need to confirm manually." : "The code will appear once its status is confirmed."}
              </Text>
              {pollError ? <Text className="mt-2 text-center font-sans text-xs text-chili-600">{pollError}</Text> : null}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

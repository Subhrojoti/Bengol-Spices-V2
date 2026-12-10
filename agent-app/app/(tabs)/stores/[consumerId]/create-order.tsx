import { groupPacks, PackSizeGroup, type PackGroup } from "@/components/products/PackSizeGroup";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { useQueryClient } from "@tanstack/react-query";
import { advancePaymentAmount } from "@/utils/paymentAmount";
import { View, Text, Image, FlatList, Pressable, Modal } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ChevronLeft, Plus, Trash2, X, PackageSearch, Wallet2, Landmark, QrCode as QrCodeIcon } from "lucide-react-native";
import { Button, IconButton } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { QuantityStepper } from "@/components/ui/QuantityStepper";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { LoadingState, EmptyState, ErrorState } from "@/components/ui/States";
import { RazorpayCheckout, type RazorpaySuccessPayload } from "@/components/payments/RazorpayCheckout";
import { QrPaymentModal } from "@/components/payments/QrPaymentModal";
import { UnrecordedPaymentModal } from "@/components/payments/UnrecordedPaymentModal";
import { ProductDetailModal } from "@/components/products/ProductDetailModal";
import { ProductThumbnail } from "@/components/products/ProductThumbnail";
import { ProductSearchControls, OrderProductEmptyState } from "@/components/products/ProductSearchControls";
import { useCatalog } from "@/hooks/useCatalog";
import { useProductSearch } from "@/hooks/useProductSearch";
import { useOrderMinimum } from "@/hooks/useOrderMinimum";
import { OrderMinimumSummary } from "@/components/products/OrderMinimumSummary";
import { orderMinimumProblem, orderPacketCount } from "@/utils/aggregateOrderMinimum";
import { useProfile } from "@/hooks/useAgent";
import { usePlaceOrder, useRefreshAfterOrderActivity } from "@/hooks/useOrders";
import { orderApi, type PlaceOrderInput, type RazorpaySessionResponse, type QrSessionResponse } from "@/api/order.api";
import { formatCurrency } from "@/utils/currency";
import { formatQuantity, unitForCounting } from "@/utils/uom";
import { formatProductPrice, isLocationPrice, resolveProductPrice } from "@/utils/pricing";
import { getErrorMessage, isRetryableFailure, isSettledPaymentFailure } from "@/api/client";
import { sizedImage } from "@/utils/image";
import { newRequestId } from "@/utils/requestId";
import { readCashCheckout, saveCashCheckout, clearCashCheckout, type CashCheckout } from "@/utils/cashCheckout";
import { toast } from "@/utils/toast";
import { colors } from "@/theme/colors";
import type { CartItem, PublicProduct, StoreType } from "@/types/api";

type PaymentMethod = "CASH" | "ONLINE" | "QR";

/* An online payment Razorpay has taken whose order is not placed yet, with
   everything needed to ask again: the payment, and the order exactly as it
   was when it was paid for. */
interface UnrecordedOnlinePayment {
  payment: RazorpaySuccessPayload;
  sessionAmount: number;
  orderPayload: PlaceOrderInput;
  paidNow: number;
  problem: string;
}

export default function CreateOrderRoute() {
  const params = useLocalSearchParams<{ consumerId: string; storeName: string; storeType: StoreType }>();
  return <CreateOrderScreen key={params.consumerId} {...params} />;
}

function CreateOrderScreen({ consumerId, storeName, storeType }: { consumerId: string; storeName?: string; storeType?: StoreType }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const refreshAfterOrderActivity = useRefreshAfterOrderActivity();
  const resolvedStoreType = (storeType ?? "RETAILER") as StoreType;

  const [cart, setCart] = useState<CartItem[]>([]);
  const cartQuantities = useMemo(() => new Map(cart.map(item => [item.productId, item.quantity])), [cart]);
  const minimum = useOrderMinimum(consumerId);
  const packetCount = useMemo(() => orderPacketCount(cart), [cart]);
  const requiredPackets = minimum.isError ? undefined : minimum.data;
  const aggregateProblem = requiredPackets === undefined ? "Wait for the store minimum to load." : orderMinimumProblem(requiredPackets, packetCount);
  const refreshMinimumOnRejection = (error: unknown) => {
    if (isAxiosError(error) && [400, 409].includes(error.response?.status || 0)) void minimum.refetch();
  };
  const [pickerOpen, setPickerOpen] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [submitting, setSubmitting] = useState(false);
  const startingPayment = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const profile = useProfile();
  const actorId = profile.data?._id;
  const [saved, setSaved] = useState<CashCheckout | null>(null);
  const [cashReady, setCashReady] = useState(false);
  const [cashRecoveryError, setCashRecoveryError] = useState("");
  const [recoveryVersion, reloadRecovery] = useState(0);
  useEffect(() => {
    setCashReady(false); setCashRecoveryError(""); setSaved(null);
    if (!actorId) return;
    try {
      setSaved(readCashCheckout(actorId, consumerId));
      setCashReady(true);
    } catch {
      setCashRecoveryError("Couldn't check for a pending order. If retrying fails, contact the office before placing another order.");
    }
  }, [actorId, consumerId, recoveryVersion]);

  const [razorpaySession, setRazorpaySession] = useState<(RazorpaySessionResponse & { orderPayload: PlaceOrderInput; paidNow: number }) | null>(null);
  const [razorpayVisible, setRazorpayVisible] = useState(false);

  const [qrSession, setQrSession] = useState<(QrSessionResponse & { orderPayload: PlaceOrderInput; paidNow: number }) | null>(null);
  const [qrVisible, setQrVisible] = useState(false);

  const [unrecorded, setUnrecorded] = useState<UnrecordedOnlinePayment | null>(null);

  const placeOrder = usePlaceOrder();

  // Rounded to paise: a raw float sum (12.1 × 3 = 36.300000000000004) showed
  // up in the amount field and was sent as the amount paid.
  const cartTotal = useMemo(
    () => Math.round(cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) * 100) / 100,
    [cart],
  );

  // An order starts with no advance. Cart changes never increase the amount
  // collected or silently clamp an amount the agent explicitly typed.
  const [payNowText, setPayNowText] = useState("0");
  const enteredAdvance = advancePaymentAmount(payNowText, cartTotal);
  const payNowAmount = enteredAdvance ?? 0;

  const buildOrderPayload = (): PlaceOrderInput => ({
    consumerId,
    products: cart.map((item) => ({
      productId: item.productId,
      name: item.name,
      uom: item.uom,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    })),
    paymentMode: payNowAmount === 0 ? "CASH" : method,
    paidAmount: payNowAmount,
  });

  const addToCart = useCallback((product: PublicProduct, quantity?: number) => {
    setCart((prev) => {
      if (prev.some((i) => i.productId === product._id)) return prev;
      return [
        ...prev,
        {
          productId: product._id,
          name: product.packSize ? product.name + " · " + product.packSize : product.name,
          uom: product.uom,
          packetsPerChain: product.packetsPerChain,
          pricingUnit: product.pricingUnit,
          unitPrice: resolveProductPrice(product, resolvedStoreType),
          quantity: quantity ?? product.minOrderQty ?? 1,
          minOrderQty: product.minOrderQty || 1,
          image: product.images?.front?.url,
        },
      ];
    });
    setPickerOpen(false);
  }, [resolvedStoreType]);

  // The quantity as typed or stepped. It can be below the minimum (or 0, for
  // a cleared box) while it is being typed; cartProblem() refuses to place
  // an order in that state, so what is on screen is always what is sent.
  const setQuantity = (productId: string, quantity: number) => {
    setCart((prev) => prev.map((item) => (item.productId === productId ? { ...item, quantity } : item)));
  };

  /** Why the cart cannot be ordered as it stands, shown as a toast. False when it can. */
  const cartProblem = (): boolean => {
    if (cart.length === 0) {
      toast.error("Cart is empty", "Add at least one product first.");
      return true;
    }
    const short = cart.find((item) => !Number.isInteger(item.quantity) || item.quantity < item.minOrderQty);
    if (short) {
      toast.error(
        "Check the quantity",
        short.quantity > 0 ? `${short.name}: the minimum order is ${short.minOrderQty}.` : `Enter a quantity for ${short.name}.`,
      );
      return true;
    }
    if (aggregateProblem) {
      toast.error("Check order minimum", aggregateProblem);
      return true;
    }
    if (enteredAdvance === null) {
      toast.error("Check the advance", "Enter 0 for no advance, or an amount up to the order total (maximum two decimal places).");
      return true;
    }
    return false;
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((i) => i.productId !== productId));
  };

  /* The order is placed, so this cart is finished with. It is emptied, and
     this screen is taken off the stack before the order is shown. Back from
     the order then goes to where the agent came from (the store list, or
     that store's orders) and never to a cart that still held the order and
     could be placed a second time. */
  const finishOrder = (orderId: string) => {
    void queryClient.invalidateQueries({ queryKey: ["catalog"] });
    setCart([]);
    setRazorpaySession(null);
    setQrSession(null);
    setUnrecorded(null);
    if (router.canGoBack()) router.back();
    router.push(`/orders/${orderId}?placed=1`);
  };

  const handleCashSubmit = async () => {
    if (!actorId || !cashReady || startingPayment.current || (!saved && cartProblem())) return;
    startingPayment.current = true;
    setSubmitting(true);
    let attempt: CashCheckout | null = saved;
    let sent = false;
    try {
      if (!attempt) {
        const existing = readCashCheckout(actorId, consumerId);
        if (existing) { setSaved(existing); return; }
        attempt = { ...buildOrderPayload(), paymentMode: "CASH", requestId: newRequestId() };
      }
      await saveCashCheckout(actorId, attempt);
      if (!mounted.current) return;
      setSaved(attempt);
      sent = true;
      const result = await placeOrder.mutateAsync(attempt);
      if (result.success !== true || typeof result.orderId !== "string" || !result.orderId) {
        throw new Error("The confirmation was incomplete. Retry the saved order.");
      }
      try { clearCashCheckout(actorId, attempt); } catch { /* A later replay still returns the same confirmed order. */ }
      if (!mounted.current) return;
      // Cash counts toward the agent's sales only once the office has verified it
      toast.success("Order placed", attempt.paidAmount === 0 ? `${result.orderId} · No advance collected.` : `${result.orderId} · ${formatCurrency(attempt.paidAmount)} cash will count toward your target once the office verifies it`);
      finishOrder(result.orderId);
    } catch (e) {
      if (attempt && sent && isAxiosError(e) && [400, 422].includes(e.response?.status ?? 0)) {
        try { clearCashCheckout(actorId, attempt); if (mounted.current) setSaved(null); } catch { /* Keep recovery available until the file can be read. */ }
      }
      if (mounted.current) toast.error("Couldn't place order", getErrorMessage(e));
      refreshMinimumOnRejection(e);
    } finally {
      startingPayment.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };

  const handleOnlineSubmit = async () => {
    if (!cashReady || saved || startingPayment.current || cartProblem()) return;
    if (payNowAmount === 0) return handleCashSubmit();
    if (payNowAmount < 1) { toast.error("Minimum online payment is ₹1", "Choose Cash for a smaller advance, or enter 0 to place without payment."); return; }
    startingPayment.current = true;
    setSubmitting(true);
    try {
      const orderPayload = buildOrderPayload(), paidNow = payNowAmount;
      const session = await orderApi.createInitialPayment(paidNow, orderPayload);
      setRazorpaySession({ ...session, orderPayload, paidNow });
      setRazorpayVisible(true);
    } catch (e) {
      toast.error("Couldn't start payment", getErrorMessage(e));
      refreshMinimumOnRejection(e);
    } finally {
      startingPayment.current = false;
      setSubmitting(false);
    }
  };

  /* Tells the server about a payment Razorpay has taken, and has the order
     placed with it. Called when the checkout succeeds, and again from "Try
     again" for a payment whose confirmation got no answer. */
  const confirmOnlineOrder = async (attempt: Omit<UnrecordedOnlinePayment, "problem">) => {
    setSubmitting(true);
    try {
      const result = await orderApi.verifyInitialPaymentAndPlaceOrder({
        razorpay_order_id: attempt.payment.razorpay_order_id,
        razorpay_payment_id: attempt.payment.razorpay_payment_id,
        razorpay_signature: attempt.payment.razorpay_signature,
        amount: attempt.sessionAmount,
        orderPayload: attempt.orderPayload,
      });
      // 🔥 FIX: same paise/rupees display fix as Collect Payment — shows
      // the amount this screen itself already knows is in rupees, rather
      // than trusting whatever unit the backend's session response echoes.
      toast.success("Payment received", `${formatCurrency(attempt.paidNow)} · Order ${result.orderId} placed`);
      refreshAfterOrderActivity();
      finishOrder(result.orderId);
    } catch (e) {
      const problem = getErrorMessage(e);
      /* No answer, or "try again": the money is taken and the order is not
         placed. The payment is kept so the same confirmation can be sent
         again. It used to be dropped here, and all that was left on screen
         was the button that pays a second time. */
      if (isRetryableFailure(e) && !isSettledPaymentFailure(e)) {
        setUnrecorded({ ...attempt, problem });
      } else {
        // Refused outright (and refunded, where money had been taken)
        setUnrecorded(null);
        toast.error("Couldn't place order", problem);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRazorpaySuccess = async (payload: RazorpaySuccessPayload) => {
    if (!razorpaySession) return;
    setRazorpayVisible(false);
    await confirmOnlineOrder({
      payment: payload,
      sessionAmount: razorpaySession.amount,
      orderPayload: razorpaySession.orderPayload,
      paidNow: razorpaySession.paidNow,
    });
  };

  // 🔥 QR payment flow — agent generates a QR for the amount being paid
  // now (starts at zero and is editable for partial
  // payment), store owner scans and pays via their own UPI app. Verified
  // server-side against Razorpay before the order is placed.
  const handleGenerateQr = async () => {
    if (!cashReady || saved || startingPayment.current || cartProblem()) return;
    if (payNowAmount === 0) return handleCashSubmit();
    if (payNowAmount < 1) { toast.error("Minimum QR payment is ₹1", "Choose Cash for a smaller advance, or enter 0 to place without payment."); return; }
    startingPayment.current = true;
    setSubmitting(true);
    try {
      const orderPayload = buildOrderPayload(), paidNow = payNowAmount;
      const session = await orderApi.createInitialPaymentQr(paidNow, orderPayload);
      setQrSession({ ...session, orderPayload, paidNow });
      setQrVisible(true);
    } catch (e) {
      toast.error("Couldn't generate QR code", getErrorMessage(e));
      refreshMinimumOnRejection(e);
    } finally {
      startingPayment.current = false;
      setSubmitting(false);
    }
  };

  // Resolves whether the order was placed, so the QR modal can offer a retry
  // for a payment that was received but not yet recorded.
  const handleQrPaid = async (): Promise<boolean> => {
    if (!qrSession) return false;
    const amountPaidNow = qrSession.paidNow;
    setSubmitting(true);
    try {
      const result = await orderApi.verifyQrAndPlaceOrder(qrSession.qrCodeId, qrSession.amount, qrSession.orderPayload);
      setQrVisible(false);
      toast.success("Payment received", `${formatCurrency(amountPaidNow)} · Order ${result.orderId} placed`);
      refreshAfterOrderActivity();
      finishOrder(result.orderId);
      return true;
    } catch (e) {
      toast.error("Couldn't place order", getErrorMessage(e));
      // Refunded, or passed to the office: a retry cannot place it, so close
      if (isSettledPaymentFailure(e)) {
        setQrVisible(false);
        return true;
      }
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-cream" edges={["top", "bottom"]}>
      <View className="flex-row items-center px-5 pt-2">
        <IconButton onPress={() => router.back()} className="bg-white">
          <ChevronLeft size={22} color={colors.ink.DEFAULT} />
        </IconButton>
        <Text className="ml-2 flex-1 font-display-bold text-xl text-ink" numberOfLines={1}>
          {storeName ?? "Create Order"}
        </Text>
      </View>

      {!cashReady ? (
        cashRecoveryError || profile.isError ? <ErrorState message={cashRecoveryError || "Couldn't check your account."} onRetry={() => { void profile.refetch(); reloadRecovery(n => n + 1); }} /> : <LoadingState message="Checking for saved orders…" />
      ) : saved ? (
        <View className="gap-3 p-5">
          <Card>
            <Text className="font-display-bold text-base text-ink">Order confirmation pending</Text>
            <Text className="mt-2 font-sans text-sm text-ink-700">{saved.products.length} product lines · {formatCurrency(saved.paidAmount)} advance</Text>
            <Text className="mt-2 font-sans text-xs text-ink-500">Retry the saved order to get its confirmation. Collect cash only once for this order.</Text>
          </Card>
          <Button label="Retry saved order" onPress={handleCashSubmit} loading={submitting} fullWidth />
        </View>
      ) : <FlatList
        data={cart}
        keyExtractor={(item) => item.productId}
        contentContainerStyle={{ padding: 20, paddingTop: 8, paddingBottom: 24, gap: 10 }}
        // With the keyboard up for a quantity, + / − and the buttons below
        // still answer the first tap instead of only closing the keyboard
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View className="gap-2">
            <Button label="Add Products" variant="outline" icon={<Plus size={16} color={colors.ink.DEFAULT} />} onPress={() => setPickerOpen(true)} fullWidth />
            <OrderMinimumSummary required={requiredPackets} count={packetCount} failed={minimum.isError || minimum.isPaused} onRefresh={() => { void minimum.refetch(); }} />
          </View>
        }
        ListEmptyComponent={<EmptyState icon={<PackageSearch size={22} color={colors.ink[500]} />} title="No products added yet" subtitle="Tap “Add Products” to build this order." />}
        renderItem={({ item }) => (
          <Card className="flex-row items-center gap-3">
            {item.image ? <Image source={{ uri: sizedImage(item.image, 48) }} className="h-12 w-12 rounded-lg" /> : <View className="h-12 w-12 rounded-lg bg-sand" />}
            <View className="flex-1">
              <Text className="font-sans-bold text-sm text-ink" numberOfLines={1}>
                {item.name}
              </Text>
              <Text className="font-sans text-xs text-ink-500">
                {formatProductPrice(item.unitPrice, item)}
              </Text>
              {/* What this line comes to, so a typed quantity can be checked at a glance */}
              <Text className="mt-0.5 font-sans-semibold text-xs text-ink-700">{formatCurrency(Math.round(item.unitPrice * item.quantity * 100) / 100)}</Text>
            </View>
            <QuantityStepper
              value={item.quantity}
              min={item.minOrderQty}
              onChange={(quantity) => setQuantity(item.productId, quantity)}
              accessibilityLabel={`Quantity of ${item.name}${item.uom ? `, in ${unitForCounting(item.uom)}` : ""}`}
            />
            <Pressable onPress={() => removeFromCart(item.productId)} hitSlop={8}>
              <Trash2 size={16} color={colors.chili[600]} />
            </Pressable>
          </Card>
        )}
        ListFooterComponent={
          cart.length > 0 ? (
            <View className="mt-4">
              <View className="rounded-2xl border border-sand bg-white p-4">
                <View className="flex-row items-center justify-between">
                  <Text className="font-sans text-sm text-ink-500">Order Total</Text>
                  <Text className="font-display-black text-2xl text-ink">{formatCurrency(cartTotal)}</Text>
                </View>
              </View>

              <View className="mt-4">
                <Input
                  label="Advance to Collect Now"
                  keyboardType="decimal-pad"
                  value={payNowText}
                  onChangeText={setPayNowText}
                  leftIcon={<Wallet2 size={16} color={colors.ink[500]} />}
                  hint={
                    enteredAdvance === null
                      ? "Enter a valid amount between 0 and the order total."
                      : payNowAmount < cartTotal
                      ? `${formatCurrency(cartTotal - payNowAmount)} will be tracked as due for later collection.`
                      : "The full order amount will be collected now."
                  }
                />
              </View>

              <View className="mt-1">
                <SegmentedControl<PaymentMethod>
                  segments={[
                    { value: "CASH", label: "Cash" },
                    { value: "ONLINE", label: "Online" },
                    { value: "QR", label: "QR" },
                  ]}
                  value={method}
                  onChange={setMethod}
                />
              </View>

              {method === "CASH" || payNowAmount === 0 ? (
                <Button label={payNowAmount === 0 ? "Place Order Without Advance" : "Place Order"} icon={<Wallet2 size={16} color={colors.white} />} onPress={handleCashSubmit} loading={submitting} disabled={!!aggregateProblem} fullWidth size="lg" className="mt-4" />
              ) : method === "ONLINE" ? (
                <View className="mt-4">
                  <View className="mb-3 flex-row items-center gap-2.5 rounded-xl bg-saffron-50 p-3.5">
                    <Landmark size={18} color={colors.saffron[600]} />
                    <Text className="flex-1 font-sans text-xs text-ink-700">
                      For emergencies — you pay on the store owner's behalf using your own card/UPI.
                    </Text>
                  </View>
                  <Button label="Pay & Place Order" icon={<Landmark size={16} color={colors.white} />} onPress={handleOnlineSubmit} loading={submitting} disabled={!!aggregateProblem} fullWidth size="lg" />
                </View>
              ) : (
                <View className="mt-4">
                  <View className="mb-3 flex-row items-center gap-2.5 rounded-xl bg-saffron-50 p-3.5">
                    <QrCodeIcon size={18} color={colors.saffron[600]} />
                    <Text className="flex-1 font-sans text-xs text-ink-700">
                      The store owner scans this to pay {formatCurrency(payNowAmount)} directly via their own UPI app.
                    </Text>
                  </View>
                  <Button label="Generate QR Code" icon={<QrCodeIcon size={16} color={colors.white} />} onPress={handleGenerateQr} loading={submitting} disabled={!!aggregateProblem} fullWidth size="lg" />
                </View>
              )}
            </View>
          ) : null
        }
      />}

      <ProductPickerModal
        consumerId={consumerId}
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        storeType={resolvedStoreType}
        cartQuantities={cartQuantities}
        onSelect={addToCart}
      />

      {razorpaySession ? (
        <RazorpayCheckout
          visible={razorpayVisible}
          orderId={razorpaySession.razorpayOrderId}
          amountInPaise={razorpaySession.amount}
          keyId={razorpaySession.key}
          onSuccess={handleRazorpaySuccess}
          onDismiss={() => setRazorpayVisible(false)}
        />
      ) : null}

      <QrPaymentModal
        visible={qrVisible}
        qrCodeId={qrSession?.qrCodeId ?? null}
        imageUrl={qrSession?.imageUrl ?? null}
        amount={qrSession?.amount ?? 0}
        subtitle="For this order"
        onClose={() => setQrVisible(false)}
        onPaid={handleQrPaid}
      />

      <UnrecordedPaymentModal
        visible={!!unrecorded}
        amount={unrecorded?.paidNow ?? 0}
        reference={unrecorded?.payment.razorpay_payment_id ?? ""}
        pending="the order has not been placed yet"
        problem={unrecorded?.problem}
        busy={submitting}
        onRetry={() => {
          if (unrecorded) void confirmOnlineOrder(unrecorded);
        }}
        onGiveUp={() => setUnrecorded(null)}
      />
    </SafeAreaView>
  );
}

function ProductPickerModal({
  visible,
  onClose,
  consumerId,
  storeType,
  cartQuantities,
  onSelect,
}: {
  visible: boolean;
  onClose: () => void;
  consumerId: string;
  storeType: StoreType;
  cartQuantities: ReadonlyMap<string, number>;
  onSelect: (product: PublicProduct, quantity?: number) => void;
}) {
  // Priced for this store, so a location price the admin set shows here and
  // matches what the server charges
  const { data: products, isFetching, isPaused, isError, error, refetch } = useCatalog(consumerId, { enabled: visible && !!consumerId });
  const filters = useProductSearch(consumerId ? products : undefined);
  const [expandedPack, setExpandedPack] = useState<string | null>(null);
  const groups = useMemo(() => groupPacks(filters.filtered, cartQuantities), [filters.filtered, cartQuantities]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const list = useRef<FlatList<PackGroup>>(null);
  const detailProduct = visible && !isFetching && !isPaused && !isError
    ? products?.find(product => product._id === detailId) ?? null
    : null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-cream" edges={["top"]}>
        <View className="flex-row items-center justify-between px-5 pt-3">
          <Text className="font-display-bold text-xl text-ink">Add Products</Text>
          <IconButton onPress={onClose} accessibilityLabel="Close product picker" className="bg-white">
            <X size={18} color={colors.ink.DEFAULT} />
          </IconButton>
        </View>

        <ProductSearchControls {...filters}
          setSearch={value => { list.current?.scrollToOffset({ offset: 0, animated: false }); filters.setSearch(value); }}
          setCategory={value => { list.current?.scrollToOffset({ offset: 0, animated: false }); filters.setCategory(value); }} />

        {isFetching ? (
          <LoadingState message="Loading products…" />
        ) : isPaused ? (
          <ErrorState message="Connect to the internet to check which products this store can order." onRetry={refetch} />
        ) : isError ? (
          <ErrorState message={getErrorMessage(error, "Couldn't load products.")} onRetry={refetch} />
        ) : (
          <FlatList
            ref={list}
            data={groups}
            keyExtractor={(group) => group.key}
            contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 10 }}
            // The search box above keeps its keyboard up while a product is tapped
            keyboardShouldPersistTaps="handled"
            initialNumToRender={10}
            windowSize={7}
            ListEmptyComponent={<OrderProductEmptyState hasFilters={!!(filters.search.trim() || filters.category)} />}
            renderItem={({ item: group }) => <PackSizeGroup group={group} expanded={expandedPack === group.key} toggle={() => setExpandedPack(expandedPack === group.key ? null : group.key)}>
              {item => <ProductPickerRow item={item} storeType={storeType} onSelect={onSelect} onOpenDetail={setDetailId} />}
            </PackSizeGroup>}
          />
        )}
      </SafeAreaView>

      <ProductDetailModal
        visible={!!detailProduct}
        product={detailProduct}
        cartQuantity={detailProduct ? cartQuantities.get(detailProduct._id) : undefined}
        storeType={storeType}
        onClose={() => setDetailId(null)}
        onAdd={(product, quantity) => {
          setDetailId(null);
          onSelect(product, quantity);
        }}
      />
    </Modal>
  );
}

const ProductPickerRow = memo(function ProductPickerRow({
  item,
  storeType,
  cartQuantity,
  onSelect,
  onOpenDetail,
}: {
  item: PublicProduct;
  storeType: StoreType;
  cartQuantity?: number;
  onSelect: (product: PublicProduct) => void;
  onOpenDetail: (id: string) => void;
}) {
  return (
    <Pressable onPress={() => onOpenDetail(item._id)} className="rounded-2xl border border-sand bg-white p-3 active:opacity-90">
      <View className="flex-row items-center gap-3">
        <ProductThumbnail images={item.images} name={item.name} size={48} />
        <View className="flex-1">
          <Text className="font-sans-bold text-sm text-ink" numberOfLines={1}>
            {item.name}{item.packSize ? " - " + item.packSize : ""}
          </Text>
          {item.title && item.title !== item.name && <Text className="font-sans text-xs text-ink-500" numberOfLines={1}>{item.title}</Text>}
          <Text className="font-sans text-xs text-ink-500">
            {formatProductPrice(resolveProductPrice(item, storeType), item)} · Min {formatQuantity(item.minOrderQty, item.uom)}
            {isLocationPrice(item, storeType) ? " · Location price" : ""}
          </Text>
        </View>
        {cartQuantity !== undefined ? <Text className="rounded-lg bg-saffron-50 px-2 py-1 font-sans-bold text-xs text-saffron-700">
          In cart · {cartQuantity}
        </Text> : <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Add ${item.name} ${item.packSize || ""}`}
          onPress={(e) => {
            e.stopPropagation();
            onSelect(item);
          }}
          hitSlop={8}
          className="h-8 w-8 items-center justify-center rounded-full bg-saffron-50"
        >
          <Plus size={16} color={colors.saffron[600]} />
        </Pressable>}
      </View>
      <Text className="mt-1.5 font-sans-medium text-xs text-saffron-700">View product details for this store</Text>
    </Pressable>
  );
});

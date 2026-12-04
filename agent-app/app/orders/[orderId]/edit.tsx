import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { newRequestId } from "@/utils/requestId";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { orderEditingApi, type EditAttempt, type EditProduct } from "@/api/orderEditing.api";
import { getErrorMessage } from "@/api/client";
import { useProfile } from "@/hooks/useAgent";
import { useRefreshAfterOrderActivity } from "@/hooks/useOrders";
import { useProductSearch } from "@/hooks/useProductSearch";
import { formatQuantity } from "@/utils/uom";
import { ProductSearchControls, OrderProductEmptyState } from "@/components/products/ProductSearchControls";
import { OrderMinimumSummary } from "@/components/products/OrderMinimumSummary";
import { orderMinimumProblem, orderPacketCount } from "@/utils/aggregateOrderMinimum";
import { Button } from "@/components/ui/Button";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { formatProductPrice } from "@/utils/pricing";
import { formatCurrency } from "@/utils/currency";
import { initialEditQuantities } from "@/utils/orderEdit";
import { toast } from "@/utils/toast";

export default function EditOrder() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>(), router = useRouter();
  const { data: agent } = useProfile();
  const client = useQueryClient();
  const storageKey = agent ? `orderEdit.${agent.agentId}.${orderId}`.replace(/[^A-Za-z0-9._-]/g, "_") : null;
  const query = useQuery({ queryKey: ["orders", orderId, "edit"], queryFn: () => orderEditingApi.details(orderId), staleTime: 0 });
  const [quantities, setQuantities] = useState<Record<string, string>>({}), [pending, setPending] = useState<EditAttempt | null>(null);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [reviewedPricing, setReviewedPricing] = useState<{ version: number; total: number } | null>(null);
  const running = useRef(false), refresh = useRefreshAfterOrderActivity();
  const seeded = useRef<{ key: string; revision: number } | null>(null);
  const list = useRef<FlatList<EditProduct>>(null);
  const filters = useProductSearch(query.data?.products);
  const originalIds = useMemo(() => new Set(query.data?.order.products.map(line => line.productId)), [query.data?.order.products]);
  const shown = useMemo(() => filters.filtered.filter(product => product.availableStock >= product.minOrderQty
    || originalIds.has(product.productId) || !!quantities[product.productId]), [filters.filtered, originalIds, quantities]);
  const setQuantity = useCallback((productId: string, value: string) => {
    setQuantities(current => ({ ...current, [productId]: value }));
    setReviewedPricing(null);
  }, []);
  useEffect(() => {
    if (!storageKey) return;
    let active = true;
    SecureStore.getItemAsync(storageKey).then(saved => { if (active) { if (saved) setPending(JSON.parse(saved)); setReady(true); } }).catch(() => { if (active) setMessage("Could not read the saved edit. Retry reopening this screen before making another edit."); });
    return () => { active = false; };
  }, [storageKey]);
  useEffect(() => {
    if (!query.data || !ready || pending || !storageKey) return;
    const revision = query.data.order.revision || 0;
    if (seeded.current?.key === storageKey && seeded.current.revision === revision) return;
    if (seeded.current?.key === storageKey) setMessage("This order changed on another device. Review the latest quantities and prices before saving.");
    seeded.current = { key: storageKey, revision };
    setQuantities(initialEditQuantities(query.data.order.products));
  }, [query.data, ready, pending, storageKey]);
  const chosen = useMemo(() => (query.data?.products || []).filter(product => Number(quantities[product.productId]) > 0),
    [query.data?.products, quantities]);
  const restricted = query.data?.restrictedProducts ?? [];
  const toRemove = restricted.filter(product => quantities[product.productId] !== "0");
  const total = useMemo(() => Math.round(chosen.reduce((sum, product) => sum + Math.round(product.unitPrice * Number(quantities[product.productId]) * 100) / 100, 0) * 100) / 100,
    [chosen, quantities]);
  const invalidProduct = useMemo(() => query.data?.products.find(product => invalidQuantity(product, quantities[product.productId] || "")),
    [query.data?.products, quantities]);
  const requiredPackets = query.data?.requiredPackets ?? 0;
  const packetCount = useMemo(() => orderPacketCount(chosen.map(product => ({ ...product, quantity: Number(quantities[product.productId]) }))),
    [chosen, quantities]);
  const aggregateProblem = orderMinimumProblem(requiredPackets, packetCount);
  const remainingPackets = packetCount === null ? null : Math.max(0, requiredPackets - packetCount);
  const review = query.data?.pricingReview;
  const acknowledged = !!review && reviewedPricing?.version === review.version && reviewedPricing.total === total;
  const invalid = toRemove.length > 0 || !chosen.length || total < (query.data?.order.paidAmount || 0) || !!invalidProduct || !!aggregateProblem || (!!review && !acknowledged);
  const save = async () => {
    if (running.current || !ready || !storageKey || (!pending && (!query.data || invalid))) return;
    running.current = true; setBusy(true); setMessage("");
    try {
      const attempt = pending || { clientRequestId: newRequestId(), expectedRevision: query.data!.order.revision || 0, expectedTotal: total,
        ...(review && acknowledged && { reviewedStoreTypeVersion: review.version }),
        products: chosen.map(product => ({ productId: product.productId, quantity: Number(quantities[product.productId]) })) };
      await SecureStore.setItemAsync(storageKey, JSON.stringify(attempt)); setPending(attempt);
      await orderEditingApi.save(orderId, attempt);
      await SecureStore.deleteItemAsync(storageKey); setPending(null); refresh(); void client.invalidateQueries({ queryKey: ["catalog"] });
      toast.success("Order updated", "The office will review the revised order before confirmation."); router.back();
    } catch (error) {
      // A definitive rejection did not commit. A lost response keeps the same request for replay.
      if (isAxiosError(error) && [400, 403, 404, 409].includes(error.response?.status || 0)) {
        await SecureStore.deleteItemAsync(storageKey).catch(() => {}); setPending(null); setReviewedPricing(null); void query.refetch();
      }
      setMessage(getErrorMessage(error, "Connection interrupted. Retry the saved edit before starting another one."));
    } finally { running.current = false; setBusy(false); }
  };
  return <SafeAreaView className="flex-1 bg-cream" edges={["top", "bottom"]}>
    <View className="flex-row items-center justify-between p-4"><Text className="font-display-bold text-xl text-ink">Edit {orderId}</Text><Button label="Back" variant="ghost" size="sm" onPress={() => router.back()} disabled={busy} /></View>
    {message ? <Text accessibilityRole="alert" className="px-5 py-2 font-sans text-sm text-chili-700">{message}</Text> : null}
    {pending ? <View className="gap-3 p-5"><Text className="font-sans text-sm text-ink">An edit was sent without a confirmed reply. Retry that saved request to find out whether it succeeded.</Text><Button label="Retry saved edit" onPress={save} loading={busy} disabled={!ready} /></View> : query.isPending ? <LoadingState /> : query.isError ? <ErrorState message={getErrorMessage(query.error)} onRetry={query.refetch} /> : <>
      <ProductSearchControls {...filters}
        setSearch={value => { list.current?.scrollToOffset({ offset: 0, animated: false }); filters.setSearch(value); }}
        setCategory={value => { list.current?.scrollToOffset({ offset: 0, animated: false }); filters.setCategory(value); }} />
      <FlatList ref={list} data={shown} keyExtractor={product => product.productId} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20 }}
        keyboardShouldPersistTaps="handled" initialNumToRender={8} windowSize={7}
        ListEmptyComponent={<OrderProductEmptyState hasFilters={!!(filters.search.trim() || filters.category)} />}
        ListHeaderComponent={<View>
          {review && <Text className="mb-3 rounded-xl bg-saffron-50 p-3 font-sans text-sm text-ink">
            Store type changed to {review.storeType === "HORECA" ? "HoReCa" : review.storeType[0] + review.storeType.slice(1).toLowerCase()}.
            Review the current product prices and minimums before saving.
          </Text>}
          <View className="mb-3">
            <OrderMinimumSummary required={requiredPackets} count={packetCount} onRefresh={() => { void query.refetch(); }} />
          </View>
          <Text className="pb-3 font-sans text-sm text-ink-500">Edit quantities or add products below. Enter 0 to remove a product. Prices are set by the office. An invoice generates only after confirmation.</Text>
          {query.data.order.products.some(line => !query.data.products.some(product => product.productId === line.productId) && !restricted.some(product => product.productId === line.productId)) && <Text className="pb-3 font-sans text-sm text-chili-700">Some previous products are no longer available. Saving this edit removes those products. Review the new total before saving.</Text>}
          {toRemove.length > 0 && <View className="mb-3 gap-2 rounded-2xl border border-sand bg-white p-4">
          <Text className="font-sans-bold text-base text-ink">No longer available for this store</Text>
          <Text className="font-sans text-sm text-ink-500">Remove these items before saving. The revised order must contain at least one available product.</Text>
          {toRemove.map(product => <Button key={product.productId} label={`Remove ${product.name}`} variant="outline" size="sm"
            disabled={busy || !ready} onPress={() => setQuantity(product.productId, "0")} />)}
          </View>}
        </View>}
        renderItem={({ item }) => <EditProductRow product={item} value={quantities[item.productId] || ""} onChange={setQuantity} disabled={busy || !ready} />} />
      <View className="gap-2 border-t border-sand bg-white p-4">
        <Text className="font-sans-bold text-base text-ink">Total {formatCurrency(total)} · Recorded {formatCurrency(query.data.order.paidAmount)}</Text>
        <Text className="font-sans text-sm text-ink-500">Outstanding {formatCurrency(Math.max(0, total - query.data.order.paidAmount))}. Existing payments stay unchanged.</Text>
        {invalidProduct && <Text className="font-sans text-xs text-chili-700">Check the quantity for {invalidProduct.name}.</Text>}
        {!!aggregateProblem && <Text className="font-sans text-xs text-chili-700">
          {remainingPackets === null ? "Check packet and chain quantities."
            : `Add ${remainingPackets} more ${remainingPackets === 1 ? "packet" : "packets"} to save.`}
        </Text>}
        {total < query.data.order.paidAmount && <Text className="font-sans text-xs text-chili-700">The total cannot be below the amount already collected.</Text>}
        {review && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: acknowledged }}
          onPress={() => setReviewedPricing(acknowledged ? null : { version: review.version, total })}
          className="rounded-xl border border-sand bg-cream p-2.5">
          <Text className="font-sans-semibold text-xs text-ink">{acknowledged ? "✓ " : "☐ "}Use current store prices. Saved total was {formatCurrency(query.data.order.totalAmount)}.</Text>
        </Pressable>}
        <Button label="Save order changes" disabled={invalid || !ready} loading={busy} onPress={save} />
      </View>
    </>}
  </SafeAreaView>;
}

function invalidQuantity(product: EditProduct, value: string) {
  const quantity = Number(value);
  return quantity !== 0 && (!Number.isFinite(quantity) || (product.uom === "chain" && !Number.isSafeInteger(quantity))
    || quantity < product.minOrderQty || quantity > product.availableStock);
}

const EditProductRow = memo(function EditProductRow({ product, value, onChange, disabled }: {
  product: EditProduct;
  value: string;
  onChange: (id: string, value: string) => void;
  disabled: boolean;
}) {
  const quantity = Number(value) || 0;
  const invalid = invalidQuantity(product, value);
  return <View className="mb-3 rounded-2xl border border-sand bg-white p-4">
    <View className="flex-row items-start justify-between gap-2">
      <Text className="flex-1 font-sans-bold text-base text-ink">{product.name}</Text>
      {quantity > 0 && <Text className="rounded-lg bg-saffron-50 px-2 py-1 font-sans-bold text-xs text-saffron-700">In order · {quantity}</Text>}
    </View>
    {product.title && product.title !== product.name && <Text className="font-sans text-xs text-ink-500">{product.title}</Text>}
    <Text className="mt-1 font-sans text-xs text-ink-500">{formatProductPrice(product.unitPrice, product)} · Minimum {formatQuantity(product.minOrderQty, product.uom)} · Available {formatQuantity(product.availableStock, product.uom)}</Text>
    <TextInput accessibilityLabel={`${product.name} quantity`} value={value} onChangeText={text => onChange(product.productId, text)}
      keyboardType="decimal-pad" placeholder="0" editable={!disabled} className="mt-3 rounded-xl border border-sand px-3 py-2 font-sans text-ink" />
    <Text className={`mt-1 font-sans text-xs ${invalid ? "text-chili-700" : "text-ink-500"}`}>
      {invalid ? "Check the minimum quantity and available stock" : formatCurrency(Math.round(quantity * product.unitPrice * 100) / 100)}
    </Text>
  </View>;
});

import { useState } from "react";
import { MyCollections } from "@/components/payments/MyCollections";
import { View, Text, FlatList } from "react-native";
import { StoreStopCard } from "@/components/StorePhotoViewer";
import { useRouter } from "expo-router";
import { History as HistoryIcon, MapPin } from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppHeader } from "@/components/ui/AppHeader";
import { ScreenPadding } from "@/components/ui/Screen";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { OrderStatusBadge, ReturnStatusBadge } from "@/components/ui/Badge";
import { LoadingState, ErrorState, EmptyState } from "@/components/ui/States";
import { useDeliveryHistory } from "@/hooks/useProfile";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { formatDate } from "@/utils/date";
import { getErrorMessage } from "@/api/client";
import { colors } from "@/theme/colors";
import type { AssignedOrder, CompletedReturn } from "@/types/api";
import { DeliverySearchField } from "@/components/ui/DeliverySearchField";
import { useDeliverySearch } from "@/hooks/useDeliverySearch";
import { hasDeliverySearch, orderSearchFields, pickupSearchFields } from "@/utils/deliverySearch";

type Tab = "DELIVERIES" | "RETURNS" | "COLLECTIONS";
const NO_DELIVERIES: AssignedOrder[] = [];
const NO_RETURNS: CompletedReturn[] = [];

export default function HistoryScreen() {
  const [tab, setTab] = useState<Tab>("DELIVERIES");
  const [search, setSearch] = useState("");
  const { data, isLoading, isError, refetch, error } = useDeliveryHistory(tab !== "COLLECTIONS");
  const { pulling, onPull } = usePullToRefresh(refetch);

  const deliveries = data?.deliveredOrders ?? NO_DELIVERIES;
  const returns = data?.completedReturns ?? NO_RETURNS;
  const deliveryResults = useDeliverySearch(deliveries, orderSearchFields, search);
  const returnResults = useDeliverySearch(returns, pickupSearchFields, search);
  const searching = hasDeliverySearch(search);

  return (
    <SafeAreaView className="flex-1 bg-cream" edges={["top"]}>
      <AppHeader title="History" />
      <ScreenPadding>
        <SegmentedControl
          segments={[
            { value: "DELIVERIES", label: "Deliveries", count: deliveries.length },
            { value: "RETURNS", label: "Returns", count: returns.length },
            { value: "COLLECTIONS", label: "Collections" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </ScreenPadding>
      {tab !== "COLLECTIONS" && <DeliverySearchField label={tab === "DELIVERIES" ? "Search completed deliveries" : "Search completed pickups"}
        value={search} onChange={setSearch} />}

      <View className="flex-1">
        {tab === "COLLECTIONS" ? <MyCollections /> : isLoading ? (
          <LoadingState message="Loading history…" />
        ) : isError ? (
          <ErrorState message={getErrorMessage(error, "Couldn't load your history.")} onRetry={refetch} />
        ) : tab === "DELIVERIES" ? (
          <FlatList
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
            data={deliveryResults}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            keyExtractor={(item) => item._id}
            contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 10 }}
            refreshing={pulling}
            onRefresh={onPull}
            ListEmptyComponent={
              <EmptyState icon={<HistoryIcon size={22} color={colors.ink[500]} />} title={searching ? "No matching completed deliveries" : "No completed deliveries yet"}
                subtitle={searching ? "Try another store, phone number or order." : undefined} />
            }
            renderItem={({ item }) => <DeliveryHistoryRow order={item} />}
          />
        ) : (
          <FlatList
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
            data={returnResults}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            keyExtractor={(item) => item._id}
            contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 10 }}
            refreshing={pulling}
            onRefresh={onPull}
            ListEmptyComponent={
              <EmptyState icon={<HistoryIcon size={22} color={colors.ink[500]} />} title={searching ? "No matching completed pickups" : "No completed pickups yet"}
                subtitle={searching ? "Try another store, order or return number." : undefined} />
            }
            renderItem={({ item }) => <ReturnHistoryRow item={item} />}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

function DeliveryHistoryRow({ order }: { order: AssignedOrder }) {
  const router = useRouter();
  return (
    <StoreStopCard
      url={order.store?.image?.url}
      name={order.store?.storeName || order.deliveryAddress.storeName}
      onPress={() => router.push(`/deliveries/${order.orderId}`)}
    >
      <View className="flex-row flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
        <View className="max-w-full shrink">
          <Text className="font-sans-bold text-sm text-ink" numberOfLines={2}>{order.store?.storeName ?? order.deliveryAddress.storeName}</Text>
          <Text className="mt-0.5 font-sans text-xs text-ink-500">{order.orderId} · {formatDate(order.delivery?.deliveredAt ?? order.updatedAt)}</Text>
        </View>
        <OrderStatusBadge status={order.status} />
      </View>
      <View className="mt-2 flex-row items-center gap-1.5">
        <MapPin size={12} color={colors.ink[500]} />
        <Text className="flex-1 font-sans text-xs text-ink-500" numberOfLines={2}>
          {order.deliveryAddress.street}, {order.deliveryAddress.city}
        </Text>
      </View>
    </StoreStopCard>
  );
}

function ReturnHistoryRow({ item }: { item: CompletedReturn }) {
  return (
    <View className="rounded-2xl border border-sand bg-white p-4">
      <View className="flex-row flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
        <View className="max-w-full shrink">
          <Text className="font-sans-bold text-sm text-ink" numberOfLines={2}>{item.storeDetails?.storeName || item.returnId}</Text>
          {item.storeDetails?.storeName ? <Text className="mt-0.5 font-sans text-xs text-ink-500">{item.returnId}</Text> : null}
          <Text className="mt-0.5 font-sans text-xs text-ink-500">Order {item.orderId} · {formatDate(item.updatedAt)}</Text>
        </View>
        <ReturnStatusBadge status={item.status} />
      </View>
      {item.storeDetails?.address ? <Text className="mt-2 font-sans text-xs text-ink-500" numberOfLines={2}>{item.storeDetails.address}</Text> : null}
      {item.reason ? <Text className="mt-2 font-sans text-xs text-ink-500" numberOfLines={2}>{item.reason}</Text> : null}
    </View>
  );
}

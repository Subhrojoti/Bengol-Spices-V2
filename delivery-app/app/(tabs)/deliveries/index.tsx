import { useMemo, useState } from "react";
import { View, Text, FlatList, Pressable, Modal } from "react-native";
import { useRouter } from "expo-router";
import { Truck, MapPin, Phone, TriangleAlert, ChevronRight, Filter, Package } from "lucide-react-native";
import { AppHeader } from "@/components/ui/AppHeader";
import { OrderStatusBadge } from "@/components/ui/Badge";
import { LoadingState, ErrorState, EmptyState } from "@/components/ui/States";
import { useAssignedOrders } from "@/hooks/useOrders";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { getErrorMessage } from "@/api/client";
import { colors } from "@/theme/colors";
import type { AssignedOrder } from "@/types/api";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui/Button";
import { assignedAgents, deliveryLoad } from "@/utils/deliveryPlan";
import { deliveryDestinations } from "@/utils/deliveryView";
import type { Point } from "@/utils/deliveryView";
import { nearestDeliveries } from "@/utils/nearestDeliveries";
import { usePlanningLocation } from "@/hooks/usePlanningLocation";
import { formatDate } from "@/utils/date";
import { formatQuantity } from "@/utils/uom";
import { DeliverySearchField } from "@/components/ui/DeliverySearchField";
import { useDeliverySearch } from "@/hooks/useDeliverySearch";
import { hasDeliverySearch, orderSearchFields } from "@/utils/deliverySearch";

const STATUS_ORDER: Record<string, number> = { ASSIGNED: 0, SHIPPED: 1, OUT_FOR_DELIVERY: 2 };
const STATUS_OPTIONS = [
  ["ALL", "All"], ["ASSIGNED", "Assigned"], ["SHIPPED", "Shipped"], ["OUT_FOR_DELIVERY", "Out for delivery"],
] as const;
type StatusFilter = (typeof STATUS_OPTIONS)[number][0];
const rankedSearchFields = ({ order }: { order: AssignedOrder }) => orderSearchFields(order);

export default function DeliveriesScreen() {
  const router = useRouter();
  const { data, isLoading, isError, refetch, error } = useAssignedOrders();
  const { pulling, onPull } = usePullToRefresh(refetch);
  const [selected, setSelected] = useState<string[]>([]);
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [search, setSearch] = useState("");
  const [sheet, setSheet] = useState<"agents" | "load" | "sort" | null>(null);
  const [sort, setSort] = useState<"status" | "date" | "nearest">("status");
  const [origin, setOrigin] = useState<{ point: Point; name: string } | null>(null);
  const { getLocation, locating, locationError, clearLocationError } = usePlanningLocation();
  const agents = useMemo(() => assignedAgents(data ?? []), [data]);
  const sorted = useMemo(() => (data ?? []).filter(order => !selected.length || selected.includes(order.agentId || ""))
    .sort((a, b) => sort === "date" ? (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
      : (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)), [data, selected, sort]);
  const destinations = useMemo(() => deliveryDestinations(sorted, true), [sorted]);
  const ranked = useMemo(() => sort === "nearest" && origin ? nearestDeliveries(sorted, destinations, origin.point)
    : sorted.map(order => ({ order, distanceKm: null })), [sorted, destinations, sort, origin]);
  const statusRows = useMemo(() => status === "ALL" ? ranked : ranked.filter(item => item.order.status === status), [ranked, status]);
  const results = useDeliverySearch(statusRows, rankedSearchFields, search);
  const firstMissing = sort === "nearest" ? results.findIndex(item => item.distanceKm === null) : -1;
  const filterCount = selected.length + Number(status !== "ALL");
  const filtered = filterCount > 0 || hasDeliverySearch(search);
  const load = useMemo(() => sheet === "load" ? deliveryLoad(sorted) : [], [sheet, sorted]);
  const nearest = (point: Point, name: string) => { setOrigin({ point, name }); setSort("nearest"); setSheet(null); };
  const locate = async () => { const point = await getLocation(); if (point) nearest(point, "your location"); };

  return (
    <SafeAreaView className="flex-1 bg-cream" edges={["top"]}>
      <AppHeader title="Deliveries" />
      <DeliverySearchField label="Search deliveries" value={search} onChange={setSearch} />
      <View className="px-5 pb-3"><Pressable accessibilityRole="button" onPress={() => router.push("/delivery-map")} className="flex-row items-center gap-3 rounded-2xl border border-cardamom-100 bg-cardamom-100 p-4 active:opacity-80"><View className="h-10 w-10 items-center justify-center rounded-xl bg-white"><MapPin size={21} color={colors.cardamom[700]} /></View><View className="flex-1"><Text className="font-sans-bold text-sm text-cardamom-700">Map and plan stops</Text><Text className="mt-1 font-sans text-xs text-ink-700">View destinations and arrange your delivery stops</Text></View><ChevronRight size={18} color={colors.cardamom[700]} /></Pressable></View>
      {!!(filterCount || data?.length) && <View className="flex-row flex-wrap gap-2 px-5 pb-3">
        <Button label={filterCount ? `Filters (${filterCount})` : "Filters"} variant="outline" size="sm" icon={<Filter size={14} />} onPress={() => setSheet("agents")} />
        <Button label="Delivery quantities" variant="outline" size="sm" icon={<Package size={14} />} disabled={!sorted.length} onPress={() => setSheet("load")} />
        <Button label={sort === "nearest" ? "Sort: Nearest" : sort === "date" ? "Sort: Newest" : "Sort deliveries"} variant="outline" size="sm" icon={<MapPin size={14} />} onPress={() => { clearLocationError(); setSheet("sort"); }} />
      </View>}
      {sort === "nearest" && origin && <Text className="px-5 pb-3 font-sans text-xs text-ink-700">Straight-line distances from {origin.name}.</Text>}

      {isLoading ? (
        <LoadingState message="Loading your deliveries…" />
      ) : isError ? (
        <ErrorState message={getErrorMessage(error, "Couldn't load your deliveries.")} onRetry={refetch} />
      ) : (
        <FlatList
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          data={results}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          keyExtractor={(item) => item.order._id}
          contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 10 }}
          refreshing={pulling}
          onRefresh={onPull}
          ListEmptyComponent={
            <EmptyState
              icon={<Truck size={24} color={colors.ink[500]} />}
              title={filtered ? "No matching deliveries" : "No deliveries assigned"}
              subtitle={filtered ? "Try another store, order number, or filter." : "New deliveries assigned to you will show up here."}
            />
          }
          renderItem={({ item, index }) => <View>
            {index === firstMissing && <Text className="mb-2 font-sans-bold text-sm text-ink">Stores without usable GPS</Text>}
            <DeliveryRow order={item.order} distanceKm={item.distanceKm} />
          </View>}
        />
      )}
      <Modal visible={sheet !== null} animationType="slide" onRequestClose={() => { if (!locating) setSheet(null); }}>
        <SafeAreaView className="flex-1 bg-cream px-5" edges={["top", "bottom"]}>
          <View className="flex-row flex-wrap items-center justify-between gap-2 py-4">
            <Text className="font-display-bold text-xl text-ink">{sheet === "agents" ? "Filter deliveries" : sheet === "sort" ? "Sort deliveries" : "Delivery quantities"}</Text>
            <Button label="Done" variant="outline" size="sm" disabled={locating} onPress={() => setSheet(null)} />
          </View>
          {sheet === "agents" ? <FlatList
            data={agents}
            keyExtractor={item => item.id}
            ListHeaderComponent={<View className="gap-2">
              <Text className="font-sans-bold text-sm text-ink">Delivery status</Text>
              <View className="flex-row flex-wrap gap-2 pb-2">
                {STATUS_OPTIONS.map(([value, label]) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: status === value }}
                  className={`rounded-full border border-sand px-3 py-2.5 ${status === value ? "bg-cardamom-100" : "bg-white"}`}
                  onPress={() => setStatus(value)}>
                  <Text className="font-sans-semibold text-xs text-ink">{label}</Text>
                </Pressable>)}
              </View>
              <Text className="font-sans-bold text-sm text-ink">Filter by agent</Text>
              <Button label="Show all agents" variant="ghost" disabled={!selected.length} onPress={() => setSelected([])} />
            </View>}
            renderItem={({ item }) => {
              const checked = selected.includes(item.id);
              return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} className={`my-1 rounded-xl border border-sand p-3 ${checked ? "bg-cardamom-100" : "bg-white"}`}
                onPress={() => setSelected(old => old.includes(item.id) ? old.filter(id => id !== item.id) : [...old, item.id])}>
                <Text className="font-sans-bold text-sm text-ink">{item.name}{checked ? " ✓" : ""}</Text>
                {item.id !== item.name && <Text className="font-sans text-xs text-ink-500">{item.id}</Text>}
              </Pressable>;
            }}
          /> : sheet === "sort" ? <View className="gap-3">
            <Button label="Delivery status" variant="outline" disabled={locating} onPress={() => { setSort("status"); setOrigin(null); setSheet(null); }} />
            <Button label="Newest orders" variant="outline" disabled={locating} onPress={() => { setSort("date"); setOrigin(null); setSheet(null); }} />
            <Button label="Nearest from my location" loading={locating} disabled={!destinations.length} onPress={locate} />
            <Text className="font-sans text-sm text-ink-700">Your location is read once to estimate straight-line distances.</Text>
            {locationError ? <Text accessibilityRole="alert" className="font-sans text-sm text-chili-700">{locationError} You can also start from a store or keep the current order.</Text> : null}
            {destinations[0] && <Button label={`Start from ${destinations[0].name}`} variant="outline" disabled={locating}
              onPress={() => nearest(destinations[0], destinations[0].name)} />}
            {!destinations.length && <Text className="font-sans text-sm text-ink-500">No matching stores have usable GPS.</Text>}
          </View> : <FlatList
            data={load}
            keyExtractor={item => item.key}
            ListHeaderComponent={<Text className="mb-3 font-sans text-sm text-ink-500">{sorted.length} pending orders · {selected.length ? `${selected.length} selected agents` : "All agents"}</Text>}
            ListEmptyComponent={<Text className="font-sans text-sm text-ink-500">No items remaining to deliver.</Text>}
            renderItem={({ item }) => <View className="my-1 flex-row items-center justify-between gap-3 rounded-xl border border-sand bg-white p-3">
              <View className="flex-1"><Text className="font-sans-bold text-sm text-ink">{item.name}</Text>{item.sku && <Text className="font-sans text-xs text-ink-500">{item.sku}</Text>}</View>
              <View className="items-end"><Text className="font-sans-bold text-sm text-ink">{formatQuantity(item.quantity, item.uom)}</Text>{!!item.packetsPerChain && <Text className="font-sans text-xs text-ink-500">{item.quantity * item.packetsPerChain} packets</Text>}</View>
            </View>}
          />}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

function DeliveryRow({ order, distanceKm }: { order: AssignedOrder; distanceKm: number | null }) {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push(`/deliveries/${order.orderId}`)}
      className="rounded-2xl border border-sand bg-white p-4 active:opacity-80"
    >
      <View className="flex-row flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
        <View className="max-w-full shrink">
          <Text className="font-sans-bold text-sm text-ink" numberOfLines={2}>
            {order.store?.storeName ?? order.deliveryAddress.storeName}
          </Text>
          <Text className="mt-0.5 font-sans text-xs text-ink-500">{order.orderId}</Text>
          <Text className="mt-0.5 font-sans text-xs text-ink-500">{formatDate(order.createdAt)}{order.agentId ? ` · ${order.agentName || order.agentId}` : ""}</Text>
        </View>
        <OrderStatusBadge status={order.status} />
      </View>
      {distanceKm !== null && <Text className="mt-1 font-sans-semibold text-xs text-cardamom-700">{distanceKm.toFixed(2)} km straight-line</Text>}

      <View className="mt-2 flex-row items-center gap-1.5">
        <MapPin size={12} color={colors.ink[500]} />
        <Text className="flex-1 font-sans text-xs text-ink-500" numberOfLines={2}>
          {order.deliveryAddress.street}, {order.deliveryAddress.city}
        </Text>
      </View>
      <View className="mt-1 flex-row items-center gap-1.5">
        <Phone size={12} color={colors.ink[500]} />
        <Text className="font-sans text-xs text-ink-500">{order.deliveryAddress.phone}</Text>
      </View>
      {order.delivery?.couldNotDeliver?.at ? (
        <View className="mt-2 flex-row items-center gap-1.5">
          <TriangleAlert size={12} color={colors.chili[700]} />
          <Text className="flex-1 font-sans-semibold text-xs text-chili-700">Reported as not delivered. Waiting for the office.</Text>
        </View>
      ) : null}
      {order.products.length > 0 && order.products.every(item => item.remainingDeliveryQuantity === 0) && <Text className="mt-2 font-sans-semibold text-xs text-chili-700">Order returned · Awaiting office review</Text>}
    </Pressable>
  );
}

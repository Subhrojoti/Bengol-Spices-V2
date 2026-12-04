import { View, Text } from "react-native";
import { colors } from "@/theme/colors";

export function OrderActivityChart({ placed, delivered, cancelled, returns }: {
  placed?: number; delivered: number; cancelled: number; returns: number;
}) {
  const rest = placed === undefined ? undefined : Math.max(0, placed - delivered - cancelled);
  const statuses = [
    { label: "Delivered", count: delivered, color: colors.cardamom[600] },
    { label: "Cancelled", count: cancelled, color: colors.chili[600] },
    ...(rest !== undefined ? [{ label: "Other statuses", count: rest, color: colors.gold.DEFAULT }] : []),
  ];
  return <View className="gap-4">
    {placed !== undefined && <View className="gap-2">
      <Text className="font-sans-bold text-sm text-ink">{placed} orders placed</Text>
      <View className="h-3 flex-row overflow-hidden rounded-full bg-sand" accessibilityElementsHidden>
        {statuses.filter(status => status.count > 0).map(status =>
          <View key={status.label} style={{ flex: status.count, backgroundColor: status.color }} />)}
      </View>
    </View>}
    <View className="flex-row flex-wrap gap-x-5 gap-y-2">
      {statuses.map(status => <View key={status.label} className="flex-row items-center gap-2">
        <View className="h-2 w-2 rounded-full" style={{ backgroundColor: status.color }} />
        <Text className="font-sans text-xs text-ink-700">{status.label} · {status.count}</Text>
      </View>)}
    </View>
    <View className="flex-row flex-wrap items-center justify-between gap-2 border-t border-sand pt-3">
      <Text className="font-sans text-xs text-ink-500">Return requests recorded in this period</Text>
      <Text className="font-sans-bold text-sm text-ink">{returns}</Text>
    </View>
  </View>;
}

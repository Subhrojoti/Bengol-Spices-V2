import { Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { orderMinimumProblem } from "@/utils/aggregateOrderMinimum";

export function OrderMinimumSummary({ required, count, failed, onRefresh }: {
  required?: number;
  count: number | null;
  failed?: boolean;
  onRefresh: () => void;
}) {
  const message = required === undefined
    ? failed ? "Could not check the order minimum." : "Checking the order minimum…"
    : orderMinimumProblem(required, count);
  return <View className="gap-1 rounded-xl border border-sand bg-white p-3">
    <Text className="font-sans-bold text-sm text-ink">Order minimum</Text>
    <Text className="font-sans text-xs text-ink-700">
      Required: {required === undefined ? "—" : `${required} packets`} · In order: {count === null ? "—" : `${count} packets`}
    </Text>
    {message ? <Text className="font-sans text-xs text-chili-700">{message}</Text>
      : <Text className="font-sans text-xs text-ink-500">{required === 0 ? "No aggregate minimum applies." : "Required packet count reached."}</Text>}
    {(failed || (required !== undefined && !!message)) && <Button label={failed ? "Retry" : "Refresh minimum"}
      variant="ghost" size="sm" onPress={onRefresh} className="self-start" />}
  </View>;
}

import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { dashboardDate } from "@/utils/dashboardData";
import { formatCurrency } from "@/utils/currency";
import type { AgentDashboardData } from "@/types/api";

const metrics = [
  { value: "sales", label: "Sales" },
  { value: "ordersPlaced", label: "Orders placed" },
  { value: "ordersDelivered", label: "Delivered" },
  { value: "collected", label: "Recorded collections" },
  { value: "due", label: "Outstanding" },
] as const;
export type DashboardMetric = typeof metrics[number]["value"];

export function PerformanceChart({ data, metric, onMetricChange }: {
  data: AgentDashboardData;
  metric: DashboardMetric;
  onMetricChange: (metric: DashboardMetric) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const report = data.performance;
  const activeMetric = report ? metric : "sales";
  const metricLabel = metrics.find(item => item.value === activeMetric)?.label;
  const rows = report ? report.buckets.map(bucket => ({
    key: bucket.from,
    caption: dashboardDate(bucket.from, report.unit === "month" ? "month" : "day"),
    through: report.unit === "week" && bucket.through !== bucket.from ? dashboardDate(bucket.through) : null,
    dates: bucket.from === bucket.through ? dashboardDate(bucket.from, "full")
      : `${dashboardDate(bucket.from, "full")} – ${dashboardDate(bucket.through, "full")}`,
    value: bucket[activeMetric], partial: bucket.partial,
  })) : data.monthly.map((bucket, index) => ({
    key: `${bucket.month}-${bucket.year ?? index}`, caption: [bucket.month, bucket.year].filter(Boolean).join(" "),
    through: null, dates: null, value: bucket.sales, partial: false,
  }));
  const format = activeMetric === "ordersPlaced" || activeMetric === "ordersDelivered" ? String : formatCurrency;
  const max = Math.max(0, ...rows.map(row => Math.abs(row.value)));

  return <View className="gap-3">
    {report && <SegmentedControl segments={[...metrics]} value={activeMetric} onChange={onMetricChange} wrap />}
    <Text className="font-sans text-xs text-ink-500">
      {report ? "Grouped by order placement date in India. “So far” marks the current period." : "Sales by placement month. The server range can include partial months."}
    </Text>
    {!max && <Text className="font-sans-semibold text-sm text-ink-700">No activity for this metric in the selected period.</Text>}
    {rows.map(row => {
      const key = `${report?.unit ?? "legacy"}-${activeMetric}-${row.key}`;
      const expanded = selected === key;
      return (
        <Pressable key={row.key} className="min-h-11 justify-center gap-1.5 px-1 py-1" accessibilityRole="button"
          accessibilityLabel={`${row.caption}${row.through ? ` to ${row.through}` : ""}${row.partial ? ", so far" : ""}, ${metricLabel} ${format(row.value)}`}
          accessibilityState={{ expanded }} onPress={() => setSelected(expanded ? null : key)}>
          <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <Text className="font-sans text-xs text-ink-700">{row.caption}{row.through ? ` – ${row.through}` : ""}{row.partial ? " · So far" : ""}</Text>
            <Text className="font-sans-bold text-sm text-ink">{format(row.value)}</Text>
          </View>
          <View className="h-2 overflow-hidden rounded-full bg-sand">
            <View className={`h-full rounded-full ${row.value < 0 ? "bg-chili-600" : row.partial ? "bg-saffron-400" : "bg-saffron-600"}`}
              style={{ width: `${max ? Math.abs(row.value) / max * 100 : 0}%` }} />
          </View>
          {expanded && <Text className="rounded-lg bg-cream px-2 py-2 font-sans text-xs text-ink-700">
            {row.dates ?? row.caption} · {metricLabel} {format(row.value)}{row.partial ? " so far" : ""}
          </Text>}
        </Pressable>
      );
    })}
  </View>;
}

import { Pressable, Text, View, ScrollView } from "react-native";

interface Segment<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export function SegmentedControl<T extends string>({ segments, value, onChange, wrap = false }: { segments: Segment<T>[]; value: T; onChange: (value: T) => void; wrap?: boolean }) {
  const content = (
      <View className={`flex-row gap-2 pb-1 ${wrap ? "flex-wrap" : ""}`}>
        {segments.map((seg) => {
          const active = seg.value === value;
          return (
            <Pressable key={seg.value} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => onChange(seg.value)} className={`max-w-full rounded-full px-4 py-2.5 ${active ? "bg-saffron-600" : "bg-white border border-sand-dark"}`}>
              <Text className={`font-sans-bold text-sm ${active ? "text-white" : "text-ink-700"}`}>
                {seg.label}
                {seg.count != null ? ` (${seg.count})` : ""}
              </Text>
            </Pressable>
          );
        })}
      </View>
  );
  return wrap ? content : <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-5" contentContainerStyle={{ paddingHorizontal: 20 }}>{content}</ScrollView>;
}

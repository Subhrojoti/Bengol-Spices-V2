import { Pressable, Text, View } from "react-native";
import { useState, type ReactNode } from "react";
import type { PublicProduct } from "@/types/api";

export type PackGroup = { key: string; sizes: PublicProduct[] };

export function groupPacks(products: PublicProduct[], cart?: ReadonlyMap<string, number>): PackGroup[] {
  const byFamily = new Map<string, PublicProduct[]>();
  for (const item of products) {
    if (cart?.has(item._id)) continue;
    const key = item.variantGroupId ? `family:${item.variantGroupId}`
      : item.packSize ? JSON.stringify([item.category, item.name.trim().toLowerCase()]) : item._id;
    const sizes = byFamily.get(key) || [];
    sizes.push(item);
    byFamily.set(key, sizes);
  }
  return Array.from(byFamily, ([key, sizes]) => ({ key, sizes }));
}

export function PackSizeGroup({ group, children }: {
  group: PackGroup; children: (item: PublicProduct) => ReactNode;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = group.sizes.find(item => item._id === selectedId) ?? group.sizes[0];
  if (!selected) return null;
  return <View>
    {group.sizes.length > 1 && <View className="mb-2 rounded-xl border border-sand bg-white p-3">
      <Text className="mb-2 font-sans-bold text-ink">{selected.name} - Select pack size</Text>
      <View className="flex-row flex-wrap gap-2">
        {group.sizes.map(item => {
          const active = item._id === selected._id;
          return <Pressable key={item._id} accessibilityRole="radio" accessibilityState={{ checked: active }}
            accessibilityLabel={item.packSize} onPress={() => setSelectedId(item._id)}
            className={active ? "min-h-11 justify-center rounded-xl bg-maroon-700 px-4" : "min-h-11 justify-center rounded-xl border border-sand bg-white px-4"}>
            <Text className={active ? "font-sans-bold text-white" : "font-sans text-ink"}>{item.packSize}</Text>
          </Pressable>;
        })}
      </View>
    </View>}
    <View key={selected._id}>{children(selected)}</View>
  </View>;
}

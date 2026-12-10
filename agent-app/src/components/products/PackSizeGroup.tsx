import { Pressable, Text, View } from "react-native";
import type { ReactNode } from "react";
import type { PublicProduct } from "@/types/api";

export type PackGroup = { key: string; sizes: PublicProduct[] };

export function groupPacks(products: PublicProduct[], cart?: ReadonlyMap<string, number>): PackGroup[] {
  const byFamily = new Map<string, PublicProduct[]>();
  for (const item of products) {
    if (cart?.has(item._id)) continue;
    const key = item.packSize ? JSON.stringify([item.category, item.name.trim().toLowerCase()]) : item._id;
    const sizes = byFamily.get(key) || [];
    sizes.push(item);
    byFamily.set(key, sizes);
  }
  return Array.from(byFamily, ([key, sizes]) => ({ key, sizes }));
}

export function PackSizeGroup({ group, expanded, toggle, children }: {
  group: PackGroup; expanded: boolean; toggle: () => void; children: (item: PublicProduct) => ReactNode;
}) {
  return <View>
    {group.sizes.length > 1 && <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={toggle} className="rounded-xl border border-sand bg-white p-4">
      <Text className="font-sans-bold text-ink">{group.sizes[0].name}</Text>
      <Text className="font-sans text-maroon-700">Choose pack size · {group.sizes.map(p => p.packSize).join(" / ")} {expanded ? "\u25b4" : "\u25be"}</Text>
    </Pressable>}
    {(group.sizes.length === 1 || expanded) && group.sizes.map(item => <View key={item._id}>{children(item)}</View>)}
  </View>;
}

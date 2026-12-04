import { Pressable, View } from "react-native";
import { PackageSearch, Search, X } from "lucide-react-native";
import { Input } from "@/components/ui/Input";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { EmptyState } from "@/components/ui/States";
import { colors } from "@/theme/colors";

interface Props {
  search: string;
  category: string;
  segments: { label: string; value: string }[];
  setSearch: (search: string) => void;
  setCategory: (category: string) => void;
}

export function ProductSearchControls({ search, category, segments, setSearch, setCategory }: Props) {
  return <View className="px-5 pb-2 pt-2">
    <Input
      accessibilityLabel="Search products"
      placeholder="Search name, SKU or pack size"
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="search"
      value={search}
      onChangeText={setSearch}
      leftIcon={<Search size={16} color={colors.ink[500]} />}
      rightSlot={search.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search"
        onPress={() => setSearch("")} className="h-11 w-11 items-center justify-center">
        <X size={18} color={colors.ink[500]} />
      </Pressable> : undefined}
    />
    <SegmentedControl segments={segments} value={category} onChange={setCategory} wrap={segments.length <= 5} />
  </View>;
}

export function OrderProductEmptyState({ hasFilters }: { hasFilters: boolean }) {
  return <EmptyState icon={<PackageSearch size={22} color={colors.ink[500]} />}
    title="No products found"
    subtitle={hasFilters ? "Clear the search or choose another category." : "There are no available products for this store."} />;
}

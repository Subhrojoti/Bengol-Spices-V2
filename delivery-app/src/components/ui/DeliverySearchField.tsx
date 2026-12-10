import { Pressable, View } from "react-native";
import { Search, X } from "lucide-react-native";
import { Input } from "@/components/ui/Input";
import { colors } from "@/theme/colors";

export function DeliverySearchField({ label, value, onChange }: { label: string; value: string; onChange: (query: string) => void }) {
  return <View className="px-5">
    <Input label={label} accessibilityLabel={label} placeholder="Store, road, phone, pincode or order ID"
      value={value} onChangeText={onChange} maxLength={120} autoCorrect={false} autoCapitalize="none"
      returnKeyType="search" leftIcon={<Search size={18} color={colors.ink[500]} />}
      rightSlot={value ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search"
        onPress={() => onChange("")} className="min-h-11 min-w-11 items-center justify-center rounded-lg active:bg-cream">
        <X size={18} color={colors.ink[700]} />
      </Pressable> : undefined} />
  </View>;
}

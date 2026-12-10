import { memo } from "react";
import { Text, View } from "react-native";
import { Card } from "@/components/ui/Card";
import { formatProductPrice, resolveReferencePrice } from "@/utils/pricing";
import { ProductThumbnail } from "@/components/products/ProductThumbnail";
import { formatQuantity } from "@/utils/uom";
import type { PublicProduct, StoreType } from "@/types/api";

const CATEGORIES: { type: StoreType; label: string }[] = [
  { type: "RETAILER", label: "Retailer" }, { type: "WHOLESALER", label: "Wholesaler" },
  { type: "DISTRIBUTOR", label: "Distributor" }, { type: "HORECA", label: "HoReCa" },
];

export const CatalogueCard = memo(function CatalogueCard({ product }: { product: PublicProduct }) {
  return <Card>
    <View className="flex-row items-center gap-3">
      <ProductThumbnail images={product.images} name={product.name} size={80} />
      <View className="min-w-0 flex-1"><Text className="font-display-bold text-lg text-ink">{product.name}{product.packSize ? " · " + product.packSize : ""}</Text>
        {product.title && product.title !== product.name && <Text className="mt-1 font-sans text-sm text-ink-700">{product.title}</Text>}
        {(product.category || product.sku) && <Text className="mt-1 font-sans text-xs text-ink-500">{[product.category, product.sku].filter(Boolean).join(" · ")}</Text>}
        {product.stock !== undefined && product.stock <= 0 && <Text className="mt-1 font-sans-bold text-xs text-chili-600">Out of stock</Text>}
      </View>
    </View>
    {CATEGORIES.map(({ type, label }) => {
      const minimum = product.minimumOrderQuantities?.[type];
      const blocked = product.blockedStoreTypes?.includes(type);
      const price = resolveReferencePrice(product, type);
      return <View key={type} className="mt-3 rounded-xl bg-cream p-3">
        <View className="flex-row flex-wrap items-center justify-between gap-2"><Text className="font-sans-bold text-sm text-ink">{label}</Text>{blocked && <Text className="font-sans-bold text-xs text-chili-600">Not available for this store type</Text>}</View>
        <Text className="mt-1 font-sans-semibold text-sm text-ink">{(product.territoryPrices?.length ?? 0) > 1 ? product.territoryPrices!.map(row => {
          const rate = row.prices[type];
          return row.state + " · " + (rate == null ? "Price unavailable" : formatProductPrice(rate, product));
        }).join("\n") : price === null ? "Price unavailable" : formatProductPrice(price, product)}</Text>
        <Text className="mt-1 font-sans text-xs text-ink-500">{minimum === undefined ? "Minimum quantity unavailable" : `Minimum: ${formatQuantity(minimum, product.uom)}`}</Text>
        {!blocked && product.stock !== undefined && minimum !== undefined && product.stock > 0 && product.stock < minimum && <Text className="mt-1 font-sans text-xs text-chili-600">Stock below this minimum</Text>}
      </View>;
    })}
  </Card>;
});

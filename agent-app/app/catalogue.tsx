import { groupPacks, PackSizeGroup, type PackGroup } from "@/components/products/PackSizeGroup";
import { useMemo, useRef, useState } from "react";
import { FlatList, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppHeader } from "@/components/ui/AppHeader";
import { Button } from "@/components/ui/Button";
import { LoadingState, ErrorState, EmptyState } from "@/components/ui/States";
import { CatalogueCard } from "@/components/products/CatalogueCard";
import { productApi } from "@/api/product.api";
import { getErrorMessage } from "@/api/client";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { PackageSearch } from "lucide-react-native";
import { ProductSearchControls } from "@/components/products/ProductSearchControls";
import { useProductSearch } from "@/hooks/useProductSearch";


export default function CatalogueScreen() {
  const focused = useIsFocused();
  const { data, isFetching, isPaused, isError, error, refetch } = useQuery({
    queryKey: ["catalog", "reference"],
    queryFn: ({ signal }) => productApi.getAgentCatalogue(signal),
    enabled: focused,
  });
  const { pulling, onPull } = usePullToRefresh(refetch);
  const filters = useProductSearch(data);
  const list = useRef<FlatList<PackGroup>>(null);
  const groups = useMemo(() => groupPacks(filters.filtered), [filters.filtered]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const message = isPaused ? "Check your internet connection and try again." : getErrorMessage(error);

  return <SafeAreaView className="flex-1 bg-cream" edges={["top"]}>
    <AppHeader title="Product catalogue" showBack />
    <View className="px-5">
      <Text className="font-sans text-xs leading-5 text-ink-500">Your assigned rates and minimum quantities by store type. Default prices apply where no rate is assigned. GST is included.</Text>
    </View>
    <ProductSearchControls {...filters}
      setSearch={value => { list.current?.scrollToOffset({ offset: 0, animated: false }); filters.setSearch(value); }}
      setCategory={value => { list.current?.scrollToOffset({ offset: 0, animated: false }); filters.setCategory(value); }} />
    {data === undefined ? (
      isPaused || (isError && !isFetching)
        ? <ErrorState message={message} onRetry={() => { void refetch(); }} />
        : <LoadingState message="Loading catalogue..." />
    ) : (
      <>
        {(isError || isPaused) && <View className="mx-5 rounded-xl border border-sand bg-white p-3">
          <Text className="mb-2 font-sans text-sm text-ink-500">Could not refresh the catalogue. Showing previously loaded products.</Text>
          <Button label="Try again" variant="outline" onPress={() => { void refetch(); }} loading={isFetching} />
        </View>}
        <FlatList
          ref={list}
          data={groups}
          keyExtractor={group => group.key}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={5}
          contentContainerStyle={{ padding: 20, gap: 14, flexGrow: 1 }}
          refreshing={pulling}
          onRefresh={onPull}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => <PackSizeGroup group={item} expanded={expanded === item.key} toggle={() => setExpanded(expanded === item.key ? null : item.key)}>{product => <CatalogueCard product={product} />}</PackSizeGroup>}
          ListEmptyComponent={<EmptyState
            icon={<PackageSearch size={24} />}
            title={data.length ? "No matching products" : "No products available"}
            subtitle={data.length ? "Try another search or choose a different category." : "Pull down to check for updates."}
          />}
        />
      </>
    )}
  </SafeAreaView>;
}

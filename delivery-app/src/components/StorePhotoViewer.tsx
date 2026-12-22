import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, View, Text, Image, Modal, Pressable, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ImageOff } from "lucide-react-native";
import { colors } from "@/theme/colors";
import { sizedImage } from "@/utils/image";
import { Button } from "@/components/ui/Button";

type PhotoProps = { url?: string; name: string; compact?: boolean };

export function StorePhotoViewer({ url, name, compact = false }: PhotoProps) {
  const window = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [original, setOriginal] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const source = typeof url === "string" ? url.trim().replace(/^http:\/\/res\.cloudinary\.com\//i, "https://res.cloudinary.com/") : "";

  useEffect(() => {
    setOpen(false);
    setThumbnailFailed(false);
  }, [source]);

  if (!/^https?:\/\/[^/\s]+/i.test(source)) {
    return compact ? null : <Text className="mt-3 font-sans text-xs text-ink-500">Store photo unavailable</Text>;
  }

  const preview = original ? source : sizedImage(source, Math.max(window.width, window.height));
  const showPhoto = () => {
    setOriginal(false);
    setStatus("loading");
    setOpen(true);
  };

  return (
    <View className={compact ? "mr-3 w-[72px] self-start" : "mt-3"}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View photo of ${name}`}
        onPress={showPhoto}
        className="overflow-hidden rounded-xl border border-sand bg-cream active:opacity-80"
      >
        {thumbnailFailed ? (
          <View className="h-12 items-center justify-center">
            <ImageOff size={20} color={colors.ink[500]} />
          </View>
        ) : (
          <Image
            key={source}
            source={{ uri: sizedImage(source, compact ? 72 : window.width) }}
            resizeMethod="resize"
            style={{ width: "100%", height: compact ? 60 : 112 }}
            resizeMode="cover"
            onError={() => setThumbnailFailed(true)}
          />
        )}
        <Text className="px-1 py-1.5 text-center font-sans-bold text-xs text-saffron-700">
          {compact ? "View photo" : "View store photo"}
        </Text>
      </Pressable>
      {open && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)}>
          <SafeAreaView className="flex-1 bg-black">
            <View className="flex-row items-center gap-3 px-4 py-3">
              <Text className="flex-1 font-sans-bold text-base text-white" numberOfLines={2}>{name}</Text>
              <Button label="Close photo" onPress={() => setOpen(false)} />
            </View>
            <View className="flex-1 items-center justify-center gap-4">
              {status === "failed" ? (
                <>
                  <Text accessibilityRole="alert" className="px-5 text-center font-sans text-sm text-white">
                    Could not load the store photo. Check your connection and retry.
                  </Text>
                  <Button label="Retry photo" onPress={showPhoto} />
                </>
              ) : (
                <Image
                  key={preview}
                  source={{ uri: preview }}
                  resizeMethod="resize"
                  resizeMode="contain"
                  style={{ flex: 1, width: "100%" }}
                  onLoad={() => setStatus("ready")}
                  onError={() => {
                    if (preview !== source) setOriginal(true);
                    else setStatus("failed");
                  }}
                />
              )}
              {status === "loading" && <ActivityIndicator accessibilityLabel="Loading store photo" size="large" color={colors.white} style={{ position: "absolute" }} />}
            </View>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}

// Keep photo and navigation taps independent, including for screen readers.
export function StoreStopCard({ url, name, onPress, children }: PhotoProps & { onPress: () => void; children: ReactNode }) {
  return (
    <View className="flex-row rounded-2xl border border-sand bg-white p-4">
      <StorePhotoViewer url={url} name={name} compact />
      <Pressable accessibilityRole="button" onPress={onPress} className="flex-1 active:opacity-80">
        {children}
      </Pressable>
    </View>
  );
}

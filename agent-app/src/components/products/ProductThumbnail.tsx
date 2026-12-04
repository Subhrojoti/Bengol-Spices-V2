import { useState } from "react";
import { Image, View } from "react-native";
import { Package } from "lucide-react-native";
import { sizedImage } from "@/utils/image";
import { colors } from "@/theme/colors";
import type { PublicProduct } from "@/types/api";

export function ProductThumbnail({ images, name, size }: { images: PublicProduct["images"]; name: string; size: number }) {
  const urls = [...new Set([images?.front?.url, images?.back?.url].filter((url): url is string => typeof url === "string" && !!url))];
  return <Photo key={JSON.stringify(urls)} urls={urls} name={name} size={size} />;
}

function Photo({ urls, name, size }: { urls: string[]; name: string; size: number }) {
  const [index, setIndex] = useState(0);
  const url = urls[index];
  const style = { width: size, height: size };
  return url ? <Image key={url} accessibilityLabel={name} source={{ uri: sizedImage(url, size) }}
    resizeMode="contain" resizeMethod="resize" style={style} className="rounded-xl bg-cream" onError={() => setIndex(index + 1)} />
    : <View accessible accessibilityLabel={`${name} image unavailable`} className="items-center justify-center rounded-xl bg-cream" style={style}>
      <Package color={colors.ink[500]} size={20} />
    </View>;
}

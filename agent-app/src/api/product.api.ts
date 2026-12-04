import { isAxiosError } from "axios";
import { api } from "./client";
import { unwrapList } from "./unwrap";
import type { PublicProduct } from "@/types/api";

function readCatalogue(response: unknown): PublicProduct[] {
  const data = response as { success?: boolean; products?: PublicProduct[] } | null;
  if (data?.success !== true || !Array.isArray(data.products) ||
      !data.products.every(product => product && typeof product._id === "string" && product._id &&
        typeof product.name === "string" && typeof product.uom === "string")) {
    throw new Error("The server returned an incomplete catalogue. Try again.");
  }
  return data.products;
}

export const productApi = {
  async getAgentCatalogue(signal?: AbortSignal): Promise<PublicProduct[]> {
    try {
      const { data } = await api.get("/products/agent/catalogue", { signal });
      return readCatalogue(data);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) {
        throw new Error("The catalogue is unavailable on this server. Try again, or contact the office if it keeps happening.");
      }
      throw error;
    }
  },
  getPublicCatalog: (signal?: AbortSignal): Promise<PublicProduct[]> =>
    api.get("/products/public/allProduct", { signal }).then((r) => unwrapList<PublicProduct>(r.data)),

  // The catalogue priced for one of the agent's stores: location prices
  // the admin set for that territory, defaults everywhere else. Same
  // fields as the public catalogue, so the pricing helper needs no change.
  getStoreCatalog: (consumerId: string, signal?: AbortSignal): Promise<PublicProduct[]> =>
    api.get(`/agent/store/${encodeURIComponent(consumerId)}/products`, { signal }).then(r => readCatalogue(r.data)),
};

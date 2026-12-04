import { useRef, useState } from "react";
import { LOCATION_HELP, readLocation } from "@/utils/location";
import { validMapPoint } from "@/utils/deliveryView";

export function usePlanningLocation() {
  const running = useRef(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const getLocation = async () => {
    if (running.current) return null;
    running.current = true;
    setLocating(true);
    setLocationError("");
    try {
      const result = await readLocation(7000);
      if (result.ok && validMapPoint(result.fix)) return { latitude: result.fix.latitude, longitude: result.fix.longitude };
      setLocationError(result.ok ? LOCATION_HELP.unavailable : LOCATION_HELP[result.reason]);
      return null;
    } finally {
      running.current = false;
      setLocating(false);
    }
  };
  return { getLocation, locating, locationError, clearLocationError: () => setLocationError("") };
}

// @ts-check

/** @typedef {{ latitude: number, longitude: number }} Point */

/** @param {number} degrees */
const toRadians = degrees => (degrees * Math.PI) / 180;

/** @param {Point} from @param {Point} to */
export function distanceInMetres(from, to) {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

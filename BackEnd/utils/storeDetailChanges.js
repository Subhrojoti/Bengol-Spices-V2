import { normalizeSalesState, normalizePincode } from "./salesLocation.js";
import { readGstNumber, registrationGps } from "./storeDetails.js";
import { STORE_TYPES } from "./pricing.js";

export const STORE_DETAIL_FIELDS = ["storeName", "ownerName", "phone", "address", "gstNumber", "image", "location"];
export const storeDetailSnapshot = (store, fields = STORE_DETAIL_FIELDS) =>
  Object.fromEntries(fields.map(key => [key, store[key]]));
const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };

export function readStoreDetailChanges(raw, file, { office = false } = {}) {
  let input;
  try { input = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { fail("Invalid store changes"); }
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).some(key => !(STORE_DETAIL_FIELDS.includes(key) && key !== "image") && !(office && key === "storeType"))) {
    fail("Choose supported store details to change.");
  }
  const changes = {};
  for (const key of ["storeName", "ownerName", "phone"]) {
    if (!Object.hasOwn(input, key)) continue;
    if (typeof input[key] !== "string" || !input[key].trim() || input[key].length > (key === "phone" ? 10 : 120)) fail(`Enter a valid ${key}`);
    changes[key] = input[key].trim();
  }
  if (changes.phone && !/^\d{10}$/.test(changes.phone)) fail("Enter a valid 10-digit phone number");
  if (Object.hasOwn(input, "gstNumber")) {
    try { changes.gstNumber = readGstNumber(input.gstNumber); } catch (error) { fail(error.message); }
  }
  if (Object.hasOwn(input, "address")) {
    const address = input.address;
    const keys = ["state", "city", "street", "pincode"];
    if (!address || typeof address !== "object" || Array.isArray(address) || Object.keys(address).some(key => !keys.includes(key))
      || keys.some(key => typeof address[key] !== "string" || !address[key].trim() || address[key].length > 300)) fail("Enter a complete valid address");
    changes.address = { state: normalizeSalesState(address.state), city: address.city.trim(), street: address.street.trim(), pincode: normalizePincode(address.pincode) };
    if (!/^\d{6}$/.test(changes.address.pincode)) fail("Enter a valid 6-digit pincode");
  }
  if (Object.hasOwn(input, "location")) {
    const location = input.location;
    if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)
      || location.latitude < 6 || location.latitude > 38 || location.longitude < 68 || location.longitude > 98) fail("Enter a valid store GPS location");
    let metadata = {};
    if (!office) {
      try {
        metadata = registrationGps({ registrationVersion: 2, locationAccuracy: location.accuracy, locationCapturedAt: location.capturedAt, photoTakenAt: location.photoTakenAt, locationMocked: location.mocked });
      } catch (error) { fail(error.message); }
    }
    changes.location = { latitude: location.latitude, longitude: location.longitude, ...metadata };
  }
  if (Object.hasOwn(input, "storeType")) {
    if (!STORE_TYPES.includes(input.storeType)) fail("Choose a valid store type.");
    changes.storeType = input.storeType;
  }
  if (file) changes.image = { url: file.path, publicId: file.filename };
  if (!Object.keys(changes).length) fail("Choose at least one change");
  return changes;
}

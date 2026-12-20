import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import * as SecureStore from "expo-secure-store";
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, digestStringAsync, CryptoDigestAlgorithm, randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { AppState, Platform } from "react-native";
import { api } from "@/api/client";
import { tokenStorage } from "@/utils/tokenStorage";

export interface DutyFix {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: number;
}

export interface DutyShift {
  id: string;
  agentId: string;
  startedAt: string;
  endedAt: string | null;
  open: boolean;
  onThisDevice: boolean;
}

interface DutyStatus {
  agentId: string;
  shift: DutyShift | null;
  lastLocation: (Omit<DutyFix, "capturedAt"> & { capturedAt: string }) | null;
  intervalSeconds: number;
  warehouseChanged?: boolean;
}

interface SavedDuty {
  shift: DutyShift;
  sessionHash: string;
  intervalSeconds: number;
  points: DutyFix[];
  lastFix?: DutyFix;
  endedAt?: number;
}

export interface DutyView {
  shift: DutyShift | null;
  lastLocation: DutyFix | null;
  pendingClockOut: boolean;
  pendingLocations: number;
  intervalSeconds: number;
  tracking: boolean;
}

const TASK = "bengol-delivery-duty-location";
const DEVICE_KEY = "delivery-duty.device";
const CRYPTO_KEY = "delivery-duty.encryption";
const QUEUE_POINTER = "delivery-duty.queue";
const storageOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const dutyUrl = "/delivery-partner/duty";
const MAX_OFFLINE_POINTS = 360;
const MAX_POINT_AGE = 24 * 60 * 60 * 1000;
let operations = Promise.resolve<unknown>(undefined);
let stopRequested = false;
let startedInThisProcess = false;

function serial<T>(work: () => Promise<T>): Promise<T> {
  const result = operations.then(work, work);
  operations = result.catch(() => {});
  return result;
}

const queueFile = (index: string) => new File(Paths.document, `delivery-duty-${index}.bin`);

async function queueKey(create = false) {
  const previous = await SecureStore.getItemAsync(CRYPTO_KEY);
  if (previous) return AESEncryptionKey.import(previous, "base64");
  if (!create) throw new Error("Could not read saved duty tracking.");
  const key = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(CRYPTO_KEY, await key.encoded("base64"), storageOptions);
  return key;
}

async function readQueue(): Promise<SavedDuty[]> {
  const slot = await SecureStore.getItemAsync(QUEUE_POINTER);
  if (!slot) return [];
  const sealed = AESSealedData.fromCombined(await queueFile(slot).bytes());
  const bytes = await aesDecryptAsync(sealed, await queueKey());
  return JSON.parse(new TextDecoder().decode(bytes)) as SavedDuty[];
}

async function saveQueue(records: SavedDuty[]) {
  const previous = await SecureStore.getItemAsync(QUEUE_POINTER);
  if (!records.length) {
    await SecureStore.deleteItemAsync(QUEUE_POINTER);
    if (previous && queueFile(previous).exists) queueFile(previous).delete();
    return;
  }
  const slot = previous === "1" ? "2" : "1";
  // ASCII JSON preserves the queue on native runtimes without TextEncoder.
  const json = JSON.stringify(records).replace(/[^\u0000-\u007f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const sealed = await aesEncryptAsync(Uint8Array.from(json, char => char.charCodeAt(0)), await queueKey(true));
  queueFile(slot).write(await sealed.combined());
  // Switch the pointer only when the new encrypted copy is complete.
  await SecureStore.setItemAsync(QUEUE_POINTER, slot, storageOptions);
  if (previous && queueFile(previous).exists) queueFile(previous).delete();
}

async function headersFor(token: string) {
  let deviceId = await SecureStore.getItemAsync(DEVICE_KEY);
  if (!deviceId) {
    deviceId = randomUUID();
    await SecureStore.setItemAsync(DEVICE_KEY, deviceId, storageOptions);
  }
  return { Authorization: `Bearer ${token}`, "X-Duty-Device": deviceId };
}

const hashToken = (token: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
const activeRecord = (records: SavedDuty[], hash: string) => records.find(row => row.sessionHash === hash && !row.endedAt);
const tracked = () => Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false);

async function stopNative() {
  startedInThisProcess = false;
  if (await tracked()) await Location.stopLocationUpdatesAsync(TASK).catch(() => {});
}

async function startNative(intervalSeconds: number) {
  if (stopRequested || AppState.currentState !== "active") return;
  if (await tracked()) {
    if (startedInThisProcess) return;
    // Expo restores the registration after a process restart, even if the
    // Android foreground service has stopped. Start it from the visible app.
    await stopNative();
  }
  if (stopRequested || AppState.currentState !== "active") return;
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: intervalSeconds * 1000,
    distanceInterval: 0,
    deferredUpdatesInterval: intervalSeconds * 1000,
    showsBackgroundLocationIndicator: true,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: "Bengol Delivery • On duty",
      notificationBody: "Location is shared with authorised office staff while you are on duty.",
    },
  });
  startedInThisProcess = true;
  if (stopRequested) await stopNative();
}

function readFix(fix: Location.LocationObject): DutyFix | null {
  const { latitude, longitude, accuracy } = fix.coords;
  if (fix.mocked || !Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180 || (!latitude && !longitude) || typeof accuracy !== "number" ||
      !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 75 ||
      !Number.isFinite(fix.timestamp) || fix.timestamp > Date.now() + 15_000) return null;
  return { latitude, longitude, accuracy, capturedAt: fix.timestamp };
}

async function permissions(ask: boolean) {
  const foreground = await (ask ? Location.requestForegroundPermissionsAsync() : Location.getForegroundPermissionsAsync());
  if (!foreground.granted || !await Location.hasServicesEnabledAsync()) return false;
  if (Platform.OS !== "ios") return true;
  return (await (ask ? Location.requestBackgroundPermissionsAsync() : Location.getBackgroundPermissionsAsync())).granted;
}

function showRecord(record: SavedDuty | undefined, tracking: boolean): DutyView {
  return { shift: record?.shift ?? null, tracking, pendingClockOut: Boolean(record?.endedAt),
    pendingLocations: record?.points.length ?? 0, intervalSeconds: record?.intervalSeconds ?? 120, lastLocation: record?.lastFix ?? null };
}

async function flush(records: SavedDuty[], record: SavedDuty, token: string) {
  const headers = await headersFor(token);
  const url = `${dutyUrl}/${record.shift.id}`;
  if (record.endedAt) {
    await api.post(`${url}/end`, { endedAt: record.endedAt, location: record.lastFix }, { headers, timeout: 5000 });
  }
  while (record.points.length) {
    const locations = record.points.slice(0, 40);
    try {
      const response = await api.post<{ open?: boolean }>(`${url}/locations`, { locations }, { headers, timeout: 5000 });
      if (!record.endedAt && response.data.open === false) {
        stopRequested = true;
        await stopNative();
        await saveQueue(records.filter(row => row !== record));
        return false;
      }
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      // After a warehouse move, the previous warehouse's location queue
      // expires locally. The confirmed end still belongs to the old shift.
      if (!(status === 409 && record.endedAt)) throw error;
      record.points = [];
      break;
    }
    record.points = record.points.slice(locations.length);
    await saveQueue(records);
  }
  if (record.endedAt) await saveQueue(records.filter(row => row !== record));
  return true;
}

// Stop capture before retrying a clock-out. Only connectivity failures are
// allowed to keep an active session collecting encrypted offline samples.
async function closeRecord(records: SavedDuty[], record: SavedDuty, token: string, send = true) {
  stopRequested = true;
  record.endedAt ??= Date.now();
  await stopNative();
  await saveQueue(records);
  if (send) {
    try {
      await flush(records, record, token);
      return showRecord(undefined, false);
    } catch { /* Retry from the next authenticated status refresh. */ }
  }
  return showRecord(record, false);
}

async function uploadActive(records: SavedDuty[], record: SavedDuty, token: string) {
  try {
    if (!await flush(records, record, token)) return showRecord(undefined, false);
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    if (status === 401 || status === 403 || status === 404 || status === 409) {
      return closeRecord(records, record, token, status === 409);
    }
    // Transient network failures leave the encrypted batch available for retry.
  }
  return null;
}

export const dutyAvailable = async () => Platform.OS !== "web" && await TaskManager.isAvailableAsync();

export async function readDuty(): Promise<DutyView> {
  return serial(async () => {
    const token = await tokenStorage.get();
    if (!token) return showRecord(undefined, false);
    const hash = await hashToken(token);
    const records = await readQueue();
    const local = records.find(row => row.sessionHash === hash);
    let status: DutyStatus;
    try {
      const headers = await headersFor(token);
      status = (await api.get<DutyStatus>(dutyUrl, { headers, timeout: 5000 })).data;
    } catch (error) {
      const code = (error as { response?: { status?: number } }).response?.status;
      if ([401, 403, 404].includes(code ?? 0)) {
        if (local && !local.endedAt) await closeRecord(records, local, token, false);
        else await stopNative();
        throw error;
      }
      if (!local) throw error;
      if (await tokenStorage.get() !== token) return showRecord(undefined, false);
      if (!local.endedAt && !stopRequested) {
        if (!await permissions(false)) return closeRecord(records, local, token, false);
        await startNative(local.intervalSeconds).catch(() => {});
      }
      return showRecord(local, await tracked() && !local.endedAt);
    }
    if (await tokenStorage.get() !== token) return showRecord(undefined, false);
    const saved = records.find(row => row.shift.agentId === status.agentId);
    if (saved?.endedAt) {
      saved.sessionHash = hash;
      await saveQueue(records);
      try { await flush(records, saved, token); }
      catch (error) {
        // A removed shift must not keep this device stuck in pending clock-out.
        if (status.shift || (error as { response?: { status?: number } }).response?.status !== 404) return showRecord(saved, false);
        await saveQueue(records.filter(row => row !== saved));
      }
      if (status.shift?.id === saved.shift.id) return showRecord(undefined, false);
    }
    const lastLocation = status.lastLocation && { ...status.lastLocation, capturedAt: Date.parse(status.lastLocation.capturedAt) };
    if (!status.shift?.onThisDevice) {
      await stopNative();
      if (saved && !saved.endedAt) await saveQueue(records.filter(row => row !== saved));
      return { ...showRecord(undefined, false), shift: status.shift, lastLocation };
    }
    const savedFix = saved?.shift.id === status.shift.id ? saved.lastFix : undefined;
    const record: SavedDuty = {
      shift: status.shift, sessionHash: hash, intervalSeconds: status.intervalSeconds,
      points: saved?.shift.id === status.shift.id && !saved.endedAt ? saved.points : [],
      lastFix: savedFix && savedFix.capturedAt > (lastLocation?.capturedAt ?? 0) ? savedFix : lastLocation ?? undefined,
    };
    const next = [...records.filter(row => row.shift.agentId !== status.agentId), record];
    if (status.warehouseChanged || !await permissions(false)) {
      return closeRecord(next, record, token);
    }
    await saveQueue(next);
    if (record.points.length) {
      const stopped = await uploadActive(next, record, token);
      if (stopped) return stopped;
    }
    if (!stopRequested) await startNative(record.intervalSeconds).catch(() => {});
    return showRecord(record, await tracked());
  });
}

export async function startDuty() {
  const token = await tokenStorage.get();
  if (!token) throw new Error("Sign in to start duty.");
  if (!await dutyAvailable()) throw new Error("Duty tracking requires an updated native Delivery App build.");
  if (!await permissions(true)) throw new Error("Allow location and turn on GPS before going on duty.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fix = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
    new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 20_000); }),
  ]).finally(() => clearTimeout(timer));
  const location = fix && readFix(fix);
  if (!location || Date.now() - location.capturedAt > 60_000) throw new Error("Could not get an accurate GPS fix. Move to an open area and try again.");
  return serial(async () => {
    if (await tokenStorage.get() !== token || AppState.currentState !== "active") throw new Error("Reopen the dashboard and start duty again.");
    const records = await readQueue();
    const sessionHash = await hashToken(token);
    if (records.some(row => row.sessionHash === sessionHash && row.endedAt)) throw new Error("Sync your previous clock-out first.");
    const headers = await headersFor(token);
    const { data } = await api.post<{ shift: DutyShift; intervalSeconds: number }>(`${dutyUrl}/start`, { location }, { headers });
    const record = { shift: data.shift, sessionHash, intervalSeconds: data.intervalSeconds, points: [], lastFix: location };
    stopRequested = false;
    try {
      await saveQueue([...records.filter(row => row.shift.agentId !== record.shift.agentId), record]);
      if (await tokenStorage.get() !== token || AppState.currentState !== "active") throw new Error("Keep the Delivery App open to start tracking.");
      await startNative(record.intervalSeconds);
      if (!await tracked()) throw new Error("Could not start location tracking.");
      return showRecord(record, true);
    } catch (error) {
      await stopNative();
      const ended = { ...record, endedAt: Date.now() };
      const next = [...records.filter(row => row.shift.agentId !== ended.shift.agentId), ended];
      await saveQueue(next).catch(() => {});
      await flush(next, ended, token).catch(() => {});
      throw error;
    }
  });
}

export async function endDuty(sessionToken?: string, send = true) {
  const token = sessionToken ?? await tokenStorage.get();
  if (!token) return showRecord(undefined, false);
  const endedAt = Date.now();
  stopRequested = true;
  await stopNative();
  return serial(async () => {
    const hash = await hashToken(token);
    const records = await readQueue();
    const record = records.find(row => row.sessionHash === hash);
    if (!record) return showRecord(undefined, false);
    record.endedAt ??= endedAt;
    return closeRecord(records, record, token, send);
  });
}

if (Platform.OS !== "web") TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  if (stopRequested || (!error && !data?.locations?.length)) return;
  return serial(async () => {
    try {
      const token = await tokenStorage.get();
      if (!token || stopRequested) {
        await stopNative();
        return;
      }
      const records = await readQueue();
      const record = activeRecord(records, await hashToken(token));
      if (!record || stopRequested) {
        await stopNative();
        return;
      }
      if (!await permissions(false)) {
        await closeRecord(records, record, token);
        return;
      }
      // Revocation can arrive as a native error without a location payload.
      // A transient provider error with permission intact is not a clock-out.
      if (error || !data?.locations?.length) return;
      const minInterval = record.intervalSeconds * 1000;
      const fixes = data.locations?.map(readFix).filter((fix): fix is DutyFix => !!fix)
        .sort((a, b) => a.capturedAt - b.capturedAt) || [];
      for (const fix of fixes) {
        if (stopRequested || fix.capturedAt < Date.parse(record.shift.startedAt) ||
            fix.capturedAt < Date.now() - MAX_POINT_AGE ||
            (record.lastFix && fix.capturedAt - record.lastFix.capturedAt < minInterval - 5000)) continue;
        record.points.push(fix);
        record.lastFix = fix;
      }
      if (stopRequested) return;
      record.points = record.points.filter(fix => fix.capturedAt >= Date.now() - MAX_POINT_AGE).slice(-MAX_OFFLINE_POINTS);
      if (record.points.length) {
        await saveQueue(records);
        await uploadActive(records, record, token);
      }
    } catch { /* A transient network loss keeps the encrypted queue on-device. */ }
  });
});

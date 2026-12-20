const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src/utils/dutyTracking.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test("Android config permits Expo's persisted location jobs and the on-duty location service", () => {
  const config = require("../app.json").expo;
  assert(config.android.permissions.includes("android.permission.RECEIVE_BOOT_COMPLETED"));
  const [, location] = config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === "expo-location");
  assert.equal(location.isAndroidForegroundServiceEnabled, true);
});

function setup() {
  const controls = { uploadStatus: 0, closed: false };
  const secrets = new Map(), files = new Map(), requests = [];
  let granted = false, tracked = false, nativeStarts = 0, online = true, shift = null, receiveLocation, token = "session-one";
  let now = Date.now();
  class TestDate extends Date { static now() { return now; } }
  const position = () => ({ timestamp: now, coords: { latitude: 22.5, longitude: 88.3, accuracy: 18 } });
  const imports = {
    "react-native": { Platform: { OS: "android" }, AppState: { currentState: "active" } },
    "expo-location": {
      Accuracy: { Balanced: 1, High: 2 },
      requestForegroundPermissionsAsync: async () => ({ granted }),
      getForegroundPermissionsAsync: async () => ({ granted }),
      hasServicesEnabledAsync: async () => true,
      getCurrentPositionAsync: async () => position(),
      hasStartedLocationUpdatesAsync: async () => tracked,
      startLocationUpdatesAsync: async () => { tracked = true; nativeStarts += 1; },
      stopLocationUpdatesAsync: async () => { tracked = false; },
    },
    "expo-task-manager": { isAvailableAsync: async () => true, defineTask: (_, callback) => { receiveLocation = callback; } },
    "expo-secure-store": {
      getItemAsync: async key => secrets.get(key) || null,
      setItemAsync: async (key, value) => { secrets.set(key, value); },
      deleteItemAsync: async key => { secrets.delete(key); },
    },
    "expo-file-system": {
      Paths: { document: "test" },
      File: class {
        constructor(_, name) { this.name = name; }
        get exists() { return files.has(this.name); }
        write(bytes) { files.set(this.name, bytes); }
        async bytes() { return files.get(this.name); }
        delete() { files.delete(this.name); }
      },
    },
    "expo-crypto": {
      AESEncryptionKey: { generate: async () => ({ encoded: async () => "test-key" }), import: async () => ({}) },
      AESSealedData: { fromCombined: bytes => bytes },
      aesEncryptAsync: async bytes => ({ combined: async () => bytes.map(value => value ^ 0xff) }),
      aesDecryptAsync: async bytes => bytes.map(value => value ^ 0xff),
      CryptoDigestAlgorithm: { SHA256: "sha256" }, digestStringAsync: async (_, value) => `hash-${value}`,
      randomUUID: () => "00000000-0000-4000-8000-000000000018",
    },
    "@/utils/tokenStorage": { tokenStorage: { get: async () => token } },
    "@/api/client": { api: {
      get: async () => {
        if (!online) throw new Error("offline");
        return { data: { agentId: "A", shift, lastLocation: null, intervalSeconds: 120 } };
      },
      post: async (url, body) => {
        requests.push({ url, body });
        if (!online) throw new Error("offline");
        if (url.endsWith("/locations")) {
          if (controls.uploadStatus) throw { response: { status: controls.uploadStatus } };
          if (controls.closed) {
            shift = null;
            return { data: { open: false } };
          }
        }
        if (url.endsWith("/start")) shift = { id: "shift", agentId: "A", onThisDevice: true, open: true, startedAt: new Date(Date.now() - 300_000).toISOString() };
        if (url.endsWith("/end")) shift = null;
        return { data: { shift, intervalSeconds: 120 } };
      },
    } },
  };
  const load = () => {
    const module = { exports: {} };
    vm.runInNewContext(source, { module, exports: module.exports, require: name => imports[name], TextEncoder, TextDecoder, Date: TestDate, setTimeout, clearTimeout });
    return module.exports;
  };
  return {
    load, files, requests, controls, send: () => receiveLocation({ data: { locations: [position()] } }),
    locationError: () => receiveLocation({ error: { message: "Location unavailable" } }),
    advance: () => { now += 125_000; },
    get tracked() { return tracked; }, get nativeStarts() { return nativeStarts; },
    set granted(value) { granted = value; }, set online(value) { online = value; }, set token(value) { token = value; },
    switchDuringFix() { imports["expo-location"].getCurrentPositionAsync = async () => { token = "different"; return position(); }; },
  };
}

test("duty requests permission first, resumes saved tracking and syncs an offline clock-out without further capture", async () => {
  const state = setup();
  const { load, files, requests } = state;
  const original = load();
  await assert.rejects(original.startDuty(), /Allow location/);
  assert.equal(requests.length, 0);
  state.granted = true;
  assert.equal((await original.startDuty()).tracking, true);
  assert.equal(requests[0].url, "/delivery-partner/duty/start");
  const reopened = load();
  assert.equal((await reopened.readDuty()).tracking, true);
  assert.equal(state.nativeStarts, 2);
  state.advance();
  state.online = false;
  await state.send();
  assert.equal(requests.at(-1).url.endsWith("/locations"), true);
  assert.equal([...files.values()].some(bytes => new TextDecoder().decode(bytes).includes("latitude")), false);
  const ended = await reopened.endDuty();
  assert.equal(ended.pendingClockOut, true);
  assert.equal(state.tracked, false);
  const before = requests.length;
  await state.send();
  assert.equal(requests.length, before);
  state.online = true;
  state.token = "session-refreshed";
  const synced = await reopened.readDuty();
  assert.equal(synced.shift, null);
  assert.equal(synced.pendingClockOut, false);
  assert.equal(files.size, 0);
  assert.equal(requests.at(-1).url.endsWith("/locations"), true);
});

for (const reason of [401, 403, 404, 409, "closed", "permission"]) {
  test("location capture stops on " + reason + " and ignores subsequent native events", async () => {
    const state = setup();
    state.granted = true;
    const duty = state.load();
    await duty.startDuty();
    state.advance();
    if (reason === "permission") state.granted = false;
    else if (reason === "closed") state.controls.closed = true;
    else state.controls.uploadStatus = reason;
    await state.send();
    assert.equal(state.tracked, false);
    const count = state.requests.length;
    state.advance();
    await state.send();
    assert.equal(state.requests.length, count);
    if (reason === "permission") assert.equal(state.requests.some(row => row.url.endsWith("/locations")), false);
    state.controls.uploadStatus = 0;
    assert.equal((await duty.readDuty()).shift, null);
    assert.equal(state.files.size, 0);
  });
}

test("native GPS errors recheck permission even without a fix, including offline", async () => {
  const state = setup();
  state.granted = true;
  const duty = state.load();
  await duty.startDuty();
  await state.locationError();
  assert.equal(state.tracked, true);
  state.granted = false;
  state.online = false;
  await state.locationError();
  assert.equal(state.tracked, false);
  assert.equal((await duty.readDuty()).pendingClockOut, true);
  state.online = true;
  assert.equal((await duty.readDuty()).shift, null);
  assert.equal(state.files.size, 0);
});

test("a pending GPS prompt cannot clock in a different session", async () => {
  const state = setup();
  state.granted = true;
  state.switchDuringFix();
  await assert.rejects(state.load().startDuty(), /dashboard/);
  assert.equal(state.requests.length, 0);
  assert.equal(state.tracked, false);
});

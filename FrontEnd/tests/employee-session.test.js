import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import axios from "axios";
import { employeeHomePath, employeeSessionValid } from "../src/utils/employeeSession.js";
import { employeePortalUrl, isEmployeePath } from "../src/utils/employeePortal.js";

test("employee portal handoff preserves a deep link before storage is selected", () => {
  const location = { pathname: "/employee/teams/TM-00000000000000F1/orders", search: "?q=test", hash: "#order" };
  for (const host of ["www.bengolspices.com", "bengolspices.com", "admin.bengolspices.com"]) {
    assert.equal(employeePortalUrl(host, location), "https://employee.bengolspices.com" + location.pathname + location.search + location.hash);
  }
  assert.equal(employeePortalUrl("employee.bengolspices.com", location), null);
  assert.equal(employeePortalUrl("localhost", location), null);
  assert.equal(isEmployeePath("/employees"), false);
  assert.equal(employeePortalUrl("www.bengolspices.com", { pathname: "/agent/login" }), null);
});

test("employee routes require an unexpired Employee session and use only a valid team landing hint", () => {
  const token = (role, exp) => `header.${btoa(JSON.stringify({ role, exp }))}.signature`;
  assert.equal(employeeSessionValid(token("EMPLOYEE", 20), 19_999), true);
  assert.equal(employeeSessionValid(token("EMPLOYEE", 20), 20_000), false);
  assert.equal(employeeSessionValid(token("AGENT", 20), 19_999), false);
  assert.equal(employeeSessionValid("malformed"), false);
  assert.equal(employeeHomePath("TM-00000000000000F1"), "/employee/teams/TM-00000000000000F1/dashboard");
  assert.equal(employeeHomePath("//outside.example"), "/employee/dashboard");
});

function client() {
  const values = new Map([["employeeToken", "old-session"], ["permissions", "keep-permissions"], ["role", "EMPLOYEE"], ["agentToken", "separate-agent"], ["bengol:theme", "dark"]]);
  const localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), clear: () => values.clear() };
  const redirects = [], window = { location: { pathname: "/employee/dashboard", replace: path => redirects.push(path) } };
  const helper = fs.readFileSync(new URL("../src/utils/employeeSession.js", import.meta.url), "utf8").replaceAll("export function", "function");
  const source = fs.readFileSync(new URL("../src/api/axiosInstance.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "").replace("import.meta.env.VITE_API_URL", "'https://fixture.invalid'").replace("export const SIGNED_OUT_NOTICE", "const SIGNED_OUT_NOTICE").replace("export default axiosInstance;", "globalThis.result = axiosInstance;");
  const globals = { axios, window, localStorage, sessionStorage: localStorage, FormData, console, storedAdminToken: () => "", storedAdminCookieSession: () => null, adminRequestSession: () => ({ _adminSessionToken: "", _adminCookieId: "" }), clearAdminSession() {}, invalidateAdminReads() {} };
  vm.runInNewContext(`${helper}\n${source}`, globals);
  return { api: globals.result, values, redirects, window };
}

for (const mode of ["new employee login", "switch to admin", "switch to agent", "current session"]) test(`employee 401 respects ${mode}`, async () => {
  const { api, values, redirects, window } = client(); let rejectOld, started;
  const ready = new Promise(resolve => { started = resolve; });
  api.defaults.adapter = config => new Promise((resolve, reject) => { rejectOld = () => reject(new axios.AxiosError("Expired old request", "ERR_BAD_REQUEST", config, null, { status: 401 })); started(); });
  const response = api.get("/admin/dashboard-summary"); await ready;
  if (mode === "new employee login") values.set("employeeToken", "new-session");
  if (mode === "switch to admin") { window.location.pathname = "/admin/dashboard"; values.set("adminToken", "new-admin"); }
  if (mode === "switch to agent") { window.location.pathname = "/agent/dashboard"; values.set("role", "AGENT"); }
  rejectOld(); await assert.rejects(response);
  assert.equal(values.get("agentToken"), "separate-agent");
  assert.equal(values.get("bengol:theme"), "dark");
  if (mode === "current session") { assert.deepEqual(redirects, ["/employee/login"]); assert.equal(values.has("employeeToken"), false); }
  else { assert.deepEqual(redirects, []); assert.equal(values.get("employeeToken"), mode === "new employee login" ? "new-session" : "old-session"); assert.equal(values.get("permissions"), "keep-permissions"); }
});

test("employee logout uses the original credential after navigation and leaves the active panel alone", async () => {
  const { api, values, redirects, window } = client();
  values.delete("employeeToken");
  values.set("role", "ADMIN");
  window.location.pathname = "/admin/dashboard";
  api.defaults.adapter = async config => {
    assert.equal(config.headers.Authorization, "Bearer old-session");
    assert.equal(config._adminSessionToken, undefined);
    throw new axios.AxiosError("Session already ended", "ERR_BAD_REQUEST", config, null, { status: 401 });
  };
  await assert.rejects(api.post("/auth/employee/logout", {}, { _employeeSessionToken: "old-session" }), /Session already ended/);
  assert.deepEqual(redirects, []);
  assert.equal(values.get("role"), "ADMIN");
});

test("an Agent authentication failure leaves the Employee session in storage", async () => {
  const { api, values, redirects, window } = client();
  window.location.pathname = "/marketing";
  api.defaults.adapter = async config => {
    throw new axios.AxiosError("Agent session expired", "ERR_BAD_REQUEST", config, null, { status: 401 });
  };
  await assert.rejects(api.get("/agent/dashboard"), /Agent session expired/);
  assert.equal(values.get("employeeToken"), "old-session");
  assert.equal(values.get("permissions"), "keep-permissions");
  assert.equal(values.has("agentToken"), false);
  assert.deepEqual(redirects, []);
});

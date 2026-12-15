// Client-side routing uses the role and expiry as hints. The API verifies the JWT.
export function employeeSessionValid(token, now = Date.now()) {
  if (typeof token !== "string" || token.length > 8192) return false;
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some(part => !part)) return false;
    const claims = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return claims?.role === "EMPLOYEE" && Number.isFinite(claims.exp) && claims.exp * 1000 > now;
  } catch {
    return false;
  }
}

export function storedEmployeeToken() {
  try { return localStorage.getItem("employeeToken") || ""; }
  catch { return ""; }
}

export function storeEmployeeSession(token) {
  if (!employeeSessionValid(token)) throw new Error("Invalid employee session");
  localStorage.setItem("employeeToken", token);
  localStorage.removeItem("permissions");
  localStorage.setItem("role", "EMPLOYEE");
  window.dispatchEvent(new Event("employee:session-changed"));
}

export function employeeHomePath(teamWorkspaceId) {
  return typeof teamWorkspaceId === "string" && /^TM-[A-F0-9]{16}$/.test(teamWorkspaceId)
    ? `/employee/teams/${teamWorkspaceId}/dashboard`
    : "/employee/dashboard";
}

export function clearEmployeeSession() {
  localStorage.removeItem("employeeToken");
  localStorage.removeItem("permissions");
  if (localStorage.getItem("role") === "EMPLOYEE") localStorage.removeItem("role");
  globalThis.window?.dispatchEvent?.(new Event("employee:session-changed"));
}

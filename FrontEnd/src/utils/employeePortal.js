export const EMPLOYEE_ORIGIN = "https://employee.bengolspices.com";
export const EMPLOYEE_HOST = "employee.bengolspices.com";
export const isEmployeePath = pathname => /^\/employee(?:\/|$)/.test(pathname);

// Match the public web server's redirect before an in-app link can open
// Employee sign-in and store its credential on a different origin.
export function employeePortalUrl(hostname, { pathname, search = "", hash = "" }) {
  if (!["bengolspices.com", "www.bengolspices.com", "admin.bengolspices.com"].includes(hostname) || !isEmployeePath(pathname)) return null;
  return `${EMPLOYEE_ORIGIN}${pathname}${search}${hash}`;
}

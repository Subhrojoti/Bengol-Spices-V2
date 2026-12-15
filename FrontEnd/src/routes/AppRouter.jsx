import { Navigate, useLocation, useRoutes } from "react-router-dom";
import { Suspense, useEffect } from "react";
import { routes } from "./routeConfig";
import { EMPLOYEE_HOST, employeePortalUrl, isEmployeePath } from "../utils/employeePortal";

/* Shown while a panel's bundle downloads on the first visit to it. Plain
   CSS, so it costs nothing and cannot itself fail to load. */
const PageLoader = () => (
  <div
    role="status"
    aria-label="Loading"
    className="grid min-h-screen place-items-center bg-slate-50">
    <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-slate-200 border-t-slate-600" />
  </div>
);

export default function AppRouter() {
  const location = useLocation();
  const hostname = globalThis.window?.location.hostname;
  const employeeUrl = employeePortalUrl(hostname, location);
  const element = useRoutes(routes);
  useEffect(() => {
    if (employeeUrl) window.location.replace(employeeUrl);
  }, [employeeUrl]);

  if (employeeUrl) return <PageLoader />;
  if (hostname === EMPLOYEE_HOST && !isEmployeePath(location.pathname)) return <Navigate to="/employee/login" replace />;
  return <Suspense fallback={<PageLoader />}>{element}</Suspense>;
}

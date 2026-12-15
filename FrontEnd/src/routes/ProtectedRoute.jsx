import { Navigate, Outlet } from "react-router-dom";
import useAdminSession from "../hooks/useAdminSession";
import useEmployeeSession from "../hooks/useEmployeeSession";

export default function ProtectedRoute({ role, redirectTo }) {
  const session = useAdminSession(role === "admin");
  const employee = useEmployeeSession(role === "employee");
  if (role === "admin") return session.claims ? <Outlet /> : <Navigate to={redirectTo} replace />;
  if (role === "employee") return employee ? <Outlet /> : <Navigate to={redirectTo} replace />;
  return localStorage.getItem(`${role}Token`) ? <Outlet /> : <Navigate to={redirectTo} replace />;
}

import { Navigate } from "react-router-dom";
import useAdminSession from "../hooks/useAdminSession";
import { employeeSessionValid, storedEmployeeToken } from "../utils/employeeSession";

const getToken = (role) => {
  return localStorage.getItem(`${role}Token`);
};

export default function PublicRoute({ children, role, redirectTo }) {
  const session = useAdminSession(role === "admin");
  if (role === "admin") return session.claims ? <Navigate to={redirectTo} replace /> : children;
  if (role === "employee") return employeeSessionValid(storedEmployeeToken()) ? <Navigate to={redirectTo} replace /> : children;
  const token = getToken(role);

  return token ? <Navigate to={redirectTo} replace /> : children;
}

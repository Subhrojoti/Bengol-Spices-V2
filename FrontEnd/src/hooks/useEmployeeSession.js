import { useEffect, useSyncExternalStore } from "react";
import { clearEmployeeSession, employeeSessionValid, storedEmployeeToken } from "../utils/employeeSession";

const empty = () => "";
const skip = () => () => {};

const subscribe = notify => {
  const storage = event => {
    if (event.key === "employeeToken" || event.key === null) notify();
  };
  window.addEventListener("storage", storage);
  window.addEventListener("employee:session-changed", notify);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener("employee:session-changed", notify);
  };
};

export default function useEmployeeSession(enabled) {
  const token = useSyncExternalStore(enabled ? subscribe : skip, enabled ? storedEmployeeToken : empty, empty);
  const valid = employeeSessionValid(token);
  useEffect(() => {
    if (token && !valid && token === storedEmployeeToken()) clearEmployeeSession();
  }, [token, valid]);
  return valid;
}

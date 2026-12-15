import express from "express";
import {
  createEmployee,
  deleteEmployee,
  getAllEmployees,
  getEmployeeProfile,
  resetEmployeePassword,
  reactivateEmployee,
} from "../controllers/employee.controller.js";
import { protect } from "../middleware/auth.js";
import { isAdmin, isEmployee } from "../middleware/role.js";
import { upload } from "../middleware/upload.js";

const router = express.Router();

// ADMIN creates employee
router.post(
  "/create",
  protect,
  isAdmin,
  upload.single("profilePic"),
  createEmployee,
);
// DELETE EMPLOYEE - Soft delete (set status to INACTIVE)
router.delete("/delete/:employeeId", protect, isAdmin, deleteEmployee);
// ADMIN - GET ALL EMPLOYEES
router.get("/all", protect, isAdmin, getAllEmployees);
router.post("/:employeeId/reset-password", protect, isAdmin, resetEmployeePassword);
router.post("/:employeeId/reactivate", protect, isAdmin, reactivateEmployee);
// Get Employee Profile - Employee Access Only
router.get("/profile", protect, isEmployee, getEmployeeProfile);

export default router;

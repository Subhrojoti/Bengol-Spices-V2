import DashboardIcon from "@mui/icons-material/Dashboard";
import QueryStatsIcon from "@mui/icons-material/QueryStats";
import ListAltIcon from "@mui/icons-material/ListAlt";
import HistoryIcon from "@mui/icons-material/History";
import StorefrontIcon from "@mui/icons-material/Storefront";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import SellOutlinedIcon from "@mui/icons-material/SellOutlined";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import AdsClickIcon from "@mui/icons-material/AdsClick";
import Inventory2Icon from "@mui/icons-material/Inventory2";
import PaymentIcon from "@mui/icons-material/Payment";
import AssignmentReturnIcon from "@mui/icons-material/AssignmentReturn";
import Groups3Icon from "@mui/icons-material/Groups3";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import LeaderboardOutlinedIcon from "@mui/icons-material/LeaderboardOutlined";
import LocalShippingOutlinedIcon from "@mui/icons-material/LocalShippingOutlined";
import PinOutlinedIcon from "@mui/icons-material/PinOutlined";
import MyLocationOutlinedIcon from "@mui/icons-material/MyLocationOutlined";

const sections = [
  ["dashboard", "Dashboard", "Overview", "canViewDashboardSummary", DashboardIcon],
  ["leaderboard", "Leaderboard", "Overview", "canViewDashboardSummary", LeaderboardOutlinedIcon],
  ["orders", "Orders", "Operations", "canGetAllOrders", ListAltIcon],
  ["deliveries", "Deliveries", "Operations", "canGetAllOrders", LocalShippingOutlinedIcon],
  ["agent-mapping", "Agent mapping", "Operations", "canAssignDelivery", LocalShippingOutlinedIcon],
  ["delivery-codes", "Delivery Codes", "Operations", "canViewDeliveryCodes", PinOutlinedIcon],
  ["order-history", "Earlier orders", "Operations", "canViewTeamOrderHistory", HistoryIcon],
  ["stores", "Stores", "Operations", "canViewStores", StorefrontIcon],
  ["bills", "Bills", "Operations", "canViewBills", ReceiptLongIcon],
  ["product-sales", "Product Sales", "Performance", "canViewWarehouseReports", QueryStatsIcon],
  ["catalogue", "Team Catalogue", "Operations", "canManageTeamRates", MenuBookOutlinedIcon],
  ["rates", "Rates", "Operations", "canManageTeamRates", SellOutlinedIcon],
  ["targets", "Targets", "Performance", "canManageTeamTargets", AdsClickIcon],
  ["inventory", "Stock", "Operations", "canViewWarehouseInventory", Inventory2Icon],
  ["cash", "Cash Verification", "Operations", "canVerifyPayments", PaymentIcon],
  ["returns", "Returns", "Operations", null, AssignmentReturnIcon],
  ["staff", "Members", "People", "canViewTeamMembers", Groups3Icon],
  ["attendance", "Attendance", "People", "canViewDeliveryAttendance", MyLocationOutlinedIcon],
  ["locations", "Member Locations", "People", "canTrackAgentLocations", MyLocationOutlinedIcon],
  ["settings", "Team settings", "People", null, SettingsOutlinedIcon],
].map(([path, label, group, grant, icon]) => ({ path, label, group, grant, icon }));

export const teamSections = scope => sections.filter(({ path, grant }) => scope.admin ||
  (path === "attendance" && scope.permissions?.canViewAgentAttendance === true) ||
  (path === "locations" && scope.permissions?.canTrackDeliveryLocations === true) ||
  (scope.viewer && ["catalogue", "targets", "cash", "returns"].includes(path)) ||
  (grant && scope.permissions?.[grant] === true && (!["agent-mapping", "delivery-codes"].includes(path) || scope.permissions.canGetAllOrders === true)));

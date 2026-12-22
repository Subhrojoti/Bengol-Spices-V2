import axiosInstance from "./axiosInstance";

const base = "/api/warehouses";
const path = id => id ? `${base}/${encodeURIComponent(id)}` : base;

export const readWarehouse = async (id, section, params, signal) =>
  (await axiosInstance.get(`${path(id)}${section ? `/${section}` : ""}`, { params, signal })).data;

export const saveWarehouse = async (id, body) =>
  (await (id ? axiosInstance.patch(path(id), body) : axiosInstance.post(base, body))).data;

export const saveWarehouseStaff = async (id, role, staffId, body) =>
  (await axiosInstance.put(`${path(id)}/staff/${role}/${encodeURIComponent(staffId)}`, body)).data;

export const changeWarehouseInventory = async (id, action, body) =>
  (await axiosInstance.post(`${path(id)}/inventory/${action}`, body)).data;

export const downloadWarehouseInvoice = async (id, orderId, signal, params) => {
  const reply = await axiosInstance.get(`${path(id)}/invoice/${encodeURIComponent(orderId)}`, { responseType: "blob", signal, params });
  if (signal.aborted) return;
  const url = URL.createObjectURL(reply.data);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${orderId}.pdf`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

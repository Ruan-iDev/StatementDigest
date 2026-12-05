import { apiRequest } from "@/lib/api";

export type MobileSession = {
  open: boolean;
  project_ref?: string;
};

export type PhoneLink = {
  id: string;
  status: "new" | "pending" | "approved" | "declined" | string;
  device_name: string;
  username: string;
};

export type LinkedDevice = {
  id: string;
  name: string;
  username: string;
  approved_at: string;
};

export const mobileApi = {
  devices: () => apiRequest<LinkedDevice[]>("/mobile/link/devices"),
  unlinkDevice: (id: string) =>
    apiRequest<LinkedDevice>(`/mobile/link/devices/${encodeURIComponent(id)}/unlink`, { method: "POST" }),
  requestLink: (deviceId: string, deviceName: string, notify = true) =>
    apiRequest<PhoneLink>("/mobile/link/request", {
      method: "POST",
      body: JSON.stringify({ device_id: deviceId, device_name: deviceName, notify }),
    }),
  linkStatus: (id: string) => apiRequest<PhoneLink>(`/mobile/link/requests/${id}`),
  pendingLinks: () => apiRequest<PhoneLink[]>("/mobile/link/pending"),
  approveLink: (id: string) =>
    apiRequest<PhoneLink>(`/mobile/link/requests/${id}/approve`, { method: "POST" }),
  declineLink: (id: string) =>
    apiRequest<PhoneLink>(`/mobile/link/requests/${id}/decline`, { method: "POST" }),
  session: () => apiRequest<MobileSession>("/mobile/session"),
  closeSession: () => apiRequest<MobileSession>("/mobile/session", { method: "DELETE" }),
  publishHost: (code: string, businessName: string) =>
    apiRequest<{ business_code: string; business_name: string }>("/mobile/host/publish", {
      method: "POST",
      body: JSON.stringify({ code, business_name: businessName }),
    }),
  inviteHost: (businessName = "") =>
    apiRequest<{ business_code: string; business_name: string; scan_url: string; watch: string }>(
      "/mobile/host/invite",
      {
        method: "POST",
        body: JSON.stringify({ business_name: businessName }),
      },
    ),
  inviteStatus: (watch: string) =>
    apiRequest<{ opened: boolean; expired: boolean; business_code: string; business_name: string }>(
      `/mobile/host/invite/${encodeURIComponent(watch)}`,
    ),
};

export type HostedPair = {
  id: string;
  code: string;
  status: string;
  business_code: string;
  business_name: string;
};

export type HostedDevice = {
  business_code: string;
  business_name: string;
};

export const hostedApi = {
  startPair: () => apiRequest<HostedPair>("/hosted/pair", { method: "POST", body: "{}" }),
  pairStatus: (id: string) => apiRequest<HostedPair>(`/hosted/pair/${encodeURIComponent(id)}`),
  login: (businessCode: string, username: string, password: string) =>
    apiRequest<{ token: string; username: string; business_code: string; business_name?: string }>("/hosted/login", {
      method: "POST",
      credentials: "include",
      body: JSON.stringify({ business_code: businessCode, username, password }),
    }),
  noteOpened: (watch: string) =>
    apiRequest<{ opened: boolean; business_code?: string; business_name?: string }>("/hosted/invite/opened", {
      method: "POST",
      credentials: "include",
      body: JSON.stringify({ watch }),
    }),
  session: () =>
    apiRequest<HostedDevice & { token: string; username: string }>("/hosted/session", { credentials: "include" }),
  announce: () =>
    apiRequest<{ ok: boolean }>("/hosted/announce", { method: "POST", credentials: "include", body: "{}" }),
  device: () => apiRequest<HostedDevice>("/hosted/device", { credentials: "include" }),
  remember: (businessCode: string) =>
    apiRequest<HostedDevice>("/hosted/device", {
      method: "POST",
      credentials: "include",
      body: JSON.stringify({ business_code: businessCode }),
    }),
};

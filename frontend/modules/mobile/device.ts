/** This browser's phone name. The database password is not stored here. */

const KEY = "flow-mobile-device";

export type PhoneDevice = {
  id: string;
  name: string;
};

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `phone-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function loadDevice(): PhoneDevice {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PhoneDevice>;
      if (parsed && typeof parsed.id === "string" && parsed.id.length >= 8) {
        const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "Phone";
        return { id: parsed.id, name };
      }
    }
  } catch {
    /* A new id is created below. */
  }
  const created = { id: newId(), name: "Phone" };
  localStorage.setItem(KEY, JSON.stringify(created));
  return created;
}

export function saveDeviceName(name: string): PhoneDevice {
  const current = loadDevice();
  const next = { id: current.id, name: name.trim() || "Phone" };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

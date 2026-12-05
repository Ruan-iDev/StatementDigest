import { getAuthToken, isGuestMode, keepStoredToken, setAuthToken } from "@/lib/api";
import { hostedApi } from "@/modules/mobile/api";

const BUSINESS_KEY = "flow-phone-business";
const NAME_KEY = "flow-phone-business-name";
const USER_KEY = "flow-phone-username";
const JS_COOKIE = "flow_phone_link";
const DB_NAME = "flow-phone";
const STORE = "memory";
const RECORD = "link";

export type PhoneMemory = {
  businessCode: string;
  businessName: string;
  username: string;
};

type StoredPhone = PhoneMemory & { token: string };

/** null until this page decides. An empty string means the session was signed out. */
let sessionToken: string | null = null;
let writeChain: Promise<void> = Promise.resolve();

export function cleanBusinessCode(raw: string): string {
  return (raw || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

function blankMemory(): PhoneMemory {
  return { businessCode: "", businessName: "", username: "" };
}

function blankStored(): StoredPhone {
  return { ...blankMemory(), token: "" };
}

function readJsCookie(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|; )flow_phone_link=([^;]*)/);
  if (!match) return "";
  try {
    return cleanBusinessCode(decodeURIComponent(match[1]));
  } catch {
    return "";
  }
}

function writeJsCookie(code: string) {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${JS_COOKIE}=${encodeURIComponent(code)}; Max-Age=34560000; Path=/; SameSite=Lax${secure}`;
}

function readLocal(key: string): string {
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeLocal(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    /* private mode and some phones block localStorage */
  }
}

export function readPhoneMemorySync(): PhoneMemory {
  if (typeof window === "undefined") return blankMemory();
  const businessCode = cleanBusinessCode(readLocal(BUSINESS_KEY)) || readJsCookie();
  if (!businessCode) return blankMemory();
  return {
    businessCode,
    businessName: readLocal(NAME_KEY),
    username: readLocal(USER_KEY),
  };
}

function writeSync(memory: PhoneMemory) {
  writeLocal(BUSINESS_KEY, memory.businessCode);
  writeLocal(NAME_KEY, memory.businessName);
  writeLocal(USER_KEY, memory.username);
  if (memory.businessCode) writeJsCookie(memory.businessCode);
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This phone has no device memory."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readStored(): Promise<StoredPhone> {
  try {
    const db = await openDb();
    try {
      const raw = await requestToPromise(db.transaction(STORE, "readonly").objectStore(STORE).get(RECORD));
      const row = raw as Partial<StoredPhone> | undefined;
      if (!row) return blankStored();
      return {
        businessCode: cleanBusinessCode(row.businessCode || ""),
        businessName: row.businessName || "",
        username: row.username || "",
        token: row.token || "",
      };
    } finally {
      db.close();
    }
  } catch {
    return blankStored();
  }
}

async function writeStored(row: StoredPhone): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(row, RECORD);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = writeChain.then(task, task);
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function keepDeviceStorage() {
  const storage = navigator.storage;
  if (!storage?.persist) return;
  void storage.persist().catch(() => undefined);
}

async function persist(memory: PhoneMemory): Promise<void> {
  writeSync(memory);
  keepDeviceStorage();
  await enqueue(async () => {
    const prior = await readStored();
    const token = sessionToken === null ? prior.token : sessionToken;
    try {
      await writeStored({ ...memory, token });
    } catch {
      /* the cookie and localStorage copy still count */
    }
  });
}

export async function loadPhoneMemory(): Promise<PhoneMemory> {
  const sync = readPhoneMemorySync();
  const stored = await readStored();
  let serverCode = "";
  let serverName = "";
  try {
    const row = await hostedApi.device();
    serverCode = cleanBusinessCode(row.business_code || "");
    serverName = row.business_name || "";
  } catch {
    /* the copies on this phone still open the sign-in */
  }
  const businessCode = sync.businessCode || stored.businessCode || serverCode;
  if (!businessCode) return blankMemory();
  const memory: PhoneMemory = {
    businessCode,
    businessName: sync.businessName || stored.businessName || serverName,
    username: sync.username || stored.username,
  };
  await persist(memory);
  if (serverCode !== businessCode) {
    try {
      const row = await hostedApi.remember(businessCode);
      if (row.business_name) {
        memory.businessName = row.business_name;
        await persist(memory);
      }
    } catch {
      /* keep the copy already stored on this phone */
    }
  }
  return memory;
}

export async function rememberPhone(memory: PhoneMemory): Promise<PhoneMemory> {
  const businessCode = cleanBusinessCode(memory.businessCode);
  if (!businessCode) return blankMemory();
  const next: PhoneMemory = {
    businessCode,
    businessName: (memory.businessName || "").trim(),
    username: (memory.username || "").trim(),
  };
  await persist(next);
  try {
    const row = await hostedApi.remember(businessCode);
    if (row.business_name) {
      next.businessName = row.business_name;
      await persist(next);
    }
  } catch {
    /* the device copy is already saved */
  }
  return next;
}

export async function rememberSessionToken(token: string): Promise<void> {
  if (!token) return;
  sessionToken = token;
  await enqueue(async () => {
    const prior = await readStored();
    try {
      await writeStored({ ...prior, token });
    } catch {
      /* localStorage already has this session */
    }
  });
}

export async function forgetSessionToken(): Promise<void> {
  sessionToken = "";
  await enqueue(async () => {
    const prior = await readStored();
    try {
      await writeStored({ ...prior, token: "" });
    } catch {
      /* signed out of localStorage already */
    }
  });
}

export async function restoreSessionToken(): Promise<void> {
  if (isGuestMode()) return;
  try {
    const row = await hostedApi.session();
    if (row.token) {
      sessionToken = row.token;
      setAuthToken(row.token);
      if (row.business_code) {
        await rememberPhone({
          businessCode: row.business_code,
          businessName: row.business_name || "",
          username: row.username || "",
        });
      }
      return;
    }
  } catch {
    /* a missing cookie still leaves the copy on this phone */
  }
  const local = getAuthToken();
  if (local) {
    await rememberSessionToken(local);
    return;
  }
  const stored = await readStored();
  if (!stored.token) return;
  sessionToken = stored.token;
  keepStoredToken(stored.token);
}

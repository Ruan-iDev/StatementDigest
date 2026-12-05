/**
 * Flow desktop shell.
 *
 * Starts the bundled FastAPI sidecar, serves the static Next export on
 * 127.0.0.1:3470, opens a BrowserWindow, and tears everything down on quit.
 */

const { app, BrowserWindow, dialog, shell, ipcMain, Menu, screen } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const https = require("https");
const { spawn, execSync } = require("child_process");
const { URL } = require("url");
const os = require("os");

const API_HOST = "127.0.0.1";
const API_PORT = 8470;
const UI_HOST = "127.0.0.1";
const UI_PORT = 3470;
const HEALTH_URL = `http://${API_HOST}:${API_PORT}/api/health`;
const UI_URL = `http://${UI_HOST}:${UI_PORT}/practice`;

let mainWindow = null;
let apiProcess = null;
let apiExit = null;
let apiSpawnedAt = 0;
let bootInProgress = false;
let uiServer = null;
let shuttingDown = false;
let quitStarted = false;
/** When false, close is blocked until the user logs out (data lock for registered sessions). */
let closeAllowed = true;
let apiLogStream = null;

function logsDir() {
  const dir = path.join(os.homedir(), "Documents", "LedgerFlow", "logs");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* first write will fail visibly */
  }
  return dir;
}

let chosenDataDir = "";

/**
 * How long one books-folder check may sit before Flow tries the next place.
 * The check runs in its own process. Documents on a stuck OneDrive folder can
 * leave a create call unanswered, and that call used to freeze this window.
 */
const FOLDER_PROBE_MS = 8000;

const BOOKS_PROBE_SOURCE = `"use strict";
const fs = require("fs");
const path = require("path");

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (err) {
    return false;
  }
}

function mkdirOne(p) {
  try {
    fs.mkdirSync(p);
  } catch (err) {
    if (err && err.code === "EEXIST" && isDir(p)) return;
    throw err;
  }
}

function main() {
  const dir = process.env.FLOW_BOOKS_DIR || "";
  if (!dir) throw new Error("missing folder");
  const parent = path.dirname(dir);
  const anchor = path.dirname(parent);
  if (!isDir(anchor)) {
    throw new Error("parent folder is missing: " + anchor);
  }
  mkdirOne(parent);
  mkdirOne(dir);
  for (const name of ["uploads", "logos", "certs"]) {
    mkdirOne(path.join(dir, name));
  }
  const probe = path.join(dir, ".write-test");
  fs.writeFileSync(probe, "ok");
  fs.unlinkSync(probe);
}

try {
  main();
  process.stdout.write('{"ok":true}\\n');
} catch (err) {
  const message = err && err.message ? String(err.message) : String(err);
  process.stdout.write(JSON.stringify({ ok: false, message }) + "\\n");
  process.exitCode = 1;
}
`;

function booksMarkerPath() {
  return path.join(app.getPath("appData"), "LedgerFlow", "data-root.txt");
}

function rememberedBooksFolder() {
  try {
    return fs.readFileSync(booksMarkerPath(), "utf8").trim();
  } catch {
    return "";
  }
}

function rememberBooksFolder(dir) {
  try {
    const marker = booksMarkerPath();
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, dir, "utf8");
  } catch (err) {
    log("error", `could not remember books folder: ${err && err.message ? err.message : err}`);
  }
}

function booksProbeScript() {
  const file = path.join(app.getPath("temp"), "flow-books-folder-probe.js");
  fs.writeFileSync(file, BOOKS_PROBE_SOURCE, "utf8");
  return file;
}

function pushUnique(list, dir) {
  if (dir && !list.includes(dir)) list.push(dir);
}

function probeBooksFolder(dir) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(process.execPath, [booksProbeScript()], {
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          FLOW_BOOKS_DIR: dir,
        },
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      reject(err);
      return;
    }
    let out = "";
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      if (child.pid) killProcessTreeSync(child.pid);
      finish(reject, new Error(`no answer after ${FOLDER_PROBE_MS}ms`));
    }, FOLDER_PROBE_MS);
    child.stdout.on("data", (chunk) => {
      out += chunk.toString("utf8");
    });
    child.on("error", (err) => finish(reject, err));
    child.on("exit", () => {
      const line = out.trim().split(/\r?\n/).pop() || "";
      let msg = null;
      try {
        msg = JSON.parse(line);
      } catch {
        msg = null;
      }
      if (msg && msg.ok) finish(resolve, undefined);
      else finish(reject, new Error((msg && msg.message) || line || "not writable"));
    });
  });
}

async function flowDataDir() {
  if (chosenDataDir) return chosenDataDir;
  const profile = path.join(os.homedir(), "Documents");
  let known = profile;
  try {
    known = app.getPath("documents");
  } catch {
    /* the profile Documents folder is the fallback */
  }
  const profileData = path.join(profile, "LedgerFlow", "Data");
  const knownData = path.join(known, "LedgerFlow", "Data");
  let appData = "";
  try {
    appData = path.join(app.getPath("appData"), "LedgerFlow", "Data");
  } catch {
    appData = "";
  }
  const ordered = [];
  pushUnique(ordered, rememberedBooksFolder());
  pushUnique(ordered, profileData);
  pushUnique(ordered, knownData);
  pushUnique(ordered, appData);

  const errors = [];
  for (const dir of ordered) {
    const started = Date.now();
    try {
      await probeBooksFolder(dir);
      chosenDataDir = dir;
      rememberBooksFolder(dir);
      log("info", `books folder ready in ${Date.now() - started}ms ${dir}`);
      return dir;
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      errors.push(`${dir}: ${message}`);
      log("error", `books folder skipped after ${Date.now() - started}ms ${dir}: ${message}`);
    }
  }
  const detail = errors.join("\n");
  log("error", `no writable books folder\n${detail}`);
  throw new Error(`Flow could not prepare a books folder.\n${detail}`);
}

function desktopLogPath() {
  return path.join(logsDir(), "desktop.log");
}

function apiLogPath() {
  return path.join(logsDir(), "api.log");
}

function lastErrorPath() {
  return path.join(logsDir(), "last-error.txt");
}

function log(level, msg) {
  const line = `${new Date().toISOString()} [${String(level).toUpperCase()}] ${msg}\n`;
  try {
    fs.appendFileSync(desktopLogPath(), line);
  } catch {
    /* ignore */
  }
  if (!app.isPackaged) {
    try {
      process.stderr.write(line);
    } catch {
      /* ignore */
    }
  }
}

function logError(msg, err) {
  const detail = err && (err.stack || err.message || String(err));
  log("error", detail ? `${msg}: ${detail}` : msg);
  try {
    fs.writeFileSync(
      lastErrorPath(),
      `${new Date().toISOString()}\n${msg}\n${detail || ""}\n\nSee desktop.log and api.log in this folder.\n`,
      "utf8"
    );
  } catch {
    /* ignore */
  }
}

function openLogsFolder() {
  try {
    shell.openPath(logsDir());
  } catch {
    /* ignore */
  }
}

function lastApiError() {
  try {
    const lines = fs
      .readFileSync(apiLogPath(), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const useful = lines.filter((line) =>
      /FileNotFoundError|WinError|OSError|API aborted|could not create|Error:/i.test(line)
    );
    const pick = useful.length ? useful[useful.length - 1] : "";
    return pick.slice(0, 400);
  } catch {
    return "";
  }
}

function startupFailureMessage() {
  const dataDir = chosenDataDir || "the books folder was not ready";
  const detail = lastApiError();
  if (apiExit) {
    return [
      "Flow's data service stopped before the window could open.",
      "",
      `Books are stored in:\n${dataDir}`,
      detail ? `\n${detail}` : "",
      "",
      "If Documents is kept in OneDrive, open that Documents folder in Explorer, then open Flow again.",
    ].join("\n");
  }
  if (pidsListeningOnPortSync(API_PORT).length) {
    return [
      "Something else is already using port 8470, so Flow's data service could not start.",
      "",
      "Close other Flow windows. In Task Manager, end leftover Flow or ledgerflow-api processes. Then open Flow again.",
    ].join("\n");
  }
  return [
    "Flow's data service did not answer on http://127.0.0.1:8470.",
    "",
    `Books are stored in:\n${dataDir}`,
    detail ? `\n${detail}` : "",
  ].join("\n");
}

log(
  "info",
  `main.js loaded packaged=${app.isPackaged} pid=${process.pid} electron=${process.versions.electron || "?"} node=${process.version}`
);

process.on("uncaughtException", (err) => {
  logError("uncaughtException", err);
});
process.on("unhandledRejection", (reason) => {
  logError("unhandledRejection", reason instanceof Error ? reason : new Error(String(reason)));
});

function isDev() {
  return !app.isPackaged;
}

function resourcesRoot() {
  if (isDev()) {
    return path.join(__dirname, "resources");
  }
  return process.resourcesPath;
}

function apiExecutablePath() {
  const base = path.join(resourcesRoot(), "api");
  if (process.platform === "win32") {
    const oneDir = path.join(base, "ledgerflow-api", "ledgerflow-api.exe");
    if (fs.existsSync(oneDir)) return oneDir;
    const flat = path.join(base, "ledgerflow-api.exe");
    if (fs.existsSync(flat)) return flat;
  } else {
    const oneDir = path.join(base, "ledgerflow-api", "ledgerflow-api");
    if (fs.existsSync(oneDir)) return oneDir;
  }
  return null;
}

function uiStaticRoot() {
  return path.join(resourcesRoot(), "ui");
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".map": "application/json",
    ".txt": "text/plain; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

function resolveUiFile(urlPath) {
  const root = uiStaticRoot();
  let rel = decodeURIComponent(urlPath.split("?")[0]);
  if (!rel || rel === "/") rel = "/index.html";
  // Strip leading slash
  rel = rel.replace(/^\/+/, "");

  const candidates = [
    path.join(root, rel),
    path.join(root, rel, "index.html"),
  ];

  // Next trailingSlash export: /pending/ → pending/index.html
  if (!path.extname(rel)) {
    candidates.push(path.join(root, rel + ".html"));
  }

  for (const candidate of candidates) {
    const normalized = path.normalize(candidate);
    if (!normalized.startsWith(path.normalize(root))) continue;
    if (fs.existsSync(normalized) && fs.statSync(normalized).isFile()) {
      return normalized;
    }
  }

  // SPA-style fallback for client routes
  const fallback = path.join(root, "index.html");
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

/**
 * Proxy /api/* from the UI origin (127.0.0.1:3470) to the FastAPI sidecar (:8470).
 * Same-origin fetch from the renderer avoids cross-port "Failed to fetch" flakiness.
 */
function proxyApiRequest(req, res) {
  const headers = { ...req.headers, host: `${API_HOST}:${API_PORT}` };

  const proxyReq = http.request(
    {
      hostname: API_HOST,
      port: API_PORT,
      path: req.url || "/api/",
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    }
    res.end(
      JSON.stringify({
        detail: `Local API unavailable (${err.message}). Is ledgerflow-api running?`,
      })
    );
  });

  req.pipe(proxyReq);
}

function startUiServer() {
  const root = uiStaticRoot();
  if (!fs.existsSync(root)) {
    throw new Error(`UI static files not found at ${root}. Run the desktop build script first.`);
  }

  log("info", `starting UI server ${UI_HOST}:${UI_PORT} root=${root}`);
  return new Promise((resolve, reject) => {
    uiServer = http.createServer((req, res) => {
      try {
        const urlPath = req.url || "/";
        if (urlPath === "/api" || urlPath.startsWith("/api/")) {
          proxyApiRequest(req, res);
          return;
        }

        const filePath = resolveUiFile(urlPath);
        if (!filePath) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not found");
          return;
        }
        const data = fs.readFileSync(filePath);
        res.writeHead(200, { "Content-Type": contentType(filePath) });
        res.end(data);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(String(err));
      }
    });

    uiServer.once("error", (err) => {
      logError(`UI server failed on ${UI_HOST}:${UI_PORT}`, err);
      reject(err);
    });
    uiServer.listen(UI_PORT, UI_HOST, () => {
      log("info", `UI server listening on ${UI_HOST}:${UI_PORT}`);
      resolve();
    });
  });
}

/** Synchronous full process-tree kill (Windows needs /T so sidecar children die). */
function killProcessTreeSync(pid) {
  if (!pid || pid === process.pid) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /pid ${pid} /T /F`, {
        windowsHide: true,
        stdio: "ignore",
        timeout: 10000,
      });
    } else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        process.kill(pid, "SIGKILL");
      }
    }
  } catch {
    /* already gone */
  }
}

/** Kill any leftover ledgerflow-api.exe (orphans after crash / incomplete close). */
function killApiByImageNameSync() {
  if (process.platform !== "win32") return;
  try {
    execSync("taskkill /IM ledgerflow-api.exe /T /F", {
      windowsHide: true,
      stdio: "ignore",
      timeout: 10000,
    });
  } catch {
    /* none running */
  }
}

function pidsListeningOnPortSync(port) {
  if (process.platform !== "win32") return [];
  try {
    const out = execSync(
      `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique"`,
      { encoding: "utf8", windowsHide: true, timeout: 8000 }
    );
    return String(out || "")
      .split(/\r?\n/)
      .map((l) => parseInt(l.trim(), 10))
      .filter((pid) => Number.isFinite(pid) && pid > 0 && pid !== process.pid);
  } catch (err) {
    log("warn", `could not list listeners on ${port}: ${err.message || err}`);
    return [];
  }
}

function describePidSync(pid) {
  if (process.platform !== "win32" || !pid) return String(pid);
  try {
    const out = execSync(
      `powershell -NoProfile -Command "(Get-Process -Id ${pid} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ProcessName)"`,
      { encoding: "utf8", windowsHide: true, timeout: 5000 }
    );
    const name = String(out || "").trim();
    return name ? `${pid} (${name})` : String(pid);
  } catch {
    return String(pid);
  }
}

/**
 * Kill whatever is holding the API port (orphaned ledgerflow-api from a previous
 * incomplete exit). Synchronous kill + wait until health fails.
 */
async function freePort(port, label) {
  const pids = pidsListeningOnPortSync(port);
  if (pids.length === 0) {
    log("info", `${label} port ${port} is free`);
    return;
  }
  log("warn", `${label} port ${port} held by ${pids.map(describePidSync).join(", ")} — killing`);
  for (const pid of pids) {
    killProcessTreeSync(pid);
  }
}

async function freeApiPort() {
  await freePort(API_PORT, "API");
  killApiByImageNameSync();

  for (let i = 0; i < 20; i++) {
    if (!(await fetchHealth(400))) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  log("warn", `API health still answered after freeing port ${API_PORT}`);
}

function startApi() {
  const exePath = apiExecutablePath();
  if (!exePath) {
    throw new Error(
      `API executable not found under ${path.join(resourcesRoot(), "api")}. ` +
        "Run scripts/build-desktop.ps1 first."
    );
  }

  const logFile = apiLogPath();
  const dataDir = chosenDataDir;
  if (!dataDir) {
    throw new Error("Books folder is not ready.");
  }
  log("info", `data folder ${dataDir}`);
  const env = {
    ...process.env,
    LEDGERFLOW_HOST: API_HOST,
    LEDGERFLOW_PORT: String(API_PORT),
    LEDGERFLOW_APP_VERSION: app.getVersion(),
    LEDGERFLOW_LOG_FILE: logFile,
    LEDGERFLOW_DATA: dataDir,
  };

  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    apiLogStream = fs.createWriteStream(logFile, { flags: "a" });
    apiLogStream.write(
      `\n---- API start ${new Date().toISOString()} exe=${exePath} pid-parent=${process.pid} ----\n`
    );
  } catch (err) {
    logError("could not open api.log", err);
    apiLogStream = null;
  }

  log("info", `spawning API ${exePath}`);
  apiExit = null;
  apiSpawnedAt = Date.now();
  apiProcess = spawn(exePath, [], {
    env,
    cwd: path.dirname(exePath),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  log("info", `API child pid=${apiProcess.pid || "?"}`);

  const pipe = (chunk) => {
    try {
      if (apiLogStream) apiLogStream.write(chunk);
    } catch {
      /* ignore */
    }
  };
  if (apiProcess.stdout) apiProcess.stdout.on("data", pipe);
  if (apiProcess.stderr) apiProcess.stderr.on("data", pipe);

  apiProcess.on("error", (err) => {
    logError("API spawn error", err);
    try {
      if (apiLogStream) apiLogStream.write(`spawn error: ${err}\n`);
    } catch {
      /* ignore */
    }
  });

  apiProcess.on("exit", (code, signal) => {
    const pid = apiProcess && apiProcess.pid;
    apiExit = { code: code ?? null, signal: signal ?? null };
    apiProcess = null;
    log("warn", `API exit pid=${pid || "?"} code=${code ?? "?"} signal=${signal ?? "none"} shuttingDown=${shuttingDown}`);
    try {
      if (apiLogStream) {
        apiLogStream.write(
          `---- API exit code=${code ?? "?"} signal=${signal ?? "none"} ----\n`
        );
      }
    } catch {
      /* ignore */
    }
    // Boot shows one message. This box is for a service that dies after the window is open.
    if (!shuttingDown && !bootInProgress && mainWindow) {
      const detail = lastApiError();
      dialog.showErrorBox(
        "Flow API stopped",
        `The local API exited (code ${code ?? "?"} signal ${signal ?? "none"}).\n\n` +
          (detail ? `${detail}\n\n` : "") +
          "Close the app fully (check Task Manager for leftover Flow processes) and try again.\n\n" +
          `Logs: ${logsDir()}`
      );
      openLogsFolder();
    }
  });
}

function fetchHealth(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(HEALTH_URL, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForApi(attempts = 60, delayMs = 500) {
  for (let i = 0; i < attempts; i++) {
    if (apiExit) return false;
    const phase = freshBootPhase();
    if (phase === "database" || phase === "ready") {
      setBoot("service", "success");
      setBoot("database", "working");
    }
    if (await fetchHealth()) return true;
    if (apiExit) return false;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return !apiExit && (await fetchHealth());
}

function splashHtmlPath() {
  return path.join(__dirname, "splash.html");
}

const DEFAULT_WINDOW_WIDTH = 1280;
const DEFAULT_WINDOW_HEIGHT = 840;
const MIN_WINDOW_WIDTH = 960;
const MIN_WINDOW_HEIGHT = 640;

function windowStatePath() {
  const dir = path.join(os.homedir(), "Documents", "LedgerFlow");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
  return path.join(dir, "window-state.json");
}

function readWindowState() {
  try {
    const data = JSON.parse(fs.readFileSync(windowStatePath(), "utf8"));
    if (!data || typeof data !== "object") return null;
    const width = Number(data.width);
    const height = Number(data.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    return {
      width,
      height,
      maximized: !!data.maximized,
      displayId: data.displayId,
      displayBounds:
        data.displayBounds && typeof data.displayBounds === "object" ? data.displayBounds : null,
    };
  } catch {
    return null;
  }
}

function displayBoundsMatch(a, b) {
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function pickRestoreDisplay(saved) {
  const displays = screen.getAllDisplays();
  if (!displays.length) return screen.getPrimaryDisplay();
  if (saved && saved.displayId != null) {
    const byId = displays.find((d) => d.id === saved.displayId);
    if (byId) return byId;
  }
  if (saved && saved.displayBounds) {
    const byGeom = displays.find((d) => displayBoundsMatch(d.bounds, saved.displayBounds));
    if (byGeom) return byGeom;
  }
  return screen.getPrimaryDisplay();
}

function clampToWorkArea(width, height, workArea) {
  const maxW = Math.max(MIN_WINDOW_WIDTH, workArea.width);
  const maxH = Math.max(MIN_WINDOW_HEIGHT, workArea.height);
  return {
    width: Math.max(MIN_WINDOW_WIDTH, Math.min(Math.round(width), maxW)),
    height: Math.max(MIN_WINDOW_HEIGHT, Math.min(Math.round(height), maxH)),
  };
}

function centerOnWorkArea(width, height, workArea) {
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
  };
}

function boundsOverlapEnough(bounds, workArea) {
  const overlapW = Math.max(
    0,
    Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x)
  );
  const overlapH = Math.max(
    0,
    Math.min(bounds.y + bounds.height, workArea.y + workArea.height) -
      Math.max(bounds.y, workArea.y)
  );
  return overlapW >= 80 && overlapH >= 80;
}

function fillsWorkArea(size, workArea) {
  return size.width >= workArea.width - 8 && size.height >= workArea.height - 8;
}

function resolveWindowPlacement() {
  const saved = readWindowState();
  const display = pickRestoreDisplay(saved);
  const workArea = display.workArea;
  const size = clampToWorkArea(
    saved ? saved.width : DEFAULT_WINDOW_WIDTH,
    saved ? saved.height : DEFAULT_WINDOW_HEIGHT,
    workArea
  );
  const maximized = !!(saved && saved.maximized) || fillsWorkArea(size, workArea);
  const bounds = centerOnWorkArea(size.width, size.height, workArea);
  log(
    "info",
    `window placement ${bounds.width}x${bounds.height} at ${bounds.x},${bounds.y} maximized=${maximized} display=${display.id}`
  );
  return { bounds, maximized };
}

function currentNormalBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  try {
    if (typeof mainWindow.getNormalBounds === "function") {
      return mainWindow.getNormalBounds();
    }
  } catch {
    /* ignore */
  }
  return mainWindow.getBounds();
}

function persistWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const maximized = mainWindow.isMaximized();
    const visibleBounds = mainWindow.getBounds();
    const bounds = currentNormalBounds() || visibleBounds;
    const display = screen.getDisplayMatching(visibleBounds);
    const payload = {
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
      maximized,
      displayId: display && display.id,
      displayBounds: display && display.bounds,
    };
    fs.writeFileSync(windowStatePath(), JSON.stringify(payload, null, 2), "utf8");
  } catch (err) {
    log("error", `window state save failed: ${err && err.message}`);
  }
}

let saveWindowStateTimer = null;
function schedulePersistWindowState() {
  if (saveWindowStateTimer) clearTimeout(saveWindowStateTimer);
  saveWindowStateTimer = setTimeout(() => {
    saveWindowStateTimer = null;
    persistWindowState();
  }, 400);
}

function ensureWindowOnAScreen() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
  const bounds = mainWindow.getBounds();
  const visible = screen.getAllDisplays().some((d) => boundsOverlapEnough(bounds, d.workArea));
  if (visible) return;
  const wasMax = mainWindow.isMaximized();
  const display = screen.getPrimaryDisplay();
  const normal = currentNormalBounds() || bounds;
  const size = clampToWorkArea(normal.width, normal.height, display.workArea);
  const placed = centerOnWorkArea(size.width, size.height, display.workArea);
  log("info", `window off-screen — recentering on primary ${placed.width}x${placed.height}`);
  if (wasMax) {
    try {
      mainWindow.unmaximize();
    } catch {
      /* ignore */
    }
  }
  mainWindow.setBounds(placed);
  if (wasMax || fillsWorkArea(size, display.workArea)) {
    mainWindow.maximize();
  }
  persistWindowState();
}

function createWindow() {
  // Frameless chrome: no File/Edit menu bar, no OS title bar / caption buttons.
  // The React UI supplies its own drag region + min/max/close controls.
  const placement = resolveWindowPlacement();
  mainWindow = new BrowserWindow({
    x: placement.bounds.x,
    y: placement.bounds.y,
    width: placement.bounds.width,
    height: placement.bounds.height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    title: "Flow",
    show: false,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: "#000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Keep app chrome (sidebar, title bar) at 100%. Quote/invoice canvas zoom is in the UI.
  try {
    mainWindow.webContents.setVisualZoomLevelLimits(1, 1);
  } catch {
    /* older Electron */
  }

  bindDesktopConsole(mainWindow);

  mainWindow.once("ready-to-show", () => {
    if (placement.maximized && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.maximize();
    }
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (
      !url ||
      url === "about:blank" ||
      url.startsWith("blob:") ||
      url.startsWith("http://127.0.0.1:3470") ||
      url.startsWith("http://localhost:3470")
    ) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 820,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            sandbox: true,
          },
        },
      };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  // Data lock: registered sessions must log out before the window may close
  mainWindow.on("close", (e) => {
    persistWindowState();
    if (shuttingDown || closeAllowed) return;
    e.preventDefault();
    dialog.showMessageBox(mainWindow, {
      type: "info",
      title: "Log out to close",
      message: "Please log out before closing Flow.",
      detail:
        "Your session stays locked so local data is not left open by accident. " +
        "Use Log out in the sidebar, then close the app.",
      buttons: ["OK"],
      defaultId: 0,
      noLink: true,
    });
  });

  // Keep renderer window-control icons in sync when user double-clicks title drag region
  const notifyMaxState = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("desktop:maximized-changed", mainWindow.isMaximized());
    }
  };
  mainWindow.on("maximize", () => {
    notifyMaxState();
    persistWindowState();
  });
  mainWindow.on("unmaximize", () => {
    notifyMaxState();
    persistWindowState();
  });
  mainWindow.on("resize", schedulePersistWindowState);
  mainWindow.on("move", schedulePersistWindowState);

  // Black splash immediately (logo + quotes) while API boots
  return mainWindow.loadFile(splashHtmlPath());
}

async function showMainUi() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await mainWindow.loadURL(UI_URL);
}

/** Native splash minimum so a quote of the day is readable even if the API boots fast. */
const SPLASH_MIN_MS = 6000;

const BOOT_ORDER = [
  { id: "computer", label: "Checking this computer" },
  { id: "folder", label: "Preparing your books folder" },
  { id: "service", label: "Starting Flow" },
  { id: "database", label: "Creating the database" },
  { id: "open", label: "Opening Flow" },
];
const bootState = Object.fromEntries(BOOT_ORDER.map((step) => [step.id, "pending"]));
/** True only for the launch the setup file starts. Shortcut launches stay on the black splash. */
let showInstallChecks = false;

function takeInstallCheckLaunch() {
  const flagged = process.argv.includes("--flow-setup");
  if (!app.isPackaged) return flagged;
  const marker = path.join(path.dirname(process.execPath), "setup-checks.once");
  try {
    if (!fs.existsSync(marker)) return flagged;
    fs.unlinkSync(marker);
    return true;
  } catch (err) {
    log("info", `could not clear setup check marker: ${err && err.message ? err.message : err}`);
    return flagged;
  }
}

function bootPayload() {
  return BOOT_ORDER.map((step, index) => ({
    step: index + 1,
    id: step.id,
    label: step.label,
    state: bootState[step.id],
  }));
}

function bootView() {
  return { show: showInstallChecks, steps: bootPayload() };
}

function publishBoot() {
  if (!showInstallChecks) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("desktop:boot-progress", bootView());
}

function setBoot(id, state) {
  if (!Object.prototype.hasOwnProperty.call(bootState, id)) return;
  if (bootState[id] === state) return;
  if (bootState[id] === "success" && state !== "failed") return;
  bootState[id] = state;
  publishBoot();
}

async function showBoot(id, state) {
  setBoot(id, state);
  if (!showInstallChecks) return;
  await new Promise((resolve) => setTimeout(resolve, 40));
}

function failCurrentBootStep() {
  const working = BOOT_ORDER.find((step) => bootState[step.id] === "working");
  const pending = BOOT_ORDER.find((step) => bootState[step.id] === "pending");
  const target = working || pending;
  if (target) setBoot(target.id, "failed");
}

function freshBootPhase() {
  if (!chosenDataDir || !apiSpawnedAt) return "";
  const file = path.join(chosenDataDir, "boot.status");
  try {
    const stamp = fs.statSync(file).mtimeMs;
    if (stamp + 1000 < apiSpawnedAt) return "";
    const text = fs.readFileSync(file, "utf8").trim();
    if (text === "starting" || text === "database" || text === "ready") return text;
  } catch {
    /* the service has not written a step yet */
  }
  return "";
}

function failStart(title, message) {
  logError(title, new Error(message));
  dialog.showErrorBox(
    title,
    `${message}\n\nLogs (send these if it keeps closing):\n${logsDir()}`
  );
  openLogsFolder();
}

async function boot() {
  const bootStartedAt = Date.now();
  showInstallChecks = takeInstallCheckLaunch();
  log("info", `boot start version=${app.getVersion()} packed=${app.isPackaged} installChecks=${showInstallChecks}`);
  try {
    await createWindow();
    log("info", "splash window created");
    await showBoot("computer", "working");

    await freeApiPort();
    await freePort(UI_PORT, "UI");
    await showBoot("computer", "success");
    await showBoot("folder", "working");
    await flowDataDir();
    await showBoot("folder", "success");
    await showBoot("service", "working");

    bootInProgress = true;
    startApi();
    await startUiServer();
    if (apiExit) {
      bootInProgress = false;
      failCurrentBootStep();
      failStart("Flow failed to start", startupFailureMessage());
      await quitApp();
      return;
    }
    await showBoot("service", "success");
    await showBoot("database", "working");

    log("info", "waiting for API health");
    const ok = await waitForApi(90, 500);
    if (!ok || apiExit) {
      bootInProgress = false;
      failCurrentBootStep();
      failStart("Flow failed to start", startupFailureMessage());
      await quitApp();
      return;
    }
    log("info", "API health OK");
    await showBoot("database", "success");
    await showBoot("open", "working");

    await new Promise((r) => setTimeout(r, 500));
    if (apiExit || !(await fetchHealth())) {
      bootInProgress = false;
      failCurrentBootStep();
      failStart("Flow failed to start", startupFailureMessage());
      await quitApp();
      return;
    }
    bootInProgress = false;

    const elapsed = Date.now() - bootStartedAt;
    const hold = Math.max(0, SPLASH_MIN_MS - elapsed);
    if (hold > 0) {
      await new Promise((r) => setTimeout(r, hold));
    }

    await showBoot("open", "success");
    await showMainUi();
    log("info", `main UI loaded ${UI_URL}`);
  } catch (err) {
    failCurrentBootStep();
    failStart("Flow failed to start", String(err?.message || err));
    bootInProgress = false;
    await quitApp();
  }
}

/**
 * Fully stop the API sidecar and any orphans.
 * Must be awaited on quit — fire-and-forget spawn was leaving ledgerflow-api alive.
 */
async function killApi() {
  const pid = apiProcess && apiProcess.pid;
  apiProcess = null;

  if (pid) {
    killProcessTreeSync(pid);
  }
  // Always sweep by image name + port so a missed child cannot block next launch
  killApiByImageNameSync();
  for (const p of pidsListeningOnPortSync(API_PORT)) {
    killProcessTreeSync(p);
  }

  // Confirm health is gone (port free for next cold start)
  for (let i = 0; i < 16; i++) {
    if (!(await fetchHealth(300))) break;
    await new Promise((r) => setTimeout(r, 150));
  }
}

function stopUiServer() {
  return new Promise((resolve) => {
    if (!uiServer) {
      resolve();
      return;
    }
    try {
      uiServer.close(() => {
        uiServer = null;
        resolve();
      });
      // Don't hang quit if sockets linger
      setTimeout(() => {
        uiServer = null;
        resolve();
      }, 1500);
    } catch {
      uiServer = null;
      resolve();
    }
  });
}

/**
 * Tear down API + local UI server. Safe to call multiple times.
 * This is the path that must run on every close — new users must never
 * inherit a zombie ledgerflow-api on port 8470.
 */
async function shutdown() {
  if (shuttingDown) {
    // Another shutdown in flight — wait briefly for it
    await new Promise((r) => setTimeout(r, 400));
    return;
  }
  shuttingDown = true;
  try {
    await killApi();
  } catch {
    /* ignore */
  }
  try {
    await stopUiServer();
  } catch {
    /* ignore */
  }
}

/** Single exit path: cleanup then hard-exit so Windows cannot leave the shell half-open. */
async function quitApp() {
  if (quitStarted) return;
  quitStarted = true;
  log("info", "quitApp");
  persistWindowState();
  closeAllowed = true; // allow window destruction during teardown
  try {
    await shutdown();
  } catch {
    /* ignore */
  }
  // Final safety sweep (sync) in case async path missed anything
  try {
    killApiByImageNameSync();
  } catch {
    /* ignore */
  }
  app.exit(0);
}

function clipLog(value, max) {
  const text = String(value || "").replace(/\s+$/g, "");
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…`;
}

/** F12 and Ctrl+Shift+I open the Chromium console in its own window. */
function bindDesktopConsole(win) {
  win.webContents.on("before-input-event", (event, input) => {
    if (!input || input.type !== "keyDown") return;
    const key = String(input.key || "");
    const f12 = key === "F12";
    const chord = !!input.control && !!input.shift && key.toLowerCase() === "i";
    if (!f12 && !chord) return;
    event.preventDefault();
    if (win.isDestroyed()) return;
    const contents = win.webContents;
    if (contents.isDevToolsOpened()) contents.closeDevTools();
    else contents.openDevTools({ mode: "detach" });
  });

  win.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    if (typeof level !== "number" || level < 3) return;
    const where = sourceId ? ` (${sourceId}:${line})` : "";
    log("error", `console ${clipLog(message, 2000)}${where}`);
  });
}

function registerIpc() {
  ipcMain.handle("desktop:getBootProgress", () => bootView());
  ipcMain.handle("desktop:getVersion", () => app.getVersion());

  ipcMain.handle("desktop:openExternal", async (_evt, url) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
      throw new Error("Only http(s) URLs can be opened.");
    }
    await shell.openExternal(url);
  });

  // Custom title-bar window controls (frameless shell)
  ipcMain.handle("desktop:windowMinimize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
  });
  ipcMain.handle("desktop:windowMaximizeToggle", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle("desktop:windowClose", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, blocked: false, message: "No window." };
    }
    if (!closeAllowed) {
      // Trigger the same close-handler dialog
      mainWindow.close();
      return {
        ok: false,
        blocked: true,
        message: "Log out before closing to keep your data locked.",
      };
    }
    mainWindow.close();
    return { ok: true };
  });
  ipcMain.handle("desktop:windowIsMaximized", () => {
    return !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
  });
  ipcMain.handle("desktop:setCloseAllowed", (_evt, allowed) => {
    closeAllowed = !!allowed;
  });
  ipcMain.handle("desktop:isCloseAllowed", () => closeAllowed);
  ipcMain.handle("desktop:openLogs", () => {
    openLogsFolder();
    return logsDir();
  });

  ipcMain.handle("desktop:reportClientError", (_evt, report) => {
    const body = report && typeof report === "object" ? report : {};
    const message = clipLog(body.message, 2000) || "Unknown client error";
    const stack = clipLog(body.stack, 6000);
    const page = clipLog(body.page, 500);
    const at = clipLog(body.at, 40) || new Date().toISOString();
    const block = [`${at} [CLIENT] ${message}`, page ? `Page: ${page}` : "", stack]
      .filter(Boolean)
      .join("\n");
    log("error", `client ${message}`);
    try {
      fs.appendFileSync(path.join(logsDir(), "renderer.log"), `${block}\n\n`, "utf8");
    } catch (err) {
      logError("could not write renderer.log", err);
    }
    return true;
  });

  /**
   * Download a portable update into the user's Downloads folder.
   * Portable builds are not auto-replaced; the user runs the new .exe.
   */
  ipcMain.handle("updates:download", async (_evt, url, suggestedName) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
      return { ok: false, message: "Invalid download URL." };
    }

    const downloadsDir = app.getPath("downloads");
    const safeName = String(suggestedName || "Flow-update.exe").replace(
      /[<>:"/\\|?*\x00-\x1f]/g,
      "_"
    );
    let dest = path.join(downloadsDir, safeName);
    if (fs.existsSync(dest)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const ext = path.extname(safeName) || ".exe";
      const base = path.basename(safeName, ext);
      dest = path.join(downloadsDir, `${base}-${stamp}${ext}`);
    }

    try {
      await downloadFile(url, dest);
      shell.showItemInFolder(dest);
      return {
        ok: true,
        path: dest,
        message: `Saved to ${dest}. Close Flow and run the new file.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

function downloadFile(fileUrl, destPath, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) {
      reject(new Error("Too many redirects while downloading update."));
      return;
    }

    let parsed;
    try {
      parsed = new URL(fileUrl);
    } catch {
      reject(new Error("Invalid update download URL."));
      return;
    }

    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.get(
      fileUrl,
      {
        headers: { "User-Agent": `Flow/${app.getVersion()}` },
        timeout: 120000,
      },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, fileUrl).toString();
          downloadFile(next, destPath, redirectCount + 1).then(resolve, reject);
          return;
        }
        if (code !== 200) {
          res.resume();
          reject(new Error(`Download failed (HTTP ${code}).`));
          return;
        }

        const file = fs.createWriteStream(destPath);
        res.pipe(file);
        file.on("finish", () => {
          file.close(() => resolve());
        });
        file.on("error", (err) => {
          try {
            fs.unlinkSync(destPath);
          } catch {
            /* ignore */
          }
          reject(err);
        });
      }
    );

    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Download timed out. Check your connection and try again."));
    });
    req.on("error", (err) => {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        /* ignore */
      }
      reject(err);
    });
  });
}

registerIpc();

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const onDisplayChange = () => {
    setTimeout(ensureWindowOnAScreen, 250);
  };
  screen.on("display-removed", onDisplayChange);
  screen.on("display-added", onDisplayChange);
  screen.on("display-metrics-changed", onDisplayChange);
  app.on("render-process-gone", (_e, _wc, details) => {
    logError(
      "render-process-gone",
      new Error(`reason=${details && details.reason} exit=${details && details.exitCode}`)
    );
  });
  app.on("child-process-gone", (_e, details) => {
    logError(
      "child-process-gone",
      new Error(
        `type=${details && details.type} reason=${details && details.reason} exit=${details && details.exitCode}`
      )
    );
  });
  return boot();
});

// Window closed (X / Close button after logout) → full teardown
app.on("window-all-closed", () => {
  void quitApp();
});

// Alt+F4 / OS quit / app.quit() → same teardown (preventDefault until clean)
app.on("before-quit", (e) => {
  if (!quitStarted) {
    e.preventDefault();
    void quitApp();
  }
});

// Last-ditch if the process is about to die without our async path finishing
process.on("exit", () => {
  try {
    if (apiProcess && apiProcess.pid) {
      killProcessTreeSync(apiProcess.pid);
    }
    killApiByImageNameSync();
  } catch {
    /* ignore */
  }
});

// Single instance — one data folder, one API port
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  log("warn", "another Flow instance is already running — this process will exit");
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

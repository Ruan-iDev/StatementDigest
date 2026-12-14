"""Application configuration. All paths are local – no cloud services."""

from __future__ import annotations

import logging
import os
import shutil
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings

logger = logging.getLogger(__name__)

# Project root: backend/app/config.py -> backend/ -> project root
BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent

# Older installs kept SQLite next to the repo. Used only for one-time migration.
LEGACY_DATA_DIR = PROJECT_ROOT / "data"


def _windows_documents_dir() -> Path | None:
    """Documents as Windows shows it. OneDrive redirect is included."""
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes
    except ImportError:
        return None

    class GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", wintypes.DWORD),
            ("Data2", wintypes.WORD),
            ("Data3", wintypes.WORD),
            ("Data4", wintypes.BYTE * 8),
        ]

    # FOLDERID_Documents
    guid = GUID()
    guid.Data1 = 0xFDD39AD0
    guid.Data2 = 0x238F
    guid.Data3 = 0x46AF
    guid.Data4 = (wintypes.BYTE * 8)(*bytes.fromhex("ADB46C85480369C7"))
    buf = ctypes.c_wchar_p()
    try:
        hr = ctypes.windll.shell32.SHGetKnownFolderPath(
            ctypes.byref(guid), 0, None, ctypes.byref(buf)
        )
    except (AttributeError, OSError):
        return None
    if hr != 0 or not buf.value:
        return None
    path = Path(buf.value)
    ctypes.windll.ole32.CoTaskMemFree(buf)
    return path


def default_user_data_dir() -> Path:
    """Per-user default: Documents/LedgerFlow/Data.

    Windows may redirect Documents into OneDrive. An existing data folder is
    kept, so an update does not move books that are already on this PC.
    A new install uses the Documents folder Windows shows the user.
    """
    profile = Path.home() / "Documents" / "LedgerFlow" / "Data"
    known_root = _windows_documents_dir()
    known = (known_root / "LedgerFlow" / "Data") if known_root is not None else None
    if profile.is_dir() and (known is None or not known.is_dir() or known == profile):
        return profile
    if known is not None and known.is_dir():
        return known
    if profile.is_dir():
        return profile
    if known is not None and known_root != (Path.home() / "Documents"):
        return known
    return profile


def _wake_parent(path: Path) -> None:
    """Open the parent so an OneDrive placeholder is present on this PC."""
    try:
        next(path.iterdir(), None)
    except OSError:
        return
    if os.name != "nt":
        return
    try:
        import ctypes

        kernel = ctypes.windll.kernel32
        kernel.GetFileAttributesW.restype = ctypes.c_uint32
        kernel.GetFileAttributesW.argtypes = [ctypes.c_wchar_p]
        attrs = kernel.GetFileAttributesW(str(path))
        if attrs == 0xFFFFFFFF:
            return
        pinned = 0x00080000
        unpinned = 0x00100000
        recall = 0x00400000
        if attrs & (recall | unpinned):
            kernel.SetFileAttributesW(str(path), (attrs | pinned) & ~unpinned)
    except (AttributeError, OSError):
        return


def _win_create_directory(path: Path) -> None:
    import ctypes

    raw = "\\\\?\\" + str(Path(path).absolute())
    kernel = ctypes.windll.kernel32
    if kernel.CreateDirectoryW(raw, None):
        return
    err = kernel.GetLastError()
    if err == 183 and path.is_dir():
        return
    raise ctypes.WinError(err)


def _mkdir_one(path: Path) -> None:
    """Create one directory.

    pathlib.Path.mkdir(parents=True) treats every FileNotFoundError as a missing
    parent. On some Windows PCs, CreateDirectory returns WinError 2 for a new
    folder under Documents even when the parent exists. The retry then fails
    the same way and the first launch aborts.
    """
    try:
        os.mkdir(path)
        return
    except FileExistsError:
        if path.is_dir():
            return
        raise
    except FileNotFoundError:
        pass

    _wake_parent(path.parent)
    try:
        os.mkdir(path)
        return
    except FileExistsError:
        if path.is_dir():
            return
        raise
    except FileNotFoundError:
        pass

    real_parent = Path(os.path.realpath(path.parent))
    if real_parent != path.parent:
        if not real_parent.is_dir():
            ensure_dir(real_parent)
        try:
            os.mkdir(real_parent / path.name)
            return
        except FileExistsError:
            if (real_parent / path.name).is_dir():
                return
            raise
        except FileNotFoundError:
            pass

    if os.name == "nt":
        try:
            _win_create_directory(path)
        except OSError:
            pass
        if path.is_dir():
            return
    raise OSError(f"Flow could not create the folder {path}.")


def ensure_dir(path: Path) -> Path:
    """Create a directory and any missing parents. Returns the folder."""
    path = Path(path)
    if not path.is_absolute():
        path = path.absolute()
    if path.is_dir():
        return path
    current = Path(path.anchor)
    for part in path.parts[1:]:
        current = current / part
        if current.is_dir():
            continue
        if current.exists():
            raise FileExistsError(f"{current} is not a folder")
        _mkdir_one(current)
        if current.is_dir():
            continue
        resolved = Path(os.path.realpath(current))
        if resolved.is_dir():
            current = resolved
            continue
        raise OSError(f"Flow could not create the folder {current}.")
    if path.is_dir():
        return path
    if current.is_dir():
        return current
    raise OSError(f"Flow could not create the folder {path}.")


def resolve_data_dir() -> Path:
    """Resolve where on-device data lives.

    Priority:
      1. LEDGERFLOW_DATA env (Docker / advanced override)
      2. User Documents/LedgerFlow/Data (default for all desktop users)
    """
    data_env = os.environ.get("LEDGERFLOW_DATA")
    if data_env and data_env.strip():
        return Path(data_env.strip()).expanduser()
    return default_user_data_dir()


DATA_DIR = resolve_data_dir()
UPLOADS_DIR = DATA_DIR / "uploads"
LOGOS_DIR = DATA_DIR / "logos"
DB_PATH = DATA_DIR / "ledgerflow.db"


class Settings(BaseSettings):
    app_name: str = "Flow"
    debug: bool = True
    database_url: str = f"sqlite:///{DB_PATH.as_posix()}"
    # South Africa financial year typically starts March
    default_fy_start_month: int = 3
    default_currency: str = "ZAR"
    cors_origins: list[str] = [
        "http://localhost:3470",
        "http://127.0.0.1:3470",
    ]
    max_upload_mb: int = 25
    # One OAuth app for every client. Empty until that app is registered.
    supabase_oauth_client_id: str = ""
    supabase_oauth_client_secret: str = ""
    supabase_oauth_redirect_uri: str = "https://127.0.0.1:8473/api/cloud-link/callback"
    frontend_origin: str = "http://localhost:3470"
    # A hosted phone site serves the web app. Each client's database is stored
    # on that host after their computer links it. The phone never receives it.
    hosted: bool = False
    ui_dir: str = ""
    phone_site: str = "https://flow-phone.ruan-7a3.workers.dev"

    class Config:
        env_prefix = "LEDGERFLOW_"
        env_file = str(BACKEND_DIR / ".env")


@lru_cache
def get_settings() -> Settings:
    return Settings()


def _copy_tree_missing(src: Path, dest: Path) -> None:
    """Copy files/dirs from src into dest without overwriting existing dest files."""
    dest.mkdir(parents=True, exist_ok=True)
    for item in src.iterdir():
        target = dest / item.name
        if item.is_dir():
            if not target.exists():
                shutil.copytree(item, target)
            else:
                _copy_tree_missing(item, target)
        else:
            if not target.exists():
                shutil.copy2(item, target)


def maybe_migrate_legacy_data() -> bool:
    """If the new user data dir has no DB but the old project data/ does, copy it once.

    Only runs when using the default Documents location (not when LEDGERFLOW_DATA is set).
    Returns True if a migration was performed.
    """
    if os.environ.get("LEDGERFLOW_DATA"):
        return False

    new_db = DATA_DIR / "ledgerflow.db"
    old_db = LEGACY_DATA_DIR / "ledgerflow.db"
    if new_db.is_file():
        return False
    if not old_db.is_file():
        return False

    try:
        logger.info(
            "Migrating local data from legacy %s -> %s",
            LEGACY_DATA_DIR,
            DATA_DIR,
        )
        _copy_tree_missing(LEGACY_DATA_DIR, DATA_DIR)
        return new_db.is_file()
    except OSError as exc:
        logger.warning("Legacy data migration failed: %s", exc)
        return False


def write_boot_status(phase: str) -> None:
    """Tell the desktop splash which startup step is underway."""
    text = (phase or "").strip().split(" ")[0] if (phase or "").strip() else ""
    if text not in {"starting", "database", "ready"}:
        return
    try:
        ensure_dir(DATA_DIR)
        (DATA_DIR / "boot.status").write_text(text, encoding="utf-8")
    except OSError:
        return


def ensure_data_dirs() -> None:
    """Create local data directories if missing (on-device only — no cloud)."""
    maybe_migrate_legacy_data()
    ensure_dir(DATA_DIR)
    ensure_dir(UPLOADS_DIR)
    ensure_dir(LOGOS_DIR)

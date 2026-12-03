"""First-launch folder creation on Windows."""

import os
from pathlib import Path

from app.config import default_user_data_dir, ensure_dir, write_boot_status


def test_boot_status_names_the_database_step(tmp_path, monkeypatch):
    import app.config as config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    write_boot_status("database")
    assert (tmp_path / "boot.status").read_text(encoding="utf-8") == "database"
    write_boot_status("not a real step")
    assert (tmp_path / "boot.status").read_text(encoding="utf-8") == "database"


def test_ensure_dir_creates_a_nested_folder(tmp_path):
    target = tmp_path / "LedgerFlow" / "Data" / "certs"
    assert ensure_dir(target) == target
    assert target.is_dir()
    assert ensure_dir(target) == target


def test_ensure_dir_refuses_a_file_in_the_way(tmp_path):
    blocked = tmp_path / "Data"
    blocked.write_text("not a folder")
    try:
        ensure_dir(blocked / "certs")
    except FileExistsError as exc:
        assert "not a folder" in str(exc)
    else:
        raise AssertionError("a file was used as a folder")


def test_winerror_2_uses_the_resolved_parent(tmp_path, monkeypatch):
    link = tmp_path / "link"
    link.mkdir()
    real = tmp_path / "real"
    real.mkdir()
    target = link / "Data" / "certs"
    orig_mkdir = os.mkdir
    orig_realpath = os.path.realpath

    def mkdir(path, mode=0o777):
        path = Path(path)
        if path == link or link in path.parents:
            err = FileNotFoundError(2, "The system cannot find the file specified", str(path))
            err.winerror = 2
            raise err
        orig_mkdir(path, mode)

    def realpath(raw):
        path = Path(raw)
        try:
            return str(real / path.relative_to(link))
        except ValueError:
            return orig_realpath(raw)

    monkeypatch.setattr(os, "mkdir", mkdir)
    monkeypatch.setattr(os.path, "realpath", realpath)
    monkeypatch.setattr("app.config._win_create_directory", lambda path: None)

    made = ensure_dir(target)
    assert made == real / "Data" / "certs"
    assert made.is_dir()


def test_existing_books_stay_in_the_profile_documents_folder(tmp_path, monkeypatch):
    profile = tmp_path / "profile" / "Documents" / "LedgerFlow" / "Data"
    known = tmp_path / "onedrive" / "Documents"
    profile.mkdir(parents=True)
    monkeypatch.setattr(Path, "home", lambda: tmp_path / "profile")
    monkeypatch.setattr("app.config._windows_documents_dir", lambda: known)
    assert default_user_data_dir() == profile


def test_a_new_install_uses_the_shell_documents_folder(tmp_path, monkeypatch):
    known = tmp_path / "onedrive" / "Documents"
    known.mkdir(parents=True)
    monkeypatch.setattr(Path, "home", lambda: tmp_path / "profile")
    monkeypatch.setattr("app.config._windows_documents_dir", lambda: known)
    assert default_user_data_dir() == known / "LedgerFlow" / "Data"

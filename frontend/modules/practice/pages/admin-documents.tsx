"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Download, Eye, FileText, Folder, FolderPlus, Pencil, Share2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { formatDate } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import type { AdminCabinet, AdminDocument, AdminFolder, AdminSearch } from "@/modules/practice/lib/types";
import { usePdfPreview } from "@/components/pdf-preview-provider";

const selectClass =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function labelFromFile(file: File): string {
  const bare = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  return bare || file.name;
}

function canPreview(doc: AdminDocument): boolean {
  return doc.content_type === "application/pdf" || doc.content_type.startsWith("image/");
}

function descendantIds(tree: AdminFolder[], id: number): number[] {
  const ids = [id];
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of tree) {
      if (row.parent_id != null && ids.includes(row.parent_id) && !ids.includes(row.id)) {
        ids.push(row.id);
        grew = true;
      }
    }
  }
  return ids;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function PracticeAdminDocumentsPage() {
  const router = useRouter();
  const { openPdf } = usePdfPreview();
  const search = useSearchParams();
  const folderParam = search.get("folder");
  const folderId = folderParam && Number.isInteger(Number(folderParam)) ? Number(folderParam) : null;
  const [cabinet, setCabinet] = useState<AdminCabinet | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<AdminSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadLabel, setUploadLabel] = useState("");
  const [renameFolder, setRenameFolder] = useState<AdminFolder | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameParent, setRenameParent] = useState("");
  const [editDoc, setEditDoc] = useState<AdminDocument | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editFolder, setEditFolder] = useState("");
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);

  async function load() {
    try {
      setError(null);
      setCabinet(await practiceApi.admin.cabinet(folderId));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open documents");
    }
  }

  useEffect(() => {
    void load();
    // folderId is the cabinet the user is standing in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setHits(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      practiceApi.admin
        .search(term)
        .then((rows) => {
          setHits(rows);
          setError(null);
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not search documents"))
        .finally(() => setSearching(false));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  function openFolder(id: number | null) {
    setQuery("");
    setHits(null);
    router.push(id == null ? "/practice/admin/documents" : `/practice/admin/documents?folder=${id}`);
  }

  function closePreview() {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  }

  async function viewDocument(doc: AdminDocument) {
    try {
      setError(null);
      const blob = await practiceApi.admin.fileBlob(doc.id);
      if (doc.content_type === "application/pdf") {
        await openPdf(blob, doc.label);
        return;
      }
      if (doc.content_type.startsWith("image/")) {
        closePreview();
        setPreview({ url: URL.createObjectURL(blob), label: doc.label });
        return;
      }
      saveBlob(blob, doc.filename);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open that document");
    }
  }

  async function downloadDocument(doc: AdminDocument) {
    try {
      setError(null);
      saveBlob(await practiceApi.admin.fileBlob(doc.id, true), doc.filename);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not download that document");
    }
  }

  async function shareDocument(doc: AdminDocument) {
    try {
      setError(null);
      setNotice(null);
      const blob = await practiceApi.admin.fileBlob(doc.id);
      const file = new File([blob], doc.filename, { type: doc.content_type || blob.type });
      const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: doc.label });
        return;
      }
      saveBlob(blob, doc.filename);
      setNotice("Sharing is not available in this window, so the file was downloaded instead.");
    } catch (e: unknown) {
      if (e instanceof Error && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Could not share that document");
    }
  }

  async function createFolder() {
    const name = folderName.trim();
    if (!name) return;
    setBusy(true);
    try {
      setError(null);
      await practiceApi.admin.createFolder({ name, parent_id: folderId });
      setFolderName("");
      setFolderOpen(false);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not add that folder");
    } finally {
      setBusy(false);
    }
  }

  async function uploadDocument() {
    if (!uploadFile || !uploadLabel.trim()) return;
    setBusy(true);
    try {
      setError(null);
      await practiceApi.admin.upload(uploadFile, uploadLabel.trim(), folderId);
      setUploadFile(null);
      setUploadLabel("");
      setUploadOpen(false);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not upload that document");
    } finally {
      setBusy(false);
    }
  }

  async function saveFolder() {
    if (!renameFolder || !renameName.trim()) return;
    setBusy(true);
    try {
      setError(null);
      const parentId = renameParent === "" ? null : Number(renameParent);
      await practiceApi.admin.updateFolder(renameFolder.id, {
        name: renameName.trim(),
        parent_id: parentId,
      });
      setRenameFolder(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save that folder");
    } finally {
      setBusy(false);
    }
  }

  async function removeFolder(row: AdminFolder) {
    const ok = window.confirm(`Remove "${row.name}" and everything inside it?`);
    if (!ok) return;
    try {
      setError(null);
      await practiceApi.admin.deleteFolder(row.id);
      if (query.trim().length >= 2) {
        setHits(await practiceApi.admin.search(query.trim()));
      }
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not remove that folder");
    }
  }

  async function saveDocument() {
    if (!editDoc || !editLabel.trim()) return;
    setBusy(true);
    try {
      setError(null);
      await practiceApi.admin.updateDocument(editDoc.id, {
        label: editLabel.trim(),
        folder_id: editFolder === "" ? null : Number(editFolder),
      });
      setEditDoc(null);
      if (query.trim().length >= 2) setHits(await practiceApi.admin.search(query.trim()));
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save that document");
    } finally {
      setBusy(false);
    }
  }

  async function removeDocument(row: AdminDocument) {
    const ok = window.confirm(`Remove "${row.label}"?`);
    if (!ok) return;
    try {
      setError(null);
      await practiceApi.admin.deleteDocument(row.id);
      if (query.trim().length >= 2) setHits(await practiceApi.admin.search(query.trim()));
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not remove that document");
    }
  }

  const tree = cabinet?.tree ?? [];
  const showingSearch = query.trim().length >= 2;
  const blockedFolderIds = renameFolder ? descendantIds(tree, renameFolder.id) : [];
  const folderChoices = tree
    .filter((row) => !blockedFolderIds.includes(row.id))
    .sort((a, b) => a.path.localeCompare(b.path));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/practice/admin"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3 w-3" />
            Admin
          </Link>
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-amber))]">
            Work Flow · Admin
          </p>
          <h1 className="page-title">Documents</h1>
          <p className="page-subtitle max-w-xl">
            Keep the practice paperwork in one place. Add your own folders, put folders inside folders, and
            label each file so you can find it later.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setFolderName("");
              setFolderOpen(true);
            }}
          >
            <FolderPlus className="mr-1.5 h-4 w-4" />
            New folder
          </Button>
          <Button
            type="button"
            onClick={() => {
              setUploadFile(null);
              setUploadLabel("");
              setUploadOpen(true);
            }}
          >
            <Upload className="mr-1.5 h-4 w-4" />
            Upload
          </Button>
        </div>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}

      <div className="max-w-md">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search labels, file names, and folders"
          aria-label="Search documents"
          autoComplete="off"
        />
      </div>

      {!showingSearch && (
        <div className="flex flex-wrap items-center gap-1 text-sm">
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => openFolder(null)}>
            Documents
          </button>
          {(cabinet?.breadcrumbs ?? []).map((crumb) => (
            <span key={crumb.id} className="flex items-center gap-1">
              <span className="text-muted-foreground">/</span>
              <button type="button" className="hover:underline" onClick={() => openFolder(crumb.id)}>
                {crumb.name}
              </button>
            </span>
          ))}
        </div>
      )}

      {showingSearch ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {searching ? "Searching the whole cabinet…" : "Results from the whole cabinet."}
          </p>
          {hits && hits.folders.length === 0 && hits.documents.length === 0 && !searching && (
            <p className="text-sm text-muted-foreground">No documents match "{query.trim()}".</p>
          )}
          {hits?.folders.map((row) => (
            <FolderRow
              key={`folder-${row.id}`}
              row={row}
              path={row.path}
              onOpen={() => openFolder(row.id)}
              onRename={() => {
                setRenameFolder(row);
                setRenameName(row.name);
                setRenameParent(row.parent_id == null ? "" : String(row.parent_id));
              }}
              onRemove={() => void removeFolder(row)}
            />
          ))}
          {hits?.documents.map((row) => (
            <DocumentRow
              key={`doc-${row.id}`}
              row={row}
              onView={() => void viewDocument(row)}
              onDownload={() => void downloadDocument(row)}
              onShare={() => void shareDocument(row)}
              onEdit={() => {
                setEditDoc(row);
                setEditLabel(row.label);
                setEditFolder(row.folder_id == null ? "" : String(row.folder_id));
              }}
              onRemove={() => void removeDocument(row)}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {(cabinet?.folders.length ?? 0) === 0 && (cabinet?.documents.length ?? 0) === 0 && (
            <p className="text-sm text-muted-foreground">
              Nothing in this folder yet. Add a folder such as Bank statements, Recons, or Shareholder agreements,
              or upload a file and label what it is.
            </p>
          )}
          {cabinet?.folders.map((row) => (
            <FolderRow
              key={row.id}
              row={row}
              onOpen={() => openFolder(row.id)}
              onRename={() => {
                setRenameFolder(row);
                setRenameName(row.name);
                setRenameParent(row.parent_id == null ? "" : String(row.parent_id));
              }}
              onRemove={() => void removeFolder(row)}
            />
          ))}
          {cabinet?.documents.map((row) => (
            <DocumentRow
              key={row.id}
              row={row}
              onView={() => void viewDocument(row)}
              onDownload={() => void downloadDocument(row)}
              onShare={() => void shareDocument(row)}
              onEdit={() => {
                setEditDoc(row);
                setEditLabel(row.label);
                setEditFolder(row.folder_id == null ? "" : String(row.folder_id));
              }}
              onRemove={() => void removeDocument(row)}
            />
          ))}
        </div>
      )}

      <Modal open={folderOpen} onClose={() => setFolderOpen(false)} title="New folder">
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Folder name</Label>
            <Input
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder="Bank statements, Recons, Shareholder agreements…"
              autoFocus
            />
          </div>
          <Button type="button" disabled={busy || !folderName.trim()} onClick={() => void createFolder()}>
            Add folder
          </Button>
        </div>
      </Modal>

      <Modal open={uploadOpen} onClose={() => setUploadOpen(false)} title="Upload a document">
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>File</Label>
            <Input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setUploadFile(file);
                if (file && !uploadLabel.trim()) setUploadLabel(labelFromFile(file));
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label>What is this?</Label>
            <Input
              value={uploadLabel}
              onChange={(e) => setUploadLabel(e.target.value)}
              placeholder="March bank statement, shareholder agreement…"
            />
          </div>
          <Button
            type="button"
            disabled={busy || !uploadFile || !uploadLabel.trim()}
            onClick={() => void uploadDocument()}
          >
            Upload
          </Button>
        </div>
      </Modal>

      <Modal open={renameFolder != null} onClose={() => setRenameFolder(null)} title="Folder">
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input value={renameName} onChange={(e) => setRenameName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Inside</Label>
            <select className={selectClass} value={renameParent} onChange={(e) => setRenameParent(e.target.value)}>
              <option value="">Documents</option>
              {folderChoices.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.path}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" disabled={busy || !renameName.trim()} onClick={() => void saveFolder()}>
            Save folder
          </Button>
        </div>
      </Modal>

      <Modal open={editDoc != null} onClose={() => setEditDoc(null)} title="Document">
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>What is this?</Label>
            <Input value={editLabel} onChange={(e) => setEditLabel(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Folder</Label>
            <select className={selectClass} value={editFolder} onChange={(e) => setEditFolder(e.target.value)}>
              <option value="">Documents</option>
              {tree
                .slice()
                .sort((a, b) => a.path.localeCompare(b.path))
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.path}
                  </option>
                ))}
            </select>
          </div>
          <Button type="button" disabled={busy || !editLabel.trim()} onClick={() => void saveDocument()}>
            Save document
          </Button>
        </div>
      </Modal>

      <Modal open={preview != null} onClose={closePreview} title={preview?.label || "Document"}>
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview.url} alt={preview.label} className="max-h-[70vh] w-full object-contain" />
        )}
      </Modal>
    </div>
  );
}

function FolderRow({
  row,
  path,
  onOpen,
  onRename,
  onRemove,
}: {
  row: AdminFolder;
  path?: string;
  onOpen: () => void;
  onRename: () => void;
  onRemove: () => void;
}) {
  return (
    <Card className="cursor-pointer transition-colors hover:border-[hsl(var(--neon-amber)/0.45)]" onClick={onOpen}>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Folder className="h-5 w-5 shrink-0 text-[hsl(var(--neon-amber))]" />
          <div className="min-w-0">
            <div className="font-medium">{row.name}</div>
            {path && path !== row.name && <div className="text-xs text-muted-foreground">{path}</div>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
          <Button type="button" size="sm" variant="outline" onClick={onRename}>
            <Pencil className="mr-1 h-3.5 w-3.5" />
            Rename
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onRemove}>
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            Remove
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function DocumentRow({
  row,
  onView,
  onDownload,
  onShare,
  onEdit,
  onRemove,
}: {
  row: AdminDocument;
  onView: () => void;
  onDownload: () => void;
  onShare: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex min-w-0 items-start gap-3">
          <FileText className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <div className="font-medium">{row.label}</div>
            <div className="text-xs text-muted-foreground">
              {[row.path || "Documents", row.filename, formatFileSize(row.size_bytes), formatDate(row.created_at)]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canPreview(row) && (
            <Button type="button" size="sm" variant="outline" onClick={onView}>
              <Eye className="mr-1 h-3.5 w-3.5" />
              View
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={onDownload}>
            <Download className="mr-1 h-3.5 w-3.5" />
            Download
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onShare}>
            <Share2 className="mr-1 h-3.5 w-3.5" />
            Share
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onEdit}>
            <Pencil className="mr-1 h-3.5 w-3.5" />
            Label
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onRemove}>
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            Remove
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

"use client";

import { useEffect, useState, type DragEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, FolderPlus, GitMerge, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import { ProjectFileGrid, projectFileLabel, sortProjectFiles } from "@/modules/practice/pages/project-file-grid";
import type { PracticeParty, PracticeProject, PracticeProjectGroup } from "@/modules/practice/lib/types";

function projectIdFromDrop(event: DragEvent): number | null {
  const raw = (event.dataTransfer.getData("text/plain") || "").trim();
  const match = /^project:(\d+)$/.exec(raw);
  return match ? Number(match[1]) : null;
}

function trailCount(count: number): string {
  return count === 1 ? "1 trail line" : `${count} trail lines`;
}

export function PracticeProjectsPage({
  homeHref = "/practice",
  fileHref = (id: number) => `/practice/file?id=${id}`,
  moduleLabel = "Work Flow",
  blurb = "Each project is a folder. The number sits on the folder, the name underneath. Open one, fill in the info sheet, then add notes.",
}: {
  homeHref?: string;
  fileHref?: (id: number) => string;
  moduleLabel?: string;
  blurb?: string;
} = {}) {
  const router = useRouter();
  const [rows, setRows] = useState<PracticeProject[]>([]);
  const [groups, setGroups] = useState<PracticeProjectGroup[]>([]);
  const [clients, setClients] = useState<PracticeParty[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [reference, setReference] = useState("");
  const [clientId, setClientId] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [renameId, setRenameId] = useState<number | null>(null);
  const [renameName, setRenameName] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [keepId, setKeepId] = useState<number | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);

  async function load() {
    const [projects, partyList, groupList] = await Promise.all([
      practiceApi.projects.list(),
      practiceApi.parties.list("client"),
      practiceApi.projectGroups.list(),
    ]);
    setRows(Array.isArray(projects) ? projects : []);
    setClients(Array.isArray(partyList) ? partyList : []);
    setGroups(Array.isArray(groupList) ? groupList : []);
  }

  useEffect(() => {
    load().catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, []);

  function openNew() {
    setName("");
    setReference("");
    setClientId("");
    setSummary("");
    setError(null);
    setFormOpen(true);
  }

  function openGroup() {
    setGroupName("");
    setError(null);
    setGroupOpen(true);
  }

  function openMerge() {
    setSelectedIds([]);
    setKeepId(null);
    setError(null);
    setMergeOpen(true);
  }

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      setError(null);
      const created = await practiceApi.projects.create({
        name: name.trim(),
        reference: reference.trim() || null,
        client_id: clientId ? Number(clientId) : null,
        summary: summary.trim() || null,
      });
      router.push(fileHref(created.id));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open project");
      setBusy(false);
    }
  }

  async function createGroup() {
    const label = groupName.trim();
    if (!label) return;
    setBusy(true);
    try {
      setError(null);
      await practiceApi.projectGroups.create(label);
      setGroupOpen(false);
      setGroupName("");
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not create the group");
    } finally {
      setBusy(false);
    }
  }

  async function saveRename(group: PracticeProjectGroup) {
    const label = renameName.trim();
    if (!label || label === group.name) {
      setRenameId(null);
      return;
    }
    setBusy(true);
    try {
      setError(null);
      await practiceApi.projectGroups.update(group.id, label);
      setRenameId(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not rename the group");
    } finally {
      setBusy(false);
    }
  }

  async function removeGroup(group: PracticeProjectGroup) {
    const ok = window.confirm(
      `Remove the group "${group.name}"? The project files stay. They just leave the group.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      setError(null);
      await practiceApi.projectGroups.remove(group.id);
      if (renameId === group.id) setRenameId(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not remove the group");
    } finally {
      setBusy(false);
    }
  }

  async function dropOn(groupId: number | null, projectId: number) {
    const row = rows.find((item) => item.id === projectId);
    if (!row || (row.group_id ?? null) === groupId) return;
    setBusy(true);
    try {
      setError(null);
      await practiceApi.projects.update(projectId, { group_id: groupId });
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not move the project file");
    } finally {
      setBusy(false);
    }
  }

  function toggleSelected(id: number) {
    setSelectedIds((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
      setKeepId((kept) => {
        if (kept != null && next.includes(kept)) return kept;
        return next[0] ?? null;
      });
      return next;
    });
  }

  async function mergeFiles() {
    if (keepId == null || selectedIds.length < 2 || !selectedIds.includes(keepId)) return;
    const sources = selectedIds.filter((id) => id !== keepId);
    const kept = rows.find((row) => row.id === keepId);
    const removed = sources
      .map((id) => rows.find((row) => row.id === id))
      .filter((row): row is PracticeProject => Boolean(row))
      .map((row) => projectFileLabel(row));
    const ok = window.confirm(
      `Keep ${kept ? projectFileLabel(kept) : "this folder"} and remove ${removed.join(", ")}? Their notes, expenses, wages, travel, quotes, invoices, costing, and budget move into the folder you keep.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      setError(null);
      await practiceApi.projects.merge(keepId, sources);
      setMergeOpen(false);
      setSelectedIds([]);
      setKeepId(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not merge the project files");
    } finally {
      setBusy(false);
    }
  }

  function dragHasText(event: DragEvent): boolean {
    const types = event.dataTransfer.types;
    for (let index = 0; index < types.length; index += 1) {
      if (types[index] === "text/plain") return true;
    }
    return false;
  }

  function onShelfDragOver(key: string, event: DragEvent) {
    if (!dragHasText(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (overKey !== key) setOverKey(key);
  }

  function onShelfDragLeave(event: DragEvent<HTMLElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setOverKey(null);
  }

  function onShelfDrop(groupId: number | null, event: DragEvent) {
    event.preventDefault();
    setOverKey(null);
    const projectId = projectIdFromDrop(event);
    if (projectId == null) return;
    void dropOn(groupId, projectId);
  }

  const grouped = groups.length > 0;
  const loose = rows.filter((row) => row.group_id == null);
  const listed = sortProjectFiles(rows);
  const mergeReady = keepId != null && selectedIds.length >= 2 && selectedIds.includes(keepId);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href={homeHref}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          {moduleLabel}
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-cyan))]">
          {moduleLabel} · Library
        </p>
        <h1 className="page-title">Projects</h1>
        <p className="page-subtitle max-w-xl">{blurb}</p>
      </header>

      {error && !formOpen && !groupOpen && !mergeOpen && <p className="text-sm text-destructive">{error}</p>}

      <div className="space-y-4">
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={openGroup}>
            <FolderPlus className="mr-1 h-4 w-4" />
            Group
          </Button>
          <Button type="button" variant="outline" onClick={openMerge} disabled={rows.length < 2}>
            <GitMerge className="mr-1 h-4 w-4" />
            Merge
          </Button>
          <Button type="button" variant="outline" onClick={openNew}>
            <Plus className="mr-1 h-4 w-4" />
            New project
          </Button>
        </div>

        {grouped ? (
          <p className="text-sm text-muted-foreground">
            Drag a project file onto a contractor&apos;s company. Drag it onto Not in a group to take it out.
          </p>
        ) : null}

        {rows.length === 0 && groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No project files yet.</p>
        ) : grouped ? (
          <div className="space-y-5">
            {groups.map((group) => {
              const members = rows.filter((row) => row.group_id === group.id);
              const key = `group:${group.id}`;
              return (
                <section
                  key={group.id}
                  onDragOver={(event) => onShelfDragOver(key, event)}
                  onDragLeave={onShelfDragLeave}
                  onDrop={(event) => onShelfDrop(group.id, event)}
                  className={cn(
                    "space-y-3 rounded-lg border border-dashed p-3",
                    overKey === key ? "border-[hsl(var(--neon-cyan))] bg-accent/50" : "border-border"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {renameId === group.id ? (
                      <form
                        className="flex min-w-0 flex-1 items-center gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void saveRename(group);
                        }}
                      >
                        <Input
                          value={renameName}
                          onChange={(event) => setRenameName(event.target.value)}
                          aria-label="Group name"
                          autoFocus
                          className="max-w-sm"
                        />
                        <Button type="submit" size="sm" disabled={busy || !renameName.trim()}>
                          Save
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setRenameId(null)}>
                          Cancel
                        </Button>
                      </form>
                    ) : (
                      <h2 className="text-sm font-semibold">{group.name}</h2>
                    )}
                    {renameId === group.id ? null : (
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setRenameId(group.id);
                            setRenameName(group.name);
                          }}
                        >
                          Rename
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => void removeGroup(group)}>
                          Remove group
                        </Button>
                      </div>
                    )}
                  </div>
                  {members.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Drop project files here.</p>
                  ) : (
                    <ProjectFileGrid
                      projects={members}
                      showClient
                      draggable
                      hrefFor={(row) => fileHref(row.id)}
                    />
                  )}
                </section>
              );
            })}
            <section
              onDragOver={(event) => onShelfDragOver("loose", event)}
              onDragLeave={onShelfDragLeave}
              onDrop={(event) => onShelfDrop(null, event)}
              className={cn(
                "space-y-3 rounded-lg border border-dashed p-3",
                overKey === "loose" ? "border-[hsl(var(--neon-cyan))] bg-accent/50" : "border-border"
              )}
            >
              <h2 className="text-sm font-semibold">Not in a group</h2>
              {loose.length === 0 ? (
                <p className="text-sm text-muted-foreground">Every project file is in a group.</p>
              ) : (
                <ProjectFileGrid projects={loose} showClient draggable hrefFor={(row) => fileHref(row.id)} />
              )}
            </section>
          </div>
        ) : (
          <ProjectFileGrid projects={rows} showClient hrefFor={(row) => fileHref(row.id)} />
        )}
      </div>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        closeOnOutside={false}
        title="Open a project file"
        description="A name is enough. You can attach a client now or later."
        className="max-w-2xl"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2 space-y-1.5">
            <Label htmlFor="project-name">Project name</Label>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Wedding — Van der Merwe, 14 Feb"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-ref">Project number</Label>
            <Input
              id="project-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="JOB-014"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-client">Client</Label>
            <Select
              id="project-client"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            >
              <option value="">No client yet</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="sm:col-span-2 space-y-1.5">
            <Label htmlFor="project-summary">Info sheet notes</Label>
            <textarea
              id="project-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={3}
              className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="Venue, brief, anything you want on the cover of this file."
            />
          </div>
          {error && <p className="sm:col-span-2 text-sm text-destructive">{error}</p>}
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void create()} disabled={busy || !name.trim()}>
              Open project
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={groupOpen}
        onClose={() => setGroupOpen(false)}
        closeOnOutside={false}
        title="New contractor group"
        description="Name it after the contractor's company. Then drag project files onto that group."
        className="max-w-lg"
      >
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void createGroup();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="group-name">Company</Label>
            <Input
              id="group-name"
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              placeholder="Duiker Construction"
              autoFocus
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setGroupOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !groupName.trim()}>
              Create group
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        closeOnOutside={false}
        title="Merge project files"
        description="Tick the folders that are the same job. Choose which folder to keep. Everything captured on the others moves onto that file, and those other folders are removed."
        className="max-w-2xl"
      >
        <div className="space-y-3">
          <div className="max-h-[24rem] space-y-2 overflow-y-auto pr-1">
            {listed.map((row) => {
              const checked = selectedIds.includes(row.id);
              return (
                <div
                  key={row.id}
                  className={cn(
                    "flex items-start gap-3 rounded-md border px-3 py-2",
                    checked ? "border-[hsl(var(--neon-cyan)/0.6)] bg-accent/40" : "border-border"
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={checked}
                    aria-label={`Include ${projectFileLabel(row)}`}
                    onChange={() => toggleSelected(row.id)}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{projectFileLabel(row)}</p>
                    <p className="text-xs text-muted-foreground">
                      {trailCount(row.entry_count)}
                      {row.client_name ? ` · ${row.client_name}` : ""}
                    </p>
                  </div>
                  {checked ? (
                    <label className="flex items-center gap-1.5 whitespace-nowrap text-xs">
                      <input
                        type="radio"
                        name="keep-project"
                        checked={keepId === row.id}
                        onChange={() => setKeepId(row.id)}
                      />
                      Keep this folder
                    </label>
                  ) : null}
                </div>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            The kept folder keeps its name, number, and status. Empty client and dates are filled in from the
            other file. Summaries and to-do items are combined.
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setMergeOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void mergeFiles()} disabled={busy || !mergeReady}>
              Merge into the kept folder
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

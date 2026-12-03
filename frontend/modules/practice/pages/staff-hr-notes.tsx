"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formatDate } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import {
  STAFF_HR_NOTE_CATEGORIES,
  staffHrNoteCategoryLabel,
  type StaffHrNote,
  type StaffHrNoteCategory,
} from "@/modules/practice/lib/types";

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const noteFieldClass =
  "flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function categoryBadge(category: string) {
  const variant =
    category === "warning"
      ? "warning"
      : category === "positive"
        ? "success"
        : category === "negative"
          ? "danger"
          : category === "performance"
            ? "info"
            : "secondary";
  return <Badge variant={variant}>{staffHrNoteCategoryLabel(category)}</Badge>;
}

export function StaffHrNotes({ staffId }: { staffId: number }) {
  const [notes, setNotes] = useState<StaffHrNote[]>([]);
  const [filter, setFilter] = useState<StaffHrNoteCategory | "all">("all");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [category, setCategory] = useState<StaffHrNoteCategory | "">("");
  const [occurredOn, setOccurredOn] = useState(todayIso());
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setNotes(await practiceApi.staff.hrNotes(staffId));
  }

  useEffect(() => {
    if (!Number.isFinite(staffId) || staffId <= 0) return;
    let cancelled = false;
    setNotes([]);
    setAdding(false);
    setEditingId(null);
    setCategory("");
    setBody("");
    setError(null);
    practiceApi.staff
      .hrNotes(staffId)
      .then((rows) => {
        if (!cancelled) setNotes(rows);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not open HR notes");
      });
    return () => {
      cancelled = true;
    };
  }, [staffId]);

  function resetForm() {
    setAdding(false);
    setEditingId(null);
    setCategory("");
    setOccurredOn(todayIso());
    setBody("");
  }

  function startAdd() {
    setError(null);
    setEditingId(null);
    setCategory("");
    setOccurredOn(todayIso());
    setBody("");
    setAdding(true);
  }

  function startEdit(note: StaffHrNote) {
    setError(null);
    setAdding(false);
    setEditingId(note.id);
    const known = STAFF_HR_NOTE_CATEGORIES.some((item) => item.value === note.category);
    setCategory(known ? (note.category as StaffHrNoteCategory) : "");
    setOccurredOn(note.occurred_on || todayIso());
    setBody(note.body);
  }

  async function save() {
    if (!category || !body.trim()) return;
    setBusy(true);
    setError(null);
    const payload = {
      category,
      body: body.trim(),
      occurred_on: occurredOn || todayIso(),
    };
    try {
      if (editingId) {
        await practiceApi.staff.updateHrNote(staffId, editingId, payload);
      } else {
        await practiceApi.staff.createHrNote(staffId, payload);
      }
      resetForm();
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save this HR note");
    } finally {
      setBusy(false);
    }
  }

  async function remove(note: StaffHrNote) {
    const label = staffHrNoteCategoryLabel(note.category);
    if (!window.confirm(`Remove this ${label} from the HR folder?`)) return;
    setBusy(true);
    setError(null);
    try {
      await practiceApi.staff.deleteHrNote(staffId, note.id);
      if (editingId === note.id) resetForm();
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not remove this HR note");
    } finally {
      setBusy(false);
    }
  }

  const shown = filter === "all" ? notes : notes.filter((note) => note.category === filter);
  const formOpen = adding || editingId != null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle>HR notes</CardTitle>
          <CardDescription>
            Warnings, performance meetings, reviews, and general notes. Each note keeps its category
            so it can be filtered into an HR report later.
          </CardDescription>
        </div>
        <Button type="button" variant="outline" onClick={startAdd} disabled={busy}>
          Add
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={filter === "all" ? "default" : "outline"}
            onClick={() => setFilter("all")}
          >
            All
          </Button>
          {STAFF_HR_NOTE_CATEGORIES.map((item) => (
            <Button
              key={item.value}
              type="button"
              size="sm"
              variant={filter === item.value ? "default" : "outline"}
              onClick={() => setFilter(item.value)}
            >
              {item.label}
            </Button>
          ))}
        </div>

        {formOpen && (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <div className="space-y-1.5">
                <Label htmlFor="hr-note-category">Category</Label>
                <Select
                  id="hr-note-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as StaffHrNoteCategory | "")}
                >
                  <option value="">Choose a category</option>
                  {STAFF_HR_NOTE_CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hr-note-date">Date</Label>
                <Input
                  id="hr-note-date"
                  type="date"
                  value={occurredOn}
                  onChange={(e) => setOccurredOn(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hr-note-body">Note</Label>
              <textarea
                id="hr-note-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={4}
                maxLength={8000}
                className={noteFieldClass}
                placeholder="What was said, agreed, or recorded."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={resetForm} disabled={busy}>
                Cancel
              </Button>
              <Button type="button" onClick={() => void save()} disabled={busy || !category || !body.trim()}>
                {busy ? "Saving…" : editingId ? "Save changes" : "Save note"}
              </Button>
            </div>
          </div>
        )}

        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {notes.length === 0
              ? "No HR notes yet. Add a warning, performance note, review, or general note."
              : "No notes in this category."}
          </p>
        ) : (
          <div className="space-y-2">
            {shown.map((note) => (
              <div key={note.id} className="rounded-lg border border-border/70 px-3 py-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    {categoryBadge(note.category)}
                    <span className="text-[11px] text-muted-foreground">
                      {note.occurred_on ? formatDate(note.occurred_on) : "No date"}
                    </span>
                  </span>
                  <span className="flex gap-1">
                    <Button type="button" size="sm" variant="ghost" onClick={() => startEdit(note)} disabled={busy}>
                      Edit
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => void remove(note)} disabled={busy}>
                      Remove
                    </Button>
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm">{note.body}</p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

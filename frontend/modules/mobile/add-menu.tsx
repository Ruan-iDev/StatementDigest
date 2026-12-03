"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { practiceApi } from "@/modules/practice/lib/api";
import type { DocumentKind, PracticeParty } from "@/modules/practice/lib/types";
import { documentShell } from "@/modules/mobile/shell";

type AddKind = "quote" | "invoice" | "project";
type Line = { description: string; quantity: string; price: string };

const fieldClass =
  "flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground";

const HEADING: Record<AddKind, string> = {
  quote: "New quote",
  invoice: "New invoice",
  project: "New project",
};

function blankLine(): Line {
  return { description: "", quantity: "1", price: "" };
}

function kindFromPath(pathname: string, search: string): AddKind | null {
  if (pathname === "/m/quotes") return "quote";
  if (pathname === "/m/invoices") return "invoice";
  if (pathname === "/m/projects") return "project";
  if (pathname !== "/m/document") return null;
  const id = Number(new URLSearchParams(search).get("id"));
  const shell = Number.isFinite(id) && id > 0 ? documentShell(id) : undefined;
  if (shell?.kind === "invoice" || shell?.kind === "quote") return shell.kind;
  return null;
}

export function MobileAdd() {
  const router = useRouter();
  const pathname = usePathname() || "";
  const [search, setSearch] = useState("");
  const [openedKind, setOpenedKind] = useState<AddKind | null>(null);
  const [clients, setClients] = useState<PracticeParty[]>([]);
  const [clientId, setClientId] = useState("");
  const [title, setTitle] = useState("");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => {
    setSearch(window.location.search);
    setOpenedKind(null);
    setFormOpen(false);
  }, [pathname]);

  const pathKind = kindFromPath(pathname, search);

  useEffect(() => {
    if (pathname !== "/m/document" || pathKind) return;
    const id = Number(new URLSearchParams(search).get("id"));
    if (!Number.isFinite(id) || id <= 0) return;
    let gone = false;
    void practiceApi.documents
      .get(id)
      .then((doc) => {
        if (!gone && (doc.kind === "invoice" || doc.kind === "quote")) setOpenedKind(doc.kind);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [pathname, search, pathKind]);

  const kind = pathKind ?? (pathname === "/m/document" ? openedKind : null);

  function close() {
    setFormOpen(false);
    setError(null);
  }

  function openForm() {
    if (!kind) return;
    setTitle("");
    setReference("");
    setClientId("");
    setLines([blankLine()]);
    setError(null);
    setFormOpen(true);
    if (clients.length === 0) {
      void practiceApi.parties
        .list("client", false, undefined, 200)
        .then((rows) => setClients(rows.filter((row) => !row.is_archived)))
        .catch(() => setClients([]));
    }
  }

  async function saveDocument(documentKind: DocumentKind) {
    const name = title.trim();
    if (!name) {
      setError("Add a title");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const prep = await practiceApi.documents.prepare(documentKind, {
        partyId: clientId ? Number(clientId) : undefined,
      });
      if (documentKind === "invoice" && !prep.default_income_ledger_id) {
        setError("Set up a sales ledger on the computer first");
        return;
      }
      const created = await practiceApi.documents.create({
        kind: documentKind,
        title: name,
        issued_on: prep.issued_on,
        party_id: clientId ? Number(clientId) : null,
        income_ledger_id: documentKind === "invoice" ? prep.default_income_ledger_id : null,
        status: "draft",
        lines: lines
          .map((line) => ({
            item: "",
            description: line.description.trim(),
            quantity: line.quantity.trim() || "1",
            unit_price: line.price.trim() || "0",
          }))
          .filter((line) => line.description || Number(line.unit_price) > 0),
      });
      setFormOpen(false);
      router.push(`/m/document?id=${created.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save this");
    } finally {
      setBusy(false);
    }
  }

  async function saveProject() {
    const name = title.trim();
    if (!name) {
      setError("Add a project name");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await practiceApi.projects.create({
        name,
        reference: reference.trim() || null,
        client_id: clientId ? Number(clientId) : null,
      });
      setFormOpen(false);
      router.push(`/m/project?id=${created.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save this project");
    } finally {
      setBusy(false);
    }
  }

  if (!kind) return null;

  const heading = HEADING[kind];

  return (
    <>
      {formOpen ? (
        <div className="absolute inset-0 z-20 overflow-y-auto bg-background px-4 py-3">
          <form
            className="mx-auto max-w-md space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (kind === "project") void saveProject();
              else void saveDocument(kind);
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">{heading}</h2>
              <button type="button" className="text-sm text-muted-foreground" onClick={close}>
                Cancel
              </button>
            </div>
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={kind === "project" ? "Project name" : "Title"}
              aria-label={kind === "project" ? "Project name" : "Title"}
            />
            {kind === "project" ? (
              <Input
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="Reference"
                aria-label="Reference"
              />
            ) : null}
            <select
              className={fieldClass}
              value={clientId}
              aria-label="Client"
              onChange={(event) => setClientId(event.target.value)}
            >
              <option value="">No client</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
            {kind !== "project"
              ? lines.map((line, index) => (
                  <div key={index} className="grid grid-cols-[1fr_4.5rem_6rem] gap-2">
                    <Input
                      value={line.description}
                      onChange={(event) =>
                        setLines((rows) =>
                          rows.map((row, i) => (i === index ? { ...row, description: event.target.value } : row))
                        )
                      }
                      placeholder="Line"
                      aria-label={`Line ${index + 1}`}
                    />
                    <Input
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(event) =>
                        setLines((rows) =>
                          rows.map((row, i) => (i === index ? { ...row, quantity: event.target.value } : row))
                        )
                      }
                      aria-label={`Quantity ${index + 1}`}
                    />
                    <Input
                      inputMode="decimal"
                      value={line.price}
                      onChange={(event) =>
                        setLines((rows) =>
                          rows.map((row, i) => (i === index ? { ...row, price: event.target.value } : row))
                        )
                      }
                      placeholder="Price"
                      aria-label={`Price ${index + 1}`}
                    />
                  </div>
                ))
              : null}
            {kind !== "project" ? (
              <Button type="button" variant="outline" className="w-full" onClick={() => setLines((rows) => [...rows, blankLine()])}>
                Add a line
              </Button>
            ) : null}
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" className="h-11 w-full" disabled={busy || title.trim().length === 0}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </form>
        </div>
      ) : null}
      <button
        type="button"
        aria-label={formOpen ? "Close" : heading}
        className="absolute bottom-0 left-1/2 z-30 flex h-[4.25rem] w-[4.25rem] -translate-x-1/2 translate-y-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_8px_24px_hsl(var(--neon-violet)/0.45)]"
        onClick={() => (formOpen ? close() : openForm())}
      >
        <Plus className={`h-10 w-10 ${formOpen ? "rotate-45" : ""}`} strokeWidth={2.4} />
      </button>
    </>
  );
}

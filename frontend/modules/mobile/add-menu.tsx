"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { practiceApi } from "@/modules/practice/lib/api";
import type { DocumentKind, PracticeDocument, PracticeLedger, PracticeParty, PracticeStaff } from "@/modules/practice/lib/types";
import { documentShell } from "@/modules/mobile/shell";
import { phonePath } from "@/modules/mobile/paths";

type DocKind = "quote" | "invoice" | "rfq";
type TrailKind = "note" | "costing" | "quote" | "invoice" | "rfq" | "expense" | "wage" | "travel" | "payment" | "meeting";
type Screen =
  | { place: "document"; kind: DocKind }
  | { place: "project" }
  | { place: "client" }
  | { place: "trail"; projectId: number };

type Line = { description: string; quantity: string; price: string };

const RELOAD = "flow-mobile-reload";

const fieldClass =
  "flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground";

const TRAIL: { type: TrailKind; label: string }[] = [
  { type: "note", label: "Notes" },
  { type: "costing", label: "Costing" },
  { type: "quote", label: "Quote" },
  { type: "invoice", label: "Invoice" },
  { type: "rfq", label: "RFQ" },
  { type: "expense", label: "Expense" },
  { type: "wage", label: "Wages" },
  { type: "travel", label: "Traveling" },
  { type: "payment", label: "Received payment" },
  { type: "meeting", label: "Meeting" },
];

const DOC_HEADING: Record<DocKind, string> = {
  quote: "New quote",
  invoice: "New invoice",
  rfq: "New RFQ",
};

function blankLine(): Line {
  return { description: "", quantity: "1", price: "" };
}

function today(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function nowTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function projectIdFrom(search: string): number {
  const id = Number(new URLSearchParams(search).get("id"));
  return Number.isFinite(id) && id > 0 ? id : 0;
}

function screenFrom(pathname: string, search: string, openedKind: DocKind | null): Screen | null {
  const path = phonePath(pathname);
  if (path === "/m/quotes") return { place: "document", kind: "quote" };
  if (path === "/m/invoices") return { place: "document", kind: "invoice" };
  if (path === "/m/projects") return { place: "project" };
  if (path === "/m/clients") return { place: "client" };
  if (path === "/m/project") {
    const projectId = projectIdFrom(search);
    return projectId ? { place: "trail", projectId } : null;
  }
  if (path !== "/m/document") return null;
  const id = projectIdFrom(search);
  const shell = id ? documentShell(id) : undefined;
  const kind = shell?.kind === "invoice" || shell?.kind === "quote" || shell?.kind === "rfq" ? shell.kind : openedKind;
  return kind ? { place: "document", kind } : null;
}

function notifyReload() {
  window.dispatchEvent(new Event(RELOAD));
}

export function MobileAdd() {
  const router = useRouter();
  const pathname = usePathname() || "";
  const [search, setSearch] = useState("");
  const [openedKind, setOpenedKind] = useState<DocKind | null>(null);
  const [clients, setClients] = useState<PracticeParty[]>([]);
  const [staff, setStaff] = useState<PracticeStaff[]>([]);
  const [ledgers, setLedgers] = useState<PracticeLedger[]>([]);
  const [invoices, setInvoices] = useState<PracticeDocument[]>([]);
  const [clientId, setClientId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [ledgerId, setLedgerId] = useState("");
  const [ledgerName, setLedgerName] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [title, setTitle] = useState("");
  const [reference, setReference] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState(nowTime);
  const [body, setBody] = useState("");
  const [amount, setAmount] = useState("");
  const [km, setKm] = useState("");
  const [fuelPrice, setFuelPrice] = useState("");
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [trailKind, setTrailKind] = useState<TrailKind | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => {
    setSearch(typeof window === "undefined" ? "" : window.location.search);
    setOpenedKind(null);
    setFormOpen(false);
    setTrailKind("");
  }, [pathname]);

  const screen = screenFrom(pathname, search, openedKind);

  useEffect(() => {
    if (phonePath(pathname) !== "/m/document") return;
    const id = projectIdFrom(search);
    if (!id || documentShell(id)?.kind) return;
    let gone = false;
    void practiceApi.documents
      .get(id)
      .then((doc) => {
        if (!gone && (doc.kind === "invoice" || doc.kind === "quote" || doc.kind === "rfq")) setOpenedKind(doc.kind);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [pathname, search]);

  function close() {
    setFormOpen(false);
    setTrailKind("");
    setError(null);
  }

  function resetFields() {
    setTitle("");
    setReference("");
    setClientId("");
    setStaffId("");
    setLedgerId("");
    setLedgerName("");
    setInvoiceId("");
    setPhone("");
    setEmail("");
    setDate(today());
    setTime(nowTime());
    setBody("");
    setAmount("");
    setKm("");
    setFuelPrice("");
    setLines([blankLine()]);
    setError(null);
  }

  function openForm() {
    if (!screen) return;
    resetFields();
    setTrailKind("");
    setFormOpen(true);
    if (screen.place === "document" || screen.place === "project" || screen.place === "trail") {
      if (clients.length === 0) {
        void practiceApi.parties
          .list("client", false, undefined, 200)
          .then((rows) => setClients(rows.filter((row) => !row.is_archived)))
          .catch(() => setClients([]));
      }
    }
  }

  function chooseTrail(kind: TrailKind) {
    resetFields();
    setTrailKind(kind);
    if (!screen || screen.place !== "trail") return;
    if (kind === "quote" || kind === "invoice" || kind === "rfq") {
      void practiceApi.projects
        .get(screen.projectId)
        .then((project) => {
          if (project.client_id) setClientId(String(project.client_id));
        })
        .catch(() => undefined);
    }
    if (kind === "expense" || kind === "travel") {
      void practiceApi.ledgers
        .list("expense")
        .then((rows) => setLedgers(rows.filter((row) => !row.is_archived)))
        .catch(() => setLedgers([]));
    }
    if (kind === "wage" || kind === "travel") {
      void practiceApi.staff
        .list()
        .then((rows) => setStaff(rows.filter((row) => !row.is_archived)))
        .catch(() => setStaff([]));
    }
    if (kind === "payment") {
      void practiceApi.documents
        .list("invoice", screen.projectId)
        .then((rows) => setInvoices(rows.filter((row) => row.status !== "void")))
        .catch(() => setInvoices([]));
    }
  }

  async function ledgerForSave(): Promise<number | null> {
    if (ledgerId) return Number(ledgerId);
    const name = ledgerName.trim();
    if (!name) return null;
    const created = await practiceApi.ledgers.create({ name, type: "expense" });
    setLedgerId(String(created.id));
    setLedgers((rows) => [...rows, created]);
    return created.id;
  }

  async function saveDocument(kind: DocKind, projectId?: number) {
    const name = title.trim();
    if (!name) {
      setError("Add a title");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const partyId = clientId ? Number(clientId) : undefined;
      const prep = await practiceApi.documents.prepare(kind, { partyId, projectId });
      if (kind === "invoice" && !prep.default_income_ledger_id) {
        setError("Set up a sales ledger on the computer first");
        return;
      }
      const created = await practiceApi.documents.create({
        kind: kind as DocumentKind,
        title: name,
        issued_on: prep.issued_on,
        party_id: partyId ?? null,
        project_id: projectId ?? null,
        income_ledger_id: kind === "invoice" ? prep.default_income_ledger_id : null,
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

  async function saveClient() {
    const name = title.trim();
    if (!name) {
      setError("Add the client name");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await practiceApi.parties.create("client", {
        name,
        trading_name: reference.trim() || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
      });
      setFormOpen(false);
      notifyReload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save this client");
    } finally {
      setBusy(false);
    }
  }

  async function saveTrail() {
    if (!screen || screen.place !== "trail" || !trailKind) return;
    const projectId = screen.projectId;
    if (trailKind === "quote" || trailKind === "invoice" || trailKind === "rfq") {
      await saveDocument(trailKind, projectId);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (trailKind === "note" || trailKind === "meeting") {
        const name = title.trim();
        if (!name) {
          setError(trailKind === "meeting" ? "A meeting needs a title" : "A note needs a title");
          return;
        }
        await practiceApi.projects.addEntry(projectId, {
          entry_type: trailKind,
          title: name,
          body: body.trim() || undefined,
          occurred_on: date || null,
          occurred_time: trailKind === "meeting" ? time || undefined : undefined,
        });
      } else if (trailKind === "payment") {
        const value = Number(amount);
        if (!Number.isFinite(value) || value <= 0) {
          setError("Enter a payment amount greater than zero");
          return;
        }
        const invoice = invoices.find((row) => String(row.id) === invoiceId);
        await practiceApi.projects.addEntry(projectId, {
          entry_type: "payment",
          title: invoice ? `Payment · ${invoice.number}` : "Payment received",
          body: body.trim() || undefined,
          amount: value,
          document_id: invoice?.id ?? null,
          document_ids: invoice ? [invoice.id] : null,
          occurred_on: date || null,
        });
      } else if (trailKind === "expense") {
        const name = title.trim();
        const value = Number(amount);
        if (!name || !Number.isFinite(value) || value <= 0) {
          setError("Expense needs a description and an amount");
          return;
        }
        const ledger = await ledgerForSave();
        if (!ledger) {
          setError("Choose an expense ledger, or type a new one");
          return;
        }
        await practiceApi.expenses.create({
          project_id: projectId,
          ledger_id: ledger,
          description: name,
          amount: value,
          incurred_on: date || null,
        });
      } else if (trailKind === "wage") {
        const value = Number(amount);
        if (!staffId) {
          setError("Choose the staff member");
          return;
        }
        if (!Number.isFinite(value) || value <= 0) {
          setError("Enter a wage amount greater than zero");
          return;
        }
        await practiceApi.wages.create({
          project_id: projectId,
          staff_id: Number(staffId),
          amount: value,
          occurred_on: date || null,
          notes: body.trim() || null,
          kind: "wage",
        });
      } else if (trailKind === "travel") {
        if (!staffId) {
          setError("Choose who travelled");
          return;
        }
        const ledger = await ledgerForSave();
        if (!ledger) {
          setError("Choose a travel ledger, or type a new one");
          return;
        }
        const distance = Number(km || "0");
        const litre = Number(fuelPrice || "0");
        const value = Number(amount || "0");
        if (distance < 0 || litre < 0 || value < 0 || (!(distance > 0) && !(value > 0))) {
          setError("Add the kilometres or the amount");
          return;
        }
        await practiceApi.travels.create({
          project_id: projectId,
          staff_id: Number(staffId),
          ledger_id: ledger,
          km: distance,
          price_per_litre: litre,
          amount: value,
          occurred_on: date || null,
          notes: body.trim() || null,
        });
      } else if (trailKind === "costing") {
        await practiceApi.projects.createCosting(projectId, { occurred_on: date || undefined });
      }
      setFormOpen(false);
      setTrailKind("");
      notifyReload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not add this");
    } finally {
      setBusy(false);
    }
  }

  if (!screen) return null;

  const heading =
    screen.place === "document"
      ? DOC_HEADING[screen.kind]
      : screen.place === "project"
        ? "New project"
        : screen.place === "client"
          ? "New client"
          : trailKind
            ? TRAIL.find((item) => item.type === trailKind)?.label || "Add"
            : "Add to this project";

  const showLines = screen.place === "document" || trailKind === "quote" || trailKind === "invoice" || trailKind === "rfq";
  const showClient =
    screen.place === "document" || screen.place === "project" || trailKind === "quote" || trailKind === "invoice" || trailKind === "rfq";

  return (
    <>
      {formOpen ? (
        <div className="absolute inset-0 z-20 overflow-y-auto bg-background px-4 py-3">
          <form
            className="mx-auto max-w-md space-y-3 pb-24"
            onSubmit={(event) => {
              event.preventDefault();
              if (screen.place === "project") void saveProject();
              else if (screen.place === "client") void saveClient();
              else if (screen.place === "trail") void saveTrail();
              else void saveDocument(screen.kind);
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">{heading}</h2>
              <button
                type="button"
                className="text-sm text-muted-foreground"
                onClick={() => {
                  if (screen.place === "trail" && trailKind) {
                    setTrailKind("");
                    setError(null);
                    return;
                  }
                  close();
                }}
              >
                {screen.place === "trail" && trailKind ? "Back" : "Cancel"}
              </button>
            </div>
            {screen.place === "trail" && !trailKind ? (
              <div className="grid grid-cols-2 gap-2">
                {TRAIL.map((item) => (
                  <Button key={item.type} type="button" variant="outline" className="h-11" onClick={() => chooseTrail(item.type)}>
                    {item.label}
                  </Button>
                ))}
              </div>
            ) : (
              <>
                {trailKind === "costing" ? (
                  <p className="text-sm text-muted-foreground">
                    This adds a costing sheet on this project, the same sheet the computer opens.
                  </p>
                ) : null}
                {trailKind !== "costing" && trailKind !== "payment" && trailKind !== "wage" && trailKind !== "travel" ? (
                  <Input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={
                      screen.place === "project"
                        ? "Project name"
                        : screen.place === "client"
                          ? "Client name"
                          : trailKind === "expense"
                            ? "Description"
                            : "Title"
                    }
                    aria-label={screen.place === "client" ? "Client name" : "Title"}
                  />
                ) : null}
                {screen.place === "project" || screen.place === "client" ? (
                  <Input
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    placeholder={screen.place === "client" ? "Trading name" : "Reference"}
                    aria-label={screen.place === "client" ? "Trading name" : "Reference"}
                  />
                ) : null}
                {screen.place === "client" ? (
                  <>
                    <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Phone" aria-label="Phone" />
                    <Input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email" aria-label="Email" />
                  </>
                ) : null}
                {showClient ? (
                  <select className={fieldClass} value={clientId} aria-label="Client" onChange={(event) => setClientId(event.target.value)}>
                    <option value="">No client</option>
                    {clients.map((client) => (
                      <option key={client.id} value={client.id}>
                        {client.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                {trailKind === "note" || trailKind === "meeting" || trailKind === "payment" || trailKind === "expense" || trailKind === "wage" || trailKind === "travel" || trailKind === "costing" ? (
                  <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Date" />
                ) : null}
                {trailKind === "meeting" ? (
                  <Input type="time" value={time} onChange={(event) => setTime(event.target.value)} aria-label="Time" />
                ) : null}
                {trailKind === "note" || trailKind === "meeting" || trailKind === "payment" || trailKind === "wage" || trailKind === "travel" ? (
                  <textarea
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    placeholder={trailKind === "payment" ? "Note" : "Note"}
                    aria-label="Note"
                    rows={3}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                ) : null}
                {trailKind === "payment" || trailKind === "expense" || trailKind === "wage" || trailKind === "travel" ? (
                  <Input
                    inputMode="decimal"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    placeholder="Amount"
                    aria-label="Amount"
                  />
                ) : null}
                {trailKind === "payment" ? (
                  <select className={fieldClass} value={invoiceId} aria-label="Invoice" onChange={(event) => setInvoiceId(event.target.value)}>
                    <option value="">No invoice</option>
                    {invoices.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.number} {row.title}
                      </option>
                    ))}
                  </select>
                ) : null}
                {trailKind === "wage" || trailKind === "travel" ? (
                  <select className={fieldClass} value={staffId} aria-label="Staff" onChange={(event) => setStaffId(event.target.value)}>
                    <option value="">{staff.length ? "Staff" : "No staff yet"}</option>
                    {staff.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.known_as || person.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                {trailKind === "expense" || trailKind === "travel" ? (
                  <>
                    <select className={fieldClass} value={ledgerId} aria-label="Ledger" onChange={(event) => setLedgerId(event.target.value)}>
                      <option value="">{ledgers.length ? "Ledger" : "No expense ledger yet"}</option>
                      {ledgers.map((ledger) => (
                        <option key={ledger.id} value={ledger.id}>
                          {ledger.name}
                        </option>
                      ))}
                    </select>
                    {!ledgerId ? (
                      <Input
                        value={ledgerName}
                        onChange={(event) => setLedgerName(event.target.value)}
                        placeholder="Or type a new ledger"
                        aria-label="New ledger"
                      />
                    ) : null}
                  </>
                ) : null}
                {trailKind === "travel" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Input inputMode="decimal" value={km} onChange={(event) => setKm(event.target.value)} placeholder="Kilometres" aria-label="Kilometres" />
                    <Input
                      inputMode="decimal"
                      value={fuelPrice}
                      onChange={(event) => setFuelPrice(event.target.value)}
                      placeholder="Price per litre"
                      aria-label="Price per litre"
                    />
                  </div>
                ) : null}
                {showLines
                  ? lines.map((line, index) => (
                      <div key={index} className="grid grid-cols-[1fr_4.5rem_6rem] gap-2">
                        <Input
                          value={line.description}
                          onChange={(event) =>
                            setLines((rows) => rows.map((row, i) => (i === index ? { ...row, description: event.target.value } : row)))
                          }
                          placeholder="Line"
                          aria-label={`Line ${index + 1}`}
                        />
                        <Input
                          inputMode="decimal"
                          value={line.quantity}
                          onChange={(event) =>
                            setLines((rows) => rows.map((row, i) => (i === index ? { ...row, quantity: event.target.value } : row)))
                          }
                          aria-label={`Quantity ${index + 1}`}
                        />
                        <Input
                          inputMode="decimal"
                          value={line.price}
                          onChange={(event) =>
                            setLines((rows) => rows.map((row, i) => (i === index ? { ...row, price: event.target.value } : row)))
                          }
                          placeholder="Price"
                          aria-label={`Price ${index + 1}`}
                        />
                      </div>
                    ))
                  : null}
                {showLines ? (
                  <Button type="button" variant="outline" className="w-full" onClick={() => setLines((rows) => [...rows, blankLine()])}>
                    Add a line
                  </Button>
                ) : null}
                {(trailKind === "wage" || trailKind === "travel") && staff.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Add staff on the computer first, then choose them here.</p>
                ) : null}
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                {screen.place !== "trail" || trailKind ? (
                  <Button type="submit" className="h-11 w-full" disabled={busy}>
                    {busy ? "Saving…" : trailKind === "costing" ? "Add costing sheet" : "Save"}
                  </Button>
                ) : null}
              </>
            )}
          </form>
        </div>
      ) : null}
      <button
        type="button"
        aria-label={formOpen ? "Close" : heading}
        className="absolute bottom-4 left-1/2 z-30 flex h-16 w-16 -translate-x-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_8px_24px_hsl(var(--neon-violet)/0.45)]"
        onClick={() => (formOpen ? close() : openForm())}
      >
        <Plus className={`h-8 w-8 ${formOpen ? "rotate-45" : ""}`} strokeWidth={2.4} />
      </button>
    </>
  );
}

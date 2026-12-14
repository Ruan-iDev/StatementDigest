"use client";

import { useEffect, useState } from "react";
import { practiceApi } from "@/modules/practice/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Modal } from "@/components/ui/modal";
import type { PartyKind, PartyType, PartyWrite, PracticeParty } from "@/modules/practice/lib/types";

export type PartyLogoChange = {
  file: File | null;
  remove: boolean;
};

type Props = {
  open: boolean;
  kind: PartyKind;
  initial?: PracticeParty | null;
  onClose: () => void;
  onSave: (body: PartyWrite, logo?: PartyLogoChange) => Promise<void>;
};

const empty: PartyWrite = {
  name: "",
  party_type: "individual",
  trading_name: "",
  contact_name: "",
  email: "",
  phone: "",
  address_line1: "",
  address_line2: "",
  city: "",
  postal_code: "",
  country: "South Africa",
  vat_number: "",
  business_registration_number: "",
  notes: "",
  invoice_prefix_override: false,
  invoice_prefix: "",
};

function invoicePrefixPreview(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z][A-Z0-9]{0,11}$/.test(cleaned)) return "";
  return `${cleaned}-1`;
}

export function PartyFormModal({ open, kind, initial, onClose, onSave }: Props) {
  const noun = kind === "client" ? "client" : "supplier";
  const [form, setForm] = useState<PartyWrite>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initial) {
      setForm({
        name: initial.name,
        party_type: (initial.party_type as PartyType) || "individual",
        trading_name: initial.trading_name || "",
        contact_name: initial.contact_name || "",
        email: initial.email || "",
        phone: initial.phone || "",
        address_line1: initial.address_line1 || "",
        address_line2: initial.address_line2 || "",
        city: initial.city || "",
        postal_code: initial.postal_code || "",
        country: initial.country || "South Africa",
        vat_number: initial.vat_number || "",
        business_registration_number: initial.business_registration_number || "",
        notes: initial.notes || "",
        invoice_prefix_override: Boolean(initial.invoice_prefix_override),
        invoice_prefix: initial.invoice_prefix || "",
      });
    } else {
      setForm(empty);
    }
    setLogoFile(null);
    setRemoveLogo(false);
    setPreview(null);
    setError(null);
    if (open && kind === "supplier" && initial?.has_logo) {
      let live = true;
      practiceApi.parties.logoObjectUrl(initial.id).then((url) => {
        if (live) setPreview(url);
      });
      return () => {
        live = false;
      };
    }
  }, [open, initial, kind]);

  function set<K extends keyof PartyWrite>(key: K, value: PartyWrite[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function save() {
    if (!form.name?.trim()) return;
    setBusy(true);
    try {
      setError(null);
      const clean = { ...form, name: form.name.trim() };
      if (kind === "client") {
        const preview = invoicePrefixPreview(clean.invoice_prefix || "");
        if (clean.invoice_prefix_override && !preview) {
          setError("Enter an invoice prefix of letters and numbers, for example SITE.");
          setBusy(false);
          return;
        }
        clean.invoice_prefix_override = Boolean(clean.invoice_prefix_override);
        clean.invoice_prefix = preview ? preview.slice(0, -2) : "";
      } else {
        delete clean.invoice_prefix_override;
        delete clean.invoice_prefix;
      }
      await onSave(
        clean,
        kind === "supplier" ? { file: logoFile, remove: removeLogo && !logoFile } : undefined
      );
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  const isBiz = form.party_type === "business";

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeOnOutside={false}
      title={initial ? `Edit ${noun}` : `New ${noun}`}
      description="These details pull through to quotes and invoices."
      className="max-w-2xl"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {kind === "supplier" && (
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-white">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="" className="h-full w-full object-contain" />
              ) : (
                <span className="text-[10px] text-muted-foreground">Logo</span>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label>Logo</Label>
              <Input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setLogoFile(file);
                  setRemoveLogo(false);
                  if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
                  setPreview(URL.createObjectURL(file));
                }}
              />
              <p className="text-[11px] text-muted-foreground">
                Shown to the left of the name in the Suppliers library. PNG, JPG or WEBP, up to 3 MB.
              </p>
              {(preview || initial?.has_logo) && !removeLogo && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setLogoFile(null);
                    setRemoveLogo(true);
                    if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
                    setPreview(null);
                  }}
                >
                  Remove logo
                </Button>
              )}
            </div>
          </div>
        )}
        {kind === "client" && (
          <div className="sm:col-span-2 rounded-lg border border-[hsl(var(--neon-amber)/0.45)] px-3 py-3">
            <label className="flex cursor-pointer items-start gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[hsl(var(--neon-amber))]"
                checked={Boolean(form.invoice_prefix_override)}
                onChange={(e) => set("invoice_prefix_override", e.target.checked)}
              />
              <span>Override default Invoice Numbers With Custom Labels (This Client Only)</span>
            </label>
            {form.invoice_prefix_override && (
              <div className="mt-3 max-w-sm space-y-1.5 pl-6">
                <Label htmlFor="client-invoice-prefix">Invoice Prefix</Label>
                <Input
                  id="client-invoice-prefix"
                  value={form.invoice_prefix || ""}
                  maxLength={20}
                  className="font-mono uppercase"
                  placeholder="SITE"
                  onChange={(e) => set("invoice_prefix", e.target.value.toUpperCase())}
                />
                <p className="text-[11px] leading-snug text-muted-foreground">
                  {invoicePrefixPreview(form.invoice_prefix || "")
                    ? `A new invoice is numbered ${invoicePrefixPreview(form.invoice_prefix || "")}, then the next number. Invoices already issued keep their numbers. Save changes to turn this on.`
                    : "Use letters and numbers, for example SITE. The first new invoice is then SITE-1."}
                </p>
              </div>
            )}
          </div>
        )}
        <div className="space-y-1.5">
          <Label>Type</Label>
          <Select
            value={String(form.party_type || "individual")}
            onChange={(e) => set("party_type", e.target.value as PartyType)}
          >
            <option value="individual">Individual</option>
            <option value="business">Business</option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Name</Label>
          <Input value={form.name} onChange={(e) => set("name", e.target.value)} />
        </div>
        {isBiz && (
          <div className="space-y-1.5">
            <Label>Trading as (t/a)</Label>
            <Input
              value={form.trading_name || ""}
              onChange={(e) => set("trading_name", e.target.value)}
            />
          </div>
        )}
        <div className="space-y-1.5">
          <Label>Contact person</Label>
          <Input
            value={form.contact_name || ""}
            onChange={(e) => set("contact_name", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Email</Label>
          <Input type="email" value={form.email || ""} onChange={(e) => set("email", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Phone</Label>
          <Input value={form.phone || ""} onChange={(e) => set("phone", e.target.value)} />
        </div>
        <div className="sm:col-span-2 space-y-1.5">
          <Label>Address</Label>
          <Input
            value={form.address_line1 || ""}
            onChange={(e) => set("address_line1", e.target.value)}
            placeholder="Street"
          />
        </div>
        <div className="sm:col-span-2 space-y-1.5">
          <Input
            value={form.address_line2 || ""}
            onChange={(e) => set("address_line2", e.target.value)}
            placeholder="Suburb / extra line"
          />
        </div>
        <div className="space-y-1.5">
          <Label>City</Label>
          <Input value={form.city || ""} onChange={(e) => set("city", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Postal code</Label>
          <Input value={form.postal_code || ""} onChange={(e) => set("postal_code", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Country</Label>
          <Input value={form.country || ""} onChange={(e) => set("country", e.target.value)} />
        </div>
        {isBiz && (
          <>
            <div className="space-y-1.5">
              <Label>Registration number</Label>
              <Input
                value={form.business_registration_number || ""}
                onChange={(e) => set("business_registration_number", e.target.value)}
                placeholder="CIPC / company reg"
              />
            </div>
            <div className="space-y-1.5">
              <Label>VAT number</Label>
              <Input value={form.vat_number || ""} onChange={(e) => set("vat_number", e.target.value)} />
            </div>
          </>
        )}
        <div className="sm:col-span-2 space-y-1.5">
          <Label>Notes</Label>
          <textarea
            value={form.notes || ""}
            onChange={(e) => set("notes", e.target.value)}
            rows={2}
            className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        {error && <p className="sm:col-span-2 text-sm text-destructive">{error}</p>}
        <div className="sm:col-span-2 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={busy || !form.name?.trim()}>
            {initial ? "Save changes" : `Add ${noun}`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

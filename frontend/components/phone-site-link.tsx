"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { mobileApi } from "@/modules/mobile/api";

const PHONE_SITE = "https://flow-phone-books.fly.dev/m/";

export function PhoneSiteLink({ ready }: { ready: boolean }) {
  const [code, setCode] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linked, setLinked] = useState<{ business_code: string; business_name: string } | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const row = await mobileApi.publishHost(code.trim(), businessName.trim());
      setLinked(row);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not link this computer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-2">
      <CardHeader>
        <CardTitle>Phone site</CardTitle>
        <CardDescription>
          On his phone, open {PHONE_SITE} and choose Link a computer. Enter the code here before he leaves.
          His database stays on the phone site. The phone keeps only his Flow sign-in.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {linked ? (
          <p className="text-sm">
            Linked {linked.business_name}. Business code <span className="font-mono">{linked.business_code}</span>.
            He signs in with that code, his username, and his password, then he can leave.
          </p>
        ) : (
          <form onSubmit={(event) => void submit(event)} className="space-y-3">
            <Input
              value={businessName}
              onChange={(event) => setBusinessName(event.target.value)}
              placeholder="Business name"
              aria-label="Business name"
            />
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="Code from the phone"
              aria-label="Code from the phone"
              autoCapitalize="characters"
            />
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            {!ready ? (
              <p className="text-sm text-muted-foreground">Link Supabase on this computer first.</p>
            ) : null}
            <Button type="submit" disabled={busy || !ready || code.trim().length < 6 || businessName.trim().length === 0}>
              {busy ? "Linking…" : "Link this computer"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

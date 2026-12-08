"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Clock, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Spinner, VerifiedMark } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, get, post } from "@/lib/api";
import type { VerificationCategory, VerificationStatus } from "@/lib/types";

export const CATEGORY_LABELS: Record<VerificationCategory, string> = {
  creator: "Creator",
  public_figure: "Public figure",
  business: "Business / brand",
  organization: "Organization",
  journalist: "Journalist / media",
  other: "Other",
};

/** Settings → Profile: apply for the verification badge, or see where your request stands. */
export function VerificationSection({ displayName }: { displayName: string }) {
  const qc = useQueryClient();
  const { data: s, isLoading, isError } = useQuery({ queryKey: ["verification"], queryFn: () => get<VerificationStatus>("/account/verification"), retry: false });
  const [open, setOpen] = useState(false);
  const [fullName, setFullName] = useState(displayName);
  const [category, setCategory] = useState<VerificationCategory>("creator");
  const [reason, setReason] = useState("");
  const [links, setLinks] = useState<string[]>([""]);

  const apply = useMutation({
    mutationFn: () => post("/account/verification", { fullName, category, reason, links: links.map((l) => l.trim()).filter(Boolean) }),
    onSuccess: () => {
      toast.success("Request sent — we'll let you know");
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ["verification"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const req = s?.request;
  if (isError) return null; // API without verification requests yet
  return (
    <div className="rounded-2xl border bg-card p-5">
      <h2 className="flex items-center gap-1.5 font-semibold">Verification badge <VerifiedMark /></h2>
      <p className="mb-4 text-sm text-muted-foreground">
        The badge shows people that a notable account is authentic. Apply and our team will review it.
      </p>

      {isLoading || !s ? (
        <Spinner />
      ) : s.isVerified ? (
        <p className="flex items-center gap-2 text-sm font-medium text-identity"><BadgeCheck className="size-5" /> Your account is verified.</p>
      ) : req?.status === "pending" ? (
        <p className="flex items-center gap-2 text-sm"><Clock className="size-4 text-warning" /> Your request is being reviewed. We&apos;ll notify you.</p>
      ) : (
        <div className="space-y-3 text-sm">
          {req?.status === "rejected" && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-3">
              <p className="font-medium">Your last request wasn&apos;t approved.</p>
              {req.adminNote && <p className="mt-1 text-muted-foreground">{req.adminNote}</p>}
              {s.nextApplyAt && <p className="mt-1 text-muted-foreground">You can apply again after {new Date(s.nextApplyAt).toLocaleDateString()}.</p>}
            </div>
          )}
          {!s.emailVerified && <p className="text-warning">Verify your email address first to apply.</p>}
          {!open ? (
            <Button variant="outline" disabled={!s.canApply} onClick={() => setOpen(true)}><BadgeCheck /> Apply for verification</Button>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => { e.preventDefault(); apply.mutate(); }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="v-name">Full name or official name</Label>
                <Input id="v-name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={100} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="v-cat">Category</Label>
                <select
                  id="v-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as VerificationCategory)}
                  className="h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                >
                  {Object.entries(CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="v-why">Why should this account be verified?</Label>
                <Textarea id="v-why" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1500} rows={4} placeholder="Who you are, what you do, why people look for you (at least 20 characters)" />
                <p className={`text-right text-xs ${reason.trim().length >= 20 ? "text-muted-foreground" : "text-destructive"}`}>
                  {reason.trim().length >= 20 ? `${reason.trim().length}/1500` : `At least 20 characters (${20 - reason.trim().length} more)`}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Links that show who you are (optional)</Label>
                {links.map((l, i) => (
                  <div key={i} className="flex gap-2">
                    <Input value={l} type="url" placeholder="https://" onChange={(e) => setLinks((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))} />
                    {links.length > 1 && <Button type="button" variant="ghost" size="icon" onClick={() => setLinks((xs) => xs.filter((_, j) => j !== i))} aria-label="Remove link"><X /></Button>}
                  </div>
                ))}
                {links.length < 5 && <Button type="button" variant="ghost" size="sm" onClick={() => setLinks((xs) => [...xs, ""])}><Plus /> Add link</Button>}
              </div>
              <div className="flex gap-2">
                <Button disabled={apply.isPending || reason.trim().length < 20 || fullName.trim().length < 2}>{apply.isPending && <Spinner />} Send request</Button>
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

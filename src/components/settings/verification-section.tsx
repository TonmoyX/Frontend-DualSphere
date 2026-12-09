"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Clock, IdCard, Lock, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Spinner, VerifiedMark } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, get, post } from "@/lib/api";
import type { VerificationCategory, VerificationDocumentType, VerificationStatus } from "@/lib/types";

export const CATEGORY_LABELS: Record<VerificationCategory, string> = {
  creator: "Creator",
  public_figure: "Public figure",
  business: "Business / brand",
  organization: "Organization",
  journalist: "Journalist / media",
  other: "Other",
};

const DOC_SLOTS: Record<VerificationDocumentType, { key: string; label: string }[]> = {
  passport: [{ key: "passport", label: "Passport photo page" }],
  national_id: [{ key: "front", label: "Front side" }, { key: "back", label: "Back side" }],
};
const DOC_MAX_MB = 8;

/** Phone photos are huge: scale to ≤2000px and re-encode as JPEG (also drops EXIF / GPS). */
async function shrinkPhoto(file: File): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Choose a JPG, PNG or WebP photo");
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.88));
    if (blob) return blob;
  } catch { /* fall back to the original */ }
  return file;
}

/** One ID photo slot: pick → preview. The file is only uploaded when the form is sent. */
function DocSlot({ label, file, onPick }: { label: string; file: Blob | null; onPick: (f: Blob | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return (
    <div className="flex-1">
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            const small = await shrinkPhoto(f);
            if (small.size > DOC_MAX_MB * 1024 * 1024) throw new Error(`The photo must be under ${DOC_MAX_MB} MB`);
            onPick(small);
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="relative flex aspect-[1.58] w-full items-center justify-center overflow-hidden rounded-lg border border-dashed bg-muted/40 text-xs text-muted-foreground hover:bg-muted"
      >
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- local blob preview
          <img src={url} alt={label} className="absolute inset-0 size-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1"><IdCard className="size-6" /> Add photo</span>
        )}
      </button>
      <div className="mt-1 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        {file && <button type="button" className="text-destructive hover:underline" onClick={() => onPick(null)}>Remove</button>}
      </div>
    </div>
  );
}

/** Settings → Profile: apply for the verification badge, or see where your request stands. */
export function VerificationSection({ displayName }: { displayName: string }) {
  const qc = useQueryClient();
  const { data: s, isLoading, isError } = useQuery({ queryKey: ["verification"], queryFn: () => get<VerificationStatus>("/account/verification"), retry: false });
  const [open, setOpen] = useState(false);
  const [fullName, setFullName] = useState(displayName);
  const [category, setCategory] = useState<VerificationCategory>("creator");
  const [reason, setReason] = useState("");
  const [links, setLinks] = useState<string[]>([""]);
  const [docType, setDocType] = useState<VerificationDocumentType>("national_id");
  const [docs, setDocs] = useState<Record<string, Blob | null>>({});
  const slots = DOC_SLOTS[docType];
  const docsReady = slots.every((sl) => docs[sl.key]);

  const apply = useMutation({
    mutationFn: async () => {
      // Each ID photo goes up on its own (stored encrypted, only staff can open it), then the request references them.
      const documentIds: string[] = [];
      for (const sl of slots) documentIds.push((await post<{ id: string }>("/account/verification/documents", docs[sl.key]!)).id);
      return post("/account/verification", { fullName, category, reason, links: links.map((l) => l.trim()).filter(Boolean), documentType: docType, documentIds });
    },
    onSuccess: () => {
      toast.success("Request sent — we'll let you know");
      setOpen(false);
      setDocs({});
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
          {!s.emailVerified && s.emailRequired !== false && <p className="text-warning">Verify your email address first to apply.</p>}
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
              <div className="space-y-2 rounded-lg border p-3">
                <Label htmlFor="v-doc">ID document (required)</Label>
                <select
                  id="v-doc"
                  value={docType}
                  onChange={(e) => { setDocType(e.target.value as VerificationDocumentType); setDocs({}); }}
                  className="h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                >
                  <option value="national_id">National ID card (NID)</option>
                  <option value="passport">Passport</option>
                </select>
                <div className="flex gap-3">
                  {slots.map((sl) => (
                    <DocSlot key={sl.key} label={sl.label} file={docs[sl.key] ?? null} onPick={(f) => setDocs((d) => ({ ...d, [sl.key]: f }))} />
                  ))}
                </div>
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <Lock className="mt-0.5 size-3.5 shrink-0" />
                  The name must match the one above. Photos are stored encrypted, seen only by our review team, and deleted once your request is reviewed.
                </p>
              </div>
              <div className="flex gap-2">
                <Button disabled={apply.isPending || reason.trim().length < 20 || fullName.trim().length < 2 || !docsReady}>{apply.isPending && <Spinner />} Send request</Button>
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

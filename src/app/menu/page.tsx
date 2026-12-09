"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/common/bits";
import { AccountMenuPanels } from "@/components/layout/account-menu";
import { ReportProblemDialog } from "@/components/layout/report-problem";
import { useAuth } from "@/providers/auth-provider";

/** Menu page — the phone "You" tab (same as the Android app's Menu tab): the account menu as a page. */
export default function MenuPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [reporting, setReporting] = useState(false);
  useEffect(() => { if (!loading && !user) router.replace("/login?next=/menu"); }, [loading, user, router]);
  if (!user) return <div className="grid min-h-[50vh] place-items-center"><Spinner className="size-6" /></div>;
  return (
    <div className="mx-auto max-w-xl px-3 pt-3 pb-6">
      <h1 className="px-1 pb-3 font-sans text-2xl font-extrabold tracking-normal">Menu</h1>
      <div className="rounded-2xl border bg-card p-2">
        <AccountMenuPanels onReport={() => setReporting(true)} />
      </div>
      <ReportProblemDialog open={reporting} onOpenChange={setReporting} />
    </div>
  );
}

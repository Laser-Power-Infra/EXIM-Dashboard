"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext } from "react";

/**
 * Anyone can read the dashboard; only a signed-in person can change anything. The root layout
 * (AppChrome) says which via this context. proxy.ts is what actually refuses changes from people
 * who are not signed in; this only hides the controls they could not use.
 */
const CanEditContext = createContext(false);

export function CanEditProvider({ value, children }: { value: boolean; children: React.ReactNode }) {
  return <CanEditContext.Provider value={value}>{children}</CanEditContext.Provider>;
}

export function useCanEdit(): boolean {
  return useContext(CanEditContext);
}

/** Shows its forms either way, but greys out every field and button in them when signed out. */
export function EditFieldset({ children }: { children: React.ReactNode }) {
  const canEdit = useCanEdit();
  return (
    <fieldset disabled={!canEdit} className="contents" title={canEdit ? undefined : "Sign in to make changes"}>
      {children}
    </fieldset>
  );
}

/** The children for a signed-in person; otherwise a "Sign in to edit" note (or nothing, `quiet`). */
export function EditOnly({ children, quiet = false }: { children: React.ReactNode; quiet?: boolean }) {
  const canEdit = useCanEdit();
  const pathname = usePathname();
  if (canEdit) return <>{children}</>;
  if (quiet) return null;
  return (
    <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
      View only.{" "}
      <Link
        href={`/login${pathname && pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : ""}`}
        className="font-medium text-blue-700 hover:underline"
      >
        Sign in
      </Link>{" "}
      to make changes.
    </p>
  );
}

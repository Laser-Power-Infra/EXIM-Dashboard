import { can, currentUser, ForbiddenError, type CurrentUser } from "@/lib/v2/roles";

/** Who may do what on the masters and admin pages. */
export interface MasterAccess {
  user: CurrentUser;
  signedIn: boolean;
  /** Anyone signed in. */
  canView: boolean;
  /** editMasters: approver or admin. */
  canEdit: boolean;
  /** manageUsers: admin. */
  canManageUsers: boolean;
  /** Audit log: admin or approver. */
  canSeeAudit: boolean;
}

export async function masterAccess(): Promise<MasterAccess> {
  const user = await currentUser();
  const signedIn = !!user.email;
  return {
    user,
    signedIn,
    canView: can(user, "view"),
    canEdit: can(user, "editMasters"),
    canManageUsers: can(user, "manageUsers"),
    canSeeAudit: signedIn && (user.roles.includes("admin") || user.roles.includes("approver")),
  };
}

/** For route handlers: throws ForbiddenError (403 via errorResponse) unless signed in. */
export async function requireSignedIn(): Promise<CurrentUser & { email: string }> {
  const user = await currentUser();
  if (!can(user, "view") || !user.email) throw new ForbiddenError("view");
  return user as CurrentUser & { email: string };
}

/** For the audit log: admin or approver. */
export async function requireAuditAccess(): Promise<CurrentUser & { email: string }> {
  const a = await masterAccess();
  if (!a.canSeeAudit || !a.user.email) throw new ForbiddenError("approve");
  return a.user as CurrentUser & { email: string };
}

import { can, currentUser, type CurrentUser } from "@/lib/v2/roles";

/**
 * Control rule (Section 5): consultant and CE fees, payments and BRC write-offs are visible only to
 * Finance and Approver (and Admin). Use it to leave fee columns out of pages, APIs and exports.
 * Pass `user` when you already have it, to skip a second lookup.
 */
export async function canSeeFees(user?: CurrentUser): Promise<boolean> {
  return can(user ?? (await currentUser()), "seeFees");
}

import Link from "next/link";
import { GoogleButton } from "@/components/google-button";

const MESSAGES: Record<string, string> = {
  invalid: "That email address does not look right. Check it and try again.",
  short: "The password must be at least 8 characters.",
  mismatch: "The two passwords do not match.",
  domain: "Sign up is only open to company email addresses.",
  exists: "An account with that email already exists. Sign in instead.",
};

const input =
  "h-9 rounded-md border border-slate-300 px-2.5 font-normal outline-none focus:border-blue-500";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form
        action="/api/signup"
        method="post"
        className="flex w-full max-w-sm flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <div>
          <h1 className="text-lg font-semibold">EXIM Dashboard</h1>
          <p className="text-sm text-slate-500">Laser, GMD and Dailmer import and export records.</p>
        </div>
        <div className="grid grid-cols-2 rounded-md bg-slate-100 p-1 text-sm font-medium">
          <Link href="/login" className="rounded px-3 py-1.5 text-center text-slate-600 hover:text-slate-900">
            Sign in
          </Link>
          <span className="rounded bg-white px-3 py-1.5 text-center shadow-sm">Sign up</span>
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
            {MESSAGES[error] ?? "Could not create the account. Try again."}
          </p>
        )}
        <GoogleButton />
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name
          <input name="name" type="text" required autoComplete="name" className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Email
          <input name="email" type="email" required autoComplete="username" className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Password
          <input name="password" type="password" required minLength={8} autoComplete="new-password" className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Confirm password
          <input name="confirm" type="password" required minLength={8} autoComplete="new-password" className={input} />
        </label>
        <button type="submit" className="h-9 rounded-md bg-blue-700 text-sm font-medium text-white hover:bg-blue-800">
          Create account
        </button>
        <p className="text-center text-sm text-slate-500">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-blue-700 hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </main>
  );
}

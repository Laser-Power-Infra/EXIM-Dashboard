import Link from "next/link";
import { GoogleButton } from "@/components/google-button";

const MESSAGES: Record<string, string> = {
  google: "Google sign-in did not finish. Try again.",
  google_cancel: "Google sign-in was cancelled.",
  google_unverified: "That Google account has no verified email address.",
  google_domain: "Only company Google accounts can sign in.",
  google_off: "Google sign-in is not set up yet. Use your email and password.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form
        action="/api/login"
        method="post"
        className="flex w-full max-w-sm flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <div>
          <h1 className="text-lg font-semibold">EXIM Dashboard</h1>
          <p className="text-sm text-slate-500">Laser, GMD and Dailmer import and export records.</p>
        </div>
        <div className="grid grid-cols-2 rounded-md bg-slate-100 p-1 text-sm font-medium">
          <span className="rounded bg-white px-3 py-1.5 text-center shadow-sm">Sign in</span>
          <Link href="/signup" className="rounded px-3 py-1.5 text-center text-slate-600 hover:text-slate-900">
            Sign up
          </Link>
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
            {MESSAGES[error] ?? "That email and password do not match. Check both and try again."}
          </p>
        )}
        <GoogleButton next={next} />
        <input type="hidden" name="next" value={next ?? "/"} />
        <label className="flex flex-col gap-1 text-sm font-medium">
          Email
          <input
            name="email"
            type="email"
            required
            autoComplete="username"
            className="h-9 rounded-md border border-slate-300 px-2.5 font-normal outline-none focus:border-blue-500"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Password
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            className="h-9 rounded-md border border-slate-300 px-2.5 font-normal outline-none focus:border-blue-500"
          />
        </label>
        <button
          type="submit"
          className="h-9 rounded-md bg-blue-700 text-sm font-medium text-white hover:bg-blue-800"
        >
          Sign in
        </button>
        <p className="text-center text-sm text-slate-500">
          New here?{" "}
          <Link href="/signup" className="font-medium text-blue-700 hover:underline">
            Create an account
          </Link>
        </p>
      </form>
    </main>
  );
}

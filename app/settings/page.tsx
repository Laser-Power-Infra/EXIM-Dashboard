import { Shell } from "@/components/shell";
import { EditFieldset } from "@/components/can-edit";
import { getCompanies } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { saved, error } = await searchParams;
  const companies = await getCompanies();

  return (
    <Shell active="settings">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Companies and IEC</h1>
        <p className="text-sm text-slate-500">
          Every record carries one of these companies. The IEC here is the one shown with it.
        </p>
      </div>
      <div className="flex max-w-3xl flex-col gap-3">
        <EditFieldset>
        {companies.map((c) => (
          <form
            key={c.code}
            action="/api/company"
            method="post"
            className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4"
          >
            <input type="hidden" name="code" value={c.code} />
            <div className="w-20 pb-2 text-sm font-semibold">{c.code}</div>
            <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
              Company name
              <input
                name="name"
                defaultValue={c.name}
                required
                className="h-9 rounded-md border border-slate-300 px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500"
              />
            </label>
            <label className="flex w-40 flex-col gap-1 text-xs font-medium text-slate-600">
              IEC (10 characters)
              <input
                name="iec"
                defaultValue={c.iec}
                maxLength={10}
                className="h-9 rounded-md border border-slate-300 px-2.5 font-mono text-sm font-normal text-slate-900 outline-none focus:border-blue-500"
              />
            </label>
            <button
              type="submit"
              className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800"
            >
              Save
            </button>
            {saved === c.code && (
              <span role="status" className="pb-2 text-sm text-green-700">
                Saved
              </span>
            )}
            {error === c.code && (
              <span role="alert" className="pb-2 text-sm text-red-700">
                Not saved. The name is required and an IEC is 10 letters or digits.
              </span>
            )}
          </form>
        ))}
        </EditFieldset>
      </div>
    </Shell>
  );
}

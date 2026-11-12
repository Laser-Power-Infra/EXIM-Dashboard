import Link from "next/link";
import { APPLICATION_FOLDER_KEY, getDocuments, getSetting } from "@/lib/documents";
import type { KeyKind } from "@/lib/tabs";

/** The Drive documents recorded for one licence, ARN, bill of entry or shipping bill. */
export async function LinkedDocuments({ kind, value }: { kind: KeyKind; value: string }) {
  const [documents, parentFolder] = await Promise.all([
    getDocuments(kind, value),
    // Only applications are filed in the APPLICATION NUMBER folder.
    kind === "licence" || kind === "arn" ? getSetting(APPLICATION_FOLDER_KEY) : "",
  ]);

  return (
    <section
      aria-label="Documents"
      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
    >
      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
        Documents{documents.length > 0 ? ` (${documents.length})` : ""}
      </h2>
      {documents.length === 0 ? (
        <p className="mt-1 text-slate-600">
          No document link is recorded for this number yet.
          {parentFolder && (
            <>
              {" "}
              <a
                href={parentFolder}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-700 hover:underline"
              >
                Open the APPLICATION NUMBER folder
              </a>
            </>
          )}
        </p>
      ) : (
        <ul className="mt-1 flex max-h-40 flex-col gap-1 overflow-y-auto">
          {documents.map((d) => (
            <li key={d.url} className="flex flex-wrap items-baseline gap-x-2">
              <a
                href={d.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-blue-700 hover:underline"
              >
                {d.label}
              </a>
              <span className="text-xs text-slate-500">
                from{" "}
                <Link href={`/t/${d.sourceTab}`} className="hover:underline">
                  {d.source}
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

import { NextResponse } from "next/server";
import { siteUrl } from "@/lib/site-url";
import { FetchInputError, saveNominee } from "@/lib/fetch/ingest";

/** Saves the nominated person of a company and portal from the /fetch page. */
export async function POST(request: Request) {
  const form = await request.formData();
  const back = siteUrl(request, "/fetch");
  const card = `${String(form.get("company") ?? "")}:${String(form.get("portal") ?? "")}`;
  try {
    await saveNominee({
      portal: form.get("portal"),
      company: form.get("company"),
      person: form.get("person"),
      contact: form.get("contact"),
    });
    back.searchParams.set("saved", card);
  } catch (err) {
    if (!(err instanceof FetchInputError)) throw err;
    back.searchParams.set("error", card);
  }
  return NextResponse.redirect(back, 303);
}

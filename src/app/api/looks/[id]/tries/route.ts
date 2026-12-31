import { getCurrentUser } from "@/lib/auth";
import { postTry } from "@/lib/tries";

// Posts a Try of a look (lib/tries.ts): the photo, as the page prepared it (a JPEG of at most 1600 pixels, with nothing
// hidden in it), the note and whether comments are off, as a form. Signed in on the website only.
export async function POST(req: Request, ctx: RouteContext<"/api/looks/[id]/tries">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Please log in again, then post your Try." }, { status: 401 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "That didn’t send. Try again." }, { status: 400 });
  }
  const photo = form.get("photo");
  const done = await postTry(
    user,
    id,
    photo instanceof File ? photo : null,
    String(form.get("note") ?? ""),
    form.get("commentsOff") === "yes",
  );
  if ("error" in done) return Response.json({ error: done.error }, { status: done.status });
  return Response.json({ ok: true, id: done.id });
}

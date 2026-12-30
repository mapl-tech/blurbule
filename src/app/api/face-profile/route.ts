import { getCurrentUser } from "@/lib/auth";
import { saveFaceProfile } from "@/lib/face-save";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Please log in first." }, { status: 401 });
  const { body, status } = await saveFaceProfile(user, await req.formData());
  return Response.json(body, { status });
}

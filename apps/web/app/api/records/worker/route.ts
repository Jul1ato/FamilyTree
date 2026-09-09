import { z } from "zod";
import { verifyDelivery } from "@/lib/records/research/runtime";
import { runResearchStep } from "@/lib/records/research/engine";
// Two bounded 35-second provider attempts plus archive I/O fit below the
// 180-second database lease. Fluid compute supports this on the current plan.
export const maxDuration = 120;
export async function POST(req: Request) {
  const body = await req.text();
  if (
    body.length > 2000 ||
    !(await verifyDelivery(body, req.headers.get("upstash-signature") ?? ""))
  )
    return new Response("Unauthorized", { status: 401 });
  let input;
  try {
    input = z
      .object({ jobId: z.string().uuid(), generation: z.number().int().min(0) })
      .parse(JSON.parse(body));
  } catch {
    return new Response("Invalid delivery", { status: 400 });
  }
  await runResearchStep(input.jobId, input.generation);
  return Response.json({ ok: true });
}

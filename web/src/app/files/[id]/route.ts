import { currentCookieHeader, readOnlyContext } from "@/lib/auth/server";
import { validateUuid } from "@/lib/messaging/validation";

const answer = (status: number, body: object = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * A one-minute link to an encrypted photo or voice note. The API decides who
 * gets one. A route and not a server action: those run one at a time, and a
 * chat opens many photos at once.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const context = await readOnlyContext();
  const cookie = await currentCookieHeader();
  if (validateUuid(id, "file ID") || !context.ok || cookie === null) return answer(404);
  try {
    const { data, response } = await context.client.GET("/v1/files/{fileId}", {
      headers: { cookie },
      params: { path: { fileId: id } },
    });
    return response.status === 200 && data ? answer(200, { url: data.url }) : answer(response.status === 404 ? 404 : 503);
  } catch {
    return answer(502);
  }
}

import { currentCookieHeader, readOnlyContext } from "@/lib/auth/server";

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Serves an uploaded picture. The API decides who may see it. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const context = await readOnlyContext();
  const cookie = await currentCookieHeader();
  if (!ID.test(id) || !context.ok || cookie === null) {
    return new Response(null, { status: 404 });
  }
  try {
    const { data, response } = await context.client.GET("/v1/avatars/{id}", {
      headers: { cookie },
      params: { path: { id } },
      parseAs: "arrayBuffer",
    });
    if (response.status !== 200 || !data) {
      return new Response(null, { status: 404 });
    }
    return new Response(data as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}

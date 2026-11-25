import { connection } from "next/server";
import { assetLinks } from "../../../lib/assetlinks";

// connection() keeps this dynamic, so the Android settings are read from the environment on every request.
export async function GET() {
  await connection();
  const statements = assetLinks(process.env);
  if (!statements) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  return Response.json(statements, { headers: { "cache-control": "public, max-age=3600" } });
}

import { connection } from "next/server";
import { securityTxt } from "../../../lib/security-txt";

export async function GET() {
  await connection();
  const body = securityTxt(process.env, new Date());
  if (!body) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}

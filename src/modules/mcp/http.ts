import "server-only";
import { NextResponse } from "next/server";
import { companyForToken, handleRpc, type RpcReq } from "./server";

/** MCP isteğini işler: tek mesaj veya batch; bildirimlere 202 döner. */
export async function mcpPost(req: Request, token: string | null) {
  const companyId = await companyForToken(token);
  if (!companyId) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Geçersiz anahtar" } }, { status: 401 });
  let body: RpcReq | RpcReq[];
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const list = Array.isArray(body) ? body : [body];
  const requests = list.filter((m) => m && m.id !== undefined && m.id !== null);
  if (!requests.length) return new NextResponse(null, { status: 202 });
  const results = await Promise.all(requests.map((m) => handleRpc(companyId, m)));
  return NextResponse.json(Array.isArray(body) ? results : results[0]);
}

export function mcpGet() {
  return new NextResponse("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}

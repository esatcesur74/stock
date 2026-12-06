import type { NextRequest } from "next/server";
import { mcpGet, mcpPost } from "@/modules/mcp/http";

/** MCP sunucusu: Authorization: Bearer <anahtar> */
export async function POST(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  return mcpPost(req, token);
}

export const GET = mcpGet;

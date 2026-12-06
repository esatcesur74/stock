import type { NextRequest } from "next/server";
import { mcpGet, mcpPost } from "@/modules/mcp/http";

/** MCP sunucusu, anahtar adreste (başlık eklenemeyen istemciler için, ör. claude.ai özel bağlayıcı). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return mcpPost(req, token);
}

export const GET = mcpGet;

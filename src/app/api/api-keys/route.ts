/**
 * 文件职责：API Key 管理列表查询与创建接口（GET / POST /api/api-keys）。
 * 仅限管理后台登录管理员操作（requireAdminAuth），绝不返回 keyHash 或历史明文；
 * POST 创建时仅此一次返回完整明文 key。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminAuth } from "@/lib/auth";
import { generateApiKey, serializeSafeApiKey } from "@/lib/api-key";

/** API Key 名称最大字符长度 */
const MAX_API_KEY_NAME_LENGTH = 64;

/**
 * 解析并校验可选的过期时间字段。
 * @param rawExpiresAt 原始过期时间输入（undefined / null / ISO 日期字符串）
 * @returns 校验结果（Date | null）或错误文案
 */
function parseOptionalExpiresAt(
  rawExpiresAt: unknown
): { ok: true; value: Date | null } | { ok: false; message: string } {
  if (rawExpiresAt === undefined || rawExpiresAt === null || rawExpiresAt === "") {
    return { ok: true, value: null };
  }
  if (typeof rawExpiresAt !== "string") {
    return { ok: false, message: "expiresAt 必须是合法的 ISO 时间字符串或 null" };
  }
  const parsed = new Date(rawExpiresAt);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false, message: "expiresAt 日期格式无效" };
  }
  if (parsed.getTime() <= Date.now()) {
    return { ok: false, message: "过期时间必须晚于当前时间" };
  }
  return { ok: true, value: parsed };
}

/**
 * 查询全部 API Key 脱敏列表（按创建时间倒序，不含 keyHash）。
 * @param request HTTP GET 请求
 * @returns 脱敏 API Key 列表响应
 */
export async function GET(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const keys = await prisma.apiKey.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        isActive: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const now = new Date();
    return NextResponse.json({
      success: true,
      data: keys.map((item) => serializeSafeApiKey(item, now)),
      meta: {
        hasLegacyEnvKey: Boolean(process.env.MCP_API_KEY?.trim()),
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "获取 API Key 列表失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 创建新的 API Key，并返回脱敏记录及仅此一次展示的完整明文 key。
 * @param request HTTP POST 请求（JSON Body: { name, expiresAt? }）
 * @returns 201 创建结果（包含一次性明文 key）
 */
export async function POST(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_json",
          message: "请求体不是合法的 JSON 格式",
        },
        { status: 400 }
      );
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: "请提供 API Key 名称（例如：Claude Desktop、自动化脚本）",
        },
        { status: 400 }
      );
    }
    if (name.length > MAX_API_KEY_NAME_LENGTH) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: `API Key 名称不能超过 ${MAX_API_KEY_NAME_LENGTH} 个字符`,
        },
        { status: 400 }
      );
    }

    const expiresCheck = parseOptionalExpiresAt(body.expiresAt);
    if (!expiresCheck.ok) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: expiresCheck.message,
        },
        { status: 400 }
      );
    }

    const { rawKey, keyPrefix, keyHash } = generateApiKey();

    const created = await prisma.apiKey.create({
      data: {
        name,
        keyPrefix,
        keyHash,
        isActive: true,
        expiresAt: expiresCheck.value,
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        isActive: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          ...serializeSafeApiKey(created),
          // 仅在创建当次返回完整明文密钥，服务端绝不持久化明文
          key: rawKey,
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "创建 API Key 失败",
      },
      { status: 500 }
    );
  }
}

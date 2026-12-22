/**
 * 文件职责：单个 API Key 的重命名、启停切换、过期时间调整与永久吊销删除接口
 * （PATCH / DELETE /api/api-keys/[id]）。仅限管理员会话访问，严禁返回 keyHash。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminAuth } from "@/lib/auth";
import { serializeSafeApiKey } from "@/lib/api-key";

/** API Key 名称最大字符长度 */
const MAX_API_KEY_NAME_LENGTH = 64;

/**
 * 更新指定 API Key 的名称、启用状态（isActive）或过期时间（expiresAt）。
 * @param request HTTP PATCH 请求
 * @param context 动态路由参数（包含 API Key ID）
 * @returns 更新后的脱敏 API Key 记录
 */
export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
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

    const updateData: {
      name?: string;
      isActive?: boolean;
      expiresAt?: Date | null;
    } = {};

    if ("name" in body) {
      if (typeof body.name !== "string" || !body.name.trim()) {
        return NextResponse.json(
          {
            success: false,
            code: "invalid_argument",
            message: "API Key 名称不能为空",
          },
          { status: 400 }
        );
      }
      const trimmedName = body.name.trim();
      if (trimmedName.length > MAX_API_KEY_NAME_LENGTH) {
        return NextResponse.json(
          {
            success: false,
            code: "invalid_argument",
            message: `API Key 名称不能超过 ${MAX_API_KEY_NAME_LENGTH} 个字符`,
          },
          { status: 400 }
        );
      }
      updateData.name = trimmedName;
    }

    if ("isActive" in body) {
      if (typeof body.isActive !== "boolean") {
        return NextResponse.json(
          {
            success: false,
            code: "invalid_argument",
            message: "isActive 必须是布尔值",
          },
          { status: 400 }
        );
      }
      updateData.isActive = body.isActive;
    }

    if ("expiresAt" in body) {
      if (body.expiresAt === null || body.expiresAt === "") {
        updateData.expiresAt = null;
      } else if (typeof body.expiresAt === "string") {
        const parsed = new Date(body.expiresAt);
        if (Number.isNaN(parsed.getTime())) {
          return NextResponse.json(
            {
              success: false,
              code: "invalid_argument",
              message: "expiresAt 日期格式无效",
            },
            { status: 400 }
          );
        }
        updateData.expiresAt = parsed;
      } else {
        return NextResponse.json(
          {
            success: false,
            code: "invalid_argument",
            message: "expiresAt 必须是合法的 ISO 时间字符串或 null",
          },
          { status: 400 }
        );
      }
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: "请至少提供一个可更新字段（name、isActive 或 expiresAt）",
        },
        { status: 400 }
      );
    }

    const existing = await prisma.apiKey.findUnique({
      where: { id: params.id },
      select: { id: true },
    });

    if (!existing) {
      return NextResponse.json(
        {
          success: false,
          code: "api_key_not_found",
          message: "API Key 未找到",
        },
        { status: 404 }
      );
    }

    const updated = await prisma.apiKey.update({
      where: { id: params.id },
      data: updateData,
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

    return NextResponse.json({
      success: true,
      data: serializeSafeApiKey(updated),
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      return NextResponse.json(
        {
          success: false,
          code: "api_key_not_found",
          message: "API Key 未找到",
        },
        { status: 404 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "更新 API Key 失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 永久吊销并删除指定 API Key。
 * @param request HTTP DELETE 请求
 * @param context 动态路由参数（包含 API Key ID）
 * @returns 删除成功提示或 404/500 错误响应
 */
export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const existing = await prisma.apiKey.findUnique({
      where: { id: params.id },
      select: { id: true },
    });

    if (!existing) {
      return NextResponse.json(
        {
          success: false,
          code: "api_key_not_found",
          message: "API Key 未找到",
        },
        { status: 404 }
      );
    }

    await prisma.apiKey.delete({
      where: { id: params.id },
    });

    return NextResponse.json({
      success: true,
      message: "API Key 已永久吊销并删除",
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      return NextResponse.json(
        {
          success: false,
          code: "api_key_not_found",
          message: "API Key 未找到",
        },
        { status: 404 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "删除 API Key 失败",
      },
      { status: 500 }
    );
  }
}

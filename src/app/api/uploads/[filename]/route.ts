/**
 * 文件职责：受控本地上传图片安全预览接口（GET /api/uploads/[filename]），
 * 执行纵深鉴权、白名单目录 realpath 校验与图片魔数校验，供编辑器实时预览已上传的封面与正文图。
 */
import { NextResponse } from "next/server";
import fs from "fs";
import { requireAuth } from "@/lib/auth";
import { detectImageType, resolveSafeLocalImagePath } from "@/lib/safe-image";

/**
 * 读取并返回白名单 IMAGE_DIR 中已上传的图片二进制流。
 * 严禁越权读取目录外文件或非图片文件，并设置 nosniff 防内容嗅探。
 * @param request HTTP GET 请求
 * @param context 动态路由参数（包含安全文件名）
 * @returns 图片二进制响应或 401/403/404/422 错误响应
 */
export async function GET(
  request: Request,
  { params }: { params: { filename: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  const rawName = params.filename?.trim() || "";
  if (!rawName || rawName.includes("/") || rawName.includes("\\") || rawName.includes("..")) {
    return NextResponse.json(
      {
        success: false,
        code: "invalid_filename",
        message: "非法的图片文件名",
      },
      { status: 400 }
    );
  }

  try {
    const safePath = resolveSafeLocalImagePath(rawName);
    const buffer = await fs.promises.readFile(safePath);
    const detected = detectImageType(buffer);
    if (!detected) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_file_type",
          message: "目标文件不是受支持的图片格式",
        },
        { status: 422 }
      );
    }

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": detected.mime,
        "Content-Length": String(buffer.length),
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: any) {
    const msg = err?.message || "读取图片失败";
    if (msg.includes("安全拦截")) {
      return NextResponse.json(
        {
          success: false,
          code: "forbidden_path",
          message: msg,
        },
        { status: 403 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        code: "image_not_found",
        message: "图片不存在",
      },
      { status: 404 }
    );
  }
}

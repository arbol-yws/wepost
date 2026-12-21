/**
 * 文件职责：安全图片上传接口（POST /api/upload），
 * 执行纵深鉴权、10MB 体积限制、白名单扩展名与文件头魔数双重校验、异步磁盘写入，
 * 响应仅返回相对安全路径标识，绝不泄露服务器绝对文件系统路径。
 */
import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { requireAuth } from "@/lib/auth";
import {
  MAX_IMAGE_SIZE_BYTES,
  detectImageType,
  getImageBaseDir,
  validateImageExtension,
} from "@/lib/safe-image";

/**
 * 接收并安全持久化上传的图片文件到受控白名单目录 IMAGE_DIR。
 * @param request multipart/form-data 请求（字段名 file）
 * @returns 上传结果（包含相对路径 `/uploads/<filename>`、文件名与大小）
 */
export async function POST(request: Request) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;

    if (!file || typeof file.arrayBuffer !== "function") {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: "请上传图片文件（字段名 file）",
        },
        { status: 400 }
      );
    }

    // 1. 预检文件大小上限（10MB）
    if (file.size <= 0) {
      return NextResponse.json(
        {
          success: false,
          code: "empty_file",
          message: "上传的图片文件为空",
        },
        { status: 400 }
      );
    }

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          code: "file_too_large",
          message: `单张图片大小不能超过 ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)}MB`,
        },
        { status: 413 }
      );
    }

    // 2. 白名单扩展名校验
    try {
      validateImageExtension(file.name || "");
    } catch (extErr: any) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_file_type",
          message: extErr?.message || "不支持的图片扩展名",
        },
        { status: 422 }
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          code: "file_too_large",
          message: `单张图片大小不能超过 ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)}MB`,
        },
        { status: 413 }
      );
    }

    // 3. 文件头魔数校验（JPEG / PNG / GIF / WebP），防止伪造扩展名上传
    const detected = detectImageType(buffer);
    if (!detected) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_file_type",
          message: "文件内容与图片格式不匹配，仅允许 JPEG、PNG、GIF、WebP 图片",
        },
        { status: 422 }
      );
    }

    const imageDir = getImageBaseDir();
    await fs.promises.mkdir(imageDir, { recursive: true });

    const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16);
    const filename = `${Date.now()}_${hash}.${detected.ext}`;
    const targetPath = path.join(imageDir, filename);

    await fs.promises.writeFile(targetPath, buffer);

    return NextResponse.json({
      success: true,
      message: "图片上传保存成功",
      data: {
        filename,
        relativePath: `/uploads/${filename}`,
        previewUrl: `/api/uploads/${filename}`,
        mime: detected.mime,
        size: buffer.length,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "上传图片异常",
      },
      { status: 500 }
    );
  }
}

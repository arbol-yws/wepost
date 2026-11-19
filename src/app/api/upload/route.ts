import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import crypto from "crypto";

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ success: false, message: "请上传图片文件" }, { status: 400 });
    }

    const imageDir = process.env.IMAGE_DIR || path.resolve(process.cwd(), "data/images");
    if (!fs.existsSync(imageDir)) {
      fs.mkdirSync(imageDir, { recursive: true });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const hash = crypto.createHash("md5").update(buffer).digest("hex").slice(0, 12);
    const ext = file.name ? path.extname(file.name) || ".jpg" : ".jpg";
    const filename = `${Date.now()}_${hash}${ext}`;
    const filePath = path.join(imageDir, filename);

    fs.writeFileSync(filePath, buffer);

    return NextResponse.json({
      success: true,
      message: "图片上传保存成功",
      data: {
        filename,
        filePath,
        size: buffer.length,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "上传图片异常" },
      { status: 500 }
    );
  }
}

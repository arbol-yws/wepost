import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const accounts = await prisma.wechatAccount.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: {
            articles: true,
          },
        },
      },
    });

    return NextResponse.json({ success: true, data: accounts });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "获取公众号列表失败" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { name, appid, appsecret, originalId, accountType = "service", authType = "direct" } = body;

    if (!name || !appid) {
      return NextResponse.json(
        { success: false, message: "请提供公众号名称和 AppID" },
        { status: 400 }
      );
    }

    if (authType === "direct" && !appsecret) {
      return NextResponse.json(
        { success: false, message: "开发者凭证模式必须提供 AppSecret" },
        { status: 400 }
      );
    }

    // 检查 AppID 是否已存在
    const existing = await prisma.wechatAccount.findUnique({
      where: { appid },
    });

    if (existing) {
      return NextResponse.json(
        { success: false, message: "该 AppID 对应的公众号已经存在" },
        { status: 400 }
      );
    }

    const account = await prisma.wechatAccount.create({
      data: {
        name,
        appid,
        appsecret,
        originalId,
        accountType,
        authType,
        authStatus: "active",
      },
    });

    return NextResponse.json({ success: true, data: account });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "创建公众号配置失败" },
      { status: 500 }
    );
  }
}

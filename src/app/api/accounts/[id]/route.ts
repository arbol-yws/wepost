import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const account = await prisma.wechatAccount.findUnique({
      where: { id: params.id },
      include: {
        articles: {
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    });

    if (!account) {
      return NextResponse.json(
        { success: false, message: "公众号未找到" },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: account });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const body = await request.json();
    const { name, appsecret, originalId, accountType } = body;

    const updated = await prisma.wechatAccount.update({
      where: { id: params.id },
      data: {
        ...(name && { name }),
        ...(appsecret && { appsecret }),
        ...(originalId !== undefined && { originalId }),
        ...(accountType && { accountType }),
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  return PUT(request, { params });
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    await prisma.wechatAccount.delete({
      where: { id: params.id },
    });

    return NextResponse.json({ success: true, message: "公众号已删除" });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message },
      { status: 500 }
    );
  }
}

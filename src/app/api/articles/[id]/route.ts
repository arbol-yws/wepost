import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const article = await prisma.article.findUnique({
      where: { id: params.id },
      include: {
        account: {
          select: { id: true, name: true, appid: true },
        },
      },
    });

    if (!article) {
      return NextResponse.json(
        { success: false, message: "文章未找到" },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: article });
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
    const {
      title,
      author,
      digest,
      contentHtml,
      coverImageUrl,
      contentSourceUrl,
      needOpenComment,
      onlyFansCanComment,
    } = body;

    const updated = await prisma.article.update({
      where: { id: params.id },
      data: {
        ...(title && { title }),
        ...(author !== undefined && { author }),
        ...(digest !== undefined && { digest }),
        ...(contentHtml && { contentHtml }),
        ...(coverImageUrl !== undefined && { coverImageUrl }),
        ...(contentSourceUrl !== undefined && { contentSourceUrl }),
        ...(needOpenComment !== undefined && { needOpenComment }),
        ...(onlyFansCanComment !== undefined && { onlyFansCanComment }),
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

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    await prisma.article.delete({
      where: { id: params.id },
    });

    return NextResponse.json({ success: true, message: "文章已删除" });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message },
      { status: 500 }
    );
  }
}

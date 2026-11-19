import { NextResponse } from "next/server";
import { getAdminPassword, signSession, COOKIE_NAME, SESSION_MAX_AGE } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { password } = body;

    const adminPassword = getAdminPassword();

    if (!password || password !== adminPassword) {
      return NextResponse.json(
        { success: false, message: "密码错误，请重新输入" },
        { status: 401 }
      );
    }

    const token = await signSession();
    const response = NextResponse.json({
      success: true,
      message: "登录成功",
    });

    response.cookies.set({
      name: COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: SESSION_MAX_AGE,
      path: "/",
    });

    return response;
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "登录处理失败" },
      { status: 500 }
    );
  }
}

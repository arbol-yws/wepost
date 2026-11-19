import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifySession, COOKIE_NAME } from "@/lib/auth";

export async function GET() {
  const cookieStore = cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  const isAuthenticated = await verifySession(token);

  return NextResponse.json({
    authenticated: isAuthenticated,
  });
}

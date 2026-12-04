import { handleAdminLogin } from "@/lib/admin/login";

/**
 * POST /api/admin/login { password, turnstileToken } – sets an httpOnly session cookie.
 * Brute-force guard (per-IP and global limits, 1 s minimum answer, Turnstile first): lib/admin/login.ts.
 */
export async function POST(request: Request) {
  return handleAdminLogin(request);
}

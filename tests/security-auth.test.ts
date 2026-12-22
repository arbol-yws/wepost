/**
 * 文件职责：鉴权安全、生产密钥 fail-fast、滑动窗口登录限流、开放重定向拦截、
 * Cookie Secure 策略与账号安全白名单序列化的自动化单元测试。
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  COOKIE_NAME,
  checkLoginRateLimit,
  constantTimeCompare,
  getAdminPassword,
  getAuthSecret,
  getMcpApiKey,
  requireAuth,
  resetLoginRateLimit,
  resolveCookieSecure,
  signSession,
  verifyApiKey,
  verifySession,
} from "../src/lib/auth";
import {
  constantTimeEqualEdge,
  verifyApiKeyEdge,
  verifySessionEdge,
} from "../src/lib/auth-edge";
import { sanitizeRedirectPath } from "../src/lib/redirect";
import { serializeSafeAccount } from "../src/lib/account-serializer";
import { ConfigManager, maskApiKey } from "../src/mcp/config";
import { POST as loginPOST } from "../src/app/api/auth/login/route";

/**
 * 临时替换指定环境变量，在回调执行结束后自动恢复原始环境。
 * @param overrides 需要临时覆盖的环境变量键值对（undefined 表示删除）
 * @param fn 待执行的同步或异步测试回调
 */
async function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void
): Promise<void> {
  const backup: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    backup[key] = process.env[key];
    const nextVal = overrides[key];
    if (nextVal === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = nextVal;
    }
  }
  try {
    await fn();
  } finally {
    for (const key of Object.keys(backup)) {
      const prev = backup[key];
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
  }
}

test("Node 与 Edge 常量时间比较函数应准确判定等值并拒绝空值/不同长度", () => {
  assert.equal(constantTimeCompare("secret-token-123", "secret-token-123"), true);
  assert.equal(constantTimeCompare("secret-token-123", "secret-token-124"), false);
  assert.equal(constantTimeCompare("short", "much-longer-secret"), false);
  assert.equal(constantTimeCompare("", ""), false);

  assert.equal(constantTimeEqualEdge("edge-hmac-abc", "edge-hmac-abc"), true);
  assert.equal(constantTimeEqualEdge("edge-hmac-abc", "edge-hmac-abd"), false);
  assert.equal(constantTimeEqualEdge("a", "ab"), false);
  assert.equal(constantTimeEqualEdge("", ""), false);
});

test("生产环境缺失 ADMIN_PASSWORD / AUTH_SECRET 时应立即 fail-fast 报错，缺失 MCP_API_KEY 时默认拒绝且不阻塞启动", async () => {
  await withEnv(
    {
      NODE_ENV: "production",
      ADMIN_PASSWORD: undefined,
      AUTH_SECRET: undefined,
      MCP_API_KEY: undefined,
    },
    async () => {
      assert.throws(() => getAdminPassword(), /ADMIN_PASSWORD/);
      assert.throws(() => getAuthSecret(), /AUTH_SECRET/);
      // MCP_API_KEY 可选（支持数据库管理 API Key），但未配置时必须默认拒绝
      assert.equal(getMcpApiKey(), "");
      assert.equal(verifyApiKey("any-random-key"), false);
      assert.equal(verifyApiKeyEdge("any-random-key"), false);

      const configManager = ConfigManager.getInstance();
      configManager.reloadConfig();
      assert.doesNotThrow(() => configManager.assertProductionSecurity());
      assert.equal(configManager.validateApiKey("any-random-key"), false);
    }
  );
  ConfigManager.getInstance().reloadConfig();
});

test("MCP ConfigManager 应彻底禁止空 API Key 免鉴权放行，并对密钥日志脱敏", async () => {
  await withEnv(
    {
      NODE_ENV: "development",
      MCP_API_KEY: "",
      ALLOW_INSECURE_MCP_NO_AUTH: undefined,
    },
    () => {
      const cm = ConfigManager.getInstance();
      cm.reloadConfig();
      assert.equal(cm.validateApiKey(undefined), false);
      assert.equal(cm.validateApiKey(""), false);
      assert.equal(cm.validateApiKey("any-key"), false);
    }
  );

  await withEnv(
    {
      NODE_ENV: "production",
      MCP_API_KEY: "super-strong-mcp-key-abcdef1234567890",
    },
    () => {
      const cm = ConfigManager.getInstance();
      cm.reloadConfig();
      assert.equal(cm.validateApiKey("Bearer super-strong-mcp-key-abcdef1234567890"), true);
      assert.equal(cm.validateApiKey("super-strong-mcp-key-abcdef1234567890"), true);
      assert.equal(cm.validateApiKey("wrong-key"), false);
      assert.equal(verifyApiKey("Bearer super-strong-mcp-key-abcdef1234567890"), true);
      assert.equal(verifyApiKeyEdge("Bearer super-strong-mcp-key-abcdef1234567890"), true);
      const masked = maskApiKey("super-strong-mcp-key-abcdef1234567890");
      assert.ok(masked.startsWith("supe"));
      assert.ok(!masked.includes("abcdef1234567890"));
    }
  );
  ConfigManager.getInstance().reloadConfig();
});

test("Session 签发与 Node/Edge 双向校验及 requireAuth 纵深鉴权", async () => {
  await withEnv(
    {
      NODE_ENV: "production",
      ADMIN_PASSWORD: "StrongPassword!2026",
      AUTH_SECRET: "auth-secret-test-key-with-sufficient-entropy-0123456789",
      MCP_API_KEY: "mcp-api-key-test-value-with-sufficient-entropy-9876543210",
    },
    async () => {
      const token = await signSession();
      assert.equal(await verifySession(token), true);
      assert.equal(await verifySessionEdge(token), true);
      assert.equal(await verifySession(`${token}tampered`), false);

      // 无凭证请求应被 requireAuth 返回 401 + code: unauthorized
      const unauthReq = new Request("http://localhost:3000/api/accounts");
      const unauthRes = await requireAuth(unauthReq);
      assert.ok(unauthRes);
      assert.equal(unauthRes.status, 401);
      const unauthJson = await unauthRes.json();
      assert.equal(unauthJson.code, "unauthorized");

      // 携带有效 Cookie 放行
      const cookieReq = new Request("http://localhost:3000/api/accounts", {
        headers: { cookie: `${COOKIE_NAME}=${token}` },
      });
      assert.equal(await requireAuth(cookieReq), null);

      // 携带有效 Bearer API Key 放行
      const bearerReq = new Request("http://localhost:3000/api/accounts", {
        headers: {
          authorization:
            "Bearer mcp-api-key-test-value-with-sufficient-entropy-9876543210",
        },
      });
      assert.equal(await requireAuth(bearerReq), null);
    }
  );
});

test("登录接口应按 IP 滑动窗口限流并在超限时返回 429 与 code=rate_limited", async () => {
  resetLoginRateLimit();

  // 1. 纯限流器边界单测
  const baseNow = 1_700_000_000_000;
  for (let i = 0; i < 5; i++) {
    const res = checkLoginRateLimit("203.0.113.10", {
      windowMs: 60_000,
      maxAttempts: 5,
      now: baseNow + i * 1000,
    });
    assert.equal(res.allowed, true);
  }
  const blocked = checkLoginRateLimit("203.0.113.10", {
    windowMs: 60_000,
    maxAttempts: 5,
    now: baseNow + 6000,
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);

  // 2. 登录 Route Handler 端到端 429 验证
  resetLoginRateLimit();
  await withEnv(
    {
      NODE_ENV: "test",
      ADMIN_PASSWORD: "CorrectPassword#99",
      AUTH_SECRET: "test-auth-secret-0123456789abcdef",
      MCP_API_KEY: "test-mcp-key-0123456789abcdef",
    },
    async () => {
      for (let i = 0; i < 5; i++) {
        const req = new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "198.51.100.77",
          },
          body: JSON.stringify({ password: "wrong-password" }),
        });
        const res = await loginPOST(req);
        assert.equal(res.status, 401);
      }

      const sixthReq = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.77",
        },
        body: JSON.stringify({ password: "wrong-password" }),
      });
      const sixthRes = await loginPOST(sixthReq);
      assert.equal(sixthRes.status, 429);
      const body = await sixthRes.json();
      assert.equal(body.code, "rate_limited");
      assert.ok(body.message);
    }
  );
  resetLoginRateLimit();
});

test("开放重定向拦截与 Cookie Secure 动态判定逻辑", async () => {
  // 合法站内路径应保留
  assert.equal(sanitizeRedirectPath("/"), "/");
  assert.equal(sanitizeRedirectPath("/published"), "/published");
  assert.equal(sanitizeRedirectPath("/compose?draft=1"), "/compose?draft=1");

  // 恶意跳转必须回退至 /
  assert.equal(sanitizeRedirectPath("//evil.com"), "/");
  assert.equal(sanitizeRedirectPath("https://evil.com/phish"), "/");
  assert.equal(sanitizeRedirectPath("http://evil.com"), "/");
  assert.equal(sanitizeRedirectPath("/\\evil.com"), "/");
  assert.equal(sanitizeRedirectPath("/valid\r\nSet-Cookie: a=b"), "/");
  assert.equal(sanitizeRedirectPath("javascript:alert(1)"), "/");
  assert.equal(sanitizeRedirectPath(null), "/");

  // Cookie Secure 动态判定
  await withEnv({ COOKIE_SECURE: undefined }, () => {
    assert.equal(
      resolveCookieSecure(new Request("http://localhost:3000/api/auth/login")),
      false
    );
    assert.equal(
      resolveCookieSecure(
        new Request("http://localhost:3000/api/auth/login", {
          headers: { "x-forwarded-proto": "https" },
        })
      ),
      true
    );
    assert.equal(
      resolveCookieSecure(new Request("https://wepost.example.com/api/auth/login")),
      true
    );
  });

  await withEnv({ COOKIE_SECURE: "false" }, () => {
    assert.equal(
      resolveCookieSecure(new Request("https://wepost.example.com/api/auth/login")),
      false
    );
  });

  await withEnv({ COOKIE_SECURE: "true" }, () => {
    assert.equal(
      resolveCookieSecure(new Request("http://localhost:3000/api/auth/login")),
      true
    );
  });
});

test("账号安全序列化白名单必须剔除 appsecret / accessToken / authorizerRefreshToken", () => {
  const safe = serializeSafeAccount({
    id: "acc_1",
    name: "测试公众号",
    originalId: "gh_123456",
    appid: "wx1234567890abcdef",
    appsecret: "TOP_SECRET_VALUE",
    accountType: "service",
    avatarUrl: null,
    authType: "direct",
    authorizerRefreshToken: "REFRESH_SECRET_TOKEN",
    accessToken: "ACCESS_SECRET_TOKEN",
    tokenExpiresAt: new Date("2026-12-31T00:00:00.000Z"),
    authStatus: "active",
    principalName: "测试主体",
  });

  const serialized = JSON.stringify(safe);
  assert.ok(!serialized.includes("TOP_SECRET_VALUE"));
  assert.ok(!serialized.includes("ACCESS_SECRET_TOKEN"));
  assert.ok(!serialized.includes("REFRESH_SECRET_TOKEN"));
  assert.equal("appsecret" in safe, false);
  assert.equal("accessToken" in safe, false);
  assert.equal("authorizerRefreshToken" in safe, false);
  assert.equal(safe.hasAppsecret, true);
  assert.equal(safe.hasAccessToken, true);
  assert.equal(safe.hasAuthorizerRefreshToken, true);
});
